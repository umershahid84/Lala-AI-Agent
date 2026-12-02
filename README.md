# 🤖 AgentPlay — your own playful AI agent (Python)

An autonomous AI agent with a game-like web UI. Give it a **mission** and watch it
plan a quest, use tools, change its facial expression, roll dice, do maths, take notes,
award you badges, and level up — all on its own.

Built with the official [Anthropic Python SDK](https://github.com/anthropics/anthropic-sdk-python)
(Claude Opus 5.5) and FastAPI, with a hand-made HTML/CSS/JS front end (no build step).

## Quick start

```bash
cd ai-agent
python -m venv .venv && source .venv/bin/activate    # Windows: .venv\Scripts\activate
pip install -r requirements.txt
export ANTHROPIC_API_KEY=sk-ant-...                  # Windows: set ANTHROPIC_API_KEY=...
python app.py
```

Open <http://localhost:8000> and launch a mission.

## What you can play with

| In the UI | What it does |
|---|---|
| **Buddy** | Pick a personality: Bolt the robot, Captain Byte the pirate, Merlin.exe the wizard, Professor Hoot the owl |
| **Brain power** | How hard the agent thinks (`effort`: quick → max focus) |
| **🌐 Internet** | Lets the agent use Claude's web search tool |
| **⚡ Energy** | Max 12 agent steps per mission; it gets sleepy when it runs out |
| **⭐ XP / levels / 🏅 badges** | Earned when the agent completes quest steps or awards you a badge |
| **💭 Thought bubbles** | Tap to peek at a summary of the agent's reasoning |
| **🗺️ Quest log / 📒 Notepad** | The agent's live plan and its saved notes |

## How it works

```
browser ──POST /api/mission──▶ app.py ──▶ agent.run_mission()
   ▲                                         │  client.beta.messages.tool_runner(...)
   └──── server-sent events (JSON) ◀─────────┘  Claude picks tools → Python runs them → repeat
```

* `agent.py` — personalities, the system prompt, and the tools (each a plain Python
  function with `@beta_tool`). The SDK's **tool runner** drives the autonomous loop: Claude
  decides which tools to call, the runner executes them and sends results back until Claude is done.
  Each step becomes a small JSON event (`thought`, `tool_call`, `mood`, `plan`, `badge`, …).
* `app.py` — FastAPI server: streams those events to the browser and keeps per-player state in memory.
* `static/` — the UI: animated SVG face, confetti, dice, typewriter replies.

## Add your own tool (the fun part)

Inside `make_tools()` in `agent.py`, write a function and add it to the returned list:

```python
@beta_tool
def tell_joke(topic: str) -> str:
    """Fetch a joke about a topic.

    Args:
        topic: What the joke should be about.
    """
    state.emit({"type": "say", "text": "🥁 Ba-dum-tss!"})   # optional UI event
    return random.choice(MY_JOKES)
```

The docstring becomes the tool description Claude reads, and the type hints become its schema.
Optionally add an icon for it in `TOOL_ICONS` in `static/app.js`.

## Notes

* Costs: each mission makes a few Claude API calls (more with web search or higher brain power).
* State lives in memory: restarting the server resets everyone's progress.
* Safety: `calculate` parses arithmetic with `ast`, never `eval`. If Claude's safety
  classifiers decline a request, server-side fallbacks retry it on a fallback model.
