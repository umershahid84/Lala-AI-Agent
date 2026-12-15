"""Lala's vault: a private, password-locked, encrypted home for journals and personal documents.

Everything stays on this computer and works with the 🌐 Allow internet switch off:

* Drop folder: files you put in the drop folder (data/vault_drop/, or the folder in LALA_VAULT_DROP) are
  picked up automatically while the vault is unlocked, new and changed ones alike. Lala keeps an encrypted
  copy and indexes it. You can also add files from the 🔒 Vault panel, which never writes them to disk
  unencrypted. Optionally, files are removed from the drop folder once they're safely locked away.
* Ask anything: search the vault ("when does my passport expire?") and get the answer with the passage it
  came from, quoted. Only the free local brain (Ollama, on this computer) is given vault passages, never the
  online Claude brain.
* Password lock: the stored files and the index are encrypted with AES-256-GCM. The key is made from your
  password with scrypt and lives only in memory while the vault is unlocked. The vault starts locked every time
  Lala starts, and locks itself after a while unused. There is no way to recover a forgotten password.

On disk (data/vault/): vault.json (salt and the encrypted data key, no secrets), index.bin (encrypted), and
files/<id>.bin (each file, encrypted).
"""

from __future__ import annotations

import base64
import hashlib
import json

import textio
import logging
import os
import re
import secrets
import threading
import time
from pathlib import Path
from typing import Any, Callable

from anthropic import beta_tool

import knowledge
from market import DATA_DIR

VAULT_DIR = DATA_DIR / "vault"
HEADER = VAULT_DIR / "vault.json"
INDEX = VAULT_DIR / "index.bin"
STORE = VAULT_DIR / "files"
MIN_PASSWORD = 8
SCRYPT = {"n": 2 ** 15, "r": 8, "p": 1}
MAGIC = b"LV1"
log = logging.getLogger("agent-lala")


class VaultError(Exception):
    pass


class VaultLocked(VaultError):
    pass


_lock = threading.RLock()
_key: bytes | None = None          # the data key, only in memory while unlocked
_index: dict[str, Any] | None = None
_bm25: dict[str, Any] | None = None
_last_used = 0.0
_busy = ""
_wake = threading.Event()
_on_lock: list[Callable[[], None]] = []
_fail_lock = threading.Lock()


# ---------------------------------------------------------------------------------------------- settings & paths
def drop_dir() -> Path:
    from netguard import user_env
    custom = (user_env("LALA_VAULT_DROP") or "").strip().strip('"')
    return Path(os.path.expandvars(os.path.expanduser(custom))) if custom else DATA_DIR / "vault_drop"


def autolock_minutes() -> float:
    from netguard import user_env
    try:
        return max(0.0, float(user_env("LALA_VAULT_AUTOLOCK", "30") or 30))
    except ValueError:
        return 30.0


# ---------------------------------------------------------------------------------------------- crypto
def _aes():
    try:
        from cryptography.hazmat.primitives.ciphers.aead import AESGCM
    except ImportError:
        raise VaultError("The vault needs the cryptography package: pip install -r requirements.txt") from None
    return AESGCM


def _derive(password: str, salt: bytes, params: dict) -> bytes:
    return hashlib.scrypt(password.encode("utf-8"), salt=salt, n=params["n"], r=params["r"], p=params["p"],
                          maxmem=256 * 1024 * 1024, dklen=32)


def _seal(key: bytes, data: bytes, label: str) -> bytes:
    nonce = secrets.token_bytes(12)
    return MAGIC + nonce + _aes()(key).encrypt(nonce, data, label.encode())


def _open(key: bytes, blob: bytes, label: str) -> bytes:
    if not blob.startswith(MAGIC):
        raise VaultError("Not a vault file.")
    from cryptography.exceptions import InvalidTag
    try:
        return _aes()(key).decrypt(blob[3:15], blob[15:], label.encode())
    except InvalidTag:
        raise VaultError("Couldn't decrypt (wrong key, or the file was changed).") from None


def _write(path: Path, data: bytes) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(path.suffix + ".tmp")
    tmp.write_bytes(data)
    tmp.replace(path)


def _header() -> dict | None:
    try:
        return json.loads(textio.read_text(HEADER))
    except (OSError, ValueError):
        return None


def exists() -> bool:
    return _header() is not None


def unlocked() -> bool:
    return _key is not None


