// Jointed, textured people (trekkers, guide, porters, the teahouse family) and yaks, with procedural gaits.
import * as THREE from 'three';
import { pbr } from './textures.js';
import { clamp, lerp, mulberry32 } from './util.js';
import { hasPeople, makeBody, poseBody, template } from './people.js';

const _mc = new Map();
function std(color, rough = 0.6, extra = {}) {
  const k = color + ':' + rough + JSON.stringify(extra);
  if (!_mc.has(k)) _mc.set(k, new THREE.MeshStandardMaterial({ color, roughness: rough, metalness: 0, ...extra }));
  return _mc.get(k);
}
const skinMat = (c) => std(c, 0.52);
const cloth = (c) => pbr('fabric', c, { roughness: 0.85 });
const down = (c) => pbr('quilt', c, { roughness: 0.48, normalScale: 1.2 });

function addMesh(parent, geo, material, x = 0, y = 0, z = 0, sx = 1, sy = 1, sz = 1) {
  const m = new THREE.Mesh(geo, material);
  m.position.set(x, y, z); m.scale.set(sx, sy, sz);
  m.castShadow = true; m.receiveShadow = true;
  parent.add(m);
  return m;
}
const grp = (parent, x = 0, y = 0, z = 0) => { const g = new THREE.Group(); g.position.set(x, y, z); parent.add(g); return g; };

// Limb segment hanging down from its joint: capsule from y=0 to y=-len.
const _cap = new Map();
function limbGeo(r0, r1, len) {
  const k = [r0, r1, len].map((v) => v.toFixed(3)).join();
  if (_cap.has(k)) return _cap.get(k);
  const pts = [];
  const n = 10;
  for (let i = 0; i <= n; i++) { const a = -Math.PI / 2 + (i / n) * (Math.PI / 2); pts.push(new THREE.Vector2(Math.cos(a) * r1, -len + Math.sin(a) * r1 * 0.9 + r1 * 0.9)); }
  for (let i = 0; i <= 8; i++) { const t = i / 8; pts.push(new THREE.Vector2(lerp(r1, r0, t) * (1 + Math.sin(t * Math.PI) * 0.08), lerp(-len + r1 * 0.9, -r0 * 0.4, t))); }
  for (let i = 0; i <= n; i++) { const a = (i / n) * (Math.PI / 2); pts.push(new THREE.Vector2(Math.cos(a) * r0, -r0 * 0.4 + Math.sin(a) * r0)); }
  const g = new THREE.LatheGeometry(pts, 14);
  _cap.set(k, g);
  return g;
}
// Torso: a lathe profile (y from 0 up), flattened front-to-back.
function torsoGeo(waist, chest, shoulder, h) {
  const pts = [new THREE.Vector2(0.001, 0)];
  const prof = [[0, waist * 0.92], [0.12, waist], [0.4, (waist + chest) / 2], [0.68, chest], [0.86, shoulder], [0.96, shoulder * 0.72], [1, 0.07]];
  for (const [t, r] of prof) pts.push(new THREE.Vector2(r, t * h));
  pts.push(new THREE.Vector2(0.001, h));
  return new THREE.LatheGeometry(pts, 20);
}
function roundBox(w, h, d, r = 0.3, seg = 4) {
  const g = new THREE.BoxGeometry(w, h, d, seg, seg, seg), p = g.attributes.position, v = new THREE.Vector3();
  const hw = w / 2, hh = h / 2, hd = d / 2, m = Math.min(hw, hh, hd) * r * 2;
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i);
    const cx = clamp(v.x, -hw + m, hw - m), cy = clamp(v.y, -hh + m, hh - m), cz = clamp(v.z, -hd + m, hd - m);
    const dx = v.x - cx, dy = v.y - cy, dz = v.z - cz, l = Math.hypot(dx, dy, dz) || 1;
    p.setXYZ(i, cx + (dx / l) * m, cy + (dy / l) * m, cz + (dz / l) * m);
  }
  g.computeVertexNormals();
  return g;
}

function stripeTexture(colors, vertical = true) {
  const c = document.createElement('canvas'); c.width = 128; c.height = 128;
  const g = c.getContext('2d');
  const n = colors.length * 2;
  for (let i = 0; i < n; i++) {
    g.fillStyle = colors[i % colors.length];
    if (vertical) g.fillRect((i * 128) / n, 0, 128 / n + 1, 128); else g.fillRect(0, (i * 128) / n, 128, 128 / n + 1);
  }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
}
let _apron = null;
function apronMat() {
  if (!_apron) _apron = new THREE.MeshStandardMaterial({ map: stripeTexture(['#c0392b', '#1f5fa8', '#e2b33c', '#2e8b57', '#ece6d6', '#7d2d5d']), roughness: 0.85, side: THREE.DoubleSide });
  return _apron;
}

