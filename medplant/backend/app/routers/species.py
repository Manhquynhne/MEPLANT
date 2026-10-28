import re
import unicodedata
import uuid

from fastapi import APIRouter, Depends, File, Form, HTTPException, UploadFile
from pydantic import BaseModel, Field, ValidationError
from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session

from .. import config
from ..database import get_db
from ..image_utils import open_image, read_upload, save_jpeg
from ..models import Image, Species, SpeciesImage, SpeciesProposal, User
from ..schemas import PLANT_PARTS, ProposalIn, ProposalOut, SpeciesBrief, SpeciesIn, SpeciesOut
from ..security import current_user, optional_user, require_admin
from ..services import abs_path, rel_path

router = APIRouter(prefix="/api/species", tags=["species"])


def slugify(name: str) -> str:
    s = unicodedata.normalize("NFKD", name).encode("ascii", "ignore").decode().lower()
    return re.sub(r"[^a-z0-9]+", "_", s).strip("_")[:80]


# ---------- Công khai (kể cả Khách) ----------
@router.get("", response_model=list[SpeciesBrief])
def list_species(q: str = "", family: str = "", include_inactive: bool = False,
                 db: Session = Depends(get_db), user: User | None = Depends(optional_user)):
    stmt = select(Species)
    if not (include_inactive and user and user.role == "ADMIN"):
        stmt = stmt.where(Species.is_active.is_(True))
    if q:
        like = f"%{q.strip()}%"
        stmt = stmt.where(or_(Species.scientific_name.ilike(like), Species.common_name.ilike(like),
                              Species.other_names.ilike(like), Species.uses.ilike(like)))
    if family:
        stmt = stmt.where(Species.family == family)
    return db.scalars(stmt.order_by(Species.scientific_name)).all()


@router.get("/families", response_model=list[str])
def families(db: Session = Depends(get_db)):
    rows = db.scalars(select(Species.family).where(Species.is_active.is_(True), Species.family != "").distinct())
    return sorted(rows)


@router.get("/{species_id}", response_model=SpeciesOut)
def get_species(species_id: str, db: Session = Depends(get_db)):
    sp = db.get(Species, species_id)
    if not sp:
        raise HTTPException(404, "Không tìm thấy loài")
    return sp


# ---------- Đề xuất loài mới (User) ----------
@router.post("/proposals", response_model=ProposalOut)
def propose(body: ProposalIn, db: Session = Depends(get_db), user: User = Depends(current_user)):
    p = SpeciesProposal(user_id=user.id, **body.model_dump())
    db.add(p)
    db.commit()
    return p


# ---------- Admin ----------
@router.post("", response_model=SpeciesOut)
def create_species(body: SpeciesIn, db: Session = Depends(get_db), _: User = Depends(require_admin)):
    sid = body.id or slugify(body.scientific_name)
    if db.get(Species, sid) or db.scalar(select(Species).where(Species.scientific_name == body.scientific_name)):
        raise HTTPException(409, "Loài đã tồn tại")
    sp = Species(id=sid, **body.model_dump(exclude={"id"}))
    db.add(sp)
    db.commit()
    (config.TEMP_DIR / sid).mkdir(exist_ok=True)
    (config.DATASET_DIR / sid).mkdir(exist_ok=True)
    return sp


class ImportIn(BaseModel):
    rows: list[dict] = Field(min_length=1, max_length=2000)
    update_existing: bool = True


