// Agent Lala front end: streams agent events and animates them.
const $ = (id) => document.getElementById(id);

const HATS = { lala: "🧢", bolt: "", captain: "🏴‍☠️", merlin: "🧙", hoot: "🎓" };
const FACE_COLORS = { lala: "#4fc3f7", bolt: "#7af0ff", captain: "#ffd166", merlin: "#c79bff", hoot: "#9cf29c" };
// mouth path + eye height per mood (set as SVG attributes so every browser animates them)
const FACES = {
  happy:       { mouth: "M80 120 Q100 136 120 120", eye: 13, fill: false },
  sad:         { mouth: "M80 128 Q100 114 120 128", eye: 10, fill: false },
  surprised:   { mouth: "M92 122 Q100 140 108 122 Q100 108 92 122 Z", eye: 16, fill: true },
  silly:       { mouth: "M80 118 Q100 134 120 118", eye: 6, fill: false },
  excited:     { mouth: "M76 116 Q100 146 124 116 Z", eye: 16, fill: true },
  thinking:    { mouth: "M86 124 Q100 124 116 120", eye: 6, fill: false },
  confused:    { mouth: "M80 124 Q90 116 100 124 Q110 132 120 124", eye: 12, fill: false },
  proud:       { mouth: "M76 118 Q100 140 124 118", eye: 4, fill: false },
  sleepy:      { mouth: "M92 124 Q100 130 108 124", eye: 2, fill: false },
  mischievous: { mouth: "M80 122 Q104 136 122 114", eye: 7, fill: false },
  determined:  { mouth: "M82 124 L118 124", eye: 10, fill: false },
};
const TOOL_ICONS = {
  set_mood: "🎭", set_plan: "🗺️", complete_step: "✅", roll_dice: "🎲", random_pick: "🎩",
  calculate: "🧮", save_note: "📝", read_notes: "📖", award_badge: "🏅", get_current_time: "⏰",
  remember: "🧠", write_trading_lesson: "📝", find_cheapest: "🏷️", check_prices: "🏷️", find_nearby: "🔎",
  set_location: "📍", set_preferred_name: "🙂", find_places: "🗺️", store_details: "🏪", propose_trip: "🚗", where_am_i: "📍",
  web_search: "🌐", get_account: "💼", get_stock_quotes: "📊", find_options: "🔍", buy_stock: "🟢",
  sell_stock: "🔴", buy_option: "🎟️", sell_option: "💸", write_journal: "📔", get_year_report: "📅",
};
const MISSIONS = [
  "🥛 Find me the cheapest milk in town and take me there",
  "☕ Where can I get a latte nearby? Walk me there",
  "💊 I have a headache, where can I get ibuprofen right now?",
  "🗓️ Help me plan a relaxing Saturday in Lalaville",
  "💼 Lala, how is my paper portfolio doing this month?",
  "📅 Give me a report on this year's results so far",
  "🎲 Plan a game night for 5 friends, and use dice to pick the games",
  "🧮 If I save $7.50 a day, how long until I can buy a $1,299 laptop? Make a savings plan",
  "📝 Invent a new board game with rules, and save the rules as notes",
  "🎩 I can't decide what to cook: pasta, tacos, curry or sushi. Choose for me and plan it",
  "🌍 Research 3 surprising facts about octopuses (turn on Internet first!)",
  "✨ Surprise me with a mini adventure story where dice decide what happens",
];

let state = { player_id: (localGet("lala_player_id") || localGet("agentplay_id")), personality: "lala", name: "Lala", level: 1, speaker: "Lala" };
let busy = false;
let missionMood = false;   // did Lala pick a mood himself during this answer?

