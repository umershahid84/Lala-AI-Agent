// Lala's 3D avatar for the left panel: a sleek AI agent head (default) or the blocky Lala in his blue hoodie and
// orange cap (🧢 / ✨ button on the avatar switches), fully posable, with an expressive face (eyes, brows, cheeks and a live-drawn mouth), moods, gestures,
// talking/listening/working states, idle life (breathing, blinking, looking at your pointer) and little
// floating props (thought bubble, ?, !, Zzz, tears, sparkles, hearts, notes). All original, built from boxes.
import * as THREE from "three";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";
import { loadModelAvatar } from "./avatar-model.js";

const C = { hoodie: 0x2f9bff, hoodieDark: 0x2378cc, pants: 0x1f2a44, cap: 0xff8c1a, capDark: 0xd9700f, skin: 0xe0ac80,
  skinDark: 0xc9946a, hair: 0x2b1d14, shoes: 0xf2f2f2, sole: 0x9aa0ab, shades: 0x101014, eyeWhite: 0xffffff, pupil: 0x1a1a22,
  brow: 0x2b1d14, cheek: 0xff7a8a };

// the looks Lala can have (🎭 button on the avatar cycles through them)
const LOOKS = { original: "the original Lala", owl: "owl", cat: "cat", blob: "blob", wave: "voice wave", orb: "AI orb", cube: "cube buddy", tv: "retro TV",
  cardboard: "cardboard box", gift: "gift box", classic: "hoodie and cap", jacket: "leather jacket",
  suit: "smart suit", astro: "astronaut", holo: "hologram", agent: "AI head" };
const DEFAULT_LOOK = "owl";

// ------------------------------------------------------------------ moods: face + body targets
const BASE = {
  headX: 0, headY: 0, headZ: 0, torsoX: 0, torsoZ: 0, bodyY: 0, bodyRotY: 0,
  rShX: 0, rShZ: -0.12, rEl: -0.15, rElZ: 0, lShX: 0, lShZ: 0.12, lEl: -0.15, lElZ: 0, legL: 0, legR: 0,
  browLz: 0, browRz: 0, browLy: 0, browRy: 0, eyeOpen: 1, eyeL: 1, eyeR: 1, pupilX: 0, pupilY: 0, cheeks: 0.25,
  mouth: "smile", bounce: 0, speed: 1,
};
const MOODS = {
  happy: { mouth: "smile", cheeks: 0.55, browLy: 0.02, browRy: 0.02, bounce: 0.03 },
  excited: { mouth: "grin", cheeks: 0.85, eyeOpen: 1.18, browLy: 0.07, browRy: 0.07, bounce: 0.09, speed: 2.2,
    rShZ: -0.9, lShZ: 0.9, rEl: -0.9, lEl: -0.9, props: ["sparkles"] },
  thinking: { mouth: "flat", headZ: 0.16, headX: -0.08, pupilX: 0.35, pupilY: 0.45, browLy: 0.08, browLz: -0.25,
    rShX: -1.05, rShZ: 0.38, rEl: -2.25, props: ["bubble"] },
  confused: { mouth: "wavy", headZ: -0.22, browLy: 0.09, browLz: -0.32, browRy: -0.03, browRz: -0.12, pupilX: -0.3,
    rShZ: -0.55, lShZ: 0.55, rEl: -1.2, lEl: -1.2, rElZ: -0.4, lElZ: 0.4, props: ["question"] },
  proud: { mouth: "smileClosed", headX: -0.15, cheeks: 0.7, eyeOpen: 0.75, torsoX: -0.06,
    rShZ: -0.55, lShZ: 0.55, rEl: -1.65, lEl: -1.65, rElZ: 0.7, lElZ: -0.7, rShX: 0.15, lShX: 0.15, props: ["sparkles"] },
  sleepy: { mouth: "o-small", eyeOpen: 0.08, headX: 0.32, headZ: 0.18, cheeks: 0.15, speed: 0.4, rShZ: -0.05, lShZ: 0.05,
    browLy: -0.03, browRy: -0.03, props: ["zzz"] },
  mischievous: { mouth: "smirk", eyeOpen: 0.62, browLz: 0.3, browRz: -0.1, browRy: 0.07, headZ: 0.1, headY: -0.15,
    pupilX: -0.35, rShX: -0.9, lShX: -0.9, rEl: -1.25, lEl: -1.25, rShZ: 0.35, lShZ: -0.35, props: [] },
  determined: { mouth: "flat", browLz: 0.32, browRz: -0.32, browLy: -0.04, browRy: -0.04, eyeOpen: 0.85, headX: 0.06,
    lShX: -0.25, lShZ: 0.5, lEl: -2.35, bounce: 0.02, props: [] },
  sad: { mouth: "frown", headX: 0.34, browLz: -0.32, browRz: 0.32, browLy: 0.04, browRy: 0.04, eyeOpen: 0.82, pupilY: -0.4,
    cheeks: 0.1, torsoX: 0.1, speed: 0.6, rShZ: -0.04, lShZ: 0.04, props: ["tear"] },
  surprised: { mouth: "o", eyeOpen: 1.35, browLy: 0.12, browRy: 0.12, headX: -0.1, rShZ: -0.45, lShZ: 0.45,
    rShX: 0.25, lShX: 0.25, props: ["exclaim"] },
  silly: { mouth: "tongue", eyeL: 0.12, eyeR: 1.15, browRy: 0.09, browLz: 0.2, headZ: 0.25, cheeks: 0.7, bounce: 0.05,
    speed: 1.6, props: ["notes"] },
};
const ALIASES = { smiling: "happy", smile: "happy", angry: "determined", worried: "confused", love: "happy",
  playful: "silly", tired: "sleepy", shocked: "surprised", curious: "thinking" };

// ------------------------------------------------------------------ gestures: (t) => offsets, over `dur` seconds
const ease = (x) => 0.5 - Math.cos(Math.min(1, Math.max(0, x)) * Math.PI) / 2;
const env = (t, dur, a = 0.18) => Math.min(ease(t / a), ease((dur - t) / a));   // fade in and out
const GESTURES = {
  wave: { dur: 1.8, f: (t, e) => ({ rShZ: -2.55 * e, rShX: -0.2 * e, rEl: -0.3 * e, rElZ: Math.sin(t * 11) * 0.55 * e, headZ: 0.12 * e }) },
  nod: { dur: 0.9, f: (t, e) => ({ headX: Math.sin(t * Math.PI * 4.4) * 0.22 * e }) },
  shake: { dur: 1.0, f: (t, e) => ({ headY: Math.sin(t * 15) * 0.32 * e }) },
  hop: { dur: 0.5, f: (t) => ({ bodyY: Math.sin(Math.min(1, t / 0.5) * Math.PI) * 0.28 }) },
  celebrate: { dur: 1.6, f: (t, e) => ({ bodyY: Math.abs(Math.sin(t * Math.PI / 0.55)) * 0.45, rShZ: -2.75 * e, lShZ: 2.75 * e,
    rEl: -0.2 * e, lEl: -0.2 * e, legL: Math.sin(t * 11) * 0.2, legR: -Math.sin(t * 11) * 0.2, mouth: "grin", headX: -0.15 * e }) },
  shrug: { dur: 1.3, f: (t, e) => ({ rShZ: -0.6 * e, lShZ: 0.6 * e, rEl: -1.3 * e, lEl: -1.3 * e, rElZ: -0.5 * e, lElZ: 0.5 * e,
    bodyY: 0.06 * e, headZ: 0.2 * e, browLy: 0.08 * e, browRy: 0.08 * e, mouth: "wavy" }) },
  thumbsUp: { dur: 1.4, f: (t, e) => ({ lShX: -1.35 * e, lShZ: 0.2 * e, lEl: -0.55 * e, headZ: -0.1 * e, mouth: "smile", eyeL: 1 - 0.85 * e }) },
  point: { dur: 1.4, f: (t, e) => ({ rShX: -1.45 * e, rShZ: -0.55 * e, rEl: -0.05 * e, headY: -0.35 * e, pupilX: -0.5 * e }) },
  spin: { dur: 1.1, f: (t) => ({ bodyRotY: ease(t / 1.1) * Math.PI * 2, bodyY: Math.sin(t / 1.1 * Math.PI) * 0.2 }) },
  dance: { dur: 2.6, f: (t, e) => ({ bodyY: Math.abs(Math.sin(t * 7.5)) * 0.16, torsoZ: Math.sin(t * 7.5) * 0.14 * e,
    rShZ: (-1.6 - Math.sin(t * 7.5) * 0.9) * e, lShZ: (1.6 - Math.sin(t * 7.5) * 0.9) * e, rEl: -0.8 * e, lEl: -0.8 * e,
    headZ: Math.sin(t * 7.5) * 0.2 * e, legL: Math.max(0, Math.sin(t * 7.5)) * 0.4, legR: Math.max(0, -Math.sin(t * 7.5)) * 0.4,
    mouth: "grin", props: ["notes"] }) },
  facepalm: { dur: 1.5, f: (t, e) => ({ rShX: -1.5 * e, rShZ: 0.42 * e, rEl: -1.95 * e, headX: 0.28 * e, mouth: "frown", eyeOpen: 1 - 0.8 * e }) },
  search: { dur: 2.2, f: (t, e) => ({ rShX: -2.05 * e, rShZ: 0.55 * e, rEl: -1.55 * e, headY: Math.sin(t * 2.8) * 0.5 * e,
    pupilX: Math.sin(t * 2.8) * 0.6 * e, browLy: 0.05 * e, browRy: 0.05 * e, mouth: "o-small" }) },
  bow: { dur: 1.4, f: (t, e) => ({ torsoX: 0.5 * e, headX: 0.25 * e, rShX: 0.2 * e, lShX: 0.2 * e }) },
  giggle: { dur: 1.3, f: (t, e) => ({ bodyY: Math.abs(Math.sin(t * 22)) * 0.05 * e, eyeOpen: 1 - 0.75 * e, mouth: "grin",
    headZ: Math.sin(t * 9) * 0.1 * e, cheeks: 0.9 }) },
  stretch: { dur: 2.0, f: (t, e) => ({ rShZ: -2.9 * e, lShZ: 2.9 * e, rEl: -0.6 * e, lEl: -0.6 * e, headX: -0.25 * e, mouth: "o", eyeOpen: 1 - 0.85 * e, bodyY: 0.05 * e }) },
};
const TOOL_GESTURE = {
  find_cheapest: "search", check_prices: "search", find_nearby: "search", find_places: "search", where_am_i: "search",
  store_details: "nod", propose_trip: "point", calculate: "nod", roll_dice: "hop", random_pick: "hop", set_plan: "nod",
  complete_step: "thumbsUp", save_note: "nod", remember: "nod", award_badge: "celebrate", buy_stock: "thumbsUp",
  sell_stock: "nod", buy_option: "thumbsUp", sell_option: "nod", write_journal: "nod", get_stock_quotes: "search",
  find_options: "search", get_account: "search", set_location: "nod", set_preferred_name: "wave", web_search: "search",
};

