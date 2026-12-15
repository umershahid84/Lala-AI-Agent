"""Lala's long-term memory: how he keeps getting better without retraining a model.

* Facts      - things about the user that Lala saves with the `remember` tool
               ("prefers walking", "is vegetarian").            (per person)
* Lessons    - what the user taught him with a thumbs-down and a note
               ("also tell me the walking time").               (per person)
* Trading    - lessons Lala writes himself when he reviews each month's results.
               (shared: there is one paper account)

All of it is added to his instructions before every conversation, so the
next answer is better than the last, with Claude or with a free local model.

Every finished turn is also logged to data/training/conversations.jsonl in the
common chat format (system / user / assistant with tool_calls / tool), together
with the user's rating. That is ready-made data for fine-tuning a local model
later (see export_training.py and the README).
"""

from __future__ import annotations

import json

import textio
import threading
import uuid
from datetime import datetime
from typing import Any

from anthropic import beta_tool

from market import DATA_DIR

MEMORY_FILE = DATA_DIR / "lala_memory.json"      # shared: trading lessons
PEOPLE_DIR = DATA_DIR / "people"                  # one memory file per person
TRAINING_DIR = DATA_DIR / "training"
LIMITS = {"facts": 40, "lessons": 30, "trading": 20}


class Memory:
    def __init__(self, path=MEMORY_FILE) -> None:
        self.path = path
        self.lock = threading.RLock()
        try:
            self.data = json.loads(textio.read_text(path))
        except (OSError, ValueError):
            self.data = {}
        for kind in LIMITS:
            self.data.setdefault(kind, [])
        self.data.setdefault("ratings", {"up": 0, "down": 0})

    def save(self) -> None:
        with self.lock:
            self.path.parent.mkdir(parents=True, exist_ok=True)
            tmp = self.path.with_suffix(".tmp")
            textio.write_text(tmp, json.dumps(self.data, indent=1, ensure_ascii=False))
            tmp.replace(self.path)

    def add(self, kind: str, text: str, source: str = "lala") -> dict:
        text = " ".join(text.split())[:300]
        with self.lock:
            items = self.data[kind]
            if any(i["text"].lower() == text.lower() for i in items):
                return items[-1]
            item = {"text": text, "time": datetime.now().isoformat(timespec="minutes"), "source": source}
            items.append(item)
            del items[:-LIMITS[kind]]
            self.save()
            return item

    def remove(self, kind: str, index: int) -> None:
        with self.lock:
            del self.data[kind][index]
            self.save()

    def view(self) -> dict:
        return {k: self.data[k] for k in (*LIMITS, "ratings")}

    # -- prompt blocks ------------------------------------------------------
    def prompt_block(self) -> str:
        parts = []
        if self.data["facts"]:
            parts.append("Things you know about the user (use them naturally):\n" +
                         "\n".join(f"- {f['text']}" for f in self.data["facts"]))
        if self.data["lessons"]:
            parts.append("Lessons from the user's feedback on your past answers (always follow them):\n" +
                         "\n".join(f"- {f['text']}" for f in self.data["lessons"]))
        if not parts:
            return ""
        return "## Your long-term memory\n" + "\n\n".join(parts)

    def trading_block(self) -> str:
        if not self.data["trading"]:
            return ""
        return ("Your trading lessons from past months (apply them):\n" +
                "\n".join(f"- {f['text']}" for f in self.data["trading"]))

    # -- feedback & training log -------------------------------------------
    def log_turn(self, record: dict) -> str:
        turn_id = uuid.uuid4().hex[:12]
        record = {"id": turn_id, "time": datetime.now().isoformat(timespec="seconds"), "rating": None, **record}
        with self.lock:
            TRAINING_DIR.mkdir(parents=True, exist_ok=True)
            with open(TRAINING_DIR / "conversations.jsonl", "a", encoding="utf-8") as f:
                f.write(json.dumps(record, ensure_ascii=False) + "\n")
        return turn_id

    def rate(self, turn_id: str, rating: str, comment: str = "") -> str | None:
        """Store a 👍/👎 on a logged turn. A 👎 with a note becomes a lesson Lala follows from now on."""
        path = TRAINING_DIR / "ratings.jsonl"
        with self.lock:
            TRAINING_DIR.mkdir(parents=True, exist_ok=True)
            with open(path, "a", encoding="utf-8") as f:
                f.write(json.dumps({"id": turn_id, "rating": rating, "comment": comment,
                                    "time": datetime.now().isoformat(timespec="seconds")}) + "\n")
            self.data["ratings"][rating] = self.data["ratings"].get(rating, 0) + 1
            self.save()
        comment = comment.strip()
        if comment:
            prefix = "" if rating == "down" else "The user liked: "
            return self.add("lessons", prefix + comment, source="feedback")["text"]
        return None


_people: dict[str, Memory] = {}
_shared: Memory | None = None
_cache_lock = threading.Lock()


def shared_memory() -> Memory:
    global _shared
    with _cache_lock:
        if _shared is None:
            _shared = Memory(MEMORY_FILE)
        return _shared


def person_memory(player_id: str) -> Memory:
    """Facts and feedback lessons for one person (falls back to the shared file without an id)."""
    if not player_id:
        return shared_memory()
    with _cache_lock:
        if player_id not in _people:
            _people[player_id] = Memory(PEOPLE_DIR / f"{player_id}.json")
        return _people[player_id]


def memory_view(player_id: str) -> dict:
    person, shared = person_memory(player_id), shared_memory()
    return {"facts": person.data["facts"], "lessons": person.data["lessons"], "trading": shared.data["trading"],
            "ratings": person.data["ratings"]}


def make_memory_tools(memory: Memory, emit, trading: bool = False, shared: Memory | None = None) -> list[Any]:
    @beta_tool
    def remember(fact: str) -> str:
        """Save a lasting fact about the user or their preferences to your long-term memory, e.g.
        "prefers walking to driving" or "is vegetarian". Use it when they tell you something worth keeping.

        Args:
            fact: One short sentence.
        """
        item = memory.add("facts", fact)
        emit({"type": "memory", "kind": "facts", "text": item["text"]})
        return "Saved to long-term memory."

    tools = [remember]
    if trading:
        @beta_tool
        def write_trading_lesson(lesson: str) -> str:
            """Save a trading lesson for future months (e.g. "cut losing options faster: two lost >50%").

            Args:
                lesson: One short, specific, actionable sentence.
            """
            item = (shared or memory).add("trading", lesson)
            emit({"type": "memory", "kind": "trading", "text": item["text"]})
            return "Trading lesson saved."

        tools.append(write_trading_lesson)
    return tools


def forget_person(player_id: str) -> None:
    """Delete one person's memory file (facts and feedback lessons)."""
    with _cache_lock:
        _people.pop(player_id, None)
    try:
        (PEOPLE_DIR / f"{player_id}.json").unlink()
    except OSError:
        pass
