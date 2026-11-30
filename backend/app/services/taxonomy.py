"""Layer 2 error-tag taxonomy. Defaults match the Nov 2026 annotation change spec."""

from __future__ import annotations

from typing import NamedTuple

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.models import ErrorTag as ErrorTagRow

# Insertions are recorded via insertion slots, not as a word-row dropdown option.
INSERTION_CODE = "INS"

# Words with this tag are excluded from scoring (noise / talk-over).
AUDIO_PROBLEM_CODE = "AUD"


class ErrorTag(NamedTuple):
    code: str
    label: str
    counts_as_error: bool | None  # True = real mistake, False = note, None = special


# Seeded into the DB when empty / synced on startup.
# Real mistakes (True), just notes (False), special (None).
DEFAULT_ERROR_TAGS: tuple[ErrorTag, ...] = (
    # Real mistakes — lower the child's score
    ErrorTag("SUB", "Said a different word / کوئی اور لفظ پڑھا", True),
    ErrorTag("MIS", "Said it wrong / لفظ غلط پڑھا", True),
    ErrorTag("OMI", "Skipped word / لفظ چھوڑ دیا", True),
    ErrorTag("TOLD", "Got stuck / was told the word / اٹک گیا", True),
    ErrorTag("PAR", "Didn't finish the word / لفظ ادھورا چھوڑا", True),
    ErrorTag("WB", "Joined or broke words / الفاظ جوڑے یا توڑے", True),
    ErrorTag("TRN", "Words in wrong order / ترتیب بدل دی", True),
    ErrorTag("UNI", "Can't understand the child / سمجھ نہیں آیا", True),
    # Just notes — do not lower the score
    ErrorTag("SC", "Fixed it themselves / خود درست کیا", False),
    ErrorTag("REP", "Repeated / دہرایا", False),
    ErrorTag("HES", "Paused briefly / تھوڑا رکا", False),
    ErrorTag("SND", "Spelled it out first / ہجے کر کے پڑھا", False),
    ErrorTag("ACC", "Accent, but right word / لہجے کا فرق", False),
    # Special
    ErrorTag("AUD", "Audio problem / آواز کا مسئلہ", None),
    ErrorTag("UNSURE", "Not sure / یقین نہیں", None),
)

# Backward-compatible aliases used by older imports / export fallbacks.
ERROR_TAGS = DEFAULT_ERROR_TAGS
ERROR_TAG_CODES = tuple(t.code for t in DEFAULT_ERROR_TAGS)
ERROR_CODES = frozenset(t.code for t in DEFAULT_ERROR_TAGS if t.counts_as_error is True)
NON_ERROR_CODES = frozenset(t.code for t in DEFAULT_ERROR_TAGS if t.counts_as_error is False)


def list_tags(db: Session) -> list[ErrorTag]:
    rows = db.scalars(select(ErrorTagRow).order_by(ErrorTagRow.sort_order, ErrorTagRow.code)).all()
    return [ErrorTag(code=r.code, label=r.label, counts_as_error=r.counts_as_error) for r in rows]


def tag_sets(db: Session) -> tuple[frozenset[str], frozenset[str], frozenset[str]]:
    """Return (all_codes, error_codes, non_error_codes) from the live dropdown."""
    tags = list_tags(db)
    all_codes = frozenset(t.code for t in tags)
    error_codes = frozenset(t.code for t in tags if t.counts_as_error is True)
    non_error_codes = frozenset(t.code for t in tags if t.counts_as_error is False)
    return all_codes, error_codes, non_error_codes


def next_sort_order(db: Session) -> int:
    current = db.scalar(select(func.coalesce(func.max(ErrorTagRow.sort_order), 0)))
    return int(current or 0) + 1