export function makePerson({
  jacket = 0xc8402e, jacketType = 'down', pants = 0x3a3f4a, skin = 0xc68a5e, hat = 'beanie', hatColor = 0x2b5fa8,
  pack = null, packColor = 0xe08a2a, load = null, poles = false, apron = false, hair = 0x16110d, female = false, boots = 0x4a3524,
  scale = 1, build = 1, gloves = null, seed = 1, procedural = false,
} = {}) {
  const rnd = mulberry32(seed);
  const skinned = hasPeople() && !procedural; // a real skinned body replaces the built-in one
  const trash = new THREE.Group();
  const BP = (g) => (skinned ? trash : g); // body parts go nowhere when the skinned body is used
  const root = new THREE.Group();
  const body = grp(root);
  body.scale.setScalar(scale);
  const jm = jacketType === 'down' ? down(jacket) : cloth(jacket);
  const pm = cloth(pants), sk = skinMat(skin);

  // ----- hips & legs -----
  const hips = grp(body, 0, 0.94, 0);
  addMesh(BP(hips), roundBox(0.32 * build, 0.2, 0.2, 0.45), pm, 0, 0.02, 0);
  const legs = [-1, 1].map((side) => {
    const hip = grp(hips, side * 0.092 * build, -0.02, 0);
    addMesh(BP(hip), limbGeo(0.082 * build, 0.06, 0.43), pm);
    const knee = grp(hip, 0, -0.43, 0);
    addMesh(BP(knee), limbGeo(0.06, 0.047, 0.42), pm);
    const ankle = grp(knee, 0, -0.42, 0);
    const bootG = roundBox(0.11, 0.1, 0.27, 0.4);
    addMesh(BP(ankle), bootG, std(boots, 0.75), 0, -0.035, 0.045);
    addMesh(BP(ankle), new THREE.BoxGeometry(0.115, 0.025, 0.28), std(0x1e1a17, 0.9), 0, -0.083, 0.045);
    addMesh(BP(ankle), limbGeo(0.058, 0.055, 0.09), std(boots, 0.75), 0, 0.06, 0);
    return { hip, knee, ankle };
  });

  // ----- torso -----
  const spine = grp(hips, 0, 0.08, 0);
  const chest = grp(spine, 0, 0.0, 0);
  const torso = addMesh(BP(chest), torsoGeo(0.135 * build, 0.165 * build, 0.17 * build, 0.56), jm, 0, 0, 0, 1, 1, 0.68);
  torso.position.y = -0.04;
  if (jacketType === 'down') {
    addMesh(BP(chest), limbGeo(0.075, 0.07, 0.07), jm, 0, 0.58, -0.005); // collar
    addMesh(BP(chest), new THREE.BoxGeometry(0.012, 0.44, 0.012), std(0x222222, 0.4, { metalness: 0.6 }), 0, 0.27, 0.115); // zip
  }
  if (apron) {
    const skirt = new THREE.CylinderGeometry(0.17, 0.28, 0.82, 18, 1, true);
    addMesh(hips, skirt, cloth(0x2a2226), 0, -0.36, 0, 1, 1, 0.8);
    const ap = new THREE.Mesh(new THREE.PlaneGeometry(0.34, 0.7, 1, 4), apronMat());
    ap.position.set(0, -0.32, 0.17); ap.rotation.x = -0.12; ap.castShadow = true; hips.add(ap);
  }

  // ----- head -----
  const neck = grp(chest, 0, 0.56, 0);
  addMesh(BP(neck), limbGeo(0.048, 0.05, 0.09), sk, 0, 0.09, 0);
  const head = grp(neck, 0, 0.1, 0.01);
  addMesh(BP(head), new THREE.SphereGeometry(0.1, 24, 18), sk, 0, 0.11, 0, 0.92, 1.12, 1.0);
  addMesh(BP(head), new THREE.SphereGeometry(0.06, 16, 10), sk, 0, 0.045, 0.035, 1.05, 0.7, 1.0); // jaw
  const nose = new THREE.ConeGeometry(0.017, 0.05, 8); nose.rotateX(Math.PI / 2 + 0.35);
  addMesh(BP(head), nose, sk, 0, 0.1, 0.1);
  for (const sx of [-1, 1]) {
    addMesh(BP(head), new THREE.SphereGeometry(0.016, 10, 8), std(0xf2efe8, 0.25), sx * 0.034, 0.125, 0.083);
    addMesh(BP(head), new THREE.SphereGeometry(0.0085, 8, 6), std(0x1a120c, 0.15), sx * 0.034, 0.125, 0.096);
    addMesh(BP(head), new THREE.BoxGeometry(0.035, 0.007, 0.01), std(hair, 0.9), sx * 0.035, 0.148, 0.093).rotation.z = -sx * 0.12;
    addMesh(BP(head), new THREE.SphereGeometry(0.022, 10, 8), sk, sx * 0.093, 0.105, -0.005, 0.5, 1, 0.8);
  }
  addMesh(BP(head), new THREE.BoxGeometry(0.04, 0.008, 0.01), std(0x8a4a3a, 0.5), 0, 0.055, 0.092); // mouth
  // hair
  const hairCap = new THREE.SphereGeometry(0.106, 22, 14, 0, Math.PI * 2, 0, Math.PI * 0.55);
  addMesh(BP(head), hairCap, std(hair, 0.7), 0, 0.12, -0.012, 0.95, 1.12, 1.03).rotation.x = -0.35;
  if (female) {
    const braid = new THREE.CylinderGeometry(0.022, 0.012, 0.45, 8); braid.translate(0, -0.22, 0);
    addMesh(BP(head), braid, std(hair, 0.7), 0, 0.06, -0.09).rotation.x = 0.2;
    for (const sx of [-1, 1]) { // locks of hair framing the face
      const lock = new THREE.CapsuleGeometry(0.026, 0.1, 4, 8);
      addMesh(BP(head), lock, std(hair, 0.7), sx * 0.088, 0.06, 0.03, 1, 1, 1.3).rotation.z = sx * 0.12;
    }
  }
  if (hat === 'beanie') {
    const hm = cloth(hatColor);
    addMesh(head, new THREE.SphereGeometry(0.112, 22, 12, 0, Math.PI * 2, 0, Math.PI * 0.5), hm, 0, 0.13, -0.005, 0.96, 1.15, 1.04);
    addMesh(head, new THREE.CylinderGeometry(0.113, 0.113, 0.045, 22), hm, 0, 0.145, -0.005, 0.97, 1, 1.05);
    addMesh(head, new THREE.SphereGeometry(0.035, 12, 10), cloth(0xeeeeee), 0, 0.265, -0.01);
  } else if (hat === 'cap') {
    const hm = cloth(hatColor);
    addMesh(head, new THREE.SphereGeometry(0.11, 22, 12, 0, Math.PI * 2, 0, Math.PI * 0.5), hm, 0, 0.14, -0.005, 0.97, 0.95, 1.04);
    const brim = new THREE.CylinderGeometry(0.085, 0.085, 0.012, 18, 1, false, -Math.PI / 2, Math.PI); brim.scale(1, 1, 1.4);
    addMesh(head, brim, hm, 0, 0.145, 0.06).rotation.x = 0.12;
  } else if (hat === 'sun') {
    const hm = cloth(hatColor);
    addMesh(head, new THREE.CylinderGeometry(0.1, 0.11, 0.09, 22), hm, 0, 0.19, -0.005);
    addMesh(head, new THREE.CylinderGeometry(0.19, 0.19, 0.01, 26), hm, 0, 0.15, -0.005);
  }

  // ----- arms -----
  const arms = [-1, 1].map((side) => {
    const sh = grp(chest, side * 0.185 * build, 0.5, -0.01);
    sh.rotation.z = side * 0.08;
    addMesh(BP(sh), new THREE.SphereGeometry(0.068, 14, 10), jm, 0, -0.01, 0);
    addMesh(BP(sh), limbGeo(0.062, 0.05, 0.29), jm);
    const elbow = grp(sh, 0, -0.29, 0);
    addMesh(BP(elbow), limbGeo(0.05, 0.044, 0.25), jm);
    const wrist = grp(elbow, 0, -0.25, 0);
    addMesh(BP(wrist), roundBox(0.05, 0.1, 0.08, 0.45), gloves !== null ? std(gloves, 0.8) : sk, 0, -0.05, 0.005);
    addMesh(BP(wrist), new THREE.SphereGeometry(0.02, 8, 6), gloves !== null ? std(gloves, 0.8) : sk, side * -0.025, -0.045, 0.035); // thumb
    let pole = null;
    if (poles) {
      pole = grp(wrist, 0, -0.06, 0.02);
      addMesh(pole, new THREE.CylinderGeometry(0.011, 0.008, 1.15, 6).translate(0, -0.5, 0), std(0x3b4048, 0.35, { metalness: 0.8 }));
      addMesh(pole, new THREE.CylinderGeometry(0.02, 0.02, 0.12, 8), std(0x111111, 0.8), 0, 0.02, 0);
      addMesh(pole, new THREE.CylinderGeometry(0.03, 0.03, 0.008, 10), std(0x111111, 0.8), 0, -0.98, 0);
    }
    return { sh, elbow, wrist, pole };
  });

  // ----- loads -----
  let doko = null, packG = null; const straps = [];
  if (pack === 'big' || pack === 'day') {
    const big = pack === 'big';
    const pmat = cloth(packColor);
    const P = grp(chest, 0, big ? 0.3 : 0.32, -0.13); packG = P;
    const w = big ? 0.36 : 0.28, h = big ? 0.62 : 0.4, d = big ? 0.24 : 0.14;
    addMesh(P, roundBox(w, h, d, 0.4), pmat, 0, 0, -d / 2);
    addMesh(P, roundBox(w * 0.92, 0.12, d * 1.05, 0.45), cloth(0x30343a), 0, h / 2 + 0.02, -d / 2); // lid
    addMesh(P, roundBox(w * 0.7, h * 0.4, 0.05, 0.4), pmat, 0, -h * 0.12, -d - 0.02); // front pocket
    if (big) {
      const mat2 = new THREE.CylinderGeometry(0.075, 0.075, 0.42, 14); mat2.rotateZ(Math.PI / 2);
      addMesh(P, mat2, cloth(0x3d6b4b), 0, -h / 2 - 0.05, -d / 2);
      addMesh(P, new THREE.CylinderGeometry(0.035, 0.035, 0.2, 12), std(0x4e8ccf, 0.3), w / 2 + 0.03, -0.1, -d / 2);
      addMesh(hips, roundBox(0.34, 0.08, 0.24, 0.4), cloth(0x2a2d33), 0, 0.06, -0.02); // hip belt
    }
    for (const sx of [-1, 1]) {
      const strap = addMesh(chest, new THREE.BoxGeometry(0.045, 0.36, 0.02), cloth(0x26292e), sx * 0.08, 0.36, 0.1);
      strap.rotation.x = -0.2; straps.push(strap);
    }
  } else if (pack === 'doko') {
    const D = grp(chest, 0, 0.12, -0.2);
    const bask = new THREE.CylinderGeometry(0.33, 0.19, 0.82, 20, 4, true);
    const bm = pbr('basket', 0xffffff, { side: THREE.DoubleSide });
    addMesh(D, bask, bm, 0, 0.2, -0.15).rotation.x = 0.12;
    addMesh(D, new THREE.TorusGeometry(0.33, 0.02, 6, 24).rotateX(Math.PI / 2), bm, 0, 0.6, -0.1);
    // what the porter carries: up the valley everything goes on someone's back
    const kind = load || ['mixed', 'boxes', 'plywood', 'gas', 'sacks', 'duffels', 'mixed', 'boxes'][Math.abs(seed | 0) % 8];
    const card = std(0xb08a5a, 0.95), tape = std(0xd8cfb8, 0.8);
    if (kind === 'mixed') {
      const duf = new THREE.CylinderGeometry(0.16, 0.16, 0.6, 14); duf.rotateZ(Math.PI / 2);
      addMesh(D, duf, cloth(0x2a5fa0), 0, 0.72, -0.14);
      addMesh(D, roundBox(0.46, 0.34, 0.38, 0.15), card, 0, 1.0, -0.16);
      addMesh(D, roundBox(0.3, 0.28, 0.3, 0.3), cloth(0xd0612f), 0.02, 1.3, -0.14);
    } else if (kind === 'boxes') { // cartons of drinks and noodles stacked high above the head
      const cols = [0xb08a5a, 0xc23b28, 0xb08a5a, 0x2a6fdb, 0xb08a5a, 0xe0b23a];
      for (let i = 0; i < 5; i++) {
        const bx = addMesh(D, roundBox(0.5, 0.22, 0.36, 0.08), i % 2 ? card : std(cols[(i + seed) % cols.length], 0.85), (i % 2 ? 0.02 : -0.02), 0.72 + i * 0.23, -0.15);
        addMesh(bx, new THREE.BoxGeometry(0.51, 0.03, 0.06), tape, 0, 0, 0);
      }
    } else if (kind === 'plywood') { // long planks for a new lodge, tied upright
      const wood = std(0xc9a06a, 0.85);
      for (let i = 0; i < 4; i++) addMesh(D, new THREE.BoxGeometry(0.62, 1.7, 0.025), wood, 0, 1.15, -0.06 - i * 0.04);
      addMesh(D, new THREE.TorusGeometry(0.34, 0.015, 5, 16).rotateX(Math.PI / 2), cloth(0x7a5a3a), 0, 0.9, -0.12);
    } else if (kind === 'gas') { // cooking gas cylinders for the teahouses
      const red = std(0xb8261c, 0.45, { metalness: 0.4 });
      for (const [x, y] of [[-0.13, 0.82], [0.13, 0.82], [0, 1.24]]) {
        addMesh(D, new THREE.CylinderGeometry(0.13, 0.13, 0.42, 16), red, x, y, -0.15);
        addMesh(D, new THREE.CylinderGeometry(0.04, 0.05, 0.08, 10), std(0x8a8a8a, 0.4, { metalness: 0.8 }), x, y + 0.25, -0.15);
      }
    } else if (kind === 'sacks') { // rice and flour sacks
      for (let i = 0; i < 3; i++) addMesh(D, new THREE.SphereGeometry(0.24, 14, 10), cloth(i === 1 ? 0xe8e2d0 : 0xd9cfb4), (i - 1) * 0.04, 0.78 + i * 0.27, -0.15, 1.25, 0.6, 0.9);
    } else if (kind === 'wood') { // firewood bundles for home
      const bark = std(0x6b4a30, 0.95);
      for (let i = 0; i < 9; i++) { const st = addMesh(D, new THREE.CylinderGeometry(0.035, 0.04, 1.0, 6), bark, ((i % 3) - 1) * 0.09, 1.0, -0.08 - ((i / 3) | 0) * 0.08); st.rotation.z = ((i % 3) - 1) * 0.08; }
    } else { // trekkers' duffel bags, two or three of them
      const cs = [0xc23b28, 0x2a5fa0, 0xe0b23a, 0x2e8b57];
      for (let i = 0; i < 3; i++) { const g = new THREE.CylinderGeometry(0.17, 0.17, 0.62, 14); g.rotateZ(Math.PI / 2); addMesh(D, g, cloth(cs[(i + seed) % 4]), 0, 0.74 + i * 0.3, -0.14); }
    }
    // namlo: the strap that runs from the basket over the forehead
    const nam = new THREE.TorusGeometry(0.105, 0.012, 6, 24, Math.PI); nam.rotateY(Math.PI / 2); nam.rotateX(Math.PI / 2);
    addMesh(head, nam, cloth(0x7a5a3a), 0, 0.16, 0.0).rotation.x = -0.1;
    doko = D;
  }

  // ----- the skinned body, dressed, with the invisible rig lined up on its joints -----
  let sb = null;
  if (skinned) {
    const who = female ? 'she' : 'he', t = template(who);
    const isDown = jacketType === 'down', off = isDown ? 0.032 : 0.014;
    sb = makeBody(who, { jacket: jm, jacketOff: off, puff: isDown ? 0.14 : 0, pants: pm, hairColor: hair, boots: std(boots, 0.75), gloves: gloves !== null ? std(gloves, 0.8) : null, hideHair: hat === 'beanie' });
    body.add(sb.root);
    const CH = 1.02; // the rig's chest joint height at rest
    for (const side of ['l', 'r']) {
      const A = arms[t.idx(side)];
      const up = t.joint('upperarm_' + side), lo = t.joint('lowerarm_' + side), ha = t.joint('hand_' + side);
      A.sh.position.set(up.x, up.y - CH, up.z);
      A.elbow.position.set(0, -up.distanceTo(lo), 0);
      A.wrist.position.set(0, -lo.distanceTo(ha), 0);
    }
    const nk = t.joint('neck_01');
    neck.position.set(nk.x, nk.y - CH, nk.z);
    const k = (t.headR / 0.1) * 0.94;
    head.scale.setScalar(k);
    head.position.set(t.headC.x - nk.x, t.headC.y - 0.11 * k - nk.y, t.headC.z - nk.z);
    const shY = t.joint('upperarm_l').y - CH;
    if (packG) { packG.position.y = shY - 0.21; packG.position.z = t.backZ - off - 0.02; }
    for (const st of straps) { st.position.y = shY - 0.1; st.position.z = t.frontZ + off + 0.004; st.scale.set(0.75, 0.7, 0.8); st.rotation.x = -0.32; }
    if (doko) doko.position.z = t.backZ - off - 0.09;
  }

  return {
    root, body, hips, spine, chest, neck, head, legs, arms, doko, pack: packG, packY: packG ? packG.position.y : 0, sb, hipY: 0.94,
    poles, porter: pack === 'doko', phase: rnd() * 6.28, idle: rnd() * 10, look: 0, lookT: 0,
  };
}

