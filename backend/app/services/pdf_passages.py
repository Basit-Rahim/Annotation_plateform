"""Parse multi-passage PDFs into {code, title, urdu_text}.

Supported layouts (tried in order):

1. **Triplet print-ready** (one passage per page), Word→PDF Nastaliq:
     Triplet N · <English theme> · Grade G, <difficulty>
     <bold Urdu title>
     <regular Urdu body>
   Codes: T{NN}-G{grade}. Letter-spaced Urdu is rebuilt from word boxes.

2. **Bold Urdu title + paragraph** (legacy / generic).

3. **P## headers** or blank-line title/body blocks (plain text).
"""

from __future__ import annotations

import re
from dataclasses import dataclass

import pymupdf

TITLE_CODE = re.compile(
    r"^(?:Passage\s+)?(P\d{2})\b\s*[:.\-|–—]?\s*(.*)$",
    re.IGNORECASE,
)
PASSAGE_HEADER = TITLE_CODE

TRIPLET_HEADER = re.compile(
    r"Triplet\s+(\d+)\s*[·•.\-–—]\s*(.+?)\s*[·•.\-–—]\s*Grade\s+(\d+)\s*,\s*(.+?)\s*$",
    re.IGNORECASE,
)

_BOLD_FLAG = 1 << 4
_URDU_RE = re.compile(r"[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\uFB50-\uFDFF\uFE70-\uFEFF]")
_GAP_THRESH = 2.5  # PDF points; smaller → same word (letter-spacing)
_Y_TOL = 10.0  # cluster Nastaliq glyphs into one visual line
_URDU_PUNCT = "۔،؟"


@dataclass(frozen=True)
class ParsedPassage:
    code: str
    title: str
    urdu_text: str
    title_urdu: str | None = None
    title_en: str | None = None
    level: str | None = None
    grade: int | None = None


@dataclass(frozen=True)
class _Line:
    text: str
    bold: bool
    size: float


def _is_urdu_heavy(text: str) -> bool:
    letters = [c for c in text if c.isalpha() or _URDU_RE.search(c)]
    if not letters:
        return False
    urdu = sum(1 for c in letters if _URDU_RE.search(c))
    return urdu / len(letters) >= 0.4


def _has_urdu_or_punct(text: str) -> bool:
    return bool(_URDU_RE.search(text)) or any(c in _URDU_PUNCT for c in text)


def _rebuild_line(items: list[tuple[float, float, str]], *, rtl: bool) -> str:
    """Join glyph boxes on one line; tiny gaps mean letter-spacing, larger gaps mean words."""
    if not items:
        return ""
    items = sorted(items, key=lambda t: (-t[0] if rtl else t[0]))
    parts = [items[0][2]]
    for i in range(1, len(items)):
        if rtl:
            gap = items[i - 1][0] - items[i][1]
        else:
            gap = items[i][0] - items[i - 1][1]
        parts.append(items[i][2] if gap < _GAP_THRESH else " " + items[i][2])
    return re.sub(r" +", " ", "".join(parts)).strip()


def _cluster_visual_lines(
    words: list[tuple[float, float, float, float, str]],
    *,
    y_tol: float = _Y_TOL,
) -> list[list[tuple[float, float, float, float, str]]]:
    """Group word boxes whose vertical centers are within y_tol (Nastaliq baselines vary)."""
    if not words:
        return []
    ordered = sorted(words, key=lambda w: (w[2] + w[3]) / 2)
    lines: list[list[tuple[float, float, float, float, str]]] = []
    for w in ordered:
        yc = (w[2] + w[3]) / 2
        if not lines:
            lines.append([w])
            continue
        last = lines[-1]
        lyc = sum((x[2] + x[3]) / 2 for x in last) / len(last)
        if abs(yc - lyc) <= y_tol:
            last.append(w)
        else:
            lines.append([w])
    return lines


def _join_visual_lines(parts: list[str]) -> str:
    """Join visual lines with spaces; glue only lone letter fragments from Word wraps."""
    if not parts:
        return ""
    out = parts[0]
    for nxt in parts[1:]:
        if not nxt:
            continue
        if not out:
            out = nxt
            continue
        prev_tok = out.split()[-1]
        next_tok = nxt.split()[0]
        glue = False
        if len(prev_tok) == 1 and _URDU_RE.search(prev_tok):
            glue = True
        elif (
            len(next_tok) == 1
            and _URDU_RE.search(next_tok)
            and len(prev_tok) <= 2
            and prev_tok[-1] not in _URDU_PUNCT
        ):
            glue = True
        out = out + nxt if glue else f"{out} {nxt}"
    return re.sub(r" +", " ", out).strip()


