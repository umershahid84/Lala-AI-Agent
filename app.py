"""Agent Lala web server.

Run:  python app.py   then open http://localhost:8000
"""

from __future__ import annotations

import json
import logging
import queue
import threading
import time
import uuid
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Iterator

from fastapi import FastAPI, HTTPException, Request
from starlette.concurrency import run_in_threadpool
from fastapi.responses import FileResponse, HTMLResponse, Response, StreamingResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

import documents
import tts
import images
import knowledge
import vault
import netguard
import wiki
import local_brain
import profiles
from agent import PERSONALITIES, AgentState, run_mission
from memory import memory_view, person_memory
from city import city_layout
from market import MarketError, build_market
from trading import PaperAccount, market_open

log = logging.getLogger("agent-lala")
logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")

STATIC = Path(__file__).parent / "static"
EFFORTS = {"low", "medium", "high", "xhigh", "max"}
AUTO_PROMPT = ("Automatic trading check-in. Run your trading session: review the account and the market, "
               "make any trades you think are smart, then write a short journal entry.")

market = build_market()
account = PaperAccount()
trade_lock = threading.Lock()  # one trading session at a time (manual or automatic)

_players: dict[str, AgentState] = {}
_busy: set[str] = set()
_running: dict[str, AgentState] = {}  # the Lala currently answering each person (chat or trade session)
_lock = threading.Lock()


# ---------------------------------------------------------------------------
# Background scheduler: month rollover, price refreshes, automatic sessions
# ---------------------------------------------------------------------------
REVIEW_PROMPT = ("A new month just started and the account was reset to $1,000. Review last month: call "
                 "get_year_report, look at what worked and what didn't, then save 1-3 specific lessons with "
                 "write_trading_lesson and write a short journal entry about the plan for this month.")


def _auto_session(prompt: str = AUTO_PROMPT) -> None:
    state = AgentState(personality="lala")
    effort = account.settings.get("effort", "medium")
    brain = account.settings.get("brain", "claude")
    log.info("Lala: starting automatic session (%s brain)", brain)
    for event in run_mission(state, prompt, effort=effort, account=account, market=market, brain=brain,
                             trade_session=True):
        if event["type"] == "error":
            account.add_journal(f"⚠️ Automatic session failed: {event['text']}", source="system")


def scheduler() -> None:
    last_mark = last_session = 0.0
    while True:
        time.sleep(30)
        try:
            if account.ensure_month():
                log.info("New month: account reset to $1,000")
                if account.settings.get("review", True):  # Lala learns from last month's results
                    with trade_lock:
                        _auto_session(REVIEW_PROMPT)
            if not market_open():
                continue
            now = time.time()
            if now - last_mark > (300 if account.cur["positions"] else 1800):
                account.mark_to_market(market)
                last_mark = now
            s = account.settings
            if s.get("auto") and now - last_session > s.get("interval_min", 60) * 60:
                if trade_lock.acquire(blocking=False):
                    try:
                        last_session = now
                        _auto_session()
                    finally:
                        trade_lock.release()
        except MarketError as err:
            log.warning("Market data: %s", err)
        except Exception:  # keep the scheduler alive no matter what
            log.exception("Scheduler error")


@asynccontextmanager
async def lifespan(_: FastAPI):
    account.ensure_month()
    threading.Thread(target=scheduler, daemon=True, name="lala-scheduler").start()
    threading.Thread(target=local_brain.warm_up, daemon=True, name="ollama-warm-up").start()
    threading.Thread(target=knowledge.watch, daemon=True, name="lala-library").start()
    threading.Thread(target=vault.watch, daemon=True, name="lala-vault").start()
    vault.on_lock(forget_vault_chats)
    log.info("Market data source: %s", market.name)
    yield


app = FastAPI(title="Agent Lala", lifespan=lifespan)
app.mount("/static", StaticFiles(directory=STATIC), name="static")


@app.middleware("http")
async def always_fresh(request, call_next):
    """Make browsers re-check the page and its scripts, so an update shows up after a normal reload."""
    response = await call_next(request)
    if request.url.path == "/" or request.url.path.startswith("/static/"):
        response.headers["Cache-Control"] = "no-cache"
    return response


