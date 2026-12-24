import unicodedata

from app.schemas import InsertionIn, Layer1Submit
from app.services.normalisation import normalise
from app.services.urdu_keyboard import canonicalize_urdu

MARKS = {
    "first_word_mark_seconds": 0.4,
    "last_word_mark_seconds": 2.6,
    "boundary_60s_mark_seconds": 2.95,
}

# What a desktop Urdu keyboard produces for this sentence.
DESKTOP = "بیت کتاب وہ کیا۔"
# Arabic keyboard / older phone Urdu layouts: yeh, kaf, heh, plus an RLM
# and a ZWNJ that the phone inserts on its own.
PHONE = "\u200fبيت كتاب\u200c وه کیا۔"


def test_phone_and_desktop_store_the_same_codepoints():
    assert canonicalize_urdu(PHONE) == canonicalize_urdu(DESKTOP) == DESKTOP
    assert normalise(PHONE) == normalise(DESKTOP)


def test_alef_maksura_and_teh_marbuta_match_urdu_letters():
    assert canonicalize_urdu("على") == "علی"
    assert canonicalize_urdu("مدرسة") == "مدرسہ"
    assert canonicalize_urdu("\u06c3") == "ہ"  # teh marbuta goal


def test_presentation_forms_match_urdu_letters():
    assert canonicalize_urdu("\ufef1") == "ی"  # Arabic yeh isolated form
    assert canonicalize_urdu("\ufedb") == "ک"  # Arabic kaf initial form
    assert canonicalize_urdu("\ufeeb") == "ہ"  # Arabic heh initial form
    assert canonicalize_urdu("\ufefb") == "لا"  # lam-alef ligature


def test_invisible_marks_and_odd_spaces_disappear():
    marked = "\u061cبیت\u200d\u200b\ufeff\u202a\u202c\u2066\u2069"
    assert canonicalize_urdu(marked) == "بیت"
    assert canonicalize_urdu("بیت\u202fکتاب") == "بیت کتاب"
    assert canonicalize_urdu("بیت\r\nکتاب\r") == "بیت\nکتاب\n"


def test_nfc_and_heh_hamza_have_one_encoding():
    assert canonicalize_urdu("ا\u0653م") == "آم"
    assert unicodedata.is_normalized("NFC", canonicalize_urdu("ا\u0653م"))
    # ہ + hamza composes to U+06C2; the Urdu key is U+06C0. Both must match.
    assert canonicalize_urdu("ہ\u0654") == "\u06c0"
    assert canonicalize_urdu("\u06c2") == "\u06c0"


def test_digits_stay_digits_but_share_one_encoding():
    assert canonicalize_urdu("٥ بچے") == "۵ بچے"
    assert canonicalize_urdu("۵ بچے ہیں۔") == "۵ بچے ہیں۔"
    # Wording changes stay in Annex E.4, not in the stored transcript.
    assert normalise("٥ بچے") == normalise("۵ بچے") == "پانچ بچے"


def test_real_urdu_letters_and_tokens_are_kept():
    sample = "پڑھنا [unintelligible] ئ ے ھ گھر"
    assert canonicalize_urdu(sample) == sample


def test_diacritics_stay_but_use_canonical_order():
    # Phones can emit the same marks in a different order. NFC keeps them
    # (Annex E.4 is what strips them) and gives both devices one sequence.
    raw = "مَحَبَّت"
    folded = canonicalize_urdu(raw)
    assert folded == unicodedata.normalize("NFC", raw)
    assert folded != "محبت"
    assert normalise(raw) == "محبت"


def test_idempotent():
    once = canonicalize_urdu(PHONE)
    assert canonicalize_urdu(once) == once


def test_layer1_submit_folds_before_save():
    phone = Layer1Submit(transcript_urdu=PHONE, **MARKS)
    desktop = Layer1Submit(transcript_urdu=DESKTOP, **MARKS)
    assert phone.transcript_urdu == desktop.transcript_urdu == DESKTOP


def test_layer2_insertion_folds_before_save():
    row = InsertionIn(after_word_index=1, inserted_text="كا", position_within_slot=1)
    assert row.inserted_text == "کا"
