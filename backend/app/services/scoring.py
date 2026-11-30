"""ORF-style scoring from saved Layer 2 judgements (rescorable without re-listening)."""

from __future__ import annotations

from collections import Counter
from dataclasses import dataclass
from decimal import Decimal
from typing import Iterable

from app.services.taxonomy import AUDIO_PROBLEM_CODE


@dataclass(frozen=True)
class WordJudgementView:
    word_index: int
    is_error: bool
    error_tag: str | None


@dataclass(frozen=True)
class ScoreResult:
    passage_word_count: int
    words_in_minute: int
    words_scored: int  # excludes AUD
    error_count: int
    correct_count: int
    wcpm: float
    percent_correct: float
    self_correction_count: int
    tag_counts: dict[str, int]
    insertion_count: int  # saved but not scored
    minutes: float


def _seconds(v: Decimal | float | None) -> float | None:
    if v is None:
        return None
    return float(v)


def _estimate_time(word_index: int, n: int, first: float | None, last: float | None) -> float:
    """Interpolate word time between first and last marks (no forced alignment yet)."""
    if first is None:
        return 0.0
    if last is None or n <= 1:
        return first
    return first + (last - first) * (word_index - 1) / (n - 1)


def score_layer2(
    words: Iterable[WordJudgementView],
    *,
    passage_word_count: int,
    error_codes: frozenset[str],
    first_word_mark_seconds: Decimal | float | None,
    last_word_mark_seconds: Decimal | float | None,
    boundary_60s_mark_seconds: Decimal | float | None,
    insertion_count: int = 0,
) -> ScoreResult:
    """WCPM = (words_read − real_mistakes) / minutes inside the 1-minute window.

    Notes do not lower the score. AUD words are left out. Insertions are ignored.
    """
    first = _seconds(first_word_mark_seconds)
    last = _seconds(last_word_mark_seconds)
    boundary = _seconds(boundary_60s_mark_seconds)
    if boundary is None and first is not None:
        boundary = first + 60.0
    if boundary is None:
        boundary = 60.0

    n = max(passage_word_count, 1)
    word_list = list(words)
    in_minute = [w for w in word_list if _estimate_time(w.word_index, n, first, last) <= boundary]
    scored = [w for w in in_minute if w.error_tag != AUDIO_PROBLEM_CODE]

    tag_counts: Counter[str] = Counter()
    errors = 0
    sc = 0
    for w in scored:
        tag = w.error_tag
        if tag:
            tag_counts[tag] += 1
        if tag == "SC":
            sc += 1
        if tag in error_codes:
            errors += 1
        elif w.is_error and not tag:
            errors += 1

    correct = max(len(scored) - errors, 0)
    if first is not None and last is not None and last <= boundary:
        minutes = max((last - first) / 60.0, 1 / 60)
    else:
        minutes = 1.0

    pct = (correct / len(scored)) if scored else 0.0
    return ScoreResult(
        passage_word_count=passage_word_count,
        words_in_minute=len(in_minute),
        words_scored=len(scored),
        error_count=errors,
        correct_count=correct,
        wcpm=round(correct / minutes, 2),
        percent_correct=round(pct, 4),
        self_correction_count=sc,
        tag_counts=dict(tag_counts),
        insertion_count=insertion_count,
        minutes=round(minutes, 4),
    )


def _tokenize_words(text: str) -> list[str]:
    return [w for w in (text or "").split() if w]


def _align_words(passage: list[str], transcript: list[str]) -> list[tuple[str, str | None, str | None]]:
    """Return ops as (type, passage_word|None, transcript_word|None). Types: equal, replace, insert, delete."""
    n, m = len(passage), len(transcript)
    dp = [[0] * (m + 1) for _ in range(n + 1)]
    for i in range(n - 1, -1, -1):
        for j in range(m - 1, -1, -1):
            if passage[i] == transcript[j]:
                dp[i][j] = dp[i + 1][j + 1] + 1
            else:
                dp[i][j] = max(dp[i + 1][j], dp[i][j + 1])
    ops: list[tuple[str, str | None, str | None]] = []
    i = j = 0
    while i < n and j < m:
        if passage[i] == transcript[j]:
            ops.append(("equal", passage[i], transcript[j]))
            i += 1
            j += 1
        elif dp[i + 1][j] >= dp[i][j + 1]:
            ops.append(("delete", passage[i], None))
            i += 1
        else:
            ops.append(("insert", None, transcript[j]))
            j += 1
    while i < n:
        ops.append(("delete", passage[i], None))
        i += 1
    while j < m:
        ops.append(("insert", None, transcript[j]))
        j += 1
    # Collapse adjacent delete+insert (either order) into replace
    collapsed: list[tuple[str, str | None, str | None]] = []
    k = 0
    while k < len(ops):
        cur = ops[k]
        nxt = ops[k + 1] if k + 1 < len(ops) else None
        if cur[0] == "delete" and nxt and nxt[0] == "insert":
            collapsed.append(("replace", cur[1], nxt[2]))
            k += 2
        elif cur[0] == "insert" and nxt and nxt[0] == "delete":
            collapsed.append(("replace", nxt[1], cur[2]))
            k += 2
        else:
            collapsed.append(cur)
            k += 1
    return collapsed


def score_layer1_transcript(
    passage_urdu: str,
    transcript_urdu: str,
    *,
    first_word_mark_seconds: Decimal | float | None,
    last_word_mark_seconds: Decimal | float | None,
    boundary_60s_mark_seconds: Decimal | float | None,
) -> ScoreResult:
    """ORF-style WCPM from Layer 1 free transcript vs printed passage.

    equal → correct; replace/delete → error; inserts saved but not scored.
    Uses the same 1-minute window / minutes rule as Layer 2.
    """
    passage = _tokenize_words(passage_urdu)
    transcript = _tokenize_words(transcript_urdu)
    ops = _align_words(passage, transcript)
    judgements: list[WordJudgementView] = []
    insertions = 0
    word_index = 0
    for typ, _pw, _tw in ops:
        if typ == "insert":
            insertions += 1
            continue
        word_index += 1
        if typ == "equal":
            judgements.append(WordJudgementView(word_index, False, None))
        elif typ == "replace":
            judgements.append(WordJudgementView(word_index, True, "SUB"))
        else:  # delete
            judgements.append(WordJudgementView(word_index, True, "OMI"))
    return score_layer2(
        judgements,
        passage_word_count=max(len(passage), 1),
        error_codes=frozenset({"SUB", "OMI"}),
        first_word_mark_seconds=first_word_mark_seconds,
        last_word_mark_seconds=last_word_mark_seconds,
        boundary_60s_mark_seconds=boundary_60s_mark_seconds,
        insertion_count=insertions,
    )

