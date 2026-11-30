"""Admin review of submitted Layer 1 / Layer 2 annotations + WER-style stats."""

from __future__ import annotations

import uuid
from collections import Counter, defaultdict
from datetime import datetime
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session, selectinload

from app.auth import require_admin
from app.db import get_db
from app.models import AnnotationLayer1, AnnotationLayer2, Passage, PassageToken, Recording, Task, User
from app.models.task import LAYER_1, LAYER_2, STATUS_SUBMITTED
from app.schemas import Layer, TokenOut
from app.services.passage_lines import line_indices_for_text
from app.services.scoring import WordJudgementView, score_layer1_transcript, score_layer2
from app.services.taxonomy import tag_sets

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
    grade: int | None = None
    word_error_rate: float | None = None
    sub_count: int | None = None
    omi_count: int | None = None
    ins_count: int | None = None
    other_error_count: int | None = None
    passage_word_count: int | None = None
    wcpm: float | None = None
    percent_correct: float | None = None
    self_correction_count: int | None = None


class Layer2Metrics(BaseModel):
    passage_word_count: int
    error_word_count: int
    word_error_rate: float
    sub_count: int
    omi_count: int
    ins_count: int
    other_error_count: int
    tag_counts: dict[str, int] = Field(default_factory=dict)
    # ORF score (rescorable from saved tags)
    wcpm: float = 0.0
    percent_correct: float = 0.0
    self_correction_count: int = 0
    words_scored: int = 0
    correct_count: int = 0
    minutes: float = 1.0


class SubmissionDetailOut(SubmissionRowOut):
    duration_seconds: float | None
    audio_url: str
    tokens: list[TokenOut] | None
    payload: dict[str, Any]
    layer2_metrics: Layer2Metrics | None = None
    layer1_metrics: Layer2Metrics | None = None
    passage_title: str | None = None
    passage_urdu: str | None = None


class TagCount(BaseModel):
    code: str
    count: int


class WrongWord(BaseModel):
    word: str
    count: int
    top_tag: str | None
    task_ids: list[uuid.UUID]


class SubmissionStatsOut(BaseModel):
    layer_1_count: int
    layer_2_count: int
    both_layers_count: int
    mean_word_error_rate: float | None
    total_insertions: int
    tag_counts: list[TagCount]
    sub_count: int
    omi_count: int
    ins_count: int
    other_error_count: int
    top_wrong_words: list[WrongWord]
    grades: list[int]
    annotators: list[str]
    passage_codes: list[str]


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


def _passage_word_count(db: Session, passage_id: uuid.UUID) -> int:
    return len(
        db.scalars(select(PassageToken.id).where(PassageToken.passage_id == passage_id)).all()
    )



def _layer2_metrics(
    a: AnnotationLayer2,
    passage_word_count: int,
    error_codes: frozenset[str],
    non_error_codes: frozenset[str],
) -> Layer2Metrics:
    sub = omi = other = error_words = 0
    tag_counts: Counter[str] = Counter()
    for w in a.words or []:
        tag = w.error_tag
        if tag and tag not in non_error_codes:
            # count all tagged for report; scoring uses error_codes only
            pass
        if tag in error_codes or (w.is_error and tag in error_codes):
            error_words += 1
            if tag:
                tag_counts[tag] += 1
            if tag == "SUB":
                sub += 1
            elif tag == "OMI":
                omi += 1
            else:
                other += 1
        elif tag:
            tag_counts[tag] += 1
    ins = len(a.insertions or [])
    if ins:
        tag_counts["INS"] = tag_counts.get("INS", 0) + ins
    # Insertions saved but not counted in the error rate (change-spec).
    denom = max(passage_word_count, 1)
    wer = error_words / denom
    scored = score_layer2(
        [WordJudgementView(w.word_index, w.is_error, w.error_tag) for w in (a.words or [])],
        passage_word_count=passage_word_count,
        error_codes=error_codes,
        first_word_mark_seconds=a.first_word_mark_seconds,
        last_word_mark_seconds=a.last_word_mark_seconds,
        boundary_60s_mark_seconds=a.boundary_60s_mark_seconds,
        insertion_count=ins,
    )
    return Layer2Metrics(
        passage_word_count=passage_word_count,
        error_word_count=scored.error_count,
        word_error_rate=round(wer, 4),
        sub_count=sub,
        omi_count=omi,
        ins_count=ins,
        other_error_count=other,
        tag_counts=dict(Counter(scored.tag_counts) | Counter({"INS": ins} if ins else {})),
        wcpm=scored.wcpm,
        percent_correct=scored.percent_correct,
        self_correction_count=scored.self_correction_count,
        words_scored=scored.words_scored,
        correct_count=scored.correct_count,
        minutes=scored.minutes,
    )