def _words_to_urdu(words: list[tuple[float, float, float, float, str]]) -> str:
    lines = _cluster_visual_lines(words)
    parts = [_rebuild_line([(w[0], w[1], w[4]) for w in line], rtl=True) for line in lines]
    return _join_visual_lines([p for p in parts if p])


def _bold_rects(page: pymupdf.Page) -> list[tuple[float, float, float, float]]:
    rects: list[tuple[float, float, float, float]] = []
    for block in page.get_text("dict")["blocks"]:
        if block.get("type") != 0:
            continue
        for line in block.get("lines") or []:
            for span in line.get("spans") or []:
                font = str(span.get("font") or "")
                flags = int(span.get("flags") or 0)
                if "bold" not in font.lower() and not (flags & _BOLD_FLAG):
                    continue
                if not (span.get("text") or "").strip():
                    continue
                x0, y0, x1, y1 = span["bbox"]
                rects.append((x0, y0, x1, y1))
    return rects


def _word_in_rects(x0: float, y0: float, x1: float, y1: float, rects: list[tuple[float, float, float, float]]) -> bool:
    cx, cy = (x0 + x1) / 2, (y0 + y1) / 2
    for rx0, ry0, rx1, ry1 in rects:
        if rx0 - 1 <= cx <= rx1 + 1 and ry0 - 1 <= cy <= ry1 + 1:
            return True
    return False


def _parse_triplet_pdf(doc: pymupdf.Document) -> list[ParsedPassage] | None:
    """Return passages if this looks like the Triplet print-ready booklet; else None."""
    header_hits = 0
    pages_out: list[ParsedPassage] = []
    seen: set[str] = set()

    for page in doc:
        header = None
        for raw in page.get_text("text").splitlines():
            match = TRIPLET_HEADER.match(re.sub(r"\s+", " ", raw.strip()))
            if match:
                header = {
                    "triplet": int(match.group(1)),
                    "theme_en": match.group(2).strip(),
                    "grade": int(match.group(3)),
                    "level": match.group(4).strip(),
                }
                header_hits += 1
                break
        if header is None:
            continue

        bold_rects = _bold_rects(page)
        title_max_y = max((r[3] for r in bold_rects), default=0.0)
        # Titles: one visual line — sort all bold glyph boxes RTL by X (fixes Word fragment order).
        title_items: list[tuple[float, float, str]] = []
        # Body: Y-cluster visual lines so mid-word wraps reassemble in reading order.
        body_words: list[tuple[float, float, float, float, str]] = []

        for x0, y0, x1, y1, text, *_rest in page.get_text("words"):
            if not _has_urdu_or_punct(text):
                continue
            if _word_in_rects(x0, y0, x1, y1, bold_rects):
                title_items.append((x0, x1, text))
            elif y1 > title_max_y + 5:
                body_words.append((x0, x1, y0, y1, text))

        title_urdu = _rebuild_line(title_items, rtl=True)
        body = _words_to_urdu(body_words)
        if not title_urdu or not body.split():
            raise ValueError(
                f"Triplet {header['triplet']} Grade {header['grade']}: missing title or body after Urdu cleanup"
            )

        code = f"T{header['triplet']:02d}-G{header['grade']}"
        if code in seen:
            raise ValueError(f"Duplicate passage code {code} inside the PDF")
        seen.add(code)
        title = f"{title_urdu} — {header['theme_en']} (Grade {header['grade']}, {header['level']})"
        pages_out.append(
            ParsedPassage(
                code=code,
                title=title,
                urdu_text=body,
                title_urdu=title_urdu,
                title_en=header["theme_en"],
                level=header["level"],
                grade=header["grade"],
            )
        )

    if header_hits == 0:
        return None
    if len(pages_out) < header_hits:
        raise ValueError(
            f"Found {header_hits} Triplet header(s) but only built {len(pages_out)} passage(s); "
            "check bold Urdu titles on each page"
        )
    return pages_out


# --- generic / legacy parsers -------------------------------------------------