// Procedural walk / run / idle. speed in m/s; climb = vertical speed; tired 0..1; turn = yaw rate (rad/s).
// The gait is driven by one phase: each leg swings, plants the heel, rolls to the toe and pushes off;
// the hips drop on each footfall and sway over the standing leg; arms and chest counter-rotate.
export function animatePerson(p, speed, dt, climb = 0, tired = 0, turn = 0) {
  // take off last frame's greeting bow first, so it never piles up frame after frame
  p.neck.rotation.x -= p.bowN || 0; p.spine.rotation.x -= p.bowS || 0;
  if (p.idleK) for (let i = 0; i < 2; i++) { const L = p.legs[i], o = p.idleK[i]; L.knee.rotation.x -= o * 0.18; L.hip.rotation.x += o * 0.08; L.ankle.rotation.x += o * 0.1; }
  const k = 1 - Math.exp(-dt * 12), kSlow = 1 - Math.exp(-dt * 5);
  p.spd = lerp(p.spd ?? 0, speed, 1 - Math.exp(-dt * 8)); // eased speed: no snapping between idle and walk
  const v = p.spd;
  const run = clamp((v - 3.6) / 1.5, 0, 1);
  const a = clamp(v / 2.6, 0, 1.2);
  const cad = v > 0.05 ? lerp(1.75, 1.45, run) + v * lerp(1.45, 1.25, run) : 0; // steps get longer as well as quicker
  p.phase += dt * cad;
  p.idle += dt;
  const ph = p.phase, s = Math.sin(ph), c = Math.cos(ph);
  const up = clamp(climb, -1.5, 1.5);
  const stride = lerp(0.42, 0.78, run) * Math.min(a, 1.05) * (1 - Math.max(0, up) * 0.15);
  for (let i = 0; i < 2; i++) {
    const L = p.legs[i], sg = i === 0 ? 1 : -1;
    const sp = s * sg, cp = c * sg;          // sp > 0: leg forward; cp > 0: leg swinging forward
    const swing = Math.max(0, cp);           // 0 while the foot is planted
    const hip = -sp * stride - Math.max(0, up) * 0.3 * a + Math.max(0, -up) * 0.08 * a;
    // knee: small bend on heel strike, big tuck mid-swing, extra bend climbing steps
    const knee = 0.05 + a * (0.12 * Math.max(0, sp) + swing ** 1.4 * lerp(0.95, 1.75, run)) + Math.max(0, up) * 0.35 * a + Math.max(0, -up) * 0.15 * a;
    // ankle: heel strike (toe up) → flat → toe-off (heel up) → toe up in swing
    const roll = (sp > 0 ? -0.22 * sp : 0.35 * (-sp) ** 2) * a - swing * 0.2 * a;
    L.hip.rotation.x = lerp(L.hip.rotation.x, hip, k);
    L.knee.rotation.x = lerp(L.knee.rotation.x, knee, k);
    L.ankle.rotation.x = lerp(L.ankle.rotation.x, -(hip + knee) + roll + Math.max(0, up) * 0.2 * a, k);
    L.hip.rotation.z = lerp(L.hip.rotation.z, sg * -0.03 * a, k);
  }
  const poleW = p.poles ? 1 : 0;
  for (let i = 0; i < 2; i++) {
    const A = p.arms[i], sg = i === 0 ? -1 : 1;
    const sw = s * sg;
    const base = p.porter ? -0.55 : lerp(0.06, -0.22, poleW * Math.min(a, 1)) - run * 0.15;
    const swingAmt = lerp(0.38, 0.8, run) * Math.min(a, 1.1) * (p.porter ? 0.25 : 1) * (poleW ? 0.8 : 1);
    // arms lag the legs slightly, which reads as weight
    const lagS = Math.sin(ph - 0.25) * sg;
    A.sh.rotation.x = lerp(A.sh.rotation.x, base - lagS * swingAmt, k);
    A.sh.rotation.z = lerp(A.sh.rotation.z, sg * (0.08 + run * 0.06 + (1 - a) * 0.02), kSlow);
    const elbow = p.porter ? -1.5 : -(0.18 + lerp(0.12, 1.2, run) * a + poleW * 0.4 * Math.min(a, 1) + Math.max(0, sw) * 0.35 * a);
    A.elbow.rotation.x = lerp(A.elbow.rotation.x, elbow, k);
    A.wrist.rotation.x = lerp(A.wrist.rotation.x, -0.1 - Math.max(0, sw) * 0.15 * a, k);
    if (A.pole) A.pole.rotation.x = lerp(A.pole.rotation.x, 0.95 - A.sh.rotation.x - A.elbow.rotation.x * 0.75 + sw * 0.25 * a, k);
  }
  // hips: lowest just after each heel strike (twice per cycle), sway over the standing leg
  const bob = (Math.cos(ph * 2) * 0.5 + 0.5);
  const drop = lerp(0.03, 0.07, run) * Math.min(a, 1);
  const breath = Math.sin(p.idle * lerp(1.6, 3.2, tired)) * (0.012 + tired * 0.02);
  const shift = Math.sin(p.idle * 0.35) * (1 - Math.min(a, 1)); // idle weight shift from foot to foot
  p.hips.position.y = (p.hipY ?? 0.94) - bob * drop - run * 0.05 - Math.max(0, up) * 0.03 * a + (1 - a) * breath * 0.15;
  p.hips.position.x = lerp(p.hips.position.x, s * 0.025 * Math.min(a, 1) * (1 - run * 0.6) + shift * 0.03, k);
  p.hips.rotation.y = lerp(p.hips.rotation.y, s * 0.11 * Math.min(a, 1), k);
  p.hips.rotation.z = lerp(p.hips.rotation.z, -s * 0.05 * Math.min(a, 1) + shift * 0.04, k);
  if (a < 0.2) { // idle: relaxed stance with one knee softly bent
    for (let i = 0; i < 2; i++) {
      const L = p.legs[i], w = (1 - a / 0.2) * (i === 0 ? Math.max(0, shift) : Math.max(0, -shift));
      L.knee.rotation.x += w * 0.18; L.hip.rotation.x -= w * 0.08; L.ankle.rotation.x -= w * 0.1;
      (p.idleK ||= [0, 0])[i] = w;
    }
  } else if (p.idleK) p.idleK[0] = p.idleK[1] = 0;
  // spine: lean forward with speed, slope, tiredness and load; bank into turns
  const lean = 0.05 * Math.min(a, 1) + run * 0.2 + Math.max(0, up) * 0.14 - Math.max(0, -up) * 0.05 + tired * 0.14 + (p.porter ? 0.32 : 0);
  p.spine.rotation.x = lerp(p.spine.rotation.x, lean + bob * 0.02 * a, kSlow);
  p.spine.rotation.z = lerp(p.spine.rotation.z, clamp(-turn * 0.06 * Math.min(a, 1), -0.18, 0.18), kSlow);
  p.body.rotation.z = lerp(p.body.rotation.z ?? 0, clamp(-turn * 0.04 * a, -0.12, 0.12), kSlow);
  p.chest.rotation.y = lerp(p.chest.rotation.y, -s * 0.15 * Math.min(a, 1), k);
  p.chest.rotation.x = lerp(p.chest.rotation.x, breath * 0.5, kSlow);
  p.chest.scale.set(1 + breath * 0.5, 1 + breath * 0.25, 1 + breath);
  if (p.doko) p.doko.rotation.x = lerp(p.doko.rotation.x, -bob * 0.04 * a, k);
  if (p.pack) p.pack.position.y = p.packY - bob * 0.012 * a + (1 - bob) * 0.004 * a; // the pack lags each step
  // head: stays level (counters the chest), looks around when idle, toward the turn when walking
  p.lookT -= dt;
  if (p.lookT < 0) { p.lookT = 2 + Math.random() * 4; p.look = a > 0.3 ? 0 : (Math.random() - 0.5) * 1.3; p.lookUp = a > 0.3 ? 0 : (Math.random() - 0.4) * 0.35; }
  p.neck.rotation.y = lerp(p.neck.rotation.y, p.look + s * 0.15 * Math.min(a, 1) * 0.6 + clamp(turn * 0.12, -0.4, 0.4), 1 - Math.exp(-dt * 3));
  p.neck.rotation.x = lerp(p.neck.rotation.x, -lean * 0.75 - (p.lookUp || 0) + (p.porter ? -0.15 : 0) - bob * 0.015 * a, kSlow);
  // meeting someone: turn the head to them, and greet with palms together at the chest (namaste) and a small bow
  if (p.lookYaw != null) p.neck.rotation.y = lerp(p.neck.rotation.y, clamp(p.lookYaw, -1.1, 1.1), 1 - Math.exp(-dt * 6));
  p.gW = lerp(p.gW ?? 0, p.gesture ? 1 : 0, 1 - Math.exp(-dt * 6));
  // the pose was solved against the rig: palms flat together in front of the sternum, fingers up, elbows a little out
  const w = p.gW > 0.01 && !p.porter ? p.gW : 0;
  for (let i = 0; i < 2; i++) {
    const A = p.arms[i], sg = i === 0 ? -1 : 1;
    // twist (y) and wrist side-bend (z) belong only to the greeting, so they ease back to zero afterwards
    A.sh.rotation.y = -sg * 1.206 * w;
    A.wrist.rotation.y = -sg * 0.427 * w;
    A.wrist.rotation.z = sg * 1.065 * w;
    if (!w) continue;
    A.sh.rotation.x = lerp(A.sh.rotation.x, -0.55, w);
    A.sh.rotation.z = lerp(A.sh.rotation.z, sg * 0.143, w);
    A.elbow.rotation.x = lerp(A.elbow.rotation.x, -0.962, w);
    A.wrist.rotation.x = lerp(A.wrist.rotation.x, -0.802, w);
    if (A.pole) A.pole.rotation.x = lerp(A.pole.rotation.x, 1.6, w); // poles hang down from the wrist straps
  }
  // a small bow of the head and upper body with the namaste
  p.bowN = p.gW > 0.01 ? 0.28 * p.gW : 0; p.bowS = p.gW > 0.01 ? 0.12 * p.gW : 0;
  p.neck.rotation.x += p.bowN; p.spine.rotation.x += p.bowS;
  // sitting on a bench, a stone or a chautara: thighs forward, shins down to the ground (or dangling), hands on the knees
  p.sitW = lerp(p.sitW ?? 0, p.sit ? 1 : 0, 1 - Math.exp(-dt * 4));
  p.hips.position.z = -0.06 * p.sitW; // bottom back on the seat
  if (p.sitW > 0.002) {
    const w = p.sitW, h = p.sitH ?? 0.5, shin = 0.42, foot = 0.08;
    p.hips.position.y = lerp(p.hips.position.y, h, w);
    p.hips.position.x = lerp(p.hips.position.x, 0, w);
    p.hips.rotation.y = lerp(p.hips.rotation.y, 0, w); p.hips.rotation.z = lerp(p.hips.rotation.z, 0, w);
    // shin angle: straight down if the seat is high, tucked back under it if low
    const back = Math.acos(clamp((h - 0.02 - foot) / shin, -1, 1));
    const breathe = Math.sin(p.idle * 1.1) * 0.02;
    for (let i = 0; i < 2; i++) {
      const L = p.legs[i], sg = i === 0 ? -1 : 1;
      const hip = -1.45 + (i ? 0.06 : -0.04), knee = 1.45 + Math.min(back, 0.7) + (i ? -0.05 : 0.08);
      L.hip.rotation.x = lerp(L.hip.rotation.x, hip, w);
      L.hip.rotation.z = lerp(L.hip.rotation.z, sg * -0.1, w);
      L.knee.rotation.x = lerp(L.knee.rotation.x, knee, w);
      L.ankle.rotation.x = lerp(L.ankle.rotation.x, -(hip + knee) + (h > shin + foot + 0.04 ? 0.35 : 0), w);
      const A = p.arms[i];
      A.sh.rotation.x = lerp(A.sh.rotation.x, -0.42, w);
      A.sh.rotation.y = lerp(A.sh.rotation.y, 0, w);
      A.sh.rotation.z = lerp(A.sh.rotation.z, sg * 0.18, w);
      A.elbow.rotation.x = lerp(A.elbow.rotation.x, -0.75, w);
      A.wrist.rotation.x = lerp(A.wrist.rotation.x, -0.15, w);
      A.wrist.rotation.y = lerp(A.wrist.rotation.y, 0, w); A.wrist.rotation.z = lerp(A.wrist.rotation.z, 0, w);
      if (A.pole) A.pole.rotation.x = lerp(A.pole.rotation.x, 1.2, w);
    }
    p.spine.rotation.x = lerp(p.spine.rotation.x, 0.2 + breathe, w);
    p.spine.rotation.z = lerp(p.spine.rotation.z, 0, w);
    p.chest.rotation.y = lerp(p.chest.rotation.y, 0, w);
    p.neck.rotation.x = lerp(p.neck.rotation.x, -0.15 - (p.lookUp || 0) * 0.5, w);
    if (p.doko) p.doko.rotation.x = 0;
  }
  p.rideW = lerp(p.rideW ?? 0, p.ride ? 1 : 0, 1 - Math.exp(-dt * 7));
  if (p.ride && p.rideHook) p.rideHook(p);
  if (p.sb) poseBody(p.sb, p);
}

