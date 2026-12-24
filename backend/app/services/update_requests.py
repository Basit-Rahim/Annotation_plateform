"""Update requests: an annotator proposes a change to work they already submitted.

    (none) --annotator sends--> pending --admin approves--> approved (proposal written over the annotation)
                                   |    --admin rejects---> rejected (annotation unchanged)
                                   |    --annotator withdraws--> withdrawn
                                   +--annotator sends again--> pending (proposal replaced)

The submitted annotation is never touched until an admin approves.
"""

import uuid
from decimal import Decimal
from typing import Any

from fastapi import HTTPException, status
from pydantic import ValidationError
from sqlalchemy import select
from sqlalchemy.orm import Session, selectinload

from app.models import AnnotationLayer1, AnnotationLayer2, AnnotationUpdateRequest, Task, User
from app.models._common import utcnow
from app.models.task import LAYER_1, STATUS_SUBMITTED
from app.models.update_request import (
    REQUEST_APPROVED,
    REQUEST_PENDING,
    REQUEST_REJECTED,
    REQUEST_WITHDRAWN,
)
from app.schemas import Layer1Submit, Layer2Submit
from app.services import annotations, audit


def _plain(value: Any) -> Any:
    """JSON-friendly copy of a submit body: Decimals become floats."""
    if isinstance(value, Decimal):
        return float(value)
    if isinstance(value, dict):
        return {k: _plain(v) for k, v in value.items()}
    if isinstance(value, list):
        return [_plain(v) for v in value]
    return value


def _parse(layer: str, payload: dict[str, Any]) -> Layer1Submit | Layer2Submit:
    model = Layer1Submit if layer == LAYER_1 else Layer2Submit
    try:
        return model.model_validate(payload)
    except ValidationError as exc:
        problems = "; ".join(f"{'.'.join(str(p) for p in e['loc'])}: {e['msg']}" for e in exc.errors())
        raise HTTPException(422, f"Invalid proposal: {problems}") from exc


def _validate(db: Session, task: Task, body: Layer1Submit | Layer2Submit) -> None:
    if isinstance(body, Layer1Submit):
        annotations.validate_layer_1(body)
    else:
        annotations.validate_layer_2(db, task, body)


def _layer_1(db: Session, task_id: uuid.UUID) -> AnnotationLayer1:
    a = db.scalar(select(AnnotationLayer1).where(AnnotationLayer1.task_id == task_id))
    if a is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Layer 1 annotation not found")
    return a


def _layer_2(db: Session, task_id: uuid.UUID) -> AnnotationLayer2:
    a = db.scalar(
        select(AnnotationLayer2)
        .where(AnnotationLayer2.task_id == task_id)
        .options(selectinload(AnnotationLayer2.words), selectinload(AnnotationLayer2.insertions))
    )
    if a is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Layer 2 annotation not found")
    return a


def current_payload(db: Session, task: Task) -> dict[str, Any]:
    """The submitted annotation, in the same shape as the layer's submit body."""
    if task.layer == LAYER_1:
        a1 = _layer_1(db, task.id)
        return {
            "transcript_urdu": a1.transcript_urdu,
            "first_word_mark_seconds": float(a1.first_word_mark_seconds),
            "last_word_mark_seconds": float(a1.last_word_mark_seconds),
            "boundary_60s_mark_seconds": float(a1.boundary_60s_mark_seconds),
        }
    a2 = _layer_2(db, task.id)
    return {
        "first_word_mark_seconds": float(a2.first_word_mark_seconds),
        "last_word_mark_seconds": float(a2.last_word_mark_seconds),
        "boundary_60s_mark_seconds": float(a2.boundary_60s_mark_seconds),
        "recited": a2.recited,
        "speech_difficulty": a2.speech_difficulty,
        "words": [{"word_index": w.word_index, "is_error": w.is_error, "error_tag": w.error_tag} for w in a2.words],
        "insertions": [
            {
                "after_word_index": i.after_word_index,
                "inserted_text": i.inserted_text,
                "position_within_slot": i.position_within_slot,
            }
            for i in a2.insertions
        ],
    }


def own_submitted_task(db: Session, user: User, task_id: uuid.UUID, lock: bool = False) -> Task:
    query = select(Task).where(Task.id == task_id)
    task = db.scalar(query.with_for_update() if lock else query)
    if task is None or task.checked_out_by != user.id:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Task not found")
    if task.status != STATUS_SUBMITTED:
        raise HTTPException(status.HTTP_409_CONFLICT, "Only submitted work can be edited")
    return task


def pending_for(db: Session, task_id: uuid.UUID, lock: bool = False) -> AnnotationUpdateRequest | None:
    query = select(AnnotationUpdateRequest).where(
        AnnotationUpdateRequest.task_id == task_id, AnnotationUpdateRequest.status == REQUEST_PENDING
    )
    return db.scalar(query.with_for_update() if lock else query)


def latest_for(db: Session, task_ids: list[uuid.UUID]) -> dict[uuid.UUID, AnnotationUpdateRequest]:
    """Most recent request per task, withdrawn ones skipped (the annotator cancelled them)."""
    if not task_ids:
        return {}
    rows = db.scalars(
        select(AnnotationUpdateRequest)
        .where(AnnotationUpdateRequest.task_id.in_(task_ids), AnnotationUpdateRequest.status != REQUEST_WITHDRAWN)
        .order_by(AnnotationUpdateRequest.updated_at)
    ).all()
    return {r.task_id: r for r in rows}  # later rows overwrite earlier ones


