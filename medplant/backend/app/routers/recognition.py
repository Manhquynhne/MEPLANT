"""Nhận diện cây thuốc + phản hồi kết quả."""
import base64
import io
import uuid
from datetime import datetime, timedelta, timezone

from fastapi import APIRouter, Depends, File, Form, HTTPException, Query, UploadFile
from fastapi.concurrency import run_in_threadpool
from sqlalchemy import inspect, select, text
from sqlalchemy.orm import Session

from .. import config
from ..database import get_db
from ..image_utils import apply_crop, check_quality, dhash, open_image, parse_crop, read_upload, to_model_input
from ..ml.predictor import get_predictor
from ..models import Image, Recognition, Species, User, new_image_id
from ..schemas import PLANT_PARTS, Candidate, ContributeIn, DeleteIdsIn, FeedbackIn, RecognitionDetail, RecognitionHistory, RecognitionOut
from ..security import current_user, optional_user
from ..services import EXT, abs_path, find_duplicate, rel_path, save_original

router = APIRouter(prefix="/api/recognize", tags=["recognition"])

UNKNOWN_MSG = "Không xác định được loài. Hãy chụp lại rõ hơn hoặc loài này chưa có trong hệ thống."
UNCERTAIN_MSG = "Chưa chắc chắn — hãy đối chiếu ảnh mẫu và đặc điểm của các loài gợi ý."
HIGH_MSG = "Độ tin cậy cao"


def confidence_level(conf: float | None, tau: float, tau_high: float) -> str:
    """unknown: < tau | uncertain: tau..tau_high | high: >= tau_high"""
    if conf is None or conf < tau:
        return "unknown"
    return "high" if conf >= tau_high else "uncertain"


# ---------------- cột "saved" + dọn ảnh lượt không lưu ----------------
UNSAVED_KEEP_HOURS = 24
_saved_column_ready = False


def _ensure_saved_column(db: Session):
    """CSDL cũ chưa có cột recognitions.saved -> thêm vào (lượt cũ coi như đã lưu, giữ nguyên lịch sử)."""
    global _saved_column_ready
    if _saved_column_ready:
        return
    bind = db.get_bind()
    cols = {c["name"] for c in inspect(bind).get_columns("recognitions")}
    if "saved" not in cols:
        with bind.begin() as conn:
            conn.execute(text("ALTER TABLE recognitions ADD COLUMN saved BOOLEAN NOT NULL DEFAULT 0"))
            conn.execute(text("UPDATE recognitions SET saved = 1"))
    _saved_column_ready = True


# Thêm cột ngay khi backend khởi động (trước khi trang khác như Quản trị/Thống kê truy vấn bảng recognitions)
try:
    from ..database import engine as _engine
    _cols = {c["name"] for c in inspect(_engine).get_columns("recognitions")}
    if "saved" not in _cols:
        with _engine.begin() as _conn:
            _conn.execute(text("ALTER TABLE recognitions ADD COLUMN saved BOOLEAN NOT NULL DEFAULT 0"))
            _conn.execute(text("UPDATE recognitions SET saved = 1"))
    _saved_column_ready = True
except Exception:  # CSDL mới chưa có bảng (create_all sẽ tạo kèm cột) hoặc database.py không có `engine`
    pass


def _cleanup_unsaved(db: Session):
    """Xóa FILE ảnh của các lượt không lưu quá UNSAVED_KEEP_HOURS giờ (giữ bản ghi để thống kê)."""
    limit = datetime.now(timezone.utc) - timedelta(hours=UNSAVED_KEEP_HOURS)
    old = db.scalars(select(Recognition).where(Recognition.saved.is_(False), Recognition.image_path != "").limit(200))
    changed = False
    for rec in old:
        ca = rec.created_at if rec.created_at.tzinfo else rec.created_at.replace(tzinfo=timezone.utc)
        if ca < limit:
            try:
                abs_path(rec.image_path).unlink(missing_ok=True)
            except (ValueError, OSError):
                pass
            rec.image_path = ""
            changed = True
    if changed:
        db.commit()


