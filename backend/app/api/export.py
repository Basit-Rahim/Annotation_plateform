import json

from fastapi import APIRouter, Depends, Request
from fastapi.responses import Response
from sqlalchemy.orm import Session

from app.auth import client_ip, require_admin
from app.db import get_db
from app.models import User
from app.models._common import utcnow
from app.services import audit
from app.services.export import build_export

router = APIRouter(prefix="/api/admin/export", tags=["admin: export"])


@router.get("")
def export(request: Request, db: Session = Depends(get_db), admin: User = Depends(require_admin)) -> Response:
    payload = build_export(db)
    body = json.dumps(payload, ensure_ascii=False, indent=2).encode("utf-8")
    audit.record(
        db, "export.download", user_id=admin.id,
        meta={"recordings": len(payload["recordings"]), "normalisation_version": payload["normalisation_version"]},
        ip_address=client_ip(request),
    )
    db.commit()
    filename = f"annotations-{utcnow().strftime('%Y%m%dT%H%M%SZ')}.json"
    return Response(
        content=body,
        media_type="application/json; charset=utf-8",
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )


@router.get("/csv")
def export_csv(request: Request, db: Session = Depends(get_db), admin: User = Depends(require_admin)) -> Response:
    """One row per submitted Layer 1 or Layer 2 annotation (spreadsheet alongside JSON)."""
    import csv
    import io

    from sqlalchemy import select
    from sqlalchemy.orm import selectinload

    from app.models import AnnotationLayer1, AnnotationLayer2, Passage, PassageToken, Recording, Task
    from app.models.task import STATUS_SUBMITTED
    from app.services.scoring import WordJudgementView, score_layer1_transcript, score_layer2
    from app.services.taxonomy import tag_sets

    _, error_codes, _ = tag_sets(db)
    emails = dict(db.execute(select(User.id, User.email)).all())
    token_count_cache: dict = {}

    def passage_word_count(passage: Passage) -> int:
        if passage.id in token_count_cache:
            return token_count_cache[passage.id]
        n = len(passage.tokens) if passage.tokens is not None else 0
        if n == 0:
            n = len(db.scalars(select(PassageToken).where(PassageToken.passage_id == passage.id)).all())
        token_count_cache[passage.id] = max(n, 1)
        return token_count_cache[passage.id]

    out_rows: list[list] = []

    l1_rows = db.execute(
        select(AnnotationLayer1, Task, Recording, Passage)
        .join(Task, Task.id == AnnotationLayer1.task_id)
        .join(Recording, Recording.id == Task.recording_id)
        .join(Passage, Passage.id == Recording.passage_id)
        .where(Task.status == STATUS_SUBMITTED, Recording.withdrawn_at.is_(None))
        .options(selectinload(Passage.tokens))
        .order_by(Recording.ingested_at, AnnotationLayer1.submitted_at)
    ).all()
    for a, task, rec, passage in l1_rows:
        scored = score_layer1_transcript(
            passage.urdu_text or "",
            a.transcript_urdu or "",
            first_word_mark_seconds=a.first_word_mark_seconds,
            last_word_mark_seconds=a.last_word_mark_seconds,
            boundary_60s_mark_seconds=a.boundary_60s_mark_seconds,
        )
        out_rows.append(
            [
                str(rec.id),
                rec.source_ref,
                1,
                "layer_1",
                passage.code,
                passage.title,
                rec.grade,
                rec.gender,
                str(a.annotator_id),
                emails.get(a.annotator_id, ""),
                scored.wcpm,
                scored.percent_correct,
                scored.correct_count,
                scored.words_scored,
                scored.error_count,
                scored.self_correction_count,
                scored.insertion_count,
                "",
                "",
                a.submitted_at.isoformat(),
            ]
        )

    l2_rows = db.execute(
        select(AnnotationLayer2, Task, Recording, Passage)
        .join(Task, Task.id == AnnotationLayer2.task_id)
        .join(Recording, Recording.id == Task.recording_id)
        .join(Passage, Passage.id == Recording.passage_id)
        .where(Task.status == STATUS_SUBMITTED, Recording.withdrawn_at.is_(None))
        .options(
            selectinload(AnnotationLayer2.words),
            selectinload(AnnotationLayer2.insertions),
            selectinload(Passage.tokens),
        )
        .order_by(Recording.ingested_at, AnnotationLayer2.submitted_at)
    ).all()
    for a, task, rec, passage in l2_rows:
        pwc = passage_word_count(passage)
        scored = score_layer2(
            [WordJudgementView(w.word_index, w.is_error, w.error_tag) for w in (a.words or [])],
            passage_word_count=pwc,
            error_codes=error_codes,
            first_word_mark_seconds=a.first_word_mark_seconds,
            last_word_mark_seconds=a.last_word_mark_seconds,
            boundary_60s_mark_seconds=a.boundary_60s_mark_seconds,
            insertion_count=len(a.insertions or []),
        )
        out_rows.append(
            [
                str(rec.id),
                rec.source_ref,
                2,
                "layer_2",
                passage.code,
                passage.title,
                rec.grade,
                rec.gender,
                str(a.annotator_id),
                emails.get(a.annotator_id, ""),
                scored.wcpm,
                scored.percent_correct,
                scored.correct_count,
                scored.words_scored,
                scored.error_count,
                scored.self_correction_count,
                scored.insertion_count,
                a.recited,
                a.speech_difficulty,
                a.submitted_at.isoformat(),
            ]
        )

    # Stable order: recording then layer then submitted time
    out_rows.sort(key=lambda r: (r[1], r[2], r[19]))

    buf = io.StringIO()
    writer = csv.writer(buf)
    writer.writerow(
        [
            "recording_id",
            "source_ref",
            "layer",
            "layer_name",
            "passage_code",
            "passage_title",
            "grade",
            "gender",
            "annotator_id",
            "annotator_email",
            "wcpm",
            "percent_correct",
            "correct_count",
            "words_scored",
            "error_count",
            "self_correction_count",
            "insertion_count",
            "recited",
            "speech_difficulty",
            "submitted_at",
        ]
    )
    writer.writerows(out_rows)

    audit.record(
        db,
        "export.download_csv",
        user_id=admin.id,
        meta={"rows": len(out_rows)},
        ip_address=client_ip(request),
    )
    db.commit()
    filename = f"annotations-{utcnow().strftime('%Y%m%dT%H%M%SZ')}.csv"
    return Response(
        content=buf.getvalue().encode("utf-8-sig"),
        media_type="text/csv; charset=utf-8",
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )
