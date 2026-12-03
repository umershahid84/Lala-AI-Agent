// Shared low-poly models for Agent Lala's 3D views (Lalaville and the real map):
// blocky people, cars, and Lala himself (blue hoodie, orange cap, shades). All built from boxes.
import * as THREE from "three";

// deterministic "random" per name, so each building always looks the same
export function hash(str) { let h = 2166136261; for (const c of String(str)) { h ^= c.charCodeAt(0); h = Math.imul(h, 16777619); } return (h >>> 0) / 4294967295; }
export function rng(seed) { let s = Math.floor(hash(seed) * 2 ** 31) || 1; return () => ((s = Math.imul(s ^ (s >>> 15), 2246822507) ^ Math.imul(s ^ (s >>> 13), 3266489909)) >>> 0) / 4294967295; }

export const COLORS = {
  brick: [0x6e2f26, 0x7d3a2c, 0x5a2a22, 0x6a4a3a, 0x4a3a35, 0x3d4656, 0x6b5844],
  asphalt: 0x2a2a31, sidewalk: 0x55565e, curb: 0x6c6d75, grass: 0x2f5a34, lane: 0xd9b44a, white: 0xd8d8d8,
  window: 0xffcf73, windowOff: 0x1b2130, roof: 0x2b2b30,
  lala: { hoodie: 0x2f9bff, pants: 0x1f2a44, cap: 0xff8c1a, skin: 0xe0ac80, shoes: 0xf2f2f2, car: 0x1e88e5 },
  skins: [0xe0ac80, 0xc68a5e, 0x8d5a3b, 0xf1c9a5, 0x6b4430], hair: [0x2b1d14, 0x4a3426, 0x111111, 0x8a6a3a, 0x6b6b6b],
};

export function makePerson({ shirt, pants, skin, hair, lala = false }) {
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

export function makeCar(v, lala = false) {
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
