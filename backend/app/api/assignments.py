"""Admin task assignment.

A recording layer can be given to several annotators at once. Each person gets
their own task row, so they can check out and submit the same audio together.
Assigning someone new does not replace people who already have it.
"""

from __future__ import annotations

import uuid
from collections import Counter, defaultdict

from fastapi import APIRouter, Depends, HTTPException, Request, status
from sqlalchemy import delete, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session, joinedload

from app.auth import client_ip, require_admin
from app.db import get_db
from app.models import Passage, Recording, Task, TaskDraft, User
from app.models.task import (
    LAYER_1,
    LAYER_2,
    STATUS_AVAILABLE,
    STATUS_CHECKED_OUT,
    STATUS_SUBMITTED,
    STATUS_WITHDRAWN,
)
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


def _eligible(annotator: User, layer: str) -> bool:
    if layer == LAYER_1:
        return annotator.can_layer_1
    if layer == LAYER_2:
        return annotator.can_layer_2
    return False


def _live_recording_ids(db: Session, recording_ids: set[uuid.UUID]) -> set[uuid.UUID]:
    if not recording_ids:
        return set()
    return set(
        db.scalars(
            select(Recording.id).where(Recording.id.in_(recording_ids), Recording.withdrawn_at.is_(None))
        ).all()
    )


def _holds(tasks: list[Task], user_id: uuid.UUID) -> bool:
    return any(
        t.assigned_to == user_id and t.status in {STATUS_AVAILABLE, STATUS_CHECKED_OUT, STATUS_SUBMITTED}
        for t in tasks
    )


def _assign_one(db: Session, annotator: User, recording_id: uuid.UUID, layer: str, free: Task | None) -> bool:
    """Claim an unassigned task, or open a new one. False if this person already has a copy."""
    try:
        with db.begin_nested():
            if free is not None and free.assigned_to is None and free.status == STATUS_AVAILABLE:
                free.assigned_to = annotator.id
            else:
                db.add(
                    Task(
                        recording_id=recording_id,
                        layer=layer,
                        status=STATUS_AVAILABLE,
                        assigned_to=annotator.id,
                    )
                )
            db.flush()
    except IntegrityError:
        return False
    return True


def _status_label(tasks: list[Task]) -> str | None:
    live = [t for t in tasks if t.status != STATUS_WITHDRAWN]
    if not live:
        return None
    if len(live) == 1:
        return live[0].status
    counts = Counter(t.status for t in live)
    parts = [
        f"{counts[name]} {name.replace('_', ' ')}"
        for name in (STATUS_CHECKED_OUT, STATUS_AVAILABLE, STATUS_SUBMITTED)
        if counts[name]
    ]
    return ", ".join(parts) or None


def _assignee_emails(tasks: list[Task]) -> list[str]:
    emails: list[str] = []
    for task in tasks:
        if task.status == STATUS_WITHDRAWN or task.assignee is None:
            continue
        if task.assignee.email not in emails:
            emails.append(task.assignee.email)
    return sorted(emails)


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
    by_rec: dict[uuid.UUID, dict[str, list[Task]]] = {}
    for task in tasks:
        by_rec.setdefault(task.recording_id, {}).setdefault(task.layer, []).append(task)

    out: list[AssignableRecording] = []
    for rec in recordings:
        layer_tasks = by_rec.get(rec.id, {})
        l1 = layer_tasks.get(LAYER_1, [])
        l2 = layer_tasks.get(LAYER_2, [])
        out.append(
            AssignableRecording(
                id=rec.id,
                source_ref=rec.source_ref,
                passage_code=rec.passage.code if rec.passage else "—",
                grade=rec.grade,
                withdrawn_at=rec.withdrawn_at,
                layer_1_status=_status_label(l1),
                layer_2_status=_status_label(l2),
                layer_1_assigned_to=_assignee_emails(l1),
                layer_2_assigned_to=_assignee_emails(l2),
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
    live_ids = _live_recording_ids(db, recording_ids)
    assigned = skipped = 0
    skipped += (len(recording_ids) - len(live_ids)) * len(layers)

    existing: list[Task] = []
    if live_ids:
        existing = list(
            db.scalars(
                select(Task)
                .where(Task.recording_id.in_(live_ids), Task.layer.in_(layers))
                .with_for_update()
            ).all()
        )
    by_key: dict[tuple[uuid.UUID, str], list[Task]] = defaultdict(list)
    for task in existing:
        by_key[(task.recording_id, task.layer)].append(task)

    for recording_id in live_ids:
        for layer in layers:
            group = by_key[(recording_id, layer)]
            if not _eligible(annotator, layer) or _holds(group, annotator.id):
                skipped += 1
                continue
            free = next(
                (t for t in group if t.assigned_to is None and t.status == STATUS_AVAILABLE),
                None,
            )
            if _assign_one(db, annotator, recording_id, layer, free):
                assigned += 1
            else:
                skipped += 1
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
    tasks = list(
        db.scalars(
            select(Task)
            .where(
                Task.recording_id.in_(recording_ids or [uuid.UUID(int=0)]),
                Task.layer.in_(layers),
            )
            .with_for_update()
        ).all()
    ) if recording_ids else []
    groups: dict[tuple[uuid.UUID, str], list[Task]] = defaultdict(list)
    for task in tasks:
        groups[(task.recording_id, task.layer)].append(task)

    assigned = skipped = 0
    for group in groups.values():
        removable: list[Task] = []
        for task in group:
            if task.assigned_to != body.annotator_id:
                continue
            if task.status in {STATUS_WITHDRAWN, STATUS_SUBMITTED}:
                skipped += 1
                continue
            removable.append(task)
        # Keep one task row for the recording so it can be assigned again later.
        stayers = [t for t in group if t not in removable and t.status != STATUS_WITHDRAWN]
        for index, task in enumerate(removable):
            drop = bool(stayers) or index < len(removable) - 1
            db.execute(delete(TaskDraft).where(TaskDraft.task_id == task.id))
            if drop:
                db.delete(task)
            else:
                if task.status == STATUS_CHECKED_OUT:
                    task.status = STATUS_AVAILABLE
                    task.checked_out_by = None
                    task.checked_out_at = None
                    task.lease_expires_at = None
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