// Lala's face follows the tone of what he says (used when he didn't set a mood himself, e.g. on the free brain)
function moodFromText(text) {
  const t = text.toLowerCase();
  if (/(sorry|unfortunately|couldn'?t|can'?t find|cannot|no luck|didn'?t find|not available|out of stock|failed)/.test(t)) return "sad";
  if (/(haha|lol|😂|😜|😛|just kidding|silly)/.test(t)) return "silly";
  if (/(wow|whoa|oh no|surpris|really\?!)/.test(t)) return "surprised";
  if (/(found it|great news|awesome|amazing|yay|woohoo|perfect|congrat|🎉|let'?s go)/.test(t)) return "excited";
  if (/(hmm|let me think|not sure|maybe|i wonder)/.test(t)) return "thinking";
  if (/(done|all set|here you go|you'?re welcome|happy to help)/.test(t)) return "proud";
  return "happy";
}
function reactTo(text) {
  window.lalaAvatar?.talkPulse(Math.min(8, 1 + text.length / 16));
  if (!missionMood) setMood(moodFromText(text));
}
let missionAbort = null;   // AbortController for the answer in progress
let speechTimer;

function localGet(k) { try { return localStorage.getItem(k); } catch { return null; } }
function localSet(k, v) { try { localStorage.setItem(k, v); } catch {} }

// ---------------------------------------------------------------- init
async function init() {
  const people = await (await fetch("/api/personalities")).json();
  for (const [key, p] of Object.entries(people)) {
    const opt = new Option(`${p.name} — ${p.tagline}`, key);
    $("personality").add(opt);
  }
  const snap = await (await fetch("/api/state" + (state.player_id ? `?player_id=${state.player_id}` : ""))).json();
  state.player_id = snap.player_id;
  localSet("lala_player_id", snap.player_id);
  window.dispatchEvent(new Event("player-ready"));
  applySnapshot(snap);

  for (const m of MISSIONS) {
    const b = document.createElement("button");
    b.className = "chip"; b.type = "button"; b.textContent = m;
    b.onclick = () => { $("input").value = m.replace(/^\S+\s/, ""); $("input").focus(); autosize(); };
    $("chips").append(b);
  }
  $("personality").onchange = () => resetChat($("personality").value);
  const savedBrain = localGet("lala_brain");
  if (savedBrain) $("brain").value = savedBrain;
  $("brain").onchange = () => { localSet("lala_brain", $("brain").value); window.deskSaveSettings?.(); checkBrains(); };
  checkBrains();
  setTimeout(checkBrains, 30000); setTimeout(checkBrains, 120000);  // after the model has loaded (GPU or CPU?)
  loadMemory();
  $("reset").onclick = () => resetChat($("personality").value);
  $("composer").onsubmit = (e) => { e.preventDefault(); launch(); };
  $("input").addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); launch(); }
  });
  $("input").addEventListener("input", autosize);
}

function applySnapshot(s) {
  state.personality = s.personality; state.name = s.name; state.speaker = s.name;
  $("personality").value = s.personality;
  $("buddy-name").textContent = s.name;
  $("hat").textContent = HATS[s.personality] || "";
  document.documentElement.style.setProperty("--face", FACE_COLORS[s.personality] || "#7af0ff");
  setMood(s.mood);
  renderPlan(s.plan); renderNotes(s.notes); renderBadges(s.badges);
  renderStats(s, false);
  setEnergy(12, 12);
}

async function resetChat(personality) {
  if (busy) return;
  const snap = await (await fetch("/api/reset", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ player_id: state.player_id, personality }),
  })).json();
  $("feed").innerHTML = "";
  applySnapshot(snap);
  say(`Hi! I'm ${snap.name}. What's our mission?`);
}

function autosize() { const t = $("input"); t.style.height = "auto"; t.style.height = Math.min(t.scrollHeight, 160) + "px"; }

// ---------------------------------------------------------------- mission
async function launch(opts = {}) {
  const text = opts.tradeSession ? "" : $("input").value.trim();
  if ((!text && !opts.tradeSession) || busy) return;
  if (!opts.tradeSession) { $("input").value = ""; autosize(); }
  $("feed").querySelector(".welcome")?.remove();
  addMsg("user", opts.tradeSession ? "▶ Let Lala trade now" : text);
  window.voice?.missionStarted();
  missionMood = false;
  missionAbort = new AbortController();
  setBusy(true);
  const typing = addTyping();
  // show how long Lala has been working; local models on a PC without a graphics card can be slow
  const started = Date.now();
  let slowHint = false;
  const ticker = setInterval(() => {
    const secs = Math.round((Date.now() - started) / 1000);
    typing.querySelector(".secs").textContent = secs >= 5 ? `${secs}s` : "";
    if (secs >= 45 && !slowHint && $("brain").value === "local") {
      slowHint = true;
      const h = document.createElement("div");
      h.className = "slow-hint";
      h.innerHTML = "🐢 The free local model is slow on this computer (it's probably running without a graphics card). " +
        "For faster answers: a smaller model (<code>ollama pull qwen3.5:4b</code>) or the ☁️ Claude brain.";
      $("feed").insertBefore(h, typing);
    }
  }, 1000);

  try {
    window.noteLanguage?.(text);
    const res = await fetch("/api/mission", {
      method: "POST", headers: { "Content-Type": "application/json" }, signal: missionAbort.signal,
      body: JSON.stringify({ player_id: state.player_id, message: text, effort: $("effort").value,
                             web: $("web").checked, trade_session: !!opts.tradeSession, brain: $("brain").value,
                             world: window.getWorld?.() || "real", location: window.realMap?.location?.() || null,
                             language: window.getLanguage?.() || "auto" }),
    });
    if (!res.ok) throw new Error((await res.json()).detail || res.statusText);
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buf = "";
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buf += decoder.decode(value, { stream: true });
      let i;
      while ((i = buf.indexOf("\n\n")) >= 0) {
        const chunk = buf.slice(0, i); buf = buf.slice(i + 2);
        if (chunk.startsWith("data: ")) {
          await handle(JSON.parse(chunk.slice(6)), typing);
        }
      }
    }
  } catch (err) {
    if (err.name !== "AbortError") addMsg("error", "⚠️ " + err.message);
  } finally {
    missionAbort = null;
    if (streaming) { streaming.classList.add("cut"); streaming = null; }  // half-written answer stays as it was
    clearInterval(ticker);
    typing.remove();
    setBusy(false);
    window.deskRefresh?.();
    window.voice?.missionDone();
  }
}