// ---------- yaks ----------
function yakSkirt(rnd) {
  const g = new THREE.CylinderGeometry(0.5, 0.6, 0.62, 30, 4, true);
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const y = p.getY(i);
    if (y < -0.2) { const a = Math.atan2(p.getZ(i), p.getX(i)); p.setY(i, y - (Math.sin(a * 29) * 0.5 + 0.5) * 0.1 - rnd() * 0.05); }
  }
  g.computeVertexNormals();
  return g;
}
export function makeYak({ color = 0x1c1714, patch = null, load = true, seed = 1 } = {}) {
  const rnd = mulberry32(seed);
  const fur = pbr('fur', color, { roughness: 0.95, side: THREE.DoubleSide });
  const root = new THREE.Group();
  const body = grp(root, 0, 1.08, 0);
  addMesh(body, new THREE.SphereGeometry(0.5, 28, 20), fur, 0, 0, 0, 0.95, 0.95, 2.05);
  addMesh(body, new THREE.SphereGeometry(0.42, 20, 14), fur, 0, 0.22, 0.48, 0.9, 0.9, 1.1); // hump
  addMesh(body, yakSkirt(rnd), fur, 0, -0.42, 0, 1, 1, 1.9);
  if (patch !== null) addMesh(body, new THREE.SphereGeometry(0.5, 20, 14), pbr('fur', patch, { roughness: 0.95 }), 0.04, 0.05, -0.25, 0.9, 0.85, 0.9);
  // head
  const neck = grp(body, 0, 0.1, 0.92);
  addMesh(neck, new THREE.SphereGeometry(0.3, 18, 12), fur, 0, -0.05, 0.05, 0.9, 1, 1.1);
  const head = grp(neck, 0, -0.12, 0.3);
  addMesh(head, new THREE.SphereGeometry(0.22, 18, 14), fur, 0, 0, 0.05, 0.95, 1, 1.25);
  addMesh(head, new THREE.SphereGeometry(0.14, 16, 12), std(0x2a2422, 0.7), 0, -0.1, 0.27, 1, 0.8, 1.05); // muzzle
  for (const sx of [-1, 1]) {
    addMesh(head, new THREE.SphereGeometry(0.025, 8, 6), std(0x0a0808, 0.1), sx * 0.13, 0.04, 0.2);
    addMesh(head, new THREE.SphereGeometry(0.02, 6, 6), std(0x0a0808, 0.6), sx * 0.05, -0.12, 0.39); // nostril
    const ear = addMesh(head, new THREE.SphereGeometry(0.07, 10, 8), fur, sx * 0.21, 0.06, -0.02, 1, 0.45, 0.6);
    ear.rotation.z = sx * 0.4;
    // a red tassel on the ear, as herders decorate them
    addMesh(head, new THREE.SphereGeometry(0.05, 10, 8), cloth(0xc0262f), sx * 0.27, 0.0, -0.02, 1, 1.4, 1);
    // horn: a curved tube sweeping out, up and forward
    const curve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(sx * 0.14, 0.14, 0.0), new THREE.Vector3(sx * 0.3, 0.2, -0.02),
      new THREE.Vector3(sx * 0.4, 0.36, 0.06), new THREE.Vector3(sx * 0.34, 0.5, 0.16),
    ]);
    const hg = new THREE.TubeGeometry(curve, 14, 0.04, 8, false), hp = hg.attributes.position;
    for (let i = 0; i < hp.count; i++) { /* taper */ const t = Math.floor(i / 9) / 14; const cx = curve.getPoint(t); hp.setXYZ(i, lerp(cx.x, hp.getX(i), 1 - t * 0.75), lerp(cx.y, hp.getY(i), 1 - t * 0.75), lerp(cx.z, hp.getZ(i), 1 - t * 0.75)); }
    hg.computeVertexNormals();
    addMesh(head, hg, std(0xd8cdb4, 0.4));
  }
  // bell
  addMesh(neck, new THREE.CylinderGeometry(0.05, 0.08, 0.12, 12), std(0xb08a3a, 0.3, { metalness: 0.9 }), 0, -0.38, 0.12);
  addMesh(neck, new THREE.TorusGeometry(0.27, 0.025, 6, 20), cloth(0x8a2a2a), 0, -0.22, 0.05).rotation.x = Math.PI / 2 + 0.5;
  // legs: shoulder/hip joint → knee → hoof
  const legs = [[-0.27, 0.62], [0.27, 0.62], [-0.27, -0.7], [0.27, -0.7]].map(([x, z]) => {
    const top = grp(body, x, -0.2, z);
    addMesh(top, limbGeo(0.13, 0.085, 0.5), fur);
    const knee = grp(top, 0, -0.5, 0);
    addMesh(knee, limbGeo(0.075, 0.06, 0.36), fur);
    addMesh(knee, roundBox(0.12, 0.08, 0.15, 0.4), std(0x151210, 0.6), 0, -0.4, 0.02);
    return { top, knee };
  });
  // tail
  const tail = grp(body, 0, 0.15, -1.0);
  addMesh(tail, limbGeo(0.05, 0.13, 0.75), fur, 0, 0, 0).rotation.x = 0.15;
  // load: wooden saddle with two bags lashed on
  if (load) {
    const L = grp(body, 0, 0.45, -0.05);
    addMesh(L, new THREE.BoxGeometry(0.3, 0.08, 0.9), pbr('wood', 0x8a6a48), 0, 0, 0);
    for (const sx of [-1, 1]) {
      const bagC = [0x2c6e9e, 0xb5462b, 0x3a7a3e, 0x7a5c99, 0xd09a2a][(rnd() * 5) | 0];
      addMesh(L, roundBox(0.32, 0.52, 0.72, 0.35), cloth(bagC), sx * 0.52, -0.22, 0);
      addMesh(L, new THREE.BoxGeometry(0.34, 0.025, 0.74), cloth(0xd8cfb8), sx * 0.52, -0.08, 0);
    }
    if (rnd() < 0.6) addMesh(L, roundBox(0.5, 0.3, 0.55, 0.3), std(0xa8805a, 0.95), 0, 0.2, 0);
  }
  return { root, body, neck, head, legs, tail, phase: rnd() * 6.28 };
}

