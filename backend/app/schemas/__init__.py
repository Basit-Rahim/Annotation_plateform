import uuid
from datetime import datetime
from decimal import ROUND_HALF_UP, Decimal
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator

from app.services.urdu_keyboard import canonicalize_urdu


Layer = Literal["layer_1", "layer_2"]
NoiseLevel = Literal["quiet", "moderate", "noisy"]


class ORMModel(BaseModel):
    model_config = ConfigDict(from_attributes=True)


# --- auth / users -----------------------------------------------------------

class LoginIn(BaseModel):
    email: str
    password: str


class MeOut(ORMModel):
    id: uuid.UUID
    email: str
    role: str
    can_layer_1: bool
    can_layer_2: bool


class UserOut(ORMModel):
    id: uuid.UUID
    email: str
    role: str
    can_layer_1: bool
    can_layer_2: bool
    is_active: bool
    created_at: datetime


class UserCreate(BaseModel):
    email: str = Field(min_length=3)
    password: str = Field(min_length=8)
    can_layer_1: bool = False
    can_layer_2: bool = False


class UserPatch(BaseModel):
    is_active: bool | None = None
    can_layer_1: bool | None = None
    can_layer_2: bool | None = None


class PasswordReset(BaseModel):
    password: str = Field(min_length=8)


# --- passages ---------------------------------------------------------------

class TokenOut(ORMModel):
    word_index: int
    printed_word: str
    line_index: int = 1
    core: str | None = None
    leading_punct: str | None = None
    trailing_punct: str | None = None


class PassageCreate(BaseModel):
    code: str = Field(min_length=1)
    title: str = Field(min_length=1)
    urdu_text: str = Field(min_length=1)
    title_urdu: str | None = None
    title_en: str | None = None
    level: str | None = None
    grade: int | None = None


class PassageOut(ORMModel):
    id: uuid.UUID
    code: str
    title: str
    title_urdu: str | None = None
    title_en: str | None = None
    level: str | None = None
    grade: int | None = None
    urdu_text: str
    created_at: datetime
    tokens: list[TokenOut]
    # Recordings (including withdrawn ones) that use this passage; >0 blocks deletion.
    recording_count: int = 0


class PassagePdfPreviewItem(BaseModel):
    """One passage parsed from a PDF, shown for review before any DB write."""

    code: str
    title: str
    title_urdu: str | None = None
    title_en: str | None = None
    level: str | None = None
    grade: int | None = None
    urdu_text: str
    word_count: int
    status: Literal["new", "exists"]
    existing_title: str | None = None


class PassagePdfPreview(BaseModel):
    filename: str
    passages: list[PassagePdfPreviewItem]


class PassagePdfConfirmIn(BaseModel):
    """Admin-confirmed subset of a PDF preview to create."""

    filename: str = Field(min_length=1)
    passages: list[PassageCreate] = Field(min_length=1)


class PassageUploadSkip(BaseModel):
    code: str
    reason: str


class PassageUploadResult(BaseModel):
    """Result after the admin confirms creating passages from a PDF preview."""

    filename: str
    parsed_count: int
    created: list[PassageOut]
    skipped: list[PassageUploadSkip]


# --- ingestion / recordings -------------------------------------------------

class ScanFile(BaseModel):
    filename: str
    size_bytes: int
    duration_seconds: float | None


class IngestIn(BaseModel):
    passage_id: uuid.UUID
    passage_attempt: int = Field(ge=1, le=2)
    grade: int = Field(ge=1, le=12)
    gender: str = Field(min_length=1)
    first_language: str = Field(min_length=1)
    school_type: str = Field(min_length=1)
    noise_level: NoiseLevel
    interruption: bool = False
    assessor_notes: str | None = None


class WithdrawIn(BaseModel):
    reason: str = Field(min_length=1)


class RecordingOut(ORMModel):
    id: uuid.UUID
    source: str
    source_ref: str
    duration_seconds: Decimal | None
    passage_id: uuid.UUID
    passage_attempt: int
    grade: int
    gender: str
    first_language: str
    school_type: str
    noise_level: str
    interruption: bool
    assessor_notes: str | None
    ingested_at: datetime
    withdrawn_at: datetime | None
    withdrawn_reason: str | None


class RecordingListItem(RecordingOut):
    passage_code: str
    task_statuses: dict[str, str]


class StatsOut(BaseModel):
    recordings_total: int
    tasks_available: int
    tasks_in_progress: int
    tasks_submitted: int
    annotators: int
    last_export_at: datetime | None


# --- tasks ------------------------------------------------------------------

class TaskOut(BaseModel):
    id: uuid.UUID
    layer: Layer
    status: str
    checked_out_at: datetime | None
    lease_expires_at: datetime | None
    recording_id: uuid.UUID
    passage_code: str
    duration_seconds: float | None
    audio_url: str
    # Only populated for layer_2: Layer 1 transcribers never see the passage.
    tokens: list[TokenOut] | None = None
    assigned_to_id: uuid.UUID | None = None
    assigned_to_email: str | None = None


AssignmentScope = Literal["all", "passages", "recordings"]