window.launchTradeSession = () => launch({ tradeSession: true });
window.sendMessage = (text) => { $("input").value = text; launch(); };
window.addLalaLine = (text) => { $("feed").querySelector(".welcome")?.remove(); addAgentMsg(text); };
window.switchPlayer = async (pid) => {
  if (pid === state.player_id) return;
  const snap = await (await fetch(`/api/state?player_id=${pid}`)).json();
  state.player_id = snap.player_id;
  localSet("lala_player_id", snap.player_id);
  $("feed").innerHTML = "";
  applySnapshot(snap);
  loadMemory();
  window.dispatchEvent(new Event("player-ready"));
};
window.getPlayerId = () => state.player_id;
window.setMoodFromCity = (mood, reason) => { setMood(mood); pop(); say(reason); };
window.toastFromCity = (text) => { toast(text); confetti(); window.lalaAvatar?.gesture("celebrate"); };
window.isBusy = () => busy;

// Little pauses make each step visible. When the window is hidden or covered, browsers stretch every timer to a
// second or even a minute, which would stall Lala's answer, so then there are no pauses at all.
const sleep = (ms) => (document.hidden ? Promise.resolve() : new Promise((r) => setTimeout(r, ms)));
// a reply that arrives while you're in another window: "(1) 💬 Lala replied" in the tab / taskbar title
const baseTitle = document.title;
let unseen = 0;
function noteReply() {
  if (!document.hidden) return;
  unseen++;
  document.title = `(${unseen}) 💬 Lala replied · ${baseTitle}`;
}
document.addEventListener("visibilitychange", () => {
  if (!document.hidden && unseen) { unseen = 0; document.title = baseTitle; scrollDown(); }
});

async function handle(ev, typing) {
  const feed = $("feed");
  const keepTypingLast = () => feed.append(typing);
  switch (ev.type) {
    case "who": state.speaker = ev.name; break;
    case "start": setEnergy(ev.max_steps, ev.max_steps); mapChipShown = false; break;
    case "trade": {
      const t = ev.trade;
      toast(`${t.side === "buy" ? "🟢 Bought" : "🔴 Sold"} ${fmtQty(t.qty)} ${t.label} @ $${t.price.toFixed(2)}`);
      if (t.realized > 0) confetti();
      window.lalaAvatar?.gesture(t.realized > 0 ? "celebrate" : "thumbsUp");
      window.deskRefresh?.();
      break;
    }
    case "account": window.deskRefresh?.(); break;
    case "energy": setEnergy(ev.max_steps - ev.step, ev.max_steps); break;
    case "thought": addThought(ev.text); break;
    case "say": window.city?.say(ev.text); window.realMap?.say?.(ev.text); window.voice?.speak(ev.text); reactTo(ev.text); await addAgentMsg(ev.text); break;
    case "say_delta": streamDelta(ev.text); break;          // local brain: words appear as they're written
    case "say_end": streamEnd(ev.text); break;
    case "image": addImage(ev); break;
    case "file": addFile(ev); break;
    case "library_search": break;  // shown as the tool call
    case "real_places": window.realMap?.places(ev); offerMap("🗺️ See them on the map"); break;
    case "real_route": feed.append(window.realMap.route(ev.proposal)); offerMap("🗺️ See the route on the map"); break;
    case "real_location": window.realMap?.setLocation(ev); break;
    case "need_location": window.realMap?.requireLocation(); break;
    case "stopped": break;  // the server confirmed the stop
    case "profile": window.voice?.setName(ev.name); toast(`🙂 Lala will call you ${ev.name}`); break;
    case "city_highlight": window.city?.highlight(ev); offerMap(); break;
    case "route_proposal": feed.append(window.city.propose(ev.proposal)); offerMap("🗺️ See the route on the map"); break;
    case "tool_call": addToolCall(ev); window.lalaAvatar?.toolUsed(ev.name); break;
    case "tool_result": fillToolResult(ev); break;
    case "mood": missionMood = true; setMood(ev.mood); pop(); say(ev.reason); break;
    case "plan": renderPlan(ev.plan, ev.completed); break;
    case "notes": renderNotes(ev.notes); break;
    case "badge":
      addBadge(ev.badge); confetti(); toast(`${ev.badge.emoji} Badge unlocked: ${ev.badge.name}!`); window.lalaAvatar?.gesture("celebrate"); break;
    case "dice": showDice(ev); break;
    case "stats": renderStats(ev, true); break;
    case "error": addMsg("error", "⚠️ " + ev.text); setMood("confused"); break;
    case "done": renderStats(ev, true); break;
    case "turn": addFeedback(ev.id); break;
    case "memory": toast(ev.kind === "trading" ? `📝 New trading lesson: ${ev.text}` : `🧠 Lala will remember: ${ev.text}`); loadMemory(); break;
  }
  keepTypingLast();
  scrollDown();
  await sleep(120); // a tiny pause so each step is visible
}