@router.post("", response_model=RecognitionOut)
async def recognize(file: UploadFile = File(...),
                    crop_x: float | None = Form(None), crop_y: float | None = Form(None),
                    crop_w: float | None = Form(None), crop_h: float | None = Form(None),
                    db: Session = Depends(get_db), user: User | None = Depends(optional_user)):
    predictor = get_predictor()
    if predictor is None:
        raise HTTPException(503, "Model chưa sẵn sàng")
    _ensure_saved_column(db)
    _cleanup_unsaved(db)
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
    for sid, p in preds[: getattr(predictor, "top_k", config.TOP_K)]:
        s = species[sid]
        candidates.append(Candidate(species_id=sid, scientific_name=s.scientific_name, common_name=s.common_name,
                                    confidence=round(p, 4), image=s.images[0].file_path if s.images else None))
    top = candidates[0] if candidates else None
    # Ngưỡng lấy từ model/config.json (đi theo phiên bản model); thiếu thì dùng app/config.py
    tau = getattr(predictor, "tau", config.CONFIDENCE_THRESHOLD)
    tau_high = getattr(predictor, "tau_high", 0.80)
    level = confidence_level(top.confidence if top else None, tau, tau_high)
    is_unknown = level == "unknown"

    # chỉ lưu ảnh khi đã đăng nhập (để còn gửi phản hồi); Khách không lưu ảnh
    image_path = ""
    if user:
        p = config.RECOGNITION_DIR / f"{uuid.uuid4().hex}{EXT.get(file.content_type, '.jpg')}"
        p.write_bytes(data)
        image_path = rel_path(p)

    rec = Recognition(user_id=user.id if user else None, image_path=image_path, crop_box=box,
                      predicted_species=top.species_id if top else None,
                      confidence=top.confidence if top else 0, top_k=[c.model_dump() for c in candidates],
                      is_unknown=is_unknown, model_version=predictor.version, saved=False)
    db.add(rec)
    db.commit()

    return RecognitionOut(
        id=rec.id, is_unknown=is_unknown,
        message={"unknown": UNKNOWN_MSG, "uncertain": UNCERTAIN_MSG, "high": HIGH_MSG}[level],
        best=None if is_unknown else species[top.species_id],
        candidates=candidates, model_version=predictor.version, warnings=q.warnings,
        level=level, threshold=tau, threshold_high=tau_high, saved=False,
    )


def _contribute(db: Session, rec: Recognition, user: User, label: str, plant_part: str, source: str, note: str):
    """Đưa ảnh của lượt nhận diện vào hàng CHỜ DUYỆT. Trả về (image_id | None, câu thông báo)."""
    if not rec.image_path:
        return None, "Ảnh của lượt này không còn trên máy chủ, hãy nhận diện lại rồi gửi."
    data = abs_path(rec.image_path).read_bytes()
    img = open_image(data)
    h = dhash(apply_crop(img, rec.crop_box))
    if check_quality(img, rec.crop_box).errors:
        return None, "Ảnh chưa đạt chất lượng nên không được thêm vào dữ liệu."
    if find_duplicate(db, h):
        return None, "Ảnh này đã có trong dữ liệu (hoặc bạn đã gửi rồi)."
    iid = new_image_id()
    ctype = "image/png" if rec.image_path.endswith(".png") else "image/webp" if rec.image_path.endswith(".webp") else "image/jpeg"
    db.add(Image(id=iid, species_id=label, user_id=user.id,
                 original_path=save_original(data, ctype, label, iid), crop_box=rec.crop_box,
                 plant_part=plant_part if plant_part in PLANT_PARTS else "whole",
                 source=source, image_hash=h, width=img.width, height=img.height, note=note))
    return iid, "Ảnh đã được gửi, chờ Admin duyệt."


def _own_recognition(db: Session, rec_id: int, user: User) -> Recognition:
    _ensure_saved_column(db)
    rec = db.get(Recognition, rec_id)
    if not rec or rec.user_id != user.id:
        raise HTTPException(404, "Không tìm thấy lượt nhận diện")
    return rec


@router.post("/{rec_id}/feedback")
def feedback(rec_id: int, body: FeedbackIn, db: Session = Depends(get_db), user: User = Depends(current_user)):
    """Đánh giá Đúng/Sai — LUÔN được ghi lại (thống kê). Ảnh chỉ gửi khi body.contribute = true."""
    rec = _own_recognition(db, rec_id, user)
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
    if body.contribute:
        iid, msg = _contribute(db, rec, user, label, body.plant_part, "feedback", f"Từ phản hồi nhận diện #{rec.id}")
        result["image_id"] = iid
        result["message"] += " " + msg
    db.commit()
    return result


@router.post("/{rec_id}/contribute")
def contribute(rec_id: int, body: ContributeIn, db: Session = Depends(get_db), user: User = Depends(current_user)):
    """Nút "Đóng góp ảnh này vào dữ liệu" ngay dưới kết quả (không cần phản hồi Đúng/Sai)."""
    rec = _own_recognition(db, rec_id, user)
    sp = db.get(Species, body.species_id or "")
    if not sp or not sp.is_active:
        raise HTTPException(400, "Hãy chọn loài trong ảnh")
    iid, msg = _contribute(db, rec, user, sp.id, body.plant_part, "recognize", f"Đóng góp từ nhận diện #{rec.id}")
    db.commit()
    if not iid:
        raise HTTPException(400, msg)
    return {"ok": True, "image_id": iid, "message": f"Cảm ơn bạn! {msg}"}


