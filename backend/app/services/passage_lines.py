"""Derive per-word line indices from passage text (newlines = sheet lines)."""

from __future__ import annotations


def line_indices_for_text(urdu_text: str, word_count: int) -> list[int]:
    """1-based line_index for each whitespace token, matching PassageToken order.

    Tokenisation matches seed/create: words are split on whitespace; newlines only
    affect which line a word belongs to. If counts diverge, every word is line 1.
    """
    lines: list[int] = []
    raw_lines = urdu_text.splitlines() or [urdu_text]
    for li, line in enumerate(raw_lines, start=1):
        for _ in line.split():
            lines.append(li)
    if len(lines) != word_count:
        return [1] * word_count
    return lines