function setBusy(b) {
  busy = b;
  updateStop();
  $("send").disabled = b;
  $("personality").disabled = b;
  $("reset").disabled = b;
  $("avatar").classList.toggle("working", b);
  window.lalaAvatar?.setWorking(b);
  $("send").textContent = b ? "…" : "Send 🚀";
}

// ---------------------------------------------------------------- Stop
function updateStop() {
  const active = busy || window.voice?.isActive?.();
  $("stop").classList.toggle("hidden", !active);
}
window.updateStop = updateStop;

async function stopConversation(quiet = false) {
  const wasBusy = busy;
  window.lalaAvatar?.gesture("shrug");
  window.voice?.stopAll();                         // stop talking and listening
  if (wasBusy) {
    fetch("/api/stop", { method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ player_id: state.player_id }) }).catch(() => {});
    missionAbort?.abort();                         // stop waiting right away
  }
  if (!quiet && (wasBusy || $("stop").offsetParent)) addNote("⏹ Stopped. Ask me anything when you're ready.");
  setMood("happy");
  updateStop();
}
window.stopConversation = stopConversation;
$("stop").onclick = () => stopConversation();
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && !$("hello")?.offsetParent && (busy || window.voice?.isActive?.())) { e.preventDefault(); stopConversation(); }
});

function addNote(text) {
  const d = document.createElement("div");
  d.className = "note-line";
  d.textContent = text;
  $("feed").append(d); scrollDown();
}

// ---------------------------------------------------------------- feed rendering
function scrollDown() { const f = $("feed"); f.scrollTop = f.scrollHeight; }

function addMsg(kind, text) {
  const d = document.createElement("div");
  d.className = `msg ${kind}`;
  d.textContent = text;
  $("feed").append(d); scrollDown();
  return d;
}

function addTyping() {
  const d = document.createElement("div");
  d.className = "typing"; d.innerHTML = "<span></span><span></span><span></span><small class=\"secs\"></small>";
  $("feed").append(d); scrollDown();
  return d;
}

let streaming = null;  // the bubble the local model is currently writing into
function streamDelta(text) {
  window.lalaAvatar?.talkPulse(0.5);
  if (!streaming) {
    if (!text.trim()) return;
    streaming = agentBubble();
    streaming.raw = "";
    $("feed").querySelector(".welcome")?.remove();
    $("feed").append(streaming);
  }
  streaming.raw += text;
  streaming.querySelector(".body").textContent = streaming.raw;
  scrollDown();
}
function streamEnd(text) {
  noteReply();
  reactTo(text);
  window.city?.say(text);
  window.realMap?.say?.(text);
  window.voice?.speak(text);
  if (!streaming) { addAgentMsg(text); return; }
  streaming.querySelector(".body").innerHTML = markdown(text);
  streaming.dataset.say = text;
  streaming = null;
  scrollDown();
}

function agentBubble() {
  const d = document.createElement("div");
  d.className = "msg agent";
  d.innerHTML = `<div class="who"><span></span><button type="button" class="repeat" title="Read it again" aria-label="Read it again">🔁</button></div><div class="body"></div>`;
  d.querySelector(".who span").textContent = state.speaker || state.name;
  d.querySelector(".repeat").onclick = () => { if (d.dataset.say) window.voice?.repeat(d.dataset.say); };
  return d;
}

async function addAgentMsg(text) {
  const d = agentBubble();
  d.dataset.say = text;
  $("feed").append(d);
  const body = d.querySelector(".body");
  noteReply();
  if (document.hidden) { body.innerHTML = markdown(text); scrollDown(); return; }   // no typing animation unseen
  // typewriter effect, then swap in formatted markdown
  const step = Math.max(2, Math.ceil(text.length / 120));
  for (let i = 0; i < text.length; i += step) {
    body.textContent = text.slice(0, i);
    scrollDown();
    await sleep(12);
  }
  body.innerHTML = markdown(text);
  scrollDown();
}

// a picture Lala made: shown in the chat, click to open full size, with a download link
function addImage(ev) {
  const d = document.createElement("div");
  d.className = "msg agent image-msg";
  d.innerHTML = `<div class="who"><span></span></div>
    <a class="gen-img" target="_blank" rel="noopener"><img alt=""></a>
    <div class="img-meta"><span class="muted"></span><a class="img-dl" download>⬇️ Download</a></div>`;
  d.querySelector(".who span").textContent = `${state.speaker || state.name} made a picture`;
  const img = d.querySelector("img");
  img.src = ev.url; img.alt = ev.prompt;
  img.onload = scrollDown;
  d.querySelector(".gen-img").href = ev.url;
  d.querySelector(".img-dl").href = ev.url;
  d.querySelector(".img-dl").setAttribute("download", `lala-${ev.name}`);
  const MODEL_NAMES = { "microsoft/mai-image-2.7": "Microsoft MAI-Image 2.7", zimage: "Z-Image Turbo", flux: "FLUX",
    "basic (no key)": "basic free model (no key)" };
  d.querySelector(".img-meta .muted").textContent = ev.backend === "local" ? "🖥️ made on your PC"
    : `🌐 ${MODEL_NAMES[ev.model] || ev.model || "Pollinations"} · via Pollinations`;
  d.title = ev.prompt;
  $("feed").append(d); scrollDown();
}

