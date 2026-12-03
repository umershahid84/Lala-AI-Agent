"""A free brain for Lala: an open model running on your own computer with Ollama.

Install Ollama from https://ollama.com, then pull a model that supports tool calling, e.g.

    ollama pull qwen3:8b        # default; needs ~6 GB of RAM / VRAM
    ollama pull qwen3:4b        # lighter machines
    ollama pull llama3.1:8b     # an alternative

Settings (environment variables):
    LALA_LOCAL_MODEL   model name (default: the best tool-capable model you have installed,
                       e.g. qwen3:8b, llama3.1:8b, llama3.2:3b; qwen3:8b if none)
    OLLAMA_URL         default http://localhost:11434
    LALA_LOCAL_CTX     context window in tokens (default 8192; bigger = slower)
    LALA_LOCAL_THINK   1 to let models "think" before answering (smarter, much slower)
    LALA_LOCAL_KEEP_ALIVE  how long Ollama keeps the model loaded (default 60m)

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
LOCAL_CTX = int(os.environ.get("LALA_LOCAL_CTX", "8192"))
HISTORY_LIMIT = 20  # messages kept between turns: shorter prompts answer faster
KEEP_ALIVE = os.environ.get("LALA_LOCAL_KEEP_ALIVE", "60m")   # keep the model loaded between questions
THINK = os.environ.get("LALA_LOCAL_THINK", "0") == "1"       # "thinking" is slow on most PCs: off by default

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


def _request(messages: list[dict], specs: list[dict], think: bool) -> dict:
    body: dict[str, Any] = {"model": LOCAL_MODEL, "messages": messages, "tools": specs, "stream": True,
                            "keep_alive": KEEP_ALIVE, "options": {"num_ctx": LOCAL_CTX}}
    if think:
        body["think"] = True
    return body


def _chat_stream(messages: list[dict], specs: list[dict]) -> Iterator[tuple[str, Any]]:
    """Stream one model reply. Yields ("delta", text) while the answer is being written, then
    ("message", full_message). Streaming lets the UI show words as soon as they're generated."""
    think = THINK and _think_supported.get(LOCAL_MODEL, True)
    try:
        with httpx.stream("POST", f"{OLLAMA_URL}/api/chat", json=_request(messages, specs, think),
                          timeout=httpx.Timeout(900, connect=5)) as r:
            if r.status_code >= 400:
                text = r.read().decode(errors="replace")
                if r.status_code == 400 and think and "think" in text.lower():
                    _think_supported[LOCAL_MODEL] = False  # model can't "think": ask again without it
                    yield from _chat_stream(messages, specs)
                    return
                if r.status_code == 404:
                    raise LocalBrainError(f"The model '{LOCAL_MODEL}' isn't installed. Run `ollama pull {LOCAL_MODEL}`.")
                raise LocalBrainError(f"Ollama error {r.status_code}: {text[:200]}")
            content, thinking, calls = [], [], []
            for line in r.iter_lines():
                if not line.strip():
                    continue
                chunk = json.loads(line)
                if chunk.get("error"):
                    raise LocalBrainError(f"Ollama error: {chunk['error']}")
                msg = chunk.get("message") or {}
                if msg.get("content"):
                    content.append(msg["content"])
                    yield "delta", msg["content"]
                if msg.get("thinking"):
                    thinking.append(msg["thinking"])
                if msg.get("tool_calls"):
                    calls.extend(msg["tool_calls"])
                if chunk.get("done"):
                    break
    except httpx.ConnectError as err:
        raise LocalBrainError(
            f"Can't reach Ollama at {OLLAMA_URL}. Start the Ollama app, and make sure you've run "
            f"`ollama pull {LOCAL_MODEL}`.") from err
    except httpx.TimeoutException as err:
        raise LocalBrainError("The local model took too long to answer. Try a smaller model.") from err
    out: dict[str, Any] = {"role": "assistant", "content": "".join(content)}
    if thinking:
        out["thinking"] = "".join(thinking)
    if calls:
        out["tool_calls"] = calls
    yield "message", out


def warm_up() -> None:
    """Load the model into memory ahead of the first question (the first load can take a while)."""
    if not status().get("installed"):
        return
    try:
        httpx.post(f"{OLLAMA_URL}/api/generate", json={"model": LOCAL_MODEL, "keep_alive": KEEP_ALIVE},
                   timeout=300)
    except httpx.HTTPError:
        pass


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
        msg: dict = {}
        streamed = False
        for kind, value in _chat_stream([{"role": "system", "content": system}, *history[-HISTORY_LIMIT:], *turn], specs):
            if kind == "delta":
                streamed = True
                yield {"type": "say_delta", "text": value}
            else:
                msg = value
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
            # the words were already shown as they streamed; "say_end" finalises the bubble
            yield {"type": "say_end" if streamed else "say", "text": content}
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
