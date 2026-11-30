import uuid

from pydantic import BaseModel, Field
from fastapi import APIRouter, Depends, File, HTTPException, Request, UploadFile, status
from sqlalchemy import func, select
from sqlalchemy.orm import Session, selectinload

from app.auth import client_ip, require_admin
from app.db import get_db
from app.models import Passage, PassageToken, Recording, User
from app.schemas import (
    PassageCreate,
    PassageOut,
    PassagePdfConfirmIn,
    PassagePdfPreview,
    PassagePdfPreviewItem,
    PassageUploadResult,
    PassageUploadSkip,
)
from app.services import audit
from app.services.passage_title import compose_passage_title, parse_passage_title
from app.services.tokenize import tokenize_passage
from app.services.pdf_passages import ParsedPassage, passages_from_pdf

router = APIRouter(prefix="/api/admin/passages", tags=["admin: passages"])

MAX_PDF_BYTES = 20 * 1024 * 1024  # 20 MiB


def _usage_map(db: Session) -> dict[uuid.UUID, int]:
    return dict(db.execute(select(Recording.passage_id, func.count()).group_by(Recording.passage_id)).all())


def _passage_out(passage: Passage, usage: dict[uuid.UUID, int]) -> PassageOut:
    return PassageOut.model_validate(passage).model_copy(update={"recording_count": usage.get(passage.id, 0)})


def _resolve_title_parts(entry: ParsedPassage | PassageCreate) -> tuple[str, str | None, str | None, str | None, int | None]:
    """Return (title, title_urdu, title_en, level, grade)."""
    title = (entry.title or "").strip()
    parsed = parse_passage_title(title)
    title_urdu = (getattr(entry, "title_urdu", None) or parsed.title_urdu or None)
    title_en = (getattr(entry, "title_en", None) or parsed.title_en or None)
    level = (getattr(entry, "level", None) or parsed.level or None)
    grade = getattr(entry, "grade", None)
    if grade is None:
        grade = parsed.grade
    if isinstance(title_urdu, str):
        title_urdu = title_urdu.strip() or None
    if isinstance(title_en, str):
        title_en = title_en.strip() or None
    if isinstance(level, str):
        level = level.strip() or None
    composed = compose_passage_title(
        title_urdu=title_urdu, title_en=title_en, level=level, grade=grade, fallback=title
    )
    return composed or title, title_urdu, title_en, level, grade


def _create_passage_row(entry: ParsedPassage | PassageCreate) -> Passage:
    code = entry.code.strip().upper() if isinstance(entry, ParsedPassage) else entry.code.strip()
    title, title_urdu, title_en, level, grade = _resolve_title_parts(entry)
    urdu_text = entry.urdu_text.strip()
    words = urdu_text.split()
    if not words:
        raise HTTPException(422, "The passage text has no words")
    return Passage(
        code=code,
        title=title,
        title_urdu=title_urdu,
        title_en=title_en,
        level=level,
        grade=grade,
        urdu_text=urdu_text,
        tokens=[PassageToken(word_index=i, printed_word=w) for i, w in enumerate(words, start=1)],
    )


def _read_pdf_upload(file: UploadFile, data: bytes) -> tuple[str, list[ParsedPassage]]:
    filename = (file.filename or "passages.pdf").strip() or "passages.pdf"
    if not filename.lower().endswith(".pdf"):
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Upload a .pdf file")
    content_type = (file.content_type or "").lower()
    if content_type and content_type not in {
        "application/pdf",
        "application/x-pdf",
        "binary/octet-stream",
        "application/octet-stream",
    }:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, f"Expected a PDF, got {file.content_type}")
    if not data:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Empty PDF upload")
    if len(data) > MAX_PDF_BYTES:
        raise HTTPException(status.HTTP_413_REQUEST_ENTITY_TOO_LARGE, "PDF is larger than 20 MB")
    try:
        parsed = passages_from_pdf(data)
    except ValueError as exc:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, str(exc)) from exc
    return filename, parsed


@router.get("", response_model=list[PassageOut])
def list_passages(db: Session = Depends(get_db), _: User = Depends(require_admin)) -> list[PassageOut]:
    usage = _usage_map(db)
    passages = db.scalars(select(Passage).options(selectinload(Passage.tokens)).order_by(Passage.code))
    return [_passage_out(p, usage) for p in passages]


@router.post("", response_model=PassageOut, status_code=status.HTTP_201_CREATED)
def create_passage(
    body: PassageCreate, request: Request, db: Session = Depends(get_db), admin: User = Depends(require_admin)
) -> Passage:
    code = body.code.strip()
    if db.scalar(select(Passage.id).where(Passage.code == code)):
        raise HTTPException(status.HTTP_409_CONFLICT, f"Passage {code} already exists")
    passage = _create_passage_row(body)
    db.add(passage)
    db.flush()
    audit.record(
        db, "passage.create", user_id=admin.id, target_type="passage", target_id=passage.id,
        meta={"code": code, "word_count": len(passage.tokens)}, ip_address=client_ip(request),
    )
    db.commit()
    db.refresh(passage)
    return passage


