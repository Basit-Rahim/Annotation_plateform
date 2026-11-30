"""Admin task assignment: pin available tasks to a specific annotator."""

from __future__ import annotations

import uuid

from fastapi import APIRouter, Depends, HTTPException, Request, status
from sqlalchemy import select
from sqlalchemy.orm import Session, joinedload

from app.auth import client_ip, require_admin
from app.db import get_db
from app.models import Passage, Recording, Task, User
from app.models.task import LAYER_1, LAYER_2, STATUS_AVAILABLE, STATUS_CHECKED_OUT
from app.models.user import ROLE_ANNOTATOR
from app.schemas import AssignableRecording, AssignTasksIn, AssignTasksResult
from app.services import audit

router = APIRouter(prefix="/api/admin", tags=["admin: assignments"])


def _annotator(db: Session, annotator_id: uuid.UUID) -> User:
    user = db.get(User, annotator_id)
    if user is None or user.role != ROLE_ANNOTATOR or not user.is_active:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Annotator not found")
    return user


def _recording_ids_for_scope(db: Session, body: AssignTasksIn) -> set[uuid.UUID]:
    if body.scope == "all":
        return set(
            db.scalars(select(Recording.id).where(Recording.withdrawn_at.is_(None))).all()
        )
    if body.scope == "passages":
        codes = {c.strip().upper() for c in (body.passage_codes or []) if c.strip()}
        if not codes:
            raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "Select at least one passage")
        return set(
            db.scalars(
                select(Recording.id)
                .join(Passage, Passage.id == Recording.passage_id)
                .where(Recording.withdrawn_at.is_(None), Passage.code.in_(codes))
            ).all()
        )
    ids = list(body.recording_ids or [])
    if not ids:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "Select at least one recording")
    return set(ids)


def _layers(body: AssignTasksIn) -> list[str]:
    return [LAYER_1, LAYER_2] if body.layer == "both" else [body.layer]


@router.get("/assignable-recordings", response_model=list[AssignableRecording])
def list_assignable_recordings(
    db: Session = Depends(get_db), _: User = Depends(require_admin)
) -> list[AssignableRecording]:
    recordings = db.scalars(
        select(Recording)
        .options(joinedload(Recording.passage))
        .where(Recording.withdrawn_at.is_(None))
        .order_by(Recording.ingested_at.desc())
    ).unique().all()
    tasks = db.scalars(
        select(Task)
        .options(joinedload(Task.assignee))
        .where(Task.recording_id.in_([r.id for r in recordings] or [uuid.UUID(int=0)]))
    ).unique().all() if recordings else []
    by_rec: dict[uuid.UUID, dict[str, Task]] = {}
    for task in tasks:
        by_rec.setdefault(task.recording_id, {})[task.layer] = task

    out: list[AssignableRecording] = []
    for rec in recordings:
        layer_tasks = by_rec.get(rec.id, {})
        l1 = layer_tasks.get(LAYER_1)
        l2 = layer_tasks.get(LAYER_2)
        out.append(
            AssignableRecording(
                id=rec.id,
                source_ref=rec.source_ref,
                passage_code=rec.passage.code if rec.passage else "—",
                grade=rec.grade,
                withdrawn_at=rec.withdrawn_at,
                layer_1_status=l1.status if l1 else None,
                layer_2_status=l2.status if l2 else None,
                layer_1_assigned_to=(l1.assignee.email if l1 and l1.assignee else None),
                layer_2_assigned_to=(l2.assignee.email if l2 and l2.assignee else None),
                audio_url=f"/api/audio/{rec.id}",
            )
        )
    return out


@router.post("/assignments", response_model=AssignTasksResult)
def assign_tasks(
    body: AssignTasksIn,
    request: Request,
    db: Session = Depends(get_db),
    admin: User = Depends(require_admin),
) -> AssignTasksResult:
    annotator = _annotator(db, body.annotator_id)
    recording_ids = _recording_ids_for_scope(db, body)
    layers = _layers(body)
    tasks = db.scalars(
        select(Task).where(Task.recording_id.in_(recording_ids or [uuid.UUID(int=0)]), Task.layer.in_(layers))
    ).all()
    assigned = skipped = 0
    for task in tasks:
        if task.status not in {STATUS_AVAILABLE, STATUS_CHECKED_OUT}:
            skipped += 1
            continue
        if task.layer == LAYER_1 and not annotator.can_layer_1:
            skipped += 1
            continue
        if task.layer == LAYER_2 and not annotator.can_layer_2:
            skipped += 1
            continue
        task.assigned_to = annotator.id
        assigned += 1
    audit.record(
        db,
        "task.assign",
        user_id=admin.id,
        target_type="assignment_batch",
        target_id=None,
        meta={
            "annotator_id": str(annotator.id),
            "layer": body.layer,
            "scope": body.scope,
            "assigned": assigned,
            "skipped": skipped,
        },
        ip_address=client_ip(request),
    )
    db.commit()
    return AssignTasksResult(assigned=assigned, skipped=skipped)


@router.post("/assignments/unassign", response_model=AssignTasksResult)
def unassign_tasks(
    body: AssignTasksIn,
    request: Request,
    db: Session = Depends(get_db),
    admin: User = Depends(require_admin),
) -> AssignTasksResult:
    recording_ids = _recording_ids_for_scope(db, body)
    layers = _layers(body)
    tasks = db.scalars(
        select(Task).where(Task.recording_id.in_(recording_ids or [uuid.UUID(int=0)]), Task.layer.in_(layers))
    ).all()
    assigned = skipped = 0
    for task in tasks:
        if task.assigned_to is None:
            skipped += 1
            continue
        if body.annotator_id and task.assigned_to != body.annotator_id:
            skipped += 1
            continue
        task.assigned_to = None
        assigned += 1
    audit.record(
        db,
        "task.unassign",
        user_id=admin.id,
        target_type="assignment_batch",
        target_id=None,
        meta={
            "annotator_id": str(body.annotator_id),
            "layer": body.layer,
            "scope": body.scope,
            "unassigned": assigned,
            "skipped": skipped,
        },
        ip_address=client_ip(request),
    )
    db.commit()
    return AssignTasksResult(assigned=assigned, skipped=skipped)
