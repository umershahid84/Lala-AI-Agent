"""AgentPlay web server.

Run:  python app.py   then open http://localhost:8000
"""

from __future__ import annotations

import json
import threading
import uuid
from pathlib import Path
from typing import Iterator

from fastapi import FastAPI, HTTPException
from fastapi.responses import FileResponse, StreamingResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel

from agent import PERSONALITIES, AgentState, run_mission

STATIC = Path(__file__).parent / "static"
app = FastAPI(title="AgentPlay")
app.mount("/static", StaticFiles(directory=STATIC), name="static")

_players: dict[str, AgentState] = {}
_busy: set[str] = set()
_lock = threading.Lock()


def player(pid: str) -> AgentState:
    with _lock:
        return _players.setdefault(pid, AgentState())


class MissionRequest(BaseModel):
    player_id: str
    message: str
    effort: str = "medium"
    web: bool = False


class ResetRequest(BaseModel):
    player_id: str
    personality: str = "bolt"


@app.get("/")
def index() -> FileResponse:
    return FileResponse(STATIC / "index.html")


@app.get("/api/personalities")
def personalities() -> dict:
    return {k: {"name": v["name"], "tagline": v["tagline"]} for k, v in PERSONALITIES.items()}


@app.get("/api/state")
def get_state(player_id: str | None = None) -> dict:
    pid = player_id or uuid.uuid4().hex
    return {"player_id": pid, **player(pid).snapshot()}


@app.post("/api/reset")
def reset(req: ResetRequest) -> dict:
    if req.personality not in PERSONALITIES:
        raise HTTPException(400, "unknown personality")
    old = player(req.player_id)
    fresh = AgentState(personality=req.personality, xp=old.xp, badges=old.badges, missions=old.missions)
    with _lock:
        _players[req.player_id] = fresh
    return fresh.snapshot()


@app.post("/api/mission")
def mission(req: MissionRequest) -> StreamingResponse:
    text = req.message.strip()
    if not text:
        raise HTTPException(400, "empty message")
    if req.effort not in {"low", "medium", "high", "xhigh", "max"}:
        raise HTTPException(400, "bad effort")
    with _lock:
        if req.player_id in _busy:
            raise HTTPException(409, "agent is already on a mission")
        _busy.add(req.player_id)
    state = player(req.player_id)

    def stream() -> Iterator[str]:
        try:
            for event in run_mission(state, text[:4000], effort=req.effort, web=req.web):
                yield f"data: {json.dumps(event, default=str)}\n\n"
        finally:
            with _lock:
                _busy.discard(req.player_id)

    return StreamingResponse(stream(), media_type="text/event-stream",
                             headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"})


if __name__ == "__main__":
    import uvicorn

    uvicorn.run(app, host="127.0.0.1", port=8000)
