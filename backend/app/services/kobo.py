"""KoboToolbox sync/import for admin ingest (server-side, no CORS)."""

from __future__ import annotations

import json
import re
import uuid
from decimal import Decimal
from pathlib import Path
from typing import Any
from urllib.error import HTTPError, URLError
from urllib.parse import urlencode, urljoin, urlparse
from urllib.request import Request, urlopen

from fastapi import HTTPException, status
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.config import get_settings
from app.services.passage_title import parse_passage_title
from app.models import Passage, PassageToken, Recording, Task, User
from app.models._common import utcnow
from app.models.task import LAYERS
from app.services import audit, ingest as ingest_service

SOURCE_KOBO = "kobo"
STATE_VERSION = 3

DEFAULT_FIELD_MAP: dict[str, str] = {
    "passage_code": "passage_code,P_code,passage,passage_id",
    "passage_title": "passage_title,Passage title",
    # ORF pilot: Easy/Medium/Hard. Grade-passages form uses grade instead.
    "passage_level": "form_type,passage_level,Passage level,level,difficulty",
    # Triplet / grade-band form: Grade/Difficulty 2|3|4 (NOT the student class).
    "passage_grade": "grade,Grade,Grade/Difficulty,grades",
    "urdu_text": "urdu_text,passage_text,printed_text",
    # Student class (recording metadata).
    "grade": "class,Class",
    "gender": "Gender,gender,sex",
    "first_language": "first_language,language,L1",
    "school_type": "Organisation,organisation,school_type,school",
    "noise_level": "noise_level,noise",
    "interruption": "interruption,interrupted",
    "assessor_notes": "Enumerator_notes,assessor_notes,notes,comments",
    "passage_attempt": "passage_attempt,attempt",
    "audio": "recording,audio,audio_recording,child_audio",
}


def _state_path() -> Path:
    # Keep state beside stored audio so Docker volume mounts persist it.
    return Path(get_settings().audio_storage_dir).resolve() / "kobo_state.json"


def _default_state() -> dict[str, Any]:
    return {
        "version": STATE_VERSION,
        "mode": "live",
        "server": "kf",
        "base_url": "https://kf.kobotoolbox.org",
        "asset_uid": "",
        "api_token": "",
        "field_map": dict(DEFAULT_FIELD_MAP),
        "choice_maps": {},
        "connected": False,
        "last_synced_at": None,
        "submissions": [],
    }


def _read_state() -> dict[str, Any]:
    path = _state_path()
    if not path.is_file():
        return _default_state()
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        return _default_state()
    base = _default_state()
    base.update({k: v for k, v in data.items() if k in base or k == "version"})
    # Refresh field map when state schema bumps so ORF form keys (form_type, recording) apply.
    if data.get("version") != STATE_VERSION:
        base["field_map"] = dict(DEFAULT_FIELD_MAP)
        base["choice_maps"] = {}
        base["version"] = STATE_VERSION
    elif not isinstance(base.get("field_map"), dict):
        base["field_map"] = dict(DEFAULT_FIELD_MAP)
    else:
        merged = dict(DEFAULT_FIELD_MAP)
        merged.update({k: str(v) for k, v in base["field_map"].items()})
        base["field_map"] = merged
    if not isinstance(base.get("submissions"), list):
        base["submissions"] = []
    if not isinstance(base.get("choice_maps"), dict):
        base["choice_maps"] = {}
    return base


def _write_state(state: dict[str, Any]) -> None:
    path = _state_path()
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(".tmp")
    tmp.write_text(json.dumps(state, indent=2, ensure_ascii=False), encoding="utf-8")
    tmp.replace(path)


def _mask_token(token: str) -> str | None:
    t = token.strip()
    if not t:
        return None
    if len(t) <= 8:
        return "*" * len(t)
    return f"{t[:4]}…{t[-4:]}"


def _base_for_server(server: str) -> str:
    return "https://eu.kobotoolbox.org" if server == "eu" else "https://kf.kobotoolbox.org"


