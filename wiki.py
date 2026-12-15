"""Offline Wikipedia: Lala searches a Kiwix Wikipedia file (.zim) on your own PC. No internet needed.

Put a Wikipedia .zim file from https://download.kiwix.org/zim/wikipedia/ in data/wikipedia/ (or point
LALA_WIKI_ZIM at the file). Needs the `libzim` package (pip install libzim). See the README for which file
to download.
"""

from __future__ import annotations

import html
import os
import re
import subprocess
import sys
import threading
from pathlib import Path
from typing import Any

from anthropic import beta_tool

from market import DATA_DIR

WIKI_DIR = DATA_DIR / "wikipedia"
_lock = threading.RLock()
_archive: Any = None
_archive_path: Path | None = None
_error = ""

# question words to drop before matching article titles ("tell me about Albert Einstein" -> "Albert Einstein")
LEADING = re.compile(r"^(please|can you|could you|tell me|explain|describe|define|search( for)?|look up|about|"
                     r"who|what|when|where|which|why|how|is|was|were|are|did|does|do|much|many|the|a|an|me|"
                     r"on|for|wikipedia|meant by|meaning of)\b\s*", re.I)


def zim_file() -> Path | None:
    """The Wikipedia file to use: LALA_WIKI_ZIM, else the biggest .zim in data/wikipedia/."""
    chosen = os.environ.get("LALA_WIKI_ZIM", "").strip().strip('"')
    if chosen:
        p = Path(chosen).expanduser()
        return p if p.is_file() else None
    if not WIKI_DIR.is_dir():
        return None
    files = sorted(WIKI_DIR.glob("*.zim"), key=lambda p: p.stat().st_size, reverse=True)
    return files[0] if files else None


# A damaged, half-downloaded or cloud-only (OneDrive) .zim can make the reader crash outright, which would take
# the whole app down with it. So each file is first opened and searched once in a separate helper process;
# only if that works is it opened inside Lala. The check runs in the background, so the app never waits on it.
_probed: dict[tuple, str] = {}        # (path, size, mtime) -> "" if fine, else the reason it isn't
_probing: set[tuple] = set()
PROBE = ("import sys\nfrom libzim.reader import Archive\nfrom libzim.search import Query, Searcher\n"
         "from libzim.suggestion import SuggestionSearcher\na = Archive(sys.argv[1])\nn = a.article_count\n"
         "res = lambda s: list((getattr(s, 'getResults', None) or s.get_results)(0, 1))\n"
         "res(SuggestionSearcher(a).suggest('Earth'))\n"
         "if a.has_fulltext_index: res(Searcher(a).search(Query().set_query('earth')))\nprint(n)\n")


def _cloud_only(path: Path) -> bool:
    """Windows: a OneDrive 'online-only' file, whose contents aren't actually on this PC."""
    attrs = getattr(path.stat(), "st_file_attributes", 0)
    return bool(attrs & 0x1000 or attrs & 0x400000)    # OFFLINE / RECALL_ON_DATA_ACCESS


def _probe(key: tuple, path: Path) -> None:
    try:
        if _cloud_only(path):
            reason = (f"{path.name} is only in OneDrive's cloud, not on this PC. Move the project out of OneDrive, "
                      "or right-click the file → Always keep on this device")
        else:
            r = subprocess.run([sys.executable, "-c", PROBE, str(path)], capture_output=True, text=True, timeout=300)
            if r.returncode == 0:
                reason = ""
            elif "Application Control" in r.stderr:
                reason = ("Windows blocked the Wikipedia reader (Smart App Control / Application Control blocked "
                          "libzim's DLL). The .zim file itself is fine; see the README's Offline Wikipedia section")
            elif "libzim" in r.stderr and "No module" in r.stderr:
                reason = "the libzim package isn't installed (run: pip install libzim)"
            else:
                last = (r.stderr.strip().splitlines() or [f"exit code {r.returncode}"])[-1][:160]
                reason = (f"couldn't open {path.name}: the Wikipedia reader failed ({last}). The file may be "
                          "incomplete, damaged, or still syncing with OneDrive")
    except subprocess.TimeoutExpired:
        reason = (f"opening {path.name} took too long. If it's in a OneDrive folder, OneDrive may be downloading "
                  "it; move the project out of OneDrive")
    except Exception as err:
        reason = f"couldn't check {path.name} ({err})"
    with _lock:
        _probed[key] = reason
        _probing.discard(key)


