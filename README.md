# 🤖 AgentPlay — meet Lala, your own playful AI agent (Python)

An autonomous AI agent with a game-like web UI. **Lala** is your personal assistant: ask her anything
or give her an errand, and watch her plan, use tools, change her facial expression, do maths, take notes,
search the web, award you badges and level up — all on her own.

Lala lives in **Lalaville**, a little animated town on screen. She strolls around the streets, and when
you ask something like *"find me the cheapest milk in town"*, she checks every store's prices for today,
puts price tags on the map, and offers driving directions. **You decide**: tap **Let's go** and she drives
there in her pink car, or **Cancel** and she stays put.

Lala also runs a **$1,000-a-month paper trading account** with real Robinhood prices: she buys and
sells stocks and options by herself, and the trading desk shows the month's progress and the whole year.

Built with the official [Anthropic Python SDK](https://github.com/anthropics/anthropic-sdk-python)
(Claude Opus 5.5) and FastAPI, with a hand-made HTML/CSS/JS front end (no build step).

## Quick start

```bash
git clone https://github.com/umershahid84/Lala-AI-Agent.git
cd Lala-AI-Agent
python -m venv .venv && source .venv/bin/activate    # Windows: .venv\Scripts\activate
pip install -r requirements.txt
export ANTHROPIC_API_KEY=sk-ant-...                  # Windows: set ANTHROPIC_API_KEY=...
python app.py
```

Open <http://localhost:8000> and launch a mission, or open **📈 Lala's trading desk**.

Without Robinhood configured, the trading desk uses a clearly labelled **simulated market**,
so you can try everything right away.

## 🏙️ Lalaville

| | |
|---|---|
| **The town** | A street grid (North/Main/Park/South Street × Oak/Maple/Cedar/Birch/Elm Avenue) with 23 places: 4 grocery stores at different price levels, a superstore, convenience store, gas station, pharmacy, bakery, café, pet shop, hardware, electronics, deli, pizza, and more |
| **Prices** | ~55 products. Each store has its own price level, prices move a little every day, each store has a 🔥 daily deal (20% off), and things sometimes sell out |
| **Hours** | Stores open and close by your computer's clock; closed stores are greyed out on the map, and night falls on the town in the evening |
| **Lala's town tools** | `find_cheapest`, `find_places`, `store_details`, `propose_trip`, `where_am_i` |
| **Directions** | Shortest route along the streets with turn-by-turn steps ("Turn left onto Cedar Avenue and drive 0.85 mi"), distance and drive/walk time |
| **Your decision** | Lala only proposes a trip. **Let's go** animates the drive (or walk) and moves her there; **Cancel** keeps her where she is. Either way she's told what you chose with your next message |
| **Map** | Hover a building for hours and deals; click one to ask Lala about it. "Hide town" collapses the map |
| **City life** | Traffic lights at all 20 intersections cycle green → yellow → all-red, offset so they don't all switch together. Cars, taxis, buses and a police car (flashing lights) stop at the stop line on red, queue behind each other, show brake lights, turn at intersections and drive in and out of town. Pedestrians walk the sidewalks from shop to shop, wait at the kerb and cross on the zebra crossings when their light is green, some walking a dog. Ducks paddle on the park pond |
| **Day & night** | Follows your computer's clock: in the evening the town darkens, street lamps glow, windows light up and cars turn their headlights on |
| **Lala in traffic** | Lala obeys the lights too and other cars won't drive through her; the trip card narrates the drive ("🚦 Waiting at a red light… 0.85 mi to go") |

Lalaville's stores and prices are simulated, so they aren't real-world prices. They all live in `city.py`
(`PLACES`, `PRODUCTS`, `price_for()`), so they could be swapped for real data later (your location,
a grocery-price API, real maps) without changing the tools or the UI. For real-world questions Lala
uses web search (the 🌐 Internet switch, on by default).

## 📈 Lala's paper trading account

| Rule | How it works |
|---|---|
| **$1,000 every month** | Each calendar month (US Eastern) starts with $1,000 of paper cash |
| **Month-end reset** | When a new month starts, open positions are closed at their last price, the month is archived, and the account resets to $1,000 |
| **Year in review** | Total invested = $1,000 × months traded (a full year = $12,000); total P&L = sum of the monthly results, with a month-by-month chart and table |
| **Stocks** | Bought by dollar amount (fractional shares) at the ask, sold at the bid |
| **Options** | Long calls/puts only, at most $500 of premium at a time; expired contracts settle at intrinsic value |
| **Auto-trading** | Toggle it on the desk: Lala runs a session on her own every 30 min / hour / 2 hours / day while the market is open. Off by default because each session costs a few Claude API calls |
| **Trade now** | "Let Lala trade now" runs a session you can watch live in the chat |

Everything is saved in `data/lala_ledger.json` (git-ignored), so it survives restarts.

### Connecting your Robinhood MCP (live prices)

```bash
export ROBINHOOD_MCP_URL=https://...your Robinhood MCP server URL...
# optional: export ROBINHOOD_MCP_TOKEN=...   (if you have a bearer token)
python market.py      # one-time check: opens the Robinhood login in your browser, then prints quotes
python app.py
```

Without a token, the app logs in with OAuth: it opens Robinhood's login page and catches the
redirect on `http://localhost:8765/callback`, then keeps the tokens in `data/robinhood_oauth.json`.
(A connector you linked in claude.ai belongs to claude.ai, so this app logs in separately.)

> **🔒 Paper trading only — no real orders, ever.** `market.py` can call only Robinhood's read-only
> tools (`get_equity_quotes`, `get_option_chains`, `get_option_instruments`, `get_option_quotes`,
> `search`). Order tools such as `place_equity_order` / `place_option_order` are blocked in code.
> Every "trade" is filled in the local paper ledger at the live bid/ask. This is a learning toy,
> not financial advice.

## What you can play with

| In the UI | What it does |
|---|---|
| **Buddy** | Lala (assistant + trader), or for fun: Bolt the robot, Captain Byte the pirate, Merlin.exe the wizard, Professor Hoot the owl |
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
* `city.py` — Lalaville: places, products, daily prices, route finding, directions, and Lala's town tools.
* `trading.py` — the paper account (fills, monthly reset, yearly roll-up) and Lala's trading tools
  (`get_account`, `get_stock_quotes`, `find_options`, `buy_stock`, `sell_stock`, `buy_option`,
  `sell_option`, `write_journal`, `get_year_report`).
* `market.py` — market data: Robinhood over MCP (read-only), or the simulated market.
* `app.py` — FastAPI server: streams events to the browser, serves the trading desk API, and runs a
  background scheduler (month rollover, price refreshes, automatic trading sessions).
* `static/` — the UI: animated SVG face, confetti, dice, typewriter replies, the Lalaville map
  (`city.js`: canvas town, traffic, Lala walking/driving, price tags, trip cards), trading desk and charts.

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
* Chat state (XP, badges, conversation) lives in memory; the trading account is saved to disk.
* Market holidays aren't special-cased: on a holiday Lala just sees stale prices.
* Keep the server running for auto-trading: it only trades while `python app.py` is up.
* Safety: `calculate` parses arithmetic with `ast`, never `eval`. If Claude's safety
  classifiers decline a request, server-side fallbacks retry it on a fallback model.
