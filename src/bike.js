// Bicycles: a detailed mountain bike (suspension fork, disc brakes, 1x drivetrain, riser bar, kickstand, bell),
// its animation (wheels roll, cranks turn only while you pedal and freewheel when you coast, the fork steers),
// and the rider's pose: the hips on the saddle, both feet solved onto the turning pedals and both hands onto the grips
// with two-bone IK measured from the rider's own skinned skeleton, so every body fits the bike.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { poseBody } from './people.js';

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const lerp = (a, b, t) => a + (b - a) * t;
const V = (x, y, z) => new THREE.Vector3(x, y, z);
const _mc = new Map();
function std(color, rough = 0.6, extra = {}) {
  const k = color + ':' + rough + JSON.stringify(extra);
  if (!_mc.has(k)) _mc.set(k, new THREE.MeshStandardMaterial({ color, roughness: rough, metalness: 0, ...extra }));
  return _mc.get(k);
}
function add(parent, geo, mat, x = 0, y = 0, z = 0) {
  const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); m.castShadow = true; m.receiveShadow = true; parent.add(m); return m;
}
const grp = (parent, x = 0, y = 0, z = 0) => { const g = new THREE.Group(); g.position.set(x, y, z); parent.add(g); return g; };
const UP = V(0, 1, 0);
function tube(parent, a, b, r, mat, r2 = r, seg = 12) {
  const d = b.clone().sub(a), L = d.length();
  const m = add(parent, new THREE.CylinderGeometry(r2, r, L, seg), mat, (a.x + b.x) / 2, (a.y + b.y) / 2, (a.z + b.z) / 2);
  m.quaternion.setFromUnitVectors(UP, d.normalize());
  return m;
}

// ---- geometry of the bike (metres; x left, y up, z forward; origin on the ground under the bottom bracket) ----
export const BIKE = {
  R: 0.345, // 27.5" wheel with a 2.3" tyre
  BB: V(0, 0.31, 0), RA: V(0, 0.345, -0.435), FA: V(0, 0.345, 0.63),
  HB: V(0, 0.66, 0.505), HT: V(0, 0.82, 0.46), ST: V(0, 0.79, -0.15),
  crank: 0.17, wheelbase: 1.065,
};
const SEAT_DIR = BIKE.ST.clone().sub(BIKE.BB).normalize();

const WHEEL_CACHE = {};
function wheelGeos() {
  if (WHEEL_CACHE.tire) return WHEEL_CACHE;
  const R = BIKE.R;
  WHEEL_CACHE.tire = new THREE.TorusGeometry(R - 0.029, 0.029, 12, 64).rotateY(Math.PI / 2);
  // knobs on the tread, merged into one mesh
  const knobs = [];
  for (let i = 0; i < 56; i++) {
    const a = (i / 56) * Math.PI * 2;
    for (const s of i % 2 ? [-0.014, 0.014] : [0]) {
      const g = new THREE.BoxGeometry(0.016, 0.012, 0.02);
      g.translate(s, R - 0.002, 0); g.rotateX(a); knobs.push(g);
    }
  }
  WHEEL_CACHE.knobs = mergeGeometries(knobs);
  WHEEL_CACHE.rim = new THREE.TorusGeometry(R - 0.058, 0.011, 6, 48).rotateY(Math.PI / 2);
  WHEEL_CACHE.rimBed = new THREE.CylinderGeometry(R - 0.052, R - 0.052, 0.022, 48, 1, true).rotateZ(Math.PI / 2);
  // 32 spokes, laced alternately to each hub flange
  const pts = [];
  for (let i = 0; i < 32; i++) {
    const a = (i / 32) * Math.PI * 2, side = i % 2 ? 1 : -1, ah = a + side * 0.35;
    pts.push(side * 0.028, Math.cos(ah) * 0.03, Math.sin(ah) * 0.03, side * 0.006, Math.cos(a) * (R - 0.062), Math.sin(a) * (R - 0.062));
  }
  const sg = new THREE.BufferGeometry(); sg.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
  WHEEL_CACHE.spokes = sg;
  WHEEL_CACHE.hub = new THREE.CylinderGeometry(0.022, 0.022, 0.1, 14).rotateZ(Math.PI / 2);
  WHEEL_CACHE.flange = new THREE.CylinderGeometry(0.034, 0.034, 0.006, 16).rotateZ(Math.PI / 2);
  WHEEL_CACHE.rotor = new THREE.RingGeometry(0.05, 0.08, 24).rotateY(Math.PI / 2);
  WHEEL_CACHE.valve = new THREE.CylinderGeometry(0.003, 0.003, 0.025, 6);
  return WHEEL_CACHE;
}
function wheel(parent, at, rotorSide) {
  const G = wheelGeos();
  const w = grp(parent, at.x, at.y, at.z), spin = grp(w);
  const rubber = std(0x1a1a1a, 0.92), alloy = std(0x2b2d31, 0.35, { metalness: 0.7 }), steel = std(0xc9ccd1, 0.25, { metalness: 0.95 });
  add(spin, G.tire, rubber); add(spin, G.knobs, rubber);
  add(spin, G.rim, alloy); add(spin, G.rimBed, alloy);
  const sp = new THREE.LineSegments(G.spokes, new THREE.LineBasicMaterial({ color: 0xb8bcc2 })); spin.add(sp);
  add(spin, G.hub, alloy);
  add(spin, G.flange, alloy, 0.028, 0, 0); add(spin, G.flange, alloy, -0.028, 0, 0);
  const rotor = add(spin, G.rotor, steel, rotorSide * 0.045, 0, 0); rotor.material = std(0xc9ccd1, 0.3, { metalness: 0.95, side: THREE.DoubleSide });
  add(spin, G.valve, steel, 0, BIKE.R - 0.07, 0);
  return { w, spin };
}

