"""Thu thập dữ liệu mới: upload / chụp ảnh -> bộ nhớ phụ (PENDING)."""
import io
from datetime import datetime, timezone

from fastapi import APIRouter, Depends, File, Form, HTTPException, Query, UploadFile
from fastapi.responses import Response
from sqlalchemy import select
from sqlalchemy.orm import Session

from ..database import get_db
from ..image_utils import apply_crop, check_quality, dhash, open_image, parse_crop, read_exif, read_upload
from ..models import Image, Species, User, new_image_id
from ..schemas import PLANT_PARTS, ImageOut, ImageUpdate, QualityOut
from ..security import current_user, decode_token
from ..services import abs_path, find_duplicate, place_image, save_original

router = APIRouter(prefix="/api/images", tags=["images"])


def _parse_dt(s: str | None):
    if not s:
        return None
    try:
        dt = datetime.fromisoformat(s.replace("Z", "+00:00"))
        return dt if dt.tzinfo else dt.replace(tzinfo=timezone.utc)
    except ValueError:
        return None


@router.post("/check", response_model=QualityOut)
async def check_image(file: UploadFile = File(...), crop_x: float | None = Form(None), crop_y: float | None = Form(None),
                      crop_w: float | None = Form(None), crop_h: float | None = Form(None),
                      db: Session = Depends(get_db), _: User = Depends(current_user)):
    """Kiểm tra chất lượng trước khi gửi (không lưu gì)."""
    img = open_image(await read_upload(file))
    box = parse_crop(crop_x, crop_y, crop_w, crop_h, img)
    q = check_quality(img, box)
    dup = find_duplicate(db, dhash(apply_crop(img, box)))
    return QualityOut(**q.__dict__, duplicate_of=dup)


@router.post("", response_model=ImageOut)
async def upload_image(
    file: UploadFile = File(...),
    species_id: str = Form(...),
    plant_part: str = Form("whole"),
    source: str = Form("upload"),
    crop_x: float | None = Form(None), crop_y: float | None = Form(None),
    crop_w: float | None = Form(None), crop_h: float | None = Form(None),
    latitude: float | None = Form(None), longitude: float | None = Form(None),
    gps_accuracy: float | None = Form(None),
    captured_at: str | None = Form(None),
    device: str = Form(""),
    note: str = Form(""),
    client_id: str | None = Form(None),
    db: Session = Depends(get_db),
    user: User = Depends(current_user),
):
    # đồng bộ offline gửi lại -> trả về bản đã có, không tạo trùng
    if client_id:
        existed = db.scalar(select(Image).where(Image.client_id == client_id, Image.user_id == user.id))
        if existed:
            return existed

    sp = db.get(Species, species_id)
    if not sp or not sp.is_active:
        raise HTTPException(400, "Loài không hợp lệ")
    if plant_part not in PLANT_PARTS:
        raise HTTPException(400, "Bộ phận cây không hợp lệ")
    if source not in ("upload", "camera"):
        source = "upload"

    data = await read_upload(file)
    img = open_image(data)
    box = parse_crop(crop_x, crop_y, crop_w, crop_h, img)
    q = check_quality(img, box)
    if q.errors:
        raise HTTPException(422, "; ".join(q.errors))
    h = dhash(apply_crop(img, box))
    dup = find_duplicate(db, h)
    if dup:
        raise HTTPException(409, f"Ảnh trùng với ảnh đã có ({dup})")

    exif = read_exif(data)
    if latitude is None and "latitude" in exif:
        latitude, longitude = exif["latitude"], exif["longitude"]
    cap = _parse_dt(captured_at) or exif.get("captured_at")

    iid = new_image_id()
    rec = Image(
        id=iid, species_id=species_id, user_id=user.id,
        original_path=save_original(data, file.content_type, species_id, iid),
        crop_box=box, plant_part=plant_part, source=source,
        latitude=latitude, longitude=longitude, gps_accuracy=gps_accuracy,
        device=device[:200], image_hash=h, width=img.width, height=img.height,
        captured_at=cap, note=note[:500], client_id=client_id,
    )
    db.add(rec)
    db.commit()
    return rec