// a file Lala made (Word, PDF, PowerPoint, video): a card with a download button
function addFile(ev) {
  const icons = { docx: "📘", pdf: "📕", pptx: "📙", mp4: "🎬" };
  const size = ev.size > 1048576 ? (ev.size / 1048576).toFixed(1) + " MB" : Math.max(1, Math.round(ev.size / 1024)) + " KB";
  const extra = ev.pages ? ` · ${ev.pages} page${ev.pages === 1 ? "" : "s"}` : ev.seconds ? ` · ${ev.seconds} s`
    : ev.slides ? ` · ${ev.slides} slides` : "";
  const d = document.createElement("div");
  d.className = "msg agent file-msg";
  d.innerHTML = `<div class="who"><span></span></div>
    <div class="file-card"><span class="file-icon">${icons[ev.kind] || "📄"}</span>
      <div class="file-main"><b></b><span class="muted"></span></div></div>
    ${ev.kind === "mp4" ? '<video class="file-video" controls preload="metadata"></video>' : ""}
    <div class="file-actions"><a class="file-dl" download>⬇️ Download</a>
      ${ev.kind === "pdf" || ev.kind === "mp4" ? '<a class="file-open" target="_blank" rel="noopener">Open</a>' : ""}</div>`;
  d.querySelector(".who span").textContent = `${state.speaker || state.name} made a file`;
  d.querySelector(".file-main b").textContent = ev.name;
  d.querySelector(".file-main .muted").textContent = `${ev.label}${extra} · ${size}`;
  const url = encodeURI(ev.url);
  d.querySelector(".file-dl").href = url;
  d.querySelector(".file-dl").setAttribute("download", ev.name);
  d.querySelector(".file-open")?.setAttribute("href", url);
  const v = d.querySelector("video");
  if (v) { v.src = url; v.onloadedmetadata = scrollDown; }
  $("feed").append(d); scrollDown();
}

function addThought(text) {
  const d = document.createElement("details");
  d.className = "thought";
  d.innerHTML = `<summary>💭 ${escapeHtml(state.speaker || state.name)} is thinking… (tap to peek)</summary><div></div>`;
  d.querySelector("div").textContent = text;
  $("feed").append(d);
}

function addToolCall(ev) {
  const d = document.createElement("div");
  d.className = "tool pending"; d.id = "tool-" + ev.id; d.dataset.name = ev.name;
  const icon = TOOL_ICONS[ev.name] || "🛠️";
  d.innerHTML = `<div class="head-line"><span>${icon}</span><span></span></div><div class="args"></div><div class="result"></div>`;
  d.querySelector(".head-line span:last-child").textContent = ev.name.replace(/_/g, " ");
  const args = Object.entries(ev.input || {}).map(([k, v]) => `${k}: ${typeof v === "string" ? v : JSON.stringify(v)}`).join(" · ");
  d.querySelector(".args").textContent = args;
  $("feed").append(d);
}

function fillToolResult(ev) {
  const d = document.getElementById("tool-" + ev.id);
  if (!d) return;
  d.classList.remove("pending");
  const r = d.querySelector(".result");
  r.classList.toggle("err", !!ev.error);
  if (Array.isArray(ev.result)) {
    r.innerHTML = ev.result.map((h) => `• <a href="${encodeURI(h.url)}" target="_blank" rel="noopener">${escapeHtml(h.title || h.url)}</a>`).join("<br>");
  } else {
    r.textContent = String(ev.result ?? "").slice(0, 400);
  }
}

function showDice(ev) {
  const last = $("feed").querySelector('.tool[data-name="roll_dice"]:not(.has-dice)');
  if (!last) return;
  last.classList.add("has-dice");
  const row = document.createElement("div");
  row.className = "dice-row";
  for (const n of ev.rolls) {
    const die = document.createElement("div");
    die.className = "die"; die.textContent = n;
    row.append(die);
  }
  last.append(row);
}

// ---------------------------------------------------------------- brains, feedback & memory
// 🌐 Allow internet: saved on the server, so it covers everything Lala does online
async function loadInternet() {
  try { $("web").checked = (await (await fetch("/api/settings/internet")).json()).allowed; } catch {}
}
$("web").addEventListener("change", async () => {
  const allowed = $("web").checked;
  try {
    await fetch("/api/settings/internet", { method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ allowed }) });
  } catch { toast("⚠️ Couldn't save the internet setting"); return; }
  if (!allowed && $("brain").value === "claude") {
    $("brain").value = "local";
    window.deskSaveSettings?.();
    toast("🔌 Internet off: switched to the free local brain (the Claude brain runs online)");
  } else toast(allowed ? "🌐 Internet on" : "🔌 Internet off: Lala won't go online");
  window.library?.refresh();
});
loadInternet();