def forget_vault_chats() -> None:
    """When the vault locks, clear the conversations that saw vault passages (they live only in memory)."""
    with _lock:
        for st in _players.values():
            if st.vault_used:
                st.history.clear(); st.local_history.clear(); st.vault_used = False


def player(pid: str) -> AgentState:
    with _lock:
        if pid not in _players:
            st = AgentState(player_id=pid if profiles.valid_pid(pid) else "")
            if st.player_id and (loc := profiles.get_location(pid)):
                st.real.update(loc)  # last known real-world location
            _players[pid] = st
        return _players[pid]


class MissionRequest(BaseModel):
    player_id: str
    message: str = ""
    effort: str = "medium"
    web: bool = False
    trade_session: bool = False
    brain: str = "claude"
    world: str = "real"
    location: dict | None = None  # the browser's current {lat, lon, label}, so Lala always knows where you are
    language: str = "auto"         # the 🌍 language menu: "auto" (match the user) or a code like "ur", "hi", "ko"


class ResetRequest(BaseModel):
    player_id: str
    personality: str = "lala"


class TradingSettings(BaseModel):
    auto: bool
    interval_min: int = Field(60, ge=15, le=390)
    effort: str = "medium"
    brain: str = "claude"


class Feedback(BaseModel):
    player_id: str = ""
    turn_id: str
    rating: str
    comment: str = ""


@app.get("/")
def index() -> HTMLResponse:
    """The page, with each script/stylesheet link tagged by its file's modification time (?v=...),
    so browsers always load the current version after an update."""
    import re

    html = (STATIC / "index.html").read_text(encoding="utf-8")

    def tag(m: re.Match) -> str:
        f = STATIC / m.group(1)
        return f'/static/{m.group(1)}?v={int(f.stat().st_mtime)}' if f.exists() else m.group(0)

    return HTMLResponse(re.sub(r"/static/([\w.-]+\.(?:js|css))", tag, html))


@app.get("/api/personalities")
def personalities() -> dict:
    return {k: {"name": v["name"], "tagline": v["tagline"]} for k, v in PERSONALITIES.items()}


@app.get("/api/state")
def get_state(player_id: str | None = None) -> dict:
    pid = player_id if profiles.valid_pid(player_id or "") else uuid.uuid4().hex
    return {"player_id": pid, "user_name": profiles.get_name(pid), **player(pid).snapshot()}


@app.post("/api/reset")
def reset(req: ResetRequest) -> dict:
    if req.personality not in PERSONALITIES:
        raise HTTPException(400, "unknown personality")
    old = player(req.player_id)
    fresh = AgentState(personality=req.personality, xp=old.xp, badges=old.badges, missions=old.missions,
                       city=old.city, player_id=old.player_id)
    with _lock:
        _players[req.player_id] = fresh
    return fresh.snapshot()


