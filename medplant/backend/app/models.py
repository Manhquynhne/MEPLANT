"""Các bảng dữ liệu (tương ứng mục 10 của tài liệu mô tả)."""
import uuid
from datetime import datetime, timezone

from sqlalchemy import JSON, Boolean, DateTime, Float, ForeignKey, Integer, String, Text
from sqlalchemy.orm import Mapped, mapped_column, relationship

from .database import Base


def now():
    return datetime.now(timezone.utc)


def new_image_id():
    return "IMG_" + uuid.uuid4().hex[:12].upper()


class User(Base):
    __tablename__ = "users"
    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    username: Mapped[str] = mapped_column(String(50), unique=True, index=True)
    email: Mapped[str] = mapped_column(String(120), unique=True, index=True)
    password_hash: Mapped[str] = mapped_column(String(255))
    role: Mapped[str] = mapped_column(String(10), default="USER")        # USER / ADMIN
    status: Mapped[str] = mapped_column(String(10), default="ACTIVE")    # ACTIVE / LOCKED
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)


class Species(Base):
    __tablename__ = "species"
    id: Mapped[str] = mapped_column(String(80), primary_key=True)  # vd: ocimum_tenuiflorum (= tên thư mục)
    scientific_name: Mapped[str] = mapped_column(String(150), unique=True)
    common_name: Mapped[str] = mapped_column(String(150), default="")
    other_names: Mapped[str] = mapped_column(String(300), default="")
    family: Mapped[str] = mapped_column(String(100), default="")
    description: Mapped[str] = mapped_column(Text, default="")
    features: Mapped[str] = mapped_column(Text, default="")
    used_parts: Mapped[str] = mapped_column(String(300), default="")
    uses: Mapped[str] = mapped_column(Text, default="")
    toxicity: Mapped[str] = mapped_column(Text, default="")
    lookalikes: Mapped[str] = mapped_column(Text, default="")
    extra_info: Mapped[str] = mapped_column(Text, default="")
    is_active: Mapped[bool] = mapped_column(Boolean, default=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now, onupdate=now)

    images: Mapped[list["SpeciesImage"]] = relationship(cascade="all, delete-orphan", lazy="selectin")


class SpeciesImage(Base):
    """Ảnh đại diện của loài (do Admin cung cấp)."""
    __tablename__ = "species_images"
    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    species_id: Mapped[str] = mapped_column(ForeignKey("species.id"))
    file_path: Mapped[str] = mapped_column(String(300))
    plant_part: Mapped[str] = mapped_column(String(20), default="whole")


class Image(Base):
    """Ảnh do người dùng đóng góp."""
    __tablename__ = "images"
    id: Mapped[str] = mapped_column(String(20), primary_key=True, default=new_image_id)
    species_id: Mapped[str] = mapped_column(ForeignKey("species.id"), index=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id"), index=True)
    original_path: Mapped[str] = mapped_column(String(300))       # tương đối với STORAGE_DIR
    crop_box: Mapped[dict | None] = mapped_column(JSON, nullable=True)  # {x,y,w,h} theo pixel ảnh gốc
    plant_part: Mapped[str] = mapped_column(String(20), default="whole")
    source: Mapped[str] = mapped_column(String(10), default="upload")  # camera / upload / feedback
    latitude: Mapped[float | None] = mapped_column(Float, nullable=True)
    longitude: Mapped[float | None] = mapped_column(Float, nullable=True)
    gps_accuracy: Mapped[float | None] = mapped_column(Float, nullable=True)
    device: Mapped[str] = mapped_column(String(200), default="")
    image_hash: Mapped[str] = mapped_column(String(32), index=True)
    width: Mapped[int] = mapped_column(Integer, default=0)
    height: Mapped[int] = mapped_column(Integer, default=0)
    captured_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    uploaded_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)
    status: Mapped[str] = mapped_column(String(10), default="PENDING", index=True)  # PENDING/APPROVED/REJECTED
    reviewed_by: Mapped[int | None] = mapped_column(ForeignKey("users.id"), nullable=True)
    reviewed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    reject_reason: Mapped[str] = mapped_column(String(300), default="")
    note: Mapped[str] = mapped_column(String(500), default="")
    client_id: Mapped[str | None] = mapped_column(String(64), nullable=True, index=True)  # chống gửi trùng khi đồng bộ offline


class Recognition(Base):
    __tablename__ = "recognitions"
    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    user_id: Mapped[int | None] = mapped_column(ForeignKey("users.id"), nullable=True, index=True)
    image_path: Mapped[str] = mapped_column(String(300))
    crop_box: Mapped[dict | None] = mapped_column(JSON, nullable=True)
    predicted_species: Mapped[str | None] = mapped_column(String(80), nullable=True)
    confidence: Mapped[float] = mapped_column(Float, default=0)
    top_k: Mapped[list] = mapped_column(JSON, default=list)
    is_unknown: Mapped[bool] = mapped_column(Boolean, default=False)
    model_version: Mapped[str] = mapped_column(String(50), default="")
    user_feedback: Mapped[str | None] = mapped_column(String(10), nullable=True)  # CORRECT / WRONG
    corrected_species: Mapped[str | None] = mapped_column(String(80), nullable=True)
    saved: Mapped[bool] = mapped_column(Boolean, default=False, server_default="0", index=True)  # người dùng bấm "Lưu"
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)


class ModelVersion(Base):
    __tablename__ = "model_versions"
    version: Mapped[str] = mapped_column(String(50), primary_key=True)
    config_path: Mapped[str] = mapped_column(String(300))
    dataset_version: Mapped[str] = mapped_column(String(50), default="")
    num_species: Mapped[int] = mapped_column(Integer, default=0)
    accuracy: Mapped[float | None] = mapped_column(Float, nullable=True)
    notes: Mapped[str] = mapped_column(Text, default="")
    is_active: Mapped[bool] = mapped_column(Boolean, default=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)


class SpeciesProposal(Base):
    """User đề xuất loài mới."""
    __tablename__ = "species_proposals"
    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id"))
    scientific_name: Mapped[str] = mapped_column(String(150))
    common_name: Mapped[str] = mapped_column(String(150), default="")
    note: Mapped[str] = mapped_column(Text, default="")
    status: Mapped[str] = mapped_column(String(10), default="PENDING")  # PENDING/ACCEPTED/REJECTED
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)