def _span_bold(span: dict) -> bool:
    flags = int(span.get("flags") or 0)
    font = str(span.get("font") or "").lower()
    return bool(flags & _BOLD_FLAG) or "bold" in font or font.endswith("-bd") or "black" in font


def extract_styled_lines(data: bytes) -> list[_Line]:
    try:
        doc = pymupdf.open(stream=data, filetype="pdf")
    except Exception as exc:  # noqa: BLE001
        raise ValueError(f"Could not read PDF: {exc}") from exc
    lines: list[_Line] = []
    try:
        if doc.is_encrypted and not doc.authenticate(""):
            raise ValueError("PDF is encrypted; upload an unprotected file")
        for page in doc:
            for block in page.get_text("dict", flags=pymupdf.TEXT_PRESERVE_WHITESPACE)["blocks"]:
                if block.get("type") != 0:
                    continue
                for line in block.get("lines") or []:
                    spans = line.get("spans") or []
                    parts: list[str] = []
                    bold_chars = total_chars = 0
                    max_size = 0.0
                    for span in spans:
                        text = span.get("text") or ""
                        if not text:
                            continue
                        parts.append(text)
                        n = len(text.strip())
                        total_chars += n
                        if _span_bold(span):
                            bold_chars += n
                        max_size = max(max_size, float(span.get("size") or 0))
                    raw = "".join(parts).strip()
                    if not raw:
                        continue
                    bold = total_chars > 0 and bold_chars / total_chars >= 0.5
                    lines.append(_Line(text=raw, bold=bold, size=max_size))
    finally:
        doc.close()
    if not lines:
        raise ValueError("No extractable text found in the PDF")
    return lines


def extract_pdf_text(data: bytes) -> str:
    return "\n".join(line.text for line in extract_styled_lines(data))


def _assign_code(title: str, index: int, seen: set[str]) -> tuple[str, str]:
    match = TITLE_CODE.match(title.strip())
    if match:
        code = match.group(1).upper()
        rest = (match.group(2) or "").strip() or title.strip()
        return code, rest
    n = index
    while True:
        code = f"P{n:02d}"
        if code not in seen:
            return code, title.strip()
        n += 1


def _flush(
    title: str,
    body: list[str],
    *,
    index: int,
    seen: set[str],
    found: list[ParsedPassage],
) -> None:
    paragraphs = [ln.strip() for ln in body]
    while paragraphs and not paragraphs[0]:
        paragraphs.pop(0)
    while paragraphs and not paragraphs[-1]:
        paragraphs.pop()
    title = title.strip()
    if not title:
        return
    urdu = "\n".join(paragraphs).strip()
    if not urdu or not urdu.split():
        raise ValueError(f"Passage titled “{title}” has no paragraph text after the title")
    code, title = _assign_code(title, index, seen)
    if code in seen:
        raise ValueError(f"Duplicate passage code {code} inside the PDF")
    seen.add(code)
    found.append(ParsedPassage(code=code, title=title, urdu_text=urdu, title_urdu=title))


def _infer_title_indexes(lines: list[_Line]) -> list[int]:
    indexes: list[int] = []
    i = 0
    while i < len(lines):
        ln = lines[i]
        words = ln.text.split()
        short_urdu = _is_urdu_heavy(ln.text) and 1 <= len(words) <= 14 and len(ln.text) <= 100
        if not short_urdu:
            i += 1
            continue
        j = i + 1
        body_words = 0
        while j < len(lines):
            nxt = lines[j]
            nxt_words = nxt.text.split()
            nxt_short = _is_urdu_heavy(nxt.text) and 1 <= len(nxt_words) <= 14 and len(nxt.text) <= 100
            if nxt_short and body_words > 0:
                break
            body_words += len(nxt_words)
            j += 1
        if body_words >= 3:
            indexes.append(i)
            i = j
        else:
            i += 1
    return indexes