def _media_base(server: str) -> str:
    return "https://kc-eu.kobotoolbox.org" if server == "eu" else "https://kc.kobotoolbox.org"


def config_view(state: dict[str, Any] | None = None) -> dict[str, Any]:
    state = state or _read_state()
    pending = sum(1 for s in state["submissions"] if not s.get("imported"))
    imported = sum(1 for s in state["submissions"] if s.get("imported"))
    return {
        "mode": state.get("mode") or "live",
        "base_url": state.get("base_url") or _base_for_server(state.get("server") or "kf"),
        "asset_uid": state.get("asset_uid") or "",
        "connected": bool(state.get("connected")),
        "last_synced_at": state.get("last_synced_at"),
        "pending_count": pending,
        "imported_count": imported,
        "token_preview": _mask_token(state.get("api_token") or ""),
    }


def save_credentials(body: dict[str, Any]) -> dict[str, Any]:
    state = _read_state()
    server = "eu" if body.get("server") == "eu" else "kf"
    field_map = dict(DEFAULT_FIELD_MAP)
    incoming = body.get("field_map") or {}
    if isinstance(incoming, dict):
        field_map.update({k: str(v) for k, v in incoming.items() if k in DEFAULT_FIELD_MAP})
    state["mode"] = "live"
    state["server"] = server
    state["base_url"] = _base_for_server(server)
    state["asset_uid"] = str(body.get("asset_uid") or "").strip()
    state["api_token"] = str(body.get("api_token") or "").strip()
    state["field_map"] = field_map
    state["connected"] = bool(state["api_token"] and state["asset_uid"])
    _write_state(state)
    return config_view(state)


def set_mode(mode: str) -> dict[str, Any]:
    if mode not in ("live", "mock"):
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "mode must be live or mock")
    state = _read_state()
    state["mode"] = mode
    if mode == "mock":
        state["connected"] = True
        if not state["submissions"]:
            state["submissions"] = _mock_submissions()
    _write_state(state)
    return config_view(state)


def list_submissions() -> list[dict[str, Any]]:
    state = _read_state()
    rows = list(state["submissions"])
    rows.sort(key=lambda r: r.get("submitted_at") or "", reverse=True)
    return rows


def _http_json(url: str, token: str) -> dict[str, Any]:
    req = Request(url, headers={"Authorization": f"Token {token}", "Accept": "application/json"})
    try:
        with urlopen(req, timeout=60) as resp:
            return json.loads(resp.read().decode("utf-8"))
    except HTTPError as exc:
        detail = exc.read().decode("utf-8", errors="replace")[:200]
        raise HTTPException(exc.code, f"Kobo request failed ({exc.code}): {detail or exc.reason}") from exc
    except URLError as exc:
        raise HTTPException(status.HTTP_502_BAD_GATEWAY, f"Could not reach Kobo: {exc.reason}") from exc


def _http_bytes(url: str, token: str) -> bytes:
    req = Request(url, headers={"Authorization": f"Token {token}"})
    try:
        with urlopen(req, timeout=120) as resp:
            return resp.read()
    except HTTPError as exc:
        detail = exc.read().decode("utf-8", errors="replace")[:200]
        raise HTTPException(exc.code, f"Kobo audio download failed ({exc.code}): {detail or exc.reason}") from exc
    except URLError as exc:
        raise HTTPException(status.HTTP_502_BAD_GATEWAY, f"Could not download Kobo audio: {exc.reason}") from exc


def _candidates(spec: str) -> list[str]:
    return [s.strip() for s in spec.split(",") if s.strip()]


def _pick_field(row: dict[str, Any], spec: str) -> str:
    """First matching Kobo question name wins (case-insensitive; supports group/name paths)."""
    keys = list(row.keys())
    for name in _candidates(spec):
        needle = name.casefold()
        for key in keys:
            key_cf = key.casefold()
            if key_cf != needle and not key_cf.endswith("/" + needle):
                continue
            val = row.get(key)
            if val is not None and str(val).strip() != "":
                return str(val).strip()
    return ""


