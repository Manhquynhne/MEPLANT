
"""Xử lý ảnh: đọc, EXIF, kiểm tra chất lượng, hash, crop."""
import io
from dataclasses import dataclass, field
from datetime import datetime

import numpy as np
from fastapi import HTTPException, UploadFile
from PIL import Image as PILImage
from PIL import ImageOps

from . import config

PILImage.MAX_IMAGE_PIXELS = 60_000_000


async def read_upload(file: UploadFile) -> bytes:
    if file.content_type not in config.ALLOWED_TYPES:
        raise HTTPException(
            415,
            "Chỉ hỗ trợ ảnh JPG, JPEG, PNG, WEBP",
        )

    data = await file.read()

    if len(data) > config.MAX_UPLOAD_MB * 1024 * 1024:
        raise HTTPException(
            413,
            f"Ảnh vượt quá {config.MAX_UPLOAD_MB:g} MB",
        )

    return data


def open_image(data: bytes) -> PILImage.Image:
    """Mở ảnh và xử lý đúng chiều EXIF."""
    try:
        img = PILImage.open(io.BytesIO(data))
        img = ImageOps.exif_transpose(img)
        return img.convert("RGB")
    except Exception:
        raise HTTPException(400, "Không đọc được file ảnh")


# ---------------- EXIF ----------------

def _to_deg(value):
    degrees, minutes, seconds = (float(x) for x in value)
    return degrees + minutes / 60 + seconds / 3600


def read_exif(data: bytes) -> dict:
    """Đọc latitude, longitude và captured_at nếu có."""
    result = {}

    try:
        exif = PILImage.open(io.BytesIO(data)).getexif()

        gps = exif.get_ifd(0x8825)

        if gps and 2 in gps and 4 in gps:
            latitude = _to_deg(gps[2])
            longitude = _to_deg(gps[4])

            if gps.get(1) == "S":
                latitude = -latitude

            if gps.get(3) == "W":
                longitude = -longitude

            result["latitude"] = round(latitude, 7)
            result["longitude"] = round(longitude, 7)

        sub = exif.get_ifd(0x8769)
        captured_at = sub.get(0x9003) or exif.get(0x0132)

        if captured_at:
            result["captured_at"] = datetime.strptime(
                str(captured_at).strip("\x00"),
                "%Y:%m:%d %H:%M:%S",
            )

    except Exception:
        pass

    return result


# ---------------- CROP ----------------

def parse_crop(x, y, w, h, img: PILImage.Image) -> dict | None:
    if None in (x, y, w, h):
        return None

    x, y, w, h = (
        int(round(float(value)))
        for value in (x, y, w, h)
    )

    x = max(0, x)
    y = max(0, y)

    w = min(w, img.width - x)
    h = min(h, img.height - y)

    if w < 10 or h < 10:
        raise HTTPException(400, "Vùng crop không hợp lệ")

    return {
        "x": x,
        "y": y,
        "w": w,
        "h": h,
    }


def apply_crop(
    img: PILImage.Image,
    box: dict | None,
) -> PILImage.Image:
    """Crop vùng cây; nếu không có box thì lấy hình vuông chính giữa."""
    if not box:
        side = min(img.size)

        box = {
            "x": (img.width - side) // 2,
            "y": (img.height - side) // 2,
            "w": side,
            "h": side,
        }

    return img.crop(
        (
            box["x"],
            box["y"],
            box["x"] + box["w"],
            box["y"] + box["h"],
        )
    )


def to_model_input(
    img: PILImage.Image,
    box: dict | None,
    size: int = 224,
) -> PILImage.Image:
    """
    Chỉ crop ảnh, không resize tại đây.

    predictor.py sẽ thực hiện:
    1. Resize cạnh ngắn thành 224.
    2. Bicubic interpolation.
    3. Center crop 224x224.
    4. Chuyển RGB thành NCHW float32.
    """
    return apply_crop(img, box)


# ---------------- QUALITY ----------------

@dataclass
class Quality:
    width: int
    height: int
    sharpness: float
    brightness: float
    errors: list = field(default_factory=list)
    warnings: list = field(default_factory=list)


def _laplacian_var(gray: np.ndarray) -> float:
    gray = gray.astype(np.float32)

    laplacian = (
        gray[:-2, 1:-1]
        + gray[2:, 1:-1]
        + gray[1:-1, :-2]
        + gray[1:-1, 2:]
        - 4 * gray[1:-1, 1:-1]
    )

    return float(laplacian.var())


def check_quality(
    img: PILImage.Image,
    box: dict | None = None,
) -> Quality:
    region = apply_crop(img, box) if box else img

    width, height = region.size

    small = region.copy()
    small.thumbnail((512, 512))

    gray = np.asarray(small.convert("L"))

    quality = Quality(
        width=width,
        height=height,
        sharpness=round(_laplacian_var(gray), 1),
        brightness=round(float(gray.mean()), 1),
    )

    if min(width, height) < config.MIN_IMAGE_SIDE:
        quality.errors.append(
            f"Vùng ảnh quá nhỏ ({width}×{height}), "
            f"cạnh ngắn cần ≥ {config.MIN_IMAGE_SIDE} pixel"
        )

    if quality.sharpness < config.BLUR_THRESHOLD:
        quality.warnings.append("Ảnh có vẻ bị mờ")

    if quality.brightness < config.DARK_THRESHOLD:
        quality.warnings.append("Ảnh quá tối")
    elif quality.brightness > config.BRIGHT_THRESHOLD:
        quality.warnings.append("Ảnh bị cháy sáng")

    return quality


# ---------------- HASH ----------------

def dhash(
    img: PILImage.Image,
    size: int = 8,
) -> str:
    """Difference hash 64-bit."""
    gray = np.asarray(
        img.convert("L").resize(
            (size + 1, size),
            PILImage.Resampling.LANCZOS,
        ),
        dtype=np.int16,
    )

    bits = (gray[:, 1:] > gray[:, :-1]).flatten()

    return f"{int(''.join('1' if bit else '0' for bit in bits), 2):016x}"


def hash_distance(a: str, b: str) -> int:
    return bin(int(a, 16) ^ int(b, 16)).count("1")


def save_jpeg(
    img: PILImage.Image,
    path,
    quality: int = 92,
):
    path.parent.mkdir(parents=True, exist_ok=True)
    img.save(path, "JPEG", quality=quality)
