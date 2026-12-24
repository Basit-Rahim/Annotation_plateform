"""Annotators can propose changes to submitted work; an admin approves or rejects them."""

import pytest
from fastapi.testclient import TestClient

from app.main import app
from app.seed import seed_admin

MARKS = {"first_word_mark_seconds": 0.5, "last_word_mark_seconds": 2.5, "boundary_60s_mark_seconds": 2.0}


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


def _submitted_l1(make_user, make_recording, email="editor@test.local"):
    user = make_user(email=email)
    make_recording(assigned_to=user)
    client = _login(email)
    task = client.get("/api/pool/next", params={"layer": "layer_1"}).json()
    r = client.post(f"/api/tasks/{task['id']}/submit/layer_1", json={"transcript_urdu": "ایک لڑکا", **MARKS})
    assert r.status_code == 200, r.text
    return client, task["id"]


def _submitted_l2(make_user, make_recording, email="scorer@test.local"):
    user = make_user(email=email)
    make_recording(assigned_to=user)
    client = _login(email)
    task = client.get("/api/pool/next", params={"layer": "layer_2"}).json()
    words = [{"word_index": t["word_index"], "is_error": False} for t in task["tokens"]]
    r = client.post(f"/api/tasks/{task['id']}/submit/layer_2", json={**MARKS, "words": words})
    assert r.status_code == 200, r.text
    return client, task, words


def test_layer_1_request_approved_replaces_the_annotation(admin, make_user, make_recording):
    annot, task_id = _submitted_l1(make_user, make_recording)

    opened = annot.get(f"/api/tasks/{task_id}/edit")
    assert opened.status_code == 200, opened.text
    assert opened.json()["current"]["transcript_urdu"] == "ایک لڑکا"
    assert opened.json()["pending"] is None
    # The annotator can still play the recording while editing.
    assert annot.get(opened.json()["task"]["audio_url"]).status_code == 200

    sent = annot.put(
        f"/api/tasks/{task_id}/update-request",
        json={"payload": {"transcript_urdu": "ایک لڑکا اسکول", **MARKS}, "note": "missed a word"},
    )
    assert sent.status_code == 200, sent.text
    assert sent.json()["status"] == "pending"

    # Nothing changes until the admin decides.
    assert admin.get(f"/api/admin/submissions/{task_id}").json()["payload"]["transcript_urdu"] == "ایک لڑکا"
    mine = annot.get("/api/tasks/mine").json()["submitted"][0]
    assert mine["update_request_status"] == "pending"

    assert admin.get("/api/admin/update-requests/pending-count").json() == {"pending": 1}
    queue = admin.get("/api/admin/update-requests").json()
    assert [(r["task_id"], r["note"], r["requested_by_email"]) for r in queue] == [
        (task_id, "missed a word", "editor@test.local")
    ]
    detail = admin.get(f"/api/admin/update-requests/{queue[0]['id']}").json()
    assert detail["current"]["transcript_urdu"] == "ایک لڑکا"
    assert detail["proposed"]["transcript_urdu"] == "ایک لڑکا اسکول"

    approved = admin.post(f"/api/admin/update-requests/{queue[0]['id']}/approve", json={"note": "thanks"})
    assert approved.status_code == 200, approved.text
    assert admin.get(f"/api/admin/submissions/{task_id}").json()["payload"]["transcript_urdu"] == "ایک لڑکا اسکول"
    assert admin.get("/api/admin/update-requests").json() == []
    assert admin.get("/api/admin/update-requests/pending-count").json() == {"pending": 0}
    assert admin.post(f"/api/admin/update-requests/{queue[0]['id']}/reject", json={}).status_code == 409

    mine = annot.get("/api/tasks/mine").json()["submitted"][0]
    assert (mine["update_request_status"], mine["update_request_review_note"]) == ("approved", "thanks")
    assert annot.get(f"/api/tasks/{task_id}/edit").json()["last_reviewed"]["status"] == "approved"


