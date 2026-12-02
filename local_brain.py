"""A free brain for Lala: an open model running on your own computer with Ollama.

Install Ollama from https://ollama.com, then pull a model that supports tool calling, e.g.

    ollama pull qwen3:8b        # default; needs ~6 GB of RAM / VRAM
    ollama pull qwen3:4b        # lighter machines
    ollama pull llama3.1:8b     # an alternative

Settings (environment variables):
    LALA_LOCAL_MODEL   model name (default: the best tool-capable model you have installed,
                       e.g. qwen3:8b, llama3.1:8b, llama3.2:3b; qwen3:8b if none)
    OLLAMA_URL         default http://localhost:11434
    LALA_LOCAL_CTX     context window in tokens (default 16384)

It runs the same tools and produces the same UI events as the Claude brain, with a
plain request -> run tools -> repeat loop over Ollama's /api/chat endpoint.
"""

from __future__ import annotations

import json
import os
from typing import Any, Iterator

import httpx
from anthropic.lib.tools import ToolError

OLLAMA_URL = os.environ.get("OLLAMA_URL", "http://localhost:11434").rstrip("/")
CHOSEN_MODEL = os.environ.get("LALA_LOCAL_MODEL", "").strip()   # set by the user, or empty = pick automatically
DEFAULT_MODEL = "qwen3:8b"
# models that can use tools, best first (matched by name, any size tag)
# (newer agent-tuned models first; checked against ollama.com's tool-capable list, Dec 2026)
PREFERRED = ["muse-glimmer", "qwen3.8", "nemotron-3.5-lightning", "gemma4:12b", "gemma4", "mimo-v2.6",
             "ornith-1.5:9b", "qwen3.5:9b", "qwen3.5", "bonsai-2:9b", "bonsai-2", "qwen3:8b", "qwen3:14b", "qwen3", "qwen2.5:7b", "qwen2.5:14b", "qwen2.5", "llama3.1:8b",
             "llama3.1", "mistral-nemo", "mistral-small", "qwen3:4b", "llama3.2:3b", "llama3.2", "mistral"]
LOCAL_MODEL = CHOSEN_MODEL or DEFAULT_MODEL


def _pick(installed: list[str]) -> str:
    if CHOSEN_MODEL:
        return CHOSEN_MODEL
    installed = [n for n in installed if not n.endswith("cloud")]  # never pick paid cloud models by ourselves
    for want in PREFERRED:
        for name in installed:
            base = name.removesuffix(":latest")
            if base == want or (":" not in want and base.split(":")[0] == want):
                return name
    return DEFAULT_MODEL


def current_model() -> str:
    return LOCAL_MODEL
LOCAL_CTX = int(os.environ.get("LALA_LOCAL_CTX", "16384"))
HISTORY_LIMIT = 40  # messages kept between turns (small models have small memories)

_think_supported: dict[str, bool] = {}


class LocalBrainError(Exception):
    pass


def status() -> dict:
    """Is Ollama running, and which models are installed?"""
    global LOCAL_MODEL
    try:
        tags = httpx.get(f"{OLLAMA_URL}/api/tags", timeout=2).json()
    except (httpx.HTTPError, ValueError):
        return {"available": False, "model": LOCAL_MODEL, "models": [], "url": OLLAMA_URL}
    models = [m.get("name", "") for m in tags.get("models", [])]
    LOCAL_MODEL = _pick(models)
    installed = any(m == LOCAL_MODEL or m.split(":")[0] == LOCAL_MODEL for m in models) or \
        any(m == f"{LOCAL_MODEL}:latest" for m in models)
    return {"available": True, "installed": installed, "model": LOCAL_MODEL, "models": models, "url": OLLAMA_URL}


def _tool_specs(tools: list[Any]) -> tuple[list[dict], dict[str, Any]]:
    specs, by_name = [], {}
    for t in tools:
        if isinstance(t, dict):  # Anthropic server tools (web search) have no local equivalent
            continue
        d = t.to_dict()
        specs.append({"type": "function", "function": {
            "name": d["name"], "description": d.get("description", ""), "parameters": d["input_schema"]}})
        by_name[d["name"]] = t
    return specs, by_name