def send(
    db: Session, user: User, task_id: uuid.UUID, payload: dict[str, Any], note: str | None, ip: str | None
) -> AnnotationUpdateRequest:
    """Create the task's pending request, or replace the proposal in the one already open."""
    task = own_submitted_task(db, user, task_id, lock=True)
    body = _parse(task.layer, payload)
    _validate(db, task, body)
    proposal = _plain(body.model_dump())
    if proposal == _plain(_parse(task.layer, current_payload(db, task)).model_dump()):
        raise HTTPException(422, "Nothing has changed from what you submitted")

    note = (note or "").strip() or None
    now = utcnow()
    request = pending_for(db, task.id, lock=True)
    if request is None:
        request = AnnotationUpdateRequest(
            task_id=task.id, layer=task.layer, requested_by=user.id, payload=proposal, note=note,
            status=REQUEST_PENDING, created_at=now, updated_at=now,
        )
        db.add(request)
        action = "update_request.create"
    else:
        request.payload = proposal
        request.note = note
        request.updated_at = now
        action = "update_request.replace"
    db.flush()
    audit.record(
        db, action, user_id=user.id, target_type="annotation_update_request", target_id=request.id,
        meta={"task_id": str(task.id), "layer": task.layer}, ip_address=ip,
    )
    db.commit()
    return request


def withdraw(db: Session, user: User, task_id: uuid.UUID, ip: str | None) -> None:
    task = own_submitted_task(db, user, task_id)
    request = pending_for(db, task.id, lock=True)
    if request is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "There is no open update request for this task")
    request.status = REQUEST_WITHDRAWN
    request.updated_at = utcnow()
    audit.record(
        db, "update_request.withdraw", user_id=user.id, target_type="annotation_update_request",
        target_id=request.id, meta={"task_id": str(task.id)}, ip_address=ip,
    )
    db.commit()


def _open_request(db: Session, request_id: uuid.UUID) -> AnnotationUpdateRequest:
    request = db.scalar(
        select(AnnotationUpdateRequest).where(AnnotationUpdateRequest.id == request_id).with_for_update()
    )
    if request is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Update request not found")
    if request.status != REQUEST_PENDING:
        raise HTTPException(status.HTTP_409_CONFLICT, f"This request was already {request.status}")
    return request


def _apply(db: Session, task: Task, body: Layer1Submit | Layer2Submit) -> None:
    if isinstance(body, Layer1Submit):
        a1 = _layer_1(db, task.id)
        a1.transcript_urdu = body.transcript_urdu
        a1.first_word_mark_seconds = body.first_word_mark_seconds
        a1.last_word_mark_seconds = body.last_word_mark_seconds
        a1.boundary_60s_mark_seconds = body.boundary_60s_mark_seconds
        return
    a2 = _layer_2(db, task.id)
    a2.first_word_mark_seconds = body.first_word_mark_seconds
    a2.last_word_mark_seconds = body.last_word_mark_seconds
    a2.boundary_60s_mark_seconds = body.boundary_60s_mark_seconds
    a2.recited = body.recited
    a2.speech_difficulty = body.speech_difficulty
    # Remove the old rows before adding the new ones.
    a2.words.clear()
    a2.insertions.clear()
    db.flush()
    a2.words.extend(annotations.layer_2_words(body))
    a2.insertions.extend(annotations.layer_2_insertions(body))


def approve(
    db: Session, admin: User, request_id: uuid.UUID, review_note: str | None, ip: str | None
) -> AnnotationUpdateRequest:
    request = _open_request(db, request_id)
    task = db.scalar(select(Task).where(Task.id == request.task_id).with_for_update())
    if task is None or task.status != STATUS_SUBMITTED:
        raise HTTPException(status.HTTP_409_CONFLICT, "The task is no longer submitted; reject this request instead")
    body = _parse(task.layer, request.payload)
    # Check again: the passage tags may have changed since the annotator sent it.
    _validate(db, task, body)
    previous = current_payload(db, task)
    _apply(db, task, body)

    now = utcnow()
    request.status = REQUEST_APPROVED
    request.reviewed_by = admin.id
    request.reviewed_at = now
    request.updated_at = now
    request.review_note = (review_note or "").strip() or None
    audit.record(
        db, "update_request.approve", user_id=admin.id, target_type="annotation_update_request",
        target_id=request.id, meta={"task_id": str(task.id), "layer": task.layer, "previous": previous},
        ip_address=ip,
    )
    db.commit()
    return request


def reject(
    db: Session, admin: User, request_id: uuid.UUID, review_note: str | None, ip: str | None
) -> AnnotationUpdateRequest:
    request = _open_request(db, request_id)
    now = utcnow()
    request.status = REQUEST_REJECTED
    request.reviewed_by = admin.id
    request.reviewed_at = now
    request.updated_at = now
    request.review_note = (review_note or "").strip() or None
    audit.record(
        db, "update_request.reject", user_id=admin.id, target_type="annotation_update_request",
        target_id=request.id, meta={"task_id": str(request.task_id)}, ip_address=ip,
    )
    db.commit()
    return request