export function animateYak(y, speed, dt, t) {
  const k = 1 - Math.exp(-dt * 8), a = clamp(speed / 1.1, 0, 1);
  y.phase += dt * speed * 3.4;
  const off = [0.5, 0, 0.75, 0.25]; // lateral-sequence walk: LH, LF, RH, RF
  y.legs.forEach((L, i) => {
    const ph = y.phase + off[i] * Math.PI * 2, s = Math.sin(ph), c = Math.cos(ph);
    L.top.rotation.x = lerp(L.top.rotation.x, -s * 0.35 * a, k);
    L.knee.rotation.x = lerp(L.knee.rotation.x, (i < 2 ? 1 : -1) * Math.max(0, c) * 0.6 * a, k);
  });
  y.body.position.y = (y.bodyY ?? 1.08) + Math.sin(y.phase * 2) * 0.02 * a;
  y.body.rotation.z = Math.sin(y.phase) * 0.03 * a;
  y.neck.rotation.x = lerp(y.neck.rotation.x, 0.25 + Math.sin(y.phase * 2) * 0.05 * a + (1 - a) * Math.sin(t * 0.5) * 0.15, k);
  y.neck.rotation.y = Math.sin(t * 0.37 + y.phase) * 0.12 * (1 - a * 0.6);
  y.tail.rotation.z = Math.sin(t * 2.1 + y.phase) * 0.25;
  if (y.graze) y.neck.rotation.x = lerp(0.25, 1.05 + Math.sin(t * 1.7 + y.phase) * 0.06, y.graze); // head down to the grass
}