def _layer1_metrics_from_score(scored, *, passage_word_count: int) -> Layer2Metrics:
    sub = scored.tag_counts.get("SUB", 0)
    omi = scored.tag_counts.get("OMI", 0)
    ins = scored.insertion_count
    denom = max(passage_word_count, 1)
    return Layer2Metrics(
        passage_word_count=passage_word_count,
        error_word_count=scored.error_count,
        word_error_rate=round(scored.error_count / denom, 4),
        sub_count=sub,
        omi_count=omi,
        ins_count=ins,
        other_error_count=0,
        tag_counts=dict(Counter(scored.tag_counts) | Counter({"INS": ins} if ins else {})),
        wcpm=scored.wcpm,
        percent_correct=scored.percent_correct,
        self_correction_count=scored.self_correction_count,
        words_scored=scored.words_scored,
        correct_count=scored.correct_count,
        minutes=scored.minutes,
    )


@router.get("/stats", response_model=SubmissionStatsOut)
def submission_stats(db: Session = Depends(get_db), _: User = Depends(require_admin)) -> SubmissionStatsOut:
    emails = dict(db.execute(select(User.id, User.email)).all())
    _, error_codes, non_error_codes = tag_sets(db)

    l1_rows = db.execute(
        select(AnnotationLayer1, Task, Recording)
        .join(Task, Task.id == AnnotationLayer1.task_id)
        .join(Recording, Recording.id == Task.recording_id)
        .where(Task.status == STATUS_SUBMITTED)
    ).all()
    l2_rows = db.execute(
        select(AnnotationLayer2, Task, Recording)
        .join(Task, Task.id == AnnotationLayer2.task_id)
        .join(Recording, Recording.id == Task.recording_id)
        .where(Task.status == STATUS_SUBMITTED)
        .options(
            selectinload(AnnotationLayer2.words),
            selectinload(AnnotationLayer2.insertions),
        )
    ).all()

    l1_recording_ids = {rec.id for _, _, rec in l1_rows}
    l2_recording_ids = {rec.id for _, _, rec in l2_rows}

    tag_totals: Counter[str] = Counter()
    sub_total = omi_total = ins_total = other_total = 0
    wer_values: list[float] = []
    wrong_word_counts: Counter[str] = Counter()
    wrong_word_tags: dict[str, Counter[str]] = defaultdict(Counter)
    wrong_word_tasks: dict[str, set[uuid.UUID]] = defaultdict(set)
    grades: set[int] = set()
    annotators: set[str] = set()
    passage_codes: set[str] = set()
    token_cache: dict[uuid.UUID, dict[int, str]] = {}
    word_count_cache: dict[uuid.UUID, int] = {}

    for a, task, rec in l1_rows:
        annotators.add(emails.get(a.annotator_id, "unknown"))
        passage_codes.add(_passage_code(db, rec))
        grades.add(rec.grade)

    for a, task, rec in l2_rows:
        annotators.add(emails.get(a.annotator_id, "unknown"))
        code = _passage_code(db, rec)
        passage_codes.add(code)
        grades.add(rec.grade)

        if rec.passage_id not in word_count_cache:
            word_count_cache[rec.passage_id] = _passage_word_count(db, rec.passage_id)
        if rec.passage_id not in token_cache:
            token_cache[rec.passage_id] = {
                t.word_index: t.printed_word
                for t in db.scalars(
                    select(PassageToken).where(PassageToken.passage_id == rec.passage_id)
                )
            }

        metrics = _layer2_metrics(a, word_count_cache[rec.passage_id], error_codes, non_error_codes)
        wer_values.append(metrics.word_error_rate)
        sub_total += metrics.sub_count
        omi_total += metrics.omi_count
        ins_total += metrics.ins_count
        other_total += metrics.other_error_count
        for tag, n in metrics.tag_counts.items():
            tag_totals[tag] += n

        printed = token_cache[rec.passage_id]
        for w in a.words or []:
            if not w.is_error:
                continue
            if w.error_tag in non_error_codes:
                continue
            word = (printed.get(w.word_index) or "").strip() or f"#{w.word_index}"
            wrong_word_counts[word] += 1
            if w.error_tag:
                wrong_word_tags[word][w.error_tag] += 1
            wrong_word_tasks[word].add(task.id)

    top_wrong: list[WrongWord] = []
    for word, count in wrong_word_counts.most_common(20):
        tag_counter = wrong_word_tags[word]
        top_tag = tag_counter.most_common(1)[0][0] if tag_counter else None
        top_wrong.append(
            WrongWord(
                word=word,
                count=count,
                top_tag=top_tag,
                task_ids=sorted(wrong_word_tasks[word], key=str),
            )
        )

    mean_wer = round(sum(wer_values) / len(wer_values), 4) if wer_values else None
    tag_counts = [TagCount(code=code, count=n) for code, n in tag_totals.most_common()]

    return SubmissionStatsOut(
        layer_1_count=len(l1_rows),
        layer_2_count=len(l2_rows),
        both_layers_count=len(l1_recording_ids & l2_recording_ids),
        mean_word_error_rate=mean_wer,
        total_insertions=ins_total,
        tag_counts=tag_counts,
        sub_count=sub_total,
        omi_count=omi_total,
        ins_count=ins_total,
        other_error_count=other_total,
        top_wrong_words=top_wrong,
        grades=sorted(grades),
        annotators=sorted(annotators),
        passage_codes=sorted(passage_codes),
    )


