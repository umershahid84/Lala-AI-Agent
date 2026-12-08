// Use your own 3D character for Lala (e.g. made in MakeHuman): put lala.fbx (or lala.glb / lala.gltf) in
// static/avatar/ and the left panel shows it instead of the blocky Lala. It's driven by the same moods and
// gestures: arms, head, body lean, legs, looking at your pointer, and the jaw for lip-sync when he talks.
// Works with MakeHuman ("Default" or "Game engine" skeleton), Mixamo and most game-style skeletons.
import * as THREE from "three";

const FILES = ["lala.glb", "lala.gltf", "lala.fbx"];
const HEIGHT = 3.3;   // the blocky Lala's height, so the camera and props still fit

// bone names, compared after lower-casing and dropping punctuation and a "mixamorig" prefix
// (loaders turn "upperarm01.L" into "upperarm01L" and "mixamorig:Head" into "mixamorigHead")
const NAMES = {
  hips: ["hips", "pelvis", "root"],
  spine: ["spine2", "spine03", "spine3", "spine02", "spine1", "spine01"],
  head: ["head"],
  jaw: ["jaw"],
  eyeL: ["lefteye", "eyel"], eyeR: ["righteye", "eyer"],
  armL: ["leftarm", "upperarm01l", "upperarml", "upperarm1l"], armR: ["rightarm", "upperarm01r", "upperarmr", "upperarm1r"],
  foreL: ["leftforearm", "lowerarm01l", "lowerarml", "lowerarm1l"], foreR: ["rightforearm", "lowerarm01r", "lowerarmr", "lowerarm1r"],
  handL: ["lefthand", "wristl", "handl"], handR: ["righthand", "wristr", "handr"],
  legL: ["leftupleg", "upperleg01l", "thighl", "upperlegl"], legR: ["rightupleg", "upperleg01r", "thighr", "upperlegr"],
};
const norm = (n) => String(n || "").toLowerCase().replace(/[^a-z0-9]/g, "").replace(/^mixamorig\d*/, "");

async function findFile() {
  for (const f of FILES) {
    try {
      const r = await fetch(`/static/avatar/${f}`, { method: "HEAD", cache: "no-store" });
      if (r.ok) return f;
    } catch {}
  }
  return null;
}

async function loadFile(file) {
  const url = `/static/avatar/${file}`;
  if (file.endsWith(".fbx")) {
    const { FBXLoader } = await import("three/addons/loaders/FBXLoader.js");
    return await new FBXLoader().loadAsync(url);
  }
  const { GLTFLoader } = await import("three/addons/loaders/GLTFLoader.js");
  return (await new GLTFLoader().loadAsync(url)).scene;
}

const Q = (x = 0, y = 0, z = 0) => new THREE.Quaternion().setFromEuler(new THREE.Euler(x, y, z, "XYZ"));

