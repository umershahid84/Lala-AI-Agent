# 🧢 Agent Lala — your own playful AI assistant (Python)

An autonomous AI agent with a game-like web UI. **Lala** is your personal assistant: ask him anything
or give him an errand, and watch him plan, use tools, change his facial expression, do maths, take notes,
search the web, award you badges and level up — all on his own.

Lala lives in **Lalaville**, a little animated town on screen. He strolls around the streets, and when
you ask something like *"find me the cheapest milk in town"*, he checks every store's prices for today,
puts price tags on the map, and offers driving directions. **You decide**: tap **Let's go** and he drives
there in his pink car, or **Cancel** and he stays put.

Lala also runs a **$1,000-a-month paper trading account** with real Robinhood prices: he buys and
sells stocks and options by himself, and the trading desk shows the month's progress and the whole year.

Built with the official [Anthropic Python SDK](https://github.com/anthropics/anthropic-sdk-python)
(Claude Opus 5.5) and FastAPI, with a hand-made HTML/CSS/JS front end (no build step).

## Quick start

**Windows (PowerShell):** see [🪟 Windows: step by step](#-windows-step-by-step) below for the full walkthrough.

```powershell
git clone https://github.com/umershahid84/Lala-AI-Agent.git
cd Lala-AI-Agent
py -m venv .venv          # if 'py' isn't found: python -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install -r requirements.txt
$env:ANTHROPIC_API_KEY = "sk-ant-..."     # optional: only for the Claude brain
python app.py
```

**macOS / Linux:**

```bash
git clone https://github.com/umershahid84/Lala-AI-Agent.git
cd Lala-AI-Agent
python3 -m venv .venv && source .venv/bin/activate
pip install -r requirements.txt
export ANTHROPIC_API_KEY=sk-ant-...      # optional: only for the Claude brain
python app.py
```

Open <http://localhost:8000> and launch a mission, or open **📈 Lala's trading desk**.

Without Robinhood configured, the trading desk uses a clearly labelled **simulated market**,
so you can try everything right away.

## 🪟 Windows: step by step

All commands below are for **PowerShell** (Start menu → type `PowerShell` → **Windows PowerShell**).

### 1. Install once

1. **Python 3.11 or newer** from [python.org/downloads](https://www.python.org/downloads/). In the installer, tick
   **"Add python.exe to PATH"**. (Offline Wikipedia needs 3.11+. Check with `py --version`.)
2. **Git for Windows** from [git-scm.com](https://git-scm.com/download/win) (the default options are fine).
3. **Ollama** from [ollama.com/download](https://ollama.com/download), for the free local brain, then pull a model,
   e.g. `ollama pull qwen3.5:4b` (see [🧠 Two brains](#-two-brains-and-a-lala-who-keeps-learning)).

### 2. Get Lala and set him up (once)

```powershell
cd $HOME\Downloads
git clone https://github.com/umershahid84/Lala-AI-Agent.git
cd Lala-AI-Agent
py -m venv .venv          # if 'py' isn't found: python -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install -r requirements.txt
```

If `Activate.ps1` says *"running scripts is disabled on this system"*, allow scripts for your own user once, then
try again:

```powershell
Set-ExecutionPolicy -Scope CurrentUser RemoteSigned
```

When the virtual environment is on, the prompt starts with `(.venv)`. Leave it with `deactivate`.

### 3. Start Lala (every time)

```powershell
cd $HOME\Downloads\Lala-AI-Agent
.\.venv\Scripts\Activate.ps1
python app.py
```

Then open <http://localhost:8000>. Stop him with **Ctrl + C** in that window.

### 4. Update to the newest version

```powershell
cd $HOME\Downloads\Lala-AI-Agent
.\.venv\Scripts\Activate.ps1
git pull
pip install -r requirements.txt
python app.py
```

Run `pip install -r requirements.txt` after every update: new features sometimes need a new package.

### 5. Settings (environment variables)

Lala's settings are environment variables. In PowerShell there are two ways to set one:

| How | Lasts | Example |
|---|---|---|
| `$env:NAME = "value"` | only this PowerShell window, until you close it | `$env:LALA_LOCAL_MODEL = "lala"` |
| `setx NAME "value"` | permanently, for **new** windows (close this one and open a new one afterwards) | `setx LALA_LOCAL_MODEL "lala"` |

Check one with `echo $env:NAME`. Remove a permanent one with
`[Environment]::SetEnvironmentVariable("NAME", $null, "User")` and open a new window.

| Setting | What it does | Example |
|---|---|---|
| `ANTHROPIC_API_KEY` | your Claude API key (only for the ☁️ Claude brain) | `setx ANTHROPIC_API_KEY "sk-ant-..."` |
| `LALA_LOCAL_MODEL` | the Ollama model the free brain uses, if nothing is picked in the app's **Model** menu (easier) | `setx LALA_LOCAL_MODEL "lala"` |
| `POLLINATIONS_API_KEY` | free key for much better online pictures ([🎨 pictures](#-lala-makes-pictures)) | `setx POLLINATIONS_API_KEY "sk_..."` |
| `LALA_IMAGE_MODEL` | which online picture model to use (default `microsoft/mai-image-2.7`) | `setx LALA_IMAGE_MODEL "zimage"` |
| `LALA_WIKI_ZIM` | a Wikipedia `.zim` file somewhere else than `data\wikipedia\` | `setx LALA_WIKI_ZIM "D:\Wikipedia\wikipedia_en_all_nopic_2026-06.zim"` |
| `LALA_UNITS` | `km` for kilometres instead of miles | `setx LALA_UNITS "km"` |
| `ROBINHOOD_MCP_URL` | your Robinhood MCP server, for live market prices | `setx ROBINHOOD_MCP_URL "https://..."` |
| `LALA_VAULT_DROP` | a 🔒 vault drop folder somewhere else than `data\vault_drop\` | `setx LALA_VAULT_DROP "C:\Users\Admin\Documents\Vault Drop"` |
| `LALA_VAULT_AUTOLOCK` | minutes unused before the vault locks itself (default 30, `0` = never) | `setx LALA_VAULT_AUTOLOCK "15"` |

Keep keys private: never paste them into chats or into the project's files.

### 6. Where things are

All of Lala's own data lives in the project's `data\` folder (never uploaded to GitHub):

| Folder | What's in it |
|---|---|
| `data\knowledge\` | your 📚 library files (you can copy files straight in here) |
| `data\vault\` | the 🔒 vault: your documents and their index, **encrypted** |
| `data\vault_drop\` | the vault's drop folder: put files here to lock them into the vault |
| `data\wikipedia\` | the offline Wikipedia `.zim` file |
| `data\files\` | Word, PDF, PowerPoint and video files Lala made |
| `data\images\` | pictures Lala made |
| `data\training\` | conversations and ratings, for fine-tuning |

Open the folder in File Explorer with `explorer data`.

### 7. If something goes wrong

| Problem | Fix |
|---|---|
| `py` is "not recognized" but `python` works | Use `python` instead of `py` (e.g. `python -m venv .venv`): `py` is an optional launcher |
| `python` or `py` opens the Microsoft Store, or "not recognized" | Install Python from python.org with **Add python.exe to PATH** ticked, then open a new PowerShell window |
| `Activate.ps1 cannot be loaded … running scripts is disabled` | `Set-ExecutionPolicy -Scope CurrentUser RemoteSigned`, then activate again |
| `ModuleNotFoundError: No module named …` | The virtual environment isn't on, or packages are missing: `.\.venv\Scripts\Activate.ps1`, then `pip install -r requirements.txt` |
| `pip install` fails on `libzim` | Your Python is older than 3.11: install a newer Python, delete the `.venv` folder and redo step 2 |
| A setting made with `setx` isn't picked up | `setx` only affects **new** windows: close PowerShell, open a new one, start Lala again |
| `error while attempting to bind on address … 8000` | Lala is already running in another window: stop that one (Ctrl + C) or close it |
| The 🏠 Free local brain says Ollama isn't running | Start **Ollama** from the Start menu (its llama icon appears by the clock) |
| Lala answers very slowly | Run `ollama ps` while he answers: "100% CPU" means no graphics card is used; try a smaller model (`ollama pull qwen3.5:4b`) |

## 🧢 Lala in 3D (left panel)

**AI agent or hoodie:** by default Lala is a sleek AI agent: a smooth head and shoulders with glowing eyes,
light lines and a slowly turning orbit ring. He blinks, looks at your pointer, tilts his head, shows moods and
moves his glowing mouth when he talks. The small **🧢** button on the avatar switches to the blocky Lala in his
blue hoodie and cap (with arms and legs for waving and dancing), and **✨** switches back; your browser
remembers the choice.

Lala himself lives in the left panel as a fully animated 3D character: his eyes blink and follow your mouse
pointer, his eyebrows and cheeks move, and his mouth changes shape and moves when he talks.
- **Moods:** happy, excited (grin and sparkles), thinking (hand on chin and a thought bubble), confused (head
  tilt, shrug and a "?"), proud (hands on hips), sleepy (eyes shut, Zzz), mischievous (smirk), determined
  (fist up), sad (head down and a tear), surprised ("O" mouth and a "!"), silly (tongue out and a wink).
- **Moves:** wave, nod, head shake, jump and celebrate, shrug, thumbs-up, point, spin, happy dance, facepalm,
  searching with his hand over his eyes, a bow, giggles and stretches.
- **He reacts to what's happening:** waves when he greets you, thinks while he works, searches when he looks up
  stores, points at directions, celebrates badges, good trades and arrivals, dances when you tap 👍, puts a hand
  to his ear while listening, and shrugs when you press Stop. His face also follows the tone of what he says.
- Click him for a surprise.
- **Welcome:** when you pick your name, Lala appears big in the middle of the screen, greets you, says what he can
  do (also listed under him), then shrinks back to his place in the left panel. Click anywhere or **Let's start** to skip.
- **Voice conversation (🎤 talk mode):** he grows big. While you talk he's in the middle of the screen, face to face,
  listening; while he answers he moves to the left, still big, with his answer on the right. When talk mode ends he
  goes back to his normal size. (This needs the 3D Lala; without it the page works as before.)
- **Sounds:** his moves make little noises: a laugh when he giggles, a *boing* when he jumps, a beat when he
  dances, a whoosh when he spins, a "ta-da" when he celebrates, a "hel-lo" when he waves, and softer sounds
  for nods, shrugs, thumbs-up and more. They're made live by the browser (no sound files, works offline).
  **For a real person's laugh**, put a short laugh recording in `static\sounds\` named `laugh.mp3` (or `.m4a`,
  `.ogg`, `.wav`): your own (Windows' **Sound Recorder** app saves `.m4a`), or a free one such as the "man laughing"
  sounds on [Pixabay](https://pixabay.com/sound-effects/search/man%20laughing/). Lala uses it for his laugh
  instead of the synthesized one (long clips fade out after about 3 seconds). Refresh the page after adding it. Clicking
  him plays them at full volume, events (badges, 👍) softly, and his idle fidgets stay quiet. Untick
  **🔔 Sounds** under him to turn them off.

## 🧍 Your own 3D Lala (MakeHuman)

You can replace the blocky Lala with a realistic character you design in [MakeHuman](http://www.makehumancommunity.org)
(free, open source; what you export is yours to use, CC0):

1. **Design him:** in MakeHuman, set gender to male and shape the body and face with the sliders (**Modelling** tab);
   pick eyes, eyebrows, hair and clothes (**Geometries** tab: e.g. a hoodie or t-shirt and jeans).
2. **Give him a skeleton:** **Pose/Animate → Skeleton → Default** (this one includes a jaw for lip-sync), and
   **Pose → None** (or *Tpose*), **Expression → None**.
3. **Export:** **Files → Export → Mesh format: Filmbox (fbx)**, tick **Binary FBX**, name it `lala`, **…** to choose a
   folder, then **Export**. MakeHuman writes `lala.fbx` and a `textures` folder next to it.
4. **Put both** (`lala.fbx` and the `textures` folder) in the project's `static\avatar\` folder, and refresh the page
   (Ctrl + F5). The left panel now shows your character.

He does all of Lala's moves with your model (wave, nod, thinking pose, celebrate, dance, spin, looking at your
pointer) and opens his jaw in time with his voice. MakeHuman models have no built-in facial expressions, so his
moods show through body language and the floating icons rather than a smiling or frowning face. `lala.glb` /
`lala.gltf` work too (e.g. Mixamo characters). Delete the file to get the blocky Lala back. Git ignores this folder.

## 🗣️ Talking with Lala (voice & names)

- **Every startup** shows who uses Lala ("🙂 I'm Bhola", "➕ Someone new"). Pick yourself and Lala says
  out loud: **"Hello Bhola! How may I help you?"**
- **New people** are asked *"How would you like me to address you?"*. Say it ("call me Bhola") or type it,
  then confirm. Each person gets their own name and their own memory; the trading account is shared.
  Change your name any time by telling Lala ("call me Captain from now on"), or use **switch** under his avatar.
  On the switch screen, **🗑** next to a person removes them (after you confirm), with everything Lala learned about them.
- **18+ check:** each person is asked once, *"Are you 18 or older?"*. Only people who confirm get frank adult
  conversation (relationships, sex and sexual health, in a practical, sex-educator way). Under 18, or not
  answered, Lala keeps things age-appropriate. To change the answer, remove and re-add the profile.
- **⏹ Stop:** while Lala is answering, talking or listening, a red **⏹ Stop** button appears next to Launch
  (or press **Esc**, or say **"stop"** / **"end conversation"**). It stops his answer (the model stops
  working too), his voice, and hands-free listening at once. Then just ask the next thing.
- **🎤 Talk mode (hands-free):** tap the mic, speak, and Lala answers out loud, then listens again.
  He waits a second after speaking before listening again, and ignores anything that repeats his own words (his
  voice coming back from the speakers). **Headphones** stop that echo completely.
  Say **"yes" / "let's go"** or **"no" / "cancel"** to answer a trip card, and **"stop listening"** to end.
  Tap the mic while he's talking to interrupt him.
- **🌍 Languages:** the language menu under Lala: **Auto** (he replies in whatever language you write or speak in) or a
  fixed one: Urdu, Hindi, Korean, Arabic, Punjabi, Bengali, Persian, Tamil, Turkish, Spanish, French, German,
  Italian, Portuguese, Russian, Indonesian, Chinese or Japanese. He answers in it, 🎤 listens in it, greets you in it
  and speaks with a voice for it (in Auto he picks the voice from each reply's script). Urdu, Arabic and Persian
  display right-to-left. **His voice:** he uses a voice installed in your browser when there is one; when there
  isn't (e.g. Urdu in Chrome), he speaks with Microsoft's free online neural voice for that language instead (a male
  voice, e.g. *Asad* for Urdu, via the `edge-tts` package, no account needed). That needs **🌐 Allow internet** on.
  **Talking (🎤) in another language:** the microphone has to be told the language in advance. Pick it in the menu,
  or on Auto type or say one message in it first: after one Urdu message, the microphone listens for Urdu. Chrome's
  speech recognition covers the most languages (Edge's may not understand Urdu). How well he writes a language
  depends on the brain: Claude handles all of them well; small local models are best at the big languages.
- **In the background:** Lala keeps working when his window is behind another one: answers appear straight away
  (no typing animation while you can't see them) and the window title shows **"(1) 💬 Lala replied"**.
- **His voice:** pick any voice installed on your computer under his avatar (he picks a male English voice
  by default), or untick **🔊 Speak** to keep him quiet.
- **🔁 Hear it again:** every answer has a small 🔁 button next to Lala's name. Click it and he reads that
  answer out loud again (even with 🔊 Speak off).
- **Lip-sync:** while Lala talks, the 3D Lala in the left panel moves his mouth to the words being read
  (ah, ee, oh, oo, mm, ff, ss shapes). It re-syncs on every word the voice reports, so it lines up best with
  voices that report word boundaries (the Microsoft voices in Edge/Windows do this well).
- Voice uses the browser's built-in speech: listening works in **Chrome, Edge and Safari** (not Firefox).
  In Chrome, speech recognition is done by Google's online service. Lala's speaking voice runs on your
  computer. Browsers only let a page talk after you click, which is why startup asks you to tap your name.

## 🧠 Two brains, and a Lala who keeps learning

Pick Lala's brain in the top bar:

| Brain | Cost | Notes |
|---|---|---|
| **☁️ Claude** | Pay per use (Anthropic API key) | The smartest option: best at multi-step errands, trading and web search |
| **🏠 Free local model** | Free, runs on your computer | Uses [Ollama](https://ollama.com). No API key, and your chats never leave your machine |

**Set up the free brain (one time):**
1. Install Ollama from [ollama.com/download](https://ollama.com/download) and start it.
2. Download a model that can use tools (Lala picks the best one you have automatically):
   - 16 GB RAM or a 12 GB graphics card: `ollama pull gemma4:12b` (~11 GB; Ollama's own pick for agents),
     or `ollama pull mimo-v2.6` (6.6 GB, tuned for agents)
   - Lighter machines: `ollama pull qwen3.5:4b` (~6 GB)
   - 8 GB RAM / older laptop: `ollama pull bonsai-2:9b` (3.2 GB)
   - Graphics card with 24 GB, or 32 GB+ RAM: `ollama pull muse-glimmer` (18 GB, tuned for tool use)
   - Older models such as `qwen3:8b` or `llama3.1:8b` also work. To force a specific one, set `LALA_LOCAL_MODEL`.
   - `:cloud` models are not free (they use Ollama credits); Lala never picks one unless you set it yourself.
3. Restart `python app.py` and choose **🏠 Free local** in the **Brain** menu (it shows whether Ollama is running).
   A **Model** menu appears next to it, listing every model you have in Ollama (including your own, like `lala`):
   pick one and Lala uses it from then on (remembered across restarts). **Automatic** lets him choose.

**Speed.** Local models run on your own computer, so speed depends on it (a graphics card helps a lot;
check with `ollama ps` while Lala is answering: "GPU" is fast, "CPU" is slow). To keep him quick, the free brain:
streams his answer word by word, skips "thinking" (set `LALA_LOCAL_THINK=1` to allow it), keeps the model
loaded for an hour, gets a short instruction set and only the tools each message needs (a plain chat like "hi" goes out with
no map, picture or trading tools, about 700 tokens instead of 2,600; "find a pharmacy" switches the map tools on,
"draw…" the picture tool, and they stay on for your next message so follow-ups like "yes, let's go" work), and the model is pre-loaded when the app starts. If Ollama reports the model is running on the CPU, Lala automatically switches to a small installed model
(`qwen3.5:4b`, `llama3.2:3b`, …) and says so in the terminal; `ollama pull qwen3.5:4b` gives the best small one.
Set `LALA_LOCAL_MODEL` to force a specific model (Windows: `setx LALA_LOCAL_MODEL "qwen3.5:4b"`, then open a new
PowerShell window). For speed and quality together, use the Claude brain. Both brains can search the web: Claude
with its own search, the free brain with DuckDuckGo (see [🔎 free web search](#-offline-wikipedia--free-web-search-and-the--internet-switch)).

**How Lala keeps getting better (with either brain):**
- **👍 / 👎 on every answer.** Tap 👎 and type what he should do differently ("always tell me the walking
  time too"). That becomes a lesson he follows from then on.
- **He remembers you.** When you mention something worth keeping ("I'm vegetarian", "I prefer walking"),
  he saves it with his `remember` tool.
- **He learns from trading.** When a new month starts, he reviews last month's results and writes
  trading lessons for the next one.
- Everything he has learned shows in **🧠 Lala's memory** on the right, where you can delete anything with ✕.
  It's added to his instructions before every conversation.

**Real fine-tuning (optional, later).** Every conversation and your rating is saved in
`data\training\`. Once you have a few hundred 👍 conversations:
```powershell
python export_training.py          # 👍 conversations -> data\training\finetune.jsonl
```
That file is in the standard chat format (messages with tool calls, plus tool schemas). You can
fine-tune an open model such as Qwen3 on it with a LoRA tool like [Unsloth](https://github.com/unslothai/unsloth)
(their free Google Colab notebooks work if you don't have a strong graphics card), export it as GGUF,
and load it into Ollama. On Windows, put the `.gguf` file in a folder such as the project's `lala-model\`
(Git ignores it), then in PowerShell:
```powershell
cd lala-model
Set-Content -Path Modelfile -Value "FROM ./lala.Q4_K_M.gguf"
ollama create lala -f Modelfile
setx LALA_LOCAL_MODEL "lala"
```
Open a new PowerShell window and start Lala: the free brain is now your own trained Lala. To switch back, remove
the setting (`[Environment]::SetEnvironmentVariable("LALA_LOCAL_MODEL", $null, "User")`) and open a new window.

## 📚 Lala's library: teach him with your own files

Give Lala your documents and he reads them, indexes them and answers from them, citing the file
("according to lease.docx, you need to give 60 days' notice"). Nothing is retrained and nothing waits:
a new file counts as soon as it shows ✅ in the panel.

- **Add files** any of these ways: the **📎** button next to the chat box, **＋ Add files** in
  **📚 Lala's library** (left panel), dragging files anywhere onto the page, or copying them straight into the
  `data\knowledge\` folder (sub-folders are fine). Lala checks the folder every few seconds, so new, changed
  and deleted files are picked up automatically, which is handy for a big batch or a folder you keep updating.
- **File types:** PDF, Word (.docx), Excel (.xlsx), PowerPoint (.pptx), text, Markdown, CSV/TSV, JSON,
  HTML, XML, YAML. Up to 50 MB each. Scanned PDFs (pictures of pages) have no text to read.
- **Ask anything:** "what's the notice period in my lease?", "summarize meeting-notes.docx", "how much did
  I spend on groceries in budget.xlsx?". Lala uses `search_my_files` to find the right passages and
  `read_my_file` to read or summarize a whole file. It works with Claude and with the free local brain.
- **Smarter search (optional, free):** run `ollama pull nomic-embed-text`. Lala then also searches by
  meaning ("vehicle" finds "car insurance"). Without it he uses keyword search, which works fine for most
  questions. Either way your files never leave your computer. (With the Claude brain, the passages Lala
  finds are sent to Claude as part of the conversation, like anything else you ask.)
- The library is shared by everyone using Lala on this computer. Remove a file with ✕.

## 🔒 Private vault: journals and personal documents

A password-locked, encrypted place for the private stuff (passport, insurance, contracts, journals),
fully on your computer, free, and working with 🌐 Allow internet **off**. Find it in the left panel under
**🔒 Private vault**.

1. **Create it once:** choose a password (at least 8 characters) and **write it down somewhere safe**.
   There's no "forgot password": without it nobody can open the vault, not even Lala.
2. **Add files:**
   - Put them in the **drop folder**, `data\vault_drop\` (Lala shows the path; open it with `explorer data\vault_drop`).
     Sub-folders are fine. While the vault is unlocked, Lala checks it every few seconds and encrypts
     and indexes new **and changed** files. Files dropped while it's locked wait until you unlock.
   - Or use **＋ Add files** in the vault panel, which encrypts them straight away without writing a plain copy.
   - Tick **Delete files from the drop folder once they're safely encrypted** if you want the vault to
     be the only copy (otherwise the files in the drop folder stay as they are, unencrypted).
3. **Ask anything:** type in the panel's search box, e.g. *when does my passport expire?*, and you get the
   sentence it comes from, quoted, with the document's name: "Date of expiry: 12 MAR 2031" from passport.pdf.
   In the chat, switch **Brain** to **🏠 Free local** and ask Lala; he answers with the quote and the document.
4. **The lock:** the vault starts locked every time Lala starts and asks for the password (or click **Not
   now**). It locks itself after 30 minutes unused (`LALA_VAULT_AUTOLOCK`), or click **🔒 Lock now**. When it
   locks, chats that used it are cleared from Lala's memory. **⬇** saves a decrypted copy of a file;
   **Change password** keeps all your files.

How private is it?
- Files and the index are encrypted with AES-256-GCM in `data\vault\`. The key comes from your password
  (scrypt) and exists only in memory while unlocked. Nobody can read the files without the password.
- Only the **free local brain** (Ollama, on this computer) ever sees vault passages. The ☁️ Claude brain is
  never given them; if you ask it about your documents, it tells you to switch to 🏠 Free local.
- Chats that used the vault are not written to the training log (`data\training\`), and Lala is told not to
  `remember` vault contents.
- Smarter search by meaning works here too with `ollama pull nomic-embed-text` (runs on your PC).
- What's not encrypted: files you leave in the drop folder, and copies you save with ⬇. The browser shows
  answers on screen like any chat.

## 🎨 Lala makes pictures

Ask "draw me a cat astronaut in watercolour" or "make a wide sunset wallpaper" and the picture shows up
in the chat with a **⬇️ Download** link (pictures are also kept in `data\images\`).

- **Online (default):** pictures are made by [Pollinations](https://pollinations.ai), and your picture
  description is sent to their service. With no account it uses their basic free model: fine for
  cartoons and scenery, but faces come out soft and it's often busy (Lala retries three times).
  **For much better pictures**, especially people, make a free account at
  [enter.pollinations.ai](https://enter.pollinations.ai), create an API key, and set it before starting Lala:
  `setx POLLINATIONS_API_KEY "your-key"` (Windows PowerShell; then open a new PowerShell window), or
  `export POLLINATIONS_API_KEY=your-key` on macOS / Linux. Lala then uses Microsoft's MAI-Image 2.7 model, made for realistic photos and clear faces (if it's busy or
  down he falls back to Z-Image Turbo, then FLUX; `LALA_IMAGE_MODEL` picks another). Keep the key
  private and never put it in the project's files.
- **Free, private, on your PC:** if you have a graphics card, install
  [Stable Diffusion WebUI Forge](https://github.com/lllyasviel/stable-diffusion-webui-forge) (or AUTOMATIC1111 /
  SD.Next), start it with the `--api` flag, and Lala uses it automatically whenever it's running
  (`LALA_SD_URL`, default `http://127.0.0.1:7860`; `LALA_SD_STEPS`, default 25).
- **Sharper local pictures:** `setx LALA_SD_FACES 1` turns on SD.Next's Detailer, which finds faces and redraws
  them in detail, and `setx LALA_SD_HIRES 1` draws each picture small and then again twice as big (sharper, but
  about twice as slow). Both help most with `LALA_SD_SMALL=1`, where faces are otherwise only a few pixels wide.
- `LALA_IMAGE_BACKEND=local|online|auto|off` picks one, and `LALA_IMAGE_ONLINE=0` means never go online.
- Lala never makes sexual or nude pictures, pictures of real private people, or fakes meant to fool people.
  Picture models can't reliably write exact text.

## 📖 Offline Wikipedia, 🔎 free web search and the 🌐 internet switch

**Offline Wikipedia.** Lala can look things up in a copy of Wikipedia stored on your PC, with no internet
needed. It uses free [Kiwix](https://kiwix.org) files (`.zim`):

1. Pick a file from **https://download.kiwix.org/zim/wikipedia/** (new versions come out every few months, so the
   date in the name changes; choose the newest of the kind you want):

   | File (English) | Size | What's in it |
   |---|---|---|
   | `wikipedia_en_top_mini_….zim` | ~0.3 GB | the most-read articles, opening sections only: a quick start |
   | `wikipedia_en_top_nopic_….zim` | ~2.6 GB | the most-read articles, full text |
   | `wikipedia_en_all_mini_….zim` | ~13 GB | every article, opening sections only |
   | `wikipedia_en_all_nopic_….zim` | ~49 GB | every article, full text (best, if you have the disk space) |

   The `maxi` files (e.g. `wikipedia_en_all_maxi_….zim`, ~119 GB) work too: they're the same articles plus
   pictures, which Lala doesn't use, so a `nopic` file saves a lot of disk space. Each file has a `.torrent`
   link next to it, which is handy for the big ones.
2. Put the file in the `data\wikipedia\` folder of the project (create the folder), e.g.
   `C:\Users\Admin\Downloads\Lala-AI-Agent\data\wikipedia\wikipedia_en_top_nopic_2026-09.zim`. With several files
   there, Lala uses the biggest. (Or set `LALA_WIKI_ZIM` to the file's full path.)
3. Install the reader and restart Lala (Windows PowerShell, in the project folder):
   ```powershell
   .\.venv\Scripts\Activate.ps1
   pip install -r requirements.txt     # adds libzim, which reads the file (needs Python 3.11+)
   python app.py
   ```
   **📚 Lala's library** then shows "📖 Offline Wikipedia: ready". Make sure the download finished first: the
   name must end in `.zim` (not `.crdownload` or `.part`). The first search after starting can take a few
   seconds with a very big file, then it's quick.

**Free web search.** With the internet allowed, the free local brain searches the web through
[DuckDuckGo](https://duckduckgo.com) (no account or key, via the `ddgs` package) and can read the pages it
finds. The Claude brain keeps its own built-in web search. DuckDuckGo sometimes turns away a burst of searches;
Lala then says he couldn't check the web instead of guessing.

**"Windows blocked the Wikipedia reader"?** Windows' Smart App Control (or a work PC's Application Control
policy) refused to load the `libzim` reader's DLL. The `.zim` file is fine. First try a fresh copy of the reader:
`pip install --force-reinstall libzim`. If it's still blocked, the choice is yours: Smart App Control can be
switched off under Settings → Privacy & security → Windows Security → App & browser control → Smart App Control
settings (on some Windows versions it can't be switched back on without resetting Windows), or simply go without
offline Wikipedia: everything else in Lala keeps working.

**The router (free brain).** Small local models often guess instead of searching. So before the free brain
answers, code looks at your message and does the obvious lookups itself: encyclopedic questions ("who invented
the telephone?") → offline Wikipedia; current things ("latest news", "weather today", "who won") → web search;
questions your files can answer → your library; maps, pictures, maths and memory → those tools are switched on.
The results go into his prompt with their sources and show in the chat as tool steps. It adds only a few hundred
words, so answers stay quick.

**🎨 Online pictures** (next to it) is a separate switch just for making pictures online with Pollinations: leave it
on to keep making pictures while everything else is offline, or untick it to stop online pictures even with the
internet allowed. (A Stable Diffusion on your own PC works either way.)

**🌐 Allow internet** (top of the page) is the master switch, saved across restarts. When it's **off**, Lala
doesn't go online at all: no web search, no Claude brain (it runs online, so the app switches you to the free
local brain), no real places, routes or prices and no live market data. When you ask for
something that needs the internet he says so (and that you can tick the box) and helps as well as he can
offline: the free local brain, offline Wikipedia, your files, his memory and Lalaville all keep working. (The
browser itself still loads the map pictures and page libraries it was already showing.)

## 📄 Files you can download: Word, PDF, PowerPoint and video

Ask Lala for a file and it appears in the chat with a **⬇️ Download** button (PDFs and videos also open
straight in the browser). Everything is made on your own PC with free libraries, so it works with
🌐 Allow internet switched off.

- **Word (.docx), PDF and PowerPoint (.pptx):** properly formatted, with a title, headings, paragraphs, bullet
  and numbered lists, **bold** and *italic*. A song or poem keeps its line breaks, and lines like "**Chorus**"
  become small headings. In PowerPoint each section becomes a slide.
- **Video (.mp4):** a slideshow: a title card, then one slide per section (verse, heading…) with a soft fade,
  each shown long enough to read. If you made pictures with Lala, he can put them on the slides (and in the
  other files too). There's no narration or animation: that keeps it quick on a laptop without a graphics card
  (a 30-second video takes a couple of seconds to make).
- **Reuse an answer:** ask for a song, a letter or a plan, then say *"give me this in a properly formatted Word
  file"*. Lala puts his previous answer in the file exactly as written, without typing it all again (quick with
  the free local brain).
- Files are kept in `data\files\`.

## 🌍 Real maps (OpenStreetMap)

**The map is hidden by default** so the chat gets the whole middle of the screen. Click **🗺️ Map** (top right of the
chat) to show it and **✕ Hide map** to hide it again; **📈 Trading desk** works the same way. Your choice is
remembered. When Lala finds places or proposes a trip while the map is hidden, a **🗺️ See them on the map** button
appears in the chat, and pressing **Let's go** opens the map so you can watch him travel.

The big map shows **your real neighbourhood in 3D**: a tilted map ([MapLibre](https://maplibre.org)
with free [OpenFreeMap](https://openfreemap.org) data) where real buildings are raised in 3D and blocky people and
cars move along your real streets around a 3D Lala. It's **light in the daytime and dark at night**: it works
out whether the sun is up where you are, and switches by itself at sunrise and sunset. At night the windows glow
and street lights shine along the roads. The **🌓 Auto** button above the map cycles Auto → ☀️ Day → 🌙 Night.
The people and cars are decoration that follows real roads, not real people. Drag to pan, right-drag (or two
fingers) to tilt and turn, scroll to zoom. Switch to **🎮 Lalaville** any time for the game town.

- **Turn on your location.** After Lala greets you he asks for it: tap **📍 Turn on location**
  and allow it in the browser. If it was blocked, click the 🔒 / ⓘ icon left of the address bar →
  Site settings → Location → Allow, then reload. You can also just type an address or city.
- **Real places:** "find a pharmacy near me", "where's the closest gas station?" → real stores as pins, with
  distance and opening hours.
- **Real directions:** Lala proposes the route (drive or walk) with turn-by-turn steps. Directions stay in 3D: the
  route is shown tilted and turned so you look along it, and **Let's go** shows him taking the route with the
  camera riding along behind him (grab the map to look around yourself); **🗺️ Open in Google Maps** opens it on your phone or PC for real navigation.
- **"Cheapest milk deal near me":** Lala searches the grocery stores near you and real shop prices people
  have reported to [Open Prices](https://prices.openfoodfacts.org) (free, crowd-sourced). Coverage is thin
  in many places, especially the US. When there's no price data he says so, never invents one, and suggests
  stores that are usually cheaper (as general knowledge) or checks the web with the Claude brain.
  You can help: add prices you see with the Open Prices app.

Data: places and addresses from [Nominatim](https://nominatim.org), routes from [OSRM](https://project-osrm.org),
map © [OpenStreetMap](https://www.openstreetmap.org/copyright) contributors. These are free community
services; Lala keeps to their fair-use limits (about one search per second). Distances are in miles; for
kilometres run `setx LALA_UNITS "km"` (Windows) or `export LALA_UNITS=km` (macOS / Linux).

## 🏙️ Lalaville (3D)

Lalaville is drawn in 3D (three.js): a low-poly town with brick buildings and glowing windows, rooftop
water tanks, street lamps, working traffic lights, blocky people and cars, and a 3D Lala in his blue hoodie
and orange cap. The camera follows Lala at street level (drag to look around, scroll to zoom); **🏙️ Whole town**
zooms out. Buildings that get between the camera and Lala turn see-through. It's an original design, built
from simple shapes in code. Without WebGL the app falls back to the flat 2D town.

### How the town works

| | |
|---|---|
| **The town** | A street grid (North/Main/Park/South Street × Oak/Maple/Cedar/Birch/Elm Avenue) with 23 places: 4 grocery stores at different price levels, a superstore, convenience store, gas station, pharmacy, bakery, café, pet shop, hardware, electronics, deli, pizza, and more |
| **Prices** | ~55 products. Each store has its own price level, prices move a little every day, each store has a 🔥 daily deal (20% off), and things sometimes sell out |
| **Hours** | Stores open and close by your computer's clock; closed stores are greyed out on the map, and night falls on the town in the evening |
| **Lala's town tools** | `find_cheapest`, `find_places`, `store_details`, `propose_trip`, `where_am_i` |
| **Directions** | Shortest route along the streets with turn-by-turn steps ("Turn left onto Cedar Avenue and drive 0.85 mi"), distance and drive/walk time |
| **Your decision** | Lala only proposes a trip. **Let's go** animates the drive (or walk) and moves him there; **Cancel** keeps him where he is. Either way he's told what you chose with your next message |
| **Map** | Hover a building for hours and deals; click one to ask Lala about it. "Hide town" collapses the map |
| **City life** | Traffic lights at all 20 intersections cycle green → yellow → all-red, offset so they don't all switch together. Cars, taxis, buses and a police car (flashing lights) stop at the stop line on red, queue behind each other, show brake lights, turn at intersections and drive in and out of town. Pedestrians walk the sidewalks from shop to shop, wait at the kerb and cross on the zebra crossings when their light is green, some walking a dog. Ducks paddle on the park pond |
| **Day & night** | Follows your computer's clock: in the evening the town darkens, street lamps glow, windows light up and cars turn their headlights on |
| **Lala in traffic** | Lala obeys the lights too and other cars won't drive through him; the trip card narrates the drive ("🚦 Waiting at a red light… 0.85 mi to go") |

Lalaville's stores and prices are simulated, so they aren't real-world prices. They all live in `city.py`
(`PLACES`, `PRODUCTS`, `price_for()`), so they could be swapped for real data later (your location,
a grocery-price API, real maps) without changing the tools or the UI. For real-world questions Lala
uses the real map and web search (with 🌐 Allow internet on).

## 📈 Lala's paper trading account

| Rule | How it works |
|---|---|
| **$1,000 every month** | Each calendar month (US Eastern) starts with $1,000 of paper cash |
| **Month-end reset** | When a new month starts, open positions are closed at their last price, the month is archived, and the account resets to $1,000 |
| **Year in review** | Total invested = $1,000 × months traded (a full year = $12,000); total P&L = sum of the monthly results, with a month-by-month chart and table |
| **Stocks** | Bought by dollar amount (fractional shares) at the ask, sold at the bid |
| **Options** | Long calls/puts only, **out-of-the-money only** (calls with a strike above the stock price, puts below it), at most $500 of premium at a time; expired contracts settle at intrinsic value |
| **Whole market** | Lala starts each session with `scan_market`: Robinhood's screener (read-only) finds today's biggest movers with busy options among all US stocks and ETFs, and he picks from those instead of a fixed list |
| **Auto-trading** | Toggle it on the desk: Lala runs a session on his own every 30 min / hour / 2 hours / day while the market is open. Off by default because each session costs a few Claude API calls |
| **Trade now** | "Let Lala trade now" runs a session you can watch live in the chat |

Everything is saved in `data\lala_ledger.json` (git-ignored), so it survives restarts.

### Connecting your Robinhood MCP (live prices)

Windows (PowerShell):

```powershell
$env:ROBINHOOD_MCP_URL = "https://...your Robinhood MCP server URL..."
# optional: $env:ROBINHOOD_MCP_TOKEN = "..."   (if you have a bearer token)
python market.py      # one-time check: opens the Robinhood login in your browser, then prints quotes
python app.py
```

(Use `setx` instead of `$env:` to keep it for new windows.) macOS / Linux: `export ROBINHOOD_MCP_URL=https://...`.

Without a token, the app logs in with OAuth: it opens Robinhood's login page and catches the
redirect on `http://localhost:8765/callback`, then keeps the tokens in `data\robinhood_oauth.json`.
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
| **↔ Panel handles** | Drag the bar between Lala's panel and the chat (and between the chat and the map, when it's open) to make them wider or narrower; remembered, double-click to reset |
| **🗺️ Map / 📈 Trading desk** | Show or hide the map or the trading desk next to the chat (hidden by default, so the chat is wide) |
| **🎨 Online pictures** | Its own switch for making pictures online (works even with 🌐 Allow internet off) |
| **🌐 Allow internet** | The master switch: off means Lala doesn't go online at all (see [the internet switch](#-offline-wikipedia--free-web-search-and-the--internet-switch)) |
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
* `local_brain.py` — the free brain: the same agent loop over a local model in Ollama.
* `profiles.py` — the people who use Lala and what each wants to be called.
* `memory.py` — long-term memory (facts and feedback lessons per person, shared trading lessons), ratings and the training log.
* `export_training.py` — turns rated conversations into a fine-tuning dataset.
* `knowledge.py` — Lala's library: reads your files in `data/knowledge/`, keeps the index up to date, keyword + meaning search, and the `search_my_files` / `read_my_file` / `list_my_files` tools.
* `documents.py` — the files Lala makes (Word, PDF, PowerPoint, slideshow video) and the `create_file` tool.
* `wiki.py` — offline Wikipedia (Kiwix `.zim` files via `libzim`): search and article reading tools.
* `websearch.py` — free DuckDuckGo web search and web page reading (`search_web`, `read_web_page`).
* `router.py` — picks and runs the right lookups (Wikipedia, web, your files) before the free brain answers.
* `netguard.py` — the 🌐 Allow internet switch that every online feature checks.
* `images.py` — picture making (`create_image`): local Stable Diffusion or the free Pollinations service.
* `realworld.py` — real places, routes and shop prices (OpenStreetMap, OSRM, Open Prices) and Lala's real-map tools.
* `city.py` — Lalaville: places, products, daily prices, route finding, directions, and Lala's town tools.
* `trading.py` — the paper account (fills, monthly reset, yearly roll-up) and Lala's trading tools
  (`get_account`, `get_stock_quotes`, `find_options`, `buy_stock`, `sell_stock`, `buy_option`,
  `sell_option`, `write_journal`, `get_year_report`).
* `market.py` — market data: Robinhood over MCP (read-only), or the simulated market.
* `app.py` — FastAPI server: streams events to the browser, serves the trading desk API, and runs a
  background scheduler (month rollover, price refreshes, automatic trading sessions).
* `static/` — the UI: animated SVG face, confetti, dice, typewriter replies, the Lalaville map
  (`real.js`: the real map, location prompt, real directions; `voice.js`: startup greeting, names, speech in and out; `city.js`: canvas town, traffic, Lala walking/driving, price tags, trip cards), trading desk and charts.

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

* Costs: with the Claude brain, each mission makes a few Claude API calls (more with web search or higher brain
  power). The free local brain costs nothing.
* Chat state (XP, badges, conversation) lives in memory; the trading account is saved to disk.
* Market holidays aren't special-cased: on a holiday Lala just sees stale prices.
* Keep the server running for auto-trading: it only trades while `python app.py` is up.
* Safety: `calculate` parses arithmetic with `ast`, never `eval`. If Claude's safety
  classifiers decline a request, server-side fallbacks retry it on a fallback model.
