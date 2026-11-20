from datetime import datetime, timezone
from typing import Annotated

from pydantic import AfterValidator, BaseModel, ConfigDict, EmailStr, Field


def _as_utc(d: datetime | None):
    # SQLite không lưu múi giờ -> giờ đọc ra là UTC "trần", gắn lại UTC để trình duyệt đổi đúng sang giờ VN
    if d is not None and d.tzinfo is None:
        return d.replace(tzinfo=timezone.utc)
    return d


UTCDateTime = Annotated[datetime, AfterValidator(_as_utc)]


class ORM(BaseModel):
    model_config = ConfigDict(from_attributes=True)


# ---------- Auth ----------
class RegisterIn(BaseModel):
    username: str = Field(min_length=3, max_length=50, pattern=r"^[A-Za-z0-9_.]+$")
    email: EmailStr
    password: str = Field(min_length=6, max_length=100)


class LoginIn(BaseModel):
    username: str  # username hoặc email
    password: str


class UserOut(ORM):
    id: int
    username: str
    email: str
    role: str
    status: str
    created_at: UTCDateTime


class TokenOut(BaseModel):
    token: str
    user: UserOut


class ForgotIn(BaseModel):
    email: EmailStr


class ResetIn(BaseModel):
    token: str
    password: str = Field(min_length=6, max_length=100)


# ---------- Species ----------
class SpeciesImageOut(ORM):
    id: int
    file_path: str
    plant_part: str


class SpeciesBase(BaseModel):
    scientific_name: str = Field(min_length=2, max_length=150)
    common_name: str = ""
    other_names: str = ""
    family: str = ""
    description: str = ""
    features: str = ""
    used_parts: str = ""
    uses: str = ""
    toxicity: str = ""
    lookalikes: str = ""
    extra_info: str = ""


class SpeciesIn(SpeciesBase):
    id: str | None = Field(None, pattern=r"^[a-z0-9_]+$", max_length=80)


class SpeciesOut(SpeciesBase, ORM):
    id: str
    is_active: bool
    images: list[SpeciesImageOut] = []


class SpeciesBrief(ORM):
    id: str
    scientific_name: str
    common_name: str
    family: str
    is_active: bool = True
    images: list[SpeciesImageOut] = []


# ---------- Images ----------
class ImageOut(ORM):
    id: str
    species_id: str
    user_id: int
    crop_box: dict | None
    plant_part: str
    source: str
    latitude: float | None
    longitude: float | None
    gps_accuracy: float | None
    device: str
    width: int
    height: int
    captured_at: UTCDateTime | None
    uploaded_at: UTCDateTime
    status: str
    reviewed_at: UTCDateTime | None
    reject_reason: str
    note: str


class ImageUpdate(BaseModel):
    species_id: str | None = None
    plant_part: str | None = None
    note: str | None = None


class QualityOut(BaseModel):
    width: int
    height: int
    sharpness: float
    brightness: float
    errors: list[str]
    warnings: list[str]
    duplicate_of: str | None = None


# ---------- Recognition ----------
class Candidate(BaseModel):
    species_id: str
    scientific_name: str
    common_name: str
    confidence: float
    image: str | None = None


class RecognitionOut(BaseModel):
    id: int
    is_unknown: bool
    message: str
    best: SpeciesOut | None
    candidates: list[Candidate]
    model_version: str
    warnings: list[str] = []
    level: str = "high"       # unknown | uncertain | high
    threshold: float = 0.51
    threshold_high: float = 0.75
    saved: bool = False       # đã lưu vào lịch sử chưa


class RecognitionDetail(RecognitionOut):
    """Một lượt nhận diện trong lịch sử, để xem lại."""
    image_data: str | None = None          # ảnh vùng crop (data URL), None nếu không còn ảnh
    created_at: UTCDateTime
    user_feedback: str | None = None       # CORRECT / WRONG
    corrected_species: str | None = None
    feedback_text: str | None = None


class DeleteIdsIn(BaseModel):
    ids: list[int] = Field(min_length=1, max_length=500)


class FeedbackIn(BaseModel):
    correct: bool
    corrected_species: str | None = None
    plant_part: str = "whole"
    contribute: bool = False  # có gửi ảnh vào hàng chờ duyệt không (giao diện tự tích sẵn khi báo "Sai")


class ContributeIn(BaseModel):
    species_id: str
    plant_part: str = "whole"


class RecognitionHistory(ORM):
    id: int
    predicted_species: str | None
    confidence: float
    is_unknown: bool
    top_k: list
    user_feedback: str | None
    corrected_species: str | None
    created_at: UTCDateTime


class ProposalIn(BaseModel):
    scientific_name: str = Field(min_length=2, max_length=150)
    common_name: str = ""
    note: str = ""


class ProposalOut(ProposalIn, ORM):
    id: int
    user_id: int
    status: str
    created_at: UTCDateTime


PLANT_PARTS = {"leaf", "flower", "fruit", "stem", "root", "whole"}