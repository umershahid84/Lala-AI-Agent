"""The "🌐 Allow internet" switch: one place that says whether Lala may use the internet.

When it's off, nothing Lala does goes online: no web search, no Claude brain (it runs online), no map,
place, route or price lookups and no live market data. Online pictures have their own switch,
🎨 Online pictures (pictures_allowed), so they can stay on while everything else is offline. Everything on your own PC
keeps working: the free local brain (Ollama), offline Wikipedia, your library, memory, Lalaville, and
pictures from a local Stable Diffusion.

The choice is saved in data/settings.json, so it survives restarts.
"""

from __future__ import annotations

import json
import threading

from market import DATA_DIR

SETTINGS_FILE = DATA_DIR / "settings.json"
_lock = threading.RLock()
_cache: dict | None = None
OFF_HINT = "The internet is switched off, so I can't {what}. Tick 🌐 Allow internet at the top to turn it on."


def _load() -> dict:
    global _cache
    if _cache is None:
        try:
            _cache = json.loads(SETTINGS_FILE.read_text())
        except (OSError, ValueError):
            _cache = {}
    return _cache


def allowed() -> bool:
    with _lock:
        return bool(_load().get("internet", True))


def set_allowed(on: bool) -> bool:
    with _lock:
        data = _load()
        data["internet"] = bool(on)
        DATA_DIR.mkdir(exist_ok=True)
        tmp = SETTINGS_FILE.with_suffix(".tmp")
        tmp.write_text(json.dumps(data, indent=1))
        tmp.replace(SETTINGS_FILE)
    return bool(on)


def pictures_allowed() -> bool:
    """🎨 Online pictures: its own switch, so pictures can be made online even with 🌐 Allow internet off
    (and kept off even with it on)."""
    with _lock:
        return bool(_load().get("online_pictures", True))


def get_setting(key: str, default=None):
    with _lock:
        return _load().get(key, default)


def set_setting(key: str, value) -> None:
    with _lock:
        data = _load()
        data[key] = value
        DATA_DIR.mkdir(exist_ok=True)
        tmp = SETTINGS_FILE.with_suffix(".tmp")
        tmp.write_text(json.dumps(data, indent=1))
        tmp.replace(SETTINGS_FILE)


def off_message(what: str) -> str:
    return OFF_HINT.format(what=what)
