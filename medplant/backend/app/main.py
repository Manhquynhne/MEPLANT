import json
import logging
from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from sqlalchemy import select

from . import config
from .database import Base, SessionLocal, engine
from .ml.predictor import load_predictor
from .models import ModelVersion, Species, User
from .routers import admin, auth, images, recognition, species
from .security import hash_password
from .services import cleanup_rejected

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")
log = logging.getLogger("app")

SEED_FILE = config.BASE_DIR / "model" / "species_seed.json"
FRONTEND_DIST = config.BASE_DIR.parent / "frontend" / "dist"


def init_data():
    Base.metadata.create_all(engine)
    with SessionLocal() as db:
        if not db.scalar(select(User).where(User.role == "ADMIN")):
            db.add(User(username=config.INIT_ADMIN_USERNAME, email=config.INIT_ADMIN_EMAIL,
                        password_hash=hash_password(config.INIT_ADMIN_PASSWORD), role="ADMIN"))
            log.warning("Đã tạo admin mặc định '%s' — HÃY ĐỔI MẬT KHẨU", config.INIT_ADMIN_USERNAME)
        if not db.scalar(select(Species)) and SEED_FILE.exists():
            for item in json.loads(SEED_FILE.read_text(encoding="utf-8")):
                db.add(Species(**item))
            log.info("Đã nạp danh sách loài từ %s", SEED_FILE.name)
        db.commit()
        n = cleanup_rejected(db)
        if n:
            log.info("Đã xóa %d ảnh bị từ chối quá hạn", n)

        active = db.scalar(select(ModelVersion).where(ModelVersion.is_active.is_(True)))
        cfg = config.resolve_path(active.config_path) if active else config.MODEL_CONFIG
        labels = list(db.scalars(select(Species.id).where(Species.is_active.is_(True))))
        load_predictor(cfg, config.MODEL_ENABLED, labels)


@asynccontextmanager
async def lifespan(_: FastAPI):
    init_data()
    yield


app = FastAPI(title="Ứng dụng cây thuốc — BioCLIP", lifespan=lifespan)
app.add_middleware(CORSMiddleware, allow_origins=config.CORS_ORIGINS, allow_credentials=True,
                   allow_methods=["*"], allow_headers=["*"])

for r in (auth.router, species.router, images.router, recognition.router, admin.router):
    app.include_router(r)

# ảnh đại diện loài: công khai
app.mount("/files/species", StaticFiles(directory=config.SPECIES_DIR), name="species-files")
# model ONNX để điện thoại tải về nhận diện offline
config.MODEL_WEB_DIR.mkdir(parents=True, exist_ok=True)
app.mount("/files/model", StaticFiles(directory=config.MODEL_WEB_DIR), name="model-files")


@app.get("/api/model/offline")
def offline_model_info():
    """Thông tin model offline (tạo bằng: python -m scripts.export_onnx)."""
    meta_p = config.MODEL_WEB_DIR / "meta.json"
    if not meta_p.exists():
        return {"available": False}
    meta = json.loads(meta_p.read_text(encoding="utf-8"))
    f = config.MODEL_WEB_DIR / meta["file"]
    if not f.exists():
        return {"available": False}
    return {
        "available": True, "version": meta["version"], "size_bytes": f.stat().st_size,
        "url": f"/files/model/{meta['file']}?v={meta['version']}-{int(f.stat().st_mtime)}",
        "labels": meta["labels"], "mean": meta["mean"], "std": meta["std"],
        "image_size": meta.get("image_size", 224),
        "threshold": meta.get("threshold", config.CONFIDENCE_THRESHOLD),
        "threshold_high": meta.get("threshold_high", 0.75),
        "top_k": meta.get("top_k", config.TOP_K),
    }


@app.get("/api/health")
def health():
    from .ml.predictor import get_predictor
    p = get_predictor()
    return {"ok": True, "model": p.version if p else None,
            "threshold": getattr(p, "tau", config.CONFIDENCE_THRESHOLD),
            "threshold_high": getattr(p, "tau_high", None)}


# phục vụ giao diện đã build (npm run build) -> chạy 1 server duy nhất khi triển khai
if FRONTEND_DIST.exists():
    app.mount("/assets", StaticFiles(directory=FRONTEND_DIST / "assets"), name="assets")

    @app.get("/{path:path}", include_in_schema=False)
    def spa(path: str):
        f = (FRONTEND_DIST / path).resolve()
        if path and f.is_file() and FRONTEND_DIST.resolve() in f.parents:
            return FileResponse(f)
        return FileResponse(FRONTEND_DIST / "index.html")