@router.get("/history", response_model=list[RecognitionHistory])
def history(limit: int = Query(50, le=200), offset: int = 0,
            db: Session = Depends(get_db), user: User = Depends(current_user)):
    _ensure_saved_column(db)
    stmt = (select(Recognition).where(Recognition.user_id == user.id, Recognition.saved.is_(True))
            .order_by(Recognition.created_at.desc()))
    return db.scalars(stmt.limit(limit).offset(offset)).all()


# ---------------- Xem lại một lượt trong lịch sử ----------------
def _crop_preview(rec: Recognition, max_side: int = 800) -> str | None:
    """Ảnh vùng đã crop, thu nhỏ, dạng data URL (ảnh riêng tư nên không phát qua đường dẫn công khai)."""
    if not rec.image_path:
        return None
    try:
        img = open_image(abs_path(rec.image_path).read_bytes())
    except Exception:
        return None  # file đã bị xóa / không đọc được
    region = apply_crop(img, rec.crop_box)
    region.thumbnail((max_side, max_side))
    buf = io.BytesIO()
    region.save(buf, "JPEG", quality=85)
    return "data:image/jpeg;base64," + base64.b64encode(buf.getvalue()).decode()


@router.get("/{rec_id}", response_model=RecognitionDetail)
def recognition_detail(rec_id: int, db: Session = Depends(get_db), user: User = Depends(current_user)):
    _ensure_saved_column(db)
    rec = db.get(Recognition, rec_id)
    if not rec or rec.user_id != user.id:
        raise HTTPException(404, "Không tìm thấy lượt nhận diện")

    predictor = get_predictor()
    tau = getattr(predictor, "tau", config.CONFIDENCE_THRESHOLD)
    tau_high = getattr(predictor, "tau_high", 0.75)
    # mức tin cậy: giữ quyết định trả lời/từ chối đã lưu lúc nhận diện, chỉ tính lại mức "cao"/"chưa chắc"
    level = "unknown" if rec.is_unknown else ("high" if rec.confidence >= tau_high else "uncertain")

    candidates = [Candidate(**c) for c in (rec.top_k or []) if isinstance(c, dict)]
    best = None if rec.is_unknown or not rec.predicted_species else db.get(Species, rec.predicted_species)

    feedback_text = None
    if rec.user_feedback == "CORRECT":
        feedback_text = "Bạn đã xác nhận kết quả này là đúng."
    elif rec.user_feedback == "WRONG":
        sp = db.get(Species, rec.corrected_species or "")
        feedback_text = f"Bạn đã báo kết quả sai, loài đúng là: {sp.common_name or sp.scientific_name}." if sp \
            else "Bạn đã báo kết quả này sai."

    return RecognitionDetail(
        id=rec.id, is_unknown=rec.is_unknown,
        message={"unknown": UNKNOWN_MSG, "uncertain": UNCERTAIN_MSG, "high": HIGH_MSG}[level],
        best=best, candidates=candidates, model_version=rec.model_version, warnings=[],
        level=level, threshold=tau, threshold_high=tau_high,
        image_data=_crop_preview(rec), created_at=rec.created_at,
        user_feedback=rec.user_feedback, corrected_species=rec.corrected_species, feedback_text=feedback_text,
        saved=bool(rec.saved),
    )


# ---------------- Xóa lịch sử ----------------
def _delete_recognitions(db: Session, user: User, ids: list[int]) -> int:
    """Xóa các lượt nhận diện CỦA user + file ảnh đi kèm. Ảnh đã gửi đóng góp là bản chép riêng nên không bị ảnh hưởng."""
    recs = db.scalars(select(Recognition).where(Recognition.id.in_(ids), Recognition.user_id == user.id)).all()
    for rec in recs:
        if rec.image_path:
            try:
                abs_path(rec.image_path).unlink(missing_ok=True)
            except (ValueError, OSError):
                pass
        db.delete(rec)
    db.commit()
    return len(recs)


@router.delete("/{rec_id}")
def delete_recognition(rec_id: int, db: Session = Depends(get_db), user: User = Depends(current_user)):
    if not _delete_recognitions(db, user, [rec_id]):
        raise HTTPException(404, "Không tìm thấy lượt nhận diện")
    return {"ok": True, "deleted": 1}


@router.post("/history/delete")
def delete_many(body: DeleteIdsIn, db: Session = Depends(get_db), user: User = Depends(current_user)):
    n = _delete_recognitions(db, user, body.ids)
    return {"ok": True, "deleted": n}


@router.post("/{rec_id}/save")
def save_recognition(rec_id: int, db: Session = Depends(get_db), user: User = Depends(current_user)):
    """Người dùng bấm "Lưu vào lịch sử"."""
    _ensure_saved_column(db)
    rec = db.get(Recognition, rec_id)
    if not rec or rec.user_id != user.id:
        raise HTTPException(404, "Không tìm thấy lượt nhận diện")
    if not rec.image_path:
        raise HTTPException(410, "Lượt nhận diện này đã quá hạn lưu, hãy nhận diện lại")
    rec.saved = True
    db.commit()
    return {"ok": True, "saved": True}