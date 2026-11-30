"""PDF multi-passage import: bold Urdu title + paragraph; preview then confirm."""

import pytest
from fastapi.testclient import TestClient

from app.main import app
from app.models import AuditLog, Passage
from app.seed import seed_admin
from app.services import pdf_passages as pdf_mod
from app.services.pdf_passages import ParsedPassage, _Line, parse_passages, parse_styled_passages


SAMPLE_CODED = """\
Cover page ignored until a P## code appears.

P01 درخت لگاؤ
ارے رکو یہ تم کیا کر رہے ہو
جنگل کے درمیان

P02: پانی کی اہمیت
پانی اللہ کی ایک بڑی نعمت ہے
اور تمام جانداروں کی زندگی

Passage P03 | استاد صاحب کا سبق
آج اسکول کا پہلا دن تھا
"""

SAMPLE_TITLE_PARA = """\
درخت لگاؤ، خود کو بچاؤ
ارے رکو یہ تم کیا کر رہے ہو جنگل کے درمیان یہ پیپل کا درخت

پانی کی اہمیت
پانی اللہ کی ایک بڑی نعمت ہے اور تمام جانداروں کی زندگی کا انحصار
"""


def test_parse_multiple_passages_from_coded_headers():
    parsed = parse_passages(SAMPLE_CODED)
    assert [p.code for p in parsed] == ["P01", "P02", "P03"]
    assert parsed[0].title == "درخت لگاؤ"
    assert "ارے رکو" in parsed[0].urdu_text


def test_parse_title_then_paragraph_blocks():
    parsed = parse_passages(SAMPLE_TITLE_PARA)
    assert len(parsed) == 2
    assert parsed[0].code == "P01"
    assert parsed[0].title.startswith("درخت لگاؤ")
    assert "ارے رکو" in parsed[0].urdu_text
    assert parsed[1].code == "P02"
    assert "پانی" in parsed[1].title
    assert "نعمت" in parsed[1].urdu_text


def test_parse_styled_bold_urdu_titles():
    lines = [
        _Line("درخت لگاؤ", bold=True, size=16),
        _Line("ارے رکو یہ تم کیا کر رہے ہو", bold=False, size=12),
        _Line("جنگل کے درمیان", bold=False, size=12),
        _Line("پانی کی اہمیت", bold=True, size=16),
        _Line("پانی اللہ کی ایک بڑی نعمت ہے", bold=False, size=12),
    ]
    parsed = parse_styled_passages(lines)
    assert [p.code for p in parsed] == ["P01", "P02"]
    assert parsed[0].title == "درخت لگاؤ"
    assert "ارے رکو" in parsed[0].urdu_text
    assert parsed[1].title == "پانی کی اہمیت"



def test_parse_styled_larger_font_titles():
    """Titles often come through as larger font even when bold flags are missing."""
    lines = [
        _Line("درخت لگاؤ خود کو بچاؤ", bold=False, size=18),
        _Line("ارے رکو یہ تم کیا کر رہے ہو جنگل کے درمیان", bold=False, size=12),
        _Line("پانی کی اہمیت", bold=False, size=18),
        _Line("پانی اللہ کی ایک بڑی نعمت ہے", bold=False, size=12),
    ]
    parsed = parse_styled_passages(lines)
    assert [p.code for p in parsed] == ["P01", "P02"]
    assert "درخت" in parsed[0].title
    assert "ارے رکو" in parsed[0].urdu_text
    assert parsed[1].title == "پانی کی اہمیت"


def test_styled_title_keeps_explicit_code():
    lines = [
        _Line("P17 میرا عنوان", bold=True, size=16),
        _Line("یہ پاسیج کا متن ہے", bold=False, size=12),
    ]
    parsed = parse_styled_passages(lines)
    assert parsed[0].code == "P17"
    assert parsed[0].title == "میرا عنوان"


def test_parse_rejects_duplicate_codes():
    with pytest.raises(ValueError, match="Duplicate passage code P01"):
        parse_passages("P01 A\none\nP01 B\ntwo\n")


def test_parse_rejects_empty_body():
    with pytest.raises(ValueError, match="no Urdu text"):
        parse_passages("P01 Only Title\n\n")


def test_parse_rejects_missing_headers():
    with pytest.raises(ValueError, match="No passages found"):
        parse_passages("just some english text without titles\n")


@pytest.fixture
def admin(_clean):
    seed_admin()
    client = TestClient(app)
    assert client.post(
        "/api/auth/login", json={"email": "admin@test.local", "password": "admin-password"}
    ).status_code == 200
    return client