// ------------------------------------------------------------------ lip-sync: letters -> mouth shapes (visemes)
// [shape, how open]; spoken text is walked letter by letter, re-synced on every word the speech engine reports
function viseme(ch) {
  const c = (ch || " ").toLowerCase();
  if (c === "a") return ["A", 0.95];
  if ("eiy".includes(c)) return ["E", 0.55];
  if (c === "o") return ["O", 0.8];
  if ("uwq".includes(c)) return ["U", 0.45];
  if ("mbp".includes(c)) return ["M", 0];
  if ("fv".includes(c)) return ["F", 0.15];
  if ("szcxj".includes(c)) return ["S", 0.25];
  if ("lntdrh".includes(c)) return ["L", 0.35];
  if ("gk".includes(c)) return ["E", 0.4];
  if (/[0-9]/.test(c)) return ["E", 0.5];
  // other alphabets (Urdu, Hindi, Korean…): open and close the mouth in a natural rhythm
  if (/\p{L}/u.test(c)) return [["A", 0.8], ["E", 0.5], ["O", 0.7], ["L", 0.35], ["U", 0.45], ["M", 0]][c.codePointAt(0) % 6];
  return ["rest", 0];   // spaces and punctuation: lips together briefly
}

// ------------------------------------------------------------------ the avatar
class Avatar3D {
  constructor(host) {
    this.host = host;
    this.mood = "happy";
    this.cur = { ...BASE, ...MOODS.happy };
    this.gestures = [];
    this.talkUntil = 0;
    this.talking = false;
    this.listening = false;
    this.working = false;
    this.pointer = null;
    this.nextBlink = 1.5;
    this.blinkT = -1;
    this.nextIdle = 9;
    this.props = {};
    this.mouthKey = "";
    this.lip = null;          // { text, base, t0, cps } while Lala's voice is speaking
    this.zoom = 0; this.zoomTarget = 0;   // 0 = full body, 1 = chest up (the stage)
    this.lipOpen = 0;
  }