@app.post("/api/mission")
def mission(req: MissionRequest) -> StreamingResponse:
    text = req.message.strip()
    if req.trade_session:
        text = text or "Run your trading session now. The user is watching live!"
    if not text:
        raise HTTPException(400, "empty message")
    if req.effort not in EFFORTS:
        raise HTTPException(400, "bad effort")
    if req.brain not in ("claude", "local"):
        raise HTTPException(400, "bad brain")
    # Pressed Stop and asked again straight away: give the stopping answer a few seconds to finish
    for _ in range(40):
        with _lock:
            st = _running.get(req.player_id)
            if req.player_id not in _busy or not (st and st.cancel.is_set()):
                break
        time.sleep(0.2)
    with _lock:
        if req.player_id in _busy:
            raise HTTPException(409, "Lala is still finishing the last answer. Press ⏹ Stop, then ask again.")
        _busy.add(req.player_id)
    # A trade session always runs as Lala with a clean slate; chat keeps its own history.
    state = AgentState(personality="lala") if req.trade_session else player(req.player_id)
    needs_trade_lock = state.personality == "lala"
    loc = req.location or {}
    if isinstance(loc.get("lat"), (int, float)) and isinstance(loc.get("lon"), (int, float)):
        if (loc["lat"], loc["lon"]) != (state.real.get("lat"), state.real.get("lon")):
            state.real.update({"lat": float(loc["lat"]), "lon": float(loc["lon"]),
                               "label": str(loc.get("label") or "")[:120] or f"{loc['lat']:.4f}, {loc['lon']:.4f}"})
            if state.player_id:
                profiles.set_location(state.player_id, state.real)

    # The answer runs in its own worker thread, which always finishes and cleans up (busy flag, locks)
    # even if the browser goes away; the response just relays its events. If the browser disconnects
    # mid-answer, Lala is told to stop so the model doesn't keep working for nobody.
    events: queue.Queue = queue.Queue()
    cancel = threading.Event()  # this answer's own stop switch: a late stop for an old answer can't hit this one
    state.cancel = cancel
    with _lock:
        _running[req.player_id] = state

    def work() -> None:
        locked = False
        try:
            if needs_trade_lock:
                locked = trade_lock.acquire(timeout=1)
                if not locked:
                    events.put({"type": "error", "text": "Lala is busy with an automatic trading session. "
                                                         "Try again in a minute!"})
                    return
            account.ensure_month()
            events.put({"type": "who", "name": PERSONALITIES[state.personality]["name"]})
            said: list[str] = []
            for event in run_mission(state, text[:4000], effort=req.effort, web=req.web,
                                     account=account, market=market, brain=req.brain,
                                     trade_session=req.trade_session,
                                     world="game" if req.world == "game" else "real",
                                     language=req.language):
                if event.get("type") in ("say", "say_end") and event.get("text"):
                    said.append(event["text"])
                events.put(event)
            # Lala's last real answer (a song, a letter...), for "give me this as a Word file" next time.
            # Short replies like "Here's your file!" don't replace it.
            best = max(said, key=len, default="")
            if len(best) >= 150:
                state.real["last_answer"] = best
        except Exception as err:  # never leave the user hanging without a message
            log.exception("Mission failed")
            events.put({"type": "error", "text": f"Something went wrong: {err}"})
        finally:
            if locked:
                trade_lock.release()
            with _lock:
                _busy.discard(req.player_id)
                if _running.get(req.player_id) is state:
                    del _running[req.player_id]
            events.put(None)

    threading.Thread(target=work, daemon=True, name=f"mission-{req.player_id[:6]}").start()

    async def stream():
        finished = False
        try:
            while True:
                try:
                    event = await run_in_threadpool(events.get, True, 1.0)
                except queue.Empty:
                    continue
                if event is None:
                    finished = True
                    break
                yield f"data: {json.dumps(event, default=str)}\n\n"
        finally:
            if not finished:
                cancel.set()  # browser left (closed, reloaded, or Stop): stop the work too

    return StreamingResponse(stream(), media_type="text/event-stream",
                             headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"})


class StopRequest(BaseModel):
    player_id: str


@app.post("/api/stop")
def stop(req: StopRequest) -> dict:
    """The Stop button: Lala stops the answer he's working on (and the model stops generating)."""
    with _lock:
        st = _running.get(req.player_id) or _players.get(req.player_id)
    if st:
        st.cancel.set()
    return {"stopping": bool(st)}


# ---------------------------------------------------------------------------
# Brains, memory & feedback
# ---------------------------------------------------------------------------
@app.get("/api/brains")
def brains() -> dict:
    import os

    has_key = bool(os.environ.get("ANTHROPIC_API_KEY") or os.environ.get("ANTHROPIC_AUTH_TOKEN"))
    return {"claude": {"model": "claude-opus-5-5", "configured": has_key}, "local": local_brain.status()}


# ---------------------------------------------------------------------------
# Lala's library (your own files) and the pictures he makes
@app.get("/api/knowledge")
def knowledge_status() -> dict:
    return {**knowledge.status(), "images": images.status(), "wiki": wiki.status(), "internet": netguard.allowed()}


# ---------------------------------------------------------------------------
# 🌐 Allow internet: one switch for everything Lala does online (netguard.py)
class InternetSetting(BaseModel):
    allowed: bool


class LocalModelSetting(BaseModel):
    model: str = ""


@app.post("/api/settings/local-model")
def set_local_model(req: LocalModelSetting) -> dict:
    """The Model menu next to Brain: which Ollama model the free brain uses ("" = automatic)."""
    st = local_brain.status()
    if req.model and st.get("available") and req.model not in st.get("models", []):
        raise HTTPException(400, f"'{req.model}' isn't installed in Ollama")
    return local_brain.choose(req.model)


@app.get("/api/settings/internet")
def get_internet() -> dict:
    return {"allowed": netguard.allowed()}


class PicturesSetting(BaseModel):
    allowed: bool


@app.get("/api/settings/pictures")
def get_pictures() -> dict:
    return {"allowed": netguard.pictures_allowed()}


@app.post("/api/settings/pictures")
def set_pictures(req: PicturesSetting) -> dict:
    netguard.set_setting("online_pictures", bool(req.allowed))
    return {"allowed": netguard.pictures_allowed()}


@app.post("/api/settings/internet")
def set_internet(req: InternetSetting) -> dict:
    return {"allowed": netguard.set_allowed(req.allowed)}


@app.post("/api/knowledge/upload")
async def knowledge_upload(request: Request, name: str) -> dict:
    """The file's raw bytes as the request body, its name in ?name= (no multipart library needed)."""
    data = await request.body()
    if not data:
        raise HTTPException(400, "That file is empty.")
    try:
        saved = await run_in_threadpool(knowledge.add_file, name, data)
    except ValueError as err:
        raise HTTPException(400, str(err)) from None
    return {"saved": saved, **knowledge.status()}


# 🔒 the vault: password-locked, encrypted journals and personal documents (vault.py)
class VaultPassword(BaseModel):
    password: str = Field(max_length=1000)


class VaultNewPassword(BaseModel):
    old: str = Field(max_length=1000)
    new: str = Field(max_length=1000)


class VaultSettings(BaseModel):
    remove_dropped: bool


def _vault_call(fn, *args):
    try:
        return fn(*args)
    except vault.VaultLocked as err:
        raise HTTPException(423, str(err)) from None
    except KeyError:
        raise HTTPException(404, "No such file in the vault.") from None
    except (vault.VaultError, ValueError) as err:
        raise HTTPException(400, str(err)) from None


@app.get("/api/vault")
def vault_status() -> dict:
    return vault.status()


@app.post("/api/vault/setup")
async def vault_setup(req: VaultPassword) -> dict:
    await run_in_threadpool(_vault_call, vault.setup, req.password)
    return vault.status()


@app.post("/api/vault/unlock")
async def vault_unlock(req: VaultPassword) -> dict:
    await run_in_threadpool(_vault_call, vault.unlock, req.password)
    return vault.status()


@app.post("/api/vault/lock")
def vault_lock() -> dict:
    vault.lock()
    return vault.status()


@app.post("/api/vault/password")
async def vault_password(req: VaultNewPassword) -> dict:
    await run_in_threadpool(_vault_call, vault.change_password, req.old, req.new)
    return {"ok": True}


@app.post("/api/vault/settings")
def vault_settings(req: VaultSettings) -> dict:
    _vault_call(vault.set_remove_dropped, req.remove_dropped)
    return vault.status()


@app.post("/api/vault/upload")
async def vault_upload(request: Request, name: str) -> dict:
    data = await request.body()
    if not data:
        raise HTTPException(400, "That file is empty.")
    saved = await run_in_threadpool(_vault_call, vault.add_file, name, data)
    return {"saved": saved, **vault.status()}


@app.get("/api/vault/search")
async def vault_search(q: str) -> dict:
    hits = await run_in_threadpool(_vault_call, vault.search, q[:500], 5)
    return {"query": q, "hits": [{k: h[k] for k in ("id", "file", "quote", "text", "passage", "of")} for h in hits]}


@app.get("/api/vault/file/{fid}")
def vault_file(fid: str) -> Response:
    name, data = _vault_call(vault.file_bytes, fid)
    from urllib.parse import quote
    return Response(data, media_type="application/octet-stream",
                    headers={"Content-Disposition": f"attachment; filename*=UTF-8''{quote(name)}",
                             "Cache-Control": "no-store"})


@app.delete("/api/vault/file/{fid}")
def vault_delete(fid: str) -> dict:
    _vault_call(vault.remove_file, fid)
    return vault.status()


@app.delete("/api/knowledge/{name:path}")
def knowledge_delete(name: str) -> dict:
    try:
        knowledge.remove_file(name)
    except KeyError:
        raise HTTPException(404, "No such file in the library.") from None
    return knowledge.status()


@app.get("/api/files/{file_id}/{name}")
def download_file(file_id: str, name: str) -> FileResponse:
    path = documents.FILES_DIR / file_id / name
    if not documents.ID_RE.match(file_id) or "/" in name or "\\" in name or not path.is_file():
        raise HTTPException(404, "no such file")
    types = {"docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
             "pptx": "application/vnd.openxmlformats-officedocument.presentationml.presentation",
             "pdf": "application/pdf", "mp4": "video/mp4"}
    return FileResponse(path, media_type=types.get(path.suffix[1:], "application/octet-stream"), filename=name,
                        content_disposition_type="inline" if path.suffix in (".pdf", ".mp4") else "attachment")


@app.get("/api/tts")
async def speak_online(text: str, lang: str = "ur") -> Response:
    """Lala's voice for a language the browser has no voice for (Microsoft's neural voices via edge-tts)."""
    try:
        audio = await tts.speech(text, lang)
    except tts.TTSError as err:
        raise HTTPException(503, str(err)) from None
    return Response(audio, media_type="audio/mpeg", headers={"Cache-Control": "private, max-age=86400"})


@app.get("/api/tts/status")
def speak_online_status() -> dict:
    return tts.status()


@app.get("/api/images/{name}")
def image_file(name: str) -> FileResponse:
    if not images.NAME_RE.match(name) or not (images.IMAGES_DIR / name).is_file():
        raise HTTPException(404, "no such picture")
    return FileResponse(images.IMAGES_DIR / name)


def _pid(player_id: str) -> str:
    return player_id if profiles.valid_pid(player_id) else ""


@app.get("/api/memory")
def get_memory(player_id: str = "") -> dict:
    return memory_view(_pid(player_id))


@app.delete("/api/memory/{kind}/{index}")
def forget(kind: str, index: int, player_id: str = "") -> dict:
    from memory import shared_memory

    mem = shared_memory() if kind == "trading" else person_memory(_pid(player_id))
    if kind not in ("facts", "lessons", "trading") or not 0 <= index < len(mem.data[kind]):
        raise HTTPException(404, "no such memory")
    mem.remove(kind, index)
    return memory_view(_pid(player_id))


@app.post("/api/feedback")
def feedback(req: Feedback) -> dict:
    if req.rating not in ("up", "down"):
        raise HTTPException(400, "rating must be up or down")
    lesson = person_memory(_pid(req.player_id)).rate(req.turn_id, req.rating, req.comment[:500])
    return {"lesson": lesson, "memory": memory_view(_pid(req.player_id))}


# ---------------------------------------------------------------------------
# People: who's talking to Lala and what to call them
# ---------------------------------------------------------------------------
class ProfileRequest(BaseModel):
    player_id: str = ""
    name: str


@app.get("/api/profiles")
def get_profiles() -> dict:
    return {"profiles": profiles.list_profiles()}


@app.post("/api/profile")
def save_profile(req: ProfileRequest) -> dict:
    pid = req.player_id if profiles.valid_pid(req.player_id) else uuid.uuid4().hex
    try:
        prof = profiles.set_name(pid, req.name)
    except ValueError as err:
        raise HTTPException(400, str(err)) from err
    player(pid).player_id = pid
    return prof


@app.delete("/api/profile/{player_id}")
def delete_profile(player_id: str) -> dict:
    """Remove a person: their name, saved location and everything Lala learned about them."""
    from memory import forget_person

    if not profiles.valid_pid(player_id):
        raise HTTPException(404, "no such person")
    profiles.delete(player_id)
    forget_person(player_id)
    with _lock:
        _players.pop(player_id, None)
    return {"profiles": profiles.list_profiles()}


class AgeAnswer(BaseModel):
    adult: bool


@app.post("/api/profile/{player_id}/age")
def set_age(player_id: str, req: AgeAnswer) -> dict:
    """The 18+ question: only people who confirm they're 18 or older get frank adult conversation."""
    if not profiles.valid_pid(player_id) or not profiles.get_name(player_id):
        raise HTTPException(404, "no such person")
    profiles.set_adult(player_id, req.adult)
    return {"adult": req.adult}


@app.post("/api/profile/{player_id}/seen")
def seen(player_id: str) -> dict:
    if profiles.valid_pid(player_id):
        profiles.touch(player_id)
    return {"ok": True}


# ---------------------------------------------------------------------------
# Real world (OpenStreetMap)
# ---------------------------------------------------------------------------
class TripDecision(BaseModel):
    player_id: str
    proposal_id: str
    accept: bool


class RealLocation(BaseModel):
    player_id: str
    lat: float | None = None
    lon: float | None = None
    query: str = ""


@app.get("/api/real")
def real_state(player_id: str) -> dict:
    r = player(player_id).real
    pending = next((p for p in r.get("proposals", {}).values() if p["status"] == "pending"), None)
    loc = {k: r[k] for k in ("lat", "lon", "label") if k in r} or None
    return {"location": loc, "pending": pending}


@app.post("/api/real/location")
def real_location(req: RealLocation) -> dict:
    import realworld

    st = player(req.player_id)
    try:
        if req.query.strip():
            g = realworld.geocode(req.query.strip())
        elif req.lat is not None and req.lon is not None:
            g = {"lat": req.lat, "lon": req.lon, "label": realworld.reverse(req.lat, req.lon)}
        else:
            raise HTTPException(400, "send lat/lon or a query")
    except realworld.GeoError as err:
        raise HTTPException(502, str(err)) from err
    st.real.update(g)
    if st.player_id:
        profiles.set_location(st.player_id, g)
    return g


@app.post("/api/real/decision")
def real_decision(req: TripDecision) -> dict:
    st = player(req.player_id)
    prop = st.real.get("proposals", {}).get(req.proposal_id)
    if not prop or prop["status"] != "pending":
        raise HTTPException(409, "That trip is no longer waiting for an answer.")
    prop["status"] = "accepted" if req.accept else "cancelled"
    st.city.notes.append(f"The user {'ACCEPTED' if req.accept else 'CANCELLED'} the directions to "
                         f"{prop['dest_name']}." + (" They are on their way." if req.accept else ""))
    return {"proposal": prop}


# ---------------------------------------------------------------------------
# Lalaville API
# ---------------------------------------------------------------------------
@app.get("/api/city")
def city(player_id: str) -> dict:
    c = player(player_id).city
    pending = next((p for p in c.proposals.values() if p["status"] == "pending"), None)
    return {**city_layout(), "lala": c.snapshot(), "pending": pending}


@app.post("/api/city/decision")
def city_decision(req: TripDecision) -> dict:
    c = player(req.player_id).city
    try:
        prop = c.decide(req.proposal_id, req.accept)
    except KeyError as err:
        raise HTTPException(409, str(err)) from err
    return {"proposal": prop, "lala": c.snapshot()}


# ---------------------------------------------------------------------------
# Trading desk API
# ---------------------------------------------------------------------------
@app.get("/api/trading")
def trading(year: str | None = None) -> dict:
    account.ensure_month()
    snap = account.snapshot(market)
    if year and year != snap["year"]["year"]:
        snap["year"] = account.year_view(year)
    snap["busy"] = trade_lock.locked()
    return snap


@app.post("/api/trading/refresh")
def trading_refresh() -> dict:
    try:
        account.mark_to_market(market)
    except MarketError as err:
        raise HTTPException(502, str(err)) from err
    return trading()


@app.post("/api/trading/settings")
def trading_settings(req: TradingSettings) -> dict:
    if req.effort not in EFFORTS or req.brain not in ("claude", "local"):
        raise HTTPException(400, "bad settings")
    with account.lock:
        account.settings.update(req.model_dump())
        account.save()
    return account.settings


if __name__ == "__main__":
    import uvicorn

    uvicorn.run(app, host="127.0.0.1", port=8000)
