// Lala's stage: the 3D Lala steps out of his panel when it matters.
//  * Welcome: after you pick your name he appears big in the middle of the screen, greets you, says what he can
//    do (also shown as a caption), then shrinks back to his place in the left panel.
//  * Voice conversation (🎤 talk mode): he grows big. While you speak he's in the middle of the screen, listening,
//    face to face; while he answers he moves to the left, big, so his answer shows on the right.
// It's the same live 3D Lala (moods, lip-sync, gestures) that simply moves; nothing happens without the 3D avatar.
(() => {
  const $ = (id) => document.getElementById(id);
  const el = $("avatar3d");
  if (!el) return;
  const FULL = 0;   // camera: always his whole body, head to toe (bigger when he's big, never cropped)
  const has3d = () => document.body.classList.contains("has-avatar3d") && !!window.lalaAvatar;
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

  const backdrop = document.createElement("div");
  backdrop.className = "stage-backdrop";
  const caption = document.createElement("div");
  caption.className = "stage-caption";
  const placeholder = document.createElement("div");
  placeholder.className = "avatar-placeholder";
  document.body.append(backdrop, caption);

  let floating = false, dockTimer = null, leaveTimer = null;
  let introOn = false, introDone = null;
  let last = { talk: false, listening: false };

  const place = (r) => Object.assign(el.style, { left: `${r.left}px`, top: `${r.top}px`, width: `${r.width}px`, height: `${r.height}px` });
  function centerRect() {
    const s = Math.min(innerHeight * 0.6, innerWidth * 0.46, 620);
    return { left: (innerWidth - s) / 2, top: Math.max(16, innerHeight * 0.42 - s / 2 - 40), width: s, height: s };
  }
  // lift the avatar out of the panel (a placeholder keeps its spot) and glide it to `r`
  function floatTo(r) {
    clearTimeout(dockTimer);
    if (!floating) {
      const now = el.getBoundingClientRect();
      placeholder.style.height = `${now.height}px`;
      if (!placeholder.isConnected) el.before(placeholder);
      el.classList.add("floating");
      place(now);
      el.getBoundingClientRect();          // start the glide from where he is now
      floating = true;
    }
    requestAnimationFrame(() => place(r));
    showCaption(r);
  }
  // glide back into the panel
  function dock() {
    hideCaption();
    backdrop.classList.remove("on");
    if (!floating) return;
    floating = false;
    place(placeholder.getBoundingClientRect());
    clearTimeout(dockTimer);
    dockTimer = setTimeout(() => {
      if (floating) return;
      el.classList.remove("floating");
      el.removeAttribute("style");
      placeholder.remove();
    }, 750);
  }
  function showCaption(r) {
    if (!caption.innerHTML) return;
    caption.style.left = `${r.left + r.width / 2}px`;
    caption.style.top = `${r.top + r.height + 8}px`;
    caption.classList.add("on");
  }
  function hideCaption() { caption.classList.remove("on"); }
  addEventListener("resize", () => { if (floating && (introOn || last.listening)) floatTo(centerRect()); });

  // ------------------------------------------------------------------ the welcome
  const ABILITIES = [
    ["💬", "Chat about anything, in your language"], ["📍", "Find places, prices and directions near you"],
    ["🎨", "Make pictures"], ["📄", "Make Word, PDF, PowerPoint files and videos"],
    ["📚", "Answer from your files and offline Wikipedia"], ["🔎", "Search the web"], ["📈", "Run a practice trading account"],
  ];
  const SPOKEN = "I can chat with you about anything, find places and prices near you, make pictures, create Word, PDF " +
    "and PowerPoint files, answer from your own files, search the web, and run a practice trading account. Just type, " +
    "or tap the microphone and talk to me!";
  function finishIntro() {
    if (!introOn) return;
    introOn = false;
    window.lalaAvatar?.setCloseup?.(0);
    dock();
    const done = introDone; introDone = null;
    setTimeout(() => { done?.(); update(last); }, 700);
  }
  // greeting: the localized hello; english: also say the abilities out loud; speak(text, onDone); quiet: voice off
  function intro({ greeting, english = true, speak, quiet = false, onDone }) {
    if (!has3d()) { speak(greeting, onDone); return; }
    introOn = true;
    introDone = onDone;
    caption.innerHTML = `<div class="stage-hello">${esc(greeting)}</div>
      <ul class="stage-abilities">${ABILITIES.map(([i, t]) => `<li><span>${i}</span>${esc(t)}</li>`).join("")}</ul>
      <button type="button" class="stage-go">Let's start ✨</button>`;
    caption.querySelector(".stage-go").onclick = finishIntro;
    backdrop.classList.add("on");
    window.lalaAvatar?.setCloseup?.(FULL);
    floatTo(centerRect());
    setTimeout(() => window.lalaAvatar?.gesture("wave", 0.7), 500);
    if (quiet) setTimeout(finishIntro, 9000);
    else speak(english ? `${greeting} ${SPOKEN}` : greeting, () => setTimeout(finishIntro, 900));
  }
  backdrop.addEventListener("click", () => { if (introOn) finishIntro(); });
  addEventListener("keydown", (e) => { if (e.key === "Escape" && introOn) finishIntro(); });

  // ------------------------------------------------------------------ voice conversation
  function update(state) {
    last = { ...last, ...state };
    if (introOn || !has3d()) return;
    const convo = !!last.talk;
    document.body.classList.toggle("conversation", convo);
    if (convo && last.listening) {
      clearTimeout(leaveTimer); leaveTimer = null;
      // your turn: Lala in the middle, face to face, listening
      caption.innerHTML = `<div class="stage-listen">🎤 I'm listening… just talk</div>
        <button type="button" class="stage-go ghost">End conversation</button>`;
      caption.querySelector(".stage-go").onclick = () => document.getElementById("mic")?.click();
      backdrop.classList.add("on", "soft");
      window.lalaAvatar?.setCloseup?.(FULL);
      floatTo(centerRect());
    } else if (floating) {
      // his turn (or the conversation ended): back to the left, big while the conversation lasts; a short wait so
      // the gap between "listening" sessions doesn't make him jump back and forth (started once, not restarted
      // by every repeat of the same state)
      if (!convo) { clearTimeout(leaveTimer); leaveTimer = null; }
      if (leaveTimer) return;
      leaveTimer = setTimeout(() => {
        leaveTimer = null;
        backdrop.classList.remove("soft");
        window.lalaAvatar?.setCloseup?.(FULL);
        dock();
        setTimeout(() => dispatchEvent(new Event("resize")), 800);
      }, convo ? 600 : 0);
    } else {
      window.lalaAvatar?.setCloseup?.(FULL);
      setTimeout(() => dispatchEvent(new Event("resize")), 450);   // the panel just changed size
    }
  }

  window.lalaStage = { intro, update, finishIntro };
})();