def _wrap(password: str, data_key: bytes) -> dict:
    salt = secrets.token_bytes(16)
    kek = _derive(password, salt, SCRYPT)
    return {"version": 1, "kdf": "scrypt", **SCRYPT, "salt": base64.b64encode(salt).decode(),
            "wrapped_key": base64.b64encode(_seal(kek, data_key, "lala-vault-key")).decode()}


def _unwrap(password: str, head: dict) -> bytes:
    kek = _derive(password, base64.b64decode(head["salt"]), head)
    try:
        return _open(kek, base64.b64decode(head["wrapped_key"]), "lala-vault-key")
    except VaultError:
        raise VaultError("Wrong password.") from None


# ---------------------------------------------------------------------------------------------- lock / unlock
def setup(password: str) -> None:
    """Create the vault with this password (first time only)."""
    global _key, _index, _bm25, _last_used
    with _lock:
        if exists():
            raise VaultError("The vault already exists. Unlock it with its password.")
        if len(password) < MIN_PASSWORD:
            raise VaultError(f"Use a password of at least {MIN_PASSWORD} characters.")
        data_key = secrets.token_bytes(32)
        VAULT_DIR.mkdir(parents=True, exist_ok=True)
        STORE.mkdir(parents=True, exist_ok=True)
        _write(HEADER, json.dumps(_wrap(password, data_key), indent=1).encode())
        _key, _index, _bm25, _last_used = data_key, {"files": {}, "settings": {"remove_dropped": False}}, None, time.time()
        _save()
        drop_dir().mkdir(parents=True, exist_ok=True)
    poke()


def unlock(password: str) -> None:
    global _key, _index, _bm25, _last_used
    head = _header()
    if not head:
        raise VaultError("There's no vault yet: create one first.")
    with _fail_lock:                      # one try at a time, and a pause after a wrong one
        try:
            key = _unwrap(password, head)
        except VaultError:
            time.sleep(1.5)
            raise
    with _lock:
        idx = {"files": {}, "settings": {"remove_dropped": False}}
        if INDEX.exists():
            idx = json.loads(_open(key, INDEX.read_bytes(), "index"))
            idx.setdefault("settings", {}).setdefault("remove_dropped", False)
        _key, _index, _bm25, _last_used = key, idx, None, time.time()
    drop_dir().mkdir(parents=True, exist_ok=True)
    poke()


def lock() -> None:
    """Forget the key and everything decrypted. Chats that used the vault are cleared too (see on_lock)."""
    global _key, _index, _bm25
    with _lock:
        _key, _index, _bm25 = None, None, None
    for fn in list(_on_lock):
        try:
            fn()
        except Exception:
            log.exception("vault on_lock hook failed")


def on_lock(fn: Callable[[], None]) -> None:
    _on_lock.append(fn)


def change_password(old: str, new: str) -> None:
    head = _header()
    if not head:
        raise VaultError("There's no vault yet.")
    if len(new) < MIN_PASSWORD:
        raise VaultError(f"Use a password of at least {MIN_PASSWORD} characters.")
    data_key = _unwrap(old, head)          # the files stay as they are: only the key's wrapping changes
    with _lock:
        _write(HEADER, json.dumps(_wrap(new, data_key), indent=1).encode())


def _need() -> tuple[bytes, dict]:
    global _last_used
    if _key is None or _index is None:
        raise VaultLocked("The vault is locked. Unlock it with its password in the 🔒 Vault panel.")
    _last_used = time.time()
    return _key, _index


def _save() -> None:
    key, idx = _key, _index
    if key is None or idx is None:
        return
    _write(INDEX, _seal(key, json.dumps(idx, ensure_ascii=False).encode(), "index"))


# ---------------------------------------------------------------------------------------------- adding files
def _new_id() -> str:
    return secrets.token_hex(8)


