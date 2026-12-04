// Lala's voice: the startup greeting, asking new people what to call them, speaking his replies
// out loud, and hands-free talk mode (listen -> send -> speak -> listen again).
// Uses the browser's built-in speech: speechSynthesis (every modern browser) and
// SpeechRecognition (Chrome, Edge, Safari).
(() => {
  const $ = (id) => document.getElementById(id);
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  const synth = window.speechSynthesis;
  const store = {
    get(k) { try { return localStorage.getItem(k); } catch { return null; } },
    set(k, v) { try { localStorage.setItem(k, v); } catch {} },
  };

  let talk = false;          // hands-free conversation mode
  let listening = false;
  let rec = null;
  let pending = 0;           // utterances still queued
  let missionRunning = false;
  let voice = null;
  let userName = null;
  let onceHeard = null;      // one-shot listener (asking for a name)
  let shownWelcome = false;

  // ------------------------------------------------------------ choosing his voice
  const MALE = /\b(male|man|david|mark|guy|daniel|alex|fred|aaron|arthur|thomas|tom|ryan|christopher|eric|andrew|brian|george|james|matthew|liam|oliver|reed|rishi|ravi|prabhat|aditya)\b/i;
  const FEMALE = /\b(female|woman|zira|samantha|victoria|karen|moira|tessa|susan|hazel|aria|jenny|libby|sonia|natasha|fiona|serena|ava|allison|emma|joanna|salli|kimberly|ivy|kendra|veena|catherine|heera|kalpana|neerja|swara)\b/i;
  function englishVoices() {
    const all = synth ? synth.getVoices() : [];
    const en = all.filter((v) => /^en/i.test(v.lang));
    return en.length ? en : all;
  }
  function scoreVoice(v) {
    let s = 0;
    if (MALE.test(v.name)) s += 10;
    if (FEMALE.test(v.name)) s -= 10;
    if (/natural|neural|online|google/i.test(v.name)) s += 3;   // nicer-sounding voices
    if (v.lang === (navigator.language || "en-US")) s += 2;
    return s;
  }
  function loadVoices() {
    const list = englishVoices();
    const sel = $("voice-select");
    if (!sel) return;
    sel.classList.toggle("hidden", !list.length);  // no system voices installed
    if (!list.length) return;
    const saved = store.get("lala_voice");
    voice = list.find((v) => v.name === saved) || [...list].sort((a, b) => scoreVoice(b) - scoreVoice(a))[0];
    sel.innerHTML = list.map((v) => `<option ${v === voice ? "selected" : ""}>${v.name.replace(/</g, "")}</option>`).join("");
  }
  if (synth) { loadVoices(); synth.onvoiceschanged = loadVoices; }
  $("voice-select")?.addEventListener("change", (e) => {
    voice = englishVoices().find((v) => v.name === e.target.value) || voice;
    store.set("lala_voice", voice?.name || "");
    speak("Hi! This is how I sound now.");
  });
  const speakOn = () => $("speak-on")?.checked !== false;
  $("speak-on")?.addEventListener("change", (e) => { store.set("lala_speak", e.target.checked ? "1" : "0"); if (!e.target.checked) stopSpeaking(); });
  if (store.get("lala_speak") === "0" && $("speak-on")) $("speak-on").checked = false;

  // ------------------------------------------------------------ speaking
  // Turn Lala's markdown answer into what he should say: one entry per line (bullets, numbered steps,
  // headings, table rows each become their own sentence, so he pauses between them instead of running
  // them together), with symbols, links and emoji left out.
  function clean(text) {
    const lines = String(text)
      .replace(/```[\s\S]*?```/g, "\n")
      .replace(/\[(.*?)\]\(.*?\)/g, "$1")
      .replace(/https?:\/\/\S+/g, "a link")
      .split(/\n+/);
    const out = [];
    for (let line of lines) {
      if (/^\s*\|?\s*:?-{3,}/.test(line)) continue;                       // table divider |---|---|
      line = line
        .replace(/^\s*(?:[-*•+]|\d{1,2}[.)])\s+/, "")                     // bullet or "1." / "1)" marker
        .replace(/^\s*#{1,6}\s*/, "")                                       // heading
        .replace(/^\s*>\s?/, "")                                            // quote
        .replace(/\s*\|\s*/g, ", ").replace(/^,\s*|,\s*$/g, "")            // table cells
        .replace(/[*_`#~]/g, "")
        .replace(/\p{Extended_Pictographic}|\uFE0F|\u200D/gu, "")
        .replace(/\s*(→|->|—)\s*/g, ", ")
        .replace(/\s+/g, " ")
        .trim();
      if (!/[\p{L}\p{N}]/u.test(line)) continue;
      // every line ends a sentence, so the voice takes a breath before the next bullet
      line = line.replace(/[:;,]$/, "");
      if (!/[.!?]["')\]]?$/.test(line)) line += ".";
      out.push(line);
    }
    return out;
  }
  // Short pieces: some browsers stop long utterances half-way, and a new utterance always gets a clear pause.
  // Each line is spoken on its own; long lines are split at sentence ends (not inside "$3.09" or "e.g."),
  // and very long sentences at commas.
  function chunks(lines) {
    const out = [];
    for (const line of lines) {
      const sentences = line.split(/(?<=[.!?]["')\]]?)\s+(?=["'(\[]?[\p{Lu}\p{N}$£€])/u);
      let cur = "";
      for (let sen of sentences) {
        while (sen.length > 220) {                       // a very long sentence: break at a comma
          const cut = sen.lastIndexOf(", ", 200);
          if (cut < 60) break;
          if (cur) { out.push(cur); cur = ""; }
          out.push(sen.slice(0, cut + 1)); sen = sen.slice(cut + 2);
        }
        if (cur && (cur + " " + sen).length > 180) { out.push(cur); cur = sen; }
        else cur = cur ? cur + " " + sen : sen;
      }
      if (cur) out.push(cur);
    }
    return out;
  }
  function speak(text, onDone, opts = {}) {
    const lines = clean(text);
    if (!synth || (!speakOn() && !opts.force) || !lines.length) { onDone?.(); afterSpeech(); return; }
    stopListening();
    const parts = chunks(lines);
    for (const [i, piece] of parts.entries()) {
      const u = new SpeechSynthesisUtterance(piece);
      if (voice) { u.voice = voice; u.lang = voice.lang; }
      u.rate = 1.03; u.pitch = 0.95;
      pending++;
      setUi();
      let done = false;
      const finish = () => {
        if (done) return;
        done = true; clearTimeout(timer);
        pending = Math.max(0, pending - 1);
        if (i === parts.length - 1) onDone?.();
        if (!pending) afterSpeech();
        setUi();
      };
      // safety net: some speech engines never report "end"
      const timer = setTimeout(finish, piece.length * 95 + 4000);
      // lip-sync: the 3D Lala mouths exactly this piece, re-syncing on every word the engine reports
      u.onstart = () => window.lalaAvatar?.lipStart(piece, u.rate);
      u.onboundary = (e) => { if (e.name === "word" || !e.name) window.lalaAvatar?.lipAt(e.charIndex); };
      u.onend = () => { window.lalaAvatar?.lipEnd(); finish(); };
      u.onerror = () => { window.lalaAvatar?.lipEnd(); finish(); };
      synth.speak(u);
    }
  }
  function stopSpeaking() {
    window.lalaAvatar?.lipEnd();
    if (synth) synth.cancel();
    pending = 0;
    setUi();
  }
  function afterSpeech() {
    if (talk && !missionRunning && !pending) setTimeout(() => { if (talk && !pending && !missionRunning) startListening(); }, 250);
  }

  // ------------------------------------------------------------ listening
  function startListening(oneShot) {
    if (!SR) { window.toastFromCity?.("Voice input works in Chrome, Edge or Safari."); talk = false; setUi(); return; }
    if (listening) return;
    if (oneShot) onceHeard = oneShot;
    rec = new SR();
    rec.lang = navigator.language || "en-US";
    rec.interimResults = true;
    rec.continuous = false;
    const target = onceHeard ? $("hello-input") : $("input");
    rec.onresult = (e) => {
      let text = "";
      let final = false;
      for (const r of e.results) { text += r[0].transcript; final = final || r.isFinal; }
      target.value = text;
      if (final) heard(text.trim());
    };
    rec.onerror = (e) => {
      listening = false;
      if (e.error === "not-allowed" || e.error === "service-not-allowed") {
        talk = false; onceHeard = null;
        window.toastFromCity?.("🎤 Microphone blocked: allow it in the browser's address bar.");
      }
      setUi();
    };
    rec.onend = () => {
      listening = false;
      setUi();
      if (talk && !missionRunning && !pending && !onceHeard) setTimeout(() => talk && !listening && !pending && !missionRunning && startListening(), 400);
    };
    try { rec.start(); listening = true; } catch { listening = false; }
    setUi();
  }
  function stopListening() {
    if (rec && listening) { try { rec.abort(); } catch {} }
    listening = false;
    setUi();
  }

  function heard(text) {
    if (!text) return;
    if (onceHeard) { const cb = onceHeard; onceHeard = null; stopListening(); cb(text); return; }
    stopListening();
    const lower = text.toLowerCase().replace(/[.!?,]/g, "").trim();
    if (/^(stop|stop it|stop conversation|end conversation|end the conversation|cancel that|that's enough|thats enough)$/.test(lower)) {
      $("input").value = "";
      window.stopConversation ? window.stopConversation() : stopAll();
      return;
    }
    if (/^(stop listening|stop talking|goodbye|bye|that's all|thats all)\b/.test(lower)) {
      talk = false; setUi();
      $("input").value = "";
      speak(`Okay${userName ? ", " + userName : ""}! Tap the microphone when you want to talk again.`);
      return;
    }
    const card = [...document.querySelectorAll(".trip-card")].pop();
    const go = card?.querySelector(".go:not([disabled])");
    if (go && /^(yes|yeah|yep|sure|ok|okay|let's go|lets go|go|drive|take me there)\b/.test(lower)) {
      $("input").value = ""; go.click(); return;
    }
    if (go && /^(no|nope|cancel|don't|dont|never mind|nevermind)\b/.test(lower)) {
      $("input").value = ""; card.querySelector(".cancel").click(); speak("No problem, we'll stay here."); return;
    }
    window.sendMessage(text);
  }

  // ------------------------------------------------------------ mic button & UI state
  function stopAll() {
    talk = false;
    onceHeard = null;
    stopListening();
    stopSpeaking();
    setUi();
  }

  function setUi() {
    window.updateStop?.();
    window.lalaAvatar?.setTalking(pending > 0);
    window.lalaAvatar?.setListening(listening);
    const mic = $("mic");
    if (!mic) return;
    mic.classList.toggle("listening", listening);
    mic.classList.toggle("speaking", pending > 0);
    mic.classList.toggle("on", talk);
    mic.textContent = listening ? "👂" : pending > 0 ? "🔊" : "🎤";
    mic.title = listening ? "Listening… tap to stop" : pending > 0 ? "Lala is talking: tap to interrupt" :
      talk ? "Talk mode on: tap to turn off" : "Talk to Lala";
    const status = $("talk-status");
    if (status) {
      status.textContent = listening ? "Listening…" : pending > 0 ? "Lala is speaking…" : talk ? (missionRunning ? "Lala is thinking…" : "Talk mode on") : "";
      status.classList.toggle("hidden", !status.textContent);
    }
  }
  $("mic")?.addEventListener("click", () => {
    if (pending > 0) { stopSpeaking(); talk = true; startListening(); return; }   // interrupt him
    if (listening || talk) { talk = false; stopListening(); setUi(); return; }
    talk = true; startListening();
  });
  if (!SR) { const m = $("mic"); if (m) m.title = "Voice input works in Chrome, Edge or Safari"; }

  // ------------------------------------------------------------ welcome & names
  async function showWelcome() {
    const box = $("hello");
    box.classList.remove("hidden");
    $("hello-name").classList.add("hidden");
    $("hello-start").classList.add("hidden");
    $("hello-talk").checked = store.get("lala_talk") !== "0" && !!SR;
    if (!SR) $("hello-talk").parentElement.classList.add("hidden");
    const { profiles } = await (await fetch("/api/profiles")).json();
    const people = $("hello-people");
    people.innerHTML = "";
    if (!profiles.length) {
      $("hello-title").textContent = "Hi, I'm Lala! 👋";
      $("hello-text").textContent = "Your personal assistant. Tap below to meet me.";
      $("hello-start").classList.remove("hidden");
      $("hello-start").onclick = () => askName(window.getPlayerId());
      return;
    }
    $("hello-title").textContent = "Welcome back! 👋";
    $("hello-text").textContent = "Who's with Lala today?";
    const current = window.getPlayerId();
    const ordered = [...profiles].sort((a, b) => (b.player_id === current) - (a.player_id === current));
    for (const p of ordered) {
      const row = document.createElement("div");
      row.className = "person-row";
      const b = document.createElement("button");
      b.className = "person";
      b.innerHTML = `<span>🙂</span><b></b>`;
      b.querySelector("b").textContent = `I'm ${p.name}`;
      b.onclick = () => choose(p.player_id, p.name, false, p.adult);
      const del = document.createElement("button");
      del.className = "person-del";
      del.type = "button";
      del.title = `Remove ${p.name}`;
      del.setAttribute("aria-label", `Remove ${p.name}`);
      del.textContent = "🗑";
      del.onclick = () => confirmRemove(row, p);
      row.append(b, del);
      people.append(row);
    }
    const add = document.createElement("button");
    add.className = "person new";
    add.innerHTML = "<span>➕</span><b>Someone new</b>";
    add.onclick = () => askName(profiles.some((p) => p.player_id === current) ? "" : current);
    people.append(add);
  }

  function confirmRemove(row, p) {
    row.classList.add("confirm");
    row.innerHTML = `<div class="person-confirm"><span></span>
      <button type="button" class="yes">Remove</button><button type="button" class="no">Keep</button></div>`;
    row.querySelector("span").textContent = `Remove ${p.name} and everything Lala learned about them?`;
    row.querySelector(".no").onclick = () => showWelcome();
    row.querySelector(".yes").onclick = async () => {
      await fetch(`/api/profile/${p.player_id}`, { method: "DELETE" });
      if (p.player_id === window.getPlayerId()) setName(null);
      showWelcome();
    };
  }

  function askName(pid) {
    store.set("lala_talk", $("hello-talk").checked ? "1" : "0");
    $("hello-people").innerHTML = "";
    $("hello-start").classList.add("hidden");
    $("hello-title").textContent = "Hi, I'm Lala! 👋";
    $("hello-text").textContent = "How would you like me to address you?";
    const form = $("hello-name");
    form.classList.remove("hidden");
    form.dataset.pid = pid || "";
    $("hello-input").value = "";
    $("hello-input").focus();
    speak("Hi, I'm Lala! How would you like me to address you?", () => {
      if ($("hello-talk").checked && SR) startListening(gotSpokenName);
    });
  }

  function gotSpokenName(text) {
    const name = cleanName(text);
    $("hello-input").value = name;
    $("hello-confirm").classList.add("pulse");
    speak(`Did I get that right? ${name}. Tap "That's me", or fix the spelling.`);
  }
  const cleanName = (raw) => raw.replace(/^(please\s+|you can\s+|just\s+)*(call me|my name is|my name's|i am|i'm|it's|it is)\s+/i, "")
    .replace(/[.!?,"]/g, "").trim().split(/\s+/).slice(0, 3).map((w) => w[0]?.toUpperCase() + w.slice(1)).join(" ");

  $("hello-mic")?.addEventListener("click", () => { stopSpeaking(); startListening(gotSpokenName); });
  $("hello-name")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const name = cleanName($("hello-input").value);
    if (!name) { $("hello-input").focus(); return; }
    try {
      const res = await fetch("/api/profile", { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ player_id: e.target.dataset.pid || "", name }) });
      const prof = await res.json();
      if (!res.ok) throw new Error(prof.detail);
      await choose(prof.player_id, prof.name, true);
    } catch (err) { $("hello-text").textContent = "⚠️ " + err.message; }
  });

  // "Are you 18 or older?" asked once per person; only a yes unlocks adult topics
  function askAge(name) {
    return new Promise((resolve) => {
      $("hello-people").innerHTML = "";
      $("hello-name").classList.add("hidden");
      $("hello-start").classList.add("hidden");
      $("hello-title").textContent = `One quick question, ${name}`;
      $("hello-text").textContent = "Are you 18 or older?";
      const row = document.createElement("div");
      row.className = "age-row";
      row.innerHTML = `<button type="button" class="age-yes">✅ Yes, I'm 18+</button>
        <button type="button" class="age-no ghost">No, I'm under 18</button>
        <small>Adult topics are only for people who are 18 or older. To change your answer later, remove and re-add your profile under "switch".</small>`;
      row.querySelector(".age-yes").onclick = () => resolve(true);
      row.querySelector(".age-no").onclick = () => resolve(false);
      $("hello-people").append(row);
      speak(`One quick question, ${name}. Are you eighteen or older?`);
    });
  }

  async function choose(pid, name, isNew = false, adult = null) {
    store.set("lala_talk", $("hello-talk").checked ? "1" : "0");
    if (adult !== true && adult !== false) {
      const answer = await askAge(name);
      await fetch(`/api/profile/${pid}/age`, { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ adult: answer }) }).catch(() => {});
      stopSpeaking();
    }
    $("hello").classList.add("hidden");
    stopListening();
    await window.switchPlayer(pid);
    setName(name);
    fetch(`/api/profile/${pid}/seen`, { method: "POST" }).catch(() => {});
    greet(isNew);
  }

  function greet(isNew) {
    const text = isNew ? `Nice to meet you, ${userName}! How may I help you?` : `Hello ${userName}! How may I help you?`;
    window.addLalaLine?.(text);
    window.lalaAvatar?.gesture("wave");
    talk = $("hello-talk").checked && !!SR;
    setUi();
    speak(text, () => window.realMap?.promptIfNeeded());   // then ask for location if it's off
  }

  function setName(name) {
    userName = name;
    const el = $("user-name");
    if (el) el.textContent = name || "you";
  }
  $("switch-user")?.addEventListener("click", (e) => { e.preventDefault(); talk = false; stopListening(); stopSpeaking(); showWelcome(); });

  window.addEventListener("player-ready", () => { if (!shownWelcome) { shownWelcome = true; showWelcome(); } });

  window.voice = {
    speak,
    // the 🔁 button: read an answer again (even if "Speak" is off)
    repeat(text) { stopSpeaking(); speak(text, null, { force: true }); },
    stopAll,
    isActive: () => talk || listening || pending > 0,
    missionStarted() { missionRunning = true; stopListening(); setUi(); },
    missionDone() { missionRunning = false; setUi(); afterSpeech(); },
    setName(name) { setName(name); },
  };
})();
