"""Annotators propose changes to submitted work; admins approve or reject them."""

import uuid
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, Query, Request, status
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.api.tasks import task_payload
from app.auth import client_ip, require_admin, require_annotator
from app.db import get_db
from app.models import AnnotationUpdateRequest, Passage, Recording, Task, User
from app.models.update_request import REQUEST_APPROVED, REQUEST_PENDING, REQUEST_REJECTED
from app.schemas import (
    EditableTaskOut,
    ReviewIn,
    UpdateRequestDetailOut,
    UpdateRequestIn,
    UpdateRequestOut,
    UpdateRequestRowOut,
)
from app.services import update_requests

router = APIRouter(tags=["update requests"])


def _out(r: AnnotationUpdateRequest) -> UpdateRequestOut:
    return UpdateRequestOut(
        id=r.id, task_id=r.task_id, layer=r.layer, status=r.status, note=r.note,  # type: ignore[arg-type]
        payload=r.payload, created_at=r.created_at, updated_at=r.updated_at,
        reviewed_at=r.reviewed_at, review_note=r.review_note,
    )


# --- annotator ------------------------------------------------------------------

@router.get("/api/tasks/{task_id}/edit", response_model=EditableTaskOut)
def open_for_edit(
    task_id: uuid.UUID, db: Session = Depends(get_db), user: User = Depends(require_annotator),
) -> EditableTaskOut:
    task = update_requests.own_submitted_task(db, user, task_id)
    pending = update_requests.pending_for(db, task.id)
    last_reviewed = db.scalar(
        select(AnnotationUpdateRequest)
        .where(
            AnnotationUpdateRequest.task_id == task.id,
            AnnotationUpdateRequest.status.in_((REQUEST_APPROVED, REQUEST_REJECTED)),
        )
        .order_by(AnnotationUpdateRequest.reviewed_at.desc())
        .limit(1)
    )
    return EditableTaskOut(
        task=task_payload(db, task),
        current=update_requests.current_payload(db, task),
        pending=_out(pending) if pending else None,
        last_reviewed=_out(last_reviewed) if last_reviewed else None,
    )


@router.put("/api/tasks/{task_id}/update-request", response_model=UpdateRequestOut)
def send_update_request(
    task_id: uuid.UUID, body: UpdateRequestIn, request: Request,
    db: Session = Depends(get_db), user: User = Depends(require_annotator),
) -> UpdateRequestOut:
    return _out(update_requests.send(db, user, task_id, body.payload, body.note, client_ip(request)))


@router.delete("/api/tasks/{task_id}/update-request", status_code=status.HTTP_204_NO_CONTENT)
def withdraw_update_request(
    task_id: uuid.UUID, request: Request,
    db: Session = Depends(get_db), user: User = Depends(require_annotator),
) -> None:
    update_requests.withdraw(db, user, task_id, client_ip(request))


# --- admin ----------------------------------------------------------------------

def _rows(db: Session, requests: list[AnnotationUpdateRequest]) -> list[UpdateRequestRowOut]:
    emails = dict(db.execute(select(User.id, User.email)).all())
    out: list[UpdateRequestRowOut] = []
    for r in requests:
        task = db.get(Task, r.task_id)
        recording = db.get(Recording, task.recording_id) if task else None
        passage = db.get(Passage, recording.passage_id) if recording else None
        out.append(
            UpdateRequestRowOut(
                id=r.id, task_id=r.task_id, layer=r.layer, status=r.status,  # type: ignore[arg-type]
                passage_code=passage.code if passage else "?",
                recording_id=recording.id if recording else r.task_id,
                source_ref=recording.source_ref if recording else "—",
                requested_by_email=emails.get(r.requested_by, "unknown"),
                note=r.note, created_at=r.created_at, updated_at=r.updated_at,
                reviewed_by_email=emails.get(r.reviewed_by) if r.reviewed_by else None,
                reviewed_at=r.reviewed_at, review_note=r.review_note,
            )
        )
    return out


@router.get("/api/admin/update-requests", response_model=list[UpdateRequestRowOut])
def list_update_requests(
    status_: Literal["pending", "approved", "rejected", "all"] = Query("pending", alias="status"),
    db: Session = Depends(get_db), _: User = Depends(require_admin),
) -> list[UpdateRequestRowOut]:
    query = select(AnnotationUpdateRequest)
    if status_ == "all":
        query = query.where(AnnotationUpdateRequest.status != "withdrawn")
    else:
        query = query.where(AnnotationUpdateRequest.status == status_)
    # Oldest first while waiting; newest first once reviewed.
    order = AnnotationUpdateRequest.updated_at if status_ == REQUEST_PENDING else AnnotationUpdateRequest.updated_at.desc()
    return _rows(db, list(db.scalars(query.order_by(order).limit(500)).all()))


@router.get("/api/admin/update-requests/pending-count")
def pending_count(db: Session = Depends(get_db), _: User = Depends(require_admin)) -> dict[str, int]:
    """For the admin sidebar badge."""
    n = db.scalar(
        select(func.count()).select_from(AnnotationUpdateRequest).where(AnnotationUpdateRequest.status == REQUEST_PENDING)
    )
    return {"pending": n or 0}


@router.get("/api/admin/update-requests/{request_id}", response_model=UpdateRequestDetailOut)
def get_update_request(
    request_id: uuid.UUID, db: Session = Depends(get_db), _: User = Depends(require_admin),
) -> UpdateRequestDetailOut:
    r = db.get(AnnotationUpdateRequest, request_id)
    if r is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Update request not found")
    task = db.get(Task, r.task_id)
    if task is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Task not found")
    recording = db.get(Recording, task.recording_id)
    passage = db.get(Passage, recording.passage_id) if recording else None
    (row,) = _rows(db, [r])
    return UpdateRequestDetailOut(
        **row.model_dump(),
        task=task_payload(db, task),
        passage_urdu=passage.urdu_text if passage else None,
        current=update_requests.current_payload(db, task),
        proposed=r.payload,
    )


@router.post("/api/admin/update-requests/{request_id}/approve", response_model=UpdateRequestOut)
def approve_update_request(
    request_id: uuid.UUID, body: ReviewIn, request: Request,
    db: Session = Depends(get_db), admin: User = Depends(require_admin),
) -> UpdateRequestOut:
    return _out(update_requests.approve(db, admin, request_id, body.note, client_ip(request)))


@router.post("/api/admin/update-requests/{request_id}/reject", response_model=UpdateRequestOut)
def reject_update_request(
    request_id: uuid.UUID, body: ReviewIn, request: Request,
    db: Session = Depends(get_db), admin: User = Depends(require_admin),
) -> UpdateRequestOut:
    return _out(update_requests.reject(db, admin, request_id, body.note, client_ip(request)))
