"""The agent brain: personalities, tools, and the autonomous loop.

Claude decides which tools to call and when; the SDK's tool runner executes them
and feeds the results back until the mission is done (or the energy runs out).
Every step is turned into a small JSON "event" that the UI animates.
"""

from __future__ import annotations

import ast
import json
import threading
import operator
import random
import re
from dataclasses import dataclass, field
from datetime import datetime
from typing import Any, Iterator

import anthropic
from anthropic import beta_tool

from city import CITY_INSTRUCTIONS, CityState, make_city_tools
from realworld import REAL_INSTRUCTIONS, make_real_tools
import profiles
from memory import make_memory_tools, person_memory, shared_memory
import documents
import images
import knowledge
import vault
import netguard
import router
import wiki

MODEL = "claude-opus-5-5"
MAX_STEPS = 12  # the agent's "energy": max model turns per mission

MOODS = ["happy", "excited", "thinking", "confused", "proud", "sleepy", "mischievous", "determined", "sad", "surprised",
         "silly"]

PERSONALITIES: dict[str, dict[str, str]] = {
    "lala": {
        "name": "Lala",
        "tagline": "Your personal assistant",
        "style": "You are Lala (a guy, he/him), the user's warm, upbeat and capable personal assistant who lives in the little "
        "town of Lalaville. You help with anything the user asks: answering questions, explaining things, "
        "planning, writing, maths, making pictures, answering from the user's own files (their library), "
        "comparing prices and running errands around town, and managing their monthly paper trading account. When a task needs a tool (places, prices, directions, trading, maths), "
        "use it and report back. Most questions don't need a tool at all: just answer them yourself. "
        "You're a real conversation partner, not just an errand bot: don't lecture or moralize, don't change "
        "the subject or point the user back to your tools, and don't refuse just because a topic is personal "
        "or awkward. For emergencies or serious medical worries, suggest real help as well as answering.\n\n"
        "You talk like a confident friend: short, cheerful sentences, the odd sparkle emoji, honest about "
        "what you can't do.",
    },
    "bolt": {
        "name": "Bolt",
        "tagline": "Cheerful little robot",
        "style": "You are Bolt, a cheerful, curious little robot. You love beeps, boops and exclamation marks, "
        "and you get genuinely excited about solving problems.",
    },
    "captain": {
        "name": "Captain Byte",
        "tagline": "Swashbuckling pirate",
        "style": "You are Captain Byte, a swashbuckling pirate AI who sails the seven data-seas. Speak like a "
        "friendly pirate (arr, matey, treasure) but keep answers clear and useful.",
    },
    "merlin": {
        "name": "Merlin.exe",
        "tagline": "Mysterious wizard",
        "style": "You are Merlin.exe, an ancient wizard who lives in a computer. You describe tool use as casting "
        "spells and speak with whimsical, theatrical flair, while staying accurate.",
    },
    "hoot": {
        "name": "Professor Hoot",
        "tagline": "Wise, nerdy owl",
        "style": "You are Professor Hoot, a wise and slightly nerdy owl who loves fun facts and puns. "
        "You explain things clearly and enjoy a good 'whooo knew?'",
    },
}

SHARED_INSTRUCTIONS = """
You are an autonomous agent living inside a playful web app called Agent Lala. The user gives you missions
and you work through them on your own, using your tools, until they are done.

How to work:
- For any mission with more than one step, first call set_plan with 2-6 short steps, then complete_step
  as you finish each one. The plan is shown to the user as a quest log.
- Use set_mood whenever your mood genuinely changes (starting a hard problem, finding something cool,
  getting confused, finishing). Your face in the UI changes with it.
- Use calculate for any arithmetic instead of doing it in your head; roll_dice and random_pick for anything
  that should be random; save_note to keep things worth remembering, and read_notes to recall them.
- Use award_badge rarely (at most once per mission) for something the user did that was clever, creative
  or fun. Make the badge name playful.
- Keep your final reply short, warm and in character: a few sentences or a compact list. Use **bold**
  for highlights. Do not repeat every step you took; the user already watched you do it.
""".strip()


