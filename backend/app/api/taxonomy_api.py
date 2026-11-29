"""Public read of the fixed Annex E.1 Layer 2 error-tag list."""

from fastapi import APIRouter, Depends
from pydantic import BaseModel

from app.auth import get_current_user
from app.models import User
from app.services.taxonomy import ERROR_TAGS

router = APIRouter(prefix="/api", tags=["taxonomy"])


class ErrorTagOut(BaseModel):
    code: str
    label: str
    countsAsError: bool | None


@router.get("/error-tags", response_model=list[ErrorTagOut])
def list_error_tags(_: User = Depends(get_current_user)) -> list[ErrorTagOut]:
    return [ErrorTagOut(code=t.code, label=t.label, countsAsError=t.counts_as_error) for t in ERROR_TAGS]