// ---------- village dogs ----------
// Thick-coated mountain mongrels with a curled tail: they sleep in the sun, wander the lanes and tag along with trekkers.
const DOG_COATS = [[0xb07a45, 0xe8d2b0], [0x2a221d, 0xb3824e], [0x1c1816, null], [0xd9c7a6, null], [0x7a5a3e, 0xd8c2a0], [0x9a6a3a, null]];
export function makeDog(seed = 1) {
  const rnd = mulberry32(seed * 7 + 3);
  const [c, c2] = DOG_COATS[seed % DOG_COATS.length];
  const fur = pbr('fur', c, { roughness: 0.95 }), fur2 = c2 !== null ? pbr('fur', c2, { roughness: 0.95 }) : fur;
  const k = 0.85 + rnd() * 0.3; // size
  const root = new THREE.Group();
  const body = grp(root, 0, 0.44 * k, 0);
  addMesh(body, new THREE.SphereGeometry(0.17 * k, 18, 12), fur, 0, 0, 0, 1, 1, 2.2);
  addMesh(body, new THREE.SphereGeometry(0.16 * k, 16, 12), fur2, 0, -0.03 * k, 0.18 * k, 1.05, 1.08, 1.0); // chest ruff
  const neck = grp(body, 0, 0.08 * k, 0.32 * k);
  addMesh(neck, new THREE.SphereGeometry(0.11 * k, 14, 10), fur, 0, 0.04 * k, 0.03 * k, 1, 1.15, 1.1);
  const head = grp(neck, 0, 0.13 * k, 0.08 * k);
  addMesh(head, new THREE.SphereGeometry(0.1 * k, 16, 12), fur, 0, 0, 0, 1, 0.95, 1.05);
  addMesh(head, new THREE.CylinderGeometry(0.04 * k, 0.055 * k, 0.13 * k, 12).rotateX(Math.PI / 2), fur2, 0, -0.03 * k, 0.12 * k); // muzzle
  addMesh(head, new THREE.SphereGeometry(0.022 * k, 8, 6), std(0x0d0b0a, 0.3), 0, -0.02 * k, 0.19 * k); // nose
  for (const sx of [-1, 1]) {
    addMesh(head, new THREE.SphereGeometry(0.014 * k, 8, 6), std(0x0a0807, 0.15), sx * 0.045 * k, 0.025 * k, 0.085 * k); // eye
    const ear = addMesh(head, new THREE.ConeGeometry(0.035 * k, 0.08 * k, 8), fur, sx * 0.06 * k, 0.09 * k, -0.01 * k);
    ear.rotation.z = -sx * 0.35; ear.rotation.x = rnd() < 0.5 ? 0 : 0.9; // pricked or floppy
  }
  const legs = [[-0.08, 0.24], [0.08, 0.24], [-0.08, -0.26], [0.08, -0.26]].map(([x, z], i) => {
    const top = grp(body, x * k, -0.04 * k, z * k);
    addMesh(top, limbGeo(0.045 * k, 0.032 * k, 0.2 * k), i < 2 ? fur2 : fur);
    const knee = grp(top, 0, -0.2 * k, 0);
    addMesh(knee, limbGeo(0.03 * k, 0.026 * k, 0.2 * k), i < 2 ? fur2 : fur);
    addMesh(knee, new THREE.SphereGeometry(0.03 * k, 8, 6), fur2, 0, -0.2 * k, 0.015 * k, 1, 0.6, 1.4); // paw
    return { top, knee };
  });
  // tail curled up over the back
  const tail = grp(body, 0, 0.08 * k, -0.34 * k);
  const tc = new THREE.CatmullRomCurve3([new THREE.Vector3(0, 0, 0), new THREE.Vector3(0, 0.12, -0.06), new THREE.Vector3(0.02, 0.2, 0.04), new THREE.Vector3(0.05, 0.15, 0.13)].map((v) => v.multiplyScalar(k)));
  addMesh(tail, new THREE.TubeGeometry(tc, 12, 0.035 * k, 8, false), fur2);
  return { root, body, neck, head, legs, tail, k, phase: rnd() * 6.28, lie: 0 };
}

