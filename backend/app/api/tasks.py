import uuid

from fastapi import APIRouter, Depends, Query, Request, status
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.auth import client_ip, require_annotator
from app.db import get_db
from app.models import AnnotationLayer1, AnnotationLayer2, Passage, PassageToken, Recording, Task, User
from app.models.task import LAYER_1, LAYER_2, STATUS_AVAILABLE, STATUS_CHECKED_OUT, STATUS_SUBMITTED
from app.schemas import (
    DraftIn,
    DraftOut,
    DraftSaved,
    Layer,
    MyWorkCounts,
    MyWorkItem,
    MyWorkOut,
    TaskOut,
    TokenOut,
)
from pydantic import BaseModel
from app.services import checkout, drafts, update_requests
from sqlalchemy.orm import selectinload
from app.services.passage_lines import line_indices_for_text
from app.services.tokenize import split_punct

router = APIRouter(prefix="/api", tags=["annotator: tasks"])


def task_payload(db: Session, task: Task) -> TaskOut:
    recording = db.get(Recording, task.recording_id)
    passage = db.get(Passage, recording.passage_id)
    tokens = None
    if task.layer == LAYER_2:
        rows = list(
            db.scalars(
                select(PassageToken).where(PassageToken.passage_id == passage.id).order_by(PassageToken.word_index)
            )
        )
        line_ids = line_indices_for_text(passage.urdu_text, len(rows))
        tokens = []
        for i, t in enumerate(rows):
            lead, core, trail = split_punct(t.printed_word)
            tokens.append(
                TokenOut(
                    word_index=t.word_index,
                    printed_word=t.printed_word,
                    line_index=line_ids[i],
                    core=core,
                    leading_punct=lead or None,
                    trailing_punct=trail or None,
                )
            )
    return TaskOut(
        id=task.id,
        layer=task.layer,
        status=task.status,
        checked_out_at=task.checked_out_at,
        lease_expires_at=task.lease_expires_at,
        recording_id=recording.id,
        passage_code=passage.code,
        duration_seconds=float(recording.duration_seconds) if recording.duration_seconds is not None else None,
        audio_url=f"/api/audio/{recording.id}",
        tokens=tokens,
    )


@router.get("/pool/next", response_model=TaskOut)
def take_next(
    request: Request, layer: Layer = Query(...),
    db: Session = Depends(get_db), user: User = Depends(require_annotator),
) -> TaskOut:
    task = checkout.take_next(db, user, layer, client_ip(request))
    return task_payload(db, task)


@router.get("/tasks/current", response_model=TaskOut | None)
def current(db: Session = Depends(get_db), user: User = Depends(require_annotator)) -> TaskOut | None:
    checkout.expire_leases(db)
    task = checkout.current_task(db, user)
    return task_payload(db, task) if task else None




def _source_ref(db: Session, recording_id) -> str:
    rec = db.get(Recording, recording_id)
    return rec.source_ref if rec else "—"


def _passage_code(db: Session, recording_id) -> str:
    rec = db.get(Recording, recording_id)
    if rec is None:
        return "?"
    passage = db.get(Passage, rec.passage_id)
    return passage.code if passage else "?"


def _duration(db: Session, recording_id) -> float | None:
    rec = db.get(Recording, recording_id)
    if rec is None or rec.duration_seconds is None:
        return None
    return float(rec.duration_seconds)


def _l1_summary(text: str | None) -> str:
    t = (text or "").strip()
    if not t:
        return "Empty transcript"
    return t if len(t) <= 80 else f"{t[:80]}…"


def _l2_summary(a: AnnotationLayer2) -> str:
    words = a.words or []
    errors = sum(1 for w in words if w.is_error)
    return f"{len(words)} words · {errors} marked error"


@router.get("/tasks/assigned", response_model=list[TaskOut])
def my_assigned(db: Session = Depends(get_db), user: User = Depends(require_annotator)) -> list[TaskOut]:
    """Remaining available tasks assigned to the current annotator."""
    checkout.expire_leases(db)
    rows = db.scalars(
        select(Task)
        .join(Recording, Recording.id == Task.recording_id)
        .where(
            Task.assigned_to == user.id,
            Task.status == STATUS_AVAILABLE,
            Recording.withdrawn_at.is_(None),
        )
        .order_by(Task.created_at, Task.id)
    ).all()
    return [task_payload(db, t) for t in rows]


