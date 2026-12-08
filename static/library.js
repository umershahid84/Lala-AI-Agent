// Lala's library: the files he learns from. Upload (📎, ＋ Add files, or drag files anywhere onto the page),
// see each file being read and indexed, and remove files. The server does the reading (knowledge.py).
(() => {
  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const toast = (t) => (window.toastFromCity ? window.toastFromCity(t) : console.log(t));
  const kb = (n) => (n > 1048576 ? (n / 1048576).toFixed(1) + " MB" : Math.max(1, Math.round(n / 1024)) + " KB");
  const ICON = { pdf: "📕", docx: "📘", xlsx: "📗", csv: "📗", tsv: "📗", pptx: "📙", html: "🌐", htm: "🌐", json: "🧾", md: "📝", txt: "📄" };
  let timer = null, uploading = 0;

  async function refresh() {
    let st;
    try { st = await (await fetch("/api/knowledge")).json(); } catch { return; }
    render(st);
    clearTimeout(timer);
    const working = uploading || st.busy || st.files.some((f) => f.status === "reading") || /^checking/.test(st.wiki?.error || "");
    timer = setTimeout(refresh, working ? 2000 : 30000);
  }

  function render(st) {
    const box = $("library");
    if (!box) return;
    const ready = st.files.filter((f) => f.status === "ready").length;
    $("lib-count").textContent = st.files.length ? `${ready} ready` : "";
    if (!st.files.length) box.innerHTML = `<p class="empty">No files yet. Give Lala your notes, documents or data and ask him about them.</p>`;
    else box.innerHTML = st.files.map((f) => {
      const ext = f.name.split(".").pop().toLowerCase();
      const reading = f.status === "reading" || st.busy === f.name;
      const state = f.status === "error" || f.status === "empty" ? `<span class="lib-bad" title="${esc(f.error || "")}">⚠️ ${esc(f.error || "can't read")}</span>`
        : reading ? `<span class="lib-busy">⏳ reading…</span>`
        : `<span class="muted">${f.passages} passage${f.passages === 1 ? "" : "s"} · ${kb(f.size)}${f.meaning ? " · 🧠" : ""}</span>`;
      return `<div class="lib-file" data-name="${esc(f.name)}"><span class="lib-icon">${ICON[ext] || "📄"}</span>
        <div class="lib-main"><b title="${esc(f.name)}">${esc(f.name)}</b>${state}</div>
        <button class="lib-del ghost" type="button" title="Remove from Lala's library">✕</button></div>`;
    }).join("");
    box.querySelectorAll(".lib-del").forEach((b) => (b.onclick = () => remove(b.closest(".lib-file").dataset.name)));
    const tip = $("lib-tip");
    if (st.files.length && !st.embed_model) {
      tip.innerHTML = "Tip: for smarter search that understands meaning, run <code>ollama pull nomic-embed-text</code> (free, stays on your PC).";
      tip.classList.remove("hidden");
    } else if (st.embed_model) {
      tip.textContent = `🧠 Smart search on (${st.embed_model}).`;
      tip.classList.remove("hidden");
    } else tip.classList.add("hidden");
    const w = st.wiki || {}, ws = $("wiki-status");
    if (ws) {
      ws.innerHTML = w.available
        ? `📖 Offline Wikipedia: <b>ready</b> (${Number(w.articles).toLocaleString()} articles, ${esc(w.file)})`
        : `📖 Offline Wikipedia: not set up${w.error ? " (" + esc(w.error) + ")" : ""}. Put a Kiwix Wikipedia <code>.zim</code> file in <code>data/wikipedia/</code>; see the README.`;
      ws.innerHTML += st.internet === false ? "<br>🔌 Internet is off: only offline sources are used." : "";
    }
  }

  async function upload(files) {
    files = [...files];
    if (!files.length) return;
    uploading++;
    let ok = 0;
    for (const f of files) {
      if (f.size > 50 * 1024 * 1024) { toast(`⚠️ ${f.name} is bigger than 50 MB`); continue; }
      try {
        const res = await fetch(`/api/knowledge/upload?name=${encodeURIComponent(f.name)}`, { method: "POST", body: f });
        const body = await res.json();
        if (!res.ok) throw new Error(body.detail);
        ok++;
        render(body);
      } catch (err) { toast(`⚠️ ${f.name}: ${err.message}`); }
    }
    uploading--;
    if (ok) toast(`📚 Lala is reading ${ok} file${ok === 1 ? "" : "s"}… ask him about ${ok === 1 ? "it" : "them"} any time`);
    refresh();
  }

  async function remove(name) {
    if (!confirm(`Remove "${name}" from Lala's library? He'll forget what's in it.`)) return;
    const res = await fetch(`/api/knowledge/${encodeURIComponent(name)}`, { method: "DELETE" });
    if (res.ok) render(await res.json()); else toast("⚠️ Couldn't remove that file");
  }

  const input = $("lib-input");
  const pick = () => input?.click();
  if (input) input.onchange = () => { upload(input.files); input.value = ""; };
  if ($("lib-add")) $("lib-add").onclick = pick;
  if ($("attach")) $("attach").onclick = pick;

  // drag files anywhere onto the page
  let depth = 0;
  const hasFiles = (e) => [...(e.dataTransfer?.types || [])].includes("Files");
  window.addEventListener("dragenter", (e) => { if (!hasFiles(e)) return; depth++; $("drop-overlay").classList.remove("hidden"); });
  window.addEventListener("dragleave", (e) => { if (!hasFiles(e)) return; if (--depth <= 0) { depth = 0; $("drop-overlay").classList.add("hidden"); } });
  window.addEventListener("dragover", (e) => { if (hasFiles(e)) e.preventDefault(); });
  window.addEventListener("drop", (e) => {
    if (!hasFiles(e)) return;
    e.preventDefault(); depth = 0;
    $("drop-overlay").classList.add("hidden");
    upload(e.dataTransfer.files);
  });

  window.library = { refresh, upload };
  refresh();
})();
