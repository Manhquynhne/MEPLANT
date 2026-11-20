"""Chức năng quản trị: duyệt ảnh, người dùng, thống kê, đề xuất loài, model, xuất dataset."""
import csv
import io
import json
import random
import threading
import time
import zipfile
from collections import Counter, defaultdict
from datetime import datetime, timezone
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, Query
from fastapi.concurrency import run_in_threadpool
from fastapi.responses import FileResponse
from pydantic import BaseModel, Field
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from .. import config
from ..database import get_db
from ..image_utils import apply_crop, open_image, to_model_input
from ..ml.predictor import get_predictor, load_predictor
from ..models import Image, ModelVersion, Recognition, Species, SpeciesProposal, User
from ..schemas import ImageOut, ProposalOut, UserOut
from ..security import require_admin
from ..services import abs_path, cleanup_rejected, place_image

router = APIRouter(prefix="/api/admin", tags=["admin"], dependencies=[Depends(require_admin)])


# ================= Duyệt ảnh =================
class AdminImage(ImageOut):
    username: str = ""
    species_name: str = ""


@router.get("/images")
def list_images(status: str | None = "PENDING", species_id: str | None = None, user_id: int | None = None,
                source: str | None = None, page: int = 1, size: int = Query(40, le=200),
                db: Session = Depends(get_db)):
    stmt = select(Image, User.username, Species.scientific_name).join(User, Image.user_id == User.id) \
        .join(Species, Image.species_id == Species.id)
    for col, val in ((Image.status, status), (Image.species_id, species_id), (Image.user_id, user_id), (Image.source, source)):
        if val not in (None, ""):
            stmt = stmt.where(col == val)
    total = db.scalar(select(func.count()).select_from(stmt.subquery()))
    rows = db.execute(stmt.order_by(Image.uploaded_at.desc()).limit(size).offset((page - 1) * size)).all()
    items = [AdminImage(**ImageOut.model_validate(im).model_dump(), username=u, species_name=sn) for im, u, sn in rows]
    return {"total": total, "items": items}


class ReviewIn(BaseModel):
    ids: list[str] = Field(min_length=1, max_length=500)
    action: Literal["approve", "reject", "relabel", "pending"]
    species_id: str | None = None   # bắt buộc với relabel
    reason: str = ""


@router.post("/images/review")
def review(body: ReviewIn, db: Session = Depends(get_db), admin: User = Depends(require_admin)):
    if body.action == "relabel":
        sp = db.get(Species, body.species_id or "")
        if not sp:
            raise HTTPException(400, "Chọn loài để gán lại nhãn")
    if body.action == "reject" and not body.reason.strip():
        raise HTTPException(400, "Nhập lý do từ chối")
    done = 0
    for iid in body.ids:
        im = db.get(Image, iid)
        if not im:
            continue
        if body.action == "approve":
            im.status, im.reject_reason = "APPROVED", ""
        elif body.action == "reject":
            im.status, im.reject_reason = "REJECTED", body.reason.strip()[:300]
        elif body.action == "relabel":
            im.species_id, im.status, im.reject_reason = body.species_id, "APPROVED", ""
        else:
            im.status = "PENDING"
        im.reviewed_by, im.reviewed_at = admin.id, datetime.now(timezone.utc)
        place_image(im)
        done += 1
    db.commit()
    return {"updated": done}


# ================= Người dùng =================
class UserAdminOut(UserOut):
    images_total: int = 0
    images_approved: int = 0


class UserPatch(BaseModel):
    status: Literal["ACTIVE", "LOCKED"] | None = None
    role: Literal["USER", "ADMIN"] | None = None


@router.get("/users", response_model=list[UserAdminOut])
def list_users(q: str = "", db: Session = Depends(get_db)):
    stmt = select(User)
    if q:
        stmt = stmt.where(User.username.ilike(f"%{q}%") | User.email.ilike(f"%{q}%"))
    users = db.scalars(stmt.order_by(User.created_at.desc())).all()
    counts = defaultdict(Counter)
    for uid, st in db.execute(select(Image.user_id, Image.status)):
        counts[uid][st] += 1
    return [UserAdminOut(**UserOut.model_validate(u).model_dump(),
                         images_total=sum(counts[u.id].values()), images_approved=counts[u.id]["APPROVED"])
            for u in users]