def _norm_label(value: str | None) -> str:
    return re.sub(r"\s+", " ", (value or "").strip()).casefold()


def _loose_label(value: str | None) -> str:
    """Alphanumeric-only compare so 'Hamad'≈'Hamd' punctuation/spacing variants still match."""
    return re.sub(r"[^0-9a-z\u0600-\u06ff]+", "", _norm_label(value))


def _parse_grade(raw: str) -> int:
    """Accept '5', 'Class 5', etc."""
    if not raw:
        return 2
    match = re.search(r"(\d{1,2})", str(raw))
    if not match:
        return 2
    return max(1, min(12, int(match.group(1))))


# Kobo choice labels that differ slightly from platform title_en values.
_TITLE_ALIASES = {
    "hamad": "hamd",
    "women's education and its importance": "women's education and its importance",
}


def _levels_compatible(passage_level: str | None, kobo_level: str | None) -> bool:
    """True when levels match, or either side has no level to compare."""
    if not kobo_level or not passage_level:
        return True
    return _norm_label(passage_level) == _norm_label(kobo_level)


def _find_passage_by_title(
    db: Session,
    title: str,
    level: str | None = None,
    grade: int | None = None,
) -> Passage | None:
    """Match Kobo passage title to a platform passage.

    Same title can exist at different difficulties (Easy/Medium/Hard) and/or
    grade bands (2/3/4). Matching rules:
    1. Title must match (English / Urdu / code).
    2. If Kobo sends a difficulty and the passage has one, they must match.
    3. If Kobo sends a passage grade band and any title match has grade set,
       only that grade is allowed (no silent cross-grade fallback).
    """
    needle = _norm_label(title)
    loose = _loose_label(title)
    if not needle:
        return None
    needle = _TITLE_ALIASES.get(needle, needle)
    loose = _loose_label(needle) or loose
    matches: list[Passage] = []
    for passage in db.scalars(select(Passage)).all():
        labels = {
            _norm_label(passage.code),
            _norm_label(passage.title_en),
            _norm_label(passage.title_urdu),
            _norm_label(passage.title),
        }
        loose_labels = {
            _loose_label(passage.code),
            _loose_label(passage.title_en),
            _loose_label(passage.title_urdu),
        }
        title_cf = _norm_label(passage.title)
        if not (
            needle in labels
            or (loose and loose in loose_labels)
            or title_cf.startswith(f"{needle} —")
            or title_cf.startswith(f"{needle}—")
        ):
            continue
        if not _levels_compatible(passage.level, level):
            continue
        matches.append(passage)
    if not matches:
        return None

    if grade is not None:
        exact_grade = [p for p in matches if p.grade == grade]
        if exact_grade:
            matches = exact_grade
        elif any(p.grade is not None for p in matches):
            # Graded passages exist for this title, but not this band.
            return None

    def score(passage: Passage) -> tuple[int, int, str]:
        level_pts = 1 if (level and passage.level and _norm_label(passage.level) == _norm_label(level)) else 0
        grade_pts = 1 if (grade is not None and passage.grade == grade) else 0
        return (level_pts, grade_pts, passage.code)

    matches.sort(key=score, reverse=True)
    return matches[0]


def _to_noise(value: str) -> str:
    v = value.lower()
    if "noise" in v or "loud" in v:
        return "noisy"
    if "mod" in v:
        return "moderate"
    return "quiet"


def _to_bool(value: str) -> bool:
    return value.lower() in {"1", "true", "yes", "y"}


def _absolute_media_url(url: str, server: str) -> str:
    if url.startswith("http://") or url.startswith("https://"):
        return url
    if url.startswith("/"):
        return urljoin(_media_base(server) + "/", url.lstrip("/"))
    return url