const FRAME_COLORS = [0xc8331f, 0x1f5fa8, 0x2e8b57, 0x1d1d1f, 0xe07a1f, 0xd8d4c8, 0x6a2c8a];
export function makeBike(seed = 1) {
  const B = BIKE;
  const paint = std(FRAME_COLORS[seed % FRAME_COLORS.length], 0.32, { metalness: 0.35 });
  const black = std(0x1d1e20, 0.5, { metalness: 0.3 }), alloy = std(0x2b2d31, 0.35, { metalness: 0.7 });
  const silver = std(0xc9ccd1, 0.22, { metalness: 0.95 }), rubber = std(0x161616, 0.9), gold = std(0xc9a24a, 0.3, { metalness: 0.9 });
  const root = new THREE.Group(); root.rotation.order = 'YXZ';
  const frame = grp(root);

  // ---- frame: tapered tubes, bent seat stays, chain stays, gussets ----
  const htTop = B.HT, htBot = B.HB;
  tube(frame, htBot.clone().add(V(0, -0.02, 0.005)), htTop.clone().add(V(0, 0.015, -0.004)), 0.027, paint, 0.023);
  tube(frame, B.BB.clone().add(V(0, 0.02, 0.02)), htBot.clone().add(V(0, 0.03, -0.01)), 0.026, paint, 0.022); // down tube
  tube(frame, B.ST.clone().add(V(0, -0.01, 0.003)), htTop.clone().add(V(0, -0.035, -0.01)), 0.019, paint, 0.018); // top tube
  tube(frame, B.BB, B.ST, 0.018, paint, 0.017); // seat tube
  add(frame, new THREE.CylinderGeometry(0.022, 0.022, 0.035, 14), paint, B.ST.x, B.ST.y, B.ST.z).quaternion.setFromUnitVectors(UP, SEAT_DIR); // seat clamp collar
  add(frame, new THREE.CylinderGeometry(0.024, 0.024, 0.085, 16).rotateZ(Math.PI / 2), black, B.BB.x, B.BB.y, B.BB.z); // bottom bracket shell
  for (const s of [-1, 1]) {
    const drop = B.RA.clone().add(V(s * 0.068, 0, 0));
    tube(frame, B.BB.clone().add(V(s * 0.03, -0.005, -0.03)), drop.clone().add(V(0, 0.005, 0.02)), 0.012, paint, 0.009); // chain stay
    tube(frame, B.ST.clone().add(V(s * 0.018, -0.04, 0.01)), drop.clone().add(V(0, 0.02, 0.005)), 0.0105, paint, 0.008); // seat stay
    add(frame, new THREE.BoxGeometry(0.008, 0.05, 0.035), black, drop.x, drop.y + 0.006, drop.z); // dropout
  }
  tube(frame, B.ST.clone().add(V(-0.018, -0.04, 0.01)), B.ST.clone().add(V(0.018, -0.04, 0.01)), 0.008, paint); // seat stay bridge
  // bottle cage and bottle on the down tube
  const dt = htBot.clone().sub(B.BB).normalize();
  const cageAt = B.BB.clone().addScaledVector(dt, 0.25).add(V(0, 0.045, -0.02));
  const bottle = add(frame, new THREE.CylinderGeometry(0.035, 0.035, 0.2, 14), std(0x3a8fd0, 0.35, { transparent: true, opacity: 0.85 }), cageAt.x, cageAt.y, cageAt.z);
  bottle.quaternion.setFromUnitVectors(UP, dt);
  add(bottle, new THREE.CylinderGeometry(0.02, 0.03, 0.03, 12), black, 0, 0.115, 0);
  // rear reflector and a small saddle bag
  add(frame, new THREE.BoxGeometry(0.05, 0.03, 0.01), std(0xd0201a, 0.3, { emissive: 0x400000 }), 0, 0.8, -0.2);

  // ---- wheels ----
  const rear = wheel(frame, B.RA, 1), front = { w: null, spin: null };
  // rear brake caliper, cassette, derailleur, chain (drive side is the rider's right, -x)
  add(frame, new THREE.BoxGeometry(0.02, 0.04, 0.05), black, 0.06, B.RA.y + 0.07, B.RA.z + 0.03);
  const cassette = grp(rear.spin, -0.05, 0, 0);
  for (let i = 0; i < 7; i++) add(cassette, new THREE.CylinderGeometry(0.025 + i * 0.0045, 0.025 + i * 0.0045, 0.0025, 20).rotateZ(Math.PI / 2), silver, i * 0.004, 0, 0);
  const der = grp(frame, -0.07, B.RA.y - 0.06, B.RA.z + 0.01);
  add(der, new THREE.BoxGeometry(0.014, 0.08, 0.03), black, 0, 0.01, 0);
  add(der, new THREE.CylinderGeometry(0.014, 0.014, 0.008, 10).rotateZ(Math.PI / 2), black, 0, -0.03, 0);
  const chainMat = std(0x4a4a4a, 0.5, { metalness: 0.7 });
  const ringR = 0.085, cogR = 0.05;
  tube(frame, V(-0.065, B.BB.y + ringR, B.BB.z), V(-0.065, B.RA.y + cogR, B.RA.z), 0.0045, chainMat, 0.0045, 5);
  tube(frame, V(-0.065, B.BB.y - ringR, B.BB.z), V(-0.07, B.RA.y - 0.07, B.RA.z + 0.01), 0.0045, chainMat, 0.0045, 5);

  // ---- cranks, chainring and pedals ----
  const crank = grp(frame, B.BB.x, B.BB.y, B.BB.z);
  const ring = add(crank, new THREE.TorusGeometry(ringR, 0.006, 6, 32).rotateY(Math.PI / 2), silver, -0.062, 0, 0);
  add(crank, new THREE.CylinderGeometry(ringR - 0.008, ringR - 0.008, 0.003, 32).rotateZ(Math.PI / 2), black, -0.06, 0, 0);
  void ring;
  const pedals = [], feet = [];
  for (const s of [-1, 1]) { // s=-1: right (drive side) pedal points up at crank angle 0
    const dir = s < 0 ? 1 : -1;
    const arm = add(crank, new THREE.BoxGeometry(0.016, B.crank + 0.02, 0.026), alloy, s * 0.07, dir * B.crank / 2, 0);
    void arm;
    const pg = grp(crank, s * 0.1, dir * B.crank, 0);
    add(pg, new THREE.CylinderGeometry(0.007, 0.007, 0.03, 8).rotateZ(Math.PI / 2), silver, -s * 0.012, 0, 0);
    const body = add(pg, new THREE.BoxGeometry(0.095, 0.014, 0.1), black, s * 0.04, 0, 0);
    for (const z of [-0.05, 0.05]) add(body, new THREE.BoxGeometry(0.095, 0.02, 0.006), black, 0, 0, z); // platform cage
    add(pg, new THREE.BoxGeometry(0.01, 0.008, 0.02), std(0xf0a020, 0.3, { emissive: 0x302000 }), s * 0.09, 0, 0.051); // reflector
    const foot = grp(pg, s * 0.035, 0.085, -0.07); // the ankle, with the ball of the foot on the pedal
    pedals.push(pg); feet.push(foot);
  }

  // ---- steering: head-tube axis, suspension fork, front wheel, stem, riser bar, grips, levers, bell, light ----
  const axis = B.HT.clone().sub(B.HB).normalize();
  const steer = grp(frame, B.HB.x, B.HB.y, B.HB.z); steer.quaternion.setFromUnitVectors(UP, axis);
  const qInv = steer.quaternion.clone().invert();
  const S = (p) => p.clone().sub(B.HB).applyQuaternion(qInv);
  const steerY = grp(steer);
  const crown = S(B.HB.clone().add(V(0, -0.045, 0.012)));
  add(steerY, new THREE.BoxGeometry(0.15, 0.035, 0.05), black, crown.x, crown.y, crown.z);
  const fa = S(B.FA);
  for (const s of [-1, 1]) {
    const top = crown.clone().add(V(s * 0.055, 0, 0)), bot = fa.clone().add(V(s * 0.058, 0.0, 0));
    const mid = top.clone().lerp(bot, 0.42);
    tube(steerY, top, mid, 0.0165, silver); // stanchions
    tube(steerY, mid.clone().add(V(0, 0.02, 0)), bot, 0.023, black, 0.02); // lowers
  }
  add(steerY, new THREE.BoxGeometry(0.14, 0.03, 0.04), black, fa.x, crown.y * 0.55 + fa.y * 0.45, fa.z - 0.01); // fork arch
  front.w = grp(steerY, fa.x, fa.y, fa.z);
  const fw = wheel(front.w, V(0, 0, 0), 1); front.spin = fw.spin;
  add(steerY, new THREE.BoxGeometry(0.02, 0.045, 0.05), black, 0.065, fa.y + 0.08, fa.z - 0.04); // front caliper
  // steerer, spacers, stem, riser bar
  const colTop = S(B.HT.clone().addScaledVector(axis, 0.11));
  tube(steerY, S(B.HT), colTop, 0.017, black);
  for (let i = 0; i < 6; i++) add(steerY, new THREE.CylinderGeometry(0.02, 0.02, 0.008, 14), i % 2 ? alloy : black, 0, S(B.HT).y + 0.012 + i * 0.012, S(B.HT).z);
  const clamp0 = colTop.clone().add(V(0, 0.035, 0.065)); // a short stem with a little rise
  tube(steerY, colTop, clamp0, 0.017, black, 0.016); // stem
  const bar = grp(steerY, clamp0.x, clamp0.y, clamp0.z);
  bar.quaternion.copy(qInv); // the bar is laid out level in frame axes
  const grips = [];
  const barPts = (s) => [V(0, 0, 0), V(s * 0.08, 0.004, 0), V(s * 0.16, 0.04, -0.012), V(s * 0.36, 0.06, -0.045)];
  for (const s of [-1, 1]) {
    const P = barPts(s);
    tube(bar, P[0], P[1], 0.0159, black); tube(bar, P[1], P[2], 0.0125, black); tube(bar, P[2], P[3], 0.011, black);
    const gripC = P[2].clone().lerp(P[3], 0.62);
    const g = add(bar, new THREE.CylinderGeometry(0.016, 0.016, 0.13, 12), rubber, gripC.x, gripC.y, gripC.z);
    g.quaternion.setFromUnitVectors(UP, P[3].clone().sub(P[2]).normalize());
    // brake lever
    const lv = grp(bar, P[2].x + s * 0.035, P[2].y + 0.02, P[2].z);
    add(lv, new THREE.BoxGeometry(0.03, 0.02, 0.03), black);
    const blade = add(lv, new THREE.BoxGeometry(0.1, 0.008, 0.014), silver, s * 0.05, -0.01, 0.035);
    blade.rotation.y = -s * 0.15;
    const hand = grp(bar, gripC.x, gripC.y, gripC.z); grips.push(hand); // hand target
  }
  // bell on the left of the bar, and a front light
  const bellG = grp(bar, 0.11, 0.025, 0.0);
  add(bellG, new THREE.SphereGeometry(0.022, 16, 8, 0, Math.PI * 2, 0, Math.PI / 2), gold);
  add(bellG, new THREE.BoxGeometry(0.012, 0.01, 0.025), silver, 0.012, 0.003, 0.025);
  const lamp = add(bar, new THREE.CylinderGeometry(0.018, 0.022, 0.05, 12).rotateX(Math.PI / 2), black, -0.04, -0.01, 0.025);
  add(lamp, new THREE.CircleGeometry(0.017, 16), std(0xfff6d0, 0.2, { emissive: 0xfff2c0, emissiveIntensity: 0.6 }), 0, 0, 0.026);

  // ---- saddle on an adjustable seat post ----
  const post = grp(frame, B.ST.x, B.ST.y, B.ST.z); post.quaternion.setFromUnitVectors(UP, SEAT_DIR);
  const postTube = add(post, new THREE.CylinderGeometry(0.0155, 0.0155, 1, 12), silver, 0, 0.5, 0);
  const saddle = grp(frame);
  const sad = new THREE.SphereGeometry(1, 20, 12); sad.scale(0.075, 0.03, 0.14);
  add(saddle, sad, std(0x151515, 0.55), 0, 0.03, -0.01);
  const nose = new THREE.SphereGeometry(1, 14, 10); nose.scale(0.03, 0.022, 0.08);
  add(saddle, nose, std(0x151515, 0.55), 0, 0.028, 0.11);
  add(saddle, new THREE.BoxGeometry(0.05, 0.012, 0.12), silver, 0, 0.0, 0.01); // rails
  add(saddle, new THREE.BoxGeometry(0.15, 0.006, 0.05), std(0xc8331f, 0.4), 0, 0.035, -0.11); // stripe at the back

  // ---- kickstand (left side, folds up along the chain stay) ----
  const stand = grp(frame, 0.045, B.BB.y - 0.02, -0.09);
  add(stand, new THREE.CylinderGeometry(0.008, 0.006, 0.33, 8), alloy, 0, -0.165, 0);
  add(stand, new THREE.BoxGeometry(0.03, 0.01, 0.04), rubber, 0, -0.33, 0);

  const b = { root, frame, steerY, front, rear, crank, pedals, feet, grips, stand, saddle, post, postTube, bellG,
    wheelA: 0, crankA: Math.PI / 2, steer: 0, parked: true, saddleS: 0.62 };
  setSaddle(b, 0.62);
  return b;
}
// slide the seat post: s is the distance from the bottom bracket along the seat tube
export function setSaddle(b, s) {
  b.saddleS = s;
  const out = s - BIKE.ST.distanceTo(BIKE.BB);
  b.postTube.scale.y = out + 0.12; b.postTube.position.y = (out + 0.12) / 2 - 0.12;
  const top = BIKE.BB.clone().addScaledVector(SEAT_DIR, s);
  b.saddle.position.copy(top).add(V(0, 0.012, -0.005));
}
// where the rider's hip joints sit: above the saddle's top
export function seatPoint(b) { return BIKE.BB.clone().addScaledVector(SEAT_DIR, b.saddleS).add(V(0, 0.15, -0.02)); }

