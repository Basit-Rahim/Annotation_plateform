"""Admin KoboToolbox sync and import endpoints."""

from typing import Any, Literal

from fastapi import APIRouter, Depends, Request
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from app.auth import client_ip, require_admin
from app.db import get_db
from app.models import User
from app.services import kobo as kobo_service

router = APIRouter(prefix="/api/admin/kobo", tags=["admin: kobo"])


class KoboFieldMapIn(BaseModel):
    passage_code: str = ""
    passage_title: str = ""
    passage_level: str = ""
    passage_grade: str = ""
    urdu_text: str = ""
    grade: str = ""
    gender: str = ""
    first_language: str = ""
    school_type: str = ""
    noise_level: str = ""
    interruption: str = ""
    assessor_notes: str = ""
    passage_attempt: str = ""
    audio: str = ""


class KoboCredentialsIn(BaseModel):
    server: Literal["kf", "eu"] = "kf"
    asset_uid: str = ""
    api_token: str = ""
    field_map: KoboFieldMapIn = Field(default_factory=KoboFieldMapIn)


class KoboModeIn(BaseModel):
    mode: Literal["live", "mock"]


class KoboImportIn(BaseModel):
    ids: list[str]


class KoboImportResult(BaseModel):
    imported: int
    skipped: int
    passages_created: int
    recordings_created: int
    tasks_created: int
    skip_reasons: list[str] = []


@router.get("/config")
def get_config(_: User = Depends(require_admin)) -> dict[str, Any]:
    return kobo_service.config_view()


@router.post("/credentials")
def save_credentials(body: KoboCredentialsIn, _: User = Depends(require_admin)) -> dict[str, Any]:
    return kobo_service.save_credentials(body.model_dump())


@router.post("/mode")
def set_mode(body: KoboModeIn, _: User = Depends(require_admin)) -> dict[str, Any]:
    return kobo_service.set_mode(body.mode)


@router.post("/test")
def test_connection(_: User = Depends(require_admin)) -> dict[str, Any]:
    return kobo_service.test_connection()


@router.post("/sync")
def sync(db: Session = Depends(get_db), _: User = Depends(require_admin)) -> list[dict[str, Any]]:
    return kobo_service.sync(db)


@router.get("/submissions")
def list_submissions(_: User = Depends(require_admin)) -> list[dict[str, Any]]:
    return kobo_service.list_submissions()


@router.post("/import", response_model=KoboImportResult)
def import_selected(
    body: KoboImportIn,
    request: Request,
    db: Session = Depends(get_db),
    admin: User = Depends(require_admin),
) -> dict[str, Any]:
    return kobo_service.import_submissions(db, admin, body.ids, client_ip(request))


@router.post("/reset-mock")
def reset_mock(db: Session = Depends(get_db), _: User = Depends(require_admin)) -> list[dict[str, Any]]:
    return kobo_service.reset_mock_feed(db)
