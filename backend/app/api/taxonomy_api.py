"""Layer 2 error-tag dropdown: public read + admin add/remove."""

import re

from fastapi import APIRouter, Depends, HTTPException, Request, status
from pydantic import BaseModel, Field
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.auth import client_ip, get_current_user, require_admin
from app.db import get_db
from app.models import AnnotationLayer2Word, ErrorTag, User
from app.services import audit
from app.services.taxonomy import list_tags, next_sort_order

router = APIRouter(prefix="/api", tags=["taxonomy"])

CODE_RE = re.compile(r"^[A-Z0-9_]{1,12}$")


class ErrorTagOut(BaseModel):
    code: str
    label: str
    countsAsError: bool | None


class ErrorTagCreate(BaseModel):
    code: str = Field(min_length=1, max_length=12)
    label: str = Field(min_length=1)
    countsAsError: bool | None = True


@router.get("/error-tags", response_model=list[ErrorTagOut])
def get_error_tags(db: Session = Depends(get_db), _: User = Depends(get_current_user)) -> list[ErrorTagOut]:
    return [
        ErrorTagOut(code=t.code, label=t.label, countsAsError=t.counts_as_error) for t in list_tags(db)
    ]


@router.post("/admin/error-tags", response_model=ErrorTagOut, status_code=status.HTTP_201_CREATED)
def create_error_tag(
    body: ErrorTagCreate,
    request: Request,
    db: Session = Depends(get_db),
    admin: User = Depends(require_admin),
) -> ErrorTagOut:
    code = body.code.strip().upper()
    label = body.label.strip()
    if not CODE_RE.match(code):
        raise HTTPException(422, "Code must be 1–12 letters, digits, or underscores")
    if not label:
        raise HTTPException(422, "Label is required")
    if db.get(ErrorTag, code):
        raise HTTPException(status.HTTP_409_CONFLICT, f"Option {code} already exists")

    row = ErrorTag(
        code=code,
        label=label,
        counts_as_error=body.countsAsError,
        sort_order=next_sort_order(db),
    )
    db.add(row)
    db.flush()
    audit.record(
        db,
        "error_tag.create",
        user_id=admin.id,
        target_type="error_tag",
        target_id=None,
        meta={"code": code, "label": label, "counts_as_error": body.countsAsError},
        ip_address=client_ip(request),
    )
    db.commit()
    return ErrorTagOut(code=row.code, label=row.label, countsAsError=row.counts_as_error)


@router.delete("/admin/error-tags/{code}", status_code=status.HTTP_204_NO_CONTENT)
def delete_error_tag(
    code: str,
    request: Request,
    db: Session = Depends(get_db),
    admin: User = Depends(require_admin),
) -> None:
    code = code.strip().upper()
    row = db.get(ErrorTag, code)
    if row is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Option not found")
    used = db.scalar(
        select(func.count()).select_from(AnnotationLayer2Word).where(AnnotationLayer2Word.error_tag == code)
    )
    if used:
        raise HTTPException(
            status.HTTP_409_CONFLICT,
            f"{code} is used in {used} Layer 2 judgement(s); it cannot be removed",
        )

    audit.record(
        db,
        "error_tag.delete",
        user_id=admin.id,
        target_type="error_tag",
        target_id=None,
        meta={"code": code, "label": row.label},
        ip_address=client_ip(request),
    )
    db.delete(row)
    db.commit()