def parse_styled_passages(lines: list[_Line]) -> list[ParsedPassage]:
    if not lines:
        raise ValueError("No extractable text found in the PDF")
    sizes = sorted(ln.size for ln in lines if ln.size > 0)
    body_size = sizes[max(0, len(sizes) // 4)] if sizes else 0.0

    def is_title(ln: _Line) -> bool:
        if not ln.text.strip():
            return False
        words = ln.text.split()
        larger = body_size > 0 and ln.size >= max(body_size * 1.2, body_size + 1.0)
        if ln.bold or larger:
            return _is_urdu_heavy(ln.text) or (ln.bold and len(words) <= 20)
        return False

    title_indexes = [i for i, ln in enumerate(lines) if is_title(ln)]
    if not title_indexes:
        title_indexes = _infer_title_indexes(lines)
    if not title_indexes:
        return parse_passages("\n".join(ln.text for ln in lines))

    found: list[ParsedPassage] = []
    seen: set[str] = set()
    for n, start in enumerate(title_indexes):
        end = title_indexes[n + 1] if n + 1 < len(title_indexes) else len(lines)
        _flush(
            lines[start].text,
            [lines[i].text for i in range(start + 1, end)],
            index=n + 1,
            seen=seen,
            found=found,
        )
    if not found:
        raise ValueError(
            "No passages found. For Triplet PDFs each page needs "
            "'Triplet N · theme · Grade G, level', a bold Urdu title, then the body."
        )
    return found


def parse_passages(text: str) -> list[ParsedPassage]:
    lines = text.replace("\r\n", "\n").replace("\r", "\n").split("\n")
    if any(PASSAGE_HEADER.match(ln.strip()) for ln in lines if ln.strip()):
        return _parse_code_headers(lines)
    return _parse_title_paragraph_blocks(lines)


def _parse_code_headers(lines: list[str]) -> list[ParsedPassage]:
    current_code: str | None = None
    current_title = ""
    body: list[str] = []
    found: list[ParsedPassage] = []
    seen: set[str] = set()

    def flush() -> None:
        nonlocal current_code, current_title, body
        if current_code is None:
            return
        paragraphs = [ln.strip() for ln in body]
        while paragraphs and not paragraphs[0]:
            paragraphs.pop(0)
        while paragraphs and not paragraphs[-1]:
            paragraphs.pop()
        title = current_title.strip()
        if not title and paragraphs:
            title = paragraphs.pop(0)
            while paragraphs and not paragraphs[0]:
                paragraphs.pop(0)
        urdu = "\n".join(paragraphs).strip()
        if not title:
            raise ValueError(f"Passage {current_code} is missing a title")
        if not urdu or not urdu.split():
            raise ValueError(f"Passage {current_code} has no Urdu text")
        if current_code in seen:
            raise ValueError(f"Duplicate passage code {current_code} inside the PDF")
        seen.add(current_code)
        found.append(ParsedPassage(code=current_code, title=title, urdu_text=urdu, title_urdu=title))
        current_code, current_title, body = None, "", []

    for raw in lines:
        line = raw.strip()
        match = PASSAGE_HEADER.match(line) if line else None
        if match:
            flush()
            current_code = match.group(1).upper()
            current_title = (match.group(2) or "").strip()
            body = []
            continue
        if current_code is not None:
            body.append(raw.rstrip())
    flush()
    if not found:
        raise ValueError("No passages found.")
    return found


def _parse_title_paragraph_blocks(lines: list[str]) -> list[ParsedPassage]:
    blocks: list[list[str]] = []
    current: list[str] = []
    for raw in lines:
        if not raw.strip():
            if current:
                blocks.append(current)
                current = []
            continue
        current.append(raw.rstrip())
    if current:
        blocks.append(current)
    found: list[ParsedPassage] = []
    seen: set[str] = set()
    for i, block in enumerate(blocks, start=1):
        if len(block) < 2:
            continue
        title = block[0].strip()
        if not _is_urdu_heavy(title) and not TITLE_CODE.match(title):
            continue
        _flush(title, block[1:], index=i, seen=seen, found=found)
    if not found:
        raise ValueError(
            "No passages found. Triplet PDFs need headers like "
            "'Triplet 1 · Water · Grade 2, medium' with a bold Urdu title and body."
        )
    return found


def passages_from_pdf(data: bytes) -> list[ParsedPassage]:
    try:
        doc = pymupdf.open(stream=data, filetype="pdf")
    except Exception as exc:  # noqa: BLE001
        raise ValueError(f"Could not read PDF: {exc}") from exc
    try:
        if doc.is_encrypted and not doc.authenticate(""):
            raise ValueError("PDF is encrypted; upload an unprotected file")
        triplet = _parse_triplet_pdf(doc)
        if triplet is not None:
            return triplet
    finally:
        doc.close()
    return parse_styled_passages(extract_styled_lines(data))