@router.post("/import")
def import_species(body: ImportIn, db: Session = Depends(get_db), _: User = Depends(require_admin)):
    """Nhập nhiều loài một lần (frontend đọc file Excel/CSV rồi gửi lên dạng JSON).
    Khớp loài đã có theo mã loài (id) hoặc tên khoa học. Lỗi ở dòng nào báo dòng đó, các dòng khác vẫn nhập."""
    created = updated = skipped = 0
    errors = []
    seen, seen_names = set(), set()
    for n, raw in enumerate(body.rows, start=2):  # dòng 1 trong file là tiêu đề
        i = raw.pop("_row", n)  # số dòng thật trong file Excel/CSV
        row = {k: ("" if v is None else str(v).strip()) for k, v in raw.items()}
        row["id"] = row.get("id") or None
        try:
            data = SpeciesIn(**row)
        except ValidationError as e:
            errors.append({"row": i, "message": "; ".join(f"{'.'.join(map(str, x['loc']))}: {x['msg']}" for x in e.errors())})
            continue
        sid = data.id or slugify(data.scientific_name)
        if not sid:
            errors.append({"row": i, "message": "Không tạo được mã loài từ tên khoa học"})
            continue
        if sid in seen:
            errors.append({"row": i, "message": f"Trùng loài '{sid}' với dòng phía trên trong file"})
            continue
        seen.add(sid)
        fields = data.model_dump(exclude={"id"})
        sp = db.get(Species, sid) or db.scalar(select(Species).where(Species.scientific_name == data.scientific_name))
        if sp and not body.update_existing:
            skipped += 1
            continue
        other = db.scalar(select(Species).where(Species.scientific_name == data.scientific_name))
        if (other and sp and other.id != sp.id) or data.scientific_name.lower() in seen_names:
            errors.append({"row": i, "message": "Tên khoa học trùng với một loài khác"})
            continue
        seen_names.add(data.scientific_name.lower())
        if sp:
            # chỉ ghi đè các ô có dữ liệu, ô trống giữ nguyên thông tin cũ
            for k, v in fields.items():
                if v:
                    setattr(sp, k, v)
            sp.is_active = True
        else:
            db.add(Species(id=sid, **fields))
            db.flush()
        if sp:
            updated += 1
        else:
            created += 1
            (config.TEMP_DIR / sid).mkdir(exist_ok=True)
            (config.DATASET_DIR / sid).mkdir(exist_ok=True)
    db.commit()
    return {"created": created, "updated": updated, "skipped": skipped, "errors": errors}


@router.put("/{species_id}", response_model=SpeciesOut)
def update_species(species_id: str, body: SpeciesIn, db: Session = Depends(get_db), _: User = Depends(require_admin)):
    sp = db.get(Species, species_id)
    if not sp:
        raise HTTPException(404, "Không tìm thấy loài")
    for k, v in body.model_dump(exclude={"id"}).items():
        setattr(sp, k, v)
    db.commit()
    return sp


@router.delete("/{species_id}")
def delete_species(species_id: str, hard: bool = False, db: Session = Depends(get_db), _: User = Depends(require_admin)):
    """Mặc định xóa mềm (ẩn). Chỉ cho xóa hẳn khi loài chưa có ảnh đóng góp nào."""
    sp = db.get(Species, species_id)
    if not sp:
        raise HTTPException(404, "Không tìm thấy loài")
    if hard:
        if db.scalar(select(func.count()).select_from(Image).where(Image.species_id == species_id)):
            raise HTTPException(409, "Loài đã có ảnh, chỉ được ẩn (xóa mềm)")
        for im in sp.images:
            abs_path(im.file_path).unlink(missing_ok=True)
        db.delete(sp)
    else:
        sp.is_active = False
    db.commit()
    return {"ok": True}


@router.post("/{species_id}/restore", response_model=SpeciesOut)
def restore_species(species_id: str, db: Session = Depends(get_db), _: User = Depends(require_admin)):
    sp = db.get(Species, species_id)
    if not sp:
        raise HTTPException(404, "Không tìm thấy loài")
    sp.is_active = True
    db.commit()
    return sp


@router.post("/{species_id}/images", response_model=SpeciesOut)
async def add_species_image(species_id: str, file: UploadFile = File(...), plant_part: str = Form("whole"),
                            db: Session = Depends(get_db), _: User = Depends(require_admin)):
    sp = db.get(Species, species_id)
    if not sp:
        raise HTTPException(404, "Không tìm thấy loài")
    img = open_image(await read_upload(file))
    img.thumbnail((1200, 1200))
    p = config.SPECIES_DIR / species_id / f"{uuid.uuid4().hex[:10]}.jpg"
    save_jpeg(img, p, 88)
    db.add(SpeciesImage(species_id=species_id, file_path=rel_path(p),
                        plant_part=plant_part if plant_part in PLANT_PARTS else "whole"))
    db.commit()
    db.refresh(sp)
    return sp


@router.delete("/{species_id}/images/{image_id}", response_model=SpeciesOut)
def delete_species_image(species_id: str, image_id: int, db: Session = Depends(get_db), _: User = Depends(require_admin)):
    im = db.get(SpeciesImage, image_id)
    if not im or im.species_id != species_id:
        raise HTTPException(404, "Không tìm thấy ảnh")
    abs_path(im.file_path).unlink(missing_ok=True)
    db.delete(im)
    db.commit()
    sp = db.get(Species, species_id)
    db.refresh(sp)
    return sp