@router.get("", response_model=list[SubmissionRowOut])
def list_submissions(db: Session = Depends(get_db), _: User = Depends(require_admin)) -> list[SubmissionRowOut]:
    emails = dict(db.execute(select(User.id, User.email)).all())
    _, error_codes, non_error_codes = tag_sets(db)
    word_count_cache: dict[uuid.UUID, int] = {}
    rows: list[SubmissionRowOut] = []

    passage_text_cache: dict[uuid.UUID, str] = {}
    for a, task, rec in db.execute(
        select(AnnotationLayer1, Task, Recording)
        .join(Task, Task.id == AnnotationLayer1.task_id)
        .join(Recording, Recording.id == Task.recording_id)
        .where(Task.status == STATUS_SUBMITTED)
    ).all():
        if rec.passage_id not in passage_text_cache:
            p = db.get(Passage, rec.passage_id)
            passage_text_cache[rec.passage_id] = p.urdu_text if p else ""
            word_count_cache[rec.passage_id] = _passage_word_count(db, rec.passage_id)
        scored = score_layer1_transcript(
            passage_text_cache[rec.passage_id],
            a.transcript_urdu or "",
            first_word_mark_seconds=a.first_word_mark_seconds,
            last_word_mark_seconds=a.last_word_mark_seconds,
            boundary_60s_mark_seconds=a.boundary_60s_mark_seconds,
        )
        l1m = _layer1_metrics_from_score(scored, passage_word_count=word_count_cache[rec.passage_id])
        rows.append(
            SubmissionRowOut(
                id=task.id,
                layer="layer_1",
                passage_code=_passage_code(db, rec),
                recording_id=rec.id,
                source_ref=rec.source_ref,
                submitted_by_email=emails.get(a.annotator_id, "unknown"),
                submitted_at=a.submitted_at,
                summary=_l1_summary(a),
                grade=rec.grade,
                word_error_rate=l1m.word_error_rate,
                sub_count=l1m.sub_count,
                omi_count=l1m.omi_count,
                ins_count=l1m.ins_count,
                other_error_count=l1m.other_error_count,
                passage_word_count=l1m.passage_word_count,
                wcpm=l1m.wcpm,
                percent_correct=l1m.percent_correct,
                self_correction_count=l1m.self_correction_count,
            )
        )

    for a, task, rec in db.execute(
        select(AnnotationLayer2, Task, Recording)
        .join(Task, Task.id == AnnotationLayer2.task_id)
        .join(Recording, Recording.id == Task.recording_id)
        .where(Task.status == STATUS_SUBMITTED)
        .options(
            selectinload(AnnotationLayer2.words),
            selectinload(AnnotationLayer2.insertions),
        )
    ).all():
        if rec.passage_id not in word_count_cache:
            word_count_cache[rec.passage_id] = _passage_word_count(db, rec.passage_id)
        metrics = _layer2_metrics(a, word_count_cache[rec.passage_id], error_codes, non_error_codes)
        rows.append(
            SubmissionRowOut(
                id=task.id,
                layer="layer_2",
                passage_code=_passage_code(db, rec),
                recording_id=rec.id,
                source_ref=rec.source_ref,
                submitted_by_email=emails.get(a.annotator_id, "unknown"),
                submitted_at=a.submitted_at,
                summary=_l2_summary(a),
                grade=rec.grade,
                word_error_rate=metrics.word_error_rate,
                sub_count=metrics.sub_count,
                omi_count=metrics.omi_count,
                ins_count=metrics.ins_count,
                other_error_count=metrics.other_error_count,
                passage_word_count=metrics.passage_word_count,
                wcpm=metrics.wcpm,
                percent_correct=metrics.percent_correct,
                self_correction_count=metrics.self_correction_count,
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

    passage = db.get(Passage, recording.passage_id)
    emails = dict(db.execute(select(User.id, User.email)).all())
    _, error_codes, non_error_codes = tag_sets(db)
    tokens = None
    layer2_metrics: Layer2Metrics | None = None
    grade = recording.grade

    if task.layer == LAYER_2:
        rows = list(
            db.scalars(
                select(PassageToken)
                .where(PassageToken.passage_id == recording.passage_id)
                .order_by(PassageToken.word_index)
            )
        )
        line_ids = line_indices_for_text(passage.urdu_text if passage else "", len(rows))
        tokens = [
            TokenOut(word_index=t.word_index, printed_word=t.printed_word, line_index=line_ids[i])
            for i, t in enumerate(rows)
        ]

    layer1_metrics: Layer2Metrics | None = None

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
        pwc = _passage_word_count(db, recording.passage_id)
        scored = score_layer1_transcript(
            passage.urdu_text if passage else "",
            a.transcript_urdu or "",
            first_word_mark_seconds=a.first_word_mark_seconds,
            last_word_mark_seconds=a.last_word_mark_seconds,
            boundary_60s_mark_seconds=a.boundary_60s_mark_seconds,
        )
        layer1_metrics = _layer1_metrics_from_score(scored, passage_word_count=pwc)
        row_metrics: dict[str, Any] = {
            "word_error_rate": layer1_metrics.word_error_rate,
            "sub_count": layer1_metrics.sub_count,
            "omi_count": layer1_metrics.omi_count,
            "ins_count": layer1_metrics.ins_count,
            "other_error_count": layer1_metrics.other_error_count,
            "passage_word_count": layer1_metrics.passage_word_count,
            "wcpm": layer1_metrics.wcpm,
            "percent_correct": layer1_metrics.percent_correct,
            "self_correction_count": layer1_metrics.self_correction_count,
        }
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
            "recited": a2.recited,
            "speech_difficulty": a2.speech_difficulty,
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
        pwc = len(tokens) if tokens is not None else _passage_word_count(db, recording.passage_id)
        layer2_metrics = _layer2_metrics(a2, pwc, error_codes, non_error_codes)
        row_metrics = {
            "word_error_rate": layer2_metrics.word_error_rate,
            "sub_count": layer2_metrics.sub_count,
            "omi_count": layer2_metrics.omi_count,
            "ins_count": layer2_metrics.ins_count,
            "other_error_count": layer2_metrics.other_error_count,
            "passage_word_count": layer2_metrics.passage_word_count,
            "wcpm": layer2_metrics.wcpm,
            "percent_correct": layer2_metrics.percent_correct,
            "self_correction_count": layer2_metrics.self_correction_count,
        }

    return SubmissionDetailOut(
        id=task.id,
        layer=task.layer,  # pyright: ignore[reportArgumentType]
        passage_code=passage.code if passage else _passage_code(db, recording),
        recording_id=recording.id,
        source_ref=recording.source_ref,
        submitted_by_email=emails.get(annotator_id, "unknown"),
        submitted_at=submitted_at,
        summary=summary,
        grade=grade,
        duration_seconds=float(recording.duration_seconds) if recording.duration_seconds is not None else None,
        audio_url=f"/api/audio/{recording.id}",
        tokens=tokens,
        payload=payload,
        layer2_metrics=layer2_metrics,
        layer1_metrics=layer1_metrics,
        passage_title=passage.title if passage else None,
        passage_urdu=passage.urdu_text if passage else None,
        **row_metrics,
    )
