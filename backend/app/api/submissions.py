"""Admin review of submitted Layer 1 / Layer 2 annotations."""

from __future__ import annotations

import uuid
from datetime import datetime
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel
from sqlalchemy import select
from sqlalchemy.orm import Session, selectinload

from app.auth import require_admin
from app.db import get_db
from app.models import AnnotationLayer1, AnnotationLayer2, Passage, PassageToken, Recording, Task, User
from app.models.task import LAYER_2, STATUS_SUBMITTED
from app.schemas import Layer, TokenOut

router = APIRouter(prefix="/api/admin/submissions", tags=["admin: submissions"])


class SubmissionRowOut(BaseModel):
    id: uuid.UUID
    layer: Layer
    passage_code: str
    recording_id: uuid.UUID
    source_ref: str
    submitted_by_email: str
    submitted_at: datetime
    summary: str


class SubmissionDetailOut(SubmissionRowOut):
    duration_seconds: float | None
    audio_url: str
    tokens: list[TokenOut] | None
    payload: dict[str, Any]


def _l1_summary(a: AnnotationLayer1) -> str:
    text = (a.transcript_urdu or "").strip()
    if not text:
        return "Empty transcript"
    return text if len(text) <= 80 else f"{text[:80]}…"


def _l2_summary(a: AnnotationLayer2) -> str:
    words = a.words or []
    errors = sum(1 for w in words if w.is_error)
    return f"{len(words)} words · {errors} marked error"


def _passage_code(db: Session, recording: Recording) -> str:
    passage = db.get(Passage, recording.passage_id)
    return passage.code if passage else "?"


@router.get("", response_model=list[SubmissionRowOut])
def list_submissions(db: Session = Depends(get_db), _: User = Depends(require_admin)) -> list[SubmissionRowOut]:
    emails = dict(db.execute(select(User.id, User.email)).all())
    rows: list[SubmissionRowOut] = []

    for a, task in db.execute(
        select(AnnotationLayer1, Task)
        .join(Task, Task.id == AnnotationLayer1.task_id)
        .where(Task.status == STATUS_SUBMITTED)
    ).all():
        recording = db.get(Recording, task.recording_id)
        if recording is None:
            continue
        rows.append(
            SubmissionRowOut(
                id=task.id,
                layer="layer_1",
                passage_code=_passage_code(db, recording),
                recording_id=recording.id,
                source_ref=recording.source_ref,
                submitted_by_email=emails.get(a.annotator_id, "unknown"),
                submitted_at=a.submitted_at,
                summary=_l1_summary(a),
            )
        )

    for a, task in db.execute(
        select(AnnotationLayer2, Task)
        .join(Task, Task.id == AnnotationLayer2.task_id)
        .where(Task.status == STATUS_SUBMITTED)
        .options(selectinload(AnnotationLayer2.words))
    ).all():
        recording = db.get(Recording, task.recording_id)
        if recording is None:
            continue
        rows.append(
            SubmissionRowOut(
                id=task.id,
                layer="layer_2",
                passage_code=_passage_code(db, recording),
                recording_id=recording.id,
                source_ref=recording.source_ref,
                submitted_by_email=emails.get(a.annotator_id, "unknown"),
                submitted_at=a.submitted_at,
                summary=_l2_summary(a),
            )
        )

    rows.sort(key=lambda r: r.submitted_at, reverse=True)
    return rows


@router.get("/{task_id}", response_model=SubmissionDetailOut)
def get_submission(
    task_id: uuid.UUID, db: Session = Depends(get_db), _: User = Depends(require_admin)
) -> SubmissionDetailOut:
    task = db.get(Task, task_id)
    if task is None or task.status != STATUS_SUBMITTED:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Submission not found")

    recording = db.get(Recording, task.recording_id)
    if recording is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Recording not found")

    emails = dict(db.execute(select(User.id, User.email)).all())
    tokens = None
    if task.layer == LAYER_2:
        tokens = [
            TokenOut.model_validate(t)
            for t in db.scalars(
                select(PassageToken)
                .where(PassageToken.passage_id == recording.passage_id)
                .order_by(PassageToken.word_index)
            )
        ]

    if task.layer == LAYER_1:
        a = db.scalar(select(AnnotationLayer1).where(AnnotationLayer1.task_id == task.id))
        if a is None:
            raise HTTPException(status.HTTP_404_NOT_FOUND, "Layer 1 annotation not found")
        payload: dict[str, Any] = {
            "transcript_urdu": a.transcript_urdu,
            "first_word_mark_seconds": float(a.first_word_mark_seconds),
            "last_word_mark_seconds": float(a.last_word_mark_seconds),
            "boundary_60s_mark_seconds": float(a.boundary_60s_mark_seconds),
        }
        summary = _l1_summary(a)
        annotator_id = a.annotator_id
        submitted_at = a.submitted_at
    else:
        a2 = db.scalar(
            select(AnnotationLayer2)
            .where(AnnotationLayer2.task_id == task.id)
            .options(selectinload(AnnotationLayer2.words), selectinload(AnnotationLayer2.insertions))
        )
        if a2 is None:
            raise HTTPException(status.HTTP_404_NOT_FOUND, "Layer 2 annotation not found")
        payload = {
            "first_word_mark_seconds": float(a2.first_word_mark_seconds),
            "last_word_mark_seconds": float(a2.last_word_mark_seconds),
            "boundary_60s_mark_seconds": float(a2.boundary_60s_mark_seconds),
            "words": [
                {"word_index": w.word_index, "is_error": w.is_error, "error_tag": w.error_tag} for w in a2.words
            ],
            "insertions": [
                {
                    "after_word_index": i.after_word_index,
                    "inserted_text": i.inserted_text,
                    "position_within_slot": i.position_within_slot,
                }
                for i in a2.insertions
            ],
        }
        summary = _l2_summary(a2)
        annotator_id = a2.annotator_id
        submitted_at = a2.submitted_at

    return SubmissionDetailOut(
        id=task.id,
        layer=task.layer,  # pyright: ignore[reportArgumentType]
        passage_code=_passage_code(db, recording),
        recording_id=recording.id,
        source_ref=recording.source_ref,
        submitted_by_email=emails.get(annotator_id, "unknown"),
        submitted_at=submitted_at,
        summary=summary,
        duration_seconds=float(recording.duration_seconds) if recording.duration_seconds is not None else None,
        audio_url=f"/api/audio/{recording.id}",
        tokens=tokens,
        payload=payload,
    )
