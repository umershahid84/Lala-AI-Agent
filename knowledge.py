"""Lala's library: your own files, read and indexed automatically so Lala can answer from them.

Drop files into data/knowledge/ (or use the 📚 Library panel / 📎 button in the app). A background
thread notices new, changed and deleted files every few seconds, reads them, cuts them into passages and
indexes them. When you ask something, Lala searches the passages (search_my_files) and answers from them,
naming the file. Nothing is retrained: new files count from the moment they're indexed.

Supported: .txt .md .csv .tsv .json .log .html .htm .xml .docx .pptx .xlsx .pdf (PDF needs `pypdf`).

Search is keyword search (BM25) that always works. If Ollama has an embedding model installed
(`ollama pull nomic-embed-text`, or set LALA_EMBED_MODEL), passages are also embedded on your own computer
and search understands meaning too ("car" finds "vehicle"). Your files never leave your computer.
"""

from __future__ import annotations

import base64
import html
import io
import json

import textio
import logging
import math
import os
import re
import threading
import time
import zipfile
from array import array
from collections import Counter
from pathlib import Path
from typing import Any

import httpx
from anthropic import beta_tool

from market import DATA_DIR

KNOW_DIR = DATA_DIR / "knowledge"
INDEX_FILE = DATA_DIR / "knowledge_index.json"
TEXT_EXT = {".txt", ".md", ".markdown", ".csv", ".tsv", ".json", ".jsonl", ".log", ".html", ".htm", ".xml", ".rst", ".yaml", ".yml"}
DOC_EXT = {".docx", ".pptx", ".xlsx", ".pdf"}
SUPPORTED = TEXT_EXT | DOC_EXT
MAX_BYTES = 50 * 1024 * 1024
CHUNK, OVERLAP = 900, 150
EMBED_MODELS = ["nomic-embed-text", "embeddinggemma", "qwen3-embedding", "mxbai-embed-large", "bge-m3",
                "snowflake-arctic-embed2", "snowflake-arctic-embed", "all-minilm"]
OLLAMA_URL = os.environ.get("OLLAMA_URL", "http://localhost:11434").rstrip("/")
log = logging.getLogger("agent-lala")
_lock = threading.RLock()
_index: dict[str, Any] | None = None
_bm25: dict[str, Any] | None = None    # built lazily from the index, dropped when it changes
_wake = threading.Event()
_busy = ""                             # file being read right now (for the UI)


# ---------------------------------------------------------------------------------------------- reading files
def _strip_xml(xml: str) -> str:
    return html.unescape(re.sub(r"<[^>]+>", "", xml))


def _read_docx(path: Any) -> str:
    with zipfile.ZipFile(path) as z:
        xml = z.read("word/document.xml").decode("utf8", "replace")
    xml = re.sub(r"<w:tab/>", "\t", xml)
    paras = re.findall(r"<w:p[ >].*?</w:p>", xml, re.S)
    return "\n".join(_strip_xml(p) for p in paras)


def _read_pptx(path: Any) -> str:
    out = []
    with zipfile.ZipFile(path) as z:
        slides = sorted((n for n in z.namelist() if re.match(r"ppt/slides/slide\d+\.xml$", n)),
                        key=lambda n: int(re.findall(r"\d+", n)[-1]))
        for i, name in enumerate(slides, 1):
            xml = z.read(name).decode("utf8", "replace")
            paras = [_strip_xml(p) for p in re.findall(r"<a:p>.*?</a:p>", xml, re.S)]
            out.append(f"Slide {i}:\n" + "\n".join(p for p in paras if p.strip()))
    return "\n\n".join(out)


