"""Reading and writing Lala's text files the same way on every computer.

Python on Windows writes text in the old "cp1252" code page unless told otherwise, which can't hold emoji,
curly quotes or Urdu, so saving such a memory or name crashed. Everything is written as UTF-8 now, and files
written before that are still read correctly.
"""

from __future__ import annotations

import locale
from pathlib import Path


def read_text(path: Path) -> str:
    raw = Path(path).read_bytes()
    for enc in ("utf-8-sig", locale.getpreferredencoding(False) or "cp1252", "cp1252"):
        try:
            return raw.decode(enc)
        except (UnicodeDecodeError, LookupError):
            continue
    return raw.decode("utf-8", errors="replace")


def write_text(path: Path, text: str) -> None:
    Path(path).write_text(text, encoding="utf-8")