def archive() -> Any:
    """The open .zim file, or None (opened once, re-opened if the file changes)."""
    global _archive, _archive_path, _error
    path = zim_file()
    with _lock:
        if path is None:
            _archive, _archive_path, _error = None, None, ""
            return None
        if _archive is not None and _archive_path == path:
            return _archive
        try:
            st = path.stat()
        except OSError as err:
            _error = f"can't read {path.name} ({err})"
            return None
        key = (str(path), st.st_size, st.st_mtime)
        if key not in _probed:
            if key not in _probing:
                _probing.add(key)
                threading.Thread(target=_probe, args=(key, path), daemon=True, name="wiki-check").start()
            _error = f"checking {path.name}… (a few seconds)"
            return None
        if _probed[key]:
            _archive, _archive_path, _error = None, None, _probed[key]
            return None
        try:
            from libzim.reader import Archive
        except ImportError:
            _error = "the libzim package isn't installed (run: pip install libzim)"
            return None
        try:
            _archive, _archive_path, _error = Archive(str(path)), path, ""
        except Exception as err:   # a half-downloaded or damaged file
            _archive, _archive_path, _error = None, None, f"couldn't open {path.name} ({err})"
        return _archive


def status() -> dict[str, Any]:
    a = archive()
    if a is None:
        return {"available": False, "folder": str(WIKI_DIR), "error": _error}
    return {"available": True, "file": _archive_path.name, "articles": a.article_count,
            "fulltext": bool(a.has_fulltext_index)}


def _results(search: Any, n: int) -> list[str]:
    get = getattr(search, "getResults", None) or getattr(search, "get_results")
    return [str(getattr(r, "path", r)) for r in get(0, n)]


def _entry(a: Any, path: str) -> Any:
    try:
        e = a.get_entry_by_path(path)
        for _ in range(5):
            if not e.is_redirect:
                break
            e = e.get_redirect_entry()
        return e
    except Exception:
        return None


def _paragraphs(page: str) -> list[str]:
    body = re.sub(r"(?is)<(script|style|table|figure|sup|math)[^>]*>.*?</\1>", " ", page)
    out = []
    found = re.findall(r"(?is)<p[^>]*>(.*?)</p>", body) or re.findall(r"(?is)<li[^>]*>(.*?)</li>", body)
    for p in found:
        text = html.unescape(re.sub(r"<[^>]+>", "", p))
        text = re.sub(r"\[\d+\]|\[citation needed\]", "", text)
        text = " ".join(text.split())
        if len(text) > 40:
            out.append(text)
    return out


def article_text(path: str) -> tuple[str, str] | None:
    a = archive()
    if a is None:
        return None
    e = _entry(a, path)
    if e is None:
        return None
    item = e.get_item()
    if "html" not in item.mimetype:
        return None
    return e.title, "\n\n".join(_paragraphs(bytes(item.content).decode("utf8", "replace")))


def _clean_query(q: str) -> str:
    q = re.sub(r"[?!.]+$", "", q.strip())
    cleaned, before = q, None
    while cleaned != before:
        before, cleaned = cleaned, LEADING.sub("", cleaned).strip()
    return cleaned or q