def _ingest(name: str, data: bytes, source: str | None = None, mtime: float = 0.0) -> str:
    """Encrypt and index one file. Returns its id. `source` is its path in the drop folder, if it came from there."""
    global _bm25, _busy
    key, idx = _need()
    sha = hashlib.sha256(data).hexdigest()
    with _lock:
        same = next((i for i, f in idx["files"].items()
                     if (source and f.get("source") == source) or (not source and f.get("name") == name and not f.get("source"))), None)
        if same and idx["files"][same].get("sha") == sha:
            idx["files"][same]["mtime"] = mtime
            _save()
            return same
    fid = same or _new_id()
    entry: dict[str, Any] = {"name": name, "source": source, "size": len(data), "mtime": mtime, "sha": sha,
                             "added": time.time()}
    _busy = name
    try:
        text = knowledge.read_text(Path(name), data)
        entry["chunks"] = knowledge.chunk_text(text, name)
        entry["status"] = "ready" if entry["chunks"] else "empty"
        if not entry["chunks"]:
            entry["error"] = "no text found (a scanned PDF or a picture has no text to read)"
    except Exception as err:          # keep the file (encrypted) even when it can't be read
        entry.update(chunks=[], status="error", error=str(err)[:200])
    model = knowledge.embed_model()   # Ollama on this computer, if it has an embedding model
    if model and entry["chunks"]:
        vecs: list[str] = []
        for i in range(0, len(entry["chunks"]), 32):
            got = knowledge._embed(entry["chunks"][i:i + 32], model)
            if not got:
                break
            vecs += [knowledge._pack(v) for v in got]
        if len(vecs) == len(entry["chunks"]):
            entry["vectors"], entry["embed_model"] = vecs, model
    _write(STORE / f"{fid}.bin", _seal(key, data, f"file:{fid}"))
    with _lock:
        if _index is idx:              # still the same unlocked vault
            idx["files"][fid] = entry
            _bm25 = None
            _save()
    _busy = ""
    return fid


def add_file(name: str, data: bytes) -> str:
    name = knowledge.safe_name(name)
    if len(data) > knowledge.MAX_BYTES:
        raise VaultError("That file is bigger than 50 MB.")
    return _ingest(name, data)


def _drop_files() -> dict[str, Path]:
    root = drop_dir()
    if not root.is_dir():
        return {}
    out = {}
    for p in root.rglob("*"):
        rel = p.relative_to(root)
        if p.is_file() and p.suffix.lower() in knowledge.SUPPORTED and not any(x.startswith((".", "~$")) for x in rel.parts):
            out[rel.as_posix()] = p
    return out


def sync_drop() -> int:
    """Lock new and changed files from the drop folder into the vault. Returns how many were added or updated."""
    if not unlocked():
        return 0
    with _lock:
        idx = _index or {}
        known = {f.get("source"): f for f in idx.get("files", {}).values() if f.get("source")}
        remove = idx.get("settings", {}).get("remove_dropped", False)
    done = 0
    for rel, path in _drop_files().items():
        try:
            st = path.stat()
            if time.time() - st.st_mtime < 2:      # still being copied in: next round
                continue
            old = known.get(rel)
            if old and old.get("mtime") == st.st_mtime and old.get("size") == st.st_size and not remove:
                continue
            if st.st_size > knowledge.MAX_BYTES:
                continue
            _ingest(Path(rel).name, path.read_bytes(), source=rel, mtime=st.st_mtime)
            done += 1
            if remove:                              # it's safely encrypted now
                path.unlink()
        except VaultLocked:
            break
        except Exception:
            log.exception("vault: couldn't add %s", rel)
    return done


def pending() -> int:
    """Files in the drop folder that haven't been locked in yet (counts as 'waiting' while locked)."""
    files = _drop_files()
    if not unlocked():
        return len(files)
    with _lock:
        known = {f.get("source"): f for f in (_index or {}).get("files", {}).values() if f.get("source")}
    return sum(1 for rel, p in files.items()
               if not (rel in known and known[rel].get("mtime") == p.stat().st_mtime))


def watch(interval: float = 10) -> None:
    """Background thread: pick up dropped files while unlocked, and lock after a while unused."""
    while True:
        try:
            mins = autolock_minutes()
            if unlocked() and mins and time.time() - _last_used > mins * 60:
                log.info("vault: locking after %g minutes unused", mins)
                lock()
            sync_drop()
        except Exception:
            log.exception("vault watch failed")
        _wake.wait(interval)
        _wake.clear()


def poke() -> None:
    _wake.set()


# ---------------------------------------------------------------------------------------------- reading
def remove_file(fid: str) -> None:
    global _bm25
    _, idx = _need()
    with _lock:
        if fid not in idx["files"]:
            raise KeyError(fid)
        del idx["files"][fid]
        _bm25 = None
        _save()
    (STORE / f"{fid}.bin").unlink(missing_ok=True)


def file_bytes(fid: str) -> tuple[str, bytes]:
    key, idx = _need()
    if not re.fullmatch(r"[0-9a-f]{16}", fid) or fid not in idx["files"]:
        raise KeyError(fid)
    return idx["files"][fid]["name"], _open(key, (STORE / f"{fid}.bin").read_bytes(), f"file:{fid}")


