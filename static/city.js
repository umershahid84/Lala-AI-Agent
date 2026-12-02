// Lalaville: draws the town, animates Lala (walking or driving), traffic and route proposals.
(() => {
  const $ = (id) => document.getElementById(id);
  const canvas = $("city");
  const ctx = canvas.getContext("2d");
  const tipEl = $("city-tip");

  let city = null;          // layout from /api/city
  let roads = new Set();    // "x,y"
  let T = 24;               // tile size in css px
  let offX = 0;
  let staticLayer = null;   // cached grass/roads/buildings
  let staticHour = -1;
  let highlights = { item: null, results: [], until: 0 };
  let route = null;         // { path, status: "pending" | "active", dest }
  let speech = null;        // { text, until }

  const lala = { x: 3, y: 1, mode: "idle", path: [], seg: 0, t: 0, dir: [1, 0], home: [3, 1], speed: 0, onArrive: null };
  const npcs = [];

  const key = (x, y) => `${x},${y}`;
  const isRoad = (x, y) => roads.has(key(x, y));
  const placeById = (id) => city.places.find((p) => p.id === id);

  // ------------------------------------------------------------ setup
  async function load() {
    const pid = window.getPlayerId?.();
    if (!pid) return;
    city = await (await fetch(`/api/city?player_id=${pid}`)).json();
    roads = new Set();
    for (let y = 0; y < city.height; y++)
      for (let x = 0; x < city.width; x++)
        if (city.rows[y] !== undefined || city.cols[x] !== undefined) roads.add(key(x, y));
    lala.x = city.lala.x; lala.y = city.lala.y; lala.home = [city.lala.x, city.lala.y];
    setWhere(city.lala.where);
    if (city.pending) route = { path: city.pending.path, status: "pending", dest: city.pending.dest };
    if (!npcs.length) spawnNpcs();
    resize();
    requestAnimationFrame(frame);
  }
  window.addEventListener("player-ready", load);
  setInterval(async () => {  // keep open/closed signs fresh
    if (!city) return;
    const fresh = await (await fetch(`/api/city?player_id=${window.getPlayerId()}`)).json();
    city.places = fresh.places; staticLayer = null;
  }, 300000);

  function resize() {
    if (!city) return;
    const wrap = canvas.parentElement;
    const w = wrap.clientWidth;
    const maxH = Math.max(180, Math.min(window.innerHeight * 0.42, 420));
    T = Math.max(10, Math.min(w / city.width, maxH / city.height));
    const cw = w, ch = T * city.height;
    offX = (cw - T * city.width) / 2;
    const dpr = window.devicePixelRatio || 1;
    canvas.width = cw * dpr; canvas.height = ch * dpr;
    canvas.style.width = cw + "px"; canvas.style.height = ch + "px";
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    staticLayer = null;
  }
  window.addEventListener("resize", resize);

  // ------------------------------------------------------------ helpers
  function bfs(start, goal) {
    const prev = new Map([[key(...start), null]]);
    const q = [start];
    while (q.length) {
      const [x, y] = q.shift();
      if (x === goal[0] && y === goal[1]) break;
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const n = [x + dx, y + dy], k = key(...n);
        if (!prev.has(k) && isRoad(...n)) { prev.set(k, [x, y]); q.push(n); }
      }
    }
    if (!prev.has(key(...goal))) return [];
    const path = []; let node = goal;
    while (node) { path.push(node); node = prev.get(key(...node)); }
    return path.reverse();
  }
  const randomRoad = () => { const all = [...roads]; return all[(Math.random() * all.length) | 0].split(",").map(Number); };
  const px = (tx) => offX + (tx + 0.5) * T;
  const py = (ty) => (ty + 0.5) * T;

  function nightLevel() {
    const h = new Date().getHours() + new Date().getMinutes() / 60;
    if (h >= 7 && h <= 18) return 0;
    if (h > 18 && h < 21) return (h - 18) / 3;
    if (h > 5 && h < 7) return (7 - h) / 2;
    return 1;
  }

  function roundRect(c, x, y, w, h, r) {
    c.beginPath();
    c.moveTo(x + r, y); c.arcTo(x + w, y, x + w, y + h, r); c.arcTo(x + w, y + h, x, y + h, r);
    c.arcTo(x, y + h, x, y, r); c.arcTo(x, y, x + w, y, r); c.closePath();
  }

  // ------------------------------------------------------------ static layer
  function buildStatic() {
    const dpr = window.devicePixelRatio || 1;
    const layer = document.createElement("canvas");
    layer.width = canvas.width; layer.height = canvas.height;
    const c = layer.getContext("2d");
    c.setTransform(dpr, 0, 0, dpr, 0, 0);
    const night = nightLevel();
    const W = city.width, H = city.height;

    // grass with a soft checker texture
    for (let y = 0; y < H; y++)
      for (let x = 0; x < W; x++) {
        c.fillStyle = (x + y) % 2 ? "#5fae5a" : "#64b45e";
        c.fillRect(offX + x * T, y * T, T + 0.5, T + 0.5);
      }
    // roads
    c.fillStyle = "#3b3f4a";
    for (const k of roads) { const [x, y] = k.split(",").map(Number); c.fillRect(offX + x * T, y * T, T + 0.5, T + 0.5); }
    // sidewalk edges
    c.strokeStyle = "#9aa0ab"; c.lineWidth = Math.max(1, T * 0.06);
    for (const k of roads) {
      const [x, y] = k.split(",").map(Number);
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        if (isRoad(x + dx, y + dy) || x + dx < 0 || y + dy < 0 || x + dx >= W || y + dy >= H) continue;
        c.beginPath();
        const X = offX + x * T, Y = y * T;
        if (dx === 1) { c.moveTo(X + T, Y); c.lineTo(X + T, Y + T); }
        if (dx === -1) { c.moveTo(X, Y); c.lineTo(X, Y + T); }
        if (dy === 1) { c.moveTo(X, Y + T); c.lineTo(X + T, Y + T); }
        if (dy === -1) { c.moveTo(X, Y); c.lineTo(X + T, Y); }
        c.stroke();
      }
    }
    // lane dashes
    c.strokeStyle = "#e8d36b"; c.lineWidth = Math.max(1, T * 0.06); c.setLineDash([T * 0.3, T * 0.3]);
    for (const y of Object.keys(city.rows).map(Number)) {
      c.beginPath(); c.moveTo(offX, py(y)); c.lineTo(offX + W * T, py(y)); c.stroke();
    }
    for (const x of Object.keys(city.cols).map(Number)) {
      c.beginPath(); c.moveTo(px(x), 0); c.lineTo(px(x), H * T); c.stroke();
    }
    c.setLineDash([]);
    // intersections: clear dashes, crosswalk stripes
    for (const y of Object.keys(city.rows).map(Number))
      for (const x of Object.keys(city.cols).map(Number)) {
        const X = offX + x * T, Y = y * T;
        c.fillStyle = "#3b3f4a"; c.fillRect(X, Y, T, T);
        c.fillStyle = "#ffffff55";
        for (let i = 0; i < 4; i++) c.fillRect(X + i * T / 4 + T * 0.05, Y - T * 0.02, T * 0.12, T * 0.12);
      }
    // street names
    c.fillStyle = "#ffffffaa"; c.font = `${Math.max(8, T * 0.38)}px Nunito, system-ui, sans-serif`; c.textBaseline = "middle";
    for (const [y, name] of Object.entries(city.rows)) c.fillText(name, offX + T * 4.2, py(+y) + T * 0.02);
    c.save();
    for (const [x, name] of Object.entries(city.cols)) {
      c.translate(px(+x), T * 4.5); c.rotate(Math.PI / 2); c.fillText(name, 0, 0); c.setTransform(dpr, 0, 0, dpr, 0, 0);
    }
    c.restore();

    // buildings
    for (const p of city.places) {
      const X = offX + p.x * T, Y = p.y * T, w = p.w * T, h = p.h * T, pad = T * 0.18;
      if (p.kind === "park") {
        c.fillStyle = "#4e9d4a"; roundRect(c, X + pad, Y + pad, w - 2 * pad, h - 2 * pad, T * 0.4); c.fill();
        c.fillStyle = "#6ec6ff"; c.beginPath(); c.ellipse(X + w * 0.62, Y + h * 0.55, w * 0.18, h * 0.16, 0, 0, 7); c.fill();
        c.font = `${T * 0.9}px serif`; c.textAlign = "center";
        for (const [fx, fy] of [[0.18, 0.25], [0.35, 0.7], [0.82, 0.25], [0.2, 0.62], [0.5, 0.25], [0.86, 0.8]])
          c.fillText("🌳", X + w * fx, Y + h * fy);
        c.fillText("🛝", X + w * 0.38, Y + h * 0.4);
      } else {
        const open = p.open !== false;
        c.fillStyle = "#00000040"; roundRect(c, X + pad + T * 0.12, Y + pad + T * 0.14, w - 2 * pad, h - 2 * pad, T * 0.22); c.fill();
        c.fillStyle = "#f4efe6"; roundRect(c, X + pad, Y + pad, w - 2 * pad, h - 2 * pad, T * 0.22); c.fill();
        c.fillStyle = p.color; roundRect(c, X + pad, Y + pad, w - 2 * pad, Math.min(T * 0.7, h * 0.35), T * 0.22); c.fill();
        // windows (lit at night when open)
        const lit = night > 0.3 && (open || !p.store);
        c.fillStyle = lit ? "#ffe9a3" : "#9fc6e6";
        for (let wx = X + pad + T * 0.35; wx < X + w - pad - T * 0.5; wx += T * 0.8)
          for (let wy = Y + pad + T * 0.95; wy < Y + h - pad - T * 0.5; wy += T * 0.8)
            c.fillRect(wx, wy, T * 0.35, T * 0.3);
        // door marker toward the street
        const [dx, dy] = p.door;
        const doorX = Math.min(Math.max(px(dx), X + pad + T * 0.2), X + w - pad - T * 0.2);
        const doorY = Math.min(Math.max(py(dy), Y + pad + T * 0.2), Y + h - pad - T * 0.2);
        c.fillStyle = "#6b4f3a"; c.fillRect(doorX - T * 0.15, doorY - T * 0.15, T * 0.3, T * 0.3);
        // icon + name
        c.textAlign = "center"; c.textBaseline = "middle";
        c.font = `${Math.min(T * 1.1, h * 0.5)}px serif`;
        c.globalAlpha = p.store && !open ? 0.5 : 1;
        c.fillText(p.icon, X + w / 2, Y + h / 2 + T * 0.1);
        c.globalAlpha = 1;
      }
      // label
      const label = p.name.length > 16 && p.w < 5 ? p.name.split(" ")[0] : p.name;
      c.font = `700 ${Math.max(8, T * 0.36)}px Nunito, system-ui, sans-serif`;
      const tw = c.measureText(label).width + T * 0.4;
      const lx = X + w / 2, ly = Y + h - T * 0.42;
      c.fillStyle = "#1a1530cc"; roundRect(c, lx - tw / 2, ly - T * 0.25, tw, T * 0.5, T * 0.2); c.fill();
      c.fillStyle = "#fff"; c.textAlign = "center"; c.fillText(label, lx, ly + 1);
      if (p.store && p.open === false) {
        c.fillStyle = "#ff6b81"; c.font = `800 ${Math.max(7, T * 0.3)}px Nunito, sans-serif`;
        c.fillText("CLOSED", X + w / 2, Y + pad + T * 0.38);
      }
    }
    staticLayer = layer;
    staticHour = new Date().getHours();
  }

  // ------------------------------------------------------------ actors
  const CAR_COLORS = ["#ffd166", "#7af0ff", "#a4b3ff", "#5ef2a0", "#ff9f43", "#ffffff", "#b39ddb"];
  function spawnNpcs() {
    for (let i = 0; i < 7; i++) npcs.push({ kind: "car", color: CAR_COLORS[i], x: 0, y: 0, path: [], seg: 0, t: 0, dir: [1, 0], speed: 2.2 + Math.random() });
    for (let i = 0; i < 5; i++) npcs.push({ kind: "walker", color: CAR_COLORS[(i + 3) % 7], x: 0, y: 0, path: [], seg: 0, t: 0, dir: [1, 0], speed: 0.6 + Math.random() * 0.3, side: Math.random() < 0.5 ? -1 : 1 });
    for (const n of npcs) { const [x, y] = randomRoad(); n.x = x; n.y = y; }
  }

  function advance(a, dt) {
    // move actor along its path; returns true when the path is finished
    if (!a.path.length || a.seg >= a.path.length - 1) return true;
    a.t += dt * a.speed;
    while (a.t >= 1 && a.seg < a.path.length - 1) { a.t -= 1; a.seg++; }
    if (a.seg >= a.path.length - 1) { [a.x, a.y] = a.path[a.path.length - 1]; return true; }
    const [x0, y0] = a.path[a.seg], [x1, y1] = a.path[a.seg + 1];
    a.x = x0 + (x1 - x0) * a.t; a.y = y0 + (y1 - y0) * a.t; a.dir = [x1 - x0, y1 - y0];
    return false;
  }

  function updateNpc(n, dt) {
    if (advance(n, dt)) {
      const start = [Math.round(n.x), Math.round(n.y)];
      let goal = randomRoad();
      if (n.kind === "walker") { // walkers stay within a few blocks
        const near = [...roads].map((k) => k.split(",").map(Number)).filter(([x, y]) => Math.abs(x - start[0]) + Math.abs(y - start[1]) < 9);
        goal = near[(Math.random() * near.length) | 0];
      }
      n.path = bfs(start, goal); n.seg = 0; n.t = 0;
    }
  }

  function updateLala(dt) {
    if (lala.mode === "idle") {
      // stroll around near where she is
      if (advance(lala, dt)) {
        const start = [Math.round(lala.x), Math.round(lala.y)];
        const near = [...roads].map((k) => k.split(",").map(Number))
          .filter(([x, y]) => Math.abs(x - lala.home[0]) + Math.abs(y - lala.home[1]) <= 3);
        lala.path = Math.random() < 0.5 ? bfs(start, lala.home) : bfs(start, near[(Math.random() * near.length) | 0]);
        lala.seg = 0; lala.t = 0; lala.speed = 0.7;
        if (lala.path.length < 2) lala.path = [];
      }
    } else if (advance(lala, dt)) {
      const done = lala.onArrive; lala.onArrive = null;
      lala.mode = "idle"; lala.path = []; lala.home = [Math.round(lala.x), Math.round(lala.y)];
      done?.();
    }
  }

  // ------------------------------------------------------------ drawing actors
  function drawCar(x, y, dir, color, scale = 1, driver = false) {
    const ang = Math.atan2(dir[1], dir[0]);
    ctx.save(); ctx.translate(x, y); ctx.rotate(ang);
    const L = T * 0.8 * scale, Wd = T * 0.46 * scale;
    ctx.fillStyle = "#00000055"; roundRect(ctx, -L / 2 + 2, -Wd / 2 + 2, L, Wd, Wd * 0.3); ctx.fill();
    ctx.fillStyle = "#222"; for (const [wx, wy] of [[-L * 0.3, -Wd / 2], [L * 0.3, -Wd / 2], [-L * 0.3, Wd / 2], [L * 0.3, Wd / 2]]) ctx.fillRect(wx - L * 0.1, wy - Wd * 0.08, L * 0.2, Wd * 0.16);
    ctx.fillStyle = color; roundRect(ctx, -L / 2, -Wd / 2, L, Wd, Wd * 0.3); ctx.fill();
    ctx.fillStyle = "#bfe6ff"; roundRect(ctx, L * 0.08, -Wd * 0.36, L * 0.22, Wd * 0.72, Wd * 0.12); ctx.fill();
    if (nightLevel() > 0.4) { ctx.fillStyle = "#fff6b0aa"; ctx.beginPath(); ctx.moveTo(L / 2, -Wd * 0.3); ctx.lineTo(L * 1.3, -Wd * 0.7); ctx.lineTo(L * 1.3, Wd * 0.7); ctx.lineTo(L / 2, Wd * 0.3); ctx.fill(); }
    ctx.restore();
    if (driver) { // Lala's head poking out with her bow
      ctx.fillStyle = "#ffd9b8"; ctx.beginPath(); ctx.arc(x, y - T * 0.05, T * 0.17, 0, 7); ctx.fill();
      ctx.fillStyle = "#3a2a2a"; ctx.beginPath(); ctx.arc(x, y - T * 0.12, T * 0.17, Math.PI, 0); ctx.fill();
      drawBow(x + T * 0.12, y - T * 0.25, T * 0.12);
    }
  }

  function drawBow(x, y, s) {
    ctx.fillStyle = "#ff4fa3";
    ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x - s, y - s * 0.7); ctx.lineTo(x - s, y + s * 0.7); ctx.fill();
    ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x + s, y - s * 0.7); ctx.lineTo(x + s, y + s * 0.7); ctx.fill();
    ctx.beginPath(); ctx.arc(x, y, s * 0.3, 0, 7); ctx.fill();
  }

  function drawPerson(x, y, shirt, time, moving, isLala = false) {
    const s = isLala ? T * 0.95 : T * 0.6;
    const swing = moving ? Math.sin(time * 12) * s * 0.12 : 0;
    ctx.fillStyle = "#00000044"; ctx.beginPath(); ctx.ellipse(x, y + s * 0.42, s * 0.25, s * 0.08, 0, 0, 7); ctx.fill();
    ctx.strokeStyle = "#3a2a2a"; ctx.lineWidth = Math.max(1.5, s * 0.08); ctx.lineCap = "round";
    ctx.beginPath(); ctx.moveTo(x - s * 0.07, y + s * 0.15); ctx.lineTo(x - s * 0.07 + swing, y + s * 0.4);
    ctx.moveTo(x + s * 0.07, y + s * 0.15); ctx.lineTo(x + s * 0.07 - swing, y + s * 0.4); ctx.stroke();
    ctx.fillStyle = shirt; // dress/body
    ctx.beginPath(); ctx.moveTo(x, y - s * 0.18); ctx.lineTo(x - s * 0.2, y + s * 0.2); ctx.lineTo(x + s * 0.2, y + s * 0.2); ctx.closePath(); ctx.fill();
    ctx.fillStyle = "#ffd9b8"; ctx.beginPath(); ctx.arc(x, y - s * 0.3, s * 0.15, 0, 7); ctx.fill();
    ctx.fillStyle = isLala ? "#3a2a2a" : "#5b4636"; ctx.beginPath(); ctx.arc(x, y - s * 0.34, s * 0.15, Math.PI * 1.05, Math.PI * 1.95); ctx.fill();
    if (isLala) drawBow(x + s * 0.12, y - s * 0.46, s * 0.1);
  }

  function drawTag(x, y, text, best, closed) {
    ctx.font = `800 ${Math.max(10, T * 0.48)}px Nunito, system-ui, sans-serif`;
    const w = ctx.measureText(text).width + T * 0.6, h = T * 0.75;
    ctx.fillStyle = best ? "#ffd166" : closed ? "#7d7894" : "#ffffff";
    roundRect(ctx, x - w / 2, y - h, w, h, h / 2); ctx.fill();
    ctx.beginPath(); ctx.moveTo(x - T * 0.15, y - 1); ctx.lineTo(x + T * 0.15, y - 1); ctx.lineTo(x, y + T * 0.2); ctx.fill();
    ctx.fillStyle = "#1a1530"; ctx.textAlign = "center"; ctx.textBaseline = "middle";
    ctx.fillText(text, x, y - h / 2 + 1);
  }

  // ------------------------------------------------------------ frame loop
  let last = performance.now();
  function frame(now) {
    const dt = Math.min(0.1, (now - last) / 1000); last = now;
    if (!city || canvas.offsetParent === null) { requestAnimationFrame(frame); return; }
    if (!staticLayer || staticHour !== new Date().getHours()) buildStatic();
    const time = now / 1000;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(staticLayer, 0, 0);
    const dpr = window.devicePixelRatio || 1;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    // route line
    if (route && route.path.length > 1) {
      ctx.lineCap = "round"; ctx.lineJoin = "round";
      ctx.strokeStyle = route.status === "pending" ? "#ff7ad9" : "#ff4fa3";
      ctx.lineWidth = T * 0.28; ctx.setLineDash(route.status === "pending" ? [T * 0.4, T * 0.35] : []);
      ctx.lineDashOffset = -time * T * 1.5;
      ctx.beginPath(); route.path.forEach(([x, y], i) => (i ? ctx.lineTo(px(x), py(y)) : ctx.moveTo(px(x), py(y)))); ctx.stroke();
      ctx.setLineDash([]);
      const [ex, ey] = route.path[route.path.length - 1];
      ctx.font = `${T * 1.1}px serif`; ctx.textAlign = "center"; ctx.textBaseline = "bottom";
      ctx.fillText("📍", px(ex), py(ey) - Math.abs(Math.sin(time * 3)) * T * 0.3 + T * 0.2);
    }

    // traffic & walkers
    for (const n of npcs) {
      updateNpc(n, dt);
      if (n.kind === "car") {
        const off = T * 0.2; // drive on the right-hand lane
        drawCar(px(n.x) - n.dir[1] * off, py(n.y) + n.dir[0] * off, n.dir, n.color, 0.85);
      } else {
        const off = T * 0.42 * n.side;
        drawPerson(px(n.x) - n.dir[1] * off, py(n.y) + n.dir[0] * off, n.color, time + n.speed * 10, true);
      }
    }

    // Lala
    updateLala(dt);
    const lx = px(lala.x), ly = py(lala.y);
    if (lala.mode === "drive") drawCar(lx - lala.dir[1] * T * 0.2, ly + lala.dir[0] * T * 0.2, lala.dir, "#ff7ad9", 1.15, true);
    else drawPerson(lx, ly, "#ff7ad9", time, lala.path.length > 0 && lala.seg < lala.path.length - 1, true);
    // name tag
    ctx.font = `800 ${Math.max(9, T * 0.42)}px Nunito, sans-serif`; ctx.textAlign = "center"; ctx.textBaseline = "middle";
    const ny = ly - T * 1.05;
    ctx.fillStyle = "#ff4fa3"; const nw = ctx.measureText("Lala").width + T * 0.5;
    roundRect(ctx, lx - nw / 2, ny - T * 0.28, nw, T * 0.56, T * 0.28); ctx.fill();
    ctx.fillStyle = "#fff"; ctx.fillText("Lala", lx, ny + 1);
    if (speech && speech.until > time) {
      ctx.font = `700 ${Math.max(10, T * 0.45)}px Nunito, sans-serif`;
      const tw = Math.min(ctx.measureText(speech.text).width, T * 12) + T * 0.8;
      const sx = Math.min(Math.max(lx, offX + tw / 2 + 4), offX + city.width * T - tw / 2 - 4), sy = ny - T * 0.9;
      ctx.fillStyle = "#fff"; roundRect(ctx, sx - tw / 2, sy - T * 0.4, tw, T * 0.8, T * 0.3); ctx.fill();
      ctx.fillStyle = "#1a1530"; ctx.fillText(speech.text, sx, sy + 1, T * 12);
    }

    // price tags / highlights
    if (highlights.results.length && highlights.until > time) {
      const prices = highlights.results.filter((r) => r.price != null && r.open).map((r) => r.price);
      const best = prices.length ? Math.min(...prices) : null;
      for (const r of highlights.results) {
        const p = placeById(r.id); if (!p) continue;
        const bx = offX + (p.x + p.w / 2) * T, by = p.y * T + T * 0.2 - Math.sin(time * 2 + p.x) * T * 0.08;
        if (r.price != null) {
          const isBest = r.price === best && r.open;
          drawTag(bx, by, `${isBest ? "👑 " : ""}$${r.price.toFixed(2)}`, isBest, !r.open);
        } else {
          ctx.strokeStyle = "#ffd166"; ctx.lineWidth = 3;
          const pulse = (Math.sin(time * 4) + 1) * T * 0.12;
          roundRect(ctx, offX + p.x * T - pulse, p.y * T - pulse, p.w * T + 2 * pulse, p.h * T + 2 * pulse, T * 0.4); ctx.stroke();
        }
      }
    }

    // night tint
    const night = nightLevel();
    if (night > 0) { ctx.fillStyle = `rgba(10, 8, 40, ${0.42 * night})`; ctx.fillRect(0, 0, canvas.width, canvas.height); }
    requestAnimationFrame(frame);
  }

  // ------------------------------------------------------------ hover & click
  function placeAt(ev) {
    if (!city) return null;
    const r = canvas.getBoundingClientRect();
    const tx = (ev.clientX - r.left - offX) / T, ty = (ev.clientY - r.top) / T;
    return city.places.find((p) => tx >= p.x && tx < p.x + p.w && ty >= p.y && ty < p.y + p.h) || null;
  }
  canvas.addEventListener("pointermove", (ev) => {
    const p = placeAt(ev);
    canvas.style.cursor = p ? "pointer" : "default";
    if (!p) { tipEl.classList.add("hidden"); return; }
    const r = canvas.getBoundingClientRect();
    const status = p.store ? `${p.open ? "🟢 Open" : "🔴 Closed"} · ${p.hours}` : "";
    tipEl.innerHTML = `<b>${p.icon} ${esc(p.name)}</b>${status ? `<span>${status}</span>` : ""}` +
      (p.deal ? `<span>🔥 Deal: ${esc(p.deal)} 20% off</span>` : "") + `<small>Click to ask Lala about it</small>`;
    tipEl.classList.remove("hidden");
    tipEl.style.left = `${Math.min(Math.max(ev.clientX - r.left, 90), r.width - 90)}px`;
    tipEl.style.top = `${ev.clientY - r.top - 10}px`;
  });
  canvas.addEventListener("pointerleave", () => tipEl.classList.add("hidden"));
  canvas.addEventListener("click", (ev) => {
    const p = placeAt(ev);
    if (!p) return;
    const input = $("input");
    input.value = p.store ? `What's good at ${p.name} today? Take me there if it's open.` : `Take me to ${p.name}!`;
    input.focus();
  });
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

  $("city-toggle").onclick = () => {
    const wrap = $("city-wrap");
    wrap.classList.toggle("collapsed");
    $("city-toggle").textContent = wrap.classList.contains("collapsed") ? "▸ Show town" : "▾ Hide town";
    if (!wrap.classList.contains("collapsed")) resize();
  };

  function setWhere(text) { $("city-where").textContent = `📍 Lala is at ${text}`; }
  setInterval(() => { $("city-clock").textContent = new Date().toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }) + (nightLevel() > 0.5 ? " 🌙" : " ☀️"); }, 1000);

  // ------------------------------------------------------------ API for app.js
  function startTrip(prop) {
    const path = prop.path;
    route = { path, status: "active", dest: prop.dest };
    Object.assign(lala, { mode: prop.mode === "drive" ? "drive" : "walk", path, seg: 0, t: 0,
      speed: prop.mode === "drive" ? 4.5 : 1.6 });
    [lala.x, lala.y] = path[0];
    return new Promise((resolve) => { lala.onArrive = resolve; });
  }

  function proposalCard(prop) {
    const card = document.createElement("div");
    card.className = "trip-card";
    const icon = prop.mode === "drive" ? "🚗" : "🚶‍♀️";
    card.innerHTML = `
      <div class="trip-head"><span class="big">${icon}</span><div><b></b>
        <span class="muted">${prop.miles} mi · about ${prop.minutes} min ${prop.mode === "drive" ? "drive" : "walk"}</span></div></div>
      <ol>${prop.steps.map((s) => `<li>${esc(s)}</li>`).join("")}</ol>
      <div class="trip-actions"><button class="go">✅ Let's go!</button><button class="cancel ghost">✖ Cancel</button></div>
      <div class="trip-status hidden"></div>`;
    card.querySelector("b").textContent = `Directions to ${prop.icon} ${prop.dest_name}`;
    const status = card.querySelector(".trip-status");
    const decide = async (accept) => {
      card.querySelectorAll("button").forEach((b) => (b.disabled = true));
      try {
        const res = await fetch("/api/city/decision", {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ player_id: window.getPlayerId(), proposal_id: prop.id, accept }),
        });
        const body = await res.json();
        if (!res.ok) throw new Error(body.detail);
        card.querySelector(".trip-actions").remove();
        status.classList.remove("hidden");
        if (!accept) {
          status.textContent = "✖ Trip cancelled. Lala stays put.";
          card.classList.add("cancelled"); route = null;
          return;
        }
        status.textContent = `${icon} On the way to ${prop.dest_name}…`;
        card.classList.add("accepted");
        window.setMoodFromCity?.("excited", prop.mode === "drive" ? "Road trip! 🚗" : "Let's walk! 🚶‍♀️");
        await startTrip(prop);
        route = null;
        status.textContent = `🎉 Arrived at ${prop.dest_name}!`;
        setWhere(body.lala.where);
        window.toastFromCity?.(`${prop.icon} Lala arrived at ${prop.dest_name}!`);
        window.setMoodFromCity?.("proud", "We made it!");
        say(`We're at ${prop.dest_name}! ✨`);
      } catch (err) {
        status.classList.remove("hidden");
        status.textContent = "⚠️ " + err.message;
      }
    };
    card.querySelector(".go").onclick = () => decide(true);
    card.querySelector(".cancel").onclick = () => decide(false);
    return card;
  }

  function say(text) {
    const clean = text.replace(/[*_`#>]/g, "").split(/(?<=[.!?])\s/)[0].slice(0, 70);
    speech = { text: clean, until: performance.now() / 1000 + 5 };
  }

  window.city = {
    highlight(ev) { highlights = { item: ev.item, results: ev.results, until: performance.now() / 1000 + 90 }; },
    propose(prop) {
      route = { path: prop.path, status: "pending", dest: prop.dest };
      return proposalCard(prop);
    },
    say,
  };
})();
