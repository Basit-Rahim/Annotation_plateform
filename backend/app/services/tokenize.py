"""Passage tokenisation: whitespace split with optional punctuation display split."""

from __future__ import annotations

import re
from dataclasses import dataclass

# Leading/trailing Latin + Arabic punctuation commonly stuck to Urdu words.
_LEAD = re.compile(r"^[\s\"'“”‘’«»\(\)\[\]\{\}<>]+")
_TRAIL = re.compile(r"[\s\"'“”‘’«»\(\)\[\]\{\}<>,.;:!?\-–—،؛؟٫٬]+$")


@dataclass(frozen=True)
class TokenParts:
    printed_word: str  # as stored / matched to audio alignment
    core: str
    leading_punct: str
    trailing_punct: str
    line_index: int


def split_punct(word: str) -> tuple[str, str, str]:
    lead_m = _LEAD.match(word)
    leading = lead_m.group(0) if lead_m else ""
    rest = word[len(leading) :]
    trail_m = _TRAIL.search(rest)
    trailing = trail_m.group(0) if trail_m else ""
    core = rest[: len(rest) - len(trailing)] if trailing else rest
    if not core:
        return word, word, ""
    return leading, core, trailing


def tokenize_passage(urdu_text: str) -> list[TokenParts]:
    out: list[TokenParts] = []
    raw_lines = urdu_text.splitlines() or [urdu_text]
    for li, line in enumerate(raw_lines, start=1):
        for w in line.split():
            lead, core, trail = split_punct(w)
            out.append(
                TokenParts(
                    printed_word=w,
                    core=core,
                    leading_punct=lead,
                    trailing_punct=trail,
                    line_index=li,
                )
            )
    return out