@router.patch("/users/{user_id}", response_model=UserOut)
def patch_user(user_id: int, body: UserPatch, db: Session = Depends(get_db), admin: User = Depends(require_admin)):
    u = db.get(User, user_id)
    if not u:
        raise HTTPException(404, "Không tìm thấy người dùng")
    if u.id == admin.id:
        raise HTTPException(400, "Không thể tự khóa hoặc tự hạ quyền chính mình")
    if body.status:
        u.status = body.status
    if body.role:
        u.role = body.role
    db.commit()
    return u


# ================= Thống kê =================
@router.get("/stats")
def stats(db: Session = Depends(get_db)):
    per = defaultdict(Counter)
    for sid, st in db.execute(select(Image.species_id, Image.status)):
        per[sid][st] += 1
    species = db.scalars(select(Species).order_by(Species.scientific_name)).all()
    by_species = [{"species_id": s.id, "scientific_name": s.scientific_name, "common_name": s.common_name,
                   "is_active": s.is_active, "pending": per[s.id]["PENDING"], "approved": per[s.id]["APPROVED"],
                   "rejected": per[s.id]["REJECTED"]} for s in species]

    recs = db.execute(select(Recognition.predicted_species, Recognition.user_feedback,
                             Recognition.corrected_species, Recognition.is_unknown)).all()
    fb = [r for r in recs if r.user_feedback]
    confusion = Counter((r.predicted_species, r.corrected_species) for r in fb if r.user_feedback == "WRONG")

    points = db.execute(select(Image.id, Image.species_id, Image.latitude, Image.longitude, Image.status)
                        .where(Image.latitude.is_not(None), Image.status != "REJECTED").limit(5000)).all()
    return {
        "totals": {
            "users": db.scalar(select(func.count()).select_from(User)),
            "species_active": sum(1 for s in species if s.is_active),
            "images_pending": sum(c["PENDING"] for c in per.values()),
            "images_approved": sum(c["APPROVED"] for c in per.values()),
            "images_rejected": sum(c["REJECTED"] for c in per.values()),
            "recognitions": len(recs),
            "unknown_rate": round(sum(r.is_unknown for r in recs) / len(recs), 4) if recs else 0,
            "feedback_count": len(fb),
            "feedback_accuracy": round(sum(r.user_feedback == "CORRECT" for r in fb) / len(fb), 4) if fb else None,
        },
        "by_species": by_species,
        "confusions": [{"predicted": p, "actual": a, "count": n} for (p, a), n in confusion.most_common(20)],
        "points": [dict(r._mapping) for r in points],
    }


# ================= Đề xuất loài =================
class ProposalPatch(BaseModel):
    status: Literal["ACCEPTED", "REJECTED"]


@router.get("/proposals", response_model=list[ProposalOut])
def proposals(status: str = "PENDING", db: Session = Depends(get_db)):
    return db.scalars(select(SpeciesProposal).where(SpeciesProposal.status == status)
                      .order_by(SpeciesProposal.created_at.desc())).all()


@router.patch("/proposals/{pid}", response_model=ProposalOut)
def patch_proposal(pid: int, body: ProposalPatch, db: Session = Depends(get_db)):
    p = db.get(SpeciesProposal, pid)
    if not p:
        raise HTTPException(404, "Không tìm thấy đề xuất")
    p.status = body.status
    db.commit()
    return p


# ================= Model =================
class ModelIn(BaseModel):
    model_config = {"protected_namespaces": ()}
    version: str = Field(min_length=1, max_length=50)
    config_path: str
    dataset_version: str = ""
    num_species: int = 0
    accuracy: float | None = None
    notes: str = ""


class ModelOut(ModelIn):
    model_config = {"from_attributes": True, "protected_namespaces": ()}
    is_active: bool
    created_at: datetime


@router.get("/models", response_model=list[ModelOut])
def list_models(db: Session = Depends(get_db)):
    return db.scalars(select(ModelVersion).order_by(ModelVersion.created_at.desc())).all()


@router.post("/models", response_model=ModelOut)
def add_model(body: ModelIn, db: Session = Depends(get_db)):
    if db.get(ModelVersion, body.version):
        raise HTTPException(409, "Phiên bản đã tồn tại")
    if not config.resolve_path(body.config_path).exists():
        raise HTTPException(400, f"Không thấy file cấu hình: {body.config_path}")
    m = ModelVersion(**body.model_dump())
    db.add(m)
    db.commit()
    return m


