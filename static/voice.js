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

  // ------------------------------------------------------------ languages
  // Lala answers, listens and speaks in the chosen language. "Auto" = he replies in whatever language you use,
  // and picks a voice from each reply's script (Urdu script, Devanagari, Hangul…).
  const LANGS = {
    auto: { name: "🌍 Auto (match me)" },
    en: { name: "English", tag: "en-US" },
    ur: { name: "اردو · Urdu", tag: "ur-PK", hello: "السلام علیکم {n}! میں آپ کی کیا مدد کر سکتا ہوں؟" },
    hi: { name: "हिन्दी · Hindi", tag: "hi-IN", hello: "नमस्ते {n}! मैं आपकी क्या मदद कर सकता हूँ?" },
    ko: { name: "한국어 · Korean", tag: "ko-KR", hello: "안녕하세요 {n}님! 무엇을 도와드릴까요?" },
    ar: { name: "العربية · Arabic", tag: "ar-SA", hello: "مرحبًا {n}! كيف يمكنني مساعدتك؟" },
    pa: { name: "ਪੰਜਾਬੀ · Punjabi", tag: "pa-IN", hello: "ਸਤ ਸ੍ਰੀ ਅਕਾਲ {n}! ਮੈਂ ਤੁਹਾਡੀ ਕੀ ਮਦਦ ਕਰ ਸਕਦਾ ਹਾਂ?" },
    bn: { name: "বাংলা · Bengali", tag: "bn-IN", hello: "নমস্কার {n}! আমি আপনাকে কীভাবে সাহায্য করতে পারি?" },
    fa: { name: "فارسی · Persian", tag: "fa-IR", hello: "سلام {n}! چطور می‌توانم کمکتان کنم؟" },
    ta: { name: "தமிழ் · Tamil", tag: "ta-IN", hello: "வணக்கம் {n}! நான் உங்களுக்கு எப்படி உதவ முடியும்?" },
    tr: { name: "Türkçe · Turkish", tag: "tr-TR", hello: "Merhaba {n}! Sana nasıl yardımcı olabilirim?" },
    es: { name: "Español · Spanish", tag: "es-ES", hello: "¡Hola, {n}! ¿En qué puedo ayudarte?" },
    fr: { name: "Français · French", tag: "fr-FR", hello: "Bonjour {n} ! Comment puis-je vous aider ?" },
    de: { name: "Deutsch · German", tag: "de-DE", hello: "Hallo {n}! Wie kann ich dir helfen?" },
    it: { name: "Italiano · Italian", tag: "it-IT", hello: "Ciao {n}! Come posso aiutarti?" },
    pt: { name: "Português · Portuguese", tag: "pt-BR", hello: "Olá, {n}! Como posso ajudar?" },
    ru: { name: "Русский · Russian", tag: "ru-RU", hello: "Привет, {n}! Чем могу помочь?" },
    id: { name: "Bahasa Indonesia", tag: "id-ID", hello: "Halo {n}! Ada yang bisa saya bantu?" },
    zh: { name: "中文 · Chinese", tag: "zh-CN", hello: "你好，{n}！有什么可以帮你的吗？" },
    ja: { name: "日本語 · Japanese", tag: "ja-JP", hello: "こんにちは、{n}さん！何かお手伝いできることはありますか？" },
  };
  let lang = LANGS[store.get("lala_lang")] ? store.get("lala_lang") : "auto";
  let usedLang = store.get("lala_heard_lang") || "";   // Auto: the language this conversation is actually in
  window.getLanguage = () => lang;
  // Auto can't guess a spoken language (the microphone must be told), so it follows the script of what you
  // type and what Lala replies: one Urdu message and the microphone listens for Urdu from then on
  window.noteLanguage = (text) => {
    const code = scriptLang(text) || (/[a-z]/i.test(String(text)) ? "en" : "");
    if (code && code !== usedLang) { usedLang = code; store.set("lala_heard_lang", code); }
  };
  const triedAlt = new Set(), altTag = {};   // e.g. ur-PK not available in this browser: try ur-IN
  const listenTag = () => {
    const tag = (lang !== "auto" ? LANGS[lang].tag : LANGS[usedLang]?.tag) || navigator.language || "en-US";
    return altTag[tag] || tag;
  };
  // which language a piece of text is in, from its script (for "Auto")
  function scriptLang(text) {
    const t = String(text);
    if (/[\uac00-\ud7af]/.test(t)) return "ko";
    if (/[\u3040-\u30ff]/.test(t)) return "ja";
    if (/[\u4e00-\u9fff]/.test(t)) return "zh";
    if (/[\u0900-\u097f]/.test(t)) return "hi";
    if (/[\u0a00-\u0a7f]/.test(t)) return "pa";
    if (/[\u0980-\u09ff]/.test(t)) return "bn";
    if (/[\u0b80-\u0bff]/.test(t)) return "ta";
    if (/[\u0400-\u04ff]/.test(t)) return "ru";
    if (/[\u0600-\u06ff]/.test(t)) {
      if (/[ٹڈڑںےۓہھ]/.test(t)) return "ur";                // letters only Urdu uses
      if (/[پچژگ]/.test(t) && !/[ةى]/.test(t)) return "fa";
      return lang === "ur" || lang === "fa" ? lang : "ar";
    }
    return null;   // Latin script: the language chosen, or English
  }
  // Which voice a piece of text needs: its script decides (Urdu script, Hangul…); Latin-script text is the chosen
  // language only if that language is written in Latin letters (Spanish, Turkish…), otherwise it's English
  const LATIN = new Set(["en", "es", "fr", "de", "it", "pt", "tr", "id"]);
  function pieceLang(piece) {
    const s = scriptLang(piece);
    if (s) return s;
    return lang !== "auto" && LATIN.has(lang) ? lang : "en";
  }
  function voicesFor(code) {
    const all = synth ? synth.getVoices() : [];
    return all.filter((v) => v.lang.toLowerCase().replace("_", "-").startsWith(code)).sort((a, b) => scoreVoice(b) - scoreVoice(a));
  }
  const missingVoice = new Set();
  function voiceFor(code) {
    if (!code || code === "en") return voice;
    const list = voicesFor(code);
    const saved = store.get("lala_voice_" + code);
    return list.find((v) => v.name === saved) || list[0] || null;
  }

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
    const saved = store.get("lala_voice");
    voice = list.find((v) => v.name === saved) || [...list].sort((a, b) => scoreVoice(b) - scoreVoice(a))[0] || null;
    // the menu shows the voices for the chosen language (English for Auto)
    const code = lang === "auto" || lang === "en" ? "en" : lang;
    const shown = code === "en" ? list : voicesFor(code);
    const current = code === "en" ? voice : voiceFor(code);
    sel.classList.remove("hidden");
    sel.innerHTML = shown.length
      ? shown.map((v) => `<option ${v === current ? "selected" : ""}>${v.name.replace(/</g, "")}</option>`).join("")
      : `<option value="">🌐 Lala's online ${LANGS[code]?.name.split(" · ").pop() || code} voice</option>`;
    sel.title = shown.length ? "Lala's voice" : "No voice for this language in this browser: Lala uses Microsoft's online voice (needs 🌐 Allow internet)";
  }
  if (synth) { loadVoices(); synth.onvoiceschanged = loadVoices; }
  $("voice-select")?.addEventListener("change", (e) => {
    const code = lang === "auto" || lang === "en" ? "en" : lang;
    if (code === "en") {
      voice = englishVoices().find((v) => v.name === e.target.value) || voice;
      store.set("lala_voice", voice?.name || "");
      speak("Hi! This is how I sound now.");
    } else if (e.target.value) {
      store.set("lala_voice_" + code, e.target.value);
      speak((LANGS[code].hello || "").replace("{n}", userName || ""));
    }
  });
  // the language menu
  const langSel = $("lang-select");
  if (langSel) {
    langSel.innerHTML = Object.entries(LANGS).map(([k, v]) => `<option value="${k}" ${k === lang ? "selected" : ""}>${v.name}</option>`).join("");
    langSel.addEventListener("change", () => {
      lang = langSel.value;
      store.set("lala_lang", lang);
      loadVoices();
      if (LANGS[lang].hello) speak(LANGS[lang].hello.replace("{n}", userName || ""), null, { force: false });
      window.toastFromCity?.(lang === "auto" ? "🌍 Lala replies in the language you use" : `🌍 Lala now talks in ${LANGS[lang].name}`);
      if (/Edg\//.test(navigator.userAgent) && lang !== "auto" && lang !== "en")
        setTimeout(() => window.toastFromCity?.("🎤 Tip: Edge may not understand spoken " + LANGS[lang].name.split(" · ").pop() +
          ". For talking in it, open Lala in Google Chrome."), 2500);
    });
  }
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
      if (!/[.!?۔؟।。！？]["')\]]?$/.test(line)) line += ".";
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
      const sentences = line.split(/(?<=[.!?]["')\]]?)\s+(?=["'(\[]?[\p{Lu}\p{N}$£€])|(?<=[۔؟।。！？])\s*/u);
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
  // ------------------------------------------------------------ echo protection
  // The microphone can pick up Lala's own voice from the speakers. So: wait a moment after he stops before
  // listening again, and throw away anything heard that is mostly words he has just said.
  const recentSpeech = [];          // [{ pairs: Set of "word word", at: time }]
  let lastSpeechEnd = 0, echoWarned = false;
  const wordsOf = (t) => String(t).toLowerCase().match(/[\p{L}\p{N}']+/gu) || [];
  const pairsOf = (words) => words.slice(1).map((w, i) => words[i] + " " + w);
  function rememberSpeech(text) {
    recentSpeech.push({ pairs: new Set(pairsOf(wordsOf(text))), at: Date.now() });
    while (recentSpeech.length > 6) recentSpeech.shift();
  }
  // An echo repeats Lala's own phrasing: most of its word pairs, in order, are ones he has just said. A new question
  // that merely shares words with him ("find", "near me") doesn't.
  function isEcho(text) {
    const words = wordsOf(text);
    if (words.length < 3) return false;             // short commands ("stop", "yes", "let's go") always count
    const said = new Set();
    for (const r of recentSpeech) if (Date.now() - Math.max(r.at, lastSpeechEnd) < 15000) r.pairs.forEach((p) => said.add(p));
    const pairs = pairsOf(words);
    return said.size > 0 && pairs.filter((p) => said.has(p)).length / pairs.length >= 0.6;
  }
  function ignoredEcho() {
    if (echoWarned) return;
    echoWarned = true;
    window.toastFromCity?.("🎧 I heard my own voice from the speakers and ignored it. Headphones stop this completely.");
  }

  function speak(text, onDone, opts = {}) {
    if (!opts.force) window.noteLanguage?.(text);
    rememberSpeech(text);
    const lines = clean(text);
    if (!synth || (!speakOn() && !opts.force) || !lines.length) { onDone?.(); afterSpeech(); return; }
    stopListening();
    const parts = chunks(lines);
    // a language this browser has no voice for (e.g. Urdu in Chrome): the whole answer is read with Lala's online
    // voice instead (made by the server), in order, piece by piece
    const codeOf = pieceLang;
    if (parts.some((piece) => codeOf(piece) !== "en" && !voiceFor(codeOf(piece)))) {
      speakOnline(parts, codeOf, onDone);
      return;
    }
    for (const [i, piece] of parts.entries()) {
      const u = new SpeechSynthesisUtterance(piece);
      const code = pieceLang(piece);
      const v = voiceFor(code);
      if (v) { u.voice = v; u.lang = v.lang; }
      else if (code !== "en") {
        // no voice for this language on this PC: say so once, and don't read it in the wrong accent
        if (!missingVoice.has(code)) {
          missingVoice.add(code);
          window.toastFromCity?.(`🔇 No ${LANGS[code]?.name || code} voice on this PC. Add one: Windows Settings → Time & language → Speech → Add voices (or use the Edge browser, which has online voices).`);
        }
        if (i === parts.length - 1) { onDone?.(); afterSpeech(); }
        continue;
      }
      u.rate = 1.03; u.pitch = 0.95;
      pending++;
      setUi();
      let done = false;
      const finish = () => {
        if (done) return;
        done = true; clearTimeout(timer);
        pending = Math.max(0, pending - 1);
        lastSpeechEnd = Date.now();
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
  // ------------------------------------------------------------ Lala's online voice (server-made speech)
  let onlineGen = 0, onlineAudio = null, onlineWarned = false;
  async function speakOnline(parts, codeOf, onDone) {
    const gen = ++onlineGen;
    pending += parts.length;
    setUi();
    // fetch the next piece while the current one plays, so there's no gap
    const fetchAudio = (piece) => fetch(`/api/tts?lang=${encodeURIComponent(codeOf(piece))}&text=${encodeURIComponent(piece)}`)
      .then(async (r) => { if (!r.ok) throw new Error((await r.json().catch(() => ({}))).detail || r.statusText); return r.blob(); });
    let next = fetchAudio(parts[0]);
    for (const [i, piece] of parts.entries()) {
      let blob = null;
      try { blob = await next; } catch (err) {
        if (!onlineWarned) { onlineWarned = true; window.toastFromCity?.(`🔇 ${err.message}`); }
      }
      if (gen !== onlineGen) return;                         // Stop was pressed
      if (i + 1 < parts.length) next = fetchAudio(parts[i + 1]);
      if (blob) await new Promise((resolve) => {
        const url = URL.createObjectURL(blob);
        const a = new Audio(url);
        onlineAudio = a;
        const end = () => { window.lalaAvatar?.lipEnd(); URL.revokeObjectURL(url); resolve(); };
        a.onplay = () => window.lalaAvatar?.lipStart(piece, 1);
        a.onloadedmetadata = () => {                          // mouth moves at the real speed of this recording
          const lip = window.lalaAvatar?.lip;
          if (lip && a.duration > 0 && isFinite(a.duration)) lip.cps = piece.length / a.duration;
        };
        a.onended = end; a.onerror = end;
        a.play().catch(end);
      });
      if (gen !== onlineGen) return;
      pending = Math.max(0, pending - 1);
      lastSpeechEnd = Date.now();
      setUi();
    }
    onlineAudio = null;
    onDone?.();
    if (!pending) afterSpeech();
  }

  function stopSpeaking() {
    window.lalaAvatar?.lipEnd();
    if (synth) synth.cancel();
    onlineGen++;                                              // stop Lala's online voice too
    if (onlineAudio) { try { onlineAudio.pause(); } catch {} onlineAudio = null; }
    pending = 0;
    setUi();
  }
  function afterSpeech() {
    // Windows often reports "finished" a moment before the sound has finished playing: wait a second
    if (talk && !missionRunning && !pending) setTimeout(() => { if (talk && !pending && !missionRunning) startListening(); }, 1000);
  }

  // ------------------------------------------------------------ listening
  function startListening(oneShot) {
    if (!SR) { window.toastFromCity?.("Voice input works in Chrome, Edge or Safari."); talk = false; setUi(); return; }
    if (listening) return;
    onceHeard = oneShot || null;   // a one-off listener (your name) never outlives the moment it was for
    rec = new SR();
    rec.lang = listenTag();
    rec.interimResults = true;
    rec.continuous = false;
    const target = onceHeard ? $("hello-input") : $("input");
    rec.onresult = (e) => {
      let text = "";
      let final = false;
      for (const r of e.results) { text += r[0].transcript; final = final || r.isFinal; }
      if (isEcho(text)) {                     // his own voice coming back through the microphone
        target.value = "";
        if (final) { ignoredEcho(); try { rec.abort(); } catch {} }
        return;
      }
      target.value = text;
      if (final) heard(text.trim());
    };
    rec.onerror = (e) => {
      listening = false;
      if (e.error === "language-not-supported" || (e.error === "service-not-allowed" && rec.lang !== "en-US" && !/^en/i.test(rec.lang))) {
        // this browser's speech service can't listen in this language
        const alt = { "ur-PK": "ur-IN", "pa-IN": "pa-PK", "bn-IN": "bn-BD", "ta-IN": "ta-LK" }[rec.lang];
        if (alt && !triedAlt.has(rec.lang)) { triedAlt.add(rec.lang); altTag[rec.lang] = alt; setUi(); setTimeout(() => startListening(), 300); return; }
        talk = false;
        const edge = /Edg\//.test(navigator.userAgent);
        window.toastFromCity?.(`🎤 This browser can't listen in ${LANGS[lang]?.name || rec.lang}.` +
          (edge ? " Open Lala in Google Chrome (http://localhost:8000): Chrome's speech recognition understands it." : " Try Google Chrome."));
        setUi();
        return;
      }
      if (e.error === "network") window.toastFromCity?.("🎤 Speech recognition needs an internet connection (the browser's speech service is online).");
      if (e.error === "not-allowed" || e.error === "service-not-allowed") {
        talk = false; onceHeard = null;
        window.toastFromCity?.("🎤 Microphone blocked: allow it in the browser's address bar.");
      }
      setUi();
    };
    rec.onend = () => {
      listening = false;
      setUi();
      if (talk && !missionRunning && !pending && !onceHeard) {
        const wait = Math.max(400, 1000 - (Date.now() - lastSpeechEnd));
        setTimeout(() => talk && !listening && !pending && !missionRunning && startListening(), wait);
      }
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
    if (!text || isEcho(text)) return;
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
    window.lalaStage?.update({ talk, listening });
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
    onceHeard = null;              // picked by clicking: stop waiting for a spoken name
    stopListening();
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
    const text = LANGS[lang]?.hello ? LANGS[lang].hello.replace("{n}", userName)
      : isNew ? `Nice to meet you, ${userName}! How may I help you?` : `Hello ${userName}! How may I help you?`;
    window.addLalaLine?.(text);
    if (!window.lalaStage) window.lalaAvatar?.gesture("wave");
    talk = $("hello-talk").checked && !!SR;
    setUi();
    // the welcome: Lala big in the middle, greets you and says what he can do, then goes to his place
    const then = () => window.realMap?.promptIfNeeded();   // then ask for location if it's off
    if (window.lalaStage) window.lalaStage.intro({ greeting: text, english: !LANGS[lang]?.hello, speak, quiet: !speakOn(), onDone: then });
    else speak(text, then);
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