@router.get("/tasks/mine", response_model=MyWorkOut)
def my_work(db: Session = Depends(get_db), user: User = Depends(require_annotator)) -> MyWorkOut:
    """Annotator progress: remaining assignments, current checkout, and submissions."""
    checkout.expire_leases(db)

    remaining_tasks = list(
        db.scalars(
            select(Task)
            .join(Recording, Recording.id == Task.recording_id)
            .where(
                Task.assigned_to == user.id,
                Task.status.in_((STATUS_AVAILABLE, STATUS_CHECKED_OUT)),
                Recording.withdrawn_at.is_(None),
            )
            .order_by(Task.layer, Task.created_at, Task.id)
        ).all()
    )

    submitted_tasks = list(
        db.scalars(
            select(Task)
            .where(
                Task.status == STATUS_SUBMITTED,
                Task.checked_out_by == user.id,
            )
            .order_by(Task.submitted_at.desc().nullslast(), Task.id)
            .limit(100)
        ).all()
    )

    remaining_items: list[MyWorkItem] = []
    in_progress = 0
    for t in remaining_tasks:
        if t.status == STATUS_CHECKED_OUT and t.checked_out_by == user.id:
            in_progress += 1
        remaining_items.append(
            MyWorkItem(
                id=t.id,
                layer=t.layer,  # type: ignore[arg-type]
                status=t.status,
                recording_id=t.recording_id,
                source_ref=_source_ref(db, t.recording_id),
                passage_code=_passage_code(db, t.recording_id),
                duration_seconds=_duration(db, t.recording_id),
            )
        )

    latest_requests = update_requests.latest_for(db, [t.id for t in submitted_tasks])
    submitted_items: list[MyWorkItem] = []
    for t in submitted_tasks:
        req = latest_requests.get(t.id)
        summary = None
        if t.layer == LAYER_1:
            a1 = db.scalar(select(AnnotationLayer1).where(AnnotationLayer1.task_id == t.id))
            summary = _l1_summary(a1.transcript_urdu if a1 else None)
        else:
            a2 = db.scalar(
                select(AnnotationLayer2)
                .where(AnnotationLayer2.task_id == t.id)
                .options(selectinload(AnnotationLayer2.words))
            )
            summary = _l2_summary(a2) if a2 else "—"
        submitted_items.append(
            MyWorkItem(
                id=t.id,
                layer=t.layer,  # type: ignore[arg-type]
                status=t.status,
                recording_id=t.recording_id,
                source_ref=_source_ref(db, t.recording_id),
                passage_code=_passage_code(db, t.recording_id),
                duration_seconds=_duration(db, t.recording_id),
                submitted_at=t.submitted_at,
                summary=summary,
                update_request_status=req.status if req else None,
                update_request_review_note=req.review_note if req else None,
            )
        )

    available_count = sum(1 for t in remaining_tasks if t.status == STATUS_AVAILABLE)
    submitted_count = len(submitted_items)
    return MyWorkOut(
        counts=MyWorkCounts(
            remaining=available_count + in_progress,
            in_progress=in_progress,
            submitted=submitted_count,
            total=available_count + in_progress + submitted_count,
        ),
        remaining=remaining_items,
        submitted=submitted_items,
    )

@router.post("/tasks/{task_id}/release", status_code=status.HTTP_204_NO_CONTENT)
def release(
    task_id: uuid.UUID, request: Request,
    db: Session = Depends(get_db), user: User = Depends(require_annotator),
) -> None:
    checkout.release(db, user, task_id, client_ip(request))


@router.get("/tasks/{task_id}/draft", response_model=DraftOut | None)
def get_draft(
    task_id: uuid.UUID, db: Session = Depends(get_db), user: User = Depends(require_annotator),
) -> DraftOut | None:
    draft = drafts.get_draft(db, user, task_id)
    return DraftOut(payload=draft.payload, updated_at=draft.updated_at) if draft else None


@router.put("/tasks/{task_id}/draft", response_model=DraftSaved)
def save_draft(
    task_id: uuid.UUID, body: DraftIn, db: Session = Depends(get_db), user: User = Depends(require_annotator),
) -> DraftSaved:
    updated_at, task = drafts.save_draft(db, user, task_id, body.payload)
    return DraftSaved(updated_at=updated_at, lease_expires_at=task.lease_expires_at)


class LeaseOut(BaseModel):
    lease_expires_at: str | None


@router.post("/tasks/{task_id}/heartbeat", response_model=LeaseOut)
def heartbeat(
    task_id: uuid.UUID,
    db: Session = Depends(get_db),
    user: User = Depends(require_annotator),
) -> LeaseOut:
    task = checkout.renew_lease(db, user, task_id)
    return LeaseOut(lease_expires_at=task.lease_expires_at.isoformat() if task.lease_expires_at else None)
