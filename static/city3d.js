// Lalaville in 3D: a low-poly night town drawn with three.js on top of the town simulation in city.js
// (traffic lights, cars, people and Lala all come from window.citySim). Everything here is built from
// simple boxes and cylinders: chunky brick buildings with lit windows, rooftop water tanks, street lamps,
// blocky people and an original 3D Lala (blue hoodie, orange cap, shades).
import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { EffectComposer } from "three/addons/postprocessing/EffectComposer.js";
import { RenderPass } from "three/addons/postprocessing/RenderPass.js";
import { UnrealBloomPass } from "three/addons/postprocessing/UnrealBloomPass.js";
import { OutputPass } from "three/addons/postprocessing/OutputPass.js";

const $ = (id) => document.getElementById(id);
const sim = () => window.citySim;
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

// deterministic "random" per name, so each building always looks the same
function hash(str) { let h = 2166136261; for (const c of String(str)) { h ^= c.charCodeAt(0); h = Math.imul(h, 16777619); } return (h >>> 0) / 4294967295; }
function rng(seed) { let s = Math.floor(hash(seed) * 2 ** 31) || 1; return () => ((s = Math.imul(s ^ (s >>> 15), 2246822507) ^ Math.imul(s ^ (s >>> 13), 3266489909)) >>> 0) / 4294967295; }

const COLORS = {
  brick: [0x6e2f26, 0x7d3a2c, 0x5a2a22, 0x6a4a3a, 0x4a3a35, 0x3d4656, 0x6b5844],
  asphalt: 0x2a2a31, sidewalk: 0x55565e, curb: 0x6c6d75, grass: 0x2f5a34, lane: 0xd9b44a, white: 0xd8d8d8,
  window: 0xffcf73, windowOff: 0x1b2130, roof: 0x2b2b30,
  lala: { hoodie: 0x2f9bff, pants: 0x1f2a44, cap: 0xff8c1a, skin: 0xe0ac80, shoes: 0xf2f2f2, car: 0x1e88e5 },
  skins: [0xe0ac80, 0xc68a5e, 0x8d5a3b, 0xf1c9a5, 0x6b4430], hair: [0x2b1d14, 0x4a3426, 0x111111, 0x8a6a3a, 0x6b6b6b],
};

class City3D {
  constructor() {
    this.active = false;
    this.ready = false;
    this.follow = true;          // start close to Lala, at street level
    this.followOffset = new THREE.Vector3(-2.4, 5.4, 4.0);
    this.cars = new Map();
    this.people = new Map();
    this.labels = [];
    this.routeKey = null;
  }