def _read_xlsx(path: Any) -> str:
    with zipfile.ZipFile(path) as z:
        shared = []
        if "xl/sharedStrings.xml" in z.namelist():
            xml = z.read("xl/sharedStrings.xml").decode("utf8", "replace")
            shared = [_strip_xml(si) for si in re.findall(r"<si>.*?</si>", xml, re.S)]
        names = re.findall(r'<sheet [^>]*name="([^"]+)"', z.read("xl/workbook.xml").decode("utf8", "replace"))
        sheets = sorted((n for n in z.namelist() if re.match(r"xl/worksheets/sheet\d+\.xml$", n)),
                        key=lambda n: int(re.findall(r"\d+", n)[-1]))
        out = []
        for i, name in enumerate(sheets):
            xml = z.read(name).decode("utf8", "replace")
            rows = []
            for row in re.findall(r"<row[^>]*>(.*?)</row>", xml, re.S):
                cells = []
                for attrs, body in re.findall(r"<c([^>]*)>(.*?)</c>", row, re.S):
                    v = re.search(r"<v>(.*?)</v>", body, re.S)
                    t = re.search(r"<t[^>]*>(.*?)</t>", body, re.S)
                    if 't="s"' in attrs and v:
                        cells.append(shared[int(v.group(1))] if int(v.group(1)) < len(shared) else "")
                    elif v:
                        cells.append(html.unescape(v.group(1)))
                    elif t:
                        cells.append(html.unescape(t.group(1)))
                if any(c.strip() for c in cells):
                    rows.append(", ".join(cells))
            title = names[i] if i < len(names) else f"Sheet {i + 1}"
            out.append(f"Sheet {title}:\n" + "\n".join(rows))
    return "\n\n".join(out)


def _read_pdf(path: Any) -> str:
    try:
        from pypdf import PdfReader
    except ImportError:
        raise RuntimeError("PDF needs the pypdf package: pip install pypdf") from None
    logging.getLogger("pypdf").setLevel(logging.ERROR)
    try:
        reader = PdfReader(path if isinstance(path, io.IOBase) else str(path))
        if reader.is_encrypted:
            reader.decrypt("")
        pages = [(p.extract_text() or "").strip() for p in reader.pages]
    except Exception as err:
        raise RuntimeError("couldn't open this PDF (it may be damaged or password-protected)") from err
    return "\n\n".join(f"Page {i}:\n{t}" for i, t in enumerate(pages, 1) if t)


def read_text(path: Path, data: bytes | None = None) -> str:
    """The text of a file. With `data`, read those bytes instead of the file (nothing is written to disk)."""
    ext = path.suffix.lower()
    src: Any = io.BytesIO(data) if data is not None else path
    if ext == ".docx":
        return _read_docx(src)
    if ext == ".pptx":
        return _read_pptx(src)
    if ext == ".xlsx":
        return _read_xlsx(src)
    if ext == ".pdf":
        return _read_pdf(src)
    raw = data if data is not None else path.read_bytes()
    for enc in ("utf-8-sig", "utf-16", "cp1252"):
        try:
            text = raw.decode(enc)
            break
        except UnicodeDecodeError:
            continue
    else:
        text = raw.decode("utf8", "replace")
    if ext in (".html", ".htm", ".xml"):
        text = re.sub(r"(?is)<(script|style)[^>]*>.*?</\1>", " ", text)
        text = re.sub(r"(?i)<(br|/p|/div|/li|/h\d|/tr)[^>]*>", "\n", text)
        text = _strip_xml(text)
    return text


def chunk_text(text: str, path: str) -> list[str]:
    """Cut a document into overlapping passages of ~900 characters, on paragraph/line boundaries."""
    text = re.sub(r"[ \t]+", " ", text.replace("\r", ""))
    text = re.sub(r"\n{3,}", "\n\n", text).strip()
    if not text:
        return []
    header = ""
    if path.lower().endswith((".csv", ".tsv")):
        header = text.split("\n", 1)[0][:300]          # repeat the column names in every passage
    pieces = re.split(r"(?<=\n)", text)
    out, cur = [], ""
    for p in pieces:
        while len(p) > CHUNK:                            # one huge paragraph: cut it at a sentence or space
            cut = max(p.rfind(". ", 0, CHUNK), p.rfind(" ", 0, CHUNK))
            cut = cut + 1 if cut > CHUNK // 2 else CHUNK
            if cur:
                out.append(cur); cur = ""
            out.append(p[:cut]); p = p[cut:]
        if len(cur) + len(p) > CHUNK and cur:
            out.append(cur)
            tail = cur[-OVERLAP:]
            cur = (tail[tail.find(" ") + 1:] if " " in tail else "") + p
        else:
            cur += p
    if cur.strip():
        out.append(cur)
    out = [c.strip() for c in out if c.strip()]
    if header:
        out = [c if c.startswith(header) else f"{header}\n{c}" for c in out]
    return out