def _chat(messages: list[dict], specs: list[dict]) -> dict:
    body: dict[str, Any] = {"model": LOCAL_MODEL, "messages": messages, "tools": specs, "stream": False,
                            "options": {"num_ctx": LOCAL_CTX}}
    think = _think_supported.get(LOCAL_MODEL, True)
    if think:
        body["think"] = True
    try:
        r = httpx.post(f"{OLLAMA_URL}/api/chat", json=body, timeout=600)
    except httpx.ConnectError as err:
        raise LocalBrainError(
            f"Can't reach Ollama at {OLLAMA_URL}. Install it from ollama.com, start it, and run "
            f"`ollama pull {LOCAL_MODEL}`.") from err
    except httpx.TimeoutException as err:
        raise LocalBrainError("The local model took too long to answer. Try a smaller model.") from err
    if r.status_code == 400 and think and "think" in r.text.lower():
        _think_supported[LOCAL_MODEL] = False  # model can't "think": ask again without it
        return _chat(messages, specs)
    if r.status_code == 404:
        raise LocalBrainError(f"The model '{LOCAL_MODEL}' isn't installed. Run `ollama pull {LOCAL_MODEL}`.")
    if r.status_code >= 400:
        raise LocalBrainError(f"Ollama error {r.status_code}: {r.text[:200]}")
    return r.json().get("message", {})


def run_local(state: Any, system: str, tools: list[Any], user_text: str, max_steps: int,
              trace: list[dict]) -> Iterator[dict[str, Any]]:
    """Run one mission on the local model, yielding UI events. Appends the turn to `trace`
    (chat-format messages) for the training log. Raises LocalBrainError on failure."""
    status()  # (re)pick the model from what's installed right now
    specs, by_name = _tool_specs(tools)
    history: list[dict] = state.local_history
    turn: list[dict] = [{"role": "user", "content": user_text}]
    trace.extend(turn)
    for step in range(1, max_steps + 1):
        yield {"type": "energy", "step": step, "max_steps": max_steps}
        msg = _chat([{"role": "system", "content": system}, *history[-HISTORY_LIMIT:], *turn], specs)
        if msg.get("thinking"):
            yield {"type": "thought", "text": msg["thinking"]}
        content = (msg.get("content") or "").strip()
        calls = msg.get("tool_calls") or []
        assistant = {"role": "assistant", "content": content}
        if calls:
            assistant["tool_calls"] = calls
        turn.append(assistant)
        trace.append(assistant)
        if content:
            yield {"type": "say", "text": content}
        if not calls:
            break
        results = []
        for i, call in enumerate(calls):
            fn = call.get("function", {})
            name, args = fn.get("name", ""), fn.get("arguments") or {}
            if isinstance(args, str):
                try:
                    args = json.loads(args)
                except ValueError:
                    args = {}
            call_id = call.get("id") or f"local_{step}_{i}"
            yield {"type": "tool_call", "id": call_id, "name": name, "input": args}
            error = False
            tool = by_name.get(name)
            if tool is None:
                result, error = f"Unknown tool '{name}'. Available: {', '.join(by_name)}", True
            else:
                try:
                    out = tool.call(args)
                    result = out if isinstance(out, str) else json.dumps(out, default=str)
                except ToolError as err:
                    result, error = str(err.content), True
                except Exception as err:  # bad arguments from a small model, etc.
                    result, error = f"Error: {type(err).__name__}: {err}", True
            yield from state.pending
            state.pending.clear()
            yield {"type": "tool_result", "id": call_id, "result": result, "error": error}
            results.append({"role": "tool", "tool_name": name, "content": result})
        turn.extend(results)
        trace.extend(results)
    else:
        yield {"type": "say", "text": "*yawns* ...out of energy for this mission! Ask me to keep going."}
    history.extend(turn)
    del history[:-HISTORY_LIMIT]
