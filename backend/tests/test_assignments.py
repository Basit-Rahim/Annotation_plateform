"""The same passage or recording can be assigned to several annotators at once."""

import pytest
from fastapi.testclient import TestClient

from app.main import app
from app.models import Task
from app.seed import seed_admin


@pytest.fixture
def admin(_clean):
    seed_admin()
    client = TestClient(app)
    assert client.post(
        "/api/auth/login", json={"email": "admin@test.local", "password": "admin-password"}
    ).status_code == 200
    return client


def _login(email: str) -> TestClient:
    client = TestClient(app)
    response = client.post("/api/auth/login", json={"email": email, "password": "password123"})
    assert response.status_code == 200, response.text
    return client


def _assign(admin: TestClient, annotator_id, recording_id, layer="layer_1", scope="recordings", passage_codes=None):
    body = {"annotator_id": str(annotator_id), "layer": layer, "scope": scope}
    if scope == "recordings":
        body["recording_ids"] = [str(recording_id)]
    if scope == "passages":
        body["passage_codes"] = passage_codes
    return admin.post("/api/admin/assignments", json=body)


def test_two_annotators_can_hold_the_same_recording(admin, db, make_user, make_recording):
    first = make_user(email="first@test.local")
    second = make_user(email="second@test.local")
    rec = make_recording()

    assert _assign(admin, first.id, rec.id).json() == {"assigned": 1, "skipped": 0}
    assert _assign(admin, second.id, rec.id).json() == {"assigned": 1, "skipped": 0}
    assert _assign(admin, second.id, rec.id).json() == {"assigned": 0, "skipped": 1}

    listed = admin.get("/api/admin/assignable-recordings").json()
    row = next(item for item in listed if item["id"] == str(rec.id))
    assert row["layer_1_assigned_to"] == ["first@test.local", "second@test.local"]
    assert row["layer_2_assigned_to"] == []

    annot_a = _login("first@test.local")
    annot_b = _login("second@test.local")
    task_a = annot_a.get("/api/pool/next", params={"layer": "layer_1"})
    task_b = annot_b.get("/api/pool/next", params={"layer": "layer_1"})
    assert task_a.status_code == 200, task_a.text
    assert task_b.status_code == 200, task_b.text
    assert task_a.json()["recording_id"] == task_b.json()["recording_id"] == str(rec.id)
    assert task_a.json()["id"] != task_b.json()["id"]
    assert annot_a.get("/api/tasks/current").json()["id"] == task_a.json()["id"]
    assert annot_b.get("/api/tasks/current").json()["id"] == task_b.json()["id"]

    removed = admin.post(
        "/api/admin/assignments/unassign",
        json={"annotator_id": str(first.id), "layer": "layer_1", "scope": "recordings", "recording_ids": [str(rec.id)]},
    )
    assert removed.json() == {"assigned": 1, "skipped": 0}
    assert annot_a.get("/api/tasks/current").json() is None
    assert annot_b.get("/api/tasks/current").json()["id"] == task_b.json()["id"]

    listed = admin.get("/api/admin/assignable-recordings").json()
    row = next(item for item in listed if item["id"] == str(rec.id))
    assert row["layer_1_assigned_to"] == ["second@test.local"]
    db.expire_all()
    assert db.query(Task).filter_by(recording_id=rec.id, layer="layer_1", assigned_to=first.id).count() == 0


def test_passage_assignment_reaches_every_annotator(admin, make_user, make_passage, make_recording):
    first = make_user(email="passage-a@test.local")
    second = make_user(email="passage-b@test.local")
    passage = make_passage(code="PMULTI")
    rec = make_recording(passage=passage)
    make_recording(passage=passage)

    for person in (first, second):
        response = _assign(admin, person.id, None, layer="both", scope="passages", passage_codes=["pmulti"])
        assert response.status_code == 200, response.text
        assert response.json() == {"assigned": 4, "skipped": 0}

    listed = admin.get("/api/admin/assignable-recordings").json()
    match = [item for item in listed if item["passage_code"] == "PMULTI"]
    assert len(match) == 2
    for item in match:
        assert item["layer_1_assigned_to"] == ["passage-a@test.local", "passage-b@test.local"]
        assert item["layer_2_assigned_to"] == ["passage-a@test.local", "passage-b@test.local"]
    assert rec.id  # recording stayed in the passage


def test_ineligible_layer_is_skipped_without_blocking_the_other(admin, make_user, make_recording):
    only_layer_1 = make_user(email="layer1-only@test.local", l1=True, l2=False)
    rec = make_recording()
    response = _assign(admin, only_layer_1.id, rec.id, layer="both")
    assert response.json() == {"assigned": 1, "skipped": 1}
    row = next(item for item in admin.get("/api/admin/assignable-recordings").json() if item["id"] == str(rec.id))
    assert row["layer_1_assigned_to"] == ["layer1-only@test.local"]
    assert row["layer_2_assigned_to"] == []


def test_submitted_copy_stays_while_another_annotator_is_added(admin, db, make_user, make_recording):
    first = make_user(email="done@test.local")
    second = make_user(email="next@test.local")
    rec = make_recording()
    assert _assign(admin, first.id, rec.id).json()["assigned"] == 1

    db.expire_all()
    task = db.query(Task).filter_by(recording_id=rec.id, layer="layer_1").one()
    task.status = "submitted"
    task.checked_out_by = first.id
    db.commit()

    assert _assign(admin, first.id, rec.id).json() == {"assigned": 0, "skipped": 1}
    assert _assign(admin, second.id, rec.id).json() == {"assigned": 1, "skipped": 0}
    removed = admin.post(
        "/api/admin/assignments/unassign",
        json={"annotator_id": str(first.id), "layer": "layer_1", "scope": "recordings", "recording_ids": [str(rec.id)]},
    )
    assert removed.json() == {"assigned": 0, "skipped": 1}
    row = next(item for item in admin.get("/api/admin/assignable-recordings").json() if item["id"] == str(rec.id))
    assert row["layer_1_assigned_to"] == ["done@test.local", "next@test.local"]