// speed in m/s; lie 0..1 blends into lying down curled up; alert lifts the head
export function animateDog(d, speed, dt, t, lie = 0, alert = 0) {
  const kk = 1 - Math.exp(-dt * 8), a = clamp(speed / 1.2, 0, 1.6);
  d.lie = lerp(d.lie, lie, 1 - Math.exp(-dt * 3));
  d.phase += dt * (1.5 + speed * 5.5);
  const off = [0.5, 0, 0, 0.5]; // trot: diagonal pairs move together
  d.legs.forEach((L, i) => {
    const ph = d.phase + off[i] * Math.PI * 2, s = Math.sin(ph), c = Math.cos(ph);
    const front = i < 2;
    const walkTop = -s * 0.5 * Math.min(a, 1.2), walkKnee = (front ? -1 : 1) * Math.max(0, c) * 0.7 * Math.min(a, 1);
    const lieTop = front ? -1.45 : 1.35, lieKnee = front ? 0.2 : -2.3; // front legs stretched forward, hind legs folded
    L.top.rotation.x = lerp(lerp(L.top.rotation.x, walkTop, kk), lieTop, d.lie);
    L.knee.rotation.x = lerp(lerp(L.knee.rotation.x, walkKnee, kk), lieKnee, d.lie);
  });
  const k = d.k, breathe = Math.sin(t * (2 + a)) * 0.008 * k;
  d.body.position.y = lerp(0.44 * k + Math.abs(Math.sin(d.phase)) * 0.025 * a * k, 0.15 * k, d.lie) + breathe;
  d.body.rotation.z = lerp(Math.sin(d.phase) * 0.04 * a, 0.25, d.lie); // lying on one side a little
  const look = Math.sin(t * 0.4 + d.phase) * 0.5 * (1 - a * 0.5);
  d.neck.rotation.x = lerp(lerp(d.neck.rotation.x, 0.2 * a - alert * 0.35, kk), 0.55 - alert * 0.5, d.lie);
  d.neck.rotation.y = lerp(d.neck.rotation.y, (d.lookYaw ?? look) * (1 - d.lie * 0.6), 1 - Math.exp(-dt * 4));
  d.tail.rotation.z = Math.sin(t * (alert > 0.5 ? 14 : 3) + d.phase) * (alert > 0.5 ? 0.45 : 0.15) * (1 - d.lie);
  d.tail.rotation.x = lerp(0, 0.9, d.lie);
}

