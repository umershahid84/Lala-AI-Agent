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
    LALA_LOCAL_MAX_TOKENS  most tokens the model may write per reply (default 1200), so a model that
                       rambles or loops (e.g. one fine-tuned on long reasoning) stops instead of running for minutes
    LALA_LOCAL_THINK   1 to let models "think" before answering (smarter, much slower)
    LALA_LOCAL_KEEP_ALIVE  how long Ollama keeps the model loaded (default 60m)

It runs the same tools and produces the same UI events as the Claude brain, with a
plain request -> run tools -> repeat loop over Ollama's /api/chat endpoint.
"""

from __future__ import annotations

import json
import socket
import http.client
import logging
import os
import threading
from typing import Any, Iterator
from urllib.parse import urlsplit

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


# Small models for computers without a usable graphics card: on the CPU a 12B model can take minutes per step.
SMALL_FIRST = ["qwen3.5:4b", "qwen3:4b", "bonsai-2:4b", "gemma4:e4b", "llama3.2:3b", "llama3.2", "qwen2.5:3b",
               "lfm3", "bonsai-2:2b", "qwen3.5:2b", "tev1:4b"]
CPU_ONLY: bool | None = None   # learned after the first model load (None = not known yet)


def chosen() -> tuple[str, str]:
    """The model the user chose, and how: the Model menu in the app (saved in data/settings.json) wins,
    then the LALA_LOCAL_MODEL setting; ("", "auto") when nothing is chosen."""
    import netguard
    menu = (netguard.get_setting("local_model") or "").strip()
    if menu:
        return menu, "menu"
    env = netguard.user_env("LALA_LOCAL_MODEL")
    if env:
        return env, "env"
    return "", "auto"


def is_chat_model(name: str) -> bool:
    """Models Lala can talk with (embedding models only turn text into numbers for search)."""
    return "embed" not in name.lower() and not name.lower().startswith(("all-minilm", "bge-", "snowflake-arctic"))


def _pick(installed: list[str]) -> str:
    want, _ = chosen()
    if want:
        return want
    installed = [n for n in installed if not n.endswith("cloud")]  # never pick paid cloud models by ourselves
    for want in (SMALL_FIRST + PREFERRED if CPU_ONLY else PREFERRED):
        for name in installed:
            base = name.removesuffix(":latest")
            if base == want or (":" not in want and base.split(":")[0] == want):
                return name
    return DEFAULT_MODEL


def current_model() -> str:
    return LOCAL_MODEL
LOCAL_CTX = int(os.environ.get("LALA_LOCAL_CTX", "8192"))
MAX_TOKENS = int(os.environ.get("LALA_LOCAL_MAX_TOKENS", "1200"))
HISTORY_LIMIT = 20  # messages kept between turns: shorter prompts answer faster
KEEP_ALIVE = os.environ.get("LALA_LOCAL_KEEP_ALIVE", "60m")   # keep the model loaded between questions
THINK = os.environ.get("LALA_LOCAL_THINK", "0") == "1"       # "thinking" is slow on most PCs: off by default

_think_supported: dict[str, bool] = {}
log = logging.getLogger("agent-lala")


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
    return {"available": True, "installed": installed, "model": LOCAL_MODEL, "models": models, "url": OLLAMA_URL,
            "cpu_only": CPU_ONLY, "chosen_by": chosen()[1],
            "chat_models": sorted((m for m in models if is_chat_model(m)), key=str.lower)}


def choose(model: str) -> dict:
    """Save the model picked in the app's Model menu ("" = pick automatically) and load it in the background."""
    import threading
    import netguard
    netguard.set_setting("local_model", model.strip())
    st = status()
    if st.get("available") and st.get("installed"):
        log.info("Local brain: you picked '%s' in the Model menu", st["model"])
        threading.Thread(target=lambda: _safe_load(st["model"]), daemon=True, name="ollama-load").start()
    return st


def _safe_load(model: str) -> None:
    try:
        _load(model)
    except httpx.HTTPError:
        pass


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


_no_tools: set[str] = set()          # models whose chat format can't take tools (some home-made ones)


