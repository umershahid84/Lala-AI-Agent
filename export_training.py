"""Export Lala's conversations as a fine-tuning dataset.

    python export_training.py            # only conversations you rated 👍
    python export_training.py --all      # every conversation except the ones rated 👎

Reads data/training/conversations.jsonl + ratings.jsonl and writes
data/training/finetune.jsonl: one JSON object per line with
    {"messages": [system, user, assistant (with tool_calls), tool, ..., assistant],
     "tools": [...function schemas...]}
the common chat format that open-model fine-tuning tools (e.g. Unsloth, Axolotl,
Hugging Face TRL) accept. See the README for how to fine-tune and load the result in Ollama.
"""

from __future__ import annotations

import json
import sys

from market import DATA_DIR

TRAINING = DATA_DIR / "training"


def tool_schemas() -> dict[str, dict]:
    """Build every tool's JSON schema straight from the code, so the dataset matches the app."""
    from agent import AgentState, make_tools
    from city import make_city_tools
    from memory import Memory, make_memory_tools
    from trading import make_trading_tools

    state = AgentState()
    tools = make_tools(state) + make_city_tools(state.city, state.emit) + \
        make_memory_tools(Memory(), state.emit, trading=True) + make_trading_tools(None, None, state.emit)
    out = {}
    for t in tools:
        d = t.to_dict()
        out[d["name"]] = {"type": "function", "function": {"name": d["name"], "description": d.get("description", ""),
                                                            "parameters": d["input_schema"]}}
    return out


def main() -> None:
    keep_unrated = "--all" in sys.argv
    convo_path = TRAINING / "conversations.jsonl"
    if not convo_path.exists():
        print("No conversations logged yet. Chat with Lala first!")
        return
    ratings: dict[str, str] = {}
    if (TRAINING / "ratings.jsonl").exists():
        for line in (TRAINING / "ratings.jsonl").read_text(encoding="utf-8").splitlines():
            r = json.loads(line)
            ratings[r["id"]] = r["rating"]  # the latest rating wins
    schemas = tool_schemas()
    written = skipped = 0
    with open(TRAINING / "finetune.jsonl", "w", encoding="utf-8") as out:
        for line in convo_path.read_text(encoding="utf-8").splitlines():
            rec = json.loads(line)
            rating = ratings.get(rec["id"])
            if rating == "down" or (rating != "up" and not keep_unrated):
                skipped += 1
                continue
            messages, call_no = [{"role": "system", "content": rec["system"]}], 0
            pending: list[str] = []
            for m in rec["messages"]:
                if m["role"] == "assistant" and m.get("tool_calls"):
                    calls = []
                    for c in m["tool_calls"]:
                        call_no += 1
                        cid = f"call_{call_no}"
                        pending.append(cid)
                        args = c["function"].get("arguments", {})
                        calls.append({"id": cid, "type": "function", "function": {
                            "name": c["function"]["name"],
                            "arguments": args if isinstance(args, str) else json.dumps(args, ensure_ascii=False)}})
                    messages.append({"role": "assistant", "content": m.get("content", ""), "tool_calls": calls})
                elif m["role"] == "tool":
                    messages.append({"role": "tool", "tool_call_id": pending.pop(0) if pending else "",
                                     "name": m.get("tool_name", ""), "content": m.get("content", "")})
                else:
                    messages.append({"role": m["role"], "content": m.get("content", "")})
            tools = [schemas[n] for n in rec.get("tools", []) if n in schemas]
            out.write(json.dumps({"messages": messages, "tools": tools}, ensure_ascii=False) + "\n")
            written += 1
    print(f"Wrote {written} conversation(s) to {TRAINING / 'finetune.jsonl'} (skipped {skipped}).")


if __name__ == "__main__":
    main()