# ---------------------------------------------------------------------------------------------- the index
def _load() -> dict[str, Any]:
    global _index
    if _index is None:
        try:
            _index = json.loads(textio.read_text(INDEX_FILE))
        except (OSError, ValueError):
            _index = {}
        _index.setdefault("files", {})
    return _index


def _save() -> None:
    DATA_DIR.mkdir(exist_ok=True)
    tmp = INDEX_FILE.with_suffix(".tmp")
    textio.write_text(tmp, json.dumps(_index, ensure_ascii=False))
    tmp.replace(INDEX_FILE)


def _pack(vec: list[float]) -> str:
    return base64.b64encode(array("f", vec).tobytes()).decode()


def _unpack(s: str) -> array:
    a = array("f"); a.frombytes(base64.b64decode(s)); return a


# ---------------------------------------------------------------------------------------------- embeddings (optional)
_embed_model: str | None = None
_embed_checked = 0.0


def embed_model() -> str | None:
    """An embedding model installed in Ollama, if any (checked at most once a minute)."""
    global _embed_model, _embed_checked
    if time.time() - _embed_checked < 60:
        return _embed_model
    _embed_checked = time.time()
    want = os.environ.get("LALA_EMBED_MODEL", "").strip()
    try:
        names = [m["name"] for m in httpx.get(f"{OLLAMA_URL}/api/tags", timeout=2).json().get("models", [])]
    except (httpx.HTTPError, ValueError):
        _embed_model = None
        return None
    found = None
    for w in ([want] if want else EMBED_MODELS):
        found = next((n for n in names if n == w or n.split(":")[0] == w.split(":")[0]), None)
        if found:
            break
    _embed_model = found
    return found


def _embed(texts: list[str], model: str) -> list[list[float]] | None:
    try:
        r = httpx.post(f"{OLLAMA_URL}/api/embed", json={"model": model, "input": texts, "keep_alive": "10m"},
                       timeout=httpx.Timeout(300, connect=3))
        r.raise_for_status()
        return r.json().get("embeddings")
    except (httpx.HTTPError, ValueError) as err:
        log.info("embedding failed: %s", err)
        return None


# ---------------------------------------------------------------------------------------------- keeping it up to date
def _files_on_disk() -> dict[str, Path]:
    KNOW_DIR.mkdir(parents=True, exist_ok=True)
    out = {}
    for p in KNOW_DIR.rglob("*"):
        if p.is_file() and not any(part.startswith(".") for part in p.relative_to(KNOW_DIR).parts) \
                and p.suffix.lower() in SUPPORTED:
            out[p.relative_to(KNOW_DIR).as_posix()] = p
    return out