def test_upload_pdf_previews_without_creating(admin, db, make_passage, monkeypatch):
    make_passage(code="P01", text_="پرانا متن ایک دو")
    parsed = [
        ParsedPassage("P01", "درخت لگاؤ", "نیا متن جو تبدیل نہیں ہونا چاہیے"),
        ParsedPassage("P90", "نیا حوالہ", "یہ بالکل نیا پاسیج ہے"),
        ParsedPassage("P91", "دوسرا نیا", "اور یہ بھی نیا ہے"),
    ]
    monkeypatch.setattr(pdf_mod, "passages_from_pdf", lambda _data: parsed)

    r = admin.post(
        "/api/admin/passages/upload-pdf",
        files={"file": ("book.pdf", b"%PDF-1.4 fake-bytes", "application/pdf")},
    )
    assert r.status_code == 200, r.text
    preview = r.json()
    assert preview["filename"] == "book.pdf"
    assert [p["code"] for p in preview["passages"]] == ["P01", "P90", "P91"]
    assert preview["passages"][0]["status"] == "exists"
    assert preview["passages"][1]["status"] == "new"
    assert db.query(Passage).count() == 1
    assert db.query(AuditLog).filter_by(action="passage.pdf_upload").count() == 0


def test_confirm_pdf_creates_selected_and_skips_existing(admin, db, make_passage):
    existing = make_passage(code="P01", text_="پرانا متن ایک دو")
    old_tokens = [t.printed_word for t in existing.tokens]
    old_id = existing.id

    r = admin.post(
        "/api/admin/passages/confirm-pdf",
        json={
            "filename": "book.pdf",
            "passages": [
                {"code": "P01", "title": "Should stay skipped", "urdu_text": "نیا متن جو تبدیل نہیں ہونا چاہیے"},
                {"code": "P90", "title": "نیا حوالہ", "urdu_text": "یہ بالکل نیا پاسیج ہے"},
                {"code": "P91", "title": "دوسرا نیا", "urdu_text": "اور یہ بھی نیا ہے"},
            ],
        },
    )
    assert r.status_code == 200, r.text
    result = r.json()
    assert [c["code"] for c in result["created"]] == ["P90", "P91"]
    assert result["skipped"][0]["code"] == "P01"

    db.expire_all()
    kept = db.query(Passage).filter_by(code="P01").one()
    assert kept.id == old_id
    assert kept.urdu_text == "پرانا متن ایک دو"
    assert [t.printed_word for t in kept.tokens] == old_tokens
    assert db.query(Passage).count() == 3
    assert db.query(AuditLog).filter_by(action="passage.pdf_upload").count() == 1


def test_upload_rejects_non_pdf(admin):
    r = admin.post(
        "/api/admin/passages/upload-pdf",
        files={"file": ("notes.txt", b"P01 A\nhi\n", "text/plain")},
    )
    assert r.status_code == 400


def test_upload_rejects_unparseable_pdf(admin, monkeypatch):
    def boom(_data: bytes):
        raise ValueError("No extractable text found in the PDF")

    monkeypatch.setattr(pdf_mod, "passages_from_pdf", boom)
    r = admin.post(
        "/api/admin/passages/upload-pdf",
        files={"file": ("empty.pdf", b"%PDF-1.4", "application/pdf")},
    )
    assert r.status_code == 422
    assert "No extractable text" in r.json()["detail"]

def test_rebuild_line_joins_letter_spacing():
    # Tiny gaps = letter-spacing; larger gaps = word breaks (RTL). Boxes are (x0, x1, text).
    items = [
        (30.0, 40.0, "پ"),
        (20.0, 29.5, "ان"),
        (10.0, 19.5, "ی"),
        (0.0, 5.0, "ہے"),
    ]
    assert pdf_mod._rebuild_line(items, rtl=True) == "پانی ہے"


def test_triplet_header_regex():
    m = pdf_mod.TRIPLET_HEADER.match("Triplet 6 · Don't hurt anyone's feelings · Grade 4, top of band")
    assert m is not None
    assert m.group(1) == "6"
    assert "hurt" in m.group(2)
    assert m.group(3) == "4"
    assert m.group(4) == "top of band"



def test_parse_passage_title_parts():
    from app.services.passage_title import parse_passage_title

    p = parse_passage_title("درخت لگاؤ، خود کو بچاؤ — Plant a Tree, Save Yourself (Medium)")
    assert p.title_urdu == "درخت لگاؤ، خود کو بچاؤ"
    assert p.title_en == "Plant a Tree, Save Yourself"
    assert p.level == "Medium"
    assert p.grade is None

    p = parse_passage_title("پانی — Water (Grade 2, medium)")
    assert p.title_urdu == "پانی"
    assert p.title_en == "Water"
    assert p.grade == 2
    assert p.level == "medium"

    p = parse_passage_title("شہزاد رائے — Shehzad Rai (Biography) (Easy)")
    assert p.title_en == "Shehzad Rai (Biography)"
    assert p.level == "Easy"
