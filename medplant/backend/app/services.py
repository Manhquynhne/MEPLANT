"""Lưu/di chuyển file ảnh giữa temporary -> dataset / rejected."""
import shutil
from datetime import datetime, timedelta, timezone
from pathlib import Path

from sqlalchemy import select
from sqlalchemy.orm import Session

from . import config
from .image_utils import hash_distance
from .models import Image

EXT = {"image/jpeg": ".jpg", "image/png": ".png", "image/webp": ".webp"}
STATUS_DIR = {"PENDING": config.TEMP_DIR, "APPROVED": config.DATASET_DIR, "REJECTED": config.REJECTED_DIR}


def abs_path(rel: str) -> Path:
    p = (config.STORAGE_DIR / rel).resolve()
    if config.STORAGE_DIR.resolve() not in p.parents:
        raise ValueError("Đường dẫn không hợp lệ")
    return p


def rel_path(p: Path) -> str:
    return p.resolve().relative_to(config.STORAGE_DIR.resolve()).as_posix()


def save_original(data: bytes, content_type: str, species_id: str, image_id: str) -> str:
    """Lưu ảnh gốc (nguyên byte, giữ EXIF) vào temporary/<species_id>/."""
    p = config.TEMP_DIR / species_id / f"{image_id}{EXT.get(content_type, '.jpg')}"
    p.parent.mkdir(parents=True, exist_ok=True)
    p.write_bytes(data)
    return rel_path(p)


def place_image(img: Image):
    """Đặt file vào đúng thư mục theo status + species hiện tại."""
    src = abs_path(img.original_path)
    dst = STATUS_DIR[img.status] / img.species_id / src.name
    if src != dst:
        dst.parent.mkdir(parents=True, exist_ok=True)
        shutil.move(str(src), str(dst))
        img.original_path = rel_path(dst)


def find_duplicate(db: Session, h: str, exclude_rejected: bool = True) -> str | None:
    """Tìm ảnh gần trùng. Lọc thô theo 4 ký tự đầu không đủ an toàn nên duyệt toàn bộ hash;
    với vài chục nghìn ảnh vẫn rất nhanh."""
    q = select(Image.id, Image.image_hash)
    if exclude_rejected:
        q = q.where(Image.status != "REJECTED")
    for iid, ih in db.execute(q):
        if ih and hash_distance(h, ih) <= config.DUPLICATE_HASH_DISTANCE:
            return iid
    return None


def cleanup_rejected(db: Session) -> int:
    """Xóa file + bản ghi ảnh bị từ chối quá REJECTED_KEEP_DAYS ngày."""
    limit = datetime.now(timezone.utc) - timedelta(days=config.REJECTED_KEEP_DAYS)
    n = 0
    for img in db.scalars(select(Image).where(Image.status == "REJECTED")):
        ra = img.reviewed_at
        if ra and ra.tzinfo is None:
            ra = ra.replace(tzinfo=timezone.utc)
        if ra and ra < limit:
            try:
                abs_path(img.original_path).unlink(missing_ok=True)
            except ValueError:
                pass
            db.delete(img)
            n += 1
    db.commit()
    return n