  // ------------------------------------------------------------------ setup
  init() {
    const host = document.querySelector(".city-canvas");
    if (!host) return false;
    let renderer;
    try { renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: "high-performance" }); }
    catch { return false; }  // no WebGL: keep the 2D town
    this.host = host;
    this.renderer = renderer;
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));  // easy on laptops without a graphics card
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.domElement.className = "city3d-canvas";
    host.append(renderer.domElement);

    this.labelLayer = document.createElement("div");
    this.labelLayer.className = "city3d-labels";
    host.append(this.labelLayer);

    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(38, 1, 0.1, 200);
    this.camera.position.set(-4, 21, 20);
    this.controls = new OrbitControls(this.camera, renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.maxPolarAngle = 1.22;
    this.controls.minDistance = 4;
    this.controls.maxDistance = 42;
    this.controls.target.set(0, 0, 1);
    // while following, dragging/zooming changes the viewing angle around Lala instead of breaking away
    this.controls.addEventListener("end", () => { if (this.follow) this.followOffset.copy(this.camera.position).sub(this.controls.target); });
    this.controls.addEventListener("start", () => { this.flyTo = null; });

    this.hemi = new THREE.HemisphereLight(0x9fb4ff, 0x1a1420, 0.5);
    this.sun = new THREE.DirectionalLight(0xffe2b8, 1.2);
    this.sun.position.set(-14, 22, 10);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(1024, 1024);
    Object.assign(this.sun.shadow.camera, { left: -22, right: 22, top: 16, bottom: -16, near: 1, far: 70 });
    this.sun.shadow.bias = -0.0008;
    this.scene.add(this.hemi, this.sun);

    this.composer = new EffectComposer(renderer);
    this.composer.addPass(new RenderPass(this.scene, this.camera));
    this.bloom = new UnrealBloomPass(new THREE.Vector2(256, 256), 0.7, 0.55, 0.72);
    this.composer.addPass(this.bloom);
    this.composer.addPass(new OutputPass());

    new ResizeObserver(() => this.resize()).observe(host);
    this.raycaster = new THREE.Raycaster();
    renderer.domElement.addEventListener("pointermove", (e) => this.hover(e));
    renderer.domElement.addEventListener("pointerleave", () => $("city-tip")?.classList.add("hidden"));
    renderer.domElement.addEventListener("click", (e) => { const p = this.pick(e); if (p) sim().clickPlace(p); });
    $("follow-lala")?.addEventListener("click", () => this.setFollow(!this.follow));
    this.setFollow(true);
    return true;
  }

  resize() {
    const w = this.host.clientWidth, h = this.host.clientHeight;
    if (!w || !h) return;
    this.renderer.setSize(w, h);
    this.composer.setSize(w, h);
    this.bloom.resolution.set(w / 2, h / 2);  // glow at half resolution: looks the same, costs a quarter
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  setFollow(on) {
    this.follow = on;
    if (on) this.followOffset = new THREE.Vector3(-2.4, 5.4, 4.0);
    else { this.flyTo = { target: new THREE.Vector3(0, 0, 1), pos: new THREE.Vector3(-4, 21, 20) }; }  // whole town
    const b = $("follow-lala");
    if (b) { b.classList.toggle("on", on); b.textContent = on ? "🏙️ Whole town" : "🎥 Follow Lala"; }
  }

  // tile (x, y) -> world (x, 0, z), centred on the town
  wx(x) { return x - this.W / 2 + 0.5; }
  wz(y) { return y - this.H / 2 + 0.5; }

  // ------------------------------------------------------------------ the town
  build(city) {
    this.W = city.width; this.H = city.height;
    const S = this.scene;
    const std = (color, extra = {}) => new THREE.MeshStandardMaterial({ color, roughness: 0.9, metalness: 0.02, ...extra });
    this.mats = {
      asphalt: std(COLORS.asphalt), sidewalk: std(COLORS.sidewalk), curb: std(COLORS.curb), grass: std(COLORS.grass),
      lane: std(COLORS.lane, { emissive: 0x3a2a00 }), white: std(COLORS.white), roof: std(COLORS.roof),
      win: std(COLORS.window, { emissive: COLORS.window, emissiveIntensity: 1.6 }), winOff: std(COLORS.windowOff, { roughness: 0.4 }),
      roofTop: std(0x3a3940),
      lamp: std(0xfff0c8, { emissive: 0xffd88a, emissiveIntensity: 2.2 }), pole: std(0x1d1d22),
      water: std(0x2a5d7a, { roughness: 0.2, emissive: 0x08202c }), trunk: std(0x4a3222), leaf: std(0x2e6b34),
      tank: std(0x5b3d2a),
    };
    // ground (roads are the ground; blocks sit slightly higher as sidewalk slabs)
    const ground = new THREE.Mesh(new THREE.PlaneGeometry(this.W + 30, this.H + 30), this.mats.asphalt);
    ground.rotation.x = -Math.PI / 2; ground.receiveShadow = true; S.add(ground);

    const parkTiles = new Set();
    for (const p of city.places) if (p.kind === "park")
      for (let x = p.x; x < p.x + p.w; x++) for (let y = p.y; y < p.y + p.h; y++) parkTiles.add(`${x},${y}`);
    const slabs = [], grassTiles = [];
    for (let y = 0; y < this.H; y++) for (let x = 0; x < this.W; x++) {
      if (sim().isRoad(x, y)) continue;
      (parkTiles.has(`${x},${y}`) ? grassTiles : slabs).push([x, y]);
    }
    const inst = (geo, mat, list, place) => {
      const m = new THREE.InstancedMesh(geo, mat, Math.max(1, list.length));
      const o = new THREE.Object3D();
      list.forEach((it, i) => { place(o, it); o.updateMatrix(); m.setMatrixAt(i, o.matrix); });
      m.count = list.length; m.receiveShadow = true; S.add(m); return m;
    };
    inst(new THREE.BoxGeometry(1.001, 0.12, 1.001), this.mats.sidewalk, slabs, (o, [x, y]) => o.position.set(this.wx(x), 0.06, this.wz(y)));
    inst(new THREE.BoxGeometry(1.001, 0.1, 1.001), this.mats.grass, grassTiles, (o, [x, y]) => o.position.set(this.wx(x), 0.05, this.wz(y)));

    // lane dashes and zebra crossings
    const dashes = [], stripes = [];
    for (let y = 0; y < this.H; y++) for (let x = 0; x < this.W; x++) {
      if (!sim().isRoad(x, y)) continue;
      if (sim().isInter(x, y)) {
        for (let i = 0; i < 5; i++) {
          const o = -0.4 + i * 0.2;
          stripes.push([x + o, y - 0.38, 0], [x + o, y + 0.38, 0], [x - 0.38, y + o, 1], [x + 0.38, y + o, 1]);
        }
      } else dashes.push([x, y, city.rows[y] !== undefined ? 0 : 1]);
    }
    inst(new THREE.BoxGeometry(0.34, 0.012, 0.05), this.mats.lane, dashes, (o, [x, y, r]) => { o.position.set(this.wx(x), 0.006, this.wz(y)); o.rotation.set(0, r ? Math.PI / 2 : 0, 0); });
    inst(new THREE.BoxGeometry(0.1, 0.012, 0.2), this.mats.white, stripes, (o, [x, y, r]) => { o.position.set(this.wx(x), 0.007, this.wz(y)); o.rotation.set(0, r ? Math.PI / 2 : 0, 0); });

    // buildings: each one is a group with its own materials, so it can turn see-through when it hides Lala
    this.buildingMeshes = [];
    this.buildings = [];
    this.winMats = [];
    const winGeo = new THREE.BoxGeometry(0.16, 0.2, 0.02);
    for (const p of city.places) {
      if (p.kind === "park") { this.buildPark(p); continue; }
      const r = rng(p.id);
      const group = new THREE.Group();
      const m = {
        body: std(COLORS.brick[Math.floor(r() * COLORS.brick.length)]), roof: this.mats.roof.clone(),
        top: this.mats.roofTop.clone(), win: this.mats.win.clone(), winOff: this.mats.winOff.clone(), tank: this.mats.tank.clone(),
        pole: this.mats.pole.clone(), awning: std(new THREE.Color(p.color).multiplyScalar(0.8)),
        door: std(0xffd9a0, { emissive: 0xffc070, emissiveIntensity: p.open === false ? 0.05 : 1.2 }),
      };
      this.winMats.push(m.win);
      const w = p.w - 0.42, d = p.h - 0.42;
      const height = p.kind === "home" ? 0.95 : p.kind === "gas" ? 0.6 : 1.0 + r() * 1.2 + (p.w * p.h > 15 ? 0.35 : 0);
      const cx = this.wx(p.x + p.w / 2 - 0.5), cz = this.wz(p.y + p.h / 2 - 0.5);
      const body = new THREE.Mesh(new THREE.BoxGeometry(w, height, d), m.body);
      body.position.set(cx, 0.12 + height / 2, cz);
      body.castShadow = true; body.receiveShadow = true;
      body.userData.place = p; body.userData.building = group;
      group.add(body); this.buildingMeshes.push(body);
      // roof: a ledge and a slightly lighter, inset roof surface
      const ledge = new THREE.Mesh(new THREE.BoxGeometry(w + 0.08, 0.08, d + 0.08), m.roof);
      ledge.position.set(cx, 0.12 + height + 0.04, cz); ledge.castShadow = true; group.add(ledge);
      const top = new THREE.Mesh(new THREE.BoxGeometry(w - 0.12, 0.02, d - 0.12), m.top);
      top.position.set(cx, 0.12 + height + 0.085, cz); top.receiveShadow = true; group.add(top);
      // a water tank on some roofs
      if (r() < 0.45 && p.kind !== "gas") {
        const tank = new THREE.Group();
        const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.22, 0.42, 10), m.tank);
        barrel.position.y = 0.38; const cone = new THREE.Mesh(new THREE.ConeGeometry(0.25, 0.18, 10), m.roof); cone.position.y = 0.68;
        for (const [lx, lz] of [[-0.14, -0.14], [0.14, -0.14], [-0.14, 0.14], [0.14, 0.14]]) {
          const leg = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.2, 0.03), m.pole); leg.position.set(lx, 0.1, lz); tank.add(leg);
        }
        tank.add(barrel, cone);
        tank.position.set(cx + (r() - 0.5) * w * 0.4, 0.12 + height + 0.08, cz + (r() - 0.5) * d * 0.4);
        tank.traverse((o) => { o.castShadow = true; }); group.add(tank);
      }
      // windows on all four sides
      const lit = [], dark = [];
      const floors = Math.max(1, Math.floor((height - 0.35) / 0.42));
      const faces = [[w, d / 2 + 0.006, 0], [w, -d / 2 - 0.006, Math.PI], [d, w / 2 + 0.006, Math.PI / 2], [d, -w / 2 - 0.006, -Math.PI / 2]];
      for (const [span, off, rot] of faces) {
        const cols = Math.max(1, Math.floor(span / 0.36));
        for (let f = 0; f < floors; f++) for (let c = 0; c < cols; c++) {
          const along = -span / 2 + (c + 0.5) * (span / cols);
          const y = 0.12 + 0.42 + f * 0.42;
          const [x, z] = Math.abs(rot) === Math.PI / 2 ? [cx + off, cz + along] : [cx + along, cz + off];
          (r() < 0.62 ? lit : dark).push([x, y, z, rot]);
        }
      }
      for (const [list, mat] of [[lit, m.win], [dark, m.winOff]]) {
        const im = new THREE.InstancedMesh(winGeo, mat, Math.max(1, list.length));
        const o = new THREE.Object3D();
        list.forEach(([x, y, z, rot], i) => { o.position.set(x, y, z); o.rotation.set(0, rot, 0); o.updateMatrix(); im.setMatrixAt(i, o.matrix); });
        im.count = list.length; group.add(im);
      }
      // shop awning and a lit doorway facing the street
      const [dx, dy] = p.door;
      const fx = this.wx(dx) - cx, fz = this.wz(dy) - cz;
      const sideX = Math.abs(fx) - w / 2 > Math.abs(fz) - d / 2;
      const nx = sideX ? Math.sign(fx) : 0, nz = sideX ? 0 : Math.sign(fz);
      const doorX = sideX ? cx + nx * (w / 2) : Math.min(Math.max(this.wx(dx), cx - w / 2 + 0.3), cx + w / 2 - 0.3);
      const doorZ = sideX ? Math.min(Math.max(this.wz(dy), cz - d / 2 + 0.3), cz + d / 2 - 0.3) : cz + nz * (d / 2);
      if (p.kind !== "home") {
        const awning = new THREE.Mesh(new THREE.BoxGeometry(sideX ? 0.22 : 0.7, 0.06, sideX ? 0.7 : 0.22), m.awning);
        awning.position.set(doorX + nx * 0.11, 0.62, doorZ + nz * 0.11); awning.castShadow = true; group.add(awning);
      }
      const door = new THREE.Mesh(new THREE.BoxGeometry(sideX ? 0.02 : 0.24, 0.38, sideX ? 0.24 : 0.02), m.door);
      door.position.set(doorX + nx * 0.012, 0.12 + 0.19, doorZ + nz * 0.012); group.add(door);
      group.userData.mats = Object.values(m);
      group.userData.opacity = 1;
      S.add(group); this.buildings.push(group);
      // floating name label
      this.labels.push({ place: p, pos: new THREE.Vector3(cx, 0.12 + height + 0.35, cz), el: this.makeLabel(p) });
    }

    // street lamps
    const lamps = sim().lampPositionsTiles();
    inst(new THREE.CylinderGeometry(0.025, 0.03, 0.75, 6), this.mats.pole, lamps, (o, [x, y]) => o.position.set(this.wx(x), 0.12 + 0.375, this.wz(y)));
    this.lampHeads = inst(new THREE.SphereGeometry(0.07, 8, 6), this.mats.lamp, lamps, (o, [x, y]) => o.position.set(this.wx(x), 0.9, this.wz(y)));

    this.buildSignals(city);
    this.buildOutskirts(city);
    this.buildLampLights(lamps);
    this.buildRouteMarker();
    // Lala
    this.lala = this.makePerson({ shirt: COLORS.lala.hoodie, pants: COLORS.lala.pants, skin: COLORS.lala.skin, lala: true });
    this.lala.scale.setScalar(1.45);
    S.add(this.lala);
    this.lalaCar = this.makeCar({ type: "car", color: COLORS.lala.car, len: 0.95 }, true);
    S.add(this.lalaCar);
    this.lalaTag = document.createElement("div");
    this.lalaTag.className = "lala3d-tag";
    this.lalaTag.innerHTML = `<b>LALA</b>`;
    this.bubble = document.createElement("div");
    this.bubble.className = "lala3d-bubble hidden";
    this.labelLayer.append(this.lalaTag, this.bubble);
    // ducks
    this.duckMeshes = sim().ducks.map(() => {
      const g = new THREE.Group();
      const b = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.08, 0.09), std(0xf4f4f4)); b.position.y = 0.04;
      const h = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.07, 0.06), std(0x2e6b34)); h.position.set(0.07, 0.1, 0);
      const k = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.02, 0.03), std(0xffa000)); k.position.set(0.11, 0.09, 0);
      g.add(b, h, k); S.add(g); return g;
    });
    this.ready = true;
    this.resize();
  }

  // a ring of background blocks around the town, so the edges look like more city, not empty darkness
  buildOutskirts(city) {
    const tex = (() => {
      const c = document.createElement("canvas"); c.width = 64; c.height = 128;
      const g = c.getContext("2d"); const r = rng("outskirts");
      g.fillStyle = "#000"; g.fillRect(0, 0, 64, 128);
      for (let y = 6; y < 124; y += 14) for (let x = 5; x < 60; x += 12)
        if (r() < 0.55) { g.fillStyle = r() < 0.8 ? "#ffcf73" : "#9fd3ff"; g.fillRect(x, y, 6, 8); }
      const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
    })();
    const mat = new THREE.MeshStandardMaterial({ color: 0xffffff, map: tex, emissiveMap: tex, emissive: 0xffffff, emissiveIntensity: 0.9, roughness: 0.9 });
    this.outskirtsMat = mat;
    const spots = [];
    const isRoadOut = (x, y) => (city.rows[y] !== undefined) || (city.cols[x] !== undefined);
    for (let y = -6; y < this.H + 6; y++) for (let x = -8; x < this.W + 8; x++) {
      if (x >= 0 && y >= 0 && x < this.W && y < this.H) continue;
      if (isRoadOut(x, y)) continue;
      spots.push([x, y]);
    }
    const r = rng("ring");
    const m = new THREE.InstancedMesh(new THREE.BoxGeometry(0.92, 1, 0.92), mat, spots.length);
    const o = new THREE.Object3D(), col = new THREE.Color();
    spots.forEach(([x, y], i) => {
      // low right next to the town (never in the way of the camera), taller further out: a skyline
      const out = Math.max(-x, x - this.W + 1, -y, y - this.H + 1, 1);
      const h = Math.min(0.45 + out * 0.38, 3.2) * (0.7 + r() * 0.3);
      o.position.set(this.wx(x), h / 2, this.wz(y)); o.scale.set(1, h, 1); o.updateMatrix();
      m.setMatrixAt(i, o.matrix);
      m.setColorAt(i, col.setHex(COLORS.brick[Math.floor(r() * COLORS.brick.length)]).multiplyScalar(1.6));
    });
    m.receiveShadow = true;
    this.scene.add(m);
  }

  // warm pools of light under the street lamps closest to the camera
  buildLampLights(lamps) {
    this.lampSpots = lamps.map(([x, y]) => new THREE.Vector3(this.wx(x), 0.85, this.wz(y)));
    this.lampLights = Array.from({ length: 8 }, () => {
      const l = new THREE.PointLight(0xffc878, 0, 2.6, 1.6);
      this.scene.add(l); return l;
    });
    this.lampTimer = 0;
  }

  placeLampLights(dt, night) {
    if (!this.lampLights) return;
    this.lampTimer -= dt;
    if (this.lampTimer > 0 && this.lampNight === night) return;
    this.lampTimer = 0.4; this.lampNight = night;
    const t = this.controls.target;
    const nearest = [...this.lampSpots].sort((a, b) => a.distanceToSquared(t) - b.distanceToSquared(t)).slice(0, this.lampLights.length);
    this.lampLights.forEach((l, i) => { if (nearest[i]) l.position.copy(nearest[i]); l.intensity = night * 2.2; });
  }

  buildPark(p) {
    const S = this.scene, r = rng(p.id);
    const cx = this.wx(p.x + p.w * 0.62 - 0.5), cz = this.wz(p.y + p.h * 0.55 - 0.5);
    const pond = new THREE.Mesh(new THREE.CylinderGeometry(1, 1, 0.04, 28), this.mats.water);
    pond.scale.set(p.w * 0.17, 1, p.h * 0.15); pond.position.set(cx, 0.11, cz); S.add(pond);
    this.pond = { cx, cz, rx: p.w * 0.1, rz: p.h * 0.08 };
    for (let i = 0; i < 9; i++) {
      const x = this.wx(p.x + 0.4 + r() * (p.w - 1.2)), z = this.wz(p.y + 0.4 + r() * (p.h - 1.2));
      if (Math.hypot((x - cx) / (p.w * 0.2), (z - cz) / (p.h * 0.2)) < 1) continue;
      const tree = new THREE.Group();
      const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.07, 0.4, 6), this.mats.trunk); trunk.position.y = 0.3;
      const crown = new THREE.Mesh(new THREE.IcosahedronGeometry(0.32 + r() * 0.12, 0), this.mats.leaf); crown.position.y = 0.7;
      tree.add(trunk, crown); tree.position.set(x, 0, z); tree.traverse((m) => { m.castShadow = true; }); S.add(tree);
    }
    this.labels.push({ place: p, pos: new THREE.Vector3(this.wx(p.x + p.w / 2 - 0.5), 1.2, this.wz(p.y + p.h / 2 - 0.5)), el: this.makeLabel(p) });
  }

  buildSignals(city) {
    this.signals = [];
    const box = new THREE.BoxGeometry(0.1, 0.26, 0.08), bulb = new THREE.SphereGeometry(0.03, 8, 6);
    const pole = new THREE.CylinderGeometry(0.02, 0.02, 0.6, 6);
    for (const y of Object.keys(city.rows).map(Number)) for (const x of Object.keys(city.cols).map(Number)) {
      for (const d of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        if (!sim().isRoad(x - d[0], y - d[1])) continue;
        const rt = sim().rightOf(d);
        const g = new THREE.Group();
        const p = new THREE.Mesh(pole, this.mats.pole); p.position.y = 0.42;
        const head = new THREE.Mesh(box, this.mats.pole); head.position.y = 0.82;
        g.add(p, head);
        const bulbs = ["red", "yellow", "green"].map((c, i) => {
          const m = new THREE.Mesh(bulb, new THREE.MeshStandardMaterial({ color: 0x222222, emissive: 0x000000 }));
          m.position.set(0, 0.9 - i * 0.08, 0.045); g.add(m); return m;
        });
        g.position.set(this.wx(x - d[0] * 0.62 + rt[0] * 0.62), 0, this.wz(y - d[1] * 0.62 + rt[1] * 0.62));
        g.rotation.y = Math.atan2(-d[0], -d[1]);  // lamps face the traffic coming towards them
        this.scene.add(g);
        this.signals.push({ x, y, axis: d[0] !== 0 ? "EW" : "NS", bulbs, last: null });
      }
    }
  }

  buildRouteMarker() {
    this.routeGroup = new THREE.Group(); this.scene.add(this.routeGroup);
    this.pin = new THREE.Mesh(new THREE.ConeGeometry(0.16, 0.42, 12),
      new THREE.MeshStandardMaterial({ color: 0xffb020, emissive: 0xffa000, emissiveIntensity: 1.4 }));
    this.pin.rotation.x = Math.PI; this.pin.visible = false; this.scene.add(this.pin);
  }

  makeLabel(p) {
    const el = document.createElement("div");
    el.className = "place3d-label";
    el.innerHTML = `<i></i>${esc(p.name.toUpperCase())}`;
    this.labelLayer.append(el);
    return el;
  }

  // a blocky person: legs, body, arms, head (+ cap and shades for Lala)
  makePerson({ shirt, pants, skin, hair, lala = false }) {
    const std = (c, e = {}) => new THREE.MeshStandardMaterial({ color: c, roughness: 0.85, ...e });
    const g = new THREE.Group();
    const legGeo = new THREE.BoxGeometry(0.055, 0.17, 0.06);
    const legs = [-0.035, 0.035].map((z) => {
      const pivot = new THREE.Group(); pivot.position.set(0, 0.19, z);
      const leg = new THREE.Mesh(legGeo, std(pants)); leg.position.y = -0.085; pivot.add(leg);
      if (lala) { const shoe = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.03, 0.065), std(COLORS.lala.shoes)); shoe.position.set(0.01, -0.165, 0); pivot.add(shoe); }
      g.add(pivot); return pivot;
    });
    const body = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.16, 0.15), std(shirt)); body.position.y = 0.27;
    const arms = [-0.095, 0.095].map((z) => {
      const pivot = new THREE.Group(); pivot.position.set(0, 0.34, z);
      const arm = new THREE.Mesh(new THREE.BoxGeometry(0.045, 0.15, 0.045), std(shirt)); arm.position.y = -0.07; pivot.add(arm);
      g.add(pivot); return pivot;
    });
    const head = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.11, 0.11), std(skin)); head.position.y = 0.42;
    g.add(body, head);
    if (lala) {
      const hood = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.09, 0.13), std(shirt)); hood.position.set(-0.07, 0.38, 0); g.add(hood);
      const cap = new THREE.Mesh(new THREE.BoxGeometry(0.125, 0.045, 0.125), std(COLORS.lala.cap)); cap.position.y = 0.495;
      const brim = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.015, 0.11), std(COLORS.lala.cap)); brim.position.set(0.085, 0.475, 0);
      const shades = new THREE.Mesh(new THREE.BoxGeometry(0.012, 0.025, 0.1), std(0x0c0c0c, { roughness: 0.2 })); shades.position.set(0.058, 0.43, 0);
      g.add(cap, brim, shades);
    } else {
      const hairM = new THREE.Mesh(new THREE.BoxGeometry(0.115, 0.035, 0.115), std(hair)); hairM.position.y = 0.485; g.add(hairM);
    }
    g.traverse((m) => { if (m.isMesh) m.castShadow = true; });
    g.userData = { legs, arms };
    return g;
  }

  makeCar(v, lala = false) {
    const std = (c, e = {}) => new THREE.MeshStandardMaterial({ color: c, roughness: 0.55, metalness: 0.15, ...e });
    const g = new THREE.Group();
    const L = v.len || 0.8, W = v.type === "bus" ? 0.42 : 0.36;
    const H = v.type === "bus" ? 0.36 : 0.16;
    const body = new THREE.Mesh(new THREE.BoxGeometry(L, H, W), std(v.color));
    body.position.y = 0.09 + H / 2; g.add(body);
    if (v.type === "bus") {
      const strip = new THREE.Mesh(new THREE.BoxGeometry(L * 0.9, 0.1, W + 0.01), std(0x9fd3ff, { emissive: 0x2a4a6a, emissiveIntensity: 0.6 }));
      strip.position.y = 0.09 + H * 0.7; g.add(strip);
    } else {
      const cabin = new THREE.Mesh(new THREE.BoxGeometry(L * 0.5, 0.13, W * 0.86), std(0x9fc6e6, { roughness: 0.15, metalness: 0.4 }));
      cabin.position.set(-L * 0.06, 0.09 + H + 0.065, 0); g.add(cabin);
      if (lala) {
        const stripe = new THREE.Mesh(new THREE.BoxGeometry(L + 0.005, 0.03, 0.06), std(0xffffff)); stripe.position.y = 0.09 + H + 0.005; g.add(stripe);
        const head = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.1, 0.1), std(COLORS.lala.skin)); head.position.set(-L * 0.06, 0.09 + H + 0.19, 0);
        const cap = new THREE.Mesh(new THREE.BoxGeometry(0.115, 0.04, 0.115), std(COLORS.lala.cap)); cap.position.set(-L * 0.06, 0.09 + H + 0.26, 0);
        const brim = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.014, 0.1), std(COLORS.lala.cap)); brim.position.set(-L * 0.06 + 0.08, 0.09 + H + 0.245, 0);
        g.add(head, cap, brim);
      }
      if (v.type === "taxi") { const sign = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.05, 0.08), std(0x222222, { emissive: 0xffe08a, emissiveIntensity: 0.6 })); sign.position.set(-L * 0.06, 0.09 + H + 0.155, 0); g.add(sign); }
      if (v.type === "police") {
        const red = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.04, 0.07), new THREE.MeshStandardMaterial({ color: 0x440000, emissive: 0xff2020 }));
        const blue = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.04, 0.07), new THREE.MeshStandardMaterial({ color: 0x000044, emissive: 0x2050ff }));
        red.position.set(-L * 0.06, 0.09 + H + 0.15, -0.05); blue.position.set(-L * 0.06, 0.09 + H + 0.15, 0.05); g.add(red, blue);
        g.userData.siren = [red, blue];
      }
    }
    const wheelGeo = new THREE.CylinderGeometry(0.06, 0.06, 0.05, 10), tyre = std(0x111111);
    for (const fx of [-L * 0.3, L * 0.3]) for (const s of [-1, 1]) {
      const wh = new THREE.Mesh(wheelGeo, tyre); wh.rotation.x = Math.PI / 2; wh.position.set(fx, 0.07, s * (W / 2 - 0.01)); g.add(wh);
    }
    const head = new THREE.MeshStandardMaterial({ color: 0xfff4d0, emissive: 0xfff0c0, emissiveIntensity: 0.3 });
    const tail = new THREE.MeshStandardMaterial({ color: 0x550000, emissive: 0xff2020, emissiveIntensity: 0.4 });
    for (const s of [-1, 1]) {
      const h = new THREE.Mesh(new THREE.BoxGeometry(0.02, 0.04, 0.07), head); h.position.set(L / 2, 0.09 + H * 0.55, s * W * 0.3); g.add(h);
      const t = new THREE.Mesh(new THREE.BoxGeometry(0.02, 0.04, 0.07), tail); t.position.set(-L / 2, 0.09 + H * 0.55, s * W * 0.3); g.add(t);
    }
    g.userData.headMat = head; g.userData.tailMat = tail;
    g.traverse((m) => { if (m.isMesh) m.castShadow = true; });
    return g;
  }

  // ------------------------------------------------------------------ per frame
  render(time, dt) {
    const s = sim();
    if (!s?.city) return;
    if (!this.ready) this.build(s.city);
    if (this.host.offsetParent === null) return;   // the real map is showing; the town still lives on in city.js
    if (time - (this.lastDraw || 0) < 1 / 30) return;  // ~30 fps is plenty and keeps laptops cool
    dt = time - (this.lastDraw || time); this.lastDraw = time;
    const night = s.nightLevel();
    this.lighting(night);

    // traffic lights
    for (const sg of this.signals) {
      const state = s.signal(sg.x, sg.y, sg.axis);
      if (state === sg.last) continue;
      sg.last = state;
      ["red", "yellow", "green"].forEach((c, i) => {
        const on = c === state;
        sg.bulbs[i].material.emissive.setHex(on ? { red: 0xff2a2a, yellow: 0xffc21a, green: 0x2aff6a }[c] : 0x000000);
        sg.bulbs[i].material.emissiveIntensity = on ? 2.4 : 0;
      });
    }

    // vehicles
    for (const v of s.vehicles) {
      let car = this.cars.get(v);
      if (!car) { car = this.makeCar(v); this.cars.set(v, car); this.scene.add(car); }
      car.visible = !v.parked;
      if (v.parked) continue;
      const rt = s.rightOf(v.dir);
      car.position.set(this.wx(v.x + rt[0] * 0.2), 0, this.wz(v.y + rt[1] * 0.2));
      car.rotation.y = -v.ang;
      car.userData.headMat.emissiveIntensity = night > 0.35 ? 2.2 : 0.3;
      car.userData.tailMat.emissiveIntensity = v.v < v.cruise * 0.4 ? 2.6 : 0.5;
      if (car.userData.siren) { const on = Math.floor(time * 6) % 2; car.userData.siren[0].material.emissiveIntensity = on ? 3 : 0.2; car.userData.siren[1].material.emissiveIntensity = on ? 0.2 : 3; }
    }

    // people
    s.walkers.forEach((w, i) => {
      let p = this.people.get(i);
      if (!p || p.userData.walker !== w) {
        if (p) this.scene.remove(p);
        const r = rng("w" + i + w.shirt + w.pants + w.path?.length);
        p = this.makePerson({ shirt: new THREE.Color(w.shirt), pants: new THREE.Color(w.pants || "#3d4a63"),
          skin: COLORS.skins[Math.floor(r() * COLORS.skins.length)], hair: COLORS.hair[Math.floor(r() * COLORS.hair.length)] });
        if (w.dog) { const dog = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.08, 0.07), new THREE.MeshStandardMaterial({ color: 0x8a5a2b })); dog.position.set(-0.18, 0.06, 0.1); dog.castShadow = true; p.add(dog); }
        p.userData.walker = w; this.people.set(i, p); this.scene.add(p);
      }
      const rt = s.rightOf(w.dir);
      const fade = Math.max(0, Math.min(1, w.fade || 1));
      p.visible = fade > 0.15;
      p.position.set(this.wx(w.x + rt[0] * 0.4), 0.12, this.wz(w.y + rt[1] * 0.4));
      p.rotation.y = -Math.atan2(w.dir[1], w.dir[0]);
      this.swing(p, w.waiting ? 0 : time * 9 + i, !w.waiting);
    });

    // Lala, on foot or in his car
    const L = s.lala, lrt = s.rightOf(L.dir);
    const driving = L.mode === "drive";
    this.lala.visible = !driving; this.lalaCar.visible = driving;
    const off = driving ? 0.2 : 0.36;
    const lx = this.wx(L.x + lrt[0] * off), lz = this.wz(L.y + lrt[1] * off);
    if (driving) { this.lalaCar.position.set(lx, 0, lz); this.lalaCar.rotation.y = -Math.atan2(L.dir[1], L.dir[0]); }
    else {
      this.lala.position.set(lx, 0.12, lz); this.lala.rotation.y = -Math.atan2(L.dir[1], L.dir[0]);
      this.swing(this.lala, time * 8, L.path.length > 0 && !L.waiting);
    }
    const k = Math.min(1, dt * 3);
    if (this.follow) {
      const target = new THREE.Vector3(lx, 0.3, lz);
      this.controls.target.lerp(target, k);
      this.camera.position.lerp(target.clone().add(this.followOffset), k);
    } else if (this.flyTo) {
      this.controls.target.lerp(this.flyTo.target, k);
      this.camera.position.lerp(this.flyTo.pos, k);
      if (this.camera.position.distanceTo(this.flyTo.pos) < 0.05) this.flyTo = null;
    }

    // ducks paddling
    if (this.pond) s.ducks.forEach((d, i) => {
      const m = this.duckMeshes[i]; if (!m) return;
      m.position.set(this.pond.cx + Math.cos(d.a) * this.pond.rx, 0.12, this.pond.cz + Math.sin(d.a) * this.pond.rz);
      m.rotation.y = -d.a - Math.PI / 2;
    });

    this.fadeBlockers(lx, lz, dt);
    this.placeLampLights(dt, night);
    this.updateRoute(s.route, time);
    this.controls.update();
    this.composer.render();
    this.updateLabels(s, time, lx, lz, driving, L);
  }

  // buildings between the camera and Lala turn see-through, so you never lose him behind a roof
  fadeBlockers(lx, lz, dt) {
    const head = new THREE.Vector3(lx, 0.6, lz);
    const dir = head.clone().sub(this.camera.position);
    const dist = dir.length();
    this.raycaster.set(this.camera.position, dir.normalize());
    this.raycaster.far = dist - 0.2;
    const hidden = new Set(this.raycaster.intersectObjects(this.buildingMeshes, false).map((h) => h.object.userData.building));
    this.raycaster.far = Infinity;
    for (const g of this.buildings) {
      const want = hidden.has(g) ? 0.16 : 1;
      if (Math.abs(g.userData.opacity - want) < 0.01) continue;
      g.userData.opacity += (want - g.userData.opacity) * Math.min(1, dt * 8);
      const op = g.userData.opacity, see = op < 0.98;
      for (const m of g.userData.mats) {
        if (m.transparent !== see) { m.transparent = see; m.depthWrite = !see; m.needsUpdate = true; }  // rebuild shader
        m.opacity = op;
      }
      g.traverse((o) => { if (o.isMesh) o.castShadow = !see; });
    }
  }

  swing(p, t, moving) {
    const a = moving ? Math.sin(t) * 0.6 : 0;
    const { legs, arms } = p.userData;
    legs[0].rotation.z = a; legs[1].rotation.z = -a;
    arms[0].rotation.z = -a * 0.8; arms[1].rotation.z = a * 0.8;
  }

  lighting(night) {
    if (this.lastNight !== undefined && Math.abs(this.lastNight - night) < 0.01) return;
    this.lastNight = night;
    const day = 1 - night;
    const bg = new THREE.Color(0x87b6e8).lerp(new THREE.Color(0x0d0b1c), night);
    this.scene.background = bg;
    this.scene.fog = new THREE.Fog(bg, 30, 70);
    this.hemi.intensity = 0.5 + day * 0.8;
    if (this.outskirtsMat) this.outskirtsMat.emissiveIntensity = 0.15 + night * 0.85;
    this.sun.intensity = 0.25 + day * 1.6;
    this.sun.color.set(night > 0.5 ? 0x8fa3ff : 0xffe2b8);
    this.renderer.toneMappingExposure = 0.9 + day * 0.25;
    for (const m of this.winMats) m.emissiveIntensity = 0.25 + night * 1.6;
    this.mats.lamp.emissiveIntensity = 0.2 + night * 2.4;
    this.bloom.strength = 0.25 + night * 0.65;
  }

  updateRoute(route, time) {
    const key = route ? route.path.map((p) => p.join(",")).join(";") + route.status : null;
    if (key !== this.routeKey) {
      this.routeKey = key;
      this.routeGroup.clear();
      this.pin.visible = false;
      if (route && route.path.length > 1) {
        const mat = new THREE.MeshStandardMaterial({ color: 0xffb020, emissive: 0xffa000, emissiveIntensity: 1.3, transparent: true, opacity: 0.85 });
        for (let i = 0; i < route.path.length - 1; i++) {
          const [x0, y0] = route.path[i], [x1, y1] = route.path[i + 1];
          const seg = new THREE.Mesh(new THREE.BoxGeometry(Math.abs(x1 - x0) + 0.12, 0.03, Math.abs(y1 - y0) + 0.12), mat);
          seg.position.set(this.wx((x0 + x1) / 2), 0.02, this.wz((y0 + y1) / 2));
          this.routeGroup.add(seg);
        }
        const [ex, ey] = route.path[route.path.length - 1];
        this.pin.position.set(this.wx(ex), 0.9, this.wz(ey)); this.pin.visible = true;
        this.routeMat = mat;
      }
    }
    if (this.routeKey && this.routeMat) {
      this.routeMat.opacity = route.status === "pending" ? 0.45 + 0.4 * Math.abs(Math.sin(time * 3)) : 0.9;
      this.pin.position.y = 0.85 + Math.abs(Math.sin(time * 3)) * 0.2;
    }
  }

  project(v) {
    const p = v.clone().project(this.camera);
    if (p.z > 1) return null;
    const w = this.host.clientWidth, h = this.host.clientHeight;
    return [(p.x + 1) / 2 * w, (1 - p.y) / 2 * h];
  }

  updateLabels(s, time, lx, lz, driving, L) {
    const hl = s.highlights;
    const active = hl.results.length && hl.until > performance.now() / 1000;
    const prices = active ? hl.results.filter((r) => r.price != null && r.open).map((r) => r.price) : [];
    const best = prices.length ? Math.min(...prices) : null;
    for (const lb of this.labels) {
      const at = this.project(lb.pos);
      if (!at) { lb.el.style.display = "none"; continue; }
      lb.el.style.display = "";
      lb.el.style.transform = `translate(${at[0]}px, ${at[1]}px) translate(-50%, -100%)`;
      const r = active ? hl.results.find((x) => x.id === lb.place.id) : null;
      const closed = lb.place.store && lb.place.open === false;
      const text = r && r.price != null ? `${r.price === best && r.open ? "👑 " : ""}$${r.price.toFixed(2)} · ${lb.place.name.toUpperCase()}`
        : `${lb.place.name.toUpperCase()}${closed ? " · CLOSED" : ""}`;
      if (lb.text !== text) { lb.text = text; lb.el.innerHTML = `<i></i>${esc(text)}`; }
      lb.el.classList.toggle("closed", !!closed);
      lb.el.classList.toggle("hit", !!r);
      lb.el.classList.toggle("best", !!(r && r.price === best && r.open));
    }
    const head = this.project(new THREE.Vector3(lx, driving ? 0.75 : 1.0, lz));
    if (head) {
      this.lalaTag.style.display = "";
      this.lalaTag.style.transform = `translate(${head[0]}px, ${head[1]}px) translate(-50%, -100%)`;
    } else this.lalaTag.style.display = "none";
    const sp = s.speech;
    const talking = sp && sp.until > time && head;
    this.bubble.classList.toggle("hidden", !talking);
    if (talking) {
      const mode = driving ? "DRIVING" : L.waiting ? "WAITING" : L.mode === "walk" || L.path.length ? "WALKING" : "HERE";
      const html = `<small>${mode}</small>${esc(sp.text)}`;
      if (this.bubble.innerHTML !== html) this.bubble.innerHTML = html;
      this.bubble.style.transform = `translate(${head[0] + 26}px, ${head[1] - 30}px) translate(0, -100%)`;
    }
  }

  // ------------------------------------------------------------------ hover & click
  pick(e) {
    const r = this.renderer.domElement.getBoundingClientRect();
    const v = new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
    this.raycaster.setFromCamera(v, this.camera);
    const hit = this.raycaster.intersectObjects(this.buildingMeshes, false)[0];
    return hit ? hit.object.userData.place : null;
  }

  hover(e) {
    const tip = $("city-tip");
    if (!tip || !this.ready) return;
    const p = this.pick(e);
    this.renderer.domElement.style.cursor = p ? "pointer" : "grab";
    if (!p) { tip.classList.add("hidden"); return; }
    const r = this.host.getBoundingClientRect();
    const status = p.store ? `${p.open ? "🟢 Open" : "🔴 Closed"} · ${p.hours}` : "";
    tip.innerHTML = `<b>${p.icon} ${esc(p.name)}</b>${status ? `<span>${status}</span>` : ""}` +
      (p.deal ? `<span>🔥 Deal: ${esc(p.deal)} 20% off</span>` : "") + `<small>Click to ask Lala about it</small>`;
    tip.classList.remove("hidden");
    tip.style.left = `${Math.min(Math.max(e.clientX - r.left, 90), r.width - 90)}px`;
    tip.style.top = `${e.clientY - r.top - 10}px`;
  }
}

const c3 = new City3D();
if (c3.init()) {
  c3.active = true;
  document.body.classList.add("has-city3d");
}
window.city3d = c3;