// ---------- village cows ----------
// Small hill cattle: same skeleton as the yaks (so they share their walk), with a short coat, a little hump and short horns.
const COW_COATS = [[0x6b3f24, null], [0x2a2320, 0xe9e3d8], [0x8a5a34, 0xe6dccb], [0xd8cdb8, null], [0x3a2a20, null]];
export function makeCow(seed = 1) {
  const rnd = mulberry32(seed * 13 + 5);
  const [c, patch] = COW_COATS[seed % COW_COATS.length];
  const hide = pbr('fur', c, { roughness: 0.8 }), dark = std(0x231c18, 0.6);
  const root = new THREE.Group();
  const body = grp(root, 0, 0.92, 0);
  addMesh(body, new THREE.SphereGeometry(0.42, 26, 18), hide, 0, 0, 0, 0.88, 0.92, 1.95);
  addMesh(body, new THREE.SphereGeometry(0.22, 16, 12), hide, 0, 0.26, 0.5, 1, 0.8, 1.1); // hump
  if (patch !== null) addMesh(body, new THREE.SphereGeometry(0.42, 18, 12), pbr('fur', patch, { roughness: 0.8 }), 0.05, -0.02, -0.2, 0.84, 0.86, 0.95);
  addMesh(body, new THREE.SphereGeometry(0.1, 12, 8), std(0xd8a8a0, 0.7), 0, -0.36, -0.35, 1, 0.7, 1.2); // udder
  const neck = grp(body, 0, 0.1, 0.78);
  addMesh(neck, new THREE.SphereGeometry(0.22, 16, 12), hide, 0, -0.03, 0.05, 0.85, 1, 1.15);
  addMesh(neck, new THREE.SphereGeometry(0.16, 12, 8), hide, 0, -0.24, 0.04, 0.6, 1, 0.9); // dewlap
  const head = grp(neck, 0, -0.08, 0.26);
  addMesh(head, new THREE.SphereGeometry(0.17, 16, 12), hide, 0, 0, 0.05, 0.85, 0.95, 1.4);
  addMesh(head, new THREE.SphereGeometry(0.11, 14, 10), std(0x3a2c26, 0.6), 0, -0.07, 0.26, 1, 0.8, 0.9); // muzzle
  for (const sx of [-1, 1]) {
    addMesh(head, new THREE.SphereGeometry(0.02, 8, 6), std(0x0a0808, 0.15), sx * 0.11, 0.05, 0.13);
    const ear = addMesh(head, new THREE.SphereGeometry(0.06, 10, 8), hide, sx * 0.17, 0.05, -0.02, 1.4, 0.45, 0.7); ear.rotation.z = sx * 0.3;
    const horn = addMesh(head, new THREE.ConeGeometry(0.025, 0.14, 8), std(0xd6cab0, 0.4), sx * 0.1, 0.16, -0.02);
    horn.rotation.z = -sx * (0.5 + rnd() * 0.3);
  }
  const legs = [[-0.2, 0.52], [0.2, 0.52], [-0.2, -0.6], [0.2, -0.6]].map(([x, z]) => {
    const top = grp(body, x, -0.18, z);
    addMesh(top, limbGeo(0.1, 0.065, 0.4), hide);
    const knee = grp(top, 0, -0.4, 0);
    addMesh(knee, limbGeo(0.055, 0.045, 0.32), hide);
    addMesh(knee, roundBox(0.09, 0.07, 0.11, 0.4), dark, 0, -0.35, 0.015);
    return { top, knee };
  });
  const tail = grp(body, 0, 0.18, -0.86);
  addMesh(tail, limbGeo(0.025, 0.02, 0.65), hide, 0, 0, 0).rotation.x = 0.1;
  addMesh(tail, new THREE.SphereGeometry(0.05, 8, 6), dark, 0, -0.66, 0.06, 1, 1.8, 1);
  return { root, body, neck, head, legs, tail, phase: rnd() * 6.28, bodyY: 0.92, graze: 0 };
}

// ---------- chickens ----------
const HEN = [0xa0522d, 0xf2eee4, 0x2a2422, 0xc98a3a, 0x7a4a2a];
export function makeChicken(seed = 1) {
  const rnd = mulberry32(seed * 31 + 7);
  const feathers = std(HEN[seed % HEN.length], 0.85), red = std(0xc0262f, 0.6), beak = std(0xe0a83a, 0.5), leg = std(0xd9a441, 0.6);
  const root = new THREE.Group();
  const body = grp(root, 0, 0.2, 0);
  addMesh(body, new THREE.SphereGeometry(0.1, 14, 10), feathers, 0, 0, 0, 0.85, 0.85, 1.15);
  const tail = addMesh(body, new THREE.ConeGeometry(0.06, 0.14, 8), feathers, 0, 0.07, -0.11); tail.rotation.x = -0.7;
  const wings = [-1, 1].map((sx) => { const w = grp(body, sx * 0.07, 0.02, 0); addMesh(w, new THREE.SphereGeometry(0.06, 10, 8), feathers, sx * 0.01, 0, -0.01, 0.35, 0.8, 1.3); return w; });
  const neck = grp(body, 0, 0.06, 0.08);
  addMesh(neck, new THREE.SphereGeometry(0.045, 10, 8), feathers, 0, 0.04, 0.01, 1, 1.4, 1);
  const head = grp(neck, 0, 0.1, 0.02);
  addMesh(head, new THREE.SphereGeometry(0.04, 12, 10), feathers);
  addMesh(head, new THREE.BoxGeometry(0.012, 0.035, 0.05), red, 0, 0.045, 0); // comb
  addMesh(head, new THREE.SphereGeometry(0.012, 6, 6), red, 0, -0.035, 0.03, 1, 1.5, 1); // wattle
  addMesh(head, new THREE.ConeGeometry(0.012, 0.035, 6).rotateX(Math.PI / 2), beak, 0, -0.005, 0.05);
  for (const sx of [-1, 1]) addMesh(head, new THREE.SphereGeometry(0.007, 6, 4), std(0x0a0808, 0.2), sx * 0.032, 0.01, 0.022);
  const legs = [-1, 1].map((sx) => { const l = grp(body, sx * 0.035, -0.06, 0.01); addMesh(l, new THREE.CylinderGeometry(0.007, 0.007, 0.14, 5).translate(0, -0.07, 0), leg); return l; });
  return { root, body, neck, head, wings, legs, phase: rnd() * 6.28, peck: 0, flap: 0 };
}
export function animateChicken(c, speed, dt, t, pecking = false) {
  c.phase += dt * (3 + speed * 18);
  const a = clamp(speed / 1.5, 0, 1.5);
  c.legs.forEach((l, i) => { l.rotation.x = Math.sin(c.phase + i * Math.PI) * 0.7 * Math.min(a, 1); });
  c.body.position.y = 0.2 + Math.abs(Math.sin(c.phase)) * 0.015 * a;
  // pecking: quick dips of the head to the ground; walking: the head bobs back and forth
  c.peck = lerp(c.peck, pecking ? 1 : 0, 1 - Math.exp(-dt * 6));
  const dip = Math.max(0, Math.sin(t * 9 + c.phase)) ** 3;
  c.neck.rotation.x = lerp(Math.sin(c.phase * 2) * 0.15 * a, 1.2 * dip + 0.3, c.peck);
  c.body.rotation.x = c.peck * 0.35 * dip;
  c.flap = Math.max(0, c.flap - dt);
  const f = c.flap > 0 ? Math.sin(t * 40) * 0.9 : 0;
  c.wings[0].rotation.z = -f - 0.05; c.wings[1].rotation.z = f + 0.05;
}
