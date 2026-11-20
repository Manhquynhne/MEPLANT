"""Xử lý ảnh: đọc, EXIF, kiểm tra chất lượng, hash chống trùng, crop + resize."""
import io
from dataclasses import dataclass, field
from datetime import datetime

import numpy as np
from fastapi import HTTPException, UploadFile
from PIL import Image as PILImage
from PIL import ImageOps

from . import config

PILImage.MAX_IMAGE_PIXELS = 60_000_000  # chống ảnh "bom" giải nén


async def read_upload(file: UploadFile) -> bytes:
    if file.content_type not in config.ALLOWED_TYPES:
        raise HTTPException(415, "Chỉ hỗ trợ ảnh JPG, JPEG, PNG, WEBP")
    data = await file.read()
    if len(data) > config.MAX_UPLOAD_MB * 1024 * 1024:
        raise HTTPException(413, f"Ảnh vượt quá {config.MAX_UPLOAD_MB:g} MB")
    return data


def open_image(data: bytes) -> PILImage.Image:
    """Mở ảnh và xoay đúng chiều theo EXIF (trình duyệt cũng hiển thị như vậy,
    nên tọa độ crop từ giao diện khớp với ảnh này)."""
    try:
        img = PILImage.open(io.BytesIO(data))
        img = ImageOps.exif_transpose(img)
        return img.convert("RGB")
    except Exception:
        raise HTTPException(400, "Không đọc được file ảnh")


# ---------------- EXIF ----------------
def _to_deg(v):
    d, m, s = (float(x) for x in v)
    return d + m / 60 + s / 3600


def read_exif(data: bytes) -> dict:
    """Trả về {latitude, longitude, captured_at} nếu ảnh có EXIF."""
    out = {}
    try:
        exif = PILImage.open(io.BytesIO(data)).getexif()
        gps = exif.get_ifd(0x8825)
        if gps and 2 in gps and 4 in gps:
            lat, lon = _to_deg(gps[2]), _to_deg(gps[4])
            if gps.get(1) == "S":
                lat = -lat
            if gps.get(3) == "W":
                lon = -lon
            out["latitude"], out["longitude"] = round(lat, 7), round(lon, 7)
        sub = exif.get_ifd(0x8769)
        dt = sub.get(0x9003) or exif.get(0x0132)
        if dt:
            out["captured_at"] = datetime.strptime(str(dt).strip("\x00"), "%Y:%m:%d %H:%M:%S")
    except Exception:
        pass
    return out


# ---------------- Crop ----------------
def parse_crop(x, y, w, h, img: PILImage.Image) -> dict | None:
    if None in (x, y, w, h):
        return None
    x, y, w, h = (int(round(float(v))) for v in (x, y, w, h))
    x, y = max(0, x), max(0, y)
    w, h = min(w, img.width - x), min(h, img.height - y)
    if w < 10 or h < 10:
        raise HTTPException(400, "Vùng crop không hợp lệ")
    return {"x": x, "y": y, "w": w, "h": h}


def apply_crop(img: PILImage.Image, box: dict | None) -> PILImage.Image:
    if not box:
        # mặc định: hình vuông lớn nhất ở giữa ảnh
        s = min(img.size)
        box = {"x": (img.width - s) // 2, "y": (img.height - s) // 2, "w": s, "h": s}
    return img.crop((box["x"], box["y"], box["x"] + box["w"], box["y"] + box["h"]))


def to_model_input(img: PILImage.Image, box: dict | None, size: int = 224) -> PILImage.Image:
    """Ảnh gốc -> crop vùng cây -> resize 224×224 (phần chuẩn hóa màu do preprocess của model làm)."""
    return apply_crop(img, box).resize((size, size), PILImage.BICUBIC)


# ---------------- Chất lượng ----------------
@dataclass
class Quality:
    width: int
    height: int
    sharpness: float
    brightness: float
    errors: list = field(default_factory=list)    # lỗi bắt buộc -> không nhận
    warnings: list = field(default_factory=list)  # cảnh báo -> người dùng tự quyết


def _laplacian_var(gray: np.ndarray) -> float:
    g = gray.astype(np.float32)
    lap = (g[:-2, 1:-1] + g[2:, 1:-1] + g[1:-1, :-2] + g[1:-1, 2:] - 4 * g[1:-1, 1:-1])
    return float(lap.var())


def check_quality(img: PILImage.Image, box: dict | None = None) -> Quality:
    region = apply_crop(img, box) if box else img
    w, h = region.size
    small = region.copy()
    small.thumbnail((512, 512))
    gray = np.asarray(small.convert("L"))
    q = Quality(w, h, round(_laplacian_var(gray), 1), round(float(gray.mean()), 1))
    if min(w, h) < config.MIN_IMAGE_SIDE:
        q.errors.append(f"Vùng ảnh quá nhỏ ({w}×{h}), cạnh ngắn cần ≥ {config.MIN_IMAGE_SIDE} pixel")
    if q.sharpness < config.BLUR_THRESHOLD:
        q.warnings.append("Ảnh có vẻ bị mờ")
    if q.brightness < config.DARK_THRESHOLD:
        q.warnings.append("Ảnh quá tối")
    elif q.brightness > config.BRIGHT_THRESHOLD:
        q.warnings.append("Ảnh bị cháy sáng")
    return q


def dhash(img: PILImage.Image, size: int = 8) -> str:
    """Difference hash 64 bit dạng hex — dùng phát hiện ảnh trùng/gần trùng."""
    g = np.asarray(img.convert("L").resize((size + 1, size), PILImage.LANCZOS), dtype=np.int16)
    bits = (g[:, 1:] > g[:, :-1]).flatten()
    return f"{int(''.join('1' if b else '0' for b in bits), 2):016x}"


def hash_distance(a: str, b: str) -> int:
    return bin(int(a, 16) ^ int(b, 16)).count("1")


def save_jpeg(img: PILImage.Image, path, quality: int = 92):
    path.parent.mkdir(parents=True, exist_ok=True)
    img.save(path, "JPEG", quality=quality)
