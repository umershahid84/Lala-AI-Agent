"""The router: decides what a message needs *before* the free local model answers.

Small local models often guess instead of calling a search tool. So for the free brain, code looks at the
message first and does the obvious lookups itself:

* encyclopedic questions ("who invented the telephone?")        -> offline Wikipedia
* current things ("latest news", "weather today", "who won")    -> DuckDuckGo web search (if internet is on)
* questions your own files can answer                           -> your 📚 library
* maps, pictures, maths, memory                                  -> those tools are switched on for the model

The results go into the model's prompt, labelled with where they came from, and show in the chat as tool
steps. With the internet switched off, the router tells the model which parts it couldn't do, so Lala says
so instead of making something up.
"""

from __future__ import annotations

import re
from typing import Any

import knowledge
import netguard
import wiki

WEB_RX = re.compile(
    r"\b(today|tonight|tomorrow|yesterday|this (week|weekend|month|year)|latest|newest|recent(ly)?|current(ly)?|"
    r"right now|at the moment|news|headlines?|breaking|weather|forecast|score|scores|who won|winners?|results?|"
    r"elections?|release date|released|launch(ed|es)?|stock price|share price|exchange rate|bitcoin|crypto|"
    r"trending|announced?|announcement|live|upcoming|schedule|fixtures?|20(2[5-9]|3\d)|"
    r"search (the )?(web|internet|online)|google( it)?|look (it |this |that )?up online|on the internet)\b", re.I)
WIKI_RX = re.compile(
    r"\b(who (is|was|were|invented|discovered|wrote|founded|painted|built|created|directed)|"
    r"what (is|was|are|were|does)\b|when (did|was|were|is)|where (is|was|are|were) (the )?(?!.*\b(near|nearest|closest)\b)|"
    r"which (country|city|planet|year)|history of|capital of|population of|founder of|tell me about|explain|"
    r"define|definition of|meaning of|biography|how (does|do|did) .{2,40} work|how (tall|big|old|far|long|deep|high|"
    r"large|many people)|facts? about|wikipedia|invent(ed|or)|discover(ed|y))", re.I)
STOP = set("the a an of to in on for and or is was are were be what who when where which how why does did do "
           "about tell me please can you could explain".split())

# Context limits: every character here is read by the local model before it answers (slow on a CPU).
WIKI_CHARS, WEB_CHARS, FILE_CHARS = 1300, 1100, 1100


def intents(text: str, groups: set[str]) -> set[str]:
    """Which lookups this message needs, on top of the tool groups found by agent.local_groups."""
    out = set()
    personal = bool(groups & {"math", "image", "memory", "file"})
    if WEB_RX.search(text):
        out.add("web")
    if WIKI_RX.search(text) and not personal and "map" not in groups:
        out.add("wiki")
    return out


def _words(text: str) -> set[str]:
    return {w for w in re.findall(r"\w+", text.lower()) if len(w) > 2 and w not in STOP}


def prefetch(text: str, groups: set[str], library: bool, vault_on: bool = False) -> tuple[str, list[dict[str, Any]], set[str]]:
    """Run the lookups a message needs. Returns (context for the prompt, UI events, intents)."""
    want = intents(text, groups)
    online = netguard.allowed()
    parts: list[str] = []
    notes: list[str] = []
    events: list[dict[str, Any]] = []

    def step(name: str, query: str, result: str) -> None:
        call_id = f"router_{len(events) // 2}"
        events.append({"type": "tool_call", "id": call_id, "name": name, "input": {"query": query}})
        events.append({"type": "tool_result", "id": call_id, "result": result})

    # current information from the web
    if "web" in want:
        if online:
            import websearch
            try:
                hits = websearch.search(text[:200], k=5)
            except websearch.WebError as err:
                hits = []
                notes.append(f"A web search was needed but failed ({err}). Say you couldn't check the web right now.")
            if hits:
                body = "\n".join(f"- {h['title']} ({h['url']}): {h['snippet']}" for h in hits)[:WEB_CHARS]
                parts.append(f"### Web search results (DuckDuckGo)\n{body}")
                step("search_web", text[:200], body)
        else:
            notes.append("This question needs current information from the web, but the user has switched the internet "
                         "off. Say that in one short sentence (they can tick 🌐 Allow internet), then answer from "
                         + ("the offline Wikipedia text above (if any) or " if wiki.status()["available"] else "")
                         + "what you know, saying it's general knowledge that may be out of date.")

    # encyclopedic facts from offline Wikipedia (also a quiet try for any other real question)
    question = text.strip().endswith("?") and len(text.split()) >= 3
    if wiki.status()["available"] and ("wiki" in want or (question and not groups and "web" not in want)):
        hits = wiki.search(text, k=2)
        qwords = _words(text)
        if "wiki" not in want:   # a guess: keep only articles whose title is really in the question
            hits = [h for h in hits if _words(h["title"]) and _words(h["title"]) <= qwords]
        if hits:
            each = WIKI_CHARS // len(hits)
            body = "\n\n".join(f"[{h['title']}] {h['text'][:each]}" for h in hits)
            parts.append(f"### Offline Wikipedia\n{body}")
            step("search_wikipedia", text[:200], body)

    # the user's own files
    if library:
        qwords = _words(text)
        good = []
        for h in knowledge.search(text, k=3):
            overlap = len(qwords & _words(h["text"]))
            if qwords and overlap >= max(2, round(len(qwords) * 0.4)):
                good.append(h)
        if good:
            each = FILE_CHARS // min(2, len(good))
            body = "\n\n".join(f"[{h['file']}] {h['text'][:each]}" for h in good[:2])
            parts.append(f"### The user's files (📚 library)\n{body}")
            step("search_my_files", text[:200], body)

    # the user's private vault (only while it's unlocked; this brain runs on their own computer)
    if vault_on:
        import vault
        q = set(knowledge._tokens(text))
        try:
            hits = [h for h in vault.search(text, k=3)
                    if q and len(q & set(knowledge._tokens(h["text"]))) >= max(1, round(len(q) * 0.5))]
        except vault.VaultError:
            hits = []
        if hits:
            body = "\n\n".join(f"[{h['file']}] Quote: \"{h['quote']}\"\n{h['text'][:FILE_CHARS // 2]}" for h in hits[:2])
            parts.append("### The user's private vault (quote the exact words and name the document)\n" + body)
            step("search_my_vault", text[:200], body)

    # tools that need the internet while it's off
    if not online and "map" in groups:
        notes.append("Real places, prices and directions need the internet, which the user has switched off. Say so "
                     "briefly (they can tick 🌐 Allow internet) instead of guessing.")
    if "image" in groups and not netguard.pictures_allowed():
        import images
        if not images.local_running():
            notes.append("Making pictures needs the online picture service here (no local Stable Diffusion is "
                         "running), and the user has switched 🎨 Online pictures off. Say so in one or two sentences "
                         "(they can tick 🎨 Online pictures) and don't make anything up instead.")

    if not parts and not notes:
        return "", events, want
    context = ("[Looked up for you before answering. Use it, and say where facts came from (\"Wikipedia says…\", "
               "\"according to <website>…\", \"your file <name>…\"). If it doesn't answer the question, say so "
               "instead of guessing.]\n" + "\n\n".join(parts))
    if notes:
        context += "\n\n" + "\n".join(f"[Note: {n}]" for n in notes)
    return context, events, want