def sync() -> bool:
    """Index new and changed files, drop deleted ones. Returns True if anything changed."""
    global _bm25, _busy
    disk = _files_on_disk()
    changed = False
    with _lock:
        idx = _load()
        for name in [n for n in idx["files"] if n not in disk]:
            del idx["files"][name]; changed = True
        todo = []
        for name, path in disk.items():
            st = path.stat()
            old = idx["files"].get(name)
            if not old or old.get("mtime") != st.st_mtime or old.get("size") != st.st_size:
                todo.append((name, path, st))
    for name, path, st in todo:
        _busy = name
        entry: dict[str, Any] = {"mtime": st.st_mtime, "size": st.st_size, "added": time.time()}
        try:
            if st.st_size > MAX_BYTES:
                raise RuntimeError("file is bigger than 50 MB")
            entry["chunks"] = chunk_text(read_text(path), name)
            entry["status"] = "ready" if entry["chunks"] else "empty"
            if not entry["chunks"]:
                entry["error"] = "no text found (a scanned PDF or a picture has no text to read)"
        except Exception as err:   # a broken file must not stop the others
            entry.update(chunks=[], status="error", error=str(err)[:200])
        with _lock:
            idx["files"][name] = entry
            _bm25 = None
            _save()
        changed = True
    _busy = ""
    # meaning-search vectors, when an embedding model is available
    model = embed_model()
    if model:
        with _lock:
            need = [(n, f) for n, f in idx["files"].items() if f.get("chunks") and f.get("embed_model") != model]
        for name, f in need:
            _busy = name
            vecs: list[str] = []
            chunks = f["chunks"]
            for i in range(0, len(chunks), 32):
                got = _embed(chunks[i:i + 32], model)
                if not got:
                    break
                vecs += [_pack(v) for v in got]
            with _lock:
                if len(vecs) == len(chunks) and idx["files"].get(name) is f:
                    f["vectors"], f["embed_model"] = vecs, model
                    _save()
                    changed = True
        _busy = ""
    if changed:
        with _lock:
            _bm25 = None
    return changed


def watch(interval: float = 15) -> None:
    """Background thread: keep the index in step with the folder."""
    while True:
        try:
            sync()
        except Exception:
            log.exception("knowledge sync failed")
        _wake.wait(interval)
        _wake.clear()


def poke() -> None:
    """Look at the folder now (after an upload or delete)."""
    _wake.set()


# ---------------------------------------------------------------------------------------------- searching
WORD = re.compile(r"[\w$€£%]+", re.U)
STOP = set("a an and are as at be by for from has have how i in is it its of on or that the this to was what "
           "when where which who why will with you your my me do does did can could should would about".split())


def _stem(w: str) -> str:
    """Crude word folding so different forms match: prices -> price, expires / expiry / expiration -> expir."""
    if len(w) > 4 and w.isalpha():
        if w.endswith("ies"):
            w = w[:-3] + "y"
        elif w.endswith("s") and not w.endswith(("ss", "us", "is")):
            w = w[:-1]
        for suf in ("ations", "ation", "ings", "ing", "ed", "e", "y"):
            if w.endswith(suf) and len(w) - len(suf) >= 4:
                return w[:-len(suf)]
    return w


def _tokens(text: str) -> list[str]:
    out = []
    for w in WORD.findall(text.lower()):
        if w in STOP or len(w) < 2 and not w.isdigit():
            continue
        out.append(_stem(w))
    return out


def build_bm25(files: dict[str, Any]) -> dict[str, Any]:
    """A keyword index over the passages of `files` ({key: {"chunks": [...], "name": optional}})."""
    docs, refs = [], []
    for key, f in files.items():
        title = f.get("name", key).rsplit(".", 1)[0].replace("_", " ")
        for i, c in enumerate(f.get("chunks", [])):
            docs.append(Counter(_tokens(title + " " + c)))
            refs.append((key, i))
    df: Counter = Counter()
    for d in docs:
        df.update(d.keys())
    avg = sum(sum(d.values()) for d in docs) / max(1, len(docs))
    return {"docs": docs, "refs": refs, "df": df, "n": len(docs), "avg": avg or 1}


def search(query: str, k: int = 5, file: str | None = None) -> list[dict[str, Any]]:
    global _bm25
    with _lock:
        idx = _load()
        if _bm25 is None:
            _bm25 = build_bm25(idx["files"])
        bm = _bm25
        files = idx["files"]
    return [{"file": h["key"], **{x: h[x] for x in ("passage", "of", "text")}} for h in rank(files, bm, query, k, file)]