def _find_audio(row: dict[str, Any], field_map: dict[str, str], server: str) -> tuple[str, str | None]:
    attachments = row.get("_attachments") or []
    if not isinstance(attachments, list):
        attachments = []
    audio_attachments = [
        a
        for a in attachments
        if isinstance(a, dict)
        and (
            str(a.get("mimetype") or "").startswith("audio/")
            or bool(re.search(r"\.(wav|mp3|m4a|ogg|flac|webm)$", str(a.get("filename") or ""), re.I))
        )
    ]
    audio_field = _pick_field(row, field_map.get("audio", ""))
    if audio_field:
        by_name = next(
            (
                a
                for a in audio_attachments
                if audio_field in str(a.get("filename") or "")
                or a.get("media_file_basename") == audio_field
                or str(a.get("filename") or "").endswith(audio_field)
            ),
            None,
        )
        if by_name and (by_name.get("download_url") or by_name.get("download_large_url")):
            remote = by_name.get("download_url") or by_name.get("download_large_url")
            return (
                str(by_name.get("filename") or by_name.get("media_file_basename") or audio_field),
                _absolute_media_url(str(remote), server),
            )
        if audio_field.startswith("http") or audio_field.startswith("/"):
            return (audio_field.split("/")[-1] or "kobo-audio.wav", _absolute_media_url(audio_field, server))

    if audio_attachments:
        first = audio_attachments[0]
        remote = first.get("download_url") or first.get("download_large_url")
        return (
            str(first.get("filename") or first.get("media_file_basename") or f"kobo-{row.get('_id', 'audio')}.wav"),
            _absolute_media_url(str(remote), server) if remote else None,
        )
    return (audio_field or f"kobo-{row.get('_id', uuid.uuid4().hex[:8])}.wav", None)


def _choice_label(raw: Any) -> str:
    if isinstance(raw, list):
        return str(raw[0]).strip() if raw else ""
    return str(raw or "").strip()


def _fetch_choice_maps(state: dict[str, Any]) -> dict[str, dict[str, str]]:
    """Map select_one XML values → labels from the Kobo asset (passages, form_types, …)."""
    cached = state.get("choice_maps")
    if isinstance(cached, dict) and cached:
        return {str(k): {str(a): str(b) for a, b in (v or {}).items()} for k, v in cached.items()}

    token = (state.get("api_token") or "").strip()
    asset_uid = (state.get("asset_uid") or "").strip()
    if not token or not asset_uid:
        return {}
    server = state.get("server") or "kf"
    base = _base_for_server(server)
    meta = _http_json(f"{base}/api/v2/assets/{asset_uid}/?format=json", token)
    choices = (meta.get("content") or {}).get("choices") or []
    maps: dict[str, dict[str, str]] = {}
    for choice in choices:
        if not isinstance(choice, dict):
            continue
        list_name = str(choice.get("list_name") or choice.get("list") or "").strip()
        name = str(choice.get("name") or "").strip()
        label = _choice_label(choice.get("label"))
        if not list_name or not name or not label:
            continue
        maps.setdefault(list_name, {})[name] = label
        maps[list_name].setdefault(name.casefold(), label)
    state["choice_maps"] = maps
    return maps


def _resolve_choice(maps: dict[str, dict[str, str]], list_names: list[str], value: str) -> str:
    if not value:
        return value
    for list_name in list_names:
        table = maps.get(list_name) or {}
        if value in table:
            return table[value]
        if value.casefold() in table:
            return table[value.casefold()]
    return value