def _request(messages: list[dict], specs: list[dict], think: bool) -> dict:
    body: dict[str, Any] = {"model": LOCAL_MODEL, "messages": messages, "stream": True, "keep_alive": KEEP_ALIVE,
                            "options": {"num_ctx": LOCAL_CTX, "num_predict": MAX_TOKENS, "repeat_penalty": 1.1}}
    if specs and LOCAL_MODEL not in _no_tools:
        body["tools"] = specs
    # Thinking models (Qwen 3.5, models fine-tuned on reasoning…) would otherwise write a long "thinking
    # process" before every answer, which takes minutes on a PC without a graphics card: say no explicitly.
    if think:
        body["think"] = True
    elif _think_supported.get(LOCAL_MODEL, True):
        body["think"] = False
    return body


def _open_chat(body: dict) -> Any:
    """Start a streaming /api/chat request with Python's own HTTP client, which gives direct access to the
    network connection from the very start (so Stop can cut it even before Ollama has sent anything back)."""
    u = urlsplit(OLLAMA_URL)
    https = u.scheme == "https"
    cls = http.client.HTTPSConnection if https else http.client.HTTPConnection
    conn = cls(u.hostname or "localhost", u.port or (443 if https else 80), timeout=900)
    conn.request("POST", (u.path or "").rstrip("/") + "/api/chat", body=json.dumps(body).encode(),
                 headers={"Content-Type": "application/json"})
    return conn


def _chat_stream(messages: list[dict], specs: list[dict], cancel: Any = None) -> Iterator[tuple[str, Any]]:
    """Stream one model reply. Yields ("delta", text) while the answer is being written, then
    ("message", full_message). Streaming lets the UI show words as soon as they're generated.
    Stop (cancel) cuts the connection at once, also while the model is still reading the prompt, which on
    a PC without a graphics card can take a minute: Ollama notices and stops working on it."""
    think = THINK and _think_supported.get(LOCAL_MODEL, True)
    stopped = lambda: cancel is not None and cancel.is_set()
    finished = threading.Event()
    conn = None
    content, thinking, calls = [], [], []
    try:
        conn = _open_chat(_request(messages, specs, think))
        if cancel is not None:
            def watch() -> None:
                while not finished.is_set():
                    if cancel.wait(0.3):
                        try:
                            conn.sock.shutdown(socket.SHUT_RDWR)   # wakes up the waiting read right away
                        except Exception:
                            pass
                        return
            threading.Thread(target=watch, daemon=True, name="ollama-stop-watch").start()
        resp = conn.getresponse()
        if resp.status >= 400:
            text = resp.read().decode(errors="replace")
            if resp.status == 400 and "think" in text.lower() and _think_supported.get(LOCAL_MODEL, True):
                _think_supported[LOCAL_MODEL] = False  # model has no thinking switch: ask again without it
                finished.set()
                yield from _chat_stream(messages, specs, cancel)
                return
            if resp.status == 400 and "tools" in text.lower() and specs and LOCAL_MODEL not in _no_tools:
                # e.g. a home-made model whose chat format has no tools: answer without them (the router's
                # Wikipedia / web / library lookups still reach it in the prompt)
                _no_tools.add(LOCAL_MODEL)
                log.warning("Local brain: %s can't use tools; answering without them", LOCAL_MODEL)
                finished.set()
                yield from _chat_stream(messages, specs, cancel)
                return
            if resp.status == 404:
                raise LocalBrainError(f"The model '{LOCAL_MODEL}' isn't installed. Run `ollama pull {LOCAL_MODEL}`.")
            raise LocalBrainError(f"Ollama error {resp.status}: {text[:200]}")
        for raw in resp:
            if stopped():
                yield "stopped", None
                return
            line = raw.strip()
            if not line:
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
        if stopped():
            yield "stopped", None
            return
    except LocalBrainError:
        raise
    except (OSError, http.client.HTTPException, ValueError) as err:
        if stopped():
            yield "stopped", None           # we cut the connection ourselves: Stop was pressed
            return
        if isinstance(err, (socket.timeout, TimeoutError)):
            raise LocalBrainError("The local model took too long to answer. Try a smaller model.") from err
        if isinstance(err, (ConnectionRefusedError, socket.gaierror)) or conn is None or conn.sock is None:
            raise LocalBrainError(
                f"Can't reach Ollama at {OLLAMA_URL}. Start the Ollama app, and make sure you've run "
                f"`ollama pull {LOCAL_MODEL}`.") from err
        raise LocalBrainError(f"Lost the connection to Ollama ({type(err).__name__}). Try again.") from err
    finally:
        finished.set()
        if conn is not None:
            conn.close()
    out: dict[str, Any] = {"role": "assistant", "content": "".join(content)}
    if thinking:
        out["thinking"] = "".join(thinking)
    if calls:
        out["tool_calls"] = calls
    yield "message", out