// 🎨 Online pictures: its own switch, independent of 🌐 Allow internet
(async () => {
  try { $("pics").checked = (await (await fetch("/api/settings/pictures")).json()).allowed; } catch {}
})();
$("pics").addEventListener("change", async () => {
  const allowed = $("pics").checked;
  try {
    await fetch("/api/settings/pictures", { method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ allowed }) });
    toast(allowed ? "🎨 Online pictures on (even with the internet switch off)" : "🎨 Online pictures off");
  } catch { toast("⚠️ Couldn't save the pictures setting"); }
});

// ---------------------------------------------------------------- map / trading desk panel (hidden by default)
// The chat fills the middle when the panel is hidden; 🗺️ Map and 📈 Trading desk bring it back.
function stageOpen() { return !document.body.classList.contains("stage-off"); }
function currentTab() { return $("tab-desk")?.classList.contains("hidden") ? "chat" : "desk"; }
function setStage(open, tab = "chat") {
  document.body.classList.toggle("stage-off", !open);
  localSet("lala_view", open ? tab : "off");
  if (open) {
    window.showTab?.(tab);
    setTimeout(() => window.dispatchEvent(new Event("resize")), 60);   // the map and 3D views re-measure themselves
  }
  viewButtons();
}
function viewButtons() {
  const open = stageOpen(), tab = currentTab();
  $("show-map").textContent = open && tab === "chat" ? "✕ Hide map" : "🗺️ Map";
  $("show-desk").textContent = open && tab === "desk" ? "✕ Hide desk" : "📈 Trading desk";
  $("show-map").classList.toggle("on", open && tab === "chat");
  $("show-desk").classList.toggle("on", open && tab === "desk");
}
$("show-map").onclick = () => setStage(!(stageOpen() && currentTab() === "chat"), "chat");
$("show-desk").onclick = () => setStage(!(stageOpen() && currentTab() === "desk"), "desk");
$("hide-stage").onclick = () => setStage(false);
document.querySelectorAll(".tab").forEach((b) => b.addEventListener("click", () => setTimeout(viewButtons, 0)));
window.showMap = () => { if (!(stageOpen() && currentTab() === "chat")) setStage(true, "chat"); };
{
  const saved = localGet("lala_view");
  document.body.classList.toggle("stage-off", saved !== "chat" && saved !== "desk");   // right away: no flash
  viewButtons();
  // the trading desk's script loads after this one: pick the saved tab once everything is in
  window.addEventListener("DOMContentLoaded", () => { if (saved === "chat" || saved === "desk") setStage(true, saved); });
}
// when Lala has something to show on the map while it's hidden: a button in the chat to open it
let mapChipShown = false;
function offerMap(label = "🗺️ Show on map") {
  if (stageOpen() && currentTab() === "chat") return;
  if (mapChipShown) return;
  mapChipShown = true;
  const d = document.createElement("div");
  d.className = "map-chip";
  const b = document.createElement("button");
  b.type = "button"; b.className = "ghost"; b.textContent = label;
  b.onclick = () => { window.showMap(); d.remove(); };
  d.append(b);
  $("feed").append(d); scrollDown();
}

async function checkBrains() {
  try {
    const b = await (await fetch("/api/brains")).json();
    const opt = $("brain").querySelector('option[value="local"]');
    const l = b.local;
    const cloud = $("brain").querySelector('option[value="claude"]');
    cloud.textContent = b.claude.configured ? "☁️ Claude (smartest)" : "☁️ Claude (needs API key)";
    // no API key but Ollama is ready: start on the free brain unless the user chose otherwise
    if (!b.claude.configured && l.available && l.installed && !localGet("lala_brain")) {
      $("brain").value = "local";
      window.deskSaveSettings?.();
    }
    if (!l.available) {
      opt.textContent = "🏠 Free local (Ollama not running)";
      opt.title = `Install Ollama from ollama.com and start it, then run: ollama pull ${l.model}`;
    } else if (!l.installed) {
      opt.textContent = `🏠 Free local (model ${l.model} not installed)`;
    } else {
      opt.textContent = `🏠 Free local · ${l.model.replace(/:latest$/, "")}${l.cpu_only ? " (no GPU: slow)" : ""}`;
    }
    // the Model menu: every chat model you have in Ollama
    const pick = $("local-model");
    const models = l.chat_models || [];
    pick.innerHTML = `<option value="">Automatic${l.chosen_by === "auto" && l.installed ? ` (${escapeHtml(l.model)})` : ""}</option>` +
      models.map((m) => `<option value="${escapeHtml(m)}">${escapeHtml(m.replace(/:latest$/, ""))}</option>`).join("");
    const current = l.chosen_by === "auto" ? "" : models.find((m) => m === l.model || m === `${l.model}:latest`) || "";
    pick.value = current;
    $("model-pick").classList.toggle("hidden", $("brain").value !== "local" || !l.available || !models.length);
  } catch {}
}
$("local-model").addEventListener("change", async () => {
  const model = $("local-model").value;
  try {
    const res = await fetch("/api/settings/local-model", { method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ model }) });
    const body = await res.json();
    if (!res.ok) throw new Error(body.detail);
    toast(`🏠 Free brain: ${model ? model.replace(/:latest$/, "") : "automatic (" + body.model + ")"} — loading it…`);
  } catch (err) { toast("⚠️ " + err.message); }
  checkBrains();
});