@router.post("/upload-pdf", response_model=PassagePdfPreview)
async def preview_passages_pdf(
    file: UploadFile = File(...),
    db: Session = Depends(get_db),
    _: User = Depends(require_admin),
) -> PassagePdfPreview:
    """Parse a multi-passage PDF and return content for review. Does not write to the DB."""
    data = await file.read()
    filename, parsed = _read_pdf_upload(file, data)

    existing = {
        code: title
        for code, title in db.execute(select(Passage.code, Passage.title)).all()
    }
    items: list[PassagePdfPreviewItem] = []
    for entry in parsed:
        exists = entry.code in existing
        items.append(
            PassagePdfPreviewItem(
                code=entry.code,
                title=entry.title,
                title_urdu=entry.title_urdu,
                title_en=entry.title_en,
                level=entry.level,
                grade=entry.grade,
                urdu_text=entry.urdu_text,
                word_count=len(entry.urdu_text.split()),
                status="exists" if exists else "new",
                existing_title=existing.get(entry.code) if exists else None,
            )
        )
    return PassagePdfPreview(filename=filename, passages=items)


@router.post("/confirm-pdf", response_model=PassageUploadResult)
def confirm_passages_pdf(
    body: PassagePdfConfirmIn,
    request: Request,
    db: Session = Depends(get_db),
    admin: User = Depends(require_admin),
) -> PassageUploadResult:
    """Create passages the admin approved after reviewing a PDF preview.

    Existing codes are still skipped so printed-word tokens stay consistent.
    """
    filename = body.filename.strip() or "passages.pdf"
    if not body.passages:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "Select at least one passage to create")

    seen: set[str] = set()
    for entry in body.passages:
        code = entry.code.strip().upper()
        if code in seen:
            raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, f"Duplicate passage code {code} in confirmation")
        seen.add(code)

    existing_codes = set(db.scalars(select(Passage.code)).all())
    created_rows: list[Passage] = []
    skipped: list[PassageUploadSkip] = []

    for entry in body.passages:
        code = entry.code.strip().upper()
        title = entry.title.strip()
        urdu_text = entry.urdu_text.strip()
        if not title or not urdu_text.split():
            raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, f"Passage {code} is incomplete")
        if code in existing_codes:
            skipped.append(
                PassageUploadSkip(
                    code=code,
                    reason="already exists — left unchanged to keep printed-word tokens consistent",
                )
            )
            continue
        passage = _create_passage_row(
            PassageCreate(
                code=code,
                title=title,
                urdu_text=urdu_text,
                title_urdu=entry.title_urdu,
                title_en=entry.title_en,
                level=entry.level,
                grade=entry.grade,
            )
        )
        db.add(passage)
        db.flush()
        audit.record(
            db,
            "passage.create",
            user_id=admin.id,
            target_type="passage",
            target_id=passage.id,
            meta={
                "code": passage.code,
                "word_count": len(passage.tokens),
                "source": "pdf_upload",
                "filename": filename,
            },
            ip_address=client_ip(request),
        )
        existing_codes.add(passage.code)
        created_rows.append(passage)

    audit.record(
        db,
        "passage.pdf_upload",
        user_id=admin.id,
        target_type="passage_batch",
        target_id=None,
        meta={
            "filename": filename,
            "parsed_count": len(body.passages),
            "created_codes": [p.code for p in created_rows],
            "skipped_codes": [s.code for s in skipped],
        },
        ip_address=client_ip(request),
    )
    db.commit()

    usage = _usage_map(db)
    for passage in created_rows:
        db.refresh(passage)
    return PassageUploadResult(
        filename=filename,
        parsed_count=len(body.passages),
        created=[_passage_out(p, usage) for p in created_rows],
        skipped=skipped,
    )


@router.delete("/{passage_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_passage(
    passage_id: uuid.UUID, request: Request, db: Session = Depends(get_db), admin: User = Depends(require_admin)
) -> None:
    # The row lock makes a concurrent ingest against this passage wait, so the
    # usage count below cannot go stale before the delete commits.
    passage = db.scalar(select(Passage).where(Passage.id == passage_id).with_for_update())
    if passage is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Passage not found")
    used = db.scalar(select(func.count()).select_from(Recording).where(Recording.passage_id == passage_id))
    if used:
        raise HTTPException(
            status.HTTP_409_CONFLICT,
            f"Passage {passage.code} is used by {used} recording(s); delete those recordings first",
        )
    audit.record(
        db, "passage.delete", user_id=admin.id, target_type="passage", target_id=passage.id,
        meta={"code": passage.code, "word_count": len(passage.tokens)}, ip_address=client_ip(request),
    )
    db.delete(passage)
    db.commit()


class PassageRetokenizeIn(BaseModel):
    urdu_text: str = Field(min_length=1)


@router.post("/{passage_id}/retokenize", response_model=PassageOut)
def retokenize_passage(
    passage_id: uuid.UUID,
    body: PassageRetokenizeIn,
    request: Request,
    db: Session = Depends(get_db),
    admin: User = Depends(require_admin),
) -> PassageOut:
    """Join/split fix: replace tokens from edited passage text (reviewer tool)."""
    passage = db.get(Passage, passage_id)
    if passage is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Passage not found")
    usage = _usage_map(db).get(passage.id, 0)
    parts = tokenize_passage(body.urdu_text.strip())
    if not parts:
        raise HTTPException(422, "The passage text has no words")
    passage.urdu_text = body.urdu_text.strip()
    passage.tokens.clear()
    db.flush()
    passage.tokens = [
        PassageToken(word_index=i, printed_word=p.printed_word) for i, p in enumerate(parts, start=1)
    ]
    db.flush()
    audit.record(
        db,
        "passage.retokenize",
        user_id=admin.id,
        target_type="passage",
        target_id=passage.id,
        meta={"word_count": len(parts), "recording_count": usage},
        ip_address=client_ip(request),
    )
    db.commit()
    db.refresh(passage)
    return _passage_out(passage, {passage.id: usage})