  init() {
    let renderer;
    try { renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true }); } catch { return false; }
    this.renderer = renderer;
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.host.append(renderer.domElement);
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(28, 1, 0.1, 50);
    this.camera.position.set(0, 2.05, 9.4);
    this.camera.lookAt(0, 1.85, 0);
    this.scene.add(new THREE.HemisphereLight(0xdfe8ff, 0x3a2a4a, 1.3));
    const key = new THREE.DirectionalLight(0xfff0dd, 1.9); key.position.set(3, 5, 6); this.scene.add(key);
    const rim = new THREE.DirectionalLight(0x9f7aff, 1.2); rim.position.set(-4, 3, -4); this.scene.add(rim);
    this.build();
    this.addLookButton();
    // your own character (static/avatar/lala.fbx, e.g. from MakeHuman) replaces the blocky Lala when it's there
    loadModelAvatar(this).then(() => this.updateLookBtn())
      .catch((err) => console.warn("Lala avatar: couldn't load the model file", err));
    new ResizeObserver(() => this.resize()).observe(this.host);
    this.resize();
    window.addEventListener("pointermove", (e) => { this.pointer = { x: e.clientX, y: e.clientY, t: performance.now() }; });
    renderer.domElement.addEventListener("click", () => {
      const fun = ["spin", "giggle", "dance", "wave", "celebrate", "hop"];
      this.gesture(fun[Math.floor(Math.random() * fun.length)], 1);    // clicked: with its sound, full volume
    });
    renderer.domElement.title = "Click me!";
    this.clock = new THREE.Clock();
    const loop = () => { this.frame(); requestAnimationFrame(loop); };
    requestAnimationFrame(loop);
    return true;
  }

  addLookButton() {
    const b = document.createElement("button");
    b.type = "button"; b.className = "look-btn ghost";
    b.onclick = (e) => {
      e.stopPropagation();
      const names = Object.keys(LOOKS);
      this.setLook(names[(names.indexOf(this.look) + 1) % names.length]);
    };
    this.lookBtn = b; this.updateLookBtn();
    this.host.append(b);
  }
  updateLookBtn() {
    const b = this.lookBtn;
    if (this.model) { b.remove(); return; }
    b.textContent = "🎭";
    b.title = `Change Lala's look (now: ${LOOKS[this.look]})`;
  }

  resize() {
    const w = this.host.clientWidth, h = this.host.clientHeight;
    if (!w || !h) return;
    this.renderer.setSize(w, h);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  // ---------------------------------------------------------------- model
  build() {
    const mat = (c, e = {}) => new THREE.MeshStandardMaterial({ color: c, roughness: 0.75, ...e });
    const box = (w, h, d, m, x = 0, y = 0, z = 0) => { const b = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m); b.position.set(x, y, z); return b; };
    const root = new THREE.Group(); this.scene.add(root); this.root = root;
    // shadow on the floor
    const sh = document.createElement("canvas"); sh.width = sh.height = 64;
    const g = sh.getContext("2d"); const grd = g.createRadialGradient(32, 32, 2, 32, 32, 32);
    grd.addColorStop(0, "rgba(0,0,0,0.45)"); grd.addColorStop(1, "rgba(0,0,0,0)"); g.fillStyle = grd; g.fillRect(0, 0, 64, 64);
    this.shadow = new THREE.Mesh(new THREE.PlaneGeometry(1.9, 0.9), new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(sh), transparent: true, depthWrite: false }));
    this.shadow.rotation.x = -Math.PI / 2; this.shadow.position.y = 0.005; root.add(this.shadow);

    this.mouthCanvas = document.createElement("canvas"); this.mouthCanvas.width = 160; this.mouthCanvas.height = 96;
    this.mouthTex = new THREE.CanvasTexture(this.mouthCanvas); this.mouthTex.colorSpace = THREE.SRGBColorSpace;
    this.buildBody();

    // floating props
    const sprite = (draw, size = 0.5) => {
      const c = document.createElement("canvas"); c.width = c.height = 128;
      draw(c.getContext("2d"));
      const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(c), transparent: true, depthTest: false }));
      s.scale.set(size, size, 1); s.visible = false; this.scene.add(s); return s;
    };
    const text = (str, color, font = "900 96px Nunito, Arial") => (g3) => {
      g3.font = font; g3.textAlign = "center"; g3.textBaseline = "middle"; g3.lineWidth = 12; g3.strokeStyle = "#1a1530";
      g3.strokeText(str, 64, 68); g3.fillStyle = color; g3.fillText(str, 64, 68);
    };
    const star = (g3, x, y, r, color) => {
      g3.fillStyle = color; g3.beginPath();
      for (let i = 0; i < 8; i++) { const a = i * Math.PI / 4, rr = i % 2 ? r * 0.35 : r; g3.lineTo(x + Math.cos(a) * rr, y + Math.sin(a) * rr); }
      g3.fill();
    };
    this.props = {
      question: [sprite(text("?", "#ffd166"), 0.75)],
      exclaim: [sprite(text("!", "#ff5d6c"), 0.75)],
      zzz: [0, 1, 2].map(() => sprite(text("Z", "#a4b3ff", "900 80px Nunito, Arial"), 0.42)),
      tear: [sprite((g3) => { g3.fillStyle = "#6ec6ff"; g3.beginPath(); g3.moveTo(64, 14); g3.bezierCurveTo(112, 80, 96, 118, 64, 118);
        g3.bezierCurveTo(32, 118, 16, 80, 64, 14); g3.fill(); g3.fillStyle = "#ffffffaa"; g3.fillRect(52, 74, 10, 22); }, 0.2)],
      sparkles: [0, 1, 2].map(() => sprite((g3) => star(g3, 64, 64, 56, "#ffe066"), 0.32)),
      notes: [0, 1].map((i) => sprite(text(i ? "♫" : "♪", "#c79bff", "900 96px Arial"), 0.45)),
      bubble: [sprite((g3) => {
        g3.fillStyle = "#ffffff"; g3.strokeStyle = "#1a1530"; g3.lineWidth = 6;
        for (const [x, y, r] of [[64, 54, 44], [30, 60, 26], [98, 60, 26], [64, 30, 26]]) { g3.beginPath(); g3.arc(x, y, r, 0, 7); g3.fill(); }
      }, 1.05), ...[0, 1, 2].map((i) => sprite((g3) => { g3.fillStyle = "#ffffff"; g3.beginPath(); g3.arc(64, 64, 50, 0, 7); g3.fill(); }, 0.12 + i * 0.07))],
      dots: [0, 1, 2].map(() => sprite((g3) => { g3.fillStyle = "#1a1530"; g3.beginPath(); g3.arc(64, 64, 44, 0, 7); g3.fill(); }, 0.1)),
      ear: [sprite(text("👂", "#fff", "90px 'Segoe UI Emoji', 'Apple Color Emoji', sans-serif"), 0.4)],
    };
  }

  // which look: "agent" (the sleek AI head, default) or "classic" (hoodie and cap); remembered in this browser
  get look() { try { const l = localStorage.getItem("lala-look"); return LOOKS[l] ? l : DEFAULT_LOOK; } catch { return DEFAULT_LOOK; } }
  setLook(look) {
    try { localStorage.setItem("lala-look", look); } catch {}
    if (!this.model) { this.buildBody(); this.mouthKey = ""; }
    this.lookBtn && this.updateLookBtn();
  }

  buildBody() {
    if (this.body) this.root.remove(this.body);
    const body = new THREE.Group(); this.root.add(body); this.body = body;
    const mat = (c, e = {}) => new THREE.MeshStandardMaterial({ color: c, roughness: 0.75, ...e });
    const box = (w, h, d, m, x = 0, y = 0, z = 0) => { const b = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m); b.position.set(x, y, z); return b; };
    this.root.position.y = 0; body.scale.setScalar(1); this.shadow.visible = true; this.orbit = null; this.orbit2 = null; this.core = null; this.coreBase = null;
    this.holo = null; this.floaty = false; this.jaw = null; this.tail = null; this.bars = null;
    const look = this.look;
    if (look === "agent") this.buildAgent(body, mat, box);
    else if (look === "orb") this.buildOrb(body, mat, box);
    else if (look === "owl") this.buildOwl(body, mat);
    else if (look === "cat") this.buildCat(body, mat);
    else if (look === "blob") this.buildBlob(body, mat);
    else if (look === "wave") this.buildWave(body, mat);
    else if (look === "cube") this.buildCube(body, mat);
    else if (look === "tv") this.buildTV(body, mat);
    else if (look === "cardboard") this.buildCardboard(body, mat);
    else if (look === "gift") this.buildGift(body, mat);
    else if (look === "original") this.buildOriginal(body, mat);
    else this.buildClassic(body, mat, box, look);
    this.propTop = { agent: 1.75, orb: 1.3, astro: 1.6, owl: 1.25, cat: 1.3, blob: 1.2, wave: 1.3, cube: 1.75, tv: 2.0, cardboard: 1.9, gift: 1.95, original: 1.55 }[look] ?? 1.45;
  }

  // the blocky Lala, dressed for each look: "classic" (hoodie and cap), "suit", "astro" (astronaut), "holo" (hologram)
  buildClassic(body, mat, box, style = "classic") {
    const P = {
      classic: {},
      suit: { hoodie: 0x1f2a44, hoodieDark: 0x182238, pants: 0x262b36, shoes: 0x1b1b1f, sole: 0x3a3a40 },
      jacket: { hoodie: 0x18181b, hoodieDark: 0x0d0d0f, pants: 0x2b3442, shoes: 0x141416, sole: 0x2c2c30, hair: 0xb9bcc4, brow: 0x8d9099 },
      astro: { hoodie: 0xf1f3f7, hoodieDark: 0xc7cfdb, pants: 0xe9edf3, shoes: 0x8a93a3, sole: 0x5b6372 },
      holo: {},
    }[style] || {};
    const col = (k) => P[k] ?? C[k];
    const M = { hoodie: mat(col("hoodie")), hoodieDark: mat(col("hoodieDark")), pants: mat(col("pants")), cap: mat(C.cap), capDark: mat(C.capDark),
      skin: mat(C.skin), skinDark: mat(C.skinDark), hair: mat(col("hair")), shoes: mat(col("shoes")), sole: mat(col("sole")),
      shades: mat(C.shades, { roughness: 0.15, metalness: 0.6 }), white: mat(C.eyeWhite, { roughness: 0.3 }),
      pupil: mat(C.pupil, { roughness: 0.2 }), brow: mat(col("brow")), string: mat(0xf2f2f2) };
    // legs (pivot at the hips)
    this.legs = [-0.27, 0.27].map((x) => {
      const hip = new THREE.Group(); hip.position.set(x, 0.86, 0); body.add(hip);
      hip.add(box(0.36, 0.7, 0.38, M.pants, 0, -0.36, 0));
      hip.add(box(0.4, 0.15, 0.52, M.shoes, 0, -0.76, 0.06));
      hip.add(box(0.41, 0.05, 0.53, M.sole, 0, -0.84, 0.06));
      return hip;
    });
    // torso (pivot at the hips, so he can lean and sway)
    const torso = new THREE.Group(); torso.position.y = 0.82; body.add(torso); this.torso = torso;
    torso.add(box(1.12, 1.02, 0.64, M.hoodie, 0, 0.52, 0));
    torso.add(box(1.14, 0.12, 0.66, M.hoodieDark, 0, 0.06, 0));                      // waistband
    if (style === "jacket") {                                                          // shiny leather jacket over a black tee
      M.hoodie.roughness = 0.32; M.hoodie.metalness = 0.15; M.hoodieDark.roughness = 0.3;
      torso.add(box(0.34, 0.56, 0.02, mat(0x0a0a0b, { roughness: 0.9 }), 0, 0.72, 0.325));
      [-1, 1].forEach((sd) => {
        const l = box(0.16, 0.46, 0.02, M.hoodieDark, sd * 0.22, 0.82, 0.335); l.rotation.z = sd * 0.3; torso.add(l);   // lapels
        torso.add(box(0.02, 0.6, 0.02, mat(0x9aa0aa, { metalness: 0.8, roughness: 0.3 }), sd * 0.18, 0.4, 0.33));          // zips
      });
      torso.add(box(1.2, 0.16, 0.7, M.hoodieDark, 0, 1.02, -0.02));                    // collar
    } else if (style === "suit") {                                                     // shirt, tie and lapels
      torso.add(box(0.34, 0.5, 0.02, mat(0xf4f6fa), 0, 0.78, 0.325));
      torso.add(box(0.11, 0.42, 0.02, mat(0xc0392b), 0, 0.74, 0.34), box(0.15, 0.08, 0.025, mat(0xa93226), 0, 0.98, 0.34));
      [-1, 1].forEach((sd) => { const l = box(0.12, 0.5, 0.02, M.hoodieDark, sd * 0.2, 0.78, 0.335); l.rotation.z = sd * 0.35; torso.add(l); });
      torso.add(box(0.12, 0.05, 0.02, mat(0xf4f6fa), -0.36, 0.86, 0.33));             // pocket square
    } else if (style === "astro") {                                                     // chest panel and backpack
      torso.add(box(0.46, 0.3, 0.04, mat(0xd9dee7), 0, 0.5, 0.33));
      [[0xff5d6c, -0.12], [0x3ddc97, 0], [0x2f9bff, 0.12]].forEach(([c, x]) => torso.add(box(0.07, 0.07, 0.03, mat(c, { emissive: c, emissiveIntensity: 0.6 }), x, 0.54, 0.36)));
      torso.add(box(0.9, 0.9, 0.36, mat(0xdfe4ec), 0, 0.55, -0.48));
      torso.add(box(0.26, 0.1, 0.03, mat(0x2f9bff), 0, 0.88, 0.33));                   // name patch
    } else {
      torso.add(box(0.62, 0.26, 0.04, M.hoodieDark, 0, 0.3, 0.33));                   // front pocket
      torso.add(box(0.035, 0.26, 0.03, M.string, -0.12, 0.78, 0.34), box(0.035, 0.22, 0.03, M.string, 0.12, 0.8, 0.34));  // drawstrings
      torso.add(box(0.9, 0.34, 0.3, M.hoodieDark, 0, 1.02, -0.27));                   // hood resting on his back
    }
    // arms: shoulder -> elbow -> hand
    const arm = (x) => {
      const sh2 = new THREE.Group(); sh2.position.set(x, 0.9, 0); torso.add(sh2);
      sh2.add(box(0.28, 0.52, 0.3, M.hoodie, 0, -0.24, 0));
      const el = new THREE.Group(); el.position.y = -0.5; sh2.add(el);
      el.add(box(0.27, 0.42, 0.29, M.hoodie, 0, -0.2, 0));
      el.add(box(0.29, 0.08, 0.31, M.hoodieDark, 0, -0.4, 0));                        // cuff
      const hand = box(0.24, 0.22, 0.25, M.skin, 0, -0.53, 0); el.add(hand);
      return { sh: sh2, el, hand };
    };
    this.armR = arm(-0.7);   // his right arm (your left)
    this.armL = arm(0.7);
    // thumb for thumbs-up on the left hand
    this.thumb = box(0.07, 0.16, 0.08, M.skin, 0.13, -0.47, 0.06); this.armL.el.add(this.thumb); this.thumb.visible = false;

    // head (pivot at the neck)
    const neck = new THREE.Group(); neck.position.y = 1.08; torso.add(neck); this.neck = neck;
    neck.add(box(0.3, 0.14, 0.3, M.skinDark, 0, 0.04, 0));
    const head = new THREE.Group(); head.position.y = 0.12; neck.add(head); this.head = head;
    head.add(box(1.0, 0.92, 0.9, M.skin, 0, 0.46, 0));
    head.add(box(0.12, 0.2, 0.14, M.skin, -0.55, 0.42, 0), box(0.12, 0.2, 0.14, M.skin, 0.55, 0.42, 0));   // ears
    head.add(box(0.1, 0.26, 0.5, M.hair, -0.5, 0.66, -0.05), box(0.1, 0.26, 0.5, M.hair, 0.5, 0.66, -0.05)); // sideburns
    head.add(box(1.02, 0.25, 0.5, M.hair, 0, 0.8, -0.22));                            // hair at the back
    head.add(box(0.1, 0.09, 0.07, M.skinDark, 0, 0.4, 0.47));                         // nose
    if (style === "classic" || style === "holo") {
      // cap with the shades resting on top
      head.add(box(1.08, 0.34, 0.98, M.cap, 0, 1.03, -0.02));
      head.add(box(1.1, 0.08, 1.0, M.capDark, 0, 0.88, -0.02));
      head.add(box(0.92, 0.06, 0.52, M.cap, 0, 0.9, 0.68));                           // brim
      head.add(box(0.14, 0.06, 0.14, M.capDark, 0, 1.23, -0.02));                     // button
      head.add(box(0.3, 0.12, 0.05, M.shades, -0.2, 1.07, 0.5), box(0.3, 0.12, 0.05, M.shades, 0.2, 1.07, 0.5), box(0.12, 0.03, 0.04, M.shades, 0, 1.09, 0.5));
    } else {
      if (style === "jacket") {
        // full, swept-back silver hair
        head.add(box(1.06, 0.28, 0.98, M.hair, 0, 1.0, -0.04));
        head.add(box(0.96, 0.14, 0.14, M.hair, 0, 0.92, 0.42));
        head.add(box(1.08, 0.5, 0.3, M.hair, 0, 0.72, -0.36));
      } else {
        // neat short hair with a side part
        head.add(box(1.04, 0.2, 0.94, M.hair, 0, 0.98, -0.02));
        head.add(box(0.7, 0.12, 0.1, M.hair, 0.12, 0.9, 0.44), box(0.3, 0.08, 0.08, M.hair, -0.32, 0.9, 0.44));
      }
    }
    // eyes (white + pupil + shine), brows, cheeks, mouth
    this.eyes = [-0.22, 0.22].map((x) => {
      const g2 = new THREE.Group(); g2.position.set(x, 0.56, 0.455); head.add(g2);
      g2.add(this.disc(0.12, M.white, 0, 0, 0.002));
      const pupil = this.disc(0.065, M.pupil, 0, -0.01, 0.006); g2.add(pupil);
      pupil.add(this.disc(0.022, M.white, 0.022, 0.025, 0.002));
      return { g: g2, pupil };
    });
    this.brows = [-0.22, 0.22].map((x) => { const b = box(0.27, 0.06, 0.04, M.brow, x, 0.8, 0.465); head.add(b); return b; });
    this.cheeks = [-0.34, 0.34].map((x) => {
      const c = new THREE.Mesh(new THREE.CircleGeometry(0.085, 18), new THREE.MeshBasicMaterial({ color: C.cheek, transparent: true, opacity: 0.4 }));
      c.position.set(x, 0.32, 0.452); head.add(c); return c;
    });
    const mouth = new THREE.Mesh(new THREE.PlaneGeometry(0.62, 0.37), new THREE.MeshBasicMaterial({ map: this.mouthTex, transparent: true }));
    mouth.position.set(0, 0.18, 0.453); head.add(mouth);
    if (style === "astro") {                                                             // glass helmet and collar ring
      const glass = new THREE.Mesh(new THREE.SphereGeometry(0.86, 40, 28),
        new THREE.MeshStandardMaterial({ color: 0xbfe6ff, transparent: true, opacity: 0.16, roughness: 0.05, metalness: 0.2, depthWrite: false }));
      glass.position.y = 0.52; head.add(glass);
      const ring = new THREE.Mesh(new THREE.TorusGeometry(0.62, 0.08, 14, 48), mat(0xc7cfdb, { metalness: 0.4, roughness: 0.3 }));
      ring.rotation.x = Math.PI / 2; ring.position.y = 1.1; torso.add(ring);
    }
    if (style === "holo") {                                                              // see-through glowing light
      const holo = new THREE.MeshBasicMaterial({ color: 0x5ff4ff, transparent: true, opacity: 0.28, blending: THREE.AdditiveBlending, depthWrite: false });
      const edge = new THREE.LineBasicMaterial({ color: 0x9ffaff, transparent: true, opacity: 0.85 });
      const meshes = [];
      body.traverse((o) => { if (o.isMesh && o.material !== mouth.material && !this.cheeks.includes(o)) meshes.push(o); });
      meshes.forEach((o) => { o.material = holo; o.add(new THREE.LineSegments(new THREE.EdgesGeometry(o.geometry), edge)); });
      this.holo = { holo, edge };
      this.shadow.visible = false;
    }
  }

  // ---- shared pieces for the creature looks
  rig(body, torsoY = 0.82) {     // invisible joints where a look has no arms or legs, so the animation code still works
    const torso = new THREE.Group(); torso.position.y = torsoY; body.add(torso); this.torso = torso;
    this.legs = [0, 1].map(() => { const g = new THREE.Group(); body.add(g); return g; });
    const arm = () => { const sh2 = new THREE.Group(), el = new THREE.Group(); sh2.add(el); torso.add(sh2); return { sh: sh2, el, hand: el }; };
    this.armR = arm(); this.armL = arm();
    this.thumb = new THREE.Group(); this.armL.el.add(this.thumb);
    return torso;
  }
  egg(rx, ry, rz, m, x = 0, y = 0, z = 0) {
    const b = new THREE.Mesh(new THREE.SphereGeometry(1, 40, 28), m); b.scale.set(rx, ry, rz); b.position.set(x, y, z); return b;
  }
  disc(r, m, x, y, z, ry = 0) { const c = new THREE.Mesh(new THREE.CircleGeometry(r, 32), m); c.position.set(x, y, z); c.rotation.y = ry; return c; }
  // round eyes: white (or a coloured iris), a pupil that looks around, and a shine
  roundEyes(head, xs, y, z, r, iris, pupilShape = "round") {
    const flat = (c) => new THREE.MeshBasicMaterial({ color: c });
    this.eyes = xs.map((x) => {
      const g2 = new THREE.Group(); g2.position.set(x, y, z); g2.rotation.y = x * 0.6; head.add(g2);
      g2.add(this.disc(r, flat(0xffffff), 0, 0, 0));
      const pupil = new THREE.Group(); pupil.position.z = 0.004; g2.add(pupil);
      if (iris) pupil.add(this.disc(r * 0.72, flat(iris), 0, 0, 0));
      const pm = new THREE.Mesh(pupilShape === "slit" ? new THREE.PlaneGeometry(r * 0.28, r * 1.1) : new THREE.CircleGeometry(r * (iris ? 0.38 : 0.6), 24), flat(0x14101e));
      pm.position.z = 0.002; pupil.add(pm);
      pupil.add(this.disc(r * 0.2, flat(0xffffff), r * 0.25, r * 0.28, 0.004));
      return { g: g2, pupil };
    });
  }
  // brows sit at y 0.8 in the animation code: a holder moves them to where this face wants them
  softBrows(head, xs, y, z, w, m) {
    const holder = new THREE.Group(); holder.position.set(0, y - 0.8, z); head.add(holder);
    this.brows = xs.map((x) => { const b = new THREE.Mesh(new THREE.BoxGeometry(w, 0.045, 0.02), m); b.position.set(x, 0.8, 0); holder.add(b); return b; });
  }
  blush(head, xs, y, z, color = 0xff7a8a) {
    this.cheeks = xs.map((x) => {
      const c = this.disc(0.07, new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.4 }), x, y, z, x * 0.8); head.add(c); return c;
    });
  }
  mouthAt(head, w, y, z) {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(w, w * 0.6), new THREE.MeshBasicMaterial({ map: this.mouthTex, transparent: true }));
    m.position.set(0, y, z); head.add(m); return m;
  }
  // per-frame extras: the owl's beak, the cat's tail, the wave's sound bars
  extras(open) {
    const t = performance.now() / 1000;
    if (this.jaw) this.jaw.rotation.x = 0.1 + open * 0.55;
    if (this.tail) this.tail.rotation.z = Math.sin(t * 1.8) * 0.35;
    if (this.bars) this.bars.forEach((b, i) => {
      const wave = 0.35 + Math.sin(t * 2 + i * 0.7) * 0.15 + (this.lip || this.talking ? open * (0.8 + Math.sin(i * 2.3 + t * 9) * 0.5) : 0);
      b.scale.y = Math.max(0.15, wave);
    });
  }

  // the owl: round and feathery, big eyes, a beak that opens when he talks, wings that wave
  buildOwl(body, mat) {
    const brown = mat(0x8a5a3b, { roughness: 0.9 }), dark = mat(0x5e3b27, { roughness: 0.9 }), cream = mat(0xf1dfc0, { roughness: 0.9 });
    const orange = mat(0xf4a12b, { roughness: 0.6 });
    this.legs = [-0.25, 0.25].map((x) => {
      const hip = new THREE.Group(); hip.position.set(x, 0.3, 0.05); body.add(hip);
      [-0.08, 0, 0.08].forEach((dx) => hip.add(this.egg(0.05, 0.05, 0.14, orange, dx, -0.26, 0.1)));
      hip.add(this.egg(0.07, 0.12, 0.07, orange, 0, -0.14, 0));
      return hip;
    });
    const torso = new THREE.Group(); torso.position.y = 0.3; body.add(torso); this.torso = torso;
    torso.add(this.egg(0.82, 0.86, 0.72, brown, 0, 0.62, 0));
    torso.add(this.egg(0.55, 0.62, 0.3, cream, 0, 0.55, 0.5));                          // belly
    [[-0.2, 0.75], [0.2, 0.75], [0, 0.55], [-0.2, 0.38], [0.2, 0.38]].forEach(([x, y]) =>   // belly feathers
      torso.add(this.egg(0.09, 0.05, 0.03, mat(0xd8bf98), x, y, 0.77)));
    const wing = (x) => {
      const sh2 = new THREE.Group(); sh2.position.set(x, 0.95, 0); torso.add(sh2);
      sh2.add(this.egg(0.16, 0.45, 0.36, dark, 0, -0.32, 0));
      const el = new THREE.Group(); el.position.y = -0.6; sh2.add(el);
      const tip = this.egg(0.12, 0.22, 0.26, dark, 0, -0.1, -0.02); el.add(tip);
      return { sh: sh2, el, hand: tip };
    };
    this.armR = wing(-0.8); this.armL = wing(0.8);
    this.thumb = new THREE.Group(); this.armL.el.add(this.thumb);
    const neck = new THREE.Group(); neck.position.y = 1.3; torso.add(neck); this.neck = neck;
    const head = new THREE.Group(); neck.add(head); this.head = head;
    head.add(this.egg(0.78, 0.62, 0.66, brown, 0, 0.42, 0));
    [-1, 1].forEach((sd) => {                                                            // ear tufts
      const tuft = new THREE.Mesh(new THREE.ConeGeometry(0.13, 0.36, 16), dark); tuft.position.set(sd * 0.48, 0.98, 0); tuft.rotation.z = sd * -0.35; head.add(tuft);
    });
    [-0.27, 0.27].forEach((x) => head.add(this.egg(0.3, 0.3, 0.06, cream, x, 0.48, 0.55)));  // face discs
    this.roundEyes(head, [-0.27, 0.27], 0.5, 0.63, 0.18, 0xffc233);
    this.softBrows(head, [-0.27, 0.27], 0.74, 0.64, 0.24, dark);
    this.blush(head, [-0.5, 0.5], 0.3, 0.5);
    const beak = new THREE.Mesh(new THREE.ConeGeometry(0.09, 0.2, 16), orange); beak.rotation.x = Math.PI; beak.position.set(0, 0.32, 0.66); head.add(beak);
    this.jaw = new THREE.Group(); this.jaw.position.set(0, 0.3, 0.64); head.add(this.jaw);
    const low = new THREE.Mesh(new THREE.ConeGeometry(0.06, 0.12, 16), mat(0xd9861a)); low.rotation.x = Math.PI; low.position.set(0, -0.05, 0.02); this.jaw.add(low);
  }

  // the cat: a chibi ginger cat with big green eyes, a swishing tail and little paws
  buildCat(body, mat) {
    const fur = mat(0xf0a050, { roughness: 0.85 }), white = mat(0xfff6ea, { roughness: 0.85 }), pink = mat(0xff9fb4, { roughness: 0.6 });
    const stripe = mat(0xd9822f, { roughness: 0.85 });
    this.legs = [-0.25, 0.25].map((x) => {
      const hip = new THREE.Group(); hip.position.set(x, 0.42, 0); body.add(hip);
      hip.add(this.egg(0.15, 0.24, 0.15, fur, 0, -0.18, 0));
      hip.add(this.egg(0.15, 0.09, 0.2, white, 0, -0.38, 0.06));
      return hip;
    });
    const torso = new THREE.Group(); torso.position.y = 0.4; body.add(torso); this.torso = torso;
    torso.add(this.egg(0.55, 0.62, 0.48, fur, 0, 0.5, 0));
    torso.add(this.egg(0.36, 0.45, 0.2, white, 0, 0.45, 0.32));
    this.tail = new THREE.Group(); this.tail.position.set(0, 0.2, -0.4); torso.add(this.tail);
    const tailM = new THREE.Mesh(new THREE.TorusGeometry(0.45, 0.08, 12, 40, Math.PI * 1.1), fur); tailM.rotation.set(0, Math.PI / 2, 0.2); tailM.position.y = 0.4; this.tail.add(tailM);
    const paw = (x) => {
      const sh2 = new THREE.Group(); sh2.position.set(x, 0.85, 0.05); torso.add(sh2);
      sh2.add(this.egg(0.12, 0.26, 0.13, fur, 0, -0.2, 0));
      const el = new THREE.Group(); el.position.y = -0.4; sh2.add(el);
      const hand = this.egg(0.13, 0.11, 0.14, white, 0, -0.04, 0.02); el.add(hand);
      return { sh: sh2, el, hand };
    };
    this.armR = paw(-0.5); this.armL = paw(0.5);
    this.thumb = new THREE.Group(); this.armL.el.add(this.thumb);
    const neck = new THREE.Group(); neck.position.y = 1.05; torso.add(neck); this.neck = neck;
    const head = new THREE.Group(); neck.add(head); this.head = head;
    head.add(this.egg(0.68, 0.56, 0.58, fur, 0, 0.5, 0));
    [-1, 1].forEach((sd) => {                                                            // ears
      const ear = new THREE.Mesh(new THREE.ConeGeometry(0.2, 0.34, 4), fur); ear.position.set(sd * 0.42, 1.0, 0); ear.rotation.set(0, Math.PI / 4, sd * -0.3); head.add(ear);
      const inner = new THREE.Mesh(new THREE.ConeGeometry(0.11, 0.22, 4), pink); inner.position.set(sd * 0.41, 0.97, 0.07); inner.rotation.set(0, Math.PI / 4, sd * -0.3); head.add(inner);
    });
    [-0.12, 0, 0.12].forEach((x) => head.add(this.egg(0.04, 0.12, 0.02, stripe, x, 0.95, 0.38)));  // forehead stripes
    head.add(this.egg(0.24, 0.15, 0.1, white, 0, 0.3, 0.5));                              // muzzle
    head.add(this.egg(0.05, 0.035, 0.03, pink, 0, 0.38, 0.6));                             // nose
    const wm = new THREE.LineBasicMaterial({ color: 0x5a4030 });
    [-1, 1].forEach((sd) => [0.34, 0.29].forEach((y, i) => {                             // whiskers
      const g = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(sd * 0.2, y, 0.55), new THREE.Vector3(sd * 0.62, y + (i ? -0.06 : 0.04), 0.45)]);
      head.add(new THREE.Line(g, wm));
    }));
    this.roundEyes(head, [-0.24, 0.24], 0.56, 0.555, 0.15, 0x6fcf5a, "slit");
    this.softBrows(head, [-0.24, 0.24], 0.76, 0.5, 0.18, stripe);
    this.blush(head, [-0.42, 0.42], 0.38, 0.47);
    this.mouthAt(head, 0.26, 0.24, 0.6);
  }

  // the blob: a friendly floating mint slime with a big face and two little nub hands
  buildBlob(body, mat) {
    const goo = new THREE.MeshStandardMaterial({ color: 0x5fe3c0, roughness: 0.18, metalness: 0.05 });
    this.floaty = true;
    const torso = this.rig(body, 0.2);
    torso.add(this.egg(0.95, 0.88, 0.8, goo, 0, 0.8, 0));
    torso.add(this.egg(0.25, 0.18, 0.2, goo, 0.1, 1.68, 0));                               // little top curl
    torso.add(this.egg(0.2, 0.1, 0.04, new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.55 }), -0.45, 1.3, 0.58));  // shine
    const nub = (x) => {
      const sh2 = new THREE.Group(); sh2.position.set(x, 0.75, 0); torso.add(sh2);
      const el = new THREE.Group(); el.position.y = -0.05; sh2.add(el);
      const hand = this.egg(0.18, 0.15, 0.15, goo, 0, -0.05, 0); el.add(hand);
      return { sh: sh2, el, hand };
    };
    this.armR = nub(-0.95); this.armL = nub(0.95);
    this.thumb = new THREE.Group(); this.armL.el.add(this.thumb);
    const neck = new THREE.Group(); neck.position.y = 0.45; torso.add(neck); this.neck = neck;
    const head = new THREE.Group(); neck.add(head); this.head = head;
    this.roundEyes(head, [-0.27, 0.27], 0.62, 0.8, 0.16, null);
    this.softBrows(head, [-0.27, 0.27], 0.85, 0.77, 0.2, mat(0x1d6b5a));
    this.blush(head, [-0.5, 0.5], 0.42, 0.72);
    this.mouthAt(head, 0.36, 0.36, 0.83);
    this.root.position.y = 0.5;
  }

  // the voice wave: an abstract glowing ring of sound bars around a soft core with two eyes; the bars move when he talks
  buildWave(body, mat) {
    const glow = (c, i = 1.8) => new THREE.MeshStandardMaterial({ color: c, emissive: c, emissiveIntensity: i, roughness: 0.3 });
    this.floaty = true;
    const torso = this.rig(body, 0.82);
    const neck = new THREE.Group(); neck.position.y = 0.6; torso.add(neck); this.neck = neck;
    const head = new THREE.Group(); neck.add(head); this.head = head;
    head.add(this.disc(0.5, new THREE.MeshBasicMaterial({ color: 0x1a1442 }), 0, 0.5, 0));
    head.add(this.disc(0.46, new THREE.MeshBasicMaterial({ color: 0x2b1f6e }), 0, 0.5, 0.001));
    this.bars = [];
    const N = 36;
    for (let i = 0; i < N; i++) {
      const a = (i / N) * Math.PI * 2;
      const holder = new THREE.Group(); holder.position.set(0, 0.5, 0); holder.rotation.z = a; head.add(holder);
      const color = new THREE.Color().setHSL(0.52 + 0.3 * (0.5 + 0.5 * Math.sin(a)), 0.9, 0.62);
      const bar = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.5, 0.02), glow(color.getHex(), 1.4));
      bar.geometry.translate(0, 0.25, 0); bar.position.y = 0.58; holder.add(bar); this.bars.push(bar);
    }
    this.roundEyes(head, [-0.15, 0.15], 0.56, 0.01, 0.09, null);
    this.eyes.forEach((e) => { e.g.rotation.y = 0; });
    this.softBrows(head, [-0.15, 0.15], 0.7, 0.01, 0.1, glow(0xffffff, 1));
    this.blush(head, [-0.28, 0.28], 0.42, 0.01, 0xff7ad9);
    this.mouthAt(head, 0.2, 0.38, 0.012);
    body.scale.setScalar(1.55);
    this.root.position.y = -0.75;
    this.shadow.visible = false;
  }

  // the original Lala from the first day of the project (the flat face in the corner, now in 3D): a rounded purple
  // head with a light outline, an antenna with a glowing pink tip, and a dark screen showing his glowing face
  buildOriginal(body, mat) {
    const glow = (c, i = 1.4) => new THREE.MeshStandardMaterial({ color: c, emissive: c, emissiveIntensity: i, roughness: 0.3 });
    const faceC = 0x4fc3f7, pink = 0xff7ad9;
    this.floaty = true;
    const torso = this.rig(body, 0.5);
    const neck = new THREE.Group(); torso.add(neck); this.neck = neck;
    const head = new THREE.Group(); neck.add(head); this.head = head;
    const flatRound = (w, h, r, m, x, y, z) => {                                          // a flat rounded rectangle
      const sh = new THREE.Shape(), x0 = -w / 2, y0 = -h / 2;
      sh.moveTo(x0 + r, y0); sh.lineTo(x0 + w - r, y0); sh.quadraticCurveTo(x0 + w, y0, x0 + w, y0 + r);
      sh.lineTo(x0 + w, y0 + h - r); sh.quadraticCurveTo(x0 + w, y0 + h, x0 + w - r, y0 + h);
      sh.lineTo(x0 + r, y0 + h); sh.quadraticCurveTo(x0, y0 + h, x0, y0 + h - r);
      sh.lineTo(x0, y0 + r); sh.quadraticCurveTo(x0, y0, x0 + r, y0);
      const mesh = new THREE.Mesh(new THREE.ShapeGeometry(sh, 24), m); mesh.position.set(x, y, z); return mesh;
    };
    head.add(this.rbox(1.74, 1.5, 0.9, mat(0x2d2660, { roughness: 0.45, emissive: 0x2d2660, emissiveIntensity: 0.6 }), 0, 0.8, 0, 0.42));  // head
    head.add(flatRound(1.9, 1.66, 0.5, new THREE.MeshBasicMaterial({ color: faceC, toneMapped: false }), 0, 0.8, -0.2));    // light outline (behind)
    head.add(flatRound(1.32, 0.96, 0.3, new THREE.MeshBasicMaterial({ color: 0x0d0b1d }), 0, 0.72, 0.452)); // screen
    const stalk = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.035, 0.32, 12), glow(faceC, 0.9)); stalk.position.y = 1.7; head.add(stalk);
    this.core = this.egg(0.12, 0.12, 0.12, glow(0xffac97, 0.8), 0, 1.9, 0); head.add(this.core);
    // eyes: glowing ovals that look around (the oval itself is the "pupil" that moves)
    this.eyes = [-0.27, 0.27].map((x) => {
      const g2 = new THREE.Group(); g2.position.set(x, 0.8, 0.46); head.add(g2);
      const pupil = new THREE.Group(); g2.add(pupil);
      const eye = this.disc(0.13, new THREE.MeshBasicMaterial({ color: faceC, toneMapped: false }), 0, 0, 0); eye.scale.y = 1.18; pupil.add(eye);
      return { g: g2, pupil };
    });
    const browM = glow(faceC, 1.1);
    this.softBrows(head, [-0.27, 0.27], 1.04, 0.47, 0.26, browM);
    this.blush(head, [-0.46, 0.46], 0.5, 0.46, pink);
    this.cheeks.forEach((c) => { c.rotation.y = 0; });
    this.mouthAt(head, 0.62, 0.5, 0.462);
    this.brows.forEach((b) => { b.visible = false; });   // day-one Lala had no brows
    // his cap, tilted on the top right corner like on day one
    const c = document.createElement("canvas"); c.width = c.height = 128;
    const g = c.getContext("2d"); g.font = "104px 'Segoe UI Emoji', 'Apple Color Emoji', 'Noto Color Emoji', sans-serif";
    g.textAlign = "center"; g.textBaseline = "middle"; g.fillText("🧢", 64, 70);
    const cap = new THREE.Sprite(new THREE.SpriteMaterial({ map: (() => { const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t; })(), transparent: true, rotation: -0.25, toneMapped: false }));
    cap.scale.set(0.8, 0.8, 1); cap.position.set(0.72, 1.72, 0.3); head.add(cap);
    body.scale.setScalar(1.25);
    this.root.position.y = 0.0;
  }

  // ---- box looks: a rounded cube buddy, a retro TV, a cardboard box and a gift box
  rbox(w, h, d, m, x = 0, y = 0, z = 0, r = 0.08) {
    const b = new THREE.Mesh(new RoundedBoxGeometry(w, h, d, 4, Math.min(r, w / 2, h / 2, d / 2)), m); b.position.set(x, y, z); return b;
  }
  // stubby arms and legs made of small rounded boxes, so the box characters can wave, cheer and dance
  boxLimbs(body, torso, m, handM, shoulderX, shoulderY, hipX, legLen = 0.4) {
    this.legs = [-hipX, hipX].map((x) => {
      const hip = new THREE.Group(); hip.position.set(x, legLen + 0.06, 0); body.add(hip);
      hip.add(this.rbox(0.16, legLen, 0.16, m, 0, -legLen / 2, 0, 0.05));
      hip.add(this.rbox(0.26, 0.1, 0.3, handM, 0, -legLen, 0.05, 0.04));
      return hip;
    });
    const arm = (x) => {
      const sh2 = new THREE.Group(); sh2.position.set(x, shoulderY, 0); torso.add(sh2);
      sh2.add(this.rbox(0.14, 0.36, 0.14, m, 0, -0.16, 0, 0.05));
      const el = new THREE.Group(); el.position.y = -0.34; sh2.add(el);
      el.add(this.rbox(0.13, 0.26, 0.13, m, 0, -0.12, 0, 0.05));
      const hand = this.rbox(0.2, 0.18, 0.2, handM, 0, -0.3, 0, 0.07); el.add(hand);
      return { sh: sh2, el, hand };
    };
    this.armR = arm(-shoulderX); this.armL = arm(shoulderX);
    this.thumb = new THREE.Group(); this.armL.el.add(this.thumb);
  }
  // a face on a flat front: round eyes, brows, blush, mouth
  flatFace(head, y, z, scale = 1, opts = {}) {
    this.roundEyes(head, [-0.24 * scale, 0.24 * scale], y, z, 0.13 * scale, opts.iris ?? null);
    this.eyes.forEach((e) => { e.g.rotation.y = 0; });
    this.softBrows(head, [-0.24 * scale, 0.24 * scale], y + 0.2 * scale, z, 0.18 * scale, opts.brow);
    this.blush(head, [-0.42 * scale, 0.42 * scale], y - 0.16 * scale, z, opts.blush);
    this.mouthAt(head, 0.32 * scale, y - 0.24 * scale, z + 0.002);
  }

  buildCube(body, mat) {
    const blue = mat(0x7cc4ff, { roughness: 0.3 }), deep = mat(0x4f8fe0, { roughness: 0.35 });
    const torso = new THREE.Group(); torso.position.y = 0.5; body.add(torso); this.torso = torso;
    this.boxLimbs(body, torso, deep, deep, 0.78, 0.75, 0.3);
    const neck = new THREE.Group(); neck.position.y = 0; torso.add(neck); this.neck = neck;
    const head = new THREE.Group(); neck.add(head); this.head = head;
    head.add(this.rbox(1.3, 1.3, 1.1, blue, 0, 0.75, 0, 0.22));
    head.add(this.rbox(0.36, 0.12, 0.36, deep, 0, 1.45, 0, 0.05));                       // little top button
    this.flatFace(head, 0.86, 0.556, 1.15, { brow: mat(0x24508f) });
  }

  buildTV(body, mat) {
    const wood = mat(0xb5733f, { roughness: 0.6 }), trim = mat(0x7a4a26, { roughness: 0.6 }), metal = mat(0xc9ced6, { metalness: 0.5, roughness: 0.3 });
    const torso = new THREE.Group(); torso.position.y = 0.5; body.add(torso); this.torso = torso;
    this.boxLimbs(body, torso, metal, trim, 0.86, 0.75, 0.36);
    const neck = new THREE.Group(); torso.add(neck); this.neck = neck;
    const head = new THREE.Group(); neck.add(head); this.head = head;
    head.add(this.rbox(1.55, 1.2, 0.9, wood, 0, 0.72, 0, 0.12));
    head.add(this.rbox(1.12, 0.92, 0.04, mat(0x1d2433, { roughness: 0.2 }), -0.13, 0.72, 0.45, 0.1));  // screen bezel
    const screen = this.rbox(1.02, 0.82, 0.02, new THREE.MeshBasicMaterial({ color: 0x9ff0d8 }), -0.13, 0.72, 0.47, 0.09); head.add(screen);
    [0.95, 0.72].forEach((y) => head.add(this.egg(0.07, 0.07, 0.04, trim, 0.62, y, 0.46)));      // knobs
    [0.5, 0.45, 0.4].forEach((y) => head.add(this.rbox(0.18, 0.02, 0.02, trim, 0.62, y, 0.46, 0.005)));  // speaker grille
    [-1, 1].forEach((sd) => {                                                                     // antennas
      const a = new THREE.Mesh(new THREE.CylinderGeometry(0.015, 0.015, 0.6, 8), metal); a.position.set(sd * 0.18, 1.55, 0); a.rotation.z = sd * -0.45; head.add(a);
      head.add(this.egg(0.05, 0.05, 0.05, mat(0xff5d6c), sd * 0.31, 1.82, 0));
    });
    // the face lives on the screen
    const face = new THREE.Group(); face.position.x = -0.13; head.add(face);
    this.flatFace(face, 0.8, 0.485, 0.95, { brow: mat(0x16403a) });
  }

  buildCardboard(body, mat) {
    const card = mat(0xc89a62, { roughness: 0.95 }), dark = mat(0xa87b47, { roughness: 0.95 }), tape = mat(0xe8d6a8, { roughness: 0.5 });
    const torso = new THREE.Group(); torso.position.y = 0.5; body.add(torso); this.torso = torso;
    this.boxLimbs(body, torso, dark, dark, 0.8, 0.75, 0.3);
    const neck = new THREE.Group(); torso.add(neck); this.neck = neck;
    const head = new THREE.Group(); neck.add(head); this.head = head;
    head.add(this.rbox(1.4, 1.25, 1.1, card, 0, 0.72, 0, 0.03));
    head.add(this.rbox(0.3, 0.02, 1.12, tape, 0, 1.345, 0, 0.005));                     // tape across the top
    [-1, 1].forEach((sd) => {                                                            // open flaps
      const flap = this.rbox(0.7, 0.03, 1.08, dark, 0, 0, 0, 0.01);
      const hinge = new THREE.Group(); hinge.position.set(sd * 0.7, 1.345, 0); hinge.rotation.z = sd * 0.7; head.add(hinge);
      flap.position.x = sd * 0.35; hinge.add(flap);
    });
    head.add(this.rbox(0.36, 0.2, 0.01, mat(0xf4f1ea), 0.36, 0.25, 0.556, 0.01));        // shipping label
    head.add(this.rbox(0.18, 0.18, 0.01, mat(0x2b2b2b), -0.48, 0.25, 0.556, 0.005));      // "this side up" mark
    this.flatFace(head, 0.86, 0.556, 1.05, { brow: mat(0x5a3d1e) });
  }

  buildGift(body, mat) {
    const red = mat(0xe0434f, { roughness: 0.45 }), gold = mat(0xffc93c, { roughness: 0.3, metalness: 0.3 });
    const torso = new THREE.Group(); torso.position.y = 0.5; body.add(torso); this.torso = torso;
    this.boxLimbs(body, torso, mat(0xb8323d), gold, 0.78, 0.75, 0.3);
    const neck = new THREE.Group(); torso.add(neck); this.neck = neck;
    const head = new THREE.Group(); neck.add(head); this.head = head;
    head.add(this.rbox(1.3, 1.2, 1.1, red, 0, 0.7, 0, 0.06));
    head.add(this.rbox(1.42, 0.22, 1.2, mat(0xc8353f, { roughness: 0.45 }), 0, 1.24, 0, 0.05));   // lid
    head.add(this.rbox(1.34, 0.18, 1.14, gold, 0, 0.3, 0, 0.02));                                 // ribbon around the box
    head.add(this.rbox(0.18, 0.24, 1.24, gold, 0, 1.24, 0, 0.02));                                // ribbon over the lid
    [-1, 1].forEach((sd) => {                                                                     // bow
      const loop = new THREE.Mesh(new THREE.TorusGeometry(0.17, 0.06, 12, 32), gold); loop.position.set(sd * 0.2, 1.5, 0); loop.rotation.set(0, 0.3 * sd, sd * 0.5); head.add(loop);
    });
    head.add(this.egg(0.09, 0.09, 0.09, gold, 0, 1.47, 0));
    this.flatFace(head, 0.86, 0.556, 1.1, { brow: mat(0x7a1c24) });
  }

  // the AI orb: a glowing sphere of light with a face, two turning rings, floating gently (no body)
  buildOrb(body, mat, box) {
    const glow = (c, i = 1.8) => new THREE.MeshStandardMaterial({ color: c, emissive: c, emissiveIntensity: i, roughness: 0.3 });
    const ring = (r, t, m) => new THREE.Mesh(new THREE.TorusGeometry(r, t, 12, 96), m);
    this.floaty = true;
    const torso = new THREE.Group(); torso.position.y = 0.82; body.add(torso); this.torso = torso;
    this.legs = [0, 1].map(() => { const g = new THREE.Group(); body.add(g); return g; });
    const arm = () => { const sh2 = new THREE.Group(), el = new THREE.Group(); sh2.add(el); torso.add(sh2); return { sh: sh2, el, hand: el }; };
    this.armR = arm(); this.armL = arm();
    this.thumb = new THREE.Group(); this.armL.el.add(this.thumb);
    const neck = new THREE.Group(); neck.position.y = 0.55; torso.add(neck); this.neck = neck;
    const head = new THREE.Group(); head.position.y = 0; neck.add(head); this.head = head;
    // the orb: a deep blue core inside a soft glowing shell
    const core = new THREE.Mesh(new THREE.SphereGeometry(0.62, 48, 32), new THREE.MeshStandardMaterial({
      color: 0x3b2fd9, emissive: 0x5b3cff, emissiveIntensity: 0.9, roughness: 0.25, metalness: 0.1 }));
    core.position.y = 0.5; head.add(core);
    const shell = new THREE.Mesh(new THREE.SphereGeometry(0.78, 48, 32), new THREE.MeshBasicMaterial({
      color: 0x7af0ff, transparent: true, opacity: 0.14, blending: THREE.AdditiveBlending, depthWrite: false }));
    shell.position.y = 0.5; head.add(shell);
    const halo = document.createElement("canvas"); halo.width = halo.height = 128;
    const g = halo.getContext("2d"), grd = g.createRadialGradient(64, 64, 10, 64, 64, 64);
    grd.addColorStop(0, "rgba(122,240,255,0.55)"); grd.addColorStop(1, "rgba(122,240,255,0)"); g.fillStyle = grd; g.fillRect(0, 0, 128, 128);
    const glowSprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(halo), transparent: true, depthWrite: false }));
    glowSprite.scale.set(2.6, 2.6, 1); glowSprite.position.y = 0.5; head.add(glowSprite);
    // face
    this.eyes = [-0.2, 0.2].map((x) => {
      const g2 = new THREE.Group(); g2.position.set(x, 0.62, 0.6); g2.rotation.y = x * 0.9; head.add(g2);
      g2.add(this.disc(0.1, glow(0xffffff, 1.6), 0, 0, 0));
      const pupil = this.disc(0.05, glow(0x7af0ff, 2.2), 0, -0.01, 0.004); g2.add(pupil);
      return { g: g2, pupil };
    });
    this.brows = [-0.2, 0.2].map((x) => { const b = box(0.16, 0.03, 0.02, glow(0xffffff, 1.2), x, 0.8, 0.5); b.rotation.y = x * 0.9; head.add(b); return b; });
    this.cheeks = [-0.33, 0.33].map((x) => {
      const c = new THREE.Mesh(new THREE.CircleGeometry(0.07, 18), new THREE.MeshBasicMaterial({ color: 0xff7ad9, transparent: true, opacity: 0.4 }));
      c.position.set(x, 0.42, 0.53); c.rotation.y = x * 1.4; head.add(c); return c;
    });
    const mouth = new THREE.Mesh(new THREE.PlaneGeometry(0.4, 0.24), new THREE.MeshBasicMaterial({ map: this.mouthTex, transparent: true }));
    mouth.position.set(0, 0.34, 0.6); head.add(mouth);
    // rings
    this.orbit = ring(1.05, 0.012, glow(0x7af0ff, 1.4)); this.orbit.position.y = 0.5; this.orbit.rotation.set(1.3, 0, 0.25); head.add(this.orbit);
    this.orbit2 = ring(1.2, 0.008, glow(0xff7ad9, 1.2)); this.orbit2.position.y = 0.5; this.orbit2.rotation.set(1.1, 0.5, -0.4); head.add(this.orbit2);
    this.root.position.y = 0.9;
    this.shadow.visible = true;
  }

  // the AI agent: a sleek head and shoulders (no arms or legs) with glowing eyes, light lines and an orbit ring.
  // It has the same face parts as the classic Lala, so moods, blinking, looking around and lip-sync all work.
  buildAgent(body, mat, box) {
    const shell = mat(0x2a3348, { roughness: 0.4, metalness: 0.25 }), pearl = mat(0xe9eef7, { roughness: 0.25, metalness: 0.1 });
    const glow = (c, i = 1.8) => new THREE.MeshStandardMaterial({ color: c, emissive: c, emissiveIntensity: i, roughness: 0.3 });
    const cyan = glow(0x5ff4ff), soft = new THREE.MeshBasicMaterial({ color: 0x5ff4ff, transparent: true, opacity: 0.55 });
    const blob = (rx, ry, rz, m, x = 0, y = 0, z = 0) => {
      const b = new THREE.Mesh(new THREE.SphereGeometry(1, 48, 32), m); b.scale.set(rx, ry, rz); b.position.set(x, y, z); return b; };
    const ring = (r, t, m) => new THREE.Mesh(new THREE.TorusGeometry(r, t, 12, 96), m);
    body.scale.setScalar(1.3);
    this.root.position.y = -0.75;
    this.shadow.visible = false;
    // invisible joints, so the shared animation code has arms and legs to move
    const torso = new THREE.Group(); torso.position.y = 0.82; body.add(torso); this.torso = torso;
    this.legs = [0, 1].map(() => { const g = new THREE.Group(); body.add(g); return g; });
    const arm = () => { const sh2 = new THREE.Group(), el = new THREE.Group(); sh2.add(el); torso.add(sh2); return { sh: sh2, el, hand: el }; };
    this.armR = arm(); this.armL = arm();
    this.thumb = new THREE.Group(); this.armL.el.add(this.thumb);
    // shoulders and chest
    torso.add(blob(1.0, 0.8, 0.5, shell, 0, 0.0, 0));
    torso.add(blob(0.42, 0.22, 0.26, pearl, 0, 0.62, 0.16));                            // collar plate
    const collar = ring(0.27, 0.025, cyan); collar.rotation.x = Math.PI / 2; collar.position.y = 0.84; torso.add(collar);
    [-1, 1].forEach((sd) => {                                                            // light lines across the chest
      const line = box(0.42, 0.02, 0.02, cyan, sd * 0.5, 0.48, 0.38); line.rotation.z = sd * -0.35; line.rotation.y = sd * 0.5; torso.add(line);
    });
    this.core = blob(0.06, 0.06, 0.06, cyan, 0, 0.42, 0.47); torso.add(this.core);
    // neck and head
    const neck = new THREE.Group(); neck.position.y = 1.08; torso.add(neck); this.neck = neck;
    const neckM = new THREE.Mesh(new THREE.CylinderGeometry(0.17, 0.22, 0.34, 32), shell); neckM.position.y = 0.02; neck.add(neckM);
    const head = new THREE.Group(); head.position.y = 0.12; neck.add(head); this.head = head;
    head.add(blob(0.55, 0.7, 0.55, pearl, 0, 0.55, 0));                                  // smooth head
    head.add(blob(0.44, 0.13, 0.05, shell, 0, 0.56, 0.49));                              // dark visor strip behind the eyes
    head.add(box(0.02, 0.18, 0.02, cyan, 0, 0.98, 0.4));                                  // forehead light
    [-1, 1].forEach((sd) => {                                                             // temple lights
      const t = box(0.02, 0.28, 0.02, cyan, sd * 0.52, 0.5, 0.18); t.rotation.z = sd * 0.08; head.add(t);
      const d = blob(0.05, 0.05, 0.02, cyan, sd * 0.548, 0.5, 0.02); d.rotation.y = sd * Math.PI / 2; head.add(d);
    });
    // face: glowing eyes with a bright highlight, light brows, soft cheek lights, glowing mouth
    this.eyes = [-0.21, 0.21].map((x) => {
      const g2 = new THREE.Group(); g2.position.set(x, 0.56, 0.545); g2.rotation.y = x * 1.2; head.add(g2);
      g2.add(this.disc(0.07, cyan, 0, 0, 0.005));
      const pupil = this.disc(0.035, glow(0xffffff, 2.4), 0, -0.005, 0.009); g2.add(pupil);
      return { g: g2, pupil };
    });
    this.brows = [-0.21, 0.21].map((x) => { const b = box(0.2, 0.025, 0.02, cyan, x, 0.8, 0.49); b.rotation.y = x * 1.4; head.add(b); return b; });
    this.cheeks = [-0.3, 0.3].map((x) => {
      const c = new THREE.Mesh(new THREE.CircleGeometry(0.06, 18), new THREE.MeshBasicMaterial({ color: 0x7af0ff, transparent: true, opacity: 0.4 }));
      c.position.set(x, 0.33, 0.47); c.rotation.y = x * 1.8; head.add(c); return c;
    });
    const mouth = new THREE.Mesh(new THREE.PlaneGeometry(0.42, 0.25), new THREE.MeshBasicMaterial({ map: this.mouthTex, transparent: true }));
    mouth.position.set(0, 0.2, 0.505); head.add(mouth);
    // a thin orbit ring that slowly turns around him
    this.orbit = ring(0.85, 0.007, soft); this.orbit.position.y = 0.6; this.orbit.rotation.set(1.25, 0, 0.3); head.add(this.orbit);
  }

  // ---------------------------------------------------------------- mouth drawing
  drawMouth(kind, open) {
    const key = kind + ":" + Math.round(open * 6);
    if (key === this.mouthKey) return;
    this.mouthKey = key;
    const g = this.mouthCanvas.getContext("2d"), W = 160, H = 96;
    g.clearRect(0, 0, W, H);
    const bot = ["agent", "orb", "holo", "wave", "original"].includes(this.look);
    g.lineCap = "round"; g.lineJoin = "round"; g.strokeStyle = this.look === "original" ? "#4fc3f7" : bot ? "#5ff4ff" : "#3a1d1d"; g.lineWidth = 9;
    const inside = bot ? "#0f3d52" : "#5a1820", teeth = bot ? "#bffaff" : "#ffffff", tongue = bot ? "#ff7ad9" : "#ff7a8a";
    const openShape = (w, h, curve) => {   // an open mouth: width, height, corners up (+) or down (-)
      g.fillStyle = inside; g.beginPath();
      g.moveTo(W / 2 - w, H / 2 - curve);
      g.quadraticCurveTo(W / 2, H / 2 - curve - h * 0.35, W / 2 + w, H / 2 - curve);
      g.quadraticCurveTo(W / 2, H / 2 + h, W / 2 - w, H / 2 - curve);
      g.fill(); g.stroke();
      if (h > 14) { g.fillStyle = teeth; g.fillRect(W / 2 - w * 0.55, H / 2 - curve - h * 0.18, w * 1.1, Math.min(10, h * 0.22)); }
      if (h > 24) { g.fillStyle = tongue; g.beginPath(); g.ellipse(W / 2, H / 2 + h * 0.6, w * 0.4, h * 0.22, 0, 0, 7); g.fill(); }
    };
    if (kind.startsWith("v:")) {            // lip-sync shapes
      const v = kind.slice(2), sad = this.mood === "sad" ? -8 : 6;
      const ellipse = (rx, ry) => { g.fillStyle = inside; g.beginPath(); g.ellipse(W / 2, H / 2, rx, ry, 0, 0, 7); g.fill(); g.stroke(); };
      const teethBar = (w, h, y = H / 2 - h / 2) => { g.fillStyle = teeth; g.fillRect(W / 2 - w / 2, y, w, h); };
      if (v === "A") openShape(36, 12 + open * 32, sad);
      else if (v === "E") openShape(44, 8 + open * 22, sad);
      else if (v === "O") ellipse(15 + open * 3, 12 + open * 16);
      else if (v === "U") ellipse(9, 9);
      else if (v === "M") { g.lineWidth = 11; g.beginPath(); g.moveTo(54, 50); g.quadraticCurveTo(80, 50 + sad * 0.4, 106, 50); g.stroke(); }
      else if (v === "F") { teethBar(46, 10, 40); g.beginPath(); g.moveTo(50, 54); g.quadraticCurveTo(80, 60, 110, 54); g.stroke(); }
      else if (v === "S") { g.fillStyle = inside; g.fillRect(48, 40, 64, 18); teethBar(60, 14, 42); g.strokeRect(48, 40, 64, 18); }
      else { openShape(32, 10 + open * 16, sad); g.fillStyle = tongue; g.fillRect(W / 2 - 8, H / 2 - 4, 16, 6); }
      this.mouthTex.needsUpdate = true;
      return;
    }
    if (open > 0.08 && kind !== "tongue") {   // talking: open mouth shaped by the mood
      const curve = { smile: 8, smileClosed: 8, grin: 12, frown: -10, flat: 0, wavy: 0, smirk: 4, o: 0, "o-small": 0 }[kind] ?? 4;
      if (kind === "o" || kind === "o-small") { g.fillStyle = inside; g.beginPath(); g.ellipse(W / 2, H / 2, 16 + open * 10, 10 + open * 26, 0, 0, 7); g.fill(); g.stroke(); }
      else openShape(30 + open * 14, 8 + open * 30, curve);
      this.mouthTex.needsUpdate = true;
      return;
    }
    switch (kind) {
      case "smile": g.beginPath(); g.moveTo(42, 38); g.quadraticCurveTo(80, 74, 118, 38); g.stroke(); break;
      case "smileClosed": g.beginPath(); g.moveTo(50, 42); g.quadraticCurveTo(80, 66, 110, 42); g.stroke(); break;
      case "grin": openShape(46, 40, 10); break;
      case "frown": g.beginPath(); g.moveTo(46, 62); g.quadraticCurveTo(80, 30, 114, 62); g.stroke(); break;
      case "flat": g.beginPath(); g.moveTo(52, 50); g.lineTo(108, 50); g.stroke(); break;
      case "wavy": g.beginPath(); g.moveTo(44, 52); g.quadraticCurveTo(58, 38, 72, 52); g.quadraticCurveTo(86, 66, 100, 52); g.quadraticCurveTo(110, 42, 118, 48); g.stroke(); break;
      case "smirk": g.beginPath(); g.moveTo(50, 54); g.quadraticCurveTo(88, 60, 116, 34); g.stroke(); break;
      case "o": g.fillStyle = inside; g.beginPath(); g.ellipse(80, 50, 18, 24, 0, 0, 7); g.fill(); g.stroke(); break;
      case "o-small": g.fillStyle = inside; g.beginPath(); g.ellipse(80, 50, 9, 11, 0, 0, 7); g.fill(); g.stroke(); break;
      case "tongue":
        g.beginPath(); g.moveTo(44, 40); g.quadraticCurveTo(80, 70, 116, 40); g.stroke();
        g.fillStyle = tongue; g.beginPath(); g.moveTo(68, 56); g.lineTo(96, 56); g.quadraticCurveTo(98, 86, 82, 86); g.quadraticCurveTo(66, 86, 68, 56); g.fill();
        g.lineWidth = 5; g.stroke(); break;
      default: g.beginPath(); g.moveTo(42, 38); g.quadraticCurveTo(80, 74, 118, 38); g.stroke();
    }
    this.mouthTex.needsUpdate = true;
  }

  // ---------------------------------------------------------------- public API
  setMood(m) {
    m = ALIASES[m] || m;
    if (!MOODS[m]) m = "happy";
    if (m !== this.mood) { this.mood = m; this.gesture("hop", 0); }
  }
  // volume: 0 = silent (idle fidgets, tool moves, mood changes), 1 = full (clicks); events default to soft
  gesture(name, volume = 0.55) {
    if (!GESTURES[name]) return;
    if (volume > 0) window.lalaSfx?.play(name, this.talking || this.lip ? volume * 0.4 : volume);
    this.gestures = this.gestures.filter((g) => g.name !== name);
    this.gestures.push({ name, t0: this.clock?.getElapsedTime() ?? 0 });
  }
  toolUsed(tool) { const g = TOOL_GESTURE[tool]; if (g) this.gesture(g, 0); }
  // lip-sync with the speech engine: start of a spoken piece, each word it reports, and the end
  lipStart(text, rate = 1) { this.lip = { text: String(text), base: 0, t0: this.clock?.getElapsedTime() ?? 0, cps: 14.5 * rate }; }
  lipAt(charIndex) { if (this.lip) { this.lip.base = charIndex; this.lip.t0 = this.clock?.getElapsedTime() ?? 0; } }
  lipEnd() { this.lip = null; }
  talkPulse(seconds = 0.6) { this.talkUntil = Math.max(this.talkUntil, (this.clock?.getElapsedTime() ?? 0) + seconds); }
  setTalking(on) { this.talking = on; }
  setCloseup(z) { this.zoomTarget = Math.max(0, Math.min(1, z)); }
  setListening(on) { this.listening = on; }
  setWorking(on) { this.working = on; }

  // ---------------------------------------------------------------- per frame
  frame() {
    if (!this.clock) return;
    const dt = Math.min(0.05, this.clock.getDelta()), t = this.clock.getElapsedTime();
    if (document.hidden || !this.host.getClientRects().length) return;
    // camera: full body in the panel, closer (chest up) when he's big and talking with you
    this.zoom += ((this.zoomTarget || 0) - this.zoom) * Math.min(1, dt * 3);
    const z = this.zoom;
    this.camera.position.set(0, 2.05 + z * 0.75, 9.4 - z * 3.4);
    this.camera.lookAt(0, 1.85 + z * 0.75, 0);
    const mood = MOODS[this.mood] || {};
    // target pose: base + mood, then states on top
    const target = { ...BASE, ...mood };
    if (this.working && !this.listening) Object.assign(target, MOODS.thinking, { mouth: target.mouth === "frown" ? "frown" : "flat", props: ["bubble", "dots"] });
    if (this.listening) Object.assign(target, { lShX: -0.55, lShZ: 1.25, lEl: -2.45, headZ: 0.28, pupilX: 0.45, mouth: "smileClosed", browLy: 0.06, props: ["ear"] });
    // ease the current pose towards the target
    const k = Math.min(1, dt * 7 * (target.speed || 1));
    for (const key of Object.keys(BASE)) if (typeof BASE[key] === "number") this.cur[key] += ((target[key] ?? BASE[key]) - this.cur[key]) * k;
    const pose = { ...this.cur, mouth: target.mouth };
    let props = new Set(target.props || []);
    // gestures on top
    this.gestures = this.gestures.filter((g) => t - g.t0 < GESTURES[g.name].dur);
    for (const g of this.gestures) {
      const gt = t - g.t0, def = GESTURES[g.name], off = def.f(gt, env(gt, def.dur));
      for (const [key, v] of Object.entries(off)) {
        if (key === "mouth") pose.mouth = v;
        else if (key === "props") v.forEach((p) => props.add(p));
        else if (["eyeOpen", "eyeL", "eyeR", "cheeks"].includes(key)) pose[key] = key === "cheeks" ? v : Math.min(pose[key], v);
        else pose[key] = (pose[key] || 0) + v;
      }
    }
    // idle life: breathing, bounce, blinking, looking at your pointer, little random actions
    const busy = this.gestures.length > 0;
    const breathe = Math.sin(t * 2.1) * 0.012;
    pose.bodyY += Math.abs(Math.sin(t * 3.2 * (target.speed || 1))) * (target.bounce || 0);
    if (!busy && !this.working && !this.listening && this.mood !== "sleepy" && this.pointer && performance.now() - this.pointer.t < 6000) {
      const r = this.renderer.domElement.getBoundingClientRect();
      const dx = (this.pointer.x - (r.left + r.width / 2)) / 500, dy = (this.pointer.y - (r.top + r.height * 0.3)) / 500;
      const cx = Math.max(-1, Math.min(1, dx)), cy = Math.max(-1, Math.min(1, dy));
      pose.headY += cx * 0.45; pose.headX += cy * 0.25; pose.pupilX += cx * 0.6; pose.pupilY -= cy * 0.5;
    }
    if (t > this.nextBlink && this.blinkT < 0) { this.blinkT = t; this.nextBlink = t + 2 + Math.random() * 3.5; }
    if (this.blinkT >= 0) { const b = (t - this.blinkT) / 0.14; if (b > 1) this.blinkT = -1; else pose.eyeOpen *= Math.abs(1 - 2 * b) * 0.9 + 0.1; }
    if (t > this.nextIdle) {
      this.nextIdle = t + 10 + Math.random() * 10;
      if (!busy && !this.working && !this.talking && this.mood !== "sleepy") this.gesture(["stretch", "nod", "hop", "search", "wave", "giggle"][Math.floor(Math.random() * 6)], 0);
    }
    // talking: mouth moves, head bobs a little, hands help
    const talk = this.talking || t < this.talkUntil || !!this.lip;
    let open = 0;
    if (this.lip) {
      // real lip-sync: the mouth shape of the letter being spoken right now
      const pos = this.lip.base + (t - this.lip.t0) * this.lip.cps;
      const [shape, o] = pos < this.lip.text.length ? viseme(this.lip.text[Math.floor(pos)]) : ["rest", 0];
      this.lipOpen += (o - this.lipOpen) * Math.min(1, dt * 28);
      pose.mouth = shape === "rest" ? (pose.mouth === "frown" ? "frown" : "smileClosed") : "v:" + shape;
      open = this.lipOpen;
      pose.headX += Math.sin(t * 5.1) * 0.035; pose.headZ += Math.sin(t * 3.7) * 0.03;
      if (!busy) { pose.rEl += Math.sin(t * 4.2) * 0.22 - 0.3; pose.rShX -= 0.18; }
    } else if (talk && pose.mouth !== "tongue") {
      open = Math.max(0, Math.sin(t * 13) * 0.5 + Math.sin(t * 7.3) * 0.35 + 0.15);
      pose.headX += Math.sin(t * 5.1) * 0.04; pose.headZ += Math.sin(t * 3.7) * 0.03;
      if (!busy) { pose.rEl += Math.sin(t * 4.2) * 0.25 - 0.3; pose.rShX -= 0.2; }
    }
    if (this.model) this.model.apply(pose, open);
    else { this.apply(pose, breathe); this.drawMouth(pose.mouth, open); this.extras(open); }
    this.updateProps(props, t);
    this.renderer.render(this.scene, this.camera);
  }

  apply(p, breathe) {
    this.body.position.y = p.bodyY;
    this.body.rotation.y = p.bodyRotY;
    this.shadow.scale.setScalar(1 - Math.min(0.5, p.bodyY * 0.8));
    this.torso.rotation.set(p.torsoX, 0, p.torsoZ);
    this.torso.scale.set(1, 1 + breathe, 1 + breathe * 0.5);
    this.head.rotation.set(p.headX, p.headY, p.headZ);
    this.armR.sh.rotation.set(p.rShX, 0, p.rShZ); this.armR.el.rotation.set(p.rEl, 0, p.rElZ);
    this.armL.sh.rotation.set(p.lShX, 0, p.lShZ); this.armL.el.rotation.set(p.lEl, 0, p.lElZ);
    this.thumb.visible = p.lShX < -0.9;
    this.legs[0].rotation.x = p.legR; this.legs[1].rotation.x = p.legL;
    const eyes = [p.eyeOpen * p.eyeR, p.eyeOpen * p.eyeL];
    this.eyes.forEach((e, i) => {
      e.g.scale.y = Math.max(0.06, Math.min(1.4, eyes[i]));
      e.pupil.position.x = Math.max(-0.045, Math.min(0.045, p.pupilX * 0.05));
      e.pupil.position.y = -0.02 + Math.max(-0.05, Math.min(0.05, p.pupilY * 0.05));
    });
    this.brows[0].rotation.z = p.browRz; this.brows[0].position.y = 0.8 + p.browRy;
    this.brows[1].rotation.z = p.browLz; this.brows[1].position.y = 0.8 + p.browLy;
    this.cheeks.forEach((c) => { c.material.opacity = Math.max(0, Math.min(0.9, p.cheeks)) * 0.75; });
    const now = performance.now();
    if (this.orbit) this.orbit.rotation.z = now / 2400;
    if (this.orbit2) this.orbit2.rotation.z = -now / 3100;
    if (this.floaty) { this.body.position.y = p.bodyY + Math.sin(now / 700) * 0.08; this.shadow.position.y = 0.005 - this.root.position.y; }
    else this.shadow.position.y = 0.005;
    if (this.holo) { const f = Math.random() < 0.04 ? 0.5 : 1; this.holo.holo.opacity = 0.26 * f + Math.sin(now / 160) * 0.03; this.holo.edge.opacity = 0.8 * f; }
    if (this.core) { this.coreBase ??= this.core.scale.x; this.core.scale.setScalar(this.coreBase * (1 + breathe * 25)); }
  }

  updateProps(on, t) {
    const head = new THREE.Vector3(); this.head.getWorldPosition(head);
    const top = head.clone().add(new THREE.Vector3(0, this.propTop ?? 1.45, 0));
    for (const [name, sprites] of Object.entries(this.props)) {
      const show = on.has(name);
      sprites.forEach((s, i) => {
        s.visible = show;
        if (!show) return;
        switch (name) {
          case "question": case "exclaim": s.position.set(0.75, top.y + 0.1 + Math.sin(t * 4) * 0.06, 0.4); s.material.rotation = Math.sin(t * 3) * 0.15; break;
          case "zzz": { const ph = (t * 0.45 + i / 3) % 1; s.position.set(0.55 + ph * 0.7, top.y - 0.3 + ph * 1.0, 0.3); s.material.opacity = 1 - ph; s.scale.setScalar(0.25 + ph * 0.3); break; }
          case "tear": { const ph = (t * 0.7) % 1; s.position.set(head.x - 0.24, head.y + 0.42 - ph * 0.55, 0.62); s.material.opacity = 1 - ph * 0.8; break; }
          case "sparkles": { const a = t * 1.4 + i * 2.1; s.position.set(Math.cos(a) * 1.05, top.y - 0.6 + Math.sin(a * 1.3) * 0.35, 0.5); s.material.rotation = t * 2 + i; s.scale.setScalar(0.18 + Math.abs(Math.sin(t * 4 + i)) * 0.18); break; }
          case "notes": { const ph = (t * 0.6 + i * 0.5) % 1; s.position.set((i ? -0.85 : 0.85) + Math.sin(ph * 6) * 0.15, top.y - 0.5 + ph * 1.1, 0.4); s.material.opacity = 1 - ph; break; }
          case "bubble": s.position.set(i === 0 ? 1.0 : 0.42 + i * 0.16, i === 0 ? top.y + 0.25 : top.y - 0.55 + i * 0.22, 0.4); break;
          case "dots": s.position.set(0.82 + i * 0.18, top.y + 0.27 + (Math.floor(t * 3) % 3 === i ? 0.06 : 0), 0.45); s.material.depthTest = false; s.renderOrder = 5; break;
          case "ear": s.position.set(1.0, head.y + 0.6 + Math.sin(t * 5) * 0.04, 0.4); break;
        }
      });
    }
  }
}

const host = document.getElementById("avatar3d");
if (host) {
  const av = new Avatar3D(host);
  if (av.init()) {
    document.body.classList.add("has-avatar3d");
    window.lalaAvatar = av;
    window.dispatchEvent(new Event("avatar3d-ready"));
  }
}