function addFeedback(turnId) {
  const msgs = $("feed").querySelectorAll(".msg.agent");
  const host = msgs[msgs.length - 1];
  if (!host || host.querySelector(".feedback")) return;
  const bar = document.createElement("div");
  bar.className = "feedback";
  bar.innerHTML = `<span>Helpful?</span><button class="up" title="Good answer">👍</button><button class="down" title="Teach Lala">👎</button>
    <form class="teach hidden"><input maxlength="300" placeholder="What should Lala do differently next time?"><button>Teach</button></form>`;
  host.append(bar);
  const send = async (rating, comment = "") => {
    bar.querySelectorAll("button").forEach((b) => (b.disabled = true));
    try {
      const res = await fetch("/api/feedback", { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ player_id: state.player_id, turn_id: turnId, rating, comment }) });
      const body = await res.json();
      bar.innerHTML = rating === "up" ? "<span>Thanks! 💙</span>" : "<span>Got it, Lala will do better.</span>";
      if (body.lesson) { toast(`📚 Lala learned: ${body.lesson}`); }
      if (rating === "up") { setMood("happy"); window.lalaAvatar?.gesture("dance"); say("Glad that helped!"); }
      else { setMood("sad"); window.lalaAvatar?.gesture("nod"); say("I'll remember that!"); }
      renderMemory(body.memory);
    } catch (err) { bar.querySelector("span").textContent = "⚠️ " + err.message; }
  };
  bar.querySelector(".up").onclick = () => send("up");
  bar.querySelector(".down").onclick = () => {
    const form = bar.querySelector(".teach");
    form.classList.remove("hidden"); form.querySelector("input").focus();
  };
  bar.querySelector(".teach").onsubmit = (e) => { e.preventDefault(); send("down", bar.querySelector("input").value); };
  scrollDown();
}

async function loadMemory() {
  try { renderMemory(await (await fetch(`/api/memory?player_id=${state.player_id}`)).json()); } catch {}
}

function renderMemory(m) {
  if (!m) return;
  $("mem-score").textContent = `👍 ${m.ratings?.up || 0} · 👎 ${m.ratings?.down || 0}`;
  const groups = [["facts", "About you"], ["lessons", "Lessons from your feedback"], ["trading", "Trading lessons"]];
  const box = $("memory");
  box.innerHTML = "";
  for (const [kind, title] of groups) {
    if (!m[kind]?.length) continue;
    const g = document.createElement("div");
    g.className = "mem-group";
    g.innerHTML = `<b>${title}</b>`;
    m[kind].forEach((item, i) => {
      const row = document.createElement("div");
      row.className = "mem-item";
      row.innerHTML = `<span></span><button title="Forget this">✕</button>`;
      row.querySelector("span").textContent = item.text;
      row.querySelector("button").onclick = async () => {
        renderMemory(await (await fetch(`/api/memory/${kind}/${i}?player_id=${state.player_id}`, { method: "DELETE" })).json());
      };
      g.append(row);
    });
    box.append(g);
  }
  if (!box.children.length) box.innerHTML = '<p class="empty">Nothing learned yet. Rate his answers to teach him!</p>';
}

// ---------------------------------------------------------------- side panels
function renderPlan(plan, completed) {
  const ol = $("plan");
  if (!plan || !plan.length) { ol.innerHTML = '<li class="empty">No active quest.</li>'; return; }
  ol.innerHTML = "";
  plan.forEach((s, i) => {
    const li = document.createElement("li");
    li.textContent = s.text;
    if (s.done) li.classList.add("done");
    if (completed === i + 1) li.classList.add("just-done");
    ol.append(li);
  });
  if (completed && plan.every((s) => s.done)) { confetti(); toast("🗺️ Quest complete!"); }
}

function renderNotes(notes) {
  const box = $("notes");
  if (!notes || !notes.length) { box.innerHTML = '<p class="empty">Nothing saved yet.</p>'; return; }
  box.innerHTML = "";
  for (const n of notes) {
    const d = document.createElement("div");
    d.className = "note";
    d.innerHTML = "<b></b><span></span>";
    d.querySelector("b").textContent = n.title;
    d.querySelector("span").textContent = n.content;
    box.append(d);
  }
}

function renderBadges(badges) {
  $("badges").innerHTML = badges && badges.length ? "" : '<p class="empty">Impress your buddy to earn badges!</p>';
  (badges || []).forEach(addBadge);
}