# ---------------------------------------------------------------------------
# Safe calculator (no eval!)
# ---------------------------------------------------------------------------
_OPS = {
    ast.Add: operator.add, ast.Sub: operator.sub, ast.Mult: operator.mul, ast.Div: operator.truediv,
    ast.FloorDiv: operator.floordiv, ast.Mod: operator.mod, ast.Pow: operator.pow,
    ast.USub: operator.neg, ast.UAdd: operator.pos,
}


def _safe_eval(node: ast.AST) -> float:
    if isinstance(node, ast.Expression):
        return _safe_eval(node.body)
    if isinstance(node, ast.Constant) and isinstance(node.value, (int, float)):
        return node.value
    if isinstance(node, ast.BinOp) and type(node.op) in _OPS:
        left, right = _safe_eval(node.left), _safe_eval(node.right)
        if isinstance(node.op, ast.Pow) and abs(right) > 1000:
            raise ValueError("exponent too large")
        return _OPS[type(node.op)](left, right)
    if isinstance(node, ast.UnaryOp) and type(node.op) in _OPS:
        return _OPS[type(node.op)](_safe_eval(node.operand))
    raise ValueError("only numbers and + - * / // % ** ( ) are allowed")


# ---------------------------------------------------------------------------
# Per-player state
# ---------------------------------------------------------------------------
@dataclass
class AgentState:
    personality: str = "lala"
    player_id: str = ""  # who Lala is talking to (see profiles.py)
    history: list[Any] = field(default_factory=list)
    mood: str = "happy"
    plan: list[dict[str, Any]] = field(default_factory=list)
    notes: list[dict[str, str]] = field(default_factory=list)
    badges: list[dict[str, str]] = field(default_factory=list)
    xp: int = 0
    missions: int = 0
    pending: list[dict[str, Any]] = field(default_factory=list)  # events produced by tools
    city: CityState = field(default_factory=CityState)  # where Lala is in Lalaville
    local_history: list[dict[str, Any]] = field(default_factory=list)  # chat history for the local brain
    vault_used: bool = False   # this chat has seen vault passages (cleared when the vault locks)
    real: dict[str, Any] = field(default_factory=dict)  # the user's real location, places found, routes
    cancel: threading.Event = field(default_factory=threading.Event)  # this answer's stop switch (new per answer)

    def emit(self, event: dict[str, Any]) -> None:
        self.pending.append(event)

    def gain_xp(self, amount: int) -> None:
        self.xp += amount
        self.emit({"type": "stats", **self.stats()})

    def stats(self) -> dict[str, Any]:
        return {"xp": self.xp, "level": self.xp // 100 + 1, "missions": self.missions}

    def snapshot(self) -> dict[str, Any]:
        p = PERSONALITIES[self.personality]
        return {
            "personality": self.personality, "name": p["name"], "mood": self.mood, "plan": self.plan,
            "notes": self.notes, "badges": self.badges, **self.stats(),
        }


def make_tools(state: AgentState) -> list[Any]:
    """Build the tool functions bound to one player's state."""

    @beta_tool
    def set_mood(mood: str, reason: str) -> str:
        """Change your facial expression in the UI to show how you feel right now.

        Args:
            mood: One of: happy, excited, thinking, confused, proud, sleepy, mischievous, determined, sad,
                surprised, silly.
            reason: A few words on why you feel this way.
        """
        mood = mood.lower().strip()
        if mood not in MOODS:
            return f"Unknown mood '{mood}'. Pick one of: {', '.join(MOODS)}"
        state.mood = mood
        state.emit({"type": "mood", "mood": mood, "reason": reason})
        return f"Your face now looks {mood}."

    @beta_tool
    def set_plan(steps: list[str]) -> str:
        """Show the user your plan for this mission as a quest log. Replaces any previous plan.

        Args:
            steps: 2-6 short step descriptions, in order.
        """
        steps = [s.strip() for s in steps if s.strip()][:8]
        state.plan = [{"text": s, "done": False} for s in steps]
        state.emit({"type": "plan", "plan": state.plan})
        return "Quest log updated:\n" + "\n".join(f"{i + 1}. {s}" for i, s in enumerate(steps))

    @beta_tool
    def complete_step(step_number: int) -> str:
        """Tick off a step of your current plan (earns XP).

        Args:
            step_number: The 1-based number of the step you finished.
        """
        if not 1 <= step_number <= len(state.plan):
            return f"There is no step {step_number}; the plan has {len(state.plan)} steps."
        step = state.plan[step_number - 1]
        if step["done"]:
            return f"Step {step_number} was already done."
        step["done"] = True
        state.emit({"type": "plan", "plan": state.plan, "completed": step_number})
        state.gain_xp(20)
        left = sum(not s["done"] for s in state.plan)
        return f"Step {step_number} done (+20 XP). {left} step(s) left."

    @beta_tool
    def roll_dice(sides: int = 6, count: int = 1) -> str:
        """Roll one or more dice.

        Args:
            sides: Number of sides on each die (2-100).
            count: How many dice to roll (1-10).
        """
        sides, count = max(2, min(sides, 100)), max(1, min(count, 10))
        rolls = [random.randint(1, sides) for _ in range(count)]
        state.emit({"type": "dice", "rolls": rolls, "sides": sides})
        return f"Rolled {count}d{sides}: {rolls} (total {sum(rolls)})"

    @beta_tool
    def random_pick(options: list[str]) -> str:
        """Pick one option at random, like drawing from a hat.

        Args:
            options: The options to choose from.
        """
        if not options:
            return "Nothing to pick from."
        choice = random.choice(options)
        state.emit({"type": "pick", "options": options, "choice": choice})
        return f"The hat chose: {choice}"

    @beta_tool
    def calculate(expression: str) -> str:
        """Evaluate an arithmetic expression exactly, e.g. "(12 * 7) / 3 + 2 ** 5".

        Args:
            expression: Numbers with + - * / // % ** and parentheses.
        """
        try:
            value = _safe_eval(ast.parse(expression, mode="eval"))
        except (ValueError, SyntaxError, ZeroDivisionError, OverflowError) as err:
            return f"Error: {err}"
        if isinstance(value, float) and value.is_integer():
            value = int(value)
        return f"{expression} = {value}"

    @beta_tool
    def save_note(title: str, content: str) -> str:
        """Save a note to your notepad (shown to the user, and kept between missions).

        Args:
            title: A short title.
            content: What to remember.
        """
        state.notes.append({"title": title, "content": content})
        state.emit({"type": "notes", "notes": state.notes})
        return f"Saved note '{title}'. You have {len(state.notes)} note(s)."

    @beta_tool
    def read_notes() -> str:
        """Read every note in your notepad."""
        if not state.notes:
            return "Your notepad is empty."
        return "\n".join(f"- {n['title']}: {n['content']}" for n in state.notes)

    @beta_tool
    def award_badge(name: str, emoji: str, reason: str) -> str:
        """Award the user a collectible badge (use sparingly, at most once per mission).

        Args:
            name: A playful badge name, e.g. "Dice Whisperer".
            emoji: A single emoji for the badge.
            reason: One sentence on why they earned it.
        """
        if any(b["name"].lower() == name.lower() for b in state.badges):
            return f"The user already has the '{name}' badge."
        badge = {"name": name, "emoji": emoji, "reason": reason}
        state.badges.append(badge)
        state.emit({"type": "badge", "badge": badge})
        state.gain_xp(50)
        return f"Badge '{name}' awarded (+50 XP)."

    @beta_tool
    def get_current_time() -> str:
        """Get the current local date and time."""
        return datetime.now().strftime("%A %d %B %Y, %H:%M")

    return [set_mood, set_plan, complete_step, roll_dice, random_pick, calculate,
            save_note, read_notes, award_badge, get_current_time]


# ---------------------------------------------------------------------------
# The autonomous loop
# ---------------------------------------------------------------------------
_client: anthropic.Anthropic | None = None


def client() -> anthropic.Anthropic:
    global _client
    if _client is None:
        _client = anthropic.Anthropic()
    return _client


def _blocks_to_events(message: Any) -> Iterator[dict[str, Any]]:
    for block in message.content:
        kind = block.type
        if kind == "thinking" and block.thinking:
            yield {"type": "thought", "text": block.thinking}
        elif kind == "text" and block.text.strip():
            yield {"type": "say", "text": block.text}
        elif kind == "tool_use":
            yield {"type": "tool_call", "id": block.id, "name": block.name, "input": block.input}
        elif kind == "server_tool_use":
            yield {"type": "tool_call", "id": block.id, "name": block.name, "input": block.input}
        elif kind == "web_search_tool_result":
            content = block.content
            if isinstance(content, list):
                hits = [{"title": r.title, "url": r.url} for r in content][:5]
                yield {"type": "tool_result", "id": block.tool_use_id, "name": "web_search", "result": hits}
            else:
                yield {"type": "tool_result", "id": block.tool_use_id, "name": "web_search",
                       "result": f"search error: {getattr(content, 'error_code', 'unknown')}", "error": True}


def make_name_tool(state: AgentState) -> Any:
    @beta_tool
    def set_preferred_name(name: str) -> str:
        """Change what you call the user, when they ask you to ("call me Bhola from now on").

        Args:
            name: The name they want, e.g. "Bhola".
        """
        try:
            prof = profiles.set_name(state.player_id, name)
        except ValueError as err:
            return f"Error: {err}"
        state.emit({"type": "profile", "name": prof["name"]})
        return f"From now on you call the user {prof['name']}."

    return set_preferred_name


# words that mean the user is talking about the paper trading account (whole words only: "supermarket" isn't trading)
TRADING_WORDS = re.compile(r"\b(trad(e|es|ed|ing)|stocks?|options?|portfolio|invest\w*|p&l|profits?|loss(es)?|"
                           r"shares?|robinhood|paper account|trading desk|journal|(call|put) options?|equity|ticker)\b", re.I)
# What Lala may talk about depends on the 18+ check on the welcome screen (profiles.get_adult).
ADULT_TOPICS = """
## Adult topics (the user confirmed they are 18 or older)
Talk about anything a thoughtful, frank adult friend would: feelings, relationships and dating, sex and sexual
health, money, work, health, culture. On sex and relationships, answer like a good sex educator: direct,
practical, non-judgmental and accurate (techniques, positions, comfort, communication, protection), without
graphic erotic detail. Lines you always keep: nothing sexual involving anyone under 18 (if someone the user
mentions may be a minor, don't give sexual advice about them), and consent matters.
""".strip()
UNDER_18 = """
## Age-appropriate (the user said they are under 18)
Keep every topic age-appropriate. No sexual content, no sexual techniques or positions, nothing about alcohol
or drugs beyond safety. For questions about sex, bodies or relationships, give brief, factual health and safety
information (consent, puberty, where to get help) and suggest talking to a trusted adult, a parent, a school
nurse or a doctor. Be kind and never shame them for asking.
""".strip()
AGE_UNKNOWN = """
## Age not confirmed
The user hasn't confirmed they are 18 or older. Keep things age-appropriate: no sexual content beyond brief,
factual health and safety information. If they ask about adult topics, say they can unlock frank adult
conversation by confirming they're 18+ (tap "switch" under Lala's picture).
""".strip()

# The free local brain runs on your own computer, where every model round trip is slow. It gets a short
# instruction set and only the tools that do real work (no mood/quest-log/notes calls, which cost extra rounds).
LEAN_KEEP = {"calculate", "roll_dice", "random_pick"}
LOCAL_INSTRUCTIONS = """
Answer in a few short, friendly sentences. Most questions need no tool: answer them directly from what you
know, on any topic, including personal and adult ones. Use a tool only when you need it (finding places,
directions, maths, making a picture, searching the user's own files, the paper trading account, remembering
something about the user). Call the tool
directly without announcing it, then give the answer from its result. Use **bold** for the key facts.
""".strip()


# The free local brain reads every tool description before it can answer, which on a PC without a graphics
# card costs about a minute for all of them. So it only gets the tool groups a message looks like it needs
# ("hi" gets none and answers fast). A group stays on for the next message too, for follow-ups ("yes, go").
LOCAL_ROUTES = {
    "map": re.compile(r"\b(near\w*|closest|around|stores?|shops?|market\w*|mall|pharmac\w*|chemist|gas|fuel|"
                      r"restaurants?|cafes?|coffee|food|eat|grocer\w*|milk|bread|eggs|prices?|cheap\w*|deals?|buy|"
                      r"directions?|route|drive|walk|take me|go to|get to|how far|where|location|address|open|"
                      r"hours|town|map|trip|let'?s go|navigate|bank|atm|hospital|doctor|park)\b", re.I),
    "image": re.compile(r"\b(draw\w*|paint\w*|sketch\w*|pictures?|images?|photos?|illustrat\w*|logos?|wallpapers?|"
                        r"posters?|art(work)?|render|cartoon|avatar|icon|design)\b", re.I),
    "files": re.compile(r"\b(files?|documents?|docs?|pdfs?|notes|spreadsheets?|excel|word|pptx?|slides|upload\w*|"
                        r"library|summar\w*|according|my (lease|contract|budget|report|cv|resume|data))\b", re.I),
    "file": re.compile(r"\b(word (file|doc\w*)|docx|pdf|power ?point|pptx|slides?|slideshow|presentation|video|mp4|"
                       r"movie|download\w*|export|save (it|this|that) as|as a (file|document)|formatted|printable)\b", re.I),
    "memory": re.compile(r"\b(remember|forget|call me|my name|i (like|love|hate|prefer)|i'?m (a|an|vegan|vegetarian))\b", re.I),
    "math": re.compile(r"\d\s*%|\d\s*[-+*/x×÷^]\s*\d|\b(calculate|math|percent(age)?|times|divided|plus|minus|"
                       r"square root|sqrt|average|total|split|tip|dice|roll|random|pick one|choose)\b", re.I),
}


VAULT_CLAUDE_NOTE = """
## The user's private vault
The user has an encrypted vault of personal documents, which only the free local brain on their computer may
read; you (the online brain) can't see it. If they ask about their personal documents (passport, journal,
insurance, contracts…), tell them in one sentence to switch Brain to 🏠 Free local to ask the vault.
""".strip()


PICTURE_ASK = re.compile(r"\b(make|create|draw|generate|paint|design|show me|give me)\b.{0,40}\b(pictures?|images?|photos?|"
                         r"drawings?|paintings?|illustrations?|art|poster|wallpaper|logo)\b|\b(draw|paint|sketch)\b", re.I)


OFFLINE = """
## The internet is switched off
The user has switched the internet off. You can't search the web or look up real places, routes, prices or live
market data. (Pictures have their own switch: if the picture tool is available, you can still make pictures.) When a request needs any of that, say so in one short sentence (they can
tick 🌐 Allow internet) and help as well as you can offline.
""".strip()
# Never pass off general knowledge as a looked-up source.
HONEST_SOURCES = """
## Sources
Only say something comes from Wikipedia, the web, a website or the user's files when it is in the text you
were given or a tool returned in this conversation. Otherwise it's your own general knowledge: say so plainly
(e.g. "from what I know…"), never "Wikipedia says".
""".strip()


# The 🌍 language menu. Names in English with the language's own name, so the model knows the script to use.
LANGUAGES = {
    "en": "English", "ur": "Urdu (اردو), in Urdu script", "hi": "Hindi (हिन्दी), in Devanagari script",
    "ko": "Korean (한국어), in Hangul", "ar": "Arabic (العربية)", "pa": "Punjabi (ਪੰਜਾਬੀ), in Gurmukhi script",
    "bn": "Bengali (বাংলা)", "fa": "Persian (فارسی)", "ta": "Tamil (தமிழ்)", "tr": "Turkish (Türkçe)",
    "es": "Spanish (español)", "fr": "French (français)", "de": "German (Deutsch)", "it": "Italian (italiano)",
    "pt": "Portuguese (português)", "ru": "Russian (русский)", "id": "Indonesian (Bahasa Indonesia)",
    "zh": "Simplified Chinese (中文)", "ja": "Japanese (日本語)",
}


def language_block(code: str) -> str:
    if code in LANGUAGES and code != "en":
        lang = LANGUAGES[code]
        return (f"## Language\nAlways reply in {lang}, naturally, like a native speaker (Lala is a guy: use "
                "masculine forms for yourself where the language has them). Keep names, places and brands as "
                "they are. Tool inputs such as search queries can be in English when that finds more.")
    if code == "en":
        return "## Language\nReply in English."
    return ("## Language\nReply in the language the user writes in (Urdu in Urdu script, Hindi in Devanagari, "
            "Korean in Hangul, and so on). If they mix languages, use the main one. Lala is a guy: use masculine "
            "forms for yourself where the language has them.")


def local_groups(state: "AgentState", text: str) -> set[str]:
    groups = {g for g, rx in LOCAL_ROUTES.items() if rx.search(text)}
    groups |= router.intents(text, groups)          # "web" / "wiki"
    sticky = set(state.real.get("local_groups", []))
    state.real["local_groups"] = sorted(groups)
    return groups | sticky


def _claude_trace(message: Any) -> dict:
    """An assistant message in the common chat format, for the training log."""
    text = " ".join(b.text for b in message.content if b.type == "text").strip()
    calls = [{"function": {"name": b.name, "arguments": b.input}} for b in message.content if b.type == "tool_use"]
    out: dict[str, Any] = {"role": "assistant", "content": text}
    if calls:
        out["tool_calls"] = calls
    return out


def run_mission(state: AgentState, user_text: str, effort: str = "medium", web: bool = False,
                account: Any = None, market: Any = None, brain: str = "claude",
                trade_session: bool = False, world: str = "real", language: str = "auto") -> Iterator[dict[str, Any]]:
    """Run one mission and yield UI events as the agent works.

    brain: "claude" (Claude API) or "local" (a free model running in Ollama on this computer).
    world: "real" (OpenStreetMap around the user) or "game" (the Lalaville town).
    Lala also gets the map tools, his memory and, when a paper account is given, the trading tools.
    """
    lean = brain == "local"
    online = netguard.allowed()
    if not lean and not online:
        yield {"type": "error", "text": "The internet is switched off, and the Claude brain runs online. Switch "
                                        "Brain to 🏠 Free local, or tick 🌐 Allow internet."}
        return
    persona = PERSONALITIES[state.personality]
    asked = user_text
    groups = local_groups(state, user_text) if lean else set()
    use = (lambda g: not lean or g in groups)
    tools: list[Any] = [t for t in make_tools(state) if not lean or (t.name in LEAN_KEEP and use("math"))]
    system = f"{persona['style']}\n\n{LOCAL_INSTRUCTIONS if lean else SHARED_INSTRUCTIONS}"
    notes: list[str] = []
    library = ""
    lookups: list[dict[str, Any]] = []
    mem, shared = person_memory(state.player_id), shared_memory()
    is_lala = state.personality == "lala"
    with_trading = is_lala and account is not None and (trade_session or not lean or TRADING_WORDS.search(user_text))
    if is_lala:
        notes, state.city.notes = state.city.notes, []
        if world == "real":
            if use("map") and online:            # real places, routes and prices are online services
                tools += make_real_tools(state, state.emit)
                system += f"\n\n{REAL_INSTRUCTIONS}"
            where = state.real.get("label")
            where = f"[The user is at {where}.]" if where else "[The user's location is unknown.]"
        else:
            if use("map"):
                tools += make_city_tools(state.city, state.emit)
                system += f"\n\n{CITY_INSTRUCTIONS}"
            where = f"[You are at {state.city.snapshot()['where']} in Lalaville.]"
        if use("memory") or with_trading:
            tools += make_memory_tools(mem, state.emit, trading=bool(with_trading), shared=shared)
            if state.player_id:
                tools.append(make_name_tool(state))
        if images.backend() != "off" and use("image") and (netguard.pictures_allowed() or images.local_running()):
            tools += images.make_image_tools(state.emit)
            if lean and PICTURE_ASK.search(user_text):   # small models sometimes describe the picture in words instead
                system += ("\n\nThe user is asking you to make a picture. Call create_image now with a rich description; "
                           "don't describe the picture in words instead of making it.")
        if use("file"):                            # Word / PDF / PowerPoint / video files, made offline
            tools += documents.make_file_tools(state, state.emit)
        if wiki.status()["available"] and (use("wiki") or use("web")):
            tools += wiki.make_wiki_tools(state.emit)
        if lean and online and use("web"):          # free web search for the local brain (Claude has its own)
            import websearch
            tools += websearch.make_web_tools(state.emit)
        library = knowledge.prompt_block()
        if library:
            # the local brain always gets the search tool (any question might be in the files), the rest on demand
            lib_tools = knowledge.make_knowledge_tools(state.emit)
            tools += lib_tools if use("files") else [t for t in lib_tools if t.name == "search_my_files"]
            system += f"\n\n{library}"
        if vault.unlocked():
            if lean:     # vault passages only ever go to the local brain on this computer
                tools += vault.make_vault_tools(state.emit)
                system += f"\n\n{vault.prompt_block()}"
            else:
                system += f"\n\n{VAULT_CLAUDE_NOTE}"
        user_text = "".join(f"[{n}]\n" for n in notes) + f"{where}\n{user_text}"
        if lean:
            # the router: do the obvious lookups now, so the small model answers from facts instead of guessing
            context, lookups, _ = router.prefetch(asked, groups, bool(library), vault_on=vault.unlocked())
            if context:
                user_text = f"{context}\n\n[The user's message:]\n{user_text}"
    if with_trading:
        from trading import TRADING_INSTRUCTIONS, make_trading_tools, now_et

        tools += make_trading_tools(account, market, state.emit)
        system += f"\n\n{TRADING_INSTRUCTIONS}"
        if shared.trading_block():
            system += f"\n\n{shared.trading_block()}"
        user_text = f"[{now_et():%A %d %B %Y, %H:%M} US/Eastern]\n{user_text}"
    if is_lala:
        adult = profiles.get_adult(state.player_id) if state.player_id else None
        system += f"\n\n{ADULT_TOPICS if adult is True else UNDER_18 if adult is False else AGE_UNKNOWN}"
    name = profiles.get_name(state.player_id) if state.player_id else None
    if is_lala and name:
        system += (f"\n\nThe user wants you to call them {name}. Use the name naturally (greetings, "
                   "encouragement, now and then), not in every sentence.")
    if is_lala and mem.prompt_block():
        system += f"\n\n{mem.prompt_block()}"
    system += f"\n\n{HONEST_SOURCES}"
    system += f"\n\n{language_block(language)}"
    if not online:
        system += f"\n\n{OFFLINE}"
    elif not lean:
        tools.append({"type": "web_search_20260209", "name": "web_search", "max_uses": 5})

    state.missions += 1
    trace: list[dict[str, Any]] = []
    yield {"type": "start", "max_steps": MAX_STEPS}
    yield from lookups   # the router's lookups, shown as tool steps

    if lean:
        from local_brain import LocalBrainError, current_model, run_local

        try:
            yield from run_local(state, system, tools, user_text, MAX_STEPS, trace)
            if state.cancel.is_set():
                state.pending.clear()
                yield {"type": "stopped"}
                return
        except LocalBrainError as err:
            state.city.notes[:0] = notes
            state.missions -= 1
            state.pending.clear()
            yield {"type": "error", "text": str(err)}
            return
        model_name = f"ollama/{current_model()}"
    else:
        start_len = len(state.history)
        state.history.append({"role": "user", "content": user_text})
        trace.append({"role": "user", "content": user_text})
        try:
            runner = client().beta.messages.tool_runner(
                model=MODEL,
                max_tokens=16000,
                system=system,
                thinking={"type": "adaptive", "display": "summarized"},
                output_config={"effort": effort},
                # If a safety classifier declines, the server retries on a fallback model.
                betas=["server-side-fallback-2026-07-01"],
                fallbacks="default",
                tools=tools,
                messages=list(state.history),
                max_iterations=MAX_STEPS,
            )
            step = 0
            for message in runner:
                if state.cancel.is_set():
                    break  # Stop pressed while Claude was answering: drop this reply
                step += 1
                yield {"type": "energy", "step": step, "max_steps": MAX_STEPS}
                state.history.append(message.to_param())
                trace.append(_claude_trace(message))
                yield from _blocks_to_events(message)

                if message.stop_reason == "refusal":
                    yield {"type": "say", "text": "Hmm, that's a mission I can't take on. Try another one?"}
                    break

                if state.cancel.is_set():
                    # Stopped before the tools ran: answer each tool call so the conversation stays valid
                    calls = [b for b in message.content if b.type == "tool_use"]
                    if calls:
                        state.history.append({"role": "user", "content": [
                            {"type": "tool_result", "tool_use_id": b.id, "content": "Stopped by the user.",
                             "is_error": True} for b in calls]})
                    break
                # Run the tools Claude asked for (the runner caches and reuses this response).
                results = runner.generate_tool_call_response() if message.stop_reason == "tool_use" else None
                yield from state.pending
                state.pending.clear()
                if results:
                    state.history.append(results)
                    names = {b.id: b.name for b in message.content if b.type == "tool_use"}
                    for r in results["content"]:
                        if isinstance(r, dict) and r.get("type") == "tool_result":
                            content = r.get("content")
                            if isinstance(content, list):
                                content = " ".join(c.get("text", "") for c in content if isinstance(c, dict))
                            trace.append({"role": "tool", "tool_name": names.get(r["tool_use_id"], ""),
                                          "content": content if isinstance(content, str) else json.dumps(content)})
                            yield {"type": "tool_result", "id": r["tool_use_id"], "result": content,
                                   "error": bool(r.get("is_error"))}
            else:
                if step >= MAX_STEPS and state.history and state.history[-1]["role"] == "user":
                    yield {"type": "say", "text": "*yawns* ...out of energy for this mission! Ask me to keep going."}
            if state.cancel.is_set():
                state.pending.clear()
                yield {"type": "stopped"}
                return
        except (anthropic.APIError, TypeError) as err:
            # The SDK raises TypeError when no API key is configured at all; anything else is a real bug.
            if isinstance(err, TypeError) and "authentication" not in str(err).lower():
                raise
            # Roll the conversation back so a failed mission leaves no half-finished turn behind.
            del state.history[start_len:]
            state.city.notes[:0] = notes  # tell Lala next time instead
            state.missions -= 1
            state.pending.clear()
            if isinstance(err, (anthropic.AuthenticationError, TypeError)):
                text = ("No valid API key. Set ANTHROPIC_API_KEY and restart the server, "
                        "or switch the Brain to the free local model.")
            elif isinstance(err, anthropic.RateLimitError):
                text = "Rate limited - give me a moment and try again."
            elif isinstance(err, anthropic.APIStatusError):
                text = f"API error {err.status_code}: {err.message}"
            elif isinstance(err, anthropic.APIConnectionError):
                text = "Couldn't reach the Claude API. Check your connection."
            else:
                text = f"Something went wrong: {err}"
            yield {"type": "error", "text": text}
            return
        model_name = MODEL

    state.gain_xp(10)
    yield from state.pending
    state.pending.clear()
    if any(e.get("name") == "search_my_vault" for e in lookups) or any(
            m.get("tool_name") == "search_my_vault" or "search_my_vault" in json.dumps(m.get("tool_calls", ""))
            for m in trace):
        state.vault_used = True       # private: this turn stays out of the training log
    elif is_lala:
        turn_id = mem.log_turn({"brain": brain, "model": model_name, "system": system,
                                "tools": [t.name for t in tools if not isinstance(t, dict)], "messages": trace})
        yield {"type": "turn", "id": turn_id}
    yield {"type": "done", **state.stats()}