class AssignTasksIn(BaseModel):
    annotator_id: uuid.UUID
    layer: Layer | Literal["both"] = "both"
    scope: AssignmentScope = "all"
    passage_codes: list[str] | None = None
    recording_ids: list[uuid.UUID] | None = None


class AssignTasksResult(BaseModel):
    assigned: int
    skipped: int


class MyWorkItem(BaseModel):
    id: uuid.UUID
    layer: Layer
    status: str
    recording_id: uuid.UUID
    source_ref: str
    passage_code: str
    duration_seconds: float | None = None
    submitted_at: datetime | None = None
    summary: str | None = None
    # Latest update request on submitted work: pending, approved or rejected.
    update_request_status: str | None = None
    update_request_review_note: str | None = None


class MyWorkCounts(BaseModel):
    remaining: int
    in_progress: int
    submitted: int
    total: int


class MyWorkOut(BaseModel):
    counts: MyWorkCounts
    remaining: list[MyWorkItem]
    submitted: list[MyWorkItem]


class AssignableRecording(BaseModel):
    id: uuid.UUID
    source_ref: str
    passage_code: str
    grade: int
    withdrawn_at: datetime | None
    layer_1_status: str | None = None
    layer_2_status: str | None = None
    layer_1_assigned_to: list[str] = []
    layer_2_assigned_to: list[str] = []
    audio_url: str


class DraftIn(BaseModel):
    payload: dict[str, Any]


class DraftOut(BaseModel):
    payload: dict[str, Any]
    updated_at: datetime


class DraftSaved(BaseModel):
    updated_at: datetime
    lease_expires_at: datetime | None


def _seconds(value: Decimal) -> Decimal:
    return value.quantize(Decimal("0.001"), rounding=ROUND_HALF_UP)


class MarksIn(BaseModel):
    first_word_mark_seconds: Decimal = Field(ge=0)
    last_word_mark_seconds: Decimal = Field(ge=0)
    boundary_60s_mark_seconds: Decimal = Field(ge=0)

    @field_validator("first_word_mark_seconds", "last_word_mark_seconds", "boundary_60s_mark_seconds")
    @classmethod
    def _three_places(cls, v: Decimal) -> Decimal:
        return _seconds(v)


class Layer1Submit(MarksIn):
    transcript_urdu: str

    @field_validator("transcript_urdu", mode="before")
    @classmethod
    def _urdu_keyboard(cls, v: object) -> object:
        # A phone and a desktop typing the same words must store one string.
        return canonicalize_urdu(v) if isinstance(v, str) else v


class WordJudgement(BaseModel):
    word_index: int = Field(ge=1)
    is_error: bool
    error_tag: str | None = None

    @field_validator("error_tag")
    @classmethod
    def _normalize_tag(cls, v: str | None) -> str | None:
        if v in (None, ""):
            return None
        code = v.strip().upper()
        if not code:
            return None
        return code


class InsertionIn(BaseModel):
    after_word_index: int = Field(ge=0)
    inserted_text: str = Field(min_length=1)
    position_within_slot: int = Field(ge=1)

    @field_validator("inserted_text", mode="before")
    @classmethod
    def _urdu_keyboard(cls, v: object) -> object:
        return canonicalize_urdu(v) if isinstance(v, str) else v


class Layer2Submit(MarksIn):
    words: list[WordJudgement]
    insertions: list[InsertionIn] = []
    recited: bool = False
    speech_difficulty: bool = False


class SubmitOut(BaseModel):
    annotation_id: uuid.UUID
    task_id: uuid.UUID
    status: str


# --- update requests ----------------------------------------------------------

UpdateRequestStatus = Literal["pending", "approved", "rejected", "withdrawn"]


class UpdateRequestIn(BaseModel):
    """A proposed replacement for a submitted annotation: the layer's submit body."""

    payload: dict[str, Any]
    note: str | None = Field(default=None, max_length=2000)


class ReviewIn(BaseModel):
    note: str | None = Field(default=None, max_length=2000)


class UpdateRequestOut(BaseModel):
    id: uuid.UUID
    task_id: uuid.UUID
    layer: Layer
    status: UpdateRequestStatus
    note: str | None
    payload: dict[str, Any]
    created_at: datetime
    updated_at: datetime
    reviewed_at: datetime | None = None
    review_note: str | None = None


class EditableTaskOut(BaseModel):
    """A submitted task opened for editing by the annotator who submitted it."""

    task: TaskOut
    current: dict[str, Any]
    pending: UpdateRequestOut | None = None
    # The most recent reviewed request, so the annotator sees the admin's answer.
    last_reviewed: UpdateRequestOut | None = None


class UpdateRequestRowOut(BaseModel):
    id: uuid.UUID
    task_id: uuid.UUID
    layer: Layer
    status: UpdateRequestStatus
    passage_code: str
    recording_id: uuid.UUID
    source_ref: str
    requested_by_email: str
    note: str | None
    created_at: datetime
    updated_at: datetime
    reviewed_by_email: str | None = None
    reviewed_at: datetime | None = None
    review_note: str | None = None


class UpdateRequestDetailOut(UpdateRequestRowOut):
    task: TaskOut
    passage_urdu: str | None = None
    current: dict[str, Any]
    proposed: dict[str, Any]