function addBadge(b) {
  const box = $("badges");
  box.querySelector(".empty")?.remove();
  const d = document.createElement("div");
  d.className = "badge"; d.title = b.reason;
  d.innerHTML = '<span class="e"></span><span class="n"></span>';
  d.querySelector(".e").textContent = b.emoji;
  d.querySelector(".n").textContent = b.name;
  box.append(d);
}

function renderStats(s, celebrate) {
  const prevLevel = state.level;
  state.level = s.level;
  $("level").textContent = s.level;
  $("xp-text").textContent = `${s.xp} XP`;
  $("xp-bar").style.width = `${s.xp % 100}%`;
  $("missions").textContent = s.missions;
  if (celebrate && s.level > prevLevel) { confetti(); toast(`⭐ Level up! Your buddy is now level ${s.level}`); setMood("excited"); }
}

function setEnergy(left, max) {
  $("energy-text").textContent = `${left} / ${max}`;
  $("energy-bar").style.width = `${(left / max) * 100}%`;
  $("energy-bar").classList.toggle("low", left / max < 0.3);
}

function fmtQty(q) { return Number.isInteger(q) ? String(q) : q.toFixed(4).replace(/0+$/, ""); }

// ---------------------------------------------------------------- face
function setMood(mood) {
  window.lalaAvatar?.setMood(mood);
  const face = FACES[mood] || FACES.happy;
  const av = $("avatar");
  av.setAttribute("class", `avatar mood-${mood}${busy ? " working" : ""}`);
  const mouth = av.querySelector(".mouth");
  mouth.setAttribute("d", face.mouth);
  mouth.style.fill = face.fill ? "var(--face)" : "none";
  av.querySelectorAll(".eye").forEach((e) => e.setAttribute("ry", face.eye));
  $("mood-text").textContent = mood;
}

function pop() {
  window.lalaAvatar?.gesture("hop");
  const av = $("avatar");
  av.classList.remove("pop"); void av.getBoundingClientRect(); av.classList.add("pop");
}

function say(text) {
  if (!text) return;
  const s = $("speech");
  s.textContent = text; s.classList.remove("hidden");
  clearTimeout(speechTimer);
  speechTimer = setTimeout(() => s.classList.add("hidden"), 3500);
}

function toast(text) {
  const t = $("toast");
  t.textContent = text; t.classList.remove("hidden");
  t.style.animation = "none"; void t.offsetWidth; t.style.animation = "";
  clearTimeout(t._timer);
  t._timer = setTimeout(() => t.classList.add("hidden"), 2800);
}

// ---------------------------------------------------------------- confetti
function confetti() {
  const c = $("confetti"), ctx = c.getContext("2d");
  c.width = innerWidth; c.height = innerHeight;
  const colors = ["#ff7ad9", "#7af0ff", "#ffd166", "#5ef2a0", "#c79bff"];
  const bits = Array.from({ length: 140 }, () => ({
    x: innerWidth / 2 + (Math.random() - 0.5) * 200, y: innerHeight / 3,
    vx: (Math.random() - 0.5) * 14, vy: Math.random() * -14 - 4,
    r: Math.random() * 6 + 4, rot: Math.random() * 6, color: colors[(Math.random() * colors.length) | 0],
  }));
  let frames = 0;
  (function tick() {
    ctx.clearRect(0, 0, c.width, c.height);
    for (const b of bits) {
      b.vy += 0.35; b.x += b.vx; b.y += b.vy; b.rot += 0.2;
      ctx.save(); ctx.translate(b.x, b.y); ctx.rotate(b.rot);
      ctx.fillStyle = b.color; ctx.fillRect(-b.r / 2, -b.r / 4, b.r, b.r / 2);
      ctx.restore();
    }
    if (++frames < 150) requestAnimationFrame(tick); else ctx.clearRect(0, 0, c.width, c.height);
  })();
}

// ---------------------------------------------------------------- tiny markdown
function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch]));
}
function inline(s) {
  return s
    .replace(/`([^`]+)`/g, "<code>$1</code>")
    .replace(/\*\*([^*]+)\*\*/g, "<b>$1</b>")
    .replace(/(^|[^*])\*([^*\n]+)\*/g, "$1<i>$2</i>");
}
function markdown(src) {
  const parts = escapeHtml(src).split(/```(?:\w+)?\n?/);
  return parts.map((part, i) => {
    if (i % 2) return `<pre><code>${part}</code></pre>`;
    const out = []; let list = null;
    for (const line of part.split("\n")) {
      const m = line.match(/^\s*(?:[-*•]|\d+\.)\s+(.*)/);
      if (m) { if (!list) { list = []; } list.push(`<li>${inline(m[1])}</li>`); continue; }
      if (list) { out.push(`<ul>${list.join("")}</ul>`); list = null; }
      const h = line.match(/^#{1,4}\s+(.*)/);
      if (h) out.push(`<p><b>${inline(h[1])}</b></p>`);
      else if (line.trim()) out.push(`<p>${inline(line)}</p>`);
    }
    if (list) out.push(`<ul>${list.join("")}</ul>`);
    return out.join("");
  }).join("");
}

init();
