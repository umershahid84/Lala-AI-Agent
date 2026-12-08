// Lala's 3D avatar for the left panel: a softly modelled, fully posable Lala (blue hoodie, orange cap with
// shades resting on it) with an expressive face (round eyes with irises, brows, blush and a live-drawn mouth),
// moods, gestures, talking/listening/working states, idle life (breathing, blinking, looking at your pointer)
// and little floating props (thought bubble, ?, !, Zzz, tears, sparkles, notes). An original design, built in
// code from rounded shapes and lit like a small studio.
import * as THREE from "three";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";

const C = { hoodie: 0x2f8ff0, hoodieDark: 0x2370c4, pants: 0x243252, cap: 0xff8a1f, capDark: 0xd9700f, skin: 0xd9a27a,
  skinDark: 0xc48e66, lips: 0xb7705f, hair: 0x2a1c14, shoes: 0xf4f4f4, sole: 0x9aa0ab, shades: 0x111116, eyeWhite: 0xf8f8f6,
  iris: 0x4a2f1d, pupil: 0x0c0c10, brow: 0x2a1c14, cheek: 0xff8a8a };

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
    this.lipOpen = 0;
  }

  init() {
    let renderer;
    try { renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true }); } catch { return false; }
    this.renderer = renderer;
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.05;
    this.host.append(renderer.domElement);
    this.scene = new THREE.Scene();
    // soft studio reflections, so rounded surfaces shade naturally (skin, fabric, the cap)
    try {
      const pm = new THREE.PMREMGenerator(renderer);
      this.scene.environment = pm.fromScene(new RoomEnvironment(), 0.04).texture;
      pm.dispose();
    } catch {}
    this.camera = new THREE.PerspectiveCamera(28, 1, 0.1, 50);
    this.camera.position.set(0, 2.05, 9.4);
    this.camera.lookAt(0, 1.85, 0);
    this.scene.add(new THREE.HemisphereLight(0xdfe8ff, 0x3a2a4a, 0.7));
    const key = new THREE.DirectionalLight(0xfff0dd, 1.5); key.position.set(3, 5, 6); this.scene.add(key);
    const fill = new THREE.DirectionalLight(0xdfe6ff, 0.45); fill.position.set(-4, 2, 5); this.scene.add(fill);
    const rim = new THREE.DirectionalLight(0x9f7aff, 1.0); rim.position.set(-4, 3, -4); this.scene.add(rim);
    this.build();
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
    const fabric = (c) => new THREE.MeshPhysicalMaterial({ color: c, roughness: 0.92, sheen: 0.6, sheenRoughness: 0.8, sheenColor: 0xbfd8ff });
    const M = { hoodie: fabric(C.hoodie), hoodieDark: fabric(C.hoodieDark), pants: fabric(C.pants),
      cap: mat(C.cap, { roughness: 0.6 }), capDark: mat(C.capDark, { roughness: 0.6 }),
      skin: new THREE.MeshPhysicalMaterial({ color: C.skin, roughness: 0.55, sheen: 0.35, sheenColor: 0xffc8b0, sheenRoughness: 0.6 }),
      skinDark: mat(C.skinDark, { roughness: 0.6 }), lips: mat(C.lips, { roughness: 0.5 }), hair: mat(C.hair, { roughness: 0.85 }),
      shoes: mat(C.shoes, { roughness: 0.5 }), sole: mat(C.sole), shades: mat(C.shades, { roughness: 0.08, metalness: 0.7 }),
      white: mat(C.eyeWhite, { roughness: 0.18 }), iris: mat(C.iris, { roughness: 0.25 }), pupil: mat(C.pupil, { roughness: 0.15 }),
      brow: mat(C.brow, { roughness: 0.9 }), string: mat(0xf2f2f2) };
    const add = (parent, geo, m, x = 0, y = 0, z = 0, sx = 1, sy = 1, sz = 1) => {
      const mesh = new THREE.Mesh(geo, m); mesh.position.set(x, y, z); mesh.scale.set(sx, sy, sz); parent.add(mesh); return mesh;
    };
    const sphere = (r, ws = 32, hs = 24) => new THREE.SphereGeometry(r, ws, hs);
    const capsule = (r, len) => new THREE.CapsuleGeometry(r, len, 8, 20);
    const rbox = (w, h, d, r) => new RoundedBoxGeometry(w, h, d, 5, r);
    const root = new THREE.Group(); this.scene.add(root); this.root = root;
    const body = new THREE.Group(); root.add(body); this.body = body;
    // shadow on the floor
    const sh = document.createElement("canvas"); sh.width = sh.height = 64;
    const g = sh.getContext("2d"); const grd = g.createRadialGradient(32, 32, 2, 32, 32, 32);
    grd.addColorStop(0, "rgba(0,0,0,0.45)"); grd.addColorStop(1, "rgba(0,0,0,0)"); g.fillStyle = grd; g.fillRect(0, 0, 64, 64);
    this.shadow = new THREE.Mesh(new THREE.PlaneGeometry(1.9, 0.9), new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(sh), transparent: true, depthWrite: false }));
    this.shadow.rotation.x = -Math.PI / 2; this.shadow.position.y = 0.005; root.add(this.shadow);

    // legs (pivot at the hips): soft trouser legs and rounded trainers
    this.legs = [-0.24, 0.24].map((x) => {
      const hip = new THREE.Group(); hip.position.set(x, 0.86, 0); body.add(hip);
      add(hip, capsule(0.175, 0.46), M.pants, 0, -0.36, 0);
      add(hip, rbox(0.36, 0.17, 0.56, 0.08), M.shoes, 0, -0.76, 0.07);
      add(hip, rbox(0.37, 0.06, 0.57, 0.03), M.sole, 0, -0.835, 0.07);
      add(hip, sphere(0.05, 12, 8), M.sole, 0, -0.71, 0.3, 1.4, 0.6, 0.6);        // laces
      return hip;
    });
    // torso (pivot at the hips, so he can lean and sway): a soft hoodie with rounded shoulders
    const torso = new THREE.Group(); torso.position.y = 0.82; body.add(torso); this.torso = torso;
    add(torso, rbox(1.06, 1.0, 0.62, 0.24), M.hoodie, 0, 0.53, 0);
    add(torso, sphere(0.2), M.hoodie, -0.5, 0.88, 0, 1, 0.9, 1.25);                  // shoulders
    add(torso, sphere(0.2), M.hoodie, 0.5, 0.88, 0, 1, 0.9, 1.25);
    add(torso, rbox(1.08, 0.12, 0.64, 0.06), M.hoodieDark, 0, 0.07, 0);              // waistband
    add(torso, rbox(0.6, 0.26, 0.05, 0.05), M.hoodieDark, 0, 0.32, 0.31);            // front pocket
    for (const [x, l] of [[-0.11, 0.26], [0.11, 0.22]]) {                             // drawstrings with tips
      add(torso, new THREE.CylinderGeometry(0.014, 0.014, l, 8), M.string, x, 0.92 - l / 2, 0.33);
      add(torso, capsule(0.022, 0.04), M.string, x, 0.92 - l - 0.02, 0.335);
    }
    const hood = add(torso, new THREE.TorusGeometry(0.3, 0.12, 14, 32, Math.PI), M.hoodieDark, 0, 1.0, -0.12);
    hood.rotation.set(-Math.PI / 2 - 0.35, 0, Math.PI);                              // hood lying around his neck
    // arms: shoulder -> elbow -> hand
    const arm = (x) => {
      const sh2 = new THREE.Group(); sh2.position.set(x, 0.9, 0); torso.add(sh2);
      add(sh2, capsule(0.145, 0.3), M.hoodie, 0, -0.25, 0);
      const el = new THREE.Group(); el.position.y = -0.5; sh2.add(el);
      add(el, capsule(0.135, 0.26), M.hoodie, 0, -0.18, 0);
      add(el, new THREE.CylinderGeometry(0.145, 0.14, 0.08, 20), M.hoodieDark, 0, -0.38, 0);   // cuff
      const hand = new THREE.Group(); hand.position.y = -0.52; el.add(hand);
      add(hand, sphere(0.12), M.skin, 0, 0, 0.01, 0.95, 1.05, 0.72);                  // palm
      add(hand, capsule(0.05, 0.08), M.skin, 0, -0.1, 0.04, 1.6, 1, 1);               // curled fingers
      return { sh: sh2, el, hand };
    };
    this.armR = arm(-0.66);   // his right arm (your left)
    this.armL = arm(0.66);
    // thumb for thumbs-up on the left hand
    this.thumb = add(this.armL.el, capsule(0.042, 0.1), M.skin, 0.1, -0.44, 0.06); this.thumb.visible = false;

    // head (pivot at the neck)
    const neck = new THREE.Group(); neck.position.y = 1.08; torso.add(neck); this.neck = neck;
    add(neck, new THREE.CylinderGeometry(0.13, 0.15, 0.24, 20), M.skinDark, 0, 0.06, 0);
    const head = new THREE.Group(); head.position.y = 0.12; neck.add(head); this.head = head;
    add(head, sphere(1, 48, 36), M.skin, 0, 0.48, 0, 0.45, 0.52, 0.46);              // skull
    add(head, sphere(1, 48, 36), M.skin, 0, 0.3, 0.04, 0.37, 0.28, 0.39);            // cheeks, jaw and chin
    add(head, sphere(0.06, 20, 14), M.skin, 0, 0.4, 0.455, 1, 0.95, 1.15);           // nose tip
    add(head, capsule(0.035, 0.1), M.skin, 0, 0.47, 0.43, 1, 1, 1).rotation.x = 0.35; // nose bridge
    for (const x of [-0.035, 0.035]) add(head, sphere(0.022, 10, 8), M.skinDark, x, 0.37, 0.47, 1, 0.6, 0.8); // nostrils
    for (const sgn of [-1, 1]) {                                                      // ears
      add(head, sphere(0.1, 20, 14), M.skin, sgn * 0.44, 0.46, -0.02, 0.42, 1, 0.7);
      add(head, sphere(0.05, 12, 10), M.skinDark, sgn * 0.47, 0.46, 0.0, 0.3, 0.7, 0.5);
    }
    // hair: a short cut showing at the back and sides, sideburns in front of the ears
    add(head, sphere(1, 40, 28), M.hair, 0, 0.6, -0.07, 0.475, 0.44, 0.445);
    for (const sgn of [-1, 1]) add(head, capsule(0.04, 0.12), M.hair, sgn * 0.405, 0.58, 0.09, 1, 1, 0.8);
    // cap: a rounded crown, band, curved brim and button, with the shades resting on it
    const crown = add(head, new THREE.SphereGeometry(0.5, 48, 20, 0, Math.PI * 2, 0, Math.PI / 2), M.cap, 0, 0.84, -0.02, 1.0, 0.66, 1.03);
    crown.castShadow = false;
    add(head, new THREE.CylinderGeometry(0.505, 0.505, 0.09, 48, 1, true), M.capDark, 0, 0.84, -0.02, 1, 1, 1.03);
    const brim = add(head, new THREE.CylinderGeometry(0.44, 0.44, 0.035, 40, 1, false, -1.05, 2.1), M.cap, 0, 0.82, 0.16, 1.15, 1, 1);
    brim.rotation.x = 0.14;
    add(head, sphere(0.05, 16, 12), M.capDark, 0, 1.17, -0.02, 1, 0.6, 1);           // button
    for (const x of [-0.17, 0.17]) {                                                  // shades on the cap
      const lens = add(head, sphere(0.11, 24, 16), M.shades, x, 1.0, 0.43, 1.25, 0.72, 0.35);
      lens.rotation.x = -0.45;
    }
    add(head, capsule(0.012, 0.08), M.shades, 0, 1.01, 0.46).rotation.z = Math.PI / 2;
    // eyes: white, iris, pupil and a shine, sitting in the face (they squash to blink)
    this.eyes = [-0.16, 0.16].map((x) => {
      const g2 = new THREE.Group(); g2.position.set(x, 0.56, 0.398); head.add(g2);
      g2.rotation.y = x * 1.4;                                                        // follow the curve of the face
      add(g2, sphere(0.074, 28, 20), M.white, 0, 0, 0, 1, 1.08, 0.55);
      const pupil = new THREE.Group(); pupil.position.set(0, -0.02, 0.042); g2.add(pupil);
      add(pupil, new THREE.CircleGeometry(0.047, 28), M.iris);
      add(pupil, new THREE.CircleGeometry(0.024, 20), M.pupil, 0, 0, 0.002);
      add(pupil, new THREE.CircleGeometry(0.012, 12), M.white, 0.016, 0.018, 0.004);
      // a soft upper lid line, so the eyes sit in the face
      const lid = add(g2, new THREE.TorusGeometry(0.075, 0.01, 6, 24, Math.PI * 0.9), M.skinDark, 0, 0.004, 0.004, 1, 1.08, 0.7);
      lid.rotation.z = Math.PI * 0.05;
      return { g: g2, pupil };
    });
    this.brows = [-0.17, 0.17].map((x) => {
      const b = add(head, capsule(0.026, 0.16), M.brow, x, 0.8, 0.355);
      b.rotation.order = "XZY"; b.rotation.x = -0.6; b.rotation.y = 0; b.rotation.z = 0;
      b.geometry.rotateZ(Math.PI / 2);   // lie along the forehead
      return b;
    });
    // soft blush
    const blush = document.createElement("canvas"); blush.width = blush.height = 64;
    const bg = blush.getContext("2d"); const bgr = bg.createRadialGradient(32, 32, 2, 32, 32, 32);
    bgr.addColorStop(0, "rgba(255,120,130,1)"); bgr.addColorStop(1, "rgba(255,120,130,0)"); bg.fillStyle = bgr; bg.fillRect(0, 0, 64, 64);
    const blushTex = new THREE.CanvasTexture(blush);
    this.cheeks = [-0.25, 0.25].map((x) => {
      const c = new THREE.Mesh(new THREE.PlaneGeometry(0.2, 0.14), new THREE.MeshBasicMaterial({ map: blushTex, transparent: true, opacity: 0.4, depthWrite: false }));
      c.position.set(x, 0.33, 0.37); c.rotation.y = x * 2.2; head.add(c); return c;
    });
    this.mouthCanvas = document.createElement("canvas"); this.mouthCanvas.width = 160; this.mouthCanvas.height = 96;
    this.mouthTex = new THREE.CanvasTexture(this.mouthCanvas); this.mouthTex.colorSpace = THREE.SRGBColorSpace;
    const mouth = new THREE.Mesh(new THREE.PlaneGeometry(0.44, 0.27), new THREE.MeshBasicMaterial({ map: this.mouthTex, transparent: true, depthWrite: false }));
    mouth.position.set(0, 0.22, 0.418); mouth.rotation.x = -0.3; head.add(mouth);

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

  // ---------------------------------------------------------------- mouth drawing
  drawMouth(kind, open) {
    const key = kind + ":" + Math.round(open * 6);
    if (key === this.mouthKey) return;
    this.mouthKey = key;
    const g = this.mouthCanvas.getContext("2d"), W = 160, H = 96;
    g.clearRect(0, 0, W, H);
    g.lineCap = "round"; g.lineJoin = "round"; g.strokeStyle = "#3a1d1d"; g.lineWidth = 9;
    const inside = "#5a1820", teeth = "#ffffff", tongue = "#ff7a8a";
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
  setListening(on) { this.listening = on; }
  setWorking(on) { this.working = on; }

  // ---------------------------------------------------------------- per frame
  frame() {
    if (!this.clock) return;
    const dt = Math.min(0.05, this.clock.getDelta()), t = this.clock.getElapsedTime();
    if (this.host.offsetParent === null || document.hidden) return;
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
    this.apply(pose, breathe);
    this.drawMouth(pose.mouth, open);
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
  }

  updateProps(on, t) {
    const head = new THREE.Vector3(); this.head.getWorldPosition(head);
    const top = head.clone().add(new THREE.Vector3(0, 1.45, 0));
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