@router.get("/mine", response_model=list[ImageOut])
def my_images(status: str | None = None, limit: int = Query(50, le=200), offset: int = 0,
              db: Session = Depends(get_db), user: User = Depends(current_user)):
    stmt = select(Image).where(Image.user_id == user.id)
    if status:
        stmt = stmt.where(Image.status == status)
    return db.scalars(stmt.order_by(Image.uploaded_at.desc()).limit(limit).offset(offset)).all()


@router.get("/mine/stats")
def my_stats(db: Session = Depends(get_db), user: User = Depends(current_user)):
    rows = db.execute(select(Image.status).where(Image.user_id == user.id)).scalars().all()
    return {"total": len(rows), **{s: rows.count(s) for s in ("PENDING", "APPROVED", "REJECTED")}}


def _get_owned(db, image_id, user) -> Image:
    im = db.get(Image, image_id)
    if not im:
        raise HTTPException(404, "Không tìm thấy ảnh")
    if user.role != "ADMIN" and im.user_id != user.id:
        raise HTTPException(403, "Không có quyền với ảnh này")
    return im


@router.patch("/{image_id}", response_model=ImageOut)
def update_image(image_id: str, body: ImageUpdate, db: Session = Depends(get_db), user: User = Depends(current_user)):
    im = _get_owned(db, image_id, user)
    if user.role != "ADMIN" and im.status != "PENDING":
        raise HTTPException(409, "Chỉ sửa được ảnh đang chờ duyệt")
    if body.species_id and body.species_id != im.species_id:
        sp = db.get(Species, body.species_id)
        if not sp or not sp.is_active:
            raise HTTPException(400, "Loài không hợp lệ")
        im.species_id = body.species_id
        place_image(im)
    if body.plant_part:
        if body.plant_part not in PLANT_PARTS:
            raise HTTPException(400, "Bộ phận cây không hợp lệ")
        im.plant_part = body.plant_part
    if body.note is not None:
        im.note = body.note[:500]
    db.commit()
    return im


@router.delete("/{image_id}")
def delete_image(image_id: str, db: Session = Depends(get_db), user: User = Depends(current_user)):
    im = _get_owned(db, image_id, user)
    if user.role != "ADMIN" and im.status != "PENDING":
        raise HTTPException(409, "Chỉ xóa được ảnh đang chờ duyệt")
    abs_path(im.original_path).unlink(missing_ok=True)
    db.delete(im)
    db.commit()
    return {"ok": True}


@router.get("/{image_id}/file")
def image_file(image_id: str, variant: str = "crop", token: str | None = None,
               db: Session = Depends(get_db)):
    """Trả file ảnh. Dùng ?token= để thẻ <img> hiển thị được (thẻ img không gửi header).
    variant=crop: vùng đã crop (thu nhỏ) | original: ảnh gốc (đã xóa EXIF)."""
    if not token:
        raise HTTPException(401, "Vui lòng đăng nhập")
    user = db.get(User, int(decode_token(token)["sub"]))
    if not user or user.status != "ACTIVE":
        raise HTTPException(401, "Vui lòng đăng nhập")
    im = _get_owned(db, image_id, user)
    pil = open_image(abs_path(im.original_path).read_bytes())
    if variant == "crop":
        pil = apply_crop(pil, im.crop_box)
        pil.thumbnail((512, 512))
    else:
        pil.thumbnail((1600, 1600))
    buf = io.BytesIO()
    pil.save(buf, "JPEG", quality=85)  # lưu lại -> không còn EXIF/GPS
    return Response(buf.getvalue(), media_type="image/jpeg", headers={"Cache-Control": "private, max-age=3600"})
