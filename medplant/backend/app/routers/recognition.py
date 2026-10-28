"""Nhận diện cây thuốc + phản hồi kết quả."""
import uuid

from fastapi import APIRouter, Depends, File, Form, HTTPException, Query, UploadFile
from fastapi.concurrency import run_in_threadpool
from sqlalchemy import select
from sqlalchemy.orm import Session

from .. import config
from ..database import get_db
from ..image_utils import apply_crop, check_quality, dhash, open_image, parse_crop, read_upload, to_model_input
from ..ml.predictor import get_predictor
from ..models import Image, Recognition, Species, User, new_image_id
from ..schemas import PLANT_PARTS, Candidate, FeedbackIn, RecognitionHistory, RecognitionOut
from ..security import current_user, optional_user
from ..services import EXT, abs_path, find_duplicate, rel_path, save_original

router = APIRouter(prefix="/api/recognize", tags=["recognition"])

UNKNOWN_MSG = "Không xác định được loài. Hãy chụp lại rõ hơn hoặc loài này chưa có trong hệ thống."


@router.post("", response_model=RecognitionOut)
async def recognize(file: UploadFile = File(...),
                    crop_x: float | None = Form(None), crop_y: float | None = Form(None),
                    crop_w: float | None = Form(None), crop_h: float | None = Form(None),
                    db: Session = Depends(get_db), user: User | None = Depends(optional_user)):
    predictor = get_predictor()
    if predictor is None:
        raise HTTPException(503, "Model chưa sẵn sàng")
    data = await read_upload(file)
    img = open_image(data)
    box = parse_crop(crop_x, crop_y, crop_w, crop_h, img)
    q = check_quality(img, box)
    if q.errors:
        raise HTTPException(422, "; ".join(q.errors))

    preds = await run_in_threadpool(predictor.predict, to_model_input(img, box))

    species = {s.id: s for s in db.scalars(select(Species).where(Species.is_active.is_(True)))}
    preds = [(sid, p) for sid, p in preds if sid in species]  # bỏ loài đã bị ẩn
    candidates = []
    for sid, p in preds[: config.TOP_K]:
        s = species[sid]
        candidates.append(Candidate(species_id=sid, scientific_name=s.scientific_name, common_name=s.common_name,
                                    confidence=round(p, 4), image=s.images[0].file_path if s.images else None))
    top = candidates[0] if candidates else None
    is_unknown = top is None or top.confidence < config.CONFIDENCE_THRESHOLD

    # chỉ lưu ảnh khi đã đăng nhập (để còn gửi phản hồi); Khách không lưu ảnh
    image_path = ""
    if user:
        p = config.RECOGNITION_DIR / f"{uuid.uuid4().hex}{EXT.get(file.content_type, '.jpg')}"
        p.write_bytes(data)
        image_path = rel_path(p)

    rec = Recognition(user_id=user.id if user else None, image_path=image_path, crop_box=box,
                      predicted_species=top.species_id if top else None,
                      confidence=top.confidence if top else 0, top_k=[c.model_dump() for c in candidates],
                      is_unknown=is_unknown, model_version=predictor.version)
    db.add(rec)
    db.commit()

    return RecognitionOut(
        id=rec.id, is_unknown=is_unknown,
        message=UNKNOWN_MSG if is_unknown else "Nhận diện thành công",
        best=None if is_unknown else species[top.species_id],
        candidates=candidates, model_version=predictor.version, warnings=q.warnings,
    )


@router.post("/{rec_id}/feedback")
def feedback(rec_id: int, body: FeedbackIn, db: Session = Depends(get_db), user: User = Depends(current_user)):
    rec = db.get(Recognition, rec_id)
    if not rec or rec.user_id != user.id:
        raise HTTPException(404, "Không tìm thấy lượt nhận diện")
    if rec.user_feedback:
        raise HTTPException(409, "Bạn đã gửi phản hồi cho lượt này")

    if body.correct:
        if not rec.predicted_species:
            raise HTTPException(400, "Lượt này không có loài dự đoán")
        label = rec.predicted_species
    else:
        sp = db.get(Species, body.corrected_species or "")
        if not sp or not sp.is_active:
            raise HTTPException(400, "Hãy chọn loài đúng")
        label = sp.id
    rec.user_feedback = "CORRECT" if body.correct else "WRONG"
    rec.corrected_species = None if body.correct else label

    result = {"ok": True, "image_id": None, "message": "Cảm ơn bạn đã phản hồi!"}
    if body.contribute and rec.image_path:
        data = abs_path(rec.image_path).read_bytes()
        img = open_image(data)
        h = dhash(apply_crop(img, rec.crop_box))
        if check_quality(img, rec.crop_box).errors:
            result["message"] += " Ảnh chưa đạt chất lượng nên không được thêm vào dữ liệu."
        elif find_duplicate(db, h):
            result["message"] += " Ảnh này đã có trong dữ liệu."
        else:
            iid = new_image_id()
            ctype = "image/png" if rec.image_path.endswith(".png") else "image/webp" if rec.image_path.endswith(".webp") else "image/jpeg"
            db.add(Image(id=iid, species_id=label, user_id=user.id,
                         original_path=save_original(data, ctype, label, iid), crop_box=rec.crop_box,
                         plant_part=body.plant_part if body.plant_part in PLANT_PARTS else "whole",
                         source="feedback", image_hash=h, width=img.width, height=img.height,
                         note=f"Từ phản hồi nhận diện #{rec.id}"))
            result["image_id"] = iid
            result["message"] += " Ảnh đã được gửi vào bộ nhớ phụ chờ Admin duyệt."
    db.commit()
    return result


@router.get("/history", response_model=list[RecognitionHistory])
def history(limit: int = Query(50, le=200), offset: int = 0,
            db: Session = Depends(get_db), user: User = Depends(current_user)):
    stmt = select(Recognition).where(Recognition.user_id == user.id).order_by(Recognition.created_at.desc())
    return db.scalars(stmt.limit(limit).offset(offset)).all()
