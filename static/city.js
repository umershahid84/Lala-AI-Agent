// Lalaville: a living little town. Traffic lights cycle at every intersection, cars and buses
// obey them and keep their distance, pedestrians walk the sidewalks between shops and cross
// on the walk signal, street lamps glow at night, and Lala walks or drives among them.
(() => {
  const $ = (id) => document.getElementById(id);
  const canvas = $("city");
  const ctx = canvas.getContext("2d");
  const tipEl = $("city-tip");

  let city = null;          // layout from /api/city
  let roads = new Set();    // "x,y"
  let inters = new Set();   // intersections "x,y"
  let T = 24;               // tile size in css px
  let offX = 0;
  let staticLayer = null;   // cached grass/roads/buildings
  let staticHour = -1;
  let highlights = { item: null, results: [], until: 0 };
  let route = null;         // { path, status: "pending" | "active", dest }
  let speech = null;        // { text, until }
  let clock = 0;            // simulation time in seconds
  let running = false;      // animation loop started

  const lala = { x: 3, y: 1, mode: "idle", path: [], seg: 0, t: 0, dir: [1, 0], home: [3, 1], speed: 0, onArrive: null };
  const vehicles = [];
  const walkers = [];
  const ducks = [{ a: 0, s: 0.5 }, { a: 2.4, s: 0.42 }, { a: 4.1, s: 0.55 }];

  const key = (x, y) => `${x},${y}`;
  const isRoad = (x, y) => roads.has(key(x, y));
  const isInter = (x, y) => inters.has(key(x, y));
  const placeById = (id) => city.places.find((p) => p.id === id);
  const rightOf = ([dx, dy]) => [-dy, dx];          // y points down, so right of east is south
  const rand = (a, b) => a + Math.random() * (b - a);
  const pick = (arr) => arr[(Math.random() * arr.length) | 0];

  // ------------------------------------------------------------ setup
  async function load() {
    const pid = window.getPlayerId?.();
    if (!pid) return;
    city = await (await fetch(`/api/city?player_id=${pid}`)).json();
    roads = new Set(); inters = new Set();
    for (let y = 0; y < city.height; y++)
      for (let x = 0; x < city.width; x++) {
        const row = city.rows[y] !== undefined, col = city.cols[x] !== undefined;
        if (row || col) roads.add(key(x, y));
        if (row && col) inters.add(key(x, y));
      }
    lala.x = city.lala.x; lala.y = city.lala.y; lala.home = [city.lala.x, city.lala.y];
    setWhere(city.lala.where);
    if (city.pending) route = { path: city.pending.path, status: "pending", dest: city.pending.dest };
    if (!vehicles.length) spawnTraffic();
    resize();
    if (!running) { running = true; requestAnimationFrame(frame); }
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
    const avail = wrap.clientHeight;  // the map area now fills the middle of the screen
    const maxH = avail > 120 ? avail : Math.max(180, Math.min(window.innerHeight * 0.42, 420));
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

  // ------------------------------------------------------------ traffic lights
  // Each intersection alternates east-west and north-south: green, yellow, then a short all-red.
  const GREEN = 5, YELLOW = 1.5, ALL_RED = 0.7, CYCLE = 2 * (GREEN + YELLOW + ALL_RED);
  function signal(ix, iy, axis) {             // axis "EW" | "NS" -> "green" | "yellow" | "red"
    const t = (((clock + ix * 0.9 + iy * 0.55) % CYCLE) + CYCLE) % CYCLE;
    const phase = axis === "EW" ? t : (t + GREEN + YELLOW + ALL_RED) % CYCLE;
    return phase < GREEN ? "green" : phase < GREEN + YELLOW ? "yellow" : "red";
  }
  const axisOf = (dir) => (dir[0] !== 0 ? "EW" : "NS");

  // ------------------------------------------------------------ static layer
  function buildStatic() {
    const dpr = window.devicePixelRatio || 1;
    const layer = document.createElement("canvas");
    layer.width = canvas.width; layer.height = canvas.height;
    const c = layer.getContext("2d");
    c.setTransform(dpr, 0, 0, dpr, 0, 0);
    const night = nightLevel();
    const W = city.width, H = city.height;
    const SW = 0.16; // sidewalk width (tiles)

    // grass
    for (let y = 0; y < H; y++)
      for (let x = 0; x < W; x++) {
        c.fillStyle = (x + y) % 2 ? "#5fae5a" : "#64b45e";
        c.fillRect(offX + x * T, y * T, T + 0.5, T + 0.5);
      }
    // asphalt
    c.fillStyle = "#3b3f4a";
    for (const k of roads) { const [x, y] = k.split(",").map(Number); c.fillRect(offX + x * T, y * T, T + 0.5, T + 0.5); }
    // sidewalks along every edge that faces a block
    c.fillStyle = "#a9adb8";
    for (const k of roads) {
      const [x, y] = k.split(",").map(Number);
      const X = offX + x * T, Y = y * T;
      const solid = (nx, ny) => !isRoad(nx, ny) && nx >= 0 && ny >= 0 && nx < W && ny < H;
      if (solid(x, y - 1)) c.fillRect(X, Y, T + 0.5, T * SW);
      if (solid(x, y + 1)) c.fillRect(X, Y + T * (1 - SW), T + 0.5, T * SW);
      if (solid(x - 1, y)) c.fillRect(X, Y, T * SW, T + 0.5);
      if (solid(x + 1, y)) c.fillRect(X + T * (1 - SW), Y, T * SW, T + 0.5);
    }
    // lane dashes
    c.strokeStyle = "#e8d36b"; c.lineWidth = Math.max(1, T * 0.05); c.setLineDash([T * 0.3, T * 0.3]);
    for (const y of Object.keys(city.rows).map(Number)) { c.beginPath(); c.moveTo(offX, py(y)); c.lineTo(offX + W * T, py(y)); c.stroke(); }
    for (const x of Object.keys(city.cols).map(Number)) { c.beginPath(); c.moveTo(px(x), 0); c.lineTo(px(x), H * T); c.stroke(); }
    c.setLineDash([]);
    // intersections: clean box, zebra crossings on all four sides, stop lines on each approach
    for (const k of inters) {
      const [x, y] = k.split(",").map(Number);
      const X = offX + x * T, Y = y * T;
      c.fillStyle = "#3b3f4a"; c.fillRect(X, Y, T, T);
      c.fillStyle = "#f2f2f2cc";
      const n = 5, sw = T / (n * 2);
      for (let i = 0; i < n; i++) {
        const o = i * 2 * sw + sw / 2;
        c.fillRect(X + o, Y + T * 0.02, sw, T * 0.14);              // north crossing
        c.fillRect(X + o, Y + T * 0.84, sw, T * 0.14);              // south crossing
        c.fillRect(X + T * 0.02, Y + o, T * 0.14, sw);              // west crossing
        c.fillRect(X + T * 0.84, Y + o, T * 0.14, sw);              // east crossing
      }
      c.fillStyle = "#ffffff";
      const lw = Math.max(1, T * 0.05);
      if (isRoad(x - 1, y)) c.fillRect(X - lw, Y + T / 2, lw, T / 2);      // eastbound stops (south half)
      if (isRoad(x + 1, y)) c.fillRect(X + T, Y, lw, T / 2);               // westbound (north half)
      if (isRoad(x, y - 1)) c.fillRect(X, Y - lw, T / 2, lw);              // southbound (west half)
      if (isRoad(x, y + 1)) c.fillRect(X + T / 2, Y + T, T / 2, lw);       // northbound (east half)
    }
    // street lamp posts (every few tiles along the sidewalks)
    c.fillStyle = "#2b2b35";
    for (const [lx, ly] of lampPositions()) { c.beginPath(); c.arc(lx, ly, Math.max(1.5, T * 0.07), 0, 7); c.fill(); }
    // street names
    c.fillStyle = "#ffffffaa"; c.font = `${Math.max(8, T * 0.34)}px Nunito, system-ui, sans-serif`; c.textBaseline = "middle";
    for (const [y, name] of Object.entries(city.rows)) c.fillText(name, offX + T * 4.2, py(+y) - T * 0.2);
    c.save();
    for (const [x, name] of Object.entries(city.cols)) {
      c.translate(px(+x) + T * 0.2, T * 4.5); c.rotate(Math.PI / 2); c.fillText(name, 0, 0); c.setTransform(dpr, 0, 0, dpr, 0, 0);
    }
    c.restore();

    // buildings
    for (const p of city.places) {
      const X = offX + p.x * T, Y = p.y * T, w = p.w * T, h = p.h * T, pad = T * 0.18;
      if (p.kind === "park") {
        c.fillStyle = "#4e9d4a"; roundRect(c, X + pad, Y + pad, w - 2 * pad, h - 2 * pad, T * 0.4); c.fill();
        c.strokeStyle = "#d9c89a"; c.lineWidth = T * 0.18; c.beginPath();      // footpath around the pond
        c.ellipse(X + w * 0.62, Y + h * 0.55, w * 0.27, h * 0.27, 0, 0, 7); c.stroke();
        c.fillStyle = "#6ec6ff"; c.beginPath(); c.ellipse(X + w * 0.62, Y + h * 0.55, w * 0.17, h * 0.15, 0, 0, 7); c.fill();
        c.font = `${T * 0.9}px serif`; c.textAlign = "center"; c.textBaseline = "middle";
        for (const [fx, fy] of [[0.16, 0.22], [0.3, 0.72], [0.9, 0.2], [0.14, 0.6], [0.45, 0.18], [0.92, 0.85]])
          c.fillText("🌳", X + w * fx, Y + h * fy);
        c.fillText("🛝", X + w * 0.3, Y + h * 0.42);
      } else {
        const open = p.open !== false;
        c.fillStyle = "#00000040"; roundRect(c, X + pad + T * 0.12, Y + pad + T * 0.14, w - 2 * pad, h - 2 * pad, T * 0.22); c.fill();
        c.fillStyle = "#f4efe6"; roundRect(c, X + pad, Y + pad, w - 2 * pad, h - 2 * pad, T * 0.22); c.fill();
        c.fillStyle = p.color; roundRect(c, X + pad, Y + pad, w - 2 * pad, Math.min(T * 0.7, h * 0.35), T * 0.22); c.fill();
        const lit = night > 0.3 && (open || !p.store);
        c.fillStyle = lit ? "#ffe9a3" : "#9fc6e6";
        for (let wx = X + pad + T * 0.35; wx < X + w - pad - T * 0.5; wx += T * 0.8)
          for (let wy = Y + pad + T * 0.95; wy < Y + h - pad - T * 0.5; wy += T * 0.8)
            c.fillRect(wx, wy, T * 0.35, T * 0.3);
        const [dx, dy] = p.door;
        const doorX = Math.min(Math.max(px(dx), X + pad + T * 0.2), X + w - pad - T * 0.2);
        const doorY = Math.min(Math.max(py(dy), Y + pad + T * 0.2), Y + h - pad - T * 0.2);
        c.fillStyle = "#6b4f3a"; c.fillRect(doorX - T * 0.15, doorY - T * 0.15, T * 0.3, T * 0.3);
        c.textAlign = "center"; c.textBaseline = "middle";
        c.font = `${Math.min(T * 1.1, h * 0.5)}px serif`;
        c.globalAlpha = p.store && !open ? 0.5 : 1;
        c.fillText(p.icon, X + w / 2, Y + h / 2 + T * 0.1);
        c.globalAlpha = 1;
      }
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

  function lampPositionsTiles() {
    const list = [];
    for (const k of roads) {
      const [x, y] = k.split(",").map(Number);
      if (isInter(x, y) || (x + y) % 3) continue;
      const horizontal = city.rows[y] !== undefined;
      for (const s of [-1, 1]) {
        const nx = horizontal ? x : x + s, ny = horizontal ? y + s : y;
        if (isRoad(nx, ny) || nx < 0 || ny < 0 || nx >= city.width || ny >= city.height) continue;
        list.push([x + (horizontal ? 0 : s * 0.42), y + (horizontal ? s * 0.42 : 0)]);
      }
    }
    return list;
  }

  let lampCache = null;
  function lampPositions() {
    if (lampCache && lampCache.T === T && lampCache.offX === offX) return lampCache.list;
    const list = [];
    for (const k of roads) {
      const [x, y] = k.split(",").map(Number);
      if (isInter(x, y) || (x + y) % 3) continue;
      const horizontal = city.rows[y] !== undefined;
      for (const s of [-1, 1]) {
        const nx = horizontal ? x : x + s, ny = horizontal ? y + s : y;
        if (isRoad(nx, ny) || nx < 0 || ny < 0 || nx >= city.width || ny >= city.height) continue;
        list.push([px(x) + (horizontal ? 0 : s * T * 0.42), py(y) + (horizontal ? s * T * 0.42 : 0)]);
      }
    }
    lampCache = { T, offX, list };
    return list;
  }

  // ------------------------------------------------------------ vehicles
  const PALETTE = ["#ffd166", "#7af0ff", "#a4b3ff", "#5ef2a0", "#ff9f43", "#ffffff", "#b39ddb", "#ef5350", "#4db6ac", "#90a4ae"];
  function entries() {
    const list = [];
    // just off-screen, so cars roll into town with room to stop at the first light
    for (const y of Object.keys(city.rows).map(Number)) { list.push([-1.5, y, [1, 0]]); list.push([city.width + 0.5, y, [-1, 0]]); }
    for (const x of Object.keys(city.cols).map(Number)) { list.push([x, -1.5, [0, 1]]); list.push([x, city.height + 0.5, [0, -1]]); }
    return list;
  }

  function makeVehicle(type) {
    const v = { type, color: pick(PALETTE), len: 0.8, cruise: rand(2.3, 3.2), v: 0, x: 0, y: 0, dir: [1, 0], ang: 0, next: null };
    if (type === "bus") Object.assign(v, { color: "#2f80ed", len: 1.45, cruise: rand(1.8, 2.2) });
    if (type === "taxi") Object.assign(v, { color: "#ffcc33" });
    if (type === "police") Object.assign(v, { color: "#f5f7ff", cruise: 3.3 });
    return v;
  }

  function nextIntersection(v) {
    // the next intersection centre ahead of the vehicle along its direction, or null
    let tx = Math.round(v.x), ty = Math.round(v.y);
    const ahead = (tx - v.x) * v.dir[0] + (ty - v.y) * v.dir[1];
    if (ahead < 0.001) { tx += v.dir[0]; ty += v.dir[1]; }
    for (let i = 0; i < 40; i++) {
      const offMap = tx < 0 || ty < 0 || tx >= city.width || ty >= city.height;
      if (!offMap && !isRoad(tx, ty)) return null;
      if (isInter(tx, ty)) return [tx, ty];
      tx += v.dir[0]; ty += v.dir[1];
    }
    return null;
  }

  function placeOnRoad(v, randomSpot) {
    if (randomSpot) {
      const spots = [...roads].filter((k) => !inters.has(k)).map((k) => k.split(",").map(Number));
      for (let tries = 0; tries < 30; tries++) {
        const [x, y] = pick(spots);
        const dir = city.rows[y] !== undefined ? (Math.random() < 0.5 ? [1, 0] : [-1, 0]) : (Math.random() < 0.5 ? [0, 1] : [0, -1]);
        if (vehicles.some((o) => o !== v && Math.hypot(o.x - x, o.y - y) < 1.6)) continue;
        Object.assign(v, { x, y, dir });
        break;
      }
    } else {
      const [x, y, dir] = pick(entries());
      if (vehicles.some((o) => o !== v && Math.hypot(o.x - x, o.y - y) < 1.8)) return false;
      Object.assign(v, { x, y, dir, v: v.cruise * 0.7 });
    }
    v.ang = Math.atan2(v.dir[1], v.dir[0]);
    v.next = nextIntersection(v);
    v.parked = false;
    if (v.next && signal(v.next[0], v.next[1], axisOf(v.dir)) !== "green") v.v = 0;  // arrive gently at a red
    return true;
  }

  function spawnTraffic() {
    const types = [...Array(13).fill("car"), "taxi", "taxi", "bus", "bus", "police"];
    for (const t of types) { const v = makeVehicle(t); vehicles.push(v); placeOnRoad(v, true); }
    for (let i = 0; i < 18; i++) walkers.push(newWalker(true));
  }

  function chooseTurn(v, ix, iy) {
    const [dx, dy] = v.dir;
    const options = [[[dx, dy], 0.6], [rightOf(v.dir), 0.2], [[dy, -dx], 0.2]]
      .filter(([d]) => isRoad(ix + d[0], iy + d[1]));
    if (!options.length) return [-dx, -dy];
    let r = Math.random() * options.reduce((s, [, w]) => s + w, 0);
    for (const [d, w] of options) { if ((r -= w) <= 0) return d; }
    return options[0][0];
  }

  function obstacles() {
    const list = vehicles.filter((v) => !v.parked);
    if (lala.mode === "drive" && lala.path.length) list.push({ x: lala.x, y: lala.y, dir: lala.dir, len: 0.9, isLala: true });
    return list;
  }

  function updateVehicle(v, dt, obs) {
    if (v.parked) { if ((v.wait -= dt) <= 0) placeOnRoad(v, false); return; }
    let target = v.cruise;
    // traffic light ahead
    if (v.next) {
      const [ix, iy] = v.next;
      const d = (ix - v.x) * v.dir[0] + (iy - v.y) * v.dir[1];     // distance to intersection centre
      const stopGap = d - 0.55 - v.len / 2;                          // distance to the stop line
      const light = signal(ix, iy, axisOf(v.dir));
      // on yellow, keep going only if it's too late to stop comfortably
      const committed = stopGap < (light === "yellow" ? 0.12 : -0.02);
      if (light !== "green" && !committed) target = Math.min(target, Math.max(0, stopGap) * 3.2);
    }
    // keep a safe distance from whatever is ahead in the same lane
    for (const o of obs) {
      if (o === v || o.dir[0] !== v.dir[0] || o.dir[1] !== v.dir[1]) continue;
      const ahead = (o.x - v.x) * v.dir[0] + (o.y - v.y) * v.dir[1];
      const side = Math.abs((o.x - v.x) * v.dir[1] - (o.y - v.y) * v.dir[0]);
      if (ahead <= 0 || ahead > 3 || side > 0.3) continue;
      const gap = ahead - (v.len + o.len) / 2 - 0.2;
      target = Math.min(target, Math.max(0, gap) * 3);
    }
    v.v = target < v.v ? target : Math.min(target, v.v + 2.2 * dt);   // brake instantly, accelerate gently
    let step = v.v * dt;
    // crossing the centre of an intersection: maybe turn
    while (v.next && step > 0) {
      const [ix, iy] = v.next;
      const d = (ix - v.x) * v.dir[0] + (iy - v.y) * v.dir[1];
      if (step < d) break;
      v.x = ix; v.y = iy; step -= Math.max(0, d);
      v.dir = chooseTurn(v, ix, iy);
      v.x += v.dir[0] * 0.001; v.y += v.dir[1] * 0.001;
      v.next = nextIntersection(v);
    }
    v.x += v.dir[0] * step; v.y += v.dir[1] * step;
    // smooth the drawn heading
    const want = Math.atan2(v.dir[1], v.dir[0]);
    let diff = ((want - v.ang + Math.PI * 3) % (Math.PI * 2)) - Math.PI;
    v.ang += diff * Math.min(1, dt * 10);
    // left town: come back in from some edge a little later
    if (v.x < -2 || v.y < -2 || v.x > city.width + 1 || v.y > city.height + 1) { v.parked = true; v.wait = rand(0.5, 4); }
  }

  // ------------------------------------------------------------ pedestrians
  const SHIRTS = ["#ff8a65", "#4fc3f7", "#aed581", "#ffd54f", "#ba68c8", "#f06292", "#4db6ac", "#e0e0e0", "#7986cb"];
  function newWalker(anywhere) {
    const shops = city.places.filter((p) => p.kind !== "home");
    const from = pick(shops), to = pick(shops.filter((p) => p !== from));
    const w = { shirt: pick(SHIRTS), pants: pick(["#3d4a63", "#2e3b2e", "#5a4632", "#222831", "#6b6f80"]), path: bfs(from.door, to.door), seg: 0, t: 0, x: from.door[0], y: from.door[1],
      dir: [1, 0], speed: rand(0.75, 1.05), fade: 0, leaving: false, dog: Math.random() < 0.15, waiting: false };
    if (anywhere && w.path.length > 2) { w.seg = (Math.random() * (w.path.length - 1)) | 0; [w.x, w.y] = w.path[w.seg]; }
    else w.fade = 0.01; // appear out of the door
    return w;
  }

  // Path follower shared by pedestrians and Lala: waits before stepping into an intersection on red.
  function followPath(a, dt, driving) {
    if (!a.path.length || a.seg >= a.path.length - 1) return true;
    const cur = a.path[a.seg], nxt = a.path[a.seg + 1];
    const dir = [nxt[0] - cur[0], nxt[1] - cur[1]];
    a.dir = dir;
    a.waiting = false;
    if (isInter(...nxt) && !isInter(...cur)) {
      const light = signal(nxt[0], nxt[1], axisOf(dir));
      const hold = driving ? 0 : 0.3;            // walkers wait at the kerb, cars at the stop line
      if (light !== "green" && a.t <= hold + 0.001) {
        a.t = Math.min(hold, a.t + dt * a.speed);
        a.waiting = a.t >= hold;
        a.x = cur[0] + dir[0] * a.t; a.y = cur[1] + dir[1] * a.t;
        return false;
      }
    }
    if (driving) {                               // don't drive into the car in front
      for (const o of vehicles) {
        if (o.parked || o.dir[0] !== dir[0] || o.dir[1] !== dir[1]) continue;
        const ahead = (o.x - a.x) * dir[0] + (o.y - a.y) * dir[1];
        const side = Math.abs((o.x - a.x) * dir[1] - (o.y - a.y) * dir[0]);
        if (ahead > 0 && ahead < 1.2 && side < 0.3) return false;
      }
    }
    a.t += dt * a.speed;
    if (a.t >= 1) { a.t = 0; a.seg++; }   // one tile at a time, so a red light ahead is never skipped
    if (a.seg >= a.path.length - 1) { [a.x, a.y] = a.path[a.path.length - 1]; return true; }
    const [x0, y0] = a.path[a.seg], [x1, y1] = a.path[a.seg + 1];
    a.t = Math.min(a.t, 0.999);
    a.x = x0 + (x1 - x0) * a.t; a.y = y0 + (y1 - y0) * a.t; a.dir = [x1 - x0, y1 - y0];
    return false;
  }

  function updateWalker(w, i, dt) {
    if (w.fade > 0 && w.fade < 1 && !w.leaving) w.fade = Math.min(1, w.fade + dt * 2);
    if (w.leaving) { w.fade -= dt * 2; if (w.fade <= 0) walkers[i] = newWalker(false); return; }
    if (followPath(w, dt, false)) { w.leaving = true; if (!w.fade) w.fade = 1; }
  }

  function updateLala(dt) {
    if (lala.mode === "idle") {
      if (followPath(lala, dt, false)) {
        const start = [Math.round(lala.x), Math.round(lala.y)];
        const near = [...roads].map((k) => k.split(",").map(Number))
          .filter(([x, y]) => Math.abs(x - lala.home[0]) + Math.abs(y - lala.home[1]) <= 3);
        lala.path = Math.random() < 0.5 ? bfs(start, lala.home) : bfs(start, pick(near));
        lala.seg = 0; lala.t = 0; lala.speed = 0.7;
        if (lala.path.length < 2) lala.path = [];
      }
    } else if (followPath(lala, dt, lala.mode === "drive")) {
      const done = lala.onArrive; lala.onArrive = null;
      lala.mode = "idle"; lala.path = []; lala.home = [Math.round(lala.x), Math.round(lala.y)];
      done?.();
    }
  }

  // ------------------------------------------------------------ drawing actors
  function drawVehicle(v, x, y, ang, night) {
    ctx.save(); ctx.translate(x, y); ctx.rotate(ang);
    const L = T * v.len, Wd = T * (v.type === "bus" ? 0.5 : 0.42);
    ctx.fillStyle = "#00000055"; roundRect(ctx, -L / 2 + 2, -Wd / 2 + 2, L, Wd, Wd * 0.3); ctx.fill();
    ctx.fillStyle = "#1d1d22";
    for (const fx of v.type === "bus" ? [-0.32, 0.3] : [-0.28, 0.28])
      for (const s of [-1, 1]) ctx.fillRect(L * fx - L * 0.08, s * Wd / 2 - Wd * 0.08, L * 0.16, Wd * 0.16);
    ctx.fillStyle = v.color; roundRect(ctx, -L / 2, -Wd / 2, L, Wd, Wd * 0.28); ctx.fill();
    if (v.type === "bus") {
      ctx.fillStyle = "#cfe8ff";
      for (let i = -3; i <= 2; i++) ctx.fillRect(i * L * 0.13, -Wd * 0.38, L * 0.09, Wd * 0.76);
      ctx.fillStyle = "#ffffff"; ctx.fillRect(L * 0.36, -Wd * 0.4, L * 0.08, Wd * 0.8);
    } else {
      ctx.fillStyle = "#bfe6ff"; roundRect(ctx, L * 0.08, -Wd * 0.36, L * 0.2, Wd * 0.72, Wd * 0.12); ctx.fill();
      ctx.fillStyle = "#00000030"; roundRect(ctx, -L * 0.3, -Wd * 0.34, L * 0.32, Wd * 0.68, Wd * 0.12); ctx.fill();
    }
    if (v.type === "taxi") { ctx.fillStyle = "#222"; ctx.fillRect(-L * 0.12, -Wd * 0.18, L * 0.16, Wd * 0.36); }
    if (v.type === "police") {
      const on = Math.floor(clock * 6) % 2;
      ctx.fillStyle = on ? "#ff3b3b" : "#3b7bff"; ctx.fillRect(-L * 0.12, -Wd * 0.4, L * 0.12, Wd * 0.4);
      ctx.fillStyle = on ? "#3b7bff" : "#ff3b3b"; ctx.fillRect(-L * 0.12, 0, L * 0.12, Wd * 0.4);
    }
    // brake lights when stopping, headlights at night
    if (v.v !== undefined && v.v < v.cruise * 0.4) {
      ctx.fillStyle = "#ff3030"; ctx.fillRect(-L / 2, -Wd * 0.4, L * 0.05, Wd * 0.22); ctx.fillRect(-L / 2, Wd * 0.18, L * 0.05, Wd * 0.22);
    }
    if (night > 0.35) {
      ctx.fillStyle = "#fff6b066"; ctx.beginPath();
      ctx.moveTo(L / 2, -Wd * 0.3); ctx.lineTo(L / 2 + T * 0.9, -Wd * 0.75); ctx.lineTo(L / 2 + T * 0.9, Wd * 0.75); ctx.lineTo(L / 2, Wd * 0.3); ctx.fill();
    }
    ctx.restore();
  }

  // Lala's look: blue tee, dark trousers, orange cap, shades, blue car with a stripe
  const LALA = { shirt: "#2f9bff", pants: "#1f2a44", cap: "#ff8c1a", car: "#1e88e5", tag: "#1e88e5", route: "#ffb020" };

  function drawCap(x, y, s, color, facing = 1) {
    ctx.fillStyle = color;
    ctx.beginPath(); ctx.arc(x, y, s, Math.PI, 0); ctx.fill();                 // crown
    ctx.fillRect(x - s * 0.15 + facing * s * 0.55, y - s * 0.18, s * 1.1, s * 0.3); // brim
    ctx.fillStyle = "#ffffff"; ctx.beginPath(); ctx.arc(x, y - s * 0.45, s * 0.18, 0, 7); ctx.fill(); // button
  }

  function drawLalaCar(x, y, ang, night) {
    drawVehicle({ type: "car", len: 0.95, color: LALA.car, v: lala.waiting ? 0 : 9, cruise: 4 }, x, y, ang, night);
    ctx.save(); ctx.translate(x, y); ctx.rotate(ang);                           // racing stripe
    ctx.fillStyle = "#ffffff"; ctx.fillRect(-T * 0.47, -T * 0.04, T * 0.94, T * 0.08);
    ctx.restore();
    ctx.fillStyle = "#e0ac80"; ctx.beginPath(); ctx.arc(x, y - T * 0.05, T * 0.16, 0, 7); ctx.fill();
    drawCap(x, y - T * 0.1, T * 0.17, LALA.cap, Math.cos(ang) >= 0 ? 1 : -1);
  }

  function drawPerson(x, y, shirt, time, moving, isLala = false, alpha = 1, pants = "#3d4a63") {
    const s = isLala ? T * 0.95 : T * 0.55;
    const swing = moving ? Math.sin(time * 11) * s * 0.12 : 0;
    ctx.globalAlpha = alpha;
    ctx.fillStyle = "#00000044"; ctx.beginPath(); ctx.ellipse(x, y + s * 0.42, s * 0.25, s * 0.08, 0, 0, 7); ctx.fill();
    // legs (trousers) and shoes
    ctx.strokeStyle = isLala ? LALA.pants : pants; ctx.lineWidth = Math.max(1.6, s * 0.11); ctx.lineCap = "round";
    ctx.beginPath(); ctx.moveTo(x - s * 0.07, y + s * 0.12); ctx.lineTo(x - s * 0.07 + swing, y + s * 0.38);
    ctx.moveTo(x + s * 0.07, y + s * 0.12); ctx.lineTo(x + s * 0.07 - swing, y + s * 0.38); ctx.stroke();
    // arms
    ctx.strokeStyle = "#e0ac80"; ctx.lineWidth = Math.max(1.2, s * 0.07);
    ctx.beginPath(); ctx.moveTo(x - s * 0.17, y - s * 0.1); ctx.lineTo(x - s * 0.2 - swing * 0.6, y + s * 0.12);
    ctx.moveTo(x + s * 0.17, y - s * 0.1); ctx.lineTo(x + s * 0.2 + swing * 0.6, y + s * 0.12); ctx.stroke();
    // t-shirt torso
    ctx.fillStyle = isLala ? LALA.shirt : shirt;
    roundRect(ctx, x - s * 0.18, y - s * 0.17, s * 0.36, s * 0.34, s * 0.08); ctx.fill();
    // head + short hair
    ctx.fillStyle = "#e0ac80"; ctx.beginPath(); ctx.arc(x, y - s * 0.3, s * 0.14, 0, 7); ctx.fill();
    if (isLala) {
      drawCap(x, y - s * 0.36, s * 0.15, LALA.cap);
      ctx.fillStyle = "#111"; ctx.fillRect(x - s * 0.1, y - s * 0.32, s * 0.2, s * 0.05);   // shades
    } else {
      ctx.fillStyle = "#4a3426"; ctx.beginPath(); ctx.arc(x, y - s * 0.34, s * 0.14, Math.PI * 1.05, Math.PI * 1.95); ctx.fill();
    }
    ctx.globalAlpha = 1;
  }

  function drawSignals() {
    const r = Math.max(1.6, T * 0.075);
    for (const k of inters) {
      const [x, y] = k.split(",").map(Number);
      const cx = px(x), cy = py(y);
      for (const d of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        if (!isRoad(x - d[0], y - d[1])) continue;      // no traffic comes from that side
        const light = signal(x, y, axisOf(d));
        const rt = rightOf(d);
        // head sits on the near-right corner for traffic heading in direction d
        const hx = cx - d[0] * T * 0.62 + rt[0] * T * 0.62, hy = cy - d[1] * T * 0.62 + rt[1] * T * 0.62;
        const horiz = d[1] !== 0;                       // lay the 3 lamps across the approach
        const w = horiz ? r * 6.4 : r * 2.4, h = horiz ? r * 2.4 : r * 6.4;
        ctx.fillStyle = "#15151c"; roundRect(ctx, hx - w / 2, hy - h / 2, w, h, r); ctx.fill();
        ["red", "yellow", "green"].forEach((c, i) => {
          const o = (i - 1) * r * 2;
          const lx = hx + (horiz ? o : 0), ly = hy + (horiz ? 0 : o);
          const on = c === light;
          ctx.fillStyle = on ? { red: "#ff3b3b", yellow: "#ffd23b", green: "#3dff7a" }[c] : "#3a3a44";
          ctx.beginPath(); ctx.arc(lx, ly, r * 0.8, 0, 7); ctx.fill();
          if (on) { ctx.fillStyle = { red: "#ff3b3b33", yellow: "#ffd23b33", green: "#3dff7a33" }[c]; ctx.beginPath(); ctx.arc(lx, ly, r * 2.2, 0, 7); ctx.fill(); }
        });
      }
    }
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
  function simulate(dt) {
    // the town's life, independent of how it's drawn (2D canvas here, or the 3D view in city3d.js)
    clock += dt;
    walkers.forEach((w, i) => updateWalker(w, i, dt));
    const obs = obstacles();
    for (const v of vehicles) updateVehicle(v, dt, obs);
    updateLala(dt);
  }

  function frame(now) {
    const dt = Math.min(0.1, (now - last) / 1000); last = now;
    if (!city) { requestAnimationFrame(frame); return; }
    if (window.city3d?.active) {            // the 3D view draws the town: just keep it alive
      simulate(dt);
      window.city3d.render(now / 1000, dt);
      requestAnimationFrame(frame); return;
    }
    if (canvas.offsetParent === null) { requestAnimationFrame(frame); return; }
    clock += dt;
    if (!staticLayer || staticHour !== new Date().getHours()) buildStatic();
    const time = now / 1000;
    const night = nightLevel();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(staticLayer, 0, 0);
    const dpr = window.devicePixelRatio || 1;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    // ducks on the pond
    const park = city.places.find((p) => p.kind === "park");
    if (park) {
      const cx = offX + (park.x + park.w * 0.62) * T, cy = (park.y + park.h * 0.55) * T;
      for (const d of ducks) {
        d.a += dt * d.s * 0.6;
        const dx = cx + Math.cos(d.a) * park.w * T * 0.1, dy = cy + Math.sin(d.a) * park.h * T * 0.08;
        ctx.fillStyle = "#fff"; ctx.beginPath(); ctx.ellipse(dx, dy, T * 0.16, T * 0.11, d.a + Math.PI / 2, 0, 7); ctx.fill();
        ctx.fillStyle = "#ffb300"; ctx.beginPath(); ctx.arc(dx + Math.cos(d.a + Math.PI / 2) * T * 0.15, dy + Math.sin(d.a + Math.PI / 2) * T * 0.15, T * 0.05, 0, 7); ctx.fill();
      }
    }

    // route line
    if (route && route.path.length > 1) {
      ctx.lineCap = "round"; ctx.lineJoin = "round";
      ctx.strokeStyle = LALA.route;
      ctx.lineWidth = T * 0.24; ctx.setLineDash(route.status === "pending" ? [T * 0.4, T * 0.35] : []);
      ctx.lineDashOffset = -time * T * 1.5;
      ctx.globalAlpha = 0.85;
      ctx.beginPath(); route.path.forEach(([x, y], i) => (i ? ctx.lineTo(px(x), py(y)) : ctx.moveTo(px(x), py(y)))); ctx.stroke();
      ctx.globalAlpha = 1; ctx.setLineDash([]);
      const [ex, ey] = route.path[route.path.length - 1];
      ctx.font = `${T * 1.1}px serif`; ctx.textAlign = "center"; ctx.textBaseline = "bottom";
      ctx.fillText("📍", px(ex), py(ey) - Math.abs(Math.sin(time * 3)) * T * 0.3 + T * 0.2);
    }

    // pedestrians on the sidewalks (right-hand side of their direction)
    walkers.forEach((w, i) => updateWalker(w, i, dt));
    for (const w of walkers) {
      const rt = rightOf(w.dir);
      const x = px(w.x) + rt[0] * T * 0.4, y = py(w.y) + rt[1] * T * 0.4;
      drawPerson(x, y, w.shirt, time + w.speed * 7, !w.waiting, false, Math.max(0, Math.min(1, w.fade || 1)), w.pants);
      if (w.dog) { ctx.font = `${T * 0.42}px serif`; ctx.textAlign = "center"; ctx.textBaseline = "middle"; ctx.fillText("🐕", x - w.dir[0] * T * 0.35, y - w.dir[1] * T * 0.35 + T * 0.12); }
    }

    // traffic (right-hand lane)
    const obs = obstacles();
    for (const v of vehicles) updateVehicle(v, dt, obs);
    for (const v of vehicles) {
      if (v.parked) continue;
      const rt = rightOf(v.dir);
      drawVehicle(v, px(v.x) + rt[0] * T * 0.2, py(v.y) + rt[1] * T * 0.2, v.ang, night);
    }

    // Lala
    updateLala(dt);
    const lrt = rightOf(lala.dir);
    let lx = px(lala.x), ly = py(lala.y);
    if (lala.mode === "drive") { lx += lrt[0] * T * 0.2; ly += lrt[1] * T * 0.2; drawLalaCar(lx, ly, Math.atan2(lala.dir[1], lala.dir[0]), night); }
    else { lx += lrt[0] * T * 0.36; ly += lrt[1] * T * 0.36; drawPerson(lx, ly, LALA.shirt, time, lala.path.length > 0 && !lala.waiting, true); }

    drawSignals();

    // night: darken, then add lamp and window glow on top
    if (night > 0) {
      ctx.fillStyle = `rgba(10, 8, 40, ${0.45 * night})`; ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.globalCompositeOperation = "lighter";
      for (const [gx, gy] of lampPositions()) {
        const g = ctx.createRadialGradient(gx, gy, 0, gx, gy, T * 1.1);
        g.addColorStop(0, `rgba(255, 214, 120, ${0.38 * night})`); g.addColorStop(1, "rgba(255, 214, 120, 0)");
        ctx.fillStyle = g; ctx.beginPath(); ctx.arc(gx, gy, T * 1.1, 0, 7); ctx.fill();
      }
      ctx.globalCompositeOperation = "source-over";
      drawSignals(); // signals stay bright at night
    }

    // Lala's name tag & speech bubble
    ctx.font = `800 ${Math.max(9, T * 0.42)}px Nunito, sans-serif`; ctx.textAlign = "center"; ctx.textBaseline = "middle";
    const ny = Math.max(T * 0.35, ly - T * 1.05);
    ctx.fillStyle = LALA.tag; const nw = ctx.measureText("Lala").width + T * 0.5;
    roundRect(ctx, lx - nw / 2, ny - T * 0.28, nw, T * 0.56, T * 0.28); ctx.fill();
    ctx.fillStyle = "#fff"; ctx.fillText("Lala", lx, ny + 1);
    if (speech && speech.until > time) {
      ctx.font = `700 ${Math.max(10, T * 0.45)}px Nunito, sans-serif`;
      const tw = Math.min(ctx.measureText(speech.text).width, T * 12) + T * 0.8;
      const sx = Math.min(Math.max(lx, offX + tw / 2 + 4), offX + city.width * T - tw / 2 - 4);
      const sy = ny > T * 1.6 ? ny - T * 0.9 : ny + T * 1.6;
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
    $("city-toggle").textContent = wrap.classList.contains("collapsed") ? "▸ Show map" : "▾ Hide map";
    if (!wrap.classList.contains("collapsed")) resize();
  };

  function setWhere(text) { if (window.getWorld?.() !== "real") $("city-where").textContent = `📍 Lala is at ${text}`; }
  setInterval(() => { $("city-clock").textContent = new Date().toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }) + (nightLevel() > 0.5 ? " 🌙" : " ☀️"); }, 1000);

  // ------------------------------------------------------------ API for app.js
  function startTrip(prop) {
    const path = prop.path;
    route = { path, status: "active", dest: prop.dest };
    Object.assign(lala, { mode: prop.mode === "drive" ? "drive" : "walk", path, seg: 0, t: 0,
      speed: prop.mode === "drive" ? 5.5 : 1.8 });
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
        window.showMap?.();   // watch the trip on the map
        window.setMoodFromCity?.("excited", prop.mode === "drive" ? "Road trip! 🚗" : "Let's walk! 🚶‍♀️");
        const live = setInterval(() => {   // narrate the trip: red lights, traffic, progress
          const left = Math.max(0, lala.path.length - 1 - lala.seg);
          const miles = (left * (city.miles_per_tile || 0.05)).toFixed(2);
          status.textContent = lala.waiting
            ? `🚦 Waiting at a red light… (${miles} mi to go)`
            : `${icon} On the way to ${prop.dest_name}… (${miles} mi to go)`;
        }, 250);
        try { await startTrip(prop); } finally { clearInterval(live); }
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

  // read-only peek for debugging/tests: window.cityDebug.vehicles etc.
  window.cityDebug = { vehicles, walkers, lala, signal: (x, y, axis) => signal(x, y, axis), isInter: (x, y) => isInter(x, y) };
  // what the 3D view reads each frame
  window.citySim = {
    get city() { return city; }, vehicles, walkers, lala, ducks,
    get route() { return route; }, get highlights() { return highlights; }, get speech() { return speech; },
    signal: (x, y, axis) => signal(x, y, axis), isInter: (x, y) => isInter(x, y), isRoad: (x, y) => isRoad(x, y),
    rightOf, nightLevel, lampPositionsTiles,
    clickPlace(p) {
      const input = $("input");
      input.value = p.store ? `What's good at ${p.name} today? Take me there if it's open.` : `Take me to ${p.name}!`;
      input.focus();
    },
  };

  window.city = {
    highlight(ev) { highlights = { item: ev.item, results: ev.results, until: performance.now() / 1000 + 90 }; },
    propose(prop) {
      route = { path: prop.path, status: "pending", dest: prop.dest };
      return proposalCard(prop);
    },
    say,
  };
})();
