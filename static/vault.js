// 🔒 Lala's private vault: create / unlock / lock, the drop folder, ask-anything search with quotes, and files.
// Everything is encrypted and searched on the server (vault.py); nothing here is stored in the browser.
(() => {
  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const toast = (t) => (window.toastFromCity ? window.toastFromCity(t) : console.log(t));
  const kb = (n) => (n > 1048576 ? (n / 1048576).toFixed(1) + " MB" : Math.max(1, Math.round(n / 1024)) + " KB");
  let st = null, timer = null, asked = false, lastHits = null, lastQuery = "";

  async function api(path, opts = {}) {
    const res = await fetch(path, opts);
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(body.detail || `Error ${res.status}`);
    return body;
  }
  const post = (path, data) => api(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(data || {}) });

  async function refresh() {
    try { st = await api("/api/vault"); } catch { return; }
    render();
    clearTimeout(timer);
    timer = setTimeout(refresh, st.unlocked && (st.busy || st.pending) ? 2000 : 15000);
    if (!asked) { asked = true; if (st.exists && !st.unlocked) gate(true); }
  }

  function render() {
    const box = $("vault");
    if (!box || !st) return;
    $("vault-count").textContent = st.unlocked ? `🔓 ${st.files.length} file${st.files.length === 1 ? "" : "s"}` : st.exists ? "🔒 locked" : "";
    if (st.error) { box.innerHTML = `<p class="vault-msg">⚠️ ${esc(st.error)}</p>`; return; }
    if (!st.exists) {
      box.innerHTML = `<p class="muted">Create a vault password (at least 8 characters). <b>Write it down somewhere safe</b>:
        if you forget it, nobody can open the vault, not even Lala.</p>
        <form id="v-setup" class="vault">
          <input id="v-new1" type="password" autocomplete="new-password" placeholder="New vault password">
          <input id="v-new2" type="password" autocomplete="new-password" placeholder="Type it again">
          <p id="v-msg" class="vault-msg"></p>
          <div class="vault-row"><button type="submit">🔒 Create my vault</button></div></form>`;
      $("v-setup").onsubmit = async (e) => {
        e.preventDefault();
        const a = $("v-new1").value, b = $("v-new2").value;
        if (a !== b) return msg("The two passwords don't match.");
        msg("Creating…", true);
        try { st = await post("/api/vault/setup", { password: a }); toast("🔒 Vault created and unlocked"); render(); }
        catch (err) { msg(err.message); }
      };
      return;
    }
    if (!st.unlocked) {
      box.innerHTML = `<form id="v-unlock" class="vault">
          <input id="v-pass" type="password" autocomplete="current-password" placeholder="Vault password">
          <p id="v-msg" class="vault-msg"></p>
          <div class="vault-row"><button type="submit">🔓 Unlock</button></div></form>
        <p class="muted vault-drop">${st.pending ? `📥 ${st.pending} file${st.pending === 1 ? "" : "s"} waiting in the drop folder.` : "📥 Drop folder:"}
          <code>${esc(st.drop_folder)}</code></p>`;
      $("v-unlock").onsubmit = async (e) => { e.preventDefault(); await unlock($("v-pass").value, msg); };
      return;
    }
    const files = st.files.map((f) => {
      const state = f.status === "error" || f.status === "empty" ? `<span class="lib-bad" title="${esc(f.error || "")}">⚠️ ${esc(f.error || "can't read")}</span>`
        : `<span class="muted">${f.passages} passage${f.passages === 1 ? "" : "s"} · ${kb(f.size)}${f.from_drop ? " · 📥" : ""}${f.meaning ? " · 🧠" : ""}</span>`;
      return `<div class="lib-file" data-id="${esc(f.id)}"><span class="lib-icon">🔐</span>
        <div class="lib-main"><b title="${esc(f.name)}">${esc(f.name)}</b>${state}</div>
        <a class="lib-del ghost" href="/api/vault/file/${encodeURIComponent(f.id)}" title="Save a decrypted copy" download>⬇</a>
        <button class="lib-del ghost v-del" type="button" title="Delete from the vault">✕</button></div>`;
    }).join("");
    box.innerHTML = `<form id="v-ask" class="vault-row">
        <input id="v-q" type="search" placeholder="Ask your vault, e.g. when does my passport expire?" value="${esc(lastQuery)}">
      </form>
      <div id="v-hits" class="vault-hits"></div>
      <div class="vault-row"><button id="v-add" class="ghost" type="button">＋ Add files</button>
        <button id="v-lock" class="ghost" type="button">🔒 Lock now</button>
        <button id="v-pw" class="ghost" type="button">Change password</button></div>
      <p class="muted vault-drop">📥 Drop folder (watched: new and changed files are added automatically):<br><code>${esc(st.drop_folder)}</code>
        ${st.busy ? `<br><span class="lib-busy">⏳ locking in ${esc(st.busy)}…</span>` : st.pending ? `<br><span class="lib-busy">⏳ ${st.pending} waiting…</span>` : ""}</p>
      <label class="vault-check"><input id="v-remove" type="checkbox" ${st.remove_dropped ? "checked" : ""}>
        Delete files from the drop folder once they're safely encrypted (then only the vault has them).</label>
      <div class="vault-files">${files || `<p class="empty">The vault is empty. Add files or put them in the drop folder.</p>`}</div>
      <p class="muted lib-tip">Locks itself after ${st.autolock_minutes ? `${st.autolock_minutes} minutes unused` : "never (LALA_VAULT_AUTOLOCK=0)"} and every time Lala restarts.
        Ask Lala in the chat with Brain on 🏠 Free local, and he'll answer with the quote.</p>`;
    if (lastHits) showHits(lastHits);
    $("v-ask").onsubmit = (e) => { e.preventDefault(); ask($("v-q").value.trim()); };
    $("v-add").onclick = () => $("vault-input").click();
    $("v-lock").onclick = async () => { st = await post("/api/vault/lock"); lastHits = null; lastQuery = ""; render(); toast("🔒 Vault locked"); };
    $("v-pw").onclick = changePassword;
    $("v-remove").onchange = async (e) => {
      if (e.target.checked && !confirm("From now on, files you put in the drop folder are deleted from there after they're encrypted into the vault. Continue?")) { e.target.checked = false; return; }
      try { st = await post("/api/vault/settings", { remove_dropped: e.target.checked }); render(); } catch (err) { toast("⚠️ " + err.message); }
    };
    box.querySelectorAll(".v-del").forEach((b) => (b.onclick = async () => {
      const row = b.closest(".lib-file"), name = row.querySelector("b").textContent;
      if (!confirm(`Delete "${name}" from the vault? This can't be undone.`)) return;
      try { st = await api(`/api/vault/file/${encodeURIComponent(row.dataset.id)}`, { method: "DELETE" }); render(); } catch (err) { toast("⚠️ " + err.message); }
    }));
  }

  function msg(text, ok = false) { const m = $("v-msg"); if (m) { m.textContent = text; m.classList.toggle("ok", ok); } }

  async function unlock(password, say) {
    if (!password) return say("Type your vault password.");
    say("Unlocking…", true);
    try { st = await post("/api/vault/unlock", { password }); render(); gate(false); toast("🔓 Vault unlocked"); return true; }
    catch (err) { say(err.message); return false; }
  }

  async function ask(q) {
    lastQuery = q;
    if (!q) { lastHits = null; showHits(null); return; }
    $("v-hits").innerHTML = `<p class="muted">Searching…</p>`;
    try { lastHits = (await api(`/api/vault/search?q=${encodeURIComponent(q)}`)).hits; showHits(lastHits); }
    catch (err) { $("v-hits").innerHTML = `<p class="vault-msg">${esc(err.message)}</p>`; if (/locked/i.test(err.message)) refresh(); }
  }

  function showHits(hits) {
    const box = $("v-hits");
    if (!box) return;
    if (!hits) { box.innerHTML = ""; return; }
    box.innerHTML = hits.length ? hits.slice(0, 3).map((h) => `<div class="vault-hit">
        <blockquote>“${esc(h.quote)}”</blockquote>
        <span class="muted">from <b>${esc(h.file)}</b> (passage ${h.passage} of ${h.of})</span></div>`).join("")
      : `<p class="muted">Nothing in the vault matches that.</p>`;
  }

  async function changePassword() {
    const old = prompt("Current vault password:");
    if (!old) return;
    const a = prompt("New vault password (at least 8 characters):");
    if (!a) return;
    if (a !== prompt("Type the new password again:")) return toast("⚠️ The new passwords don't match.");
    try { await post("/api/vault/password", { old, new: a }); toast("🔒 Vault password changed. Write the new one down!"); }
    catch (err) { toast("⚠️ " + err.message); }
  }

  async function upload(files) {
    let ok = 0;
    for (const f of [...files]) {
      if (f.size > 50 * 1024 * 1024) { toast(`⚠️ ${f.name} is bigger than 50 MB`); continue; }
      try { st = await api(`/api/vault/upload?name=${encodeURIComponent(f.name)}`, { method: "POST", body: f }); ok++; render(); }
      catch (err) { toast(`⚠️ ${f.name}: ${err.message}`); }
    }
    if (ok) toast(`🔐 ${ok} file${ok === 1 ? "" : "s"} encrypted into the vault`);
  }

  // the unlock prompt shown when Lala starts and the vault is locked
  function gate(show) {
    $("vault-gate").classList.toggle("hidden", !show);
    if (show) { $("vault-gate-msg").textContent = ""; $("vault-gate-pass").value = ""; setTimeout(() => $("vault-gate-pass").focus(), 50); }
  }
  $("vault-gate-form").onsubmit = async (e) => {
    e.preventDefault();
    const say = (t, ok) => { const m = $("vault-gate-msg"); m.textContent = t; m.classList.toggle("ok", !!ok); };
    await unlock($("vault-gate-pass").value, say);
  };
  $("vault-gate-skip").onclick = () => gate(false);
  document.addEventListener("keydown", (e) => { if (e.key === "Escape" && !$("vault-gate").classList.contains("hidden")) gate(false); });
  const input = $("vault-input");
  input.onchange = () => { upload(input.files); input.value = ""; };

  window.lalaVault = { refresh };
  refresh();
})();