def _normalize_row(
    row: dict[str, Any],
    server: str,
    field_map: dict[str, str],
    choice_maps: dict[str, dict[str, str]] | None = None,
) -> dict[str, Any]:
    maps = choice_maps or {}
    passage_code = (_pick_field(row, field_map["passage_code"]) or "").upper()
    title_code = _pick_field(row, field_map["passage_title"])
    level_code = _pick_field(row, field_map.get("passage_level", ""))
    passage_grade_raw = _pick_field(row, field_map.get("passage_grade", ""))
    title = _resolve_choice(maps, ["passages", "passage_title", "Passage title"], title_code) if title_code else ""
    level = _resolve_choice(maps, ["form_types", "form_type", "passage_level"], level_code) if level_code else ""
    # Resolve Grade/Difficulty labels ("Grade 2") but keep numeric band for matching.
    if passage_grade_raw:
        passage_grade_raw = _resolve_choice(maps, ["grades", "grade"], passage_grade_raw) or passage_grade_raw
    urdu = _pick_field(row, field_map["urdu_text"])
    # Never treat choice codes / English titles as Urdu body text in the queue.
    if urdu and (_norm_label(urdu) == _norm_label(title_code) or _norm_label(urdu) == _norm_label(title)):
        urdu = ""
    grade_raw = _pick_field(row, field_map["grade"])
    attempt_raw = _pick_field(row, field_map["passage_attempt"])
    noise_raw = _pick_field(row, field_map["noise_level"])
    interrupt_raw = _pick_field(row, field_map["interruption"])
    notes = _pick_field(row, field_map["assessor_notes"])
    filename, remote = _find_audio(row, field_map, server)
    return {
        "id": str(row.get("_uuid") or row.get("root_uuid") or row.get("_id") or f"kobo_{uuid.uuid4().hex}"),
        "submitted_at": str(row.get("_submission_time") or row.get("end") or row.get("start") or utcnow().isoformat()),
        "passage_code": passage_code or "KOBOTOOL",
        "passage_title": title or title_code or passage_code or "KOBOTOOL",
        "passage_title_code": title_code or None,
        "passage_level": level or level_code or None,
        "passage_level_code": level_code or None,
        "passage_grade": _parse_grade(passage_grade_raw) if passage_grade_raw else None,
        "urdu_text": urdu,
        "audio_filename": filename,
        "audio_remote_url": remote,
        "audio_url": None,
        "duration_seconds": None,
        "grade": _parse_grade(grade_raw),
        "gender": (_pick_field(row, field_map["gender"]) or "unknown").lower(),
        "first_language": _pick_field(row, field_map["first_language"]) or "Urdu",
        "school_type": _pick_field(row, field_map["school_type"]) or "public",
        "noise_level": _to_noise(noise_raw) if noise_raw else "quiet",
        "interruption": _to_bool(interrupt_raw) if interrupt_raw else False,
        "assessor_notes": notes or None,
        "passage_attempt": int(float(attempt_raw)) if attempt_raw else 1,
        "imported": False,
        "source": "live",
    }



def _enrich_rows_with_passages(db: Session, rows: list[dict[str, Any]]) -> None:
    """Fill passage_code / urdu preview from platform passages matched by title+level(+grade)."""
    for row in rows:
        title = str(row.get("passage_title") or "").strip()
        level = str(row.get("passage_level") or "").strip() or None
        # Prefer explicit passage grade band (triplet form); do NOT use student class.
        grade_raw = row.get("passage_grade")
        try:
            grade = int(grade_raw) if grade_raw is not None else None
        except (TypeError, ValueError):
            grade = None
        matched = _find_passage_by_title(db, title, level, grade)
        if not matched:
            row["passage_matched"] = False
            # Title resolved for display, but no compatible platform passage (level/grade).
            row["passage_code"] = "KOBOTOOL"
            continue
        row["passage_code"] = matched.code
        row["passage_matched"] = True
        if not str(row.get("urdu_text") or "").strip():
            row["urdu_text"] = matched.urdu_text


