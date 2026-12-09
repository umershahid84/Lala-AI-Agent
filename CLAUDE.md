# Lala AI Agent

This is the permanent home of the project (moved from the `ai-agent/` folder of the Website repo).

- **Always commit and push to `main`.** No feature branches, no pull requests, unless the owner asks.
- Run locally: `pip install -r requirements.txt`, set `ANTHROPIC_API_KEY` (optional when using the local Ollama brain), then `python app.py` and open http://localhost:8000. The owner runs it on **Windows** (PowerShell): docs and instructions should give PowerShell commands (`.\.venv\Scripts\Activate.ps1`, `$env:` / `setx`, backslash paths), see the README's "🪟 Windows: step by step" section.
- Code map: `agent.py` (Lala, tools, agent loop for both brains), `local_brain.py` (free local model via Ollama),
  `memory.py` (long-term memory per person, feedback, training log), `knowledge.py` (Lala's library: your files in `data/knowledge/`, indexed and searched), `images.py` (picture making: local Stable Diffusion or Pollinations), `documents.py` (Word/PDF/PowerPoint/video files Lala makes, kept in `data/files/`), `wiki.py` (offline Wikipedia from a Kiwix .zim in `data/wikipedia/`), `websearch.py` (free DuckDuckGo search), `router.py` (does the lookups before the free brain answers), `netguard.py` (the 🌐 Allow internet switch), `tts.py` (Lala's online voice for languages the browser has no voice for, via edge-tts), `profiles.py` (users and their names), `export_training.py` (fine-tuning dataset),
  `realworld.py` (real map: OpenStreetMap places, OSRM routes, Open Prices), `city.py` (Lalaville game town), `trading.py` (paper account), `market.py` (Robinhood MCP read-only / simulated market),
  `app.py` (FastAPI server + scheduler), `static/` (UI; `city.js` simulates the town (and draws the 2D fallback), `city3d.js` draws it in 3D with three.js, `voice.js` the greeting/names/speech, `real.js` the real map (MapLibre), `real3d.js` the 3D people/cars/Lala on it, `models3d.js` the shared low-poly models, `avatar3d.js` the animated 3D Lala in the left panel: `window.lalaAvatar`, `avatar-model.js` loads a user's own character from `static/avatar/` (MakeHuman FBX etc.), `library.js` the 📚 library panel / 📎 uploads, `stage.js` moves the 3D Lala big to the middle for the welcome and voice conversations).
- Everything that goes online must check `netguard.allowed()` (the 🌐 Allow internet switch) and refuse with `netguard.off_message(...)` when it's off.
- Never invent prices: real prices only come from Open Prices or web search; otherwise say it's general knowledge.
- The app is called **Agent Lala** (never "AgentPlay"). Lala is a guy: always he/him in UI text, docs and prompts.
- Trading is paper-only: `market.py` must never call Robinhood order tools (see `ALLOWED_TOOLS`).
- `data/` holds the local ledger, OAuth tokens, Lala's memory, the training log, the user's library files (`knowledge/`) and generated pictures (`images/`); it is git-ignored, never commit it.
