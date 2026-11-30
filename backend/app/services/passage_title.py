"""Parse composite passage titles into structured fields.

Supported shapes:
  درخت لگاؤ، خود کو بچاؤ — Plant a Tree, Save Yourself (Medium)
  پانی — Water (Grade 2, medium)
  شہزاد رائے — Shehzad Rai (Biography) (Easy)
"""

from __future__ import annotations

import re
from dataclasses import dataclass

_SPLIT = re.compile(
    r"^(?P<title_urdu>.+?)\s*[—–]\s*(?P<title_en>.+)\s*\((?P<meta>[^)]+)\)\s*$"
)
_GRADE_META = re.compile(r"^Grade\s+(\d+)\s*,\s*(.+)$", re.IGNORECASE)


@dataclass(frozen=True)
class TitleParts:
    title_urdu: str | None
    title_en: str | None
    level: str | None
    grade: int | None


def parse_passage_title(title: str) -> TitleParts:
    raw = (title or "").strip()
    if not raw:
        return TitleParts(None, None, None, None)
    match = _SPLIT.match(raw)
    if not match:
        return TitleParts(title_urdu=raw, title_en=None, level=None, grade=None)
    title_urdu = match.group("title_urdu").strip()
    title_en = match.group("title_en").strip()
    meta = match.group("meta").strip()
    grade_match = _GRADE_META.match(meta)
    if grade_match:
        return TitleParts(
            title_urdu=title_urdu or None,
            title_en=title_en or None,
            grade=int(grade_match.group(1)),
            level=grade_match.group(2).strip() or None,
        )
    return TitleParts(
        title_urdu=title_urdu or None,
        title_en=title_en or None,
        grade=None,
        level=meta or None,
    )


def compose_passage_title(
    *,
    title_urdu: str | None,
    title_en: str | None,
    level: str | None,
    grade: int | None,
    fallback: str = "",
) -> str:
    """Rebuild a display title from structured parts when possible."""
    urdu = (title_urdu or "").strip()
    en = (title_en or "").strip()
    lvl = (level or "").strip()
    if urdu and en and grade is not None and lvl:
        return f"{urdu} — {en} (Grade {grade}, {lvl})"
    if urdu and en and lvl:
        return f"{urdu} — {en} ({lvl})"
    if urdu and en:
        return f"{urdu} — {en}"
    if urdu:
        return urdu
    return (fallback or en or lvl or "").strip()
