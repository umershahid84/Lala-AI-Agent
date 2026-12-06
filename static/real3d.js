// Real map, 3D life: blocky people and cars moving along the real streets around you, and a 3D Lala,
// drawn with three.js inside MapLibre (a "custom layer" sharing the map's WebGL canvas).
// The people and cars are decoration: they follow real roads from OpenStreetMap, but they aren't real people.
import * as THREE from "three";
import { COLORS, makeCar, makePerson, rng } from "./models3d.js";

const SIZE = 17;           // models are tiny in real metres; draw them bigger so you can see them on a city map
const WALKERS = 26, CARS = 14;
const WALK = ["path", "minor", "service", "track", "residential", "tertiary", "pedestrian", "living_street"];
const DRIVE = ["primary", "secondary", "tertiary", "minor", "trunk"];
const PALETTE = [0xffd166, 0x7af0ff, 0xa4b3ff, 0x5ef2a0, 0xff9f43, 0xffffff, 0xb39ddb, 0xef5350, 0x4db6ac, 0x90a4ae];
const SHIRTS = ["#ff8a65", "#4fc3f7", "#aed581", "#ffd54f", "#ba68c8", "#f06292", "#4db6ac", "#e0e0e0", "#7986cb"];

function start() {
  const api = window.realMapApi;
  if (!api || start.done) return;
  start.done = true;
  const { map, maplibregl } = api;
  let origin = null, scale = 1;            // the layer's local origin (metres east / south of it)
  let lines = { walk: [], drive: [] };
  const agents = [];
  let lala = null, lalaCar = null, lampData = { type: "FeatureCollection", features: [] };
  const r = rng("real-life");
  const pick = (a) => a[Math.floor(r() * a.length)];

  const toLocal = (lng, lat) => {
    const m = maplibregl.MercatorCoordinate.fromLngLat([lng, lat], 0);
    return [(m.x - origin.x) / scale, (m.y - origin.y) / scale];   // [east metres, south metres]
  };

  function setOrigin(lngLat) {
    origin = maplibregl.MercatorCoordinate.fromLngLat(lngLat, 0);
    scale = origin.meterInMercatorCoordinateUnits();
  }

  // the real street network around the map centre, from the vector tiles already loaded
  function sampleRoads() {
    if (map.getZoom() < 14.5) return;
    const c = map.getCenter();
    setOrigin([c.lng, c.lat]);
    const feats = map.querySourceFeatures("openmaptiles", { sourceLayer: "transportation" });
    const out = { walk: [], drive: [] }, seen = new Set();
    for (const f of feats) {
      const cls = f.properties.class;
      const kinds = [WALK.includes(cls) && "walk", DRIVE.includes(cls) && "drive"].filter(Boolean);
      if (!kinds.length || f.properties.brunnel === "tunnel") continue;
      const parts = f.geometry.type === "LineString" ? [f.geometry.coordinates] :
        f.geometry.type === "MultiLineString" ? f.geometry.coordinates : [];
      for (const coords of parts) {
        const key = coords.length + ":" + coords[0].join(",");
        if (seen.has(key) || coords.length < 2) continue;
        seen.add(key);
        const pts = coords.map(([lng, lat]) => toLocal(lng, lat));
        if (pts.some(([x, z]) => Math.hypot(x, z) > 900)) continue;   // keep it to the neighbourhood
        let len = 0; const cum = [0];
        for (let i = 1; i < pts.length; i++) { len += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]); cum.push(len); }
        if (len < 25) continue;
        for (const k of kinds) out[k].push({ pts, cum, len });
      }
    }
    lines = out;
    for (const a of agents) respawn(a, true);
    // warm pools of street-light along the roads (every ~40 m)
    const lamps = [];
    for (const ln of [...out.drive, ...out.walk.filter((_, i) => i % 2 === 0)]) {
      for (let s = 25; s < ln.len; s += 60) {
        const p = along(ln, s);
        const len = Math.hypot(p.dx, p.dz) || 1;
        const x = p.x - p.dz / len * 6, z = p.z + p.dx / len * 6;   // on the kerb
        const m = new maplibregl.MercatorCoordinate(origin.x + x * scale, origin.y + z * scale, 0).toLngLat();
        lamps.push({ type: "Feature", properties: {}, geometry: { type: "Point", coordinates: [m.lng, m.lat] } });
      }
    }
    lampData = { type: "FeatureCollection", features: lamps.slice(0, 1500) };
    map.getSource("lala-lamps")?.setData(lampData);
  }

  function respawn(a, anywhere) {
    const pool = lines[a.kind];
    if (!pool.length) { a.obj.visible = false; return; }
    a.line = pick(pool);
    a.dirn = r() < 0.5 ? 1 : -1;
    a.s = anywhere ? r() * a.line.len : (a.dirn > 0 ? 0 : a.line.len);
    a.obj.visible = true;
  }

  function along(line, s) {
    s = Math.max(0, Math.min(line.len, s));
    let i = 1;
    while (i < line.cum.length - 1 && line.cum[i] < s) i++;
    const a = line.pts[i - 1], b = line.pts[i], seg = line.cum[i] - line.cum[i - 1] || 1, t = (s - line.cum[i - 1]) / seg;
    return { x: a[0] + (b[0] - a[0]) * t, z: a[1] + (b[1] - a[1]) * t, dx: b[0] - a[0], dz: b[1] - a[1] };
  }

  const layer = {
    id: "lala-3d-life", type: "custom", renderingMode: "3d",
    onAdd(m, gl) {
      // the map's style changes between day and night, which removes and re-adds this layer:
      // only the renderer is made again, the people and cars carry on where they were
      this.renderer = new THREE.WebGLRenderer({ canvas: m.getCanvas(), context: gl, antialias: true });
      this.renderer.autoClear = false;
      if (this.scene) { this.setTheme(); return; }
      this.camera = new THREE.Camera();
      this.scene = new THREE.Scene();
      this.hemi = new THREE.HemisphereLight(0xc8d4ff, 0x30201a, 1.6); this.scene.add(this.hemi);
      this.sun = new THREE.DirectionalLight(0xffe2b8, 1.4); this.sun.position.set(-60, 120, 40); this.scene.add(this.sun);
      this.setTheme();
      for (let i = 0; i < WALKERS + CARS; i++) {
        const kind = i < WALKERS ? "walk" : "drive";
        const obj = kind === "walk"
          ? makePerson({ shirt: new THREE.Color(pick(SHIRTS)), pants: new THREE.Color(pick(["#3d4a63", "#2e3b2e", "#5a4632", "#222831"])),
            skin: pick(COLORS.skins), hair: pick(COLORS.hair) })
          : makeCar({ type: r() < 0.15 ? "taxi" : "car", color: pick(PALETTE), len: 0.8 });
        obj.scale.setScalar(SIZE * (kind === "walk" ? 1 : 0.7));
        obj.visible = false;
        this.scene.add(obj);
        agents.push({ kind, obj, speed: kind === "walk" ? 2.5 + r() * 1.5 : 9 + r() * 6, s: 0, dirn: 1, line: null, phase: r() * 10 });
      }
      lala = makePerson({ shirt: COLORS.lala.hoodie, pants: COLORS.lala.pants, skin: COLORS.lala.skin, lala: true });
      lala.scale.setScalar(SIZE * 1.5);
      lalaCar = makeCar({ type: "car", color: COLORS.lala.car, len: 0.95 }, true);
      lalaCar.scale.setScalar(SIZE * 0.85);
      lala.visible = lalaCar.visible = false;
      this.scene.add(lala, lalaCar);
      this.last = performance.now();
    },
    setTheme() {
      const day = api.theme?.() === "day";
      this.hemi.color.set(day ? 0xffffff : 0xc8d4ff); this.hemi.groundColor.set(day ? 0x8a8070 : 0x30201a);
      this.hemi.intensity = day ? 2.2 : 1.6;
      this.sun.color.set(day ? 0xfff4e0 : 0xffe2b8); this.sun.intensity = day ? 2.0 : 1.4;
    },
    render(gl, matrix) {
      if (!origin) return;
      const now = performance.now(), dt = Math.min(0.1, (now - this.last) / 1000); this.last = now;
      const t = now / 1000;
      for (const a of agents) {
        if (!a.line) { if (lines[a.kind].length) respawn(a, true); else continue; }
        a.s += a.dirn * a.speed * dt;
        if (a.s < 0 || a.s > a.line.len) { respawn(a, false); continue; }
        const p = along(a.line, a.s);
        const side = a.kind === "walk" ? 4.5 : 2.2;           // keep to the side of the road
        const len = Math.hypot(p.dx, p.dz) || 1, nx = -p.dz / len * a.dirn, nz = p.dx / len * a.dirn;
        a.obj.position.set(p.x + nx * side, 0, p.z + nz * side);
        a.obj.rotation.y = -Math.atan2(p.dz * a.dirn, p.dx * a.dirn);
        if (a.kind === "walk") {
          const s = Math.sin(t * 7 + a.phase) * 0.6, { legs, arms } = a.obj.userData;
          legs[0].rotation.z = s; legs[1].rotation.z = -s; arms[0].rotation.z = -s * 0.8; arms[1].rotation.z = s * 0.8;
        }
      }
      const at = api.lalaLngLat();
      if (at) {
        const [x, z] = toLocal(at.lngLat[0], at.lngLat[1]);
        const driving = at.mode === "drive";
        lala.visible = !driving; lalaCar.visible = driving;
        const o = driving ? lalaCar : lala;
        o.position.set(x, 0, z);
        o.rotation.y = at.heading || 0;
        if (!driving) { const s = Math.sin(t * 6) * 0.3, { legs, arms } = lala.userData; legs[0].rotation.z = s * 0.4; legs[1].rotation.z = -s * 0.4; arms[0].rotation.z = -s * 0.3; arms[1].rotation.z = s * 0.3; }
      }
      // local metres -> map: x east, y up, z south
      const l = new THREE.Matrix4().makeTranslation(origin.x, origin.y, origin.z)
        .scale(new THREE.Vector3(scale, -scale, scale))
        .multiply(new THREE.Matrix4().makeRotationX(Math.PI / 2));
      this.camera.projectionMatrix = new THREE.Matrix4().fromArray(matrix).multiply(l);
      this.renderer.resetState();
      this.renderer.render(this.scene, this.camera);
    },
  };

  // street-light glow under the buildings (night only), then the 3D layer. Added again after every
  // day/night style switch, since a new style starts without them.
  function addLayers() {
    if (map.getLayer(layer.id)) return;
    const night = api.theme?.() !== "day";
    try {
      if (!map.getSource("lala-lamps")) map.addSource("lala-lamps", { type: "geojson", data: lampData });
      if (!map.getLayer("lala-lamp-glow")) map.addLayer({ id: "lala-lamp-glow", type: "circle", source: "lala-lamps", minzoom: 14,
        layout: { visibility: night ? "visible" : "none" },
        paint: { "circle-color": "#ffc66e", "circle-blur": 1, "circle-opacity": 0.24,
          "circle-radius": ["interpolate", ["exponential", 2], ["zoom"], 14, 2, 17, 15, 19, 55] } },
        map.getLayer("lala-buildings") ? "lala-buildings" : undefined);
      map.addLayer(layer);
    } catch {
      // the map was still switching between its day and night style: try again once it has settled
      map.once("idle", addLayers);
    }
  }
  addLayers();
  window.addEventListener("realmap-style", addLayers);
  // keep things moving (~30 fps is plenty) only while the real map is on screen
  setInterval(() => { if (document.getElementById("real-map")?.offsetParent) map.triggerRepaint(); }, 33);
  let lastSample = null;
  map.on("moveend", () => {
    const c = map.getCenter();
    if (!lastSample || c.distanceTo(lastSample) > 300 || !lines.walk.length) { lastSample = c; sampleRoads(); }
  });
  map.on("idle", () => { if (!lines.walk.length && !lines.drive.length) sampleRoads(); });
}

window.addEventListener("realmap-ready", start);
start();