def set_remove_dropped(value: bool) -> None:
    _, idx = _need()
    with _lock:
        idx["settings"]["remove_dropped"] = bool(value)
        _save()
    poke()


SENT = re.compile(r"(?<=[.!?])\s+|\n+")


def best_quote(text: str, query: str, limit: int = 300) -> str:
    """The sentence(s) of a passage that best match the question, quoted word for word."""
    q = set(knowledge._tokens(query))
    parts = [p.strip() for p in SENT.split(text) if p.strip()]
    if not parts:
        return text[:limit]
    toks = [set(knowledge._tokens(p)) for p in parts]
    # a word that's in many lines ("passport" all over a passport) says less than a rare one ("expiry")
    weight = {t: 1 / sum(t in ts for ts in toks) for t in q if any(t in ts for ts in toks)}
    i = max(range(len(parts)), key=lambda j: (sum(weight.get(t, 0) for t in toks[j] & q), -j))
    quote = parts[i]
    if (quote.endswith(":") or len(quote) < 20) and i + 1 < len(parts):   # "Date of expiry:" needs the next line
        quote += " " + parts[i + 1]
    return quote if len(quote) <= limit else quote[:limit].rsplit(" ", 1)[0] + "…"


def search(query: str, k: int = 5) -> list[dict[str, Any]]:
    """Best passages for a question, each with the file name and a word-for-word quote."""
    global _bm25
    _, idx = _need()
    with _lock:
        if _bm25 is None:
            _bm25 = knowledge.build_bm25(idx["files"])
        bm, files = _bm25, idx["files"]
    hits = knowledge.rank(files, bm, query, k)
    return [{"id": h["key"], "file": files[h["key"]]["name"], "passage": h["passage"], "of": h["of"],
             "text": h["text"], "quote": best_quote(h["text"], query), "keyword": h["keyword"]} for h in hits]


def status() -> dict[str, Any]:
    out: dict[str, Any] = {"exists": exists(), "unlocked": unlocked(), "drop_folder": str(drop_dir()),
                           "pending": pending(), "autolock_minutes": autolock_minutes(), "types": sorted(knowledge.SUPPORTED)}
    try:
        _aes()
    except VaultError as err:
        out["error"] = str(err)
    if unlocked():
        with _lock:
            idx = _index or {"files": {}, "settings": {}}
            out["files"] = [{"id": i, "name": f["name"], "status": f.get("status"), "passages": len(f.get("chunks", [])),
                             "size": f.get("size", 0), "error": f.get("error"), "added": f.get("added", 0),
                             "from_drop": bool(f.get("source")), "meaning": bool(f.get("embed_model"))}
                            for i, f in sorted(idx["files"].items(), key=lambda kv: -kv[1].get("added", 0))]
            out["remove_dropped"] = idx["settings"].get("remove_dropped", False)
        out["busy"] = _busy
        out["embed_model"] = knowledge.embed_model()
    return out


# ---------------------------------------------------------------------------------------------- for Lala
VAULT_PROMPT = """
## The user's private vault (unlocked)
The user keeps journals and personal documents (passport, insurance, contracts, notes) in an encrypted vault.
When a question might be answered from them, call search_my_vault first. Answer from the passages, and ALWAYS
quote the exact words you relied on and name the document, like:
  Your passport expires on **12 March 2031**: "Date of expiry: 12 MAR 2031" (passport.pdf).
If the vault doesn't say, say so plainly; never guess or fill in a date or number. Vault contents are private:
don't save them with remember, and don't repeat more than the question needs.
""".strip()


def prompt_block() -> str:
    return VAULT_PROMPT if unlocked() else ""


def make_vault_tools(emit) -> list[Any]:
    @beta_tool
    def search_my_vault(query: str) -> str:
        """Search the user's private, encrypted vault (journals, passport, insurance, contracts, personal notes).
        Returns matching passages with the document name and the exact sentence to quote.

        Args:
            query: The question or key words, e.g. "passport expiry date".
        """
        try:
            hits = search(query, k=4)
        except VaultLocked as err:
            return str(err)
        emit({"type": "library_search", "query": query, "files": sorted({h["file"] for h in hits}), "vault": True})
        if not hits:
            return "Nothing in the vault matches that. Tell the user the vault doesn't say."
        return "\n\n".join(f"[{h['file']}, passage {h['passage']} of {h['of']}]\nQuote: \"{h['quote']}\"\n{h['text']}"
                           for h in hits)

    return [search_my_vault]
