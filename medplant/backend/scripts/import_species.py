"""Nhập / cập nhật danh sách loài từ file CSV (UTF-8).

Cột bắt buộc: scientific_name
Cột tùy chọn: id, common_name, other_names, family, description, features, used_parts,
              uses, toxicity, lookalikes, extra_info, image  (image = đường dẫn ảnh đại diện)

Chạy từ thư mục backend:
    python -m scripts.import_species duong_dan/species.csv
    python -m scripts.import_species --from-labels model/labels.json   # tạo nhanh loài từ labels.json
"""
import csv
import json
import sys
import uuid
from pathlib import Path

from PIL import Image as PILImage

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from app import config  # noqa: E402
from app.database import Base, SessionLocal, engine  # noqa: E402
from app.models import Species, SpeciesImage  # noqa: E402
from app.routers.species import slugify  # noqa: E402
from app.services import rel_path  # noqa: E402

FIELDS = ["common_name", "other_names", "family", "description", "features", "used_parts",
          "uses", "toxicity", "lookalikes", "extra_info"]


def upsert(db, row: dict):
    sid = (row.get("id") or "").strip() or slugify(row["scientific_name"])
    sp = db.get(Species, sid)
    if not sp:
        sp = Species(id=sid, scientific_name=row["scientific_name"].strip())
        db.add(sp)
    for f in FIELDS:
        if row.get(f):
            setattr(sp, f, row[f].strip())
    img = (row.get("image") or "").strip()
    if img and Path(img).exists():
        pil = PILImage.open(img).convert("RGB")
        pil.thumbnail((1200, 1200))
        p = config.SPECIES_DIR / sid / f"{uuid.uuid4().hex[:10]}.jpg"
        p.parent.mkdir(parents=True, exist_ok=True)
        pil.save(p, "JPEG", quality=88)
        db.add(SpeciesImage(species_id=sid, file_path=rel_path(p)))
    return sid


def main():
    Base.metadata.create_all(engine)
    args = sys.argv[1:]
    with SessionLocal() as db:
        if args and args[0] == "--from-labels":
            labels = json.loads(Path(args[1]).read_text(encoding="utf-8"))
            for x in labels:
                name = x.get("scientific_name", x["id"]) if isinstance(x, dict) else str(x)
                sid = x["id"] if isinstance(x, dict) else str(x)
                upsert(db, {"id": sid, "scientific_name": name.replace("_", " ").capitalize()})
            print(f"Đã nạp {len(labels)} loài từ labels")
        elif args:
            with open(args[0], encoding="utf-8-sig") as f:
                ids = [upsert(db, r) for r in csv.DictReader(f)]
            print(f"Đã nạp/cập nhật {len(ids)} loài")
        else:
            print(__doc__)
            return
        db.commit()


if __name__ == "__main__":
    main()