def search(query: str, k: int = 3, chars: int = 1200) -> list[dict[str, Any]]:
    """The best matching articles, each with the paragraphs most related to the question."""
    a = archive()
    if a is None or not query.strip():
        return []
    from libzim.search import Query, Searcher
    from libzim.suggestion import SuggestionSearcher

    q = _clean_query(query)
    exact, others = [], []
    # title matches: an exact one goes first ("capital of Australia" -> Canberra, via its redirect). Also try the
    # question minus its last word or two ("world war 2 end" -> "world war 2" -> World War II).
    words_q = q.split()
    # every run of words, longest first ("how tall is mount everest" -> ... -> "mount everest")
    tries = [" ".join(words_q[i:i + n]) for n in range(len(words_q), 0, -1) for i in range(len(words_q) - n + 1)
             if n >= 2 or len(words_q) == 1][:15]
    for i, t in enumerate(tries):
        try:
            for path in _results(SuggestionSearcher(a).suggest(t), 3):
                e = a.get_entry_by_path(path)
                hit = e.title.lower() == t.lower() or path.replace("_", " ").lower() == t.lower()
                if hit and (i == 0 or len(t.split()) >= 2):
                    exact.append(path)
                elif i == 0:
                    others.append(path)
        except Exception:
            pass
        if exact:
            break
    ranked: list[str] = []
    if a.has_fulltext_index:
        # full text, in the search engine's own order ("who invented the telephone" -> Alexander Graham Bell);
        # if the whole question matches nothing, try it without the question words
        for text in dict.fromkeys([query, q]):
            try:
                ranked = _results(Searcher(a).search(Query().set_query(text)), 5)
            except Exception:
                ranked = []
            if ranked:
                break
    words = {w for w in re.findall(r"\w+", query.lower()) if len(w) > 3}
    seen, out = set(), []
    for path in exact + ranked + others:
        e = _entry(a, path)
        if e is None or e.path in seen:
            continue
        seen.add(e.path)
        got = article_text(e.path)
        if not got or not got[1]:
            continue
        title, text = got
        paras = text.split("\n\n")
        # the opening paragraph, then the ones that mention the question's words
        picked = paras[:1] + sorted(paras[1:], key=lambda p: -sum(w in p.lower() for w in words))[:3]
        out.append({"title": title, "path": e.path, "text": "\n".join(picked)[:chars], "score": len(out)})
        if len(out) >= k:
            break
    return out


def make_wiki_tools(emit) -> list[Any]:
    @beta_tool
    def search_wikipedia(query: str) -> str:
        """Search Wikipedia (a copy stored offline on this PC: works without internet) for facts about people,
        places, history, science, countries, definitions and anything encyclopedic. Use it instead of guessing.

        Args:
            query: What to look up, e.g. "Alexander Graham Bell" or "capital of Australia".
        """
        hits = search(query, k=3)
        emit({"type": "library_search", "query": f"Wikipedia: {query}", "files": [h["title"] for h in hits]})
        if not hits:
            return "Nothing in offline Wikipedia matches that. Say so, then answer from what you know if you can."
        return "\n\n".join(f"[Wikipedia: {h['title']}]\n{h['text']}" for h in hits)

    @beta_tool
    def read_wikipedia_article(title: str, part: int = 1) -> str:
        """Read a whole Wikipedia article from the offline copy, a part at a time (about 5000 characters).

        Args:
            title: The article title, e.g. "Photosynthesis".
            part: Which part to read, starting at 1.
        """
        a = archive()
        if a is None:
            return "Offline Wikipedia isn't set up."
        path = title.strip().replace(" ", "_")
        got = article_text(path) if _entry(a, path) else None
        if not got:
            hits = search(title, k=1)
            got = article_text(hits[0]["path"]) if hits else None
        if not got:
            return f"No Wikipedia article called '{title}'."
        name, text = got
        parts = [text[i:i + 5000] for i in range(0, len(text), 5000)] or [""]
        part = max(1, min(part, len(parts)))
        more = f"[part {part} of {len(parts)}" + (f"; call again with part={part + 1} for more]" if part < len(parts) else ", the end]")
        return f"[Wikipedia: {name}]\n{parts[part - 1]}\n\n{more}"

    return [search_wikipedia, read_wikipedia_article]
