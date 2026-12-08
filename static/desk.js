// Lala's trading desk: account, positions, trades, journal, equity chart and year in review.
(() => {
  const $ = (id) => document.getElementById(id);
  const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const MONTH_NAMES = ["January", "February", "March", "April", "May", "June", "July", "August", "September",
    "October", "November", "December"];
  let data = null;
  let year = null;
  let refreshTimer = null;
  let pending = false;

  const usd = (v, dp = 2) => (v < 0 ? "−$" : "$") + Math.abs(v).toLocaleString("en-US",
    { minimumFractionDigits: dp, maximumFractionDigits: dp });
  const pnl = (v) => `${v > 0 ? "▲ +" : v < 0 ? "▼ " : ""}${usd(v)}`;
  const pct = (v) => `${v > 0 ? "+" : ""}${v.toFixed(2)}%`;
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const monthLabel = (key) => { const [y, m] = key.split("-"); return `${MONTH_NAMES[+m - 1]} ${y}`; };
  const timeLabel = (iso) => new Date(iso).toLocaleString([], { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

  // ------------------------------------------------------------ tabs
  document.querySelectorAll(".tab").forEach((btn) => {
    btn.onclick = () => showTab(btn.dataset.tab);
  });
  window.showTab = (name) => showTab(name);
  function showTab(name) {
    document.querySelectorAll(".tab").forEach((b) => b.classList.toggle("active", b.dataset.tab === name));
    $("tab-chat").classList.toggle("hidden", name !== "chat");
    $("tab-desk").classList.toggle("hidden", name !== "desk");
    if (name === "desk") load();
    else setTimeout(() => window.dispatchEvent(new Event("resize")), 50);  // let the map re-measure itself
  }

  // ------------------------------------------------------------ data
  async function load() {
    try {
      const q = year ? `?year=${year}` : "";
      data = await (await fetch("/api/trading" + q)).json();
      render();
    } catch (err) {
      console.error(err);
    }
  }
  // Debounced refresh, called by the chat when Lala trades.
  window.deskRefresh = () => {
    if (pending) return;
    pending = true;
    setTimeout(() => { pending = false; load(); }, 400);
  };
  setInterval(() => { if (!$("tab-desk").classList.contains("hidden")) load(); }, 30000);

  $("trade-now").onclick = () => {
    if (window.isBusy()) return;
    showTab("chat");
    window.launchTradeSession();
  };
  $("refresh").onclick = async () => {
    $("refresh").disabled = true;
    try {
      const res = await fetch("/api/trading/refresh", { method: "POST" });
      const body = await res.json();
      if (!res.ok) throw new Error(body.detail);
      data = body; render();
    } catch (err) {
      alert("Couldn't refresh prices: " + err.message);
    } finally {
      $("refresh").disabled = false;
    }
  };
  async function saveSettings() {
    await fetch("/api/trading/settings", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ auto: $("auto").checked, interval_min: +$("interval").value, effort: $("effort").value,
                             brain: $("brain").value }),
    });
  }
  window.deskSaveSettings = saveSettings;
  $("auto").onchange = saveSettings;
  $("interval").onchange = saveSettings;
  $("year-select").onchange = () => { year = $("year-select").value; load(); };

  // ------------------------------------------------------------ render
  function render() {
    const d = data;
    $("desk-title").textContent = `${monthLabel(d.month)} · $1,000 paper account`;
    $("pill-source").textContent = d.market.live ? "📡 " + d.market.source : "🧪 " + d.market.source;
    $("pill-source").classList.toggle("warn", !d.market.live);
    $("pill-market").textContent = d.market.open ? "🟢 Market open" : "🌙 Market closed";
    $("pill-days").textContent = `⏳ ${d.market.days_left} day${d.market.days_left === 1 ? "" : "s"} left in month`;
    $("auto").checked = !!d.settings.auto;
    $("interval").value = String(d.settings.interval_min);
    $("trade-now").disabled = d.busy || window.isBusy();

    $("t-equity").textContent = usd(d.equity);
    $("t-pnl").textContent = pnl(d.pnl);
    $("t-pct").textContent = `${pct(d.return_pct)} vs. $1,000 start`;
    $("t-cash").textContent = usd(d.cash);
    $("t-realized").textContent = pnl(d.realized);

    renderPositions(d.positions);
    renderTrades(d.trades);
    renderJournal(d.journal);
    equityChart($("equity-chart"), d.equity_curve, d.equity);
    renderYear(d);
  }

  function renderPositions(rows) {
    if (!rows.length) {
      $("positions").innerHTML = '<p class="empty">No open positions. Lala is sitting in cash.</p>';
      return;
    }
    $("positions").innerHTML = `<div class="table-wrap"><table>
      <thead><tr><th>Position</th><th>Qty</th><th>Avg cost</th><th>Price</th><th>Value</th><th>P&amp;L</th></tr></thead>
      <tbody>${rows.map((p) => `<tr>
        <td><span class="kind ${p.kind}">${p.kind === "option" ? "OPT" : "STK"}</span> ${esc(p.label)}</td>
        <td>${+p.qty.toFixed(4)}</td><td>${usd(p.avg_cost)}</td><td>${usd(p.mark)}</td><td>${usd(p.value)}</td>
        <td>${pnl(p.pnl)} <small>${pct(p.pnl_pct)}</small></td></tr>`).join("")}</tbody></table></div>`;
  }

  function renderTrades(trades) {
    $("trades").innerHTML = trades.length ? trades.slice(0, 15).map((t) => `
      <div class="row">
        <span class="trade-side ${t.side}">${t.side === "buy" ? "BUY" : "SELL"}</span>
        <div><b>${esc(t.label)}</b> · ${+t.qty.toFixed(4)} @ ${usd(t.price)}
          ${t.realized !== undefined ? `<span class="r">${pnl(t.realized)}</span>` : ""}
          ${t.reason ? `<em>(${esc(t.reason)})</em>` : ""}
          <small>${timeLabel(t.time)}${t.market_open ? "" : " · after hours"}</small></div>
      </div>`).join("") : '<p class="empty">No trades yet this month.</p>';
  }

  function renderJournal(entries) {
    $("journal").innerHTML = entries.length ? entries.map((j) => `
      <div class="row journal-${j.source}"><span>${j.source === "system" ? "⚙️" : "🧢"}</span>
        <div>${esc(j.text)}<small>${timeLabel(j.time)}</small></div></div>`).join("")
      : '<p class="empty">Lala hasn\'t written anything yet. Let him trade!</p>';
  }

  function renderYear(d) {
    const y = d.year;
    const sel = $("year-select");
    sel.innerHTML = d.years.map((v) => `<option ${v === y.year ? "selected" : ""}>${v}</option>`).join("");
    $("y-invested").textContent = usd(y.total_invested, 0);
    $("y-months").textContent = `$1,000 × ${y.months_traded} month${y.months_traded === 1 ? "" : "s"}`;
    $("y-pnl").textContent = pnl(y.total_pnl);
    $("y-return").textContent = pct(y.return_pct);
    $("y-ending").textContent = usd(y.ending_total);
    yearChart($("year-chart"), y);
    $("year-table").innerHTML = y.months.length ? `<div class="table-wrap"><table>
      <thead><tr><th>Month</th><th>Invested</th><th>Ended at</th><th>P&amp;L</th><th>Return</th><th>Trades</th></tr></thead>
      <tbody>${y.months.map((m) => `<tr><td>${monthLabel(m.month)}${m.live ? ' <span class="pill tiny">in progress</span>' : ""}</td>
        <td>${usd(m.start_value, 0)}</td><td>${usd(m.end_value)}</td><td>${pnl(m.pnl)}</td><td>${pct(m.return_pct)}</td>
        <td>${m.trades}</td></tr>`).join("")}
        <tr class="total"><td>Total ${y.year}</td><td>${usd(y.total_invested, 0)}</td><td>${usd(y.ending_total)}</td>
        <td>${pnl(y.total_pnl)}</td><td>${pct(y.return_pct)}</td><td>${y.months.reduce((a, m) => a + m.trades, 0)}</td></tr>
      </tbody></table></div>` : "";
  }

  // ------------------------------------------------------------ charts
  const NS = "http://www.w3.org/2000/svg";
  const el = (tag, attrs = {}, parent) => {
    const n = document.createElementNS(NS, tag);
    for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
    if (parent) parent.append(n);
    return n;
  };
  function tooltip(box) {
    let t = box.querySelector(".tip");
    if (!t) { t = document.createElement("div"); t.className = "tip hidden"; box.append(t); }
    return t;
  }
  function niceTicks(min, max, count = 4) {
    const span = max - min || 1;
    const step0 = span / count;
    const mag = 10 ** Math.floor(Math.log10(step0));
    const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= step0);
    const ticks = [];
    for (let v = Math.ceil(min / step) * step; v <= max + 1e-9; v += step) ticks.push(+v.toFixed(6));
    return ticks;
  }

  function equityChart(box, points, liveEquity) {
    box.innerHTML = "";
    const pts = points.map((p) => ({ t: p.t, v: p.equity }));
    if (pts.length < 2) {
      box.innerHTML = '<p class="empty">The chart fills in as prices refresh during market hours. ' +
        `Current value: <b>${usd(liveEquity)}</b>.</p>`;
      return;
    }
    const W = box.clientWidth || 600, H = 210, m = { l: 56, r: 14, t: 12, b: 26 };
    const vals = pts.map((p) => p.v).concat([1000]);
    const lo = Math.min(...vals), hi = Math.max(...vals), pad = Math.max((hi - lo) * 0.12, 5);
    const ticks = niceTicks(lo - pad, hi + pad);
    const y0 = Math.min(ticks[0], lo - pad), y1 = Math.max(ticks[ticks.length - 1], hi + pad);
    const x = (i) => m.l + (i / (pts.length - 1)) * (W - m.l - m.r);
    const y = (v) => m.t + (1 - (v - y0) / (y1 - y0)) * (H - m.t - m.b);
    const svg = el("svg", { viewBox: `0 0 ${W} ${H}`, width: W, height: H, role: "img",
      "aria-label": `Account value this month, from ${usd(pts[0].v)} to ${usd(pts[pts.length - 1].v)}` }, box);
    for (const tv of ticks) {
      el("line", { x1: m.l, x2: W - m.r, y1: y(tv), y2: y(tv), class: "grid" }, svg);
      el("text", { x: m.l - 8, y: y(tv) + 4, class: "axis", "text-anchor": "end" }, svg).textContent = usd(tv, 0);
    }
    el("line", { x1: m.l, x2: W - m.r, y1: y(1000), y2: y(1000), class: "baseline" }, svg);
    const above = pts.slice(0, Math.ceil(pts.length / 5)).every((p) => p.v <= 1000 + (y1 - y0) * 0.08);
    el("text", { x: m.l + 6, y: y(1000) + (above ? -6 : 14), class: "axis" }, svg).textContent = "$1,000 start";
    const firstDay = new Date(pts[0].t), lastDay = new Date(pts[pts.length - 1].t);
    const dl = (d) => d.toLocaleDateString([], { month: "short", day: "numeric" });
    el("text", { x: m.l, y: H - 6, class: "axis" }, svg).textContent = dl(firstDay);
    el("text", { x: W - m.r, y: H - 6, class: "axis", "text-anchor": "end" }, svg).textContent = dl(lastDay);
    const d = pts.map((p, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(p.v).toFixed(1)}`).join("");
    el("path", { d: `${d}L${x(pts.length - 1)},${H - m.b}L${m.l},${H - m.b}Z`, class: "area" }, svg);
    el("path", { d, class: "line" }, svg);
    const end = pts[pts.length - 1];
    el("circle", { cx: x(pts.length - 1), cy: y(end.v), r: 4, class: "dot" }, svg);

    // crosshair + tooltip
    const cross = el("line", { y1: m.t, y2: H - m.b, class: "cross hidden" }, svg);
    const hover = el("circle", { r: 5, class: "dot ring hidden" }, svg);
    const tip = tooltip(box);
    const hit = el("rect", { x: m.l, y: 0, width: W - m.l - m.r, height: H, fill: "transparent" }, svg);
    hit.addEventListener("pointermove", (e) => {
      const r = svg.getBoundingClientRect();
      const px = ((e.clientX - r.left) / r.width) * W;
      const i = Math.max(0, Math.min(pts.length - 1, Math.round(((px - m.l) / (W - m.l - m.r)) * (pts.length - 1))));
      const p = pts[i];
      cross.setAttribute("x1", x(i)); cross.setAttribute("x2", x(i)); cross.classList.remove("hidden");
      hover.setAttribute("cx", x(i)); hover.setAttribute("cy", y(p.v)); hover.classList.remove("hidden");
      tip.innerHTML = `<small>${timeLabel(p.t)}</small><b>${usd(p.v)}</b><span>${pnl(p.v - 1000)}</span>`;
      tip.classList.remove("hidden");
      const left = (x(i) / W) * r.width;
      tip.style.left = `${Math.min(Math.max(left, 70), r.width - 70)}px`;
      tip.style.top = `${Math.max((y(p.v) / H) * r.height - 12, 62)}px`;
    });
    hit.addEventListener("pointerleave", () => { cross.classList.add("hidden"); hover.classList.add("hidden"); tip.classList.add("hidden"); });
  }

  function yearChart(box, y) {
    box.innerHTML = "";
    const byMonth = Object.fromEntries(y.months.map((m) => [+m.month.slice(5, 7) - 1, m]));
    const W = box.clientWidth || 600, H = 220, m = { l: 56, r: 10, t: 14, b: 26 };
    const maxAbs = Math.max(50, ...y.months.map((mm) => Math.abs(mm.pnl)));
    const ticks = niceTicks(-maxAbs, maxAbs, 4);
    const lo = Math.min(ticks[0], -maxAbs), hi = Math.max(ticks[ticks.length - 1], maxAbs);
    const yv = (v) => m.t + (1 - (v - lo) / (hi - lo)) * (H - m.t - m.b);
    const slot = (W - m.l - m.r) / 12, bw = Math.min(34, slot - 6);
    const svg = el("svg", { viewBox: `0 0 ${W} ${H}`, width: W, height: H, role: "img",
      "aria-label": `Monthly profit and loss for ${y.year}; total ${pnl(y.total_pnl)}` }, box);
    const defs = el("defs", {}, svg);
    const pat = el("pattern", { id: "hatch", width: 6, height: 6, patternUnits: "userSpaceOnUse", patternTransform: "rotate(45)" }, defs);
    el("line", { x1: 0, y1: 0, x2: 0, y2: 6, class: "hatch-line" }, pat);
    for (const tv of ticks) {
      el("line", { x1: m.l, x2: W - m.r, y1: yv(tv), y2: yv(tv), class: tv === 0 ? "zero" : "grid" }, svg);
      el("text", { x: m.l - 8, y: yv(tv) + 4, class: "axis", "text-anchor": "end" }, svg).textContent = usd(tv, 0);
    }
    const tip = tooltip(box);
    MONTHS.forEach((label, i) => {
      const cx = m.l + slot * i + slot / 2;
      el("text", { x: cx, y: H - 6, class: "axis", "text-anchor": "middle" }, svg).textContent = label;
      const mm = byMonth[i];
      if (!mm) return;
      const v = mm.pnl, top = yv(Math.max(v, 0)), bot = yv(Math.min(v, 0));
      const h = Math.max(bot - top, 2), r = Math.min(4, h / 2), x0 = cx - bw / 2;
      // rounded only at the data end, square at the zero line
      const d = v >= 0
        ? `M${x0},${bot}V${top + r}Q${x0},${top} ${x0 + r},${top}H${x0 + bw - r}Q${x0 + bw},${top} ${x0 + bw},${top + r}V${bot}Z`
        : `M${x0},${top}V${top + h - r}Q${x0},${top + h} ${x0 + r},${top + h}H${x0 + bw - r}Q${x0 + bw},${top + h} ${x0 + bw},${top + h - r}V${top}Z`;
      el("path", { d, class: `bar ${v >= 0 ? "gain" : "loss"}` }, svg);
      if (mm.live) el("path", { d, fill: "url(#hatch)" }, svg);
      const hit = el("rect", { x: cx - slot / 2, y: m.t, width: slot, height: H - m.t - m.b, fill: "transparent" }, svg);
      hit.addEventListener("pointerenter", () => {
        const rr = svg.getBoundingClientRect();
        tip.innerHTML = `<small>${monthLabel(mm.month)}${mm.live ? " · in progress" : ""}</small>` +
          `<b>${pnl(mm.pnl)}</b><span>Ended at ${usd(mm.end_value)} · ${mm.trades} trades</span>`;
        tip.classList.remove("hidden");
        tip.style.left = `${Math.min(Math.max((cx / W) * rr.width, 80), rr.width - 80)}px`;
        tip.style.top = `${Math.max((top / H) * rr.height - 12, 62)}px`;
      });
      hit.addEventListener("pointerleave", () => tip.classList.add("hidden"));
    });
    if (!y.months.length) box.insertAdjacentHTML("beforeend", '<p class="empty">No months traded this year yet.</p>');
  }

  window.addEventListener("resize", () => { clearTimeout(refreshTimer); refreshTimer = setTimeout(() => data && render(), 200); });
})();