def test_layer_2_request_rejected_leaves_the_annotation(admin, make_user, make_recording):
    annot, task, words = _submitted_l2(make_user, make_recording)
    changed = [dict(w) for w in words]
    changed[0] = {"word_index": changed[0]["word_index"], "is_error": True, "error_tag": "SUB"}
    proposal = {
        **MARKS, "words": changed, "recited": True,
        "insertions": [{"after_word_index": 1, "inserted_text": "اور", "position_within_slot": 1}],
    }
    assert annot.put(f"/api/tasks/{task['id']}/update-request", json={"payload": proposal}).status_code == 200

    (row,) = admin.get("/api/admin/update-requests").json()
    assert admin.post(f"/api/admin/update-requests/{row['id']}/reject", json={"note": "SUB is wrong"}).status_code == 200

    payload = admin.get(f"/api/admin/submissions/{task['id']}").json()["payload"]
    assert payload["recited"] is False and payload["insertions"] == []
    assert all(not w["is_error"] for w in payload["words"])
    assert annot.get("/api/tasks/mine").json()["submitted"][0]["update_request_review_note"] == "SUB is wrong"

    # A new request after a rejection can be approved and rewrites words and insertions.
    assert annot.put(f"/api/tasks/{task['id']}/update-request", json={"payload": proposal}).status_code == 200
    (row,) = admin.get("/api/admin/update-requests").json()
    assert admin.post(f"/api/admin/update-requests/{row['id']}/approve", json={}).status_code == 200
    payload = admin.get(f"/api/admin/submissions/{task['id']}").json()["payload"]
    assert payload["recited"] is True
    assert payload["words"][0] == {"word_index": 1, "is_error": True, "error_tag": "SUB"}
    assert len(payload["words"]) == len(words)
    assert payload["insertions"] == [{"after_word_index": 1, "inserted_text": "اور", "position_within_slot": 1}]


def test_resending_replaces_the_open_request_and_withdraw_cancels_it(admin, make_user, make_recording):
    annot, task_id = _submitted_l1(make_user, make_recording)
    url = f"/api/tasks/{task_id}/update-request"
    assert annot.put(url, json={"payload": {"transcript_urdu": "پہلی", **MARKS}}).status_code == 200
    assert annot.put(url, json={"payload": {"transcript_urdu": "دوسری", **MARKS}}).status_code == 200

    (row,) = admin.get("/api/admin/update-requests").json()
    assert admin.get(f"/api/admin/update-requests/{row['id']}").json()["proposed"]["transcript_urdu"] == "دوسری"

    assert annot.delete(url).status_code == 204
    assert admin.get("/api/admin/update-requests").json() == []
    assert annot.delete(url).status_code == 404
    assert annot.get("/api/tasks/mine").json()["submitted"][0]["update_request_status"] is None


def test_invalid_or_unchanged_proposals_are_refused(admin, make_user, make_recording):
    annot, task_id = _submitted_l1(make_user, make_recording)
    url = f"/api/tasks/{task_id}/update-request"
    assert annot.put(url, json={"payload": {"transcript_urdu": "ایک لڑکا", **MARKS}}).status_code == 422
    assert annot.put(url, json={"payload": {"transcript_urdu": "   ", **MARKS}}).status_code == 422
    assert annot.put(url, json={"payload": {"transcript_urdu": "x"}}).status_code == 422
    bad_marks = {**MARKS, "last_word_mark_seconds": 0.1}
    assert annot.put(url, json={"payload": {"transcript_urdu": "نیا", **bad_marks}}).status_code == 422
    assert admin.get("/api/admin/update-requests").json() == []


def test_only_the_submitter_can_edit(admin, make_user, make_recording):
    _, task_id = _submitted_l1(make_user, make_recording)
    make_user(email="other@test.local")
    other = _login("other@test.local")
    assert other.get(f"/api/tasks/{task_id}/edit").status_code == 404
    assert other.put(
        f"/api/tasks/{task_id}/update-request", json={"payload": {"transcript_urdu": "نیا", **MARKS}}
    ).status_code == 404
    # Admin endpoints stay admin-only.
    assert other.get("/api/admin/update-requests").status_code == 403


def test_unsubmitted_task_cannot_be_edited(make_user, make_recording):
    user = make_user(email="busy@test.local")
    make_recording(assigned_to=user)
    client = _login("busy@test.local")
    task = client.get("/api/pool/next", params={"layer": "layer_1"}).json()
    assert client.get(f"/api/tasks/{task['id']}/edit").status_code == 409