def rank(files: dict[str, Any], bm: dict[str, Any], query: str, k: int = 5, file: str | None = None,
         min_sim: float = 0.3) -> list[dict[str, Any]]:
    """Best passages for `query`: keyword (BM25) and, when vectors exist, meaning, combined."""
    if not bm["n"]:
        return []
    allowed = None
    if file:
        f = file.lower()
        allowed = {n for n, e in files.items() if f in e.get("name", n).lower()} or None
    # keyword score (BM25)
    q = _tokens(query)
    scores: dict[int, float] = {}
    for j, d in enumerate(bm["docs"]):
        if allowed and bm["refs"][j][0] not in allowed:
            continue
        L, s = sum(d.values()), 0.0
        for t in q:
            if t in d:
                idf = math.log(1 + (bm["n"] - bm["df"][t] + 0.5) / (bm["df"][t] + 0.5))
                s += idf * d[t] * 2.2 / (d[t] + 1.2 * (0.25 + 0.75 * L / bm["avg"]))
        if s > 0:
            scores[j] = s
    kw_rank = sorted(scores, key=scores.get, reverse=True)[:50]
    # meaning score (cosine), if the passages have vectors
    sem_rank: list[int] = []
    model = embed_model()
    if model and any(f.get("embed_model") == model for f in files.values()):
        qv = _embed([query], model)
        if qv:
            qv = qv[0]; qn = math.sqrt(sum(x * x for x in qv)) or 1
            sims = []
            for j, (name, i) in enumerate(bm["refs"]):
                f = files.get(name, {})
                if (allowed and name not in allowed) or f.get("embed_model") != model or i >= len(f.get("vectors", [])):
                    continue
                v = _unpack(f["vectors"][i])
                vn = math.sqrt(sum(x * x for x in v)) or 1
                sims.append((sum(a * b for a, b in zip(qv, v)) / (qn * vn), j))
            sem_rank = [j for s, j in sorted(sims, reverse=True)[:50] if s > min_sim]
    # combine both lists (reciprocal rank fusion)
    fused: dict[int, float] = {}
    for rank_list in (kw_rank, sem_rank):
        for r, j in enumerate(rank_list):
            fused[j] = fused.get(j, 0) + 1 / (60 + r)
    out = []
    for j in sorted(fused, key=fused.get, reverse=True)[:k]:
        name, i = bm["refs"][j]
        out.append({"key": name, "passage": i + 1, "of": len(files[name]["chunks"]), "text": files[name]["chunks"][i],
                    "score": fused[j], "keyword": j in scores})
    return out


# ---------------------------------------------------------------------------------------------- for the app
def status() -> dict[str, Any]:
    with _lock:
        idx = _load()
        files = [{"name": n, "status": f.get("status", "new"), "passages": len(f.get("chunks", [])),
                  "size": f.get("size", 0), "error": f.get("error"), "added": f.get("added", 0),
                  "meaning": bool(f.get("embed_model"))}
                 for n, f in sorted(idx["files"].items(), key=lambda kv: -kv[1].get("added", 0))]
    on_disk = _files_on_disk()
    for name in on_disk:
        if not any(f["name"] == name for f in files):
            files.insert(0, {"name": name, "status": "reading", "passages": 0, "size": on_disk[name].stat().st_size})
    return {"files": files, "busy": _busy, "embed_model": embed_model(), "folder": str(KNOW_DIR),
            "types": sorted(SUPPORTED)}


def safe_name(name: str) -> str:
    name = Path(name.replace("\\", "/")).name
    name = re.sub(r"[^\w.\- ()]+", "_", name).strip(" .")
    if not name or Path(name).suffix.lower() not in SUPPORTED:
        raise ValueError(f"Lala can read these file types: {', '.join(sorted(SUPPORTED))}")
    return name[:120]


def add_file(name: str, data: bytes) -> str:
    name = safe_name(name)
    if len(data) > MAX_BYTES:
        raise ValueError("That file is bigger than 50 MB.")
    KNOW_DIR.mkdir(parents=True, exist_ok=True)
    (KNOW_DIR / name).write_bytes(data)
    poke()
    return name