export function animateBike(b, speed, dt, steer, crankRate) {
  b.wheelA += (speed / BIKE.R) * dt;
  b.front.spin.rotation.x = b.wheelA; b.rear.spin.rotation.x = b.wheelA;
  b.crankA += crankRate * dt;
  b.crank.rotation.x = b.crankA;
  for (const p of b.pedals) p.rotation.x = -b.crankA; // pedals stay level
  b.steer = steer; b.steerY.rotation.y = steer;
  const k = 1 - Math.exp(-dt * 8);
  b.stand.rotation.x = lerp(b.stand.rotation.x, b.parked ? 0.12 : -1.45, dt ? k : 1);
  b.stand.rotation.z = lerp(b.stand.rotation.z, b.parked ? 0.25 : 0, dt ? k : 1);
}

// ---------- the rider ----------
function boneW(sb, name, out) {
  const i = sb.t.order.findIndex((b) => b.name === name);
  return sb.bones[i].getWorldPosition(out);
}
// measure the rider: hip and shoulder joints in the rig's frames and the limb lengths (in rig units),
// from the skinned skeleton when there is one
function calibrate(p) {
  const all = [p.hips, p.spine, p.chest, p.neck, ...p.legs.flatMap((L) => [L.hip, L.knee, L.ankle]), ...p.arms.flatMap((A) => [A.sh, A.elbow, A.wrist])];
  const rot = all.map((o) => o.rotation.clone()); const hp = p.hips.position.clone();
  for (const o of all) o.rotation.set(0, 0, 0);
  p.root.updateMatrixWorld(true);
  const sc = p.root.scale.y;
  const c = { hip: [], sh: [], L1: 0.43, L2: 0.42, A1: 0.29, A2: 0.31 };
  if (p.sb) {
    poseBody(p.sb, p); p.root.updateMatrixWorld(true);
    for (let i = 0; i < 2; i++) {
      const s = p.sb.t.idx('l') === i ? 'l' : 'r';
      const th = boneW(p.sb, 'thigh_' + s, V()), ca = boneW(p.sb, 'calf_' + s, V()), ft = boneW(p.sb, 'foot_' + s, V());
      const ua = boneW(p.sb, 'upperarm_' + s, V()), la = boneW(p.sb, 'lowerarm_' + s, V()), ha = boneW(p.sb, 'hand_' + s, V());
      c.hip[i] = p.hips.worldToLocal(th.clone());
      c.sh[i] = p.chest.worldToLocal(ua.clone());
      if (i === 0) { c.L1 = th.distanceTo(ca) / sc; c.L2 = ca.distanceTo(ft) / sc; c.A1 = ua.distanceTo(la) / sc; c.A2 = la.distanceTo(ha) / sc + 0.075; }
    }
  } else {
    for (let i = 0; i < 2; i++) { c.hip[i] = p.legs[i].hip.position.clone(); c.sh[i] = p.arms[i].sh.position.clone(); }
  }
  all.forEach((o, i) => o.rotation.copy(rot[i])); p.hips.position.copy(hp);
  return c;
}
// two-bone IK in the joint's parent frame; limbs hang along -y at zero rotation, Euler XYZ (z splays, x swings)
function solve2(v, L1, L2, kneeForward) {
  const d = v.length() || 1e-6;
  const L = clamp(d, Math.abs(L1 - L2) + 1e-3, (L1 + L2) * 0.999);
  const g = Math.asin(clamp(v.x / d, -0.95, 0.95)), cg = Math.cos(g);
  const th = Math.atan2(-v.z / (d * cg), -v.y / (d * cg));
  const a = Math.acos(clamp((L1 * L1 + L * L - L2 * L2) / (2 * L1 * L), -1, 1));
  const bb = Math.acos(clamp((L2 * L2 + L * L - L1 * L1) / (2 * L2 * L), -1, 1));
  return kneeForward ? { x: th - a, z: g, bend: a + bb } : { x: th + a, z: g, bend: -(a + bb) };
}
// fit the bike to the rider: saddle height from the leg's length, like a real bike fit (a slight bend at the bottom)
export function fitRider(p, b) {
  p._rc = p._rc || calibrate(p);
  const c = p._rc, leg = (c.L1 + c.L2) * p.root.scale.y;
  const low = BIKE.BB.clone().add(V(0, -BIKE.crank + 0.085, -0.07));
  let lo = 0.4, hi = 0.9;
  for (let i = 0; i < 24; i++) {
    const s = (lo + hi) / 2;
    const hip = BIKE.BB.clone().addScaledVector(SEAT_DIR, s).add(V(0, 0.15, -0.02));
    if (hip.distanceTo(low) < leg * 0.94) lo = s; else hi = s;
  }
  setSaddle(b, lo);
}