export async function loadModelAvatar(avatar) {
  const file = await findFile();
  if (!file) return false;                       // no model: keep the blocky Lala
  const model = await loadFile(file);
  const wrap = new THREE.Group();
  wrap.add(model);
  avatar.scene.add(wrap);

  // materials: textures in the right colour space, hair / brows / lashes with clean cut-out edges
  model.traverse((o) => {
    if (!o.isMesh) return;
    o.frustumCulled = false;
    for (const m of [].concat(o.material)) {
      if (!m) continue;
      if (m.map) m.map.colorSpace = THREE.SRGBColorSpace;
      if (m.transparent || m.alphaMap || /hair|brow|lash/i.test(`${o.name} ${m.name}`)) { m.alphaTest = 0.4; m.transparent = false; m.depthWrite = true; }
      if ("shininess" in m) m.shininess = Math.min(m.shininess ?? 30, 20);   // FBX skin can look plastic
      m.side = THREE.FrontSide;
    }
  });

  // find the bones
  const bones = {};
  model.traverse((o) => {
    if (!o.isBone && o.type !== "Bone" && !o.isObject3D) return;
    const n = norm(o.name);
    for (const [key, list] of Object.entries(NAMES)) {
      const rank = list.indexOf(n);
      if (rank >= 0 && (bones[key] === undefined || rank < bones[key].rank)) bones[key] = { o, rank };
    }
  });
  const B = Object.fromEntries(Object.entries(bones).map(([k, v]) => [k, v.o]));
  if (!B.head || !B.armL || !B.armR) {
    wrap.removeFromParent();
    console.warn("Lala avatar: the model has no recognisable skeleton (head and arms); keeping the blocky Lala.");
    return false;
  }

  const wpos = (o) => { wrap.updateMatrixWorld(true); return o.getWorldPosition(new THREE.Vector3()); };
  // stand him up (some exports are Z-up) and face him towards you (+Z)
  if (wpos(B.head).y < wpos(B.hips || B.legL || B.armL).y - 0.01) model.rotation.x -= Math.PI / 2;
  if (Math.abs(wpos(B.head).y - wpos(B.hips || B.legL).y) < Math.abs(wpos(B.head).z - wpos(B.hips || B.legL).z)) model.rotation.x += Math.PI;
  if (wpos(B.armL).x < wpos(B.armR).x) model.rotation.y += Math.PI;   // his left hand should be on your right
  // same height as the blocky Lala, feet on the floor, centred
  wrap.updateMatrixWorld(true);
  let box = new THREE.Box3().setFromObject(model);
  model.scale.multiplyScalar(HEIGHT / Math.max(0.01, box.max.y - box.min.y));
  wrap.updateMatrixWorld(true);
  box = new THREE.Box3().setFromObject(model);
  const c = box.getCenter(new THREE.Vector3());
  model.position.x -= c.x; model.position.z -= c.z; model.position.y -= box.min.y;
  wrap.updateMatrixWorld(true);

  // rest orientations in the character's own space; arms brought down from a T/A-pose to hang at his sides
  const wrapInv = () => wrap.getWorldQuaternion(new THREE.Quaternion()).invert();
  const ms = (o) => wrapInv().multiply(o.getWorldQuaternion(new THREE.Quaternion()));
  const rest = {};
  for (const [k, o] of Object.entries(B)) rest[k] = ms(o);
  for (const side of ["L", "R"]) {
    const arm = B["arm" + side], fore = B["fore" + side];
    if (!arm || !fore) continue;
    const inv = wrapInv();
    const dir = wpos(fore).sub(wpos(arm)).applyQuaternion(inv).normalize();
    const down = new THREE.Vector3(side === "L" ? 0.1 : -0.1, -1, 0).normalize();
    const A = new THREE.Quaternion().setFromUnitVectors(dir, down);
    for (const k of ["arm" + side, "fore" + side, "hand" + side]) if (rest[k]) rest[k] = A.clone().multiply(rest[k]);
  }

  // set a bone to (character-space rotation W) × (its rest orientation)
  const set = (k, W) => {
    const o = B[k];
    if (!o || !o.parent) return;
    const parentMs = ms(o.parent);
    o.quaternion.copy(parentMs.invert().multiply(W.clone().multiply(rest[k])));
    o.updateMatrixWorld(true);
  };

  const headTop = new THREE.Box3().setFromObject(model).max.y - wpos(B.head).y;
  avatar.body.visible = false;                   // hide the blocky Lala
  avatar.head = B.head;                          // floating props (?, !, Zzz, bubble) follow the real head
  avatar.propTop = headTop + 0.55;
  avatar.model = {
    file,
    apply(p, open = 0) {
      wrap.position.y = p.bodyY;
      wrap.rotation.y = p.bodyRotY;
      wrap.updateMatrixWorld(true);
      set("spine", Q(p.torsoX, 0, p.torsoZ));
      const headW = Q(p.headX + p.torsoX * 0.5, p.headY, p.headZ + p.torsoZ * 0.5);
      set("head", headW);
      for (const [side, sx, sz, ex, ez] of [["R", p.rShX, p.rShZ, p.rEl, p.rElZ], ["L", p.lShX, p.lShZ, p.lEl, p.lElZ]]) {
        const up = Q(sx, 0, sz), low = up.clone().multiply(Q(ex, 0, ez));
        set("arm" + side, up); set("fore" + side, low); set("hand" + side, low);
      }
      set("legR", Q(p.legR, 0, 0)); set("legL", Q(p.legL, 0, 0));
      set("jaw", headW.clone().multiply(Q(Math.min(1, open) * 0.32, 0, 0)));      // lip-sync: the jaw opens
      const look = headW.clone().multiply(Q(-p.pupilY * 0.25, p.pupilX * 0.35, 0));
      set("eyeL", look); set("eyeR", look);
    },
  };
  console.info(`Lala avatar: using static/avatar/${file}`, Object.keys(B).sort().join(", "));
  return true;
}