def _fetch_remote(state: dict[str, Any]) -> list[dict[str, Any]]:
    token = (state.get("api_token") or "").strip()
    asset_uid = (state.get("asset_uid") or "").strip()
    if not token or not asset_uid:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "Save Kobo token and asset UID first")
    server = state.get("server") or "kf"
    base = _base_for_server(server)
    # Merge latest defaults so new keys (form_type, recording, …) appear even if credentials were saved earlier.
    field_map = dict(DEFAULT_FIELD_MAP)
    field_map.update({k: str(v) for k, v in (state.get("field_map") or {}).items() if str(v).strip()})
    state["field_map"] = field_map
    # Refresh choice labels from the form definition on every sync.
    state["choice_maps"] = {}
    choice_maps = _fetch_choice_maps(state)
    rows: list[dict[str, Any]] = []
    url: str | None = f"{base}/api/v2/assets/{asset_uid}/data/?{urlencode({'format': 'json', 'limit': '100'})}"
    while url:
        body = _http_json(url, token)
        for item in body.get("results") or []:
            if isinstance(item, dict):
                rows.append(_normalize_row(item, server, field_map, choice_maps))
        nxt = body.get("next")
        if nxt:
            parsed = urlparse(str(nxt))
            url = f"{base}{parsed.path}" + (f"?{parsed.query}" if parsed.query else "")
        else:
            url = None
    return rows


def test_connection() -> dict[str, Any]:
    state = _read_state()
    token = (state.get("api_token") or "").strip()
    asset_uid = (state.get("asset_uid") or "").strip()
    if not token or not asset_uid:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "Token and asset UID are required")
    base = _base_for_server(state.get("server") or "kf")
    body = _http_json(
        f"{base}/api/v2/assets/{asset_uid}/data/?{urlencode({'format': 'json', 'limit': '1'})}",
        token,
    )
    state["connected"] = True
    _write_state(state)
    return {"ok": True, "count": int(body.get("count") or 0)}


def sync(db: Session) -> list[dict[str, Any]]:
    state = _read_state()
    if state.get("mode") == "mock":
        if not state["submissions"]:
            state["submissions"] = _mock_submissions()
        state["connected"] = True
        state["last_synced_at"] = utcnow().isoformat()
        _mark_already_imported(db, state)
        _write_state(state)
        return list_submissions()

    remote = _fetch_remote(state)
    _enrich_rows_with_passages(db, remote)
    prev_by_id = {s["id"]: s for s in state["submissions"] if isinstance(s, dict) and "id" in s}
    existing_refs = {r for (r,) in db.execute(select(Recording.source_ref)).all()}

    merged = []
    for row in remote:
        prev = prev_by_id.get(row["id"])
        already = bool(prev and prev.get("imported")) or row["audio_filename"] in existing_refs
        row["imported"] = already
        if prev and prev.get("audio_url"):
            row["audio_url"] = prev["audio_url"]
        merged.append(row)

    state["submissions"] = merged
    state["connected"] = True
    state["last_synced_at"] = utcnow().isoformat()
    _write_state(state)
    return list_submissions()


def _mark_already_imported(db: Session, state: dict[str, Any]) -> None:
    existing_refs = {r for (r,) in db.execute(select(Recording.source_ref)).all()}
    for sub in state["submissions"]:
        if sub.get("audio_filename") in existing_refs:
            sub["imported"] = True


def _mock_submissions() -> list[dict[str, Any]]:
    now = utcnow().isoformat()
    return [
        {
            "id": "kobo_mock_1",
            "submitted_at": now,
            "passage_code": "P01",
            "passage_title": "Mock school day",
            "passage_level": "Easy",
            "urdu_text": "یہ ایک ڈیمو عبارت ہے۔",
            "audio_filename": "kobo-mock-1.wav",
            "audio_remote_url": None,
            "audio_url": None,
            "duration_seconds": None,
            "grade": 2,
            "gender": "female",
            "first_language": "Urdu",
            "school_type": "public",
            "noise_level": "quiet",
            "interruption": False,
            "assessor_notes": "mock feed",
            "passage_attempt": 1,
            "imported": False,
            "source": "mock",
        }
    ]


