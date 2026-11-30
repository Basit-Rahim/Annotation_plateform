"""Admin add/remove of Layer 2 error-tag dropdown options."""

import pytest
from fastapi.testclient import TestClient

from app.main import app
from app.models import ErrorTag
from app.seed import seed_admin, seed_error_tags
from app.services.taxonomy import DEFAULT_ERROR_TAGS


@pytest.fixture
def admin(_clean):
    seed_admin()
    client = TestClient(app)
    assert client.post(
        "/api/auth/login", json={"email": "admin@test.local", "password": "admin-password"}
    ).status_code == 200
    return client


def test_defaults_are_seeded(admin, db):
    r = admin.get("/api/error-tags")
    assert r.status_code == 200
    codes = [t["code"] for t in r.json()]
    expected = [t.code for t in DEFAULT_ERROR_TAGS]
    assert codes == expected
    assert "TOLD" in codes and "WB" in codes and "SND" in codes and "ACC" in codes
    assert "AUD" in codes and "UNSURE" in codes
    assert "INS" not in codes and "PRO" not in codes and "CS" not in codes
    by_code = {t["code"]: t for t in r.json()}
    assert by_code["TRN"]["countsAsError"] is True
    assert by_code["HES"]["countsAsError"] is False
    assert by_code["AUD"]["countsAsError"] is None
    assert db.query(ErrorTag).count() == len(DEFAULT_ERROR_TAGS)


def test_add_and_remove_option(admin, db):
    r = admin.post(
        "/api/admin/error-tags",
        json={"code": "skip", "label": "Skipped word", "countsAsError": True},
    )
    assert r.status_code == 201, r.text
    assert r.json() == {"code": "SKIP", "label": "Skipped word", "countsAsError": True}
    codes = [t["code"] for t in admin.get("/api/error-tags").json()]
    assert "SKIP" in codes

    assert admin.delete("/api/admin/error-tags/SKIP").status_code == 204
    codes = [t["code"] for t in admin.get("/api/error-tags").json()]
    assert "SKIP" not in codes
    assert db.query(ErrorTag).filter_by(code="SKIP").count() == 0


def test_duplicate_code_conflict(admin):
    r = admin.post("/api/admin/error-tags", json={"code": "SUB", "label": "Dup", "countsAsError": True})
    assert r.status_code == 409


def test_seed_idempotent(db):
    assert seed_error_tags() == []


def test_seed_replaces_obsolete_unused_tags(db):
    db.add(ErrorTag(code="PRO", label="Prompted", counts_as_error=True, sort_order=99))
    db.add(ErrorTag(code="CS", label="Code-switch", counts_as_error=True, sort_order=100))
    db.add(ErrorTag(code="INS", label="Insertion", counts_as_error=None, sort_order=101))
    db.commit()
    changed = seed_error_tags()
    assert "-PRO" in changed and "-CS" in changed and "-INS" in changed
    codes = {r.code for r in db.query(ErrorTag).all()}
    assert codes == {t.code for t in DEFAULT_ERROR_TAGS}
