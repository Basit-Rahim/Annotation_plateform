"""Kobo import matches existing passages by English/Urdu title."""

from app.services import kobo as kobo_mod


def test_parse_grade_from_class_label():
    assert kobo_mod._parse_grade("Class 5") == 5
    assert kobo_mod._parse_grade("5") == 5
    assert kobo_mod._parse_grade("") == 2


def test_pick_field_case_insensitive():
    row = {"Passage title": "Eid-ul-Fitr", "Class": "Class 5", "Passage level": "Easy"}
    assert kobo_mod._pick_field(row, "passage_title,Passage title") == "Eid-ul-Fitr"
    assert kobo_mod._pick_field(row, "grade,Grade,class,Class") == "Class 5"
    assert kobo_mod._pick_field(row, "passage_level,Passage level") == "Easy"


def test_find_passage_by_title(db, make_passage):
    p = make_passage(code="P11", text_="عید کا دن خوشی کا دن ہے ایک دو تین")
    p.title = "عید الفطر — Eid-ul-Fitr (Easy)"
    p.title_urdu = "عید الفطر"
    p.title_en = "Eid-ul-Fitr"
    p.level = "Easy"
    db.commit()

    found = kobo_mod._find_passage_by_title(db, "Eid-ul-Fitr", "Easy")
    assert found is not None
    assert found.code == "P11"

    found2 = kobo_mod._find_passage_by_title(db, "eid-ul-fitr", None)
    assert found2 is not None and found2.code == "P11"


def test_ensure_passage_uses_existing_title(db, make_passage, make_user):
    from app.models import Passage

    admin = make_user(role="admin")
    p = make_passage(code="P11", text_="عید کا دن خوشی کا دن ہے ایک دو تین")
    p.title = "عید الفطر — Eid-ul-Fitr (Easy)"
    p.title_urdu = "عید الفطر"
    p.title_en = "Eid-ul-Fitr"
    p.level = "Easy"
    db.commit()

    passage, created = kobo_mod._ensure_passage(
        db,
        admin,
        {
            "passage_code": "KOBOTOOL",
            "passage_title": "Eid-ul-Fitr",
            "passage_level": "Easy",
            "urdu_text": "Eid-ul-Fitr",
        },
        ip=None,
    )
    assert created is False
    assert passage.code == "P11"
    assert db.query(Passage).count() == 1