const _t = new THREE.Vector3();
export function riderPose(p) {
  const b = p.ride; if (!b) return;
  const w = clamp(p.rideW ?? 1, 0, 1);
  const c = p._rc || (p._rc = calibrate(p));
  const sc = p.root.scale.y, eff = p.rideEffort || 0, cr = b.crankA, dn = p.rideDown || 0;
  b.root.updateMatrixWorld(true);
  // hips: the hip joints just above the saddle, pelvis tipped forward a little, rocking with the pedal strokes
  const seat = b.root.localToWorld(seatPoint(b).add(V(0, 0.06 * dn, -0.13 * dn)));
  p.hips.rotation.set(lerp(p.hips.rotation.x, 0.22, w), lerp(p.hips.rotation.y, 0, w), lerp(p.hips.rotation.z, Math.sin(cr) * 0.03 * (0.4 + eff), w));
  const hipMid = c.hip[0].clone().add(c.hip[1]).multiplyScalar(0.5).applyEuler(p.hips.rotation);
  p.root.updateMatrixWorld(true);
  const want = p.hips.parent.worldToLocal(seat.clone()).sub(hipMid);
  p.hips.position.lerp(want, w);
  // lean from the hips just enough to reach the bar with soft elbows; a bit more when working uphill
  const spineX0 = p.spine.rotation.x;
  p.chest.rotation.set(0, 0, 0); p.spine.rotation.set(0, 0, 0);
  p.root.updateMatrixWorld(true);
  const grip0 = b.grips[0].getWorldPosition(V());
  const reach = (c.A1 + c.A2) * sc * 0.88;
  let lo = 0.0, hi = 1.35;
  for (let i = 0; i < 14; i++) {
    const m = (lo + hi) / 2; p.spine.rotation.x = m; p.spine.updateMatrixWorld(true);
    if (p.chest.localToWorld(c.sh[0].clone()).distanceTo(grip0) > reach) lo = m; else hi = m;
  }
  const lean = hi + eff * 0.1 - dn * 0.12;
  p.spine.rotation.set(lerp(spineX0, lean, w), Math.sin(cr) * 0.035 * eff * w, 0);
  p.neck.rotation.set(lerp(p.neck.rotation.x, -lean * 0.85 + 0.05, w), lerp(p.neck.rotation.y, 0, w), 0);
  p.root.updateMatrixWorld(true);
  // feet on the pedals (pedals[0] and grips[0] are on the rider's right, -x)
  for (let i = 0; i < 2; i++) {
    const L = p.legs[i], pi = c.hip[i].x < 0 ? 0 : 1;
    b.feet[pi].getWorldPosition(_t);
    const r = solve2(p.hips.worldToLocal(_t.clone()).sub(c.hip[i]), c.L1, c.L2, true);
    L.hip.rotation.set(lerp(L.hip.rotation.x, r.x, w), 0, lerp(L.hip.rotation.z, r.z, w));
    L.knee.rotation.set(lerp(L.knee.rotation.x, r.bend, w), 0, 0);
    const ped = cr + (pi ? Math.PI : 0); // heel drops a little as the foot pushes down
    L.ankle.rotation.set(lerp(L.ankle.rotation.x, -(r.x + r.bend + p.hips.rotation.x) - 0.12 + Math.cos(ped) * 0.2, w), 0, 0);
  }
  // hands on the grips
  for (let i = 0; i < 2; i++) {
    const A = p.arms[i], gi = c.sh[i].x < 0 ? 0 : 1;
    b.grips[gi].getWorldPosition(_t);
    const r = solve2(p.chest.worldToLocal(_t.clone()).sub(c.sh[i]), c.A1, c.A2, false);
    A.sh.rotation.set(lerp(A.sh.rotation.x, r.x, w), 0, lerp(A.sh.rotation.z, r.z, w));
    A.elbow.rotation.set(lerp(A.elbow.rotation.x, r.bend, w), 0, 0);
    A.wrist.rotation.set(lerp(A.wrist.rotation.x, -0.3, w), 0, lerp(A.wrist.rotation.z, (c.sh[i].x < 0 ? 1 : -1) * 0.2, w));
    if (A.pole) A.pole.visible = false;
  }
  if (p.doko) p.doko.rotation.x = 0;
}