def remove_file(name: str) -> None:
    with _lock:
        if name not in _load()["files"] and name not in _files_on_disk():
            raise KeyError(name)
    path = (KNOW_DIR / name).resolve()
    if KNOW_DIR.resolve() not in path.parents:
        raise KeyError(name)
    path.unlink(missing_ok=True)
    global _bm25
    with _lock:
        _load()["files"].pop(name, None)
        _bm25 = None
        _save()


def file_names() -> list[str]:
    with _lock:
        return [n for n, f in _load()["files"].items() if f.get("chunks")]


def prompt_block() -> str:
    names = file_names()
    if not names:
        return ""
    shown = ", ".join(names[:25]) + (f" and {len(names) - 25} more" if len(names) > 25 else "")
    return ("## Your library (the user's own files)\n"
            f"The user gave you {len(names)} file(s) to learn from: {shown}.\n"
            "When a question could be answered from them (their documents, notes, data, work, anything they "
            "uploaded), call search_my_files first and answer from the passages you find, naming the file "
            "(e.g. \"according to budget.xlsx…\"). Use read_my_file to read or summarize a whole file. If the "
            "files don't cover it, say so and answer from general knowledge. Never make up what a file says.")


def make_knowledge_tools(emit) -> list[Any]:
    @beta_tool
    def search_my_files(query: str, file: str = "") -> str:
        """Search the user's own files (their library) for passages about something. Use it before answering
        any question their documents, notes or data might cover.

        Args:
            query: What to look for, in plain words, e.g. "rent increase notice period".
            file: Optional: only search files whose name contains this, e.g. "budget".
        """
        hits = search(query, k=5, file=file or None)
        emit({"type": "library_search", "query": query, "files": sorted({h["file"] for h in hits})})
        if not hits:
            return "Nothing in the user's files matches that. Say so, then answer from general knowledge if you can."
        return "\n\n".join(f"[{h['file']}, passage {h['passage']} of {h['of']}]\n{h['text']}" for h in hits)

    @beta_tool
    def read_my_file(name: str, part: int = 1) -> str:
        """Read one of the user's files in full, a part at a time (about 6000 characters per part).
        Use it to summarize a file or when a search isn't enough.

        Args:
            name: The file name (or a unique part of it), e.g. "notes.docx".
            part: Which part to read, starting at 1.
        """
        with _lock:
            files = _load()["files"]
            match = [n for n in files if n == name] or [n for n in files if name.lower() in n.lower()]
            if not match:
                return f"No file called '{name}'. Files: {', '.join(files) or 'none'}."
            if len(match) > 1:
                return f"Several files match '{name}': {', '.join(match)}. Use the full name."
            chunks = files[match[0]].get("chunks", [])
        # passages overlap a little; rebuild roughly-continuous parts of ~6000 characters
        parts, cur = [], ""
        for c in chunks:
            if len(cur) + len(c) > 6000 and cur:
                parts.append(cur); cur = ""
            cur += c + "\n"
        if cur:
            parts.append(cur)
        if not parts:
            return f"{match[0]} has no readable text."
        part = max(1, min(part, len(parts)))
        emit({"type": "library_search", "query": f"reading {match[0]}", "files": [match[0]]})
        more = f"\n\n[part {part} of {len(parts)}; call again with part={part + 1} for more]" if part < len(parts) else \
            f"\n\n[part {part} of {len(parts)}, the end]"
        return f"[{match[0]}]\n{parts[part - 1]}{more}"

    @beta_tool
    def list_my_files() -> str:
        """List the files in the user's library."""
        st = status()["files"]
        if not st:
            return "The library is empty. The user can add files with the 📎 button or the 📚 Library panel."
        return "\n".join(f"- {f['name']} ({f['status']}, {f['passages']} passages)" for f in st)

    return [search_my_files, read_my_file, list_my_files]
