"""Cấu hình hệ thống — đọc từ biến môi trường hoặc file .env."""
import os
from pathlib import Path

BASE_DIR = Path(__file__).resolve().parent.parent


def _load_env():
    env = BASE_DIR / ".env"
    if env.exists():
        for line in env.read_text(encoding="utf-8").splitlines():
            line = line.strip()
            if line and not line.startswith("#") and "=" in line:
                k, v = line.split("=", 1)
                os.environ.setdefault(k.strip(), v.strip())


_load_env()


def _get(name, default):
    return os.environ.get(name, default)


# Database: SQLite mặc định. Đổi sang PostgreSQL:
# DATABASE_URL=postgresql+psycopg2://user:pass@localhost:5432/medplant
DATABASE_URL = _get("DATABASE_URL", f"sqlite:///{BASE_DIR / 'medplant.db'}")

SECRET_KEY = _get("SECRET_KEY", "doi-chuoi-nay-khi-trien-khai")
TOKEN_EXPIRE_HOURS = int(_get("TOKEN_EXPIRE_HOURS", "72"))

STORAGE_DIR = Path(_get("STORAGE_DIR", str(BASE_DIR / "storage")))
if not STORAGE_DIR.is_absolute():
    STORAGE_DIR = BASE_DIR / STORAGE_DIR
TEMP_DIR = STORAGE_DIR / "temporary"
DATASET_DIR = STORAGE_DIR / "dataset"
REJECTED_DIR = STORAGE_DIR / "rejected"
SPECIES_DIR = STORAGE_DIR / "species"
RECOGNITION_DIR = STORAGE_DIR / "recognition"
EXPORT_DIR = STORAGE_DIR / "exports"
MODEL_WEB_DIR = BASE_DIR / "model" / "web"  # model ONNX cho nhận diện offline (scripts/export_onnx.py)
for d in (TEMP_DIR, DATASET_DIR, REJECTED_DIR, SPECIES_DIR, RECOGNITION_DIR, EXPORT_DIR, MODEL_WEB_DIR):
    d.mkdir(parents=True, exist_ok=True)

# Ảnh
MAX_UPLOAD_MB = float(_get("MAX_UPLOAD_MB", "10"))
MIN_IMAGE_SIDE = int(_get("MIN_IMAGE_SIDE", "224"))
BLUR_THRESHOLD = float(_get("BLUR_THRESHOLD", "60"))        # phương sai Laplacian
DARK_THRESHOLD = float(_get("DARK_THRESHOLD", "40"))        # độ sáng trung bình 0-255
BRIGHT_THRESHOLD = float(_get("BRIGHT_THRESHOLD", "225"))
DUPLICATE_HASH_DISTANCE = int(_get("DUPLICATE_HASH_DISTANCE", "4"))
REJECTED_KEEP_DAYS = int(_get("REJECTED_KEEP_DAYS", "30"))
ALLOWED_TYPES = {"image/jpeg", "image/png", "image/webp"}

# Giờ chụp trong EXIF thường là giờ địa phương không kèm múi giờ -> mặc định giờ Việt Nam (UTC+7)
EXIF_TZ_OFFSET_HOURS = float(_get("EXIF_TZ_OFFSET_HOURS", "7"))

# Nhận diện
CONFIDENCE_THRESHOLD = float(_get("CONFIDENCE_THRESHOLD", "0.50"))
TOP_K = int(_get("TOP_K", "3"))
# MODEL_ENABLED=false -> dùng model giả để phát triển giao diện khi chưa có GPU/torch
MODEL_ENABLED = _get("MODEL_ENABLED", "true").lower() == "true"
MODEL_CONFIG_RAW = _get("MODEL_CONFIG", "model/config.json")

# CORS — địa chỉ frontend khi chạy dev
CORS_ORIGINS = [o.strip() for o in _get("CORS_ORIGINS", "http://localhost:5173").split(",") if o.strip()]

# Email (quên mật khẩu). Bỏ trống -> link đặt lại in ra console
SMTP_HOST = _get("SMTP_HOST", "")
SMTP_PORT = int(_get("SMTP_PORT", "587"))
SMTP_USER = _get("SMTP_USER", "")
SMTP_PASSWORD = _get("SMTP_PASSWORD", "")
FRONTEND_URL = _get("FRONTEND_URL", "http://localhost:5173")

# Admin tạo tự động lần chạy đầu
INIT_ADMIN_USERNAME = _get("INIT_ADMIN_USERNAME", "admin")
INIT_ADMIN_PASSWORD = _get("INIT_ADMIN_PASSWORD", "admin123")
INIT_ADMIN_EMAIL = _get("INIT_ADMIN_EMAIL", "admin@example.com")


def resolve_path(p) -> Path:
    """Đường dẫn tương đối được tính từ thư mục backend/."""
    p = Path(p)
    return p if p.is_absolute() else BASE_DIR / p


MODEL_CONFIG = resolve_path(MODEL_CONFIG_RAW)