@router.post("/models/{version}/activate")
async def activate_model(version: str, db: Session = Depends(get_db)):
    m = db.get(ModelVersion, version)
    if not m:
        raise HTTPException(404, "Không tìm thấy phiên bản")
    labels = list(db.scalars(select(Species.id).where(Species.is_active.is_(True))))
    try:
        p = await run_in_threadpool(load_predictor, config.resolve_path(m.config_path), config.MODEL_ENABLED, labels)
    except Exception as e:  # model cũ vẫn chạy tiếp
        raise HTTPException(500, f"Không nạp được model: {e}")
    if p.version == "dummy" and config.MODEL_ENABLED:
        raise HTTPException(500, "Không nạp được model, xem log server")
    for other in db.scalars(select(ModelVersion)):
        other.is_active = other.version == version
    db.commit()
    return {"active": version, "loaded": p.version}


# ================= Xuất dataset =================
class ExportIn(BaseModel):
    val_ratio: float = Field(0.15, ge=0, le=0.5)
    test_ratio: float = Field(0.15, ge=0, le=0.5)
    seed: int = 42
    mode: Literal["crop224", "crop", "original"] = "crop224"
    min_images: int = 0  # bỏ loài có ít ảnh hơn số này


def _build_export(body: ExportIn, rows):
    version = datetime.now().strftime("ds_%Y%m%d_%H%M%S")
    out = config.EXPORT_DIR / f"{version}.zip"
    groups = defaultdict(list)
    for im in rows:
        groups[im.species_id].append(im)
    rng = random.Random(body.seed)
    meta = io.StringIO()
    w = csv.writer(meta)
    w.writerow(["image_id", "split", "species_id", "plant_part", "source", "latitude", "longitude",
                "captured_at", "user_id", "crop_x", "crop_y", "crop_w", "crop_h", "file"])
    labels = []
    with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED) as z:
        for sid in sorted(groups):
            items = groups[sid]
            if len(items) < body.min_images:
                continue
            labels.append(sid)
            rng.shuffle(items)
            n = len(items)
            n_test, n_val = round(n * body.test_ratio), round(n * body.val_ratio)
            for i, im in enumerate(items):
                split = "test" if i < n_test else "val" if i < n_test + n_val else "train"
                src = abs_path(im.original_path)
                if body.mode == "original":
                    name = f"{split}/{sid}/{src.name}"
                    z.write(src, name)
                else:
                    pil = open_image(src.read_bytes())
                    if body.mode == "crop224":
                        pil = to_model_input(pil, im.crop_box)
                    else:
                        pil = apply_crop(pil, im.crop_box)
                    buf = io.BytesIO()
                    pil.save(buf, "JPEG", quality=95)
                    name = f"{split}/{sid}/{im.id}.jpg"
                    z.writestr(name, buf.getvalue())
                cb = im.crop_box or {}
                w.writerow([im.id, split, sid, im.plant_part, im.source, im.latitude, im.longitude,
                            im.captured_at.isoformat() if im.captured_at else "", im.user_id,
                            cb.get("x"), cb.get("y"), cb.get("w"), cb.get("h"), name])
        z.writestr("metadata.csv", meta.getvalue())
        z.writestr("labels.json", json.dumps(labels, ensure_ascii=False, indent=2))
    return out


@router.post("/export")
async def export_dataset(body: ExportIn, db: Session = Depends(get_db)):
    rows = db.scalars(select(Image).where(Image.status == "APPROVED")).all()
    if not rows:
        raise HTTPException(400, "Chưa có ảnh nào được duyệt")
    path = await run_in_threadpool(_build_export, body, rows)
    return FileResponse(path, filename=path.name, media_type="application/zip")


# ================= Đánh giá model trên ảnh thật =================
# Chạy model đang dùng lên mọi ảnh ĐÃ DUYỆT (nhãn Admin = đáp án). Chạy nền vì mỗi ảnh mất ~0,5 s trên CPU.
_eval_lock = threading.Lock()
_eval = {"running": False, "done": 0, "total": 0, "started_at": None, "finished_at": None,
         "result": None, "error": None}


class EvaluateIn(BaseModel):
    max_images: int = Field(5000, ge=1, le=50000)
    source: Literal["", "camera", "upload", "recognize", "feedback"] = ""   # lọc theo nguồn ảnh (rỗng = tất cả)


def _pct(a, b):
    return round(100 * a / b, 2) if b else None