def _load(model: str) -> None:
    # same num_ctx as real requests, otherwise Ollama loads the model a second time on the first question
    httpx.post(f"{OLLAMA_URL}/api/generate", timeout=600,
               json={"model": model, "keep_alive": KEEP_ALIVE, "options": {"num_ctx": LOCAL_CTX}})


def _runs_on_cpu(model: str) -> bool | None:
    """Ask Ollama how much of the loaded model sits in graphics memory (size_vram vs size)."""
    try:
        for m in httpx.get(f"{OLLAMA_URL}/api/ps", timeout=5).json().get("models", []):
            if m.get("name") == model or m.get("model") == model:
                size, vram = m.get("size") or 0, m.get("size_vram") or 0
                return bool(size) and vram / size < 0.5
    except (httpx.HTTPError, ValueError):
        pass
    return None


def warm_up() -> None:
    """Load the model ahead of the first question, find out whether it runs on a graphics card, and on a
    CPU-only computer switch to a small installed model (much faster) when there is one."""
    global CPU_ONLY
    st = status()
    how = {"menu": "you picked it in the Model menu", "env": "you chose it with LALA_LOCAL_MODEL",
           "auto": "picked automatically; choose another in the Model menu next to Brain"}[chosen()[1]]
    if not st.get("available"):
        log.info("Local brain: Ollama isn't running at %s", OLLAMA_URL)
        return
    if not st.get("installed"):
        log.warning("Local brain: model '%s' (%s) isn't installed in Ollama. Installed: %s",
                    LOCAL_MODEL, how, ", ".join(st.get("models", [])) or "none")
        return
    log.info("Local brain: using model '%s' (%s)", LOCAL_MODEL, how)
    try:
        _load(LOCAL_MODEL)
    except httpx.HTTPError:
        return
    cpu = _runs_on_cpu(LOCAL_MODEL)
    if cpu is None:
        return
    CPU_ONLY = cpu
    if cpu and chosen()[0]:
        log.warning("Local brain: %s runs on the CPU here, so answers will be slow.", LOCAL_MODEL)
    elif cpu:
        big = LOCAL_MODEL
        small = status()["model"]  # re-pick with small models first
        if small != big:
            log.warning("Local brain: %s runs on the CPU here (slow); using the smaller %s instead. "
                        "Pick another in the Model menu next to Brain.", big, small)
            try:
                httpx.post(f"{OLLAMA_URL}/api/generate", timeout=60, json={"model": big, "keep_alive": 0})  # free RAM
                _load(small)
            except httpx.HTTPError:
                pass
        else:
            log.warning("Local brain: %s runs on the CPU here, so answers will be slow. For speed: "
                        "`ollama pull qwen3.5:4b`, or use the Claude brain.", big)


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
        stopped = False
        for kind, value in _chat_stream([{"role": "system", "content": system}, *history[-HISTORY_LIMIT:], *turn],
                                        specs, getattr(state, "cancel", None)):
            if kind == "stopped":
                stopped = True
                break
            if kind == "delta":
                streamed = True
                yield {"type": "say_delta", "text": value}
            else:
                msg = value
        if stopped or state.cancel.is_set():
            break  # Stop pressed: keep what was finished, drop the half-written reply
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
    # a question stopped before Lala answered anything isn't kept (it would be sent again with the next one)
    if not (state.cancel.is_set() and not any(m.get("role") == "assistant" for m in turn)):
        history.extend(turn)
    del history[:-HISTORY_LIMIT]
