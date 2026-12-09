"""Lala's voice for languages the browser has no voice for (e.g. Urdu in Chrome on Windows).

Speech is made with Microsoft's free neural voices through the `edge-tts` package (no account or key) and
played by the page. Lala is a guy, so a male voice is chosen for each language (e.g. Urdu: ur-PK-AsadNeural).
It goes online, so it follows the 🌐 Allow internet switch. Audio is cached in data/tts/, so replays (🔁) are
instant.
"""

from __future__ import annotations

import asyncio
import hashlib
import logging
from typing import Any

import netguard
from market import DATA_DIR

CACHE = DATA_DIR / "tts"
log = logging.getLogger("agent-lala")
# preferred voice per language (male, like Lala); any other voice for the language is used if these change
PREFERRED = {
    "ur": "ur-PK-AsadNeural", "hi": "hi-IN-MadhurNeural", "ko": "ko-KR-InJoonNeural", "ar": "ar-SA-HamedNeural",
    "pa": "pa-IN-OjasNeural", "bn": "bn-IN-BashkarNeural", "fa": "fa-IR-FaridNeural", "ta": "ta-IN-ValluvarNeural",
    "tr": "tr-TR-AhmetNeural", "es": "es-ES-AlvaroNeural", "fr": "fr-FR-HenriNeural", "de": "de-DE-ConradNeural",
    "it": "it-IT-DiegoNeural", "pt": "pt-BR-AntonioNeural", "ru": "ru-RU-DmitryNeural", "id": "id-ID-ArdiNeural",
    "zh": "zh-CN-YunxiNeural", "ja": "ja-JP-KeitaNeural", "en": "en-US-GuyNeural",
}
_voices: list[dict] | None = None


class TTSError(Exception):
    pass


async def _voice_for(lang: str) -> str:
    """The male voice for a language (checked against Microsoft's current list once)."""
    global _voices
    import edge_tts
    if _voices is None:
        try:
            _voices = await edge_tts.list_voices()
        except Exception:
            _voices = []
    names = {v["ShortName"] for v in _voices}
    want = PREFERRED.get(lang, "")
    if want and (not names or want in names):
        return want
    same = [v for v in _voices if v["Locale"].lower().startswith(lang.lower() + "-")]
    male = [v for v in same if v.get("Gender") == "Male"]
    if male or same:
        return (male or same)[0]["ShortName"]
    raise TTSError(f"No online voice for '{lang}'.")


async def speech(text: str, lang: str) -> bytes:
    """MP3 audio of `text` spoken in `lang` (cached)."""
    text = " ".join(str(text).split())[:2000]
    if not text:
        raise TTSError("Nothing to say.")
    if not netguard.allowed():
        raise TTSError(netguard.off_message(f"use the online voice for this language"))
    try:
        import edge_tts
    except ImportError:
        raise TTSError("The online voice needs the edge-tts package: pip install -r requirements.txt") from None
    voice = await _voice_for(lang)
    key = hashlib.sha256(f"{voice}|{text}".encode()).hexdigest()[:32]
    path = CACHE / f"{key}.mp3"
    if path.is_file() and path.stat().st_size > 0:
        return path.read_bytes()
    CACHE.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(".part")
    try:
        await asyncio.wait_for(edge_tts.Communicate(text, voice).save(str(tmp)), timeout=60)
    except Exception as err:
        tmp.unlink(missing_ok=True)
        raise TTSError(f"Couldn't reach Microsoft's voice service ({type(err).__name__}). Check the internet connection.") from None
    tmp.replace(path)
    return path.read_bytes()


def status() -> dict[str, Any]:
    try:
        import edge_tts  # noqa: F401
        installed = True
    except ImportError:
        installed = False
    return {"installed": installed, "internet": netguard.allowed()}