def reset_mock_feed(db: Session) -> list[dict[str, Any]]:
    state = _read_state()
    mode = state.get("mode") or "live"
    token = state.get("api_token") or ""
    asset_uid = state.get("asset_uid") or ""
    server = state.get("server") or "kf"
    field_map = state.get("field_map") or DEFAULT_FIELD_MAP
    state = _default_state()
    state["mode"] = mode
    state["api_token"] = token
    state["asset_uid"] = asset_uid
    state["server"] = server
    state["base_url"] = _base_for_server(server)
    state["field_map"] = field_map
    state["submissions"] = _mock_submissions()
    state["last_synced_at"] = utcnow().isoformat()
    state["connected"] = mode == "mock" or bool(token and asset_uid)
    _mark_already_imported(db, state)
    _write_state(state)
    return list_submissions()


_PLACEHOLDER_CODES = {"KOBOTOOL", "KOBO", "UNKNOWN", "NONE", "NA", "N/A"}


def _ensure_passage(db: Session, admin: User, sub: dict[str, Any], ip: str | None) -> tuple[Passage, bool]:
    """Attach recording to an existing passage when possible (code, then title/level)."""
    code = str(sub.get("passage_code") or "").strip().upper()
    title = str(sub.get("passage_title") or "").strip()
    level = str(sub.get("passage_level") or "").strip() or None

    if code and code not in _PLACEHOLDER_CODES:
        existing = db.scalar(select(Passage).where(Passage.code == code))
        if existing:
            return existing, False

    grade_raw = sub.get("passage_grade", sub.get("grade"))
    # Prefer passage_grade (band). Fall back to grade only when it looks like a band 2–4
    # and passage_level is absent (legacy rows).
    try:
        grade = int(grade_raw) if grade_raw is not None else None
    except (TypeError, ValueError):
        grade = None
    if sub.get("passage_grade") is None and grade is not None and grade not in (2, 3, 4):
        grade = None
    by_title = _find_passage_by_title(db, title, level, grade)
    if by_title:
        return by_title, False

    # Fallback: create only when Kobo includes real passage text (not just a title label).
    urdu = str(sub.get("urdu_text") or "").strip()
    if not urdu or _norm_label(urdu) == _norm_label(title) or len(urdu.split()) < 5:
        hint = title or code or "unknown"
        raise HTTPException(
            status.HTTP_422_UNPROCESSABLE_ENTITY,
            f'No existing passage matches Kobo title "{hint}". '
            "Create/import that passage under Passages first (match on English or Urdu title).",
        )
    if not code or code in _PLACEHOLDER_CODES:
        raise HTTPException(
            status.HTTP_422_UNPROCESSABLE_ENTITY,
            f'Kobo row "{title or code}" has passage text but no passage_code and no title match. '
            "Add the passage under Passages or set passage_code in the field map.",
        )
    words = urdu.split()
    parts = parse_passage_title(title or code)
    passage = Passage(
        code=code,
        title=title or code,
        title_urdu=parts.title_urdu or (title or None),
        title_en=parts.title_en,
        level=level or parts.level,
        grade=parts.grade,
        urdu_text=urdu,
        tokens=[PassageToken(word_index=i, printed_word=w) for i, w in enumerate(words, start=1)],
    )
    db.add(passage)
    db.flush()
    audit.record(
        db,
        "passage.create",
        user_id=admin.id,
        target_type="passage",
        target_id=passage.id,
        meta={"code": code, "source": "kobo", "matched_by": "created"},
        ip_address=ip,
    )
    return passage, True


def _safe_filename(name: str) -> str:
    base = Path(name).name
    base = re.sub(r"[^\w.\-]+", "_", base)
    return base or f"kobo-{uuid.uuid4().hex}.wav"


def import_submissions(db: Session, admin: User, ids: list[str], ip: str | None) -> dict[str, object]:
    if not ids:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "Select at least one Kobo submission")
    state = _read_state()
    token = (state.get("api_token") or "").strip()
    by_id = {s["id"]: s for s in state["submissions"]}

    imported = skipped = passages_created = recordings_created = tasks_created = 0
    skip_reasons: list[str] = []
    storage = ingest_service.storage_dir()
    storage.mkdir(parents=True, exist_ok=True)

    def _skip(sub: dict[str, Any] | None, reason: str) -> None:
        nonlocal skipped
        skipped += 1
        label = (sub or {}).get("audio_filename") or (sub or {}).get("passage_title") or "row"
        skip_reasons.append(f"{label}: {reason}")

    for sid in ids:
        sub = by_id.get(sid)
        if sub is None or sub.get("imported"):
            _skip(sub, "already imported")
            continue
        if db.scalar(select(Recording.id).where(Recording.source_ref == sub["audio_filename"])):
            sub["imported"] = True
            _skip(sub, "recording already exists")
            continue

        remote = sub.get("audio_remote_url")
        if not remote:
            _skip(sub, "no remote audio URL")
            continue
        if not token and sub.get("source") != "mock":
            raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "Kobo API token required to download audio")

        try:
            audio_bytes = _http_bytes(str(remote), token) if token else b""
        except HTTPException as exc:
            _skip(sub, f"audio download failed ({exc.detail})")
            continue
        if not audio_bytes:
            _skip(sub, "empty audio download")
            continue

        try:
            passage, created = _ensure_passage(db, admin, sub, ip)
        except HTTPException as exc:
            _skip(sub, str(exc.detail))
            continue
        if created:
            passages_created += 1

        recording_id = uuid.uuid4()
        filename = _safe_filename(str(sub["audio_filename"]))
        suffix = Path(filename).suffix.lower() or ".wav"
        stored_name = f"{recording_id}{suffix}"
        target = storage / stored_name
        try:
            with db.begin_nested():
                target.write_bytes(audio_bytes)
                duration = ingest_service.audio_duration(target)
                if duration is not None and not (0.05 <= duration <= 18_000):
                    duration = None

                noise = sub.get("noise_level") if sub.get("noise_level") in ("quiet", "moderate", "noisy") else "quiet"
                recording = Recording(
                    id=recording_id,
                    source=SOURCE_KOBO,
                    source_ref=str(sub["audio_filename"]),
                    audio_path=stored_name,
                    duration_seconds=Decimal(str(round(duration, 3))) if duration is not None else None,
                    passage_id=passage.id,
                    passage_attempt=max(1, min(2, int(sub.get("passage_attempt") or 1))),
                    grade=max(1, min(12, int(sub.get("grade") or 2))),
                    gender=str(sub.get("gender") or "unknown"),
                    first_language=str(sub.get("first_language") or "Urdu"),
                    school_type=str(sub.get("school_type") or "public"),
                    noise_level=noise,
                    interruption=bool(sub.get("interruption")),
                    assessor_notes=sub.get("assessor_notes"),
                    ingested_by=admin.id,
                )
                db.add(recording)
                db.flush()
                for layer in LAYERS:
                    db.add(Task(recording_id=recording_id, layer=layer))
                audit.record(
                    db,
                    "recording.ingest",
                    user_id=admin.id,
                    target_type="recording",
                    target_id=recording_id,
                    meta={"source_ref": sub["audio_filename"], "source": SOURCE_KOBO, "kobo_id": sid},
                    ip_address=ip,
                )
        except Exception as exc:
            if target.exists():
                target.unlink(missing_ok=True)
            _skip(sub, f"save failed ({exc})")
            continue
        sub["imported"] = True
        imported += 1
        recordings_created += 1
        tasks_created += 2

    state["last_synced_at"] = utcnow().isoformat()
    try:
        db.commit()
    except Exception:
        db.rollback()
        raise
    _write_state(state)
    return {
        "imported": imported,
        "skipped": skipped,
        "passages_created": passages_created,
        "recordings_created": recordings_created,
        "tasks_created": tasks_created,
        "skip_reasons": skip_reasons[:20],
    }
