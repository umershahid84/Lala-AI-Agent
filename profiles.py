"""The people who talk to Lala, and what each of them wants to be called.

Each browser profile has a player id; this file maps it to a preferred name, e.g.
{"3f2a...": {"name": "Bhola", "created": "...", "last_seen": "..."}}.
"""

from __future__ import annotations

import json
import re
import threading
from datetime import datetime

from market import DATA_DIR

PROFILES_FILE = DATA_DIR / "profiles.json"
_lock = threading.RLock()
PID_RE = re.compile(r"^[a-f0-9]{8,64}$")
LEADING = re.compile(r"^(please\s+|you can\s+|just\s+)*(call me|my name is|my name's|name's|i am|i'm|it's|it is)\s+", re.I)


def _load() -> dict:
    try:
        return json.loads(PROFILES_FILE.read_text())
    except (OSError, ValueError):
        return {}


def _save(data: dict) -> None:
    DATA_DIR.mkdir(exist_ok=True)
    tmp = PROFILES_FILE.with_suffix(".tmp")
    tmp.write_text(json.dumps(data, indent=1, ensure_ascii=False))
    tmp.replace(PROFILES_FILE)


def clean_name(raw: str) -> str:
    """'call me bhola!' -> 'Bhola'."""
    name = LEADING.sub("", " ".join(raw.split())).strip(" .,!?\"'")
    name = " ".join(name.split()[:3])[:30]
    return " ".join(w[:1].upper() + w[1:] for w in name.split())


def valid_pid(pid: str) -> bool:
    return bool(PID_RE.match(pid or ""))


def get_name(pid: str) -> str | None:
    with _lock:
        return _load().get(pid, {}).get("name")


def set_name(pid: str, raw: str) -> dict:
    name = clean_name(raw)
    if not name:
        raise ValueError("Please tell me a name.")
    now = datetime.now().isoformat(timespec="minutes")
    with _lock:
        data = _load()
        prof = data.setdefault(pid, {"created": now})
        prof.update({"name": name, "last_seen": now})
        _save(data)
    return {"player_id": pid, "name": name}


def touch(pid: str) -> None:
    with _lock:
        data = _load()
        if pid in data:
            data[pid]["last_seen"] = datetime.now().isoformat(timespec="minutes")
            _save(data)


def list_profiles() -> list[dict]:
    with _lock:
        data = _load()
    people = [{"player_id": pid, "name": p["name"], "last_seen": p.get("last_seen", ""), "adult": p.get("adult")}
              for pid, p in data.items() if p.get("name")]
    return sorted(people, key=lambda p: p["last_seen"], reverse=True)


def get_location(pid: str) -> dict | None:
    with _lock:
        return _load().get(pid, {}).get("location")


def set_location(pid: str, location: dict) -> None:
    """Remember a person's last real-world location (lat, lon, label) for next time."""
    with _lock:
        data = _load()
        if pid in data:
            data[pid]["location"] = {k: location[k] for k in ("lat", "lon", "label") if k in location}
            _save(data)


def delete(pid: str) -> None:
    with _lock:
        data = _load()
        if data.pop(pid, None) is not None:
            _save(data)


def get_adult(pid: str) -> bool | None:
    """True if the person confirmed they're 18 or older, False if they said they're under 18, None if not asked."""
    with _lock:
        return _load().get(pid, {}).get("adult")


def set_adult(pid: str, adult: bool) -> None:
    with _lock:
        data = _load()
        if pid in data:
            data[pid]["adult"] = bool(adult)
            _save(data)