def _run_evaluation(items, names, model_version, tau, tau_high):
    predictor = get_predictor()
    rows, per_sp, conf_pairs = [], defaultdict(lambda: [0, 0]), Counter()
    lv = {"unknown": [0, 0], "uncertain": [0, 0], "high": [0, 0]}      # [số ảnh, số đúng]
    top1 = top3 = skipped = 0
    try:
        for iid, sid, path, box, src in items:
            try:
                img = open_image(abs_path(path).read_bytes())
                preds = predictor.predict(to_model_input(img, box))
            except Exception:
                skipped += 1
                _eval["done"] += 1
                continue
            pred, conf = preds[0]
            ok1 = pred == sid
            ok3 = sid in [p for p, _ in preds[:3]]
            level = "unknown" if conf < tau else ("high" if conf >= tau_high else "uncertain")
            top1 += ok1; top3 += ok3
            lv[level][0] += 1; lv[level][1] += ok1
            per_sp[sid][0] += 1; per_sp[sid][1] += ok1
            if not ok1:
                conf_pairs[(sid, pred)] += 1
            rows.append([iid, src, sid, pred, f"{conf:.4f}", int(ok1), int(ok3), level,
                         preds[1][0] if len(preds) > 1 else "", f"{preds[1][1]:.4f}" if len(preds) > 1 else ""])
            _eval["done"] += 1

        n = len(rows)
        answered = lv["uncertain"][0] + lv["high"][0]
        answered_ok = lv["uncertain"][1] + lv["high"][1]
        buf = io.StringIO()
        w = csv.writer(buf)
        w.writerow(["image_id", "source", "true_species", "pred_species", "confidence", "top1_correct",
                    "top3_correct", "level", "second_species", "second_confidence"])
        w.writerows(rows)
        _eval["result"] = {
            "model_version": model_version, "tau": tau, "tau_high": tau_high,
            "n": n, "skipped": skipped,
            "top1": _pct(top1, n), "top3": _pct(top3, n),
            "answered_pct": _pct(answered, n), "answered_acc": _pct(answered_ok, answered),
            "levels": [{"level": k, "count": v[0], "pct": _pct(v[0], n), "acc": _pct(v[1], v[0]),
                        "wrong": v[0] - v[1]} for k, v in lv.items()],
            "by_species": sorted(
                [{"species_id": sid, "name": names.get(sid, sid), "n": a, "correct": c, "acc": _pct(c, a)}
                 for sid, (a, c) in per_sp.items()], key=lambda r: (r["acc"] or 0, -r["n"])),
            "confusions": [{"actual": a, "actual_name": names.get(a, a), "predicted": p,
                            "predicted_name": names.get(p, p), "count": k}
                           for (a, p), k in conf_pairs.most_common(20)],
            "csv": buf.getvalue(),
        }
    except Exception as e:
        _eval["error"] = str(e)
    finally:
        _eval["running"] = False
        _eval["finished_at"] = datetime.now(timezone.utc).isoformat()


@router.post("/evaluate")
def start_evaluation(body: EvaluateIn, db: Session = Depends(get_db)):
    predictor = get_predictor()
    if predictor is None or getattr(predictor, "version", "") == "dummy":
        raise HTTPException(503, "Model chưa sẵn sàng")
    with _eval_lock:
        if _eval["running"]:
            raise HTTPException(409, "Đang đánh giá, hãy chờ lượt hiện tại xong")
        stmt = select(Image).where(Image.status == "APPROVED")
        if body.source:
            stmt = stmt.where(Image.source == body.source)
        imgs = db.scalars(stmt.order_by(Image.uploaded_at.desc()).limit(body.max_images)).all()
        known = set(predictor.labels)
        items = [(im.id, im.species_id, im.original_path, im.crop_box, im.source) for im in imgs]
        not_in_model = sum(1 for it in items if it[1] not in known)
        items = [it for it in items if it[1] in known]  # loài mới chưa có trong model thì không chấm được
        if not items:
            raise HTTPException(400, "Chưa có ảnh đã duyệt nào thuộc các loài của model")
        names = {s.id: (s.common_name or s.scientific_name) for s in db.scalars(select(Species))}
        _eval.update(running=True, done=0, total=len(items), started_at=datetime.now(timezone.utc).isoformat(),
                     finished_at=None, result=None, error=None, not_in_model=not_in_model)
        threading.Thread(target=_run_evaluation, daemon=True,
                         args=(items, names, predictor.version,
                               float(getattr(predictor, "tau", config.CONFIDENCE_THRESHOLD)),
                               float(getattr(predictor, "tau_high", 0.75)))).start()
    return {"started": True, "total": len(items), "not_in_model": not_in_model}


@router.get("/evaluate")
def evaluation_status():
    """Tiến độ + kết quả lần đánh giá gần nhất (giữ trong bộ nhớ đến khi server khởi động lại)."""
    return {k: v for k, v in _eval.items()}


@router.post("/cleanup-rejected")
def cleanup(db: Session = Depends(get_db)):
    return {"deleted": cleanup_rejected(db)}