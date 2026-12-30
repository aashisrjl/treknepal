// The Dudh Koshi valley from Lukla to Namche Bazaar, built from real data (src/mapdata.js): the land is the
// real elevation model and the rivers, the trail, its bridges and the villages come from OpenStreetMap, all at
// 1/3 scale in every axis, so slopes keep their real steepness. North is -z, east is +x.
import * as THREE from 'three';
import { clamp, lerp, smoothstep, fbm } from './util.js';
import { MAP } from './mapdata.js';

export const X0 = MAP.near.x0, X1 = MAP.near.x1, Z0 = MAP.near.z0, Z1 = MAP.near.z1, CELL = 4;
export const NX = (X1 - X0) / CELL, NZ = (Z1 - Z0) / CELL;
const BC = MAP.near.step, BNX = (X1 - X0) / BC, BNZ = (Z1 - Z0) / BC;

// World y ↔ altitude in metres.
export const ALT0 = 2560, ALT_SCALE = MAP.proj.scale;
export const toAlt = (y) => ALT0 + y * ALT_SCALE;
export const toY = (alt) => (alt - ALT0) / ALT_SCALE;
export const fmtAlt = (y) => Math.round(toAlt(y)).toLocaleString('en-US') + ' m';

// ---------- the elevation model ----------
const dem = Float32Array.from(MAP.nearAlt, toY);
function demAt(x, z) {
  const fx = clamp((x - X0) / BC, 0, BNX - 1e-4), fz = clamp((z - Z0) / BC, 0, BNZ - 1e-4);
  const i = Math.floor(fx), j = Math.floor(fz), tx = fx - i, tz = fz - j, W = BNX + 1, k = j * W + i;
  return lerp(lerp(dem[k], dem[k + 1], tx), lerp(dem[k + W], dem[k + W + 1], tx), tz);
}

// Nearest point on a set of segments, through a coarse grid of cells (segments padded by `pad`).
function segIndex(segs, cell, pad) {
  const map = new Map(), key = (cx, cz) => (cx + 4096) * 8192 + (cz + 4096);
  segs.forEach((s, k) => {
    const x0 = Math.floor((Math.min(s.ax, s.bx) - pad) / cell), x1 = Math.floor((Math.max(s.ax, s.bx) + pad) / cell);
    const z0 = Math.floor((Math.min(s.az, s.bz) - pad) / cell), z1 = Math.floor((Math.max(s.az, s.bz) + pad) / cell);
    for (let cx = x0; cx <= x1; cx++) for (let cz = z0; cz <= z1; cz++) { const q = key(cx, cz); let l = map.get(q); if (!l) map.set(q, (l = [])); l.push(k); }
  });
  return (x, z) => {
    const list = map.get(key(Math.floor(x / cell), Math.floor(z / cell)));
    if (!list) return null;
    let best = 1e18, bs = null, bt = 0;
    for (const k of list) {
      const s = segs[k], abx = s.bx - s.ax, abz = s.bz - s.az, l2 = abx * abx + abz * abz || 1;
      let t = ((x - s.ax) * abx + (z - s.az) * abz) / l2;
      t = t < 0 ? 0 : t > 1 ? 1 : t;
      const dx = x - (s.ax + abx * t), dz = z - (s.az + abz * t), d2 = dx * dx + dz * dz;
      if (d2 < best) { best = d2; bs = s; bt = t; }
    }
    return { d: Math.sqrt(best), s: bs, t: bt };
  };
}

// ---------- rivers ----------
export const RIVERS = MAP.rivers.map((r) => ({ name: r.name, w: r.width * 0.6, flow: 1, pts: r.pts.map(([x, z, a]) => ({ x, z, y: toY(a) })) }));
const riverSegs = [];
for (const r of RIVERS) {
  let s = 0;
  r.pts.forEach((p, i) => { if (i) s += Math.hypot(p.x - r.pts[i - 1].x, p.z - r.pts[i - 1].z); p.s = s; });
  for (let i = 0; i < r.pts.length - 1; i++) { const a = r.pts[i], b = r.pts[i + 1]; riverSegs.push({ ax: a.x, az: a.z, ay: a.y, bx: b.x, bz: b.z, by: b.y, w: r.w, river: r }); }
}
const riverIdx = segIndex(riverSegs, 32, 160);
function riverNearest(x, z) {
  const n = riverIdx(x, z);
  if (!n) return { d: 1e3, y: -1e3, w: 5, river: null };
  return { d: n.d, y: lerp(n.s.ay, n.s.by, n.t), w: n.s.w, river: n.s.river };
}
const dudh = RIVERS.find((r) => r.name === 'Dudh Koshi');
function dudhAtZ(z) { let best = dudh.pts[0]; for (const p of dudh.pts) if (Math.abs(p.z - z) < Math.abs(best.z - z)) best = p; return best; }
export const riverNearestName = (x, z) => riverNearest(x, z).river?.name;
export const riverX = (z) => dudhAtZ(z).x; // rough helpers for scenery that only needs "somewhere over the valley"
export const riverY = (z) => dudhAtZ(z).y;

// ---------- the raw trail from the map, and which of its bridges cross a river ----------
const RAW = MAP.trail.map(([x, z]) => ({ x, z }));
const RAW_BRIDGES = MAP.bridges.map((b) => {
  const a = RAW[b.i0], c = RAW[b.i1], len = Math.hypot(c.x - a.x, c.z - a.z);
  const r = riverNearest((a.x + c.x) / 2, (a.z + c.z) / 2);
  return { ...b, a, c, len, r };
}).filter((b) => b.len >= 6 && b.r.d < b.r.w + 12);
const onRawBridge = (i) => RAW_BRIDGES.some((b) => i >= b.i0 && i < b.i1);
const guideSegs = [];
for (let i = 0; i < RAW.length - 1; i++) if (!onRawBridge(i)) guideSegs.push({ ax: RAW[i].x, az: RAW[i].z, bx: RAW[i + 1].x, bz: RAW[i + 1].z });
const guideIdx = segIndex(guideSegs, 32, 70);
const distGuide = (x, z) => { const n = guideIdx(x, z); return n ? n.d : 1e3; };

// ---------- landmarks ----------
const P = MAP.places;
const placeAt = (nm) => ({ x: P[nm].x, z: P[nm].z, h: demAt(P[nm].x, P[nm].z) });
export const LUKLA = { x: RAW[0].x, z: RAW[0].z, h: demAt(RAW[0].x, RAW[0].z) };
export const PHAKDING = placeAt('Phakding');
export const BENKAR = placeAt('Benkar');
export const MONJO = placeAt('Monjo');
export const JORSALE = placeAt('Jorsale');
const last = RAW[RAW.length - 1];
export const NAMCHE = { x: last.x, z: last.z, h: demAt(last.x, last.z) };
// Lukla's runway: real position, length and slope; kept at its real width so the planes still fit.
export const AIRSTRIP = (() => {
  const a = MAP.runway.a, b = MAP.runway.b, len = Math.hypot(b[0] - a[0], b[1] - a[1]);
  const ux = (b[0] - a[0]) / len, uz = (b[1] - a[1]) / len;
  return { x: (a[0] + b[0]) / 2, z: (a[1] + b[1]) / 2, rot: Math.atan2(ux, uz), ux, uz, hw: 12, hd: len / 2, h0: toY(a[2]), h1: toY(b[2]) };
})();
export function airstripLocal(x, z) {
  const A = AIRSTRIP, dx = x - A.x, dz = z - A.z, c = Math.cos(A.rot), s = Math.sin(A.rot);
  return { lx: dx * c - dz * s, lz: dx * s + dz * c };
}
export function inAirstrip(x, z, pad = 0) {
  const q = airstripLocal(x, z);
  return Math.abs(q.lx) < AIRSTRIP.hw + pad && Math.abs(q.lz) < AIRSTRIP.hd + pad;
}

// ---------- height ----------
function baseNC(x, z) { // real elevation plus small-scale relief the model is too coarse to have
  const nf = lerp(0.15, 1, smoothstep(6, 60, distGuide(x, z)));
  const n2 = fbm(x * 0.03 - 40.0, z * 0.03 + 13.0, 3) - 0.5, n3 = fbm(x * 0.11 + 7.0, z * 0.11, 2) - 0.5;
  return demAt(x, z) + (n2 * 3.2 + n3 * 1.1) * nf;
}
const carve = (h, d, ry, w) => lerp(ry - 2.6, h, smoothstep(w * 0.8, w + 12, d));
function keepTrailDry(h, x, z, rd, ry, w) { // where the trail runs along a bank, keep it above the water
  if (rd > w + 16) return h;
  const k = 1 - smoothstep(3, 8, distGuide(x, z));
  return k > 0 ? lerp(h, Math.max(h, ry + 2.2), k) : h;
}

const VILLAGE_PADS = [
  { x: LUKLA.x, z: LUKLA.z, r: 30, f: 30, h: LUKLA.h },
  { x: PHAKDING.x, z: PHAKDING.z, r: 16, f: 20, h: PHAKDING.h },
  { x: BENKAR.x, z: BENKAR.z, r: 12, f: 18, h: BENKAR.h },
  { x: MONJO.x, z: MONJO.z, r: 14, f: 18, h: MONJO.h },
  { x: JORSALE.x, z: JORSALE.z, r: 12, f: 18, h: JORSALE.h },
];
// Namche: a terraced amphitheatre, opening downhill the way the real bowl does.
const BOWL = { bowl: true, x: NAMCHE.x, z: NAMCHE.z, h: NAMCHE.h, r0: 24, step: 15, rise: 5.5, rings: 6, f: 45, ang: 0 };
{
  let gx = 0, gz = 0;
  for (const r of [50, 80, 110]) for (let k = 0; k < 16; k++) {
    const a = (k / 16) * Math.PI * 2, dx = Math.sin(a), dz = -Math.cos(a);
    const dh = demAt(BOWL.x + dx * r, BOWL.z + dz * r) - BOWL.h;
    gx += dx * dh; gz += dz * dh;
  }
  BOWL.ang = Math.atan2(gx, -gz); // direction of the climb, 0 = north
}
export const NAMCHE_BOWL = BOWL;
export const NAMCHE_LANES = [-0.75, 0.62];
export function bowlXZ(th, r) { return { x: BOWL.x + Math.sin(th + BOWL.ang) * r, z: BOWL.z - Math.cos(th + BOWL.ang) * r }; }
const earlyPads = [
  ...VILLAGE_PADS,
  { rect: true, f: 24 },
  BOWL,
];
const bridgePads = [];
const latePads = [];

export function bowlTerrace(x, z) { // terrace index & height at a point in the Namche bowl
  const p = BOWL, dx = x - p.x, dz = z - p.z, r = Math.hypot(dx, dz);
  const fx = Math.sin(p.ang), fz = -Math.cos(p.ang);
  const north = r > 1e-3 ? (dx * fx + dz * fz) / r : 1, sector = smoothstep(-0.45, 0.15, north);
  const k = r > p.r0 ? Math.min((r - p.r0) / p.step, p.rings) : 0, fl = Math.floor(k);
  let th = Math.atan2(dx, -dz) - p.ang; // 0 = straight uphill
  th = Math.atan2(Math.sin(th), Math.cos(th));
  let lane = 0;
  for (const l of NAMCHE_LANES) lane = Math.max(lane, 1 - smoothstep(2.2, 4.5, Math.abs(th - l) * r));
  const frac = lerp(smoothstep(0.78, 1.0, k - fl), k - fl, lane);
  return { r, sector, k, fl, th, lane, h: p.h + (fl + frac) * p.rise * sector };
}
function applyPads(list, x, z, h) {
  for (const p of list) {
    if (p.bowl) {
      const dx = x - p.x, dz = z - p.z;
      if (Math.abs(dx) > 170 || Math.abs(dz) > 170) continue;
      const bt = bowlTerrace(x, z), R = lerp(p.r0 + 26, p.r0 + p.step * p.rings, bt.sector);
      if (bt.r > R + p.f) continue;
      h = lerp(h, bt.h, 1 - smoothstep(R, R + p.f, bt.r));
    } else if (p.rect) {
      const A = AIRSTRIP, q = airstripLocal(x, z);
      const ex = Math.max(Math.abs(q.lx) - A.hw, 0), ez = Math.max(Math.abs(q.lz) - A.hd, 0);
      const w = 1 - smoothstep(0, p.f, Math.hypot(ex, ez));
      if (w <= 0) continue;
      h = lerp(h, lerp(A.h0, A.h1, clamp((q.lz / A.hd + 1) / 2, 0, 1)), w);
    } else {
      const dx = x - p.x, dz = z - p.z, R = p.r + p.f, dd = dx * dx + dz * dz;
      if (dd > R * R) continue;
      h = lerp(h, p.h, (1 - smoothstep(p.r, R, Math.sqrt(dd))) * (p.k ?? 0.85));
    }
  }
  return h;
}
function villageWeight(x, z) {
  let w = 0;
  for (const p of VILLAGE_PADS) {
    const d = Math.hypot(x - p.x, z - p.z);
    if (d < p.r + p.f) w = Math.max(w, 1 - smoothstep(p.r * 0.7, p.r + p.f * 0.4, d));
  }
  const bt = bowlTerrace(x, z);
  if (bt.r < 140) w = Math.max(w, (1 - smoothstep(60, 125, bt.r)) * lerp(0.5, 1, bt.sector) * 0.8);
  if (inAirstrip(x, z, 4)) w = 1;
  return w;
}
function H1(x, z) { // ground before the trail is cut in: real land, villages, river channels, bridge abutments
  const r = riverNearest(x, z);
  let h = carve(applyPads(earlyPads, x, z, baseNC(x, z)), r.d, r.y, r.w);
  h = keepTrailDry(h, x, z, r.d, r.y, r.w);
  return applyPads(bridgePads, x, z, h);
}

// bridge decks: from bank to bank, high enough above the water
for (const b of RAW_BRIDGES) {
  const high = /hillary/i.test(b.name);
  for (const e of [b.a, b.c]) {
    const r = riverNearest(e.x, e.z);
    e.h = Math.max(demAt(e.x, e.z), r.y + (high ? 16 : 5));
    bridgePads.push({ x: e.x, z: e.z, r: 3.5, f: 10, h: e.h - 0.08, k: 1 });
  }
}
export function H0(x, z) { return H1(x, z); }

// ---------- trail ----------
export const trail = { pts: [], coarse: [], length: 0, bridges: [], marks: {}, roles: {}, endA: 0, startC: 0, bbox: null };

function smoothArr(arr, r, passes) {
  for (let p = 0; p < passes; p++) {
    const src = arr.slice();
    for (let i = 0; i < arr.length; i++) {
      let s = 0, n = 0;
      for (let k = -r; k <= r; k++) { s += src[clamp(i + k, 0, arr.length - 1)]; n++; }
      arr[i] = s / n;
    }
  }
}
function makeBridge(a, b, hA, hB, sag, name, high, river) {
  const len = Math.hypot(b.x - a.x, b.z - a.z);
  const B = { E: new THREE.Vector3(a.x, hA, a.z), W: new THREE.Vector3(b.x, hB, b.z), hE: hA, hW: hB, len, ux: (b.x - a.x) / len, uz: (b.z - a.z) / len, sag, name, high, river };
  B.deckY = (t) => lerp(hA, hB, t) - sag * Math.sin(Math.PI * clamp(t, 0, 1));
  B.local = (x, z) => { const dx = x - a.x, dz = z - a.z; return { u: dx * B.ux + dz * B.uz, v: -dx * B.uz + dz * B.ux }; };
  return B;
}
function chaikin(pts, passes) { // round off the map's corners, keeping both ends where they are
  for (let p = 0; p < passes; p++) {
    const out = [pts[0]];
    for (let i = 0; i < pts.length - 1; i++) {
      const a = pts[i], b = pts[i + 1];
      out.push({ x: a.x * 0.75 + b.x * 0.25, z: a.z * 0.75 + b.z * 0.25 }, { x: a.x * 0.25 + b.x * 0.75, z: a.z * 0.25 + b.z * 0.75 });
    }
    out.push(pts[pts.length - 1]);
    pts = out;
  }
  return pts;
}

(function buildTrail() {
  // split the map's line into walking stretches and bridges
  const SEGS = [];
  let i = 0;
  for (const b of RAW_BRIDGES) {
    SEGS.push({ path: RAW.slice(i, b.i0 + 1) });
    SEGS.push({ bridge: b });
    i = b.i1;
  }
  SEGS.push({ path: RAW.slice(i) });
  const paths = SEGS.map((seg, si) => {
    if (!seg.path) return null;
    let raw = [];
    for (const p of seg.path) if (!raw.length || Math.hypot(p.x - raw[raw.length - 1].x, p.z - raw[raw.length - 1].z) > 2.5) raw.push(p);
    const lastP = seg.path[seg.path.length - 1];
    if (raw[raw.length - 1] !== lastP) { if (raw.length > 1) raw[raw.length - 1] = lastP; else raw.push(lastP); }
    raw = chaikin(raw, 3);
    const c = new THREE.CatmullRomCurve3(raw.map((p) => new THREE.Vector3(p.x, 0, p.z)), false, 'centripetal');
    const P = c.getSpacedPoints(Math.max(2, Math.ceil(c.getLength() / 2)));
    const y = P.map((p) => H1(p.x, p.z));
    smoothArr(y, 6, 3);
    const n = y.length, L = c.getLength();
    const prev = SEGS[si - 1]?.bridge, next = SEGS[si + 1]?.bridge;
    const ramp = (hEnd, atEnd) => {
      const d = hEnd - (atEnd ? y[n - 1] : y[0]), span = Math.min(0.45, 18 / Math.max(L, 1));
      for (let k = 0; k < n; k++) { const t = k / (n - 1); y[k] += d * (atEnd ? smoothstep(1 - span, 1, t) : 1 - smoothstep(0, span, t)); }
    };
    if (next) ramp(next.a.h, true);
    if (prev) ramp(prev.c.h, false);
    return { P, y };
  });
  const pts = [];
  SEGS.forEach((seg, si) => {
    if (seg.path) {
      const { P, y } = paths[si];
      P.forEach((p, k) => {
        const lastPt = pts[pts.length - 1];
        if (k === 0 && lastPt && Math.hypot(lastPt.x - p.x, lastPt.z - p.z) < 0.5) return;
        pts.push({ x: p.x, z: p.z, y: y[k], bridge: null });
      });
    } else {
      const b = seg.bridge, high = /hillary/i.test(b.name);
      const B = makeBridge(b.a, b.c, b.a.h, b.c.h, b.len * (high ? 0.07 : 0.045), b.name || (b.r.river.name + ' bridge'), high, b.r.river.name);
      B.iStart = pts.length - 1;
      const nb = Math.ceil(B.len / 2);
      for (let k = 1; k < nb; k++) {
        const t = k / nb;
        pts.push({ x: lerp(b.a.x, b.c.x, t), z: lerp(b.a.z, b.c.z, t), y: B.deckY(t), bridge: B });
      }
      trail.bridges.push(B);
    }
  });
  let s = 0;
  for (let k = 0; k < pts.length; k++) {
    if (k > 0) s += Math.hypot(pts[k].x - pts[k - 1].x, pts[k].z - pts[k - 1].z);
    pts[k].s = s;
  }
  for (let k = 0; k < pts.length; k++) {
    const a = pts[Math.max(0, k - 1)], b = pts[Math.min(pts.length - 1, k + 1)];
    const dx = b.x - a.x, dz = b.z - a.z, l = Math.hypot(dx, dz) || 1;
    pts[k].dx = dx / l; pts[k].dz = dz / l;
  }
  for (const B of trail.bridges) { B.s0 = pts[B.iStart].s; B.s1 = B.s0 + B.len; }
  trail.pts = pts;
  trail.length = s;
  const dk = trail.bridges.filter((B) => B.river === 'Dudh Koshi' && !B.high);
  trail.roles = { day1: dk[0], benkar: dk[1], hillary: trail.bridges.find((B) => B.high) || trail.bridges[trail.bridges.length - 1] };
  trail.endA = trail.roles.day1.s0;
  trail.startC = trail.roles.day1.s1;
  trail.marks = { phakding: trail.startC + 35, namche: s };
  const keep = new Set(trail.bridges.flatMap((B) => [B.iStart, B.iStart + Math.ceil(B.len / 2)]));
  trail.coarse = pts.filter((p, k) => k % 2 === 0 || keep.has(k) || k === pts.length - 1); // 4 m chords: the real switchbacks are tight
  const bb = { minX: 1e9, maxX: -1e9, minZ: 1e9, maxZ: -1e9 };
  for (const p of pts) {
    bb.minX = Math.min(bb.minX, p.x - 14); bb.maxX = Math.max(bb.maxX, p.x + 14);
    bb.minZ = Math.min(bb.minZ, p.z - 14); bb.maxZ = Math.max(bb.maxZ, p.z + 14);
  }
  trail.bbox = bb;
})();
LUKLA.h = trail.pts[0].y;
NAMCHE.h = trail.pts[trail.pts.length - 1].y;

// Spatial index over coarse trail segments (cells of SG metres, segments padded by SM).
const SG = 48, SM = 120, segIndexT = new Map();
const cellKey = (cx, cz) => (cx + 2000) * 8192 + (cz + 2000);
{
  const c = trail.coarse;
  for (let k = 0; k < c.length - 1; k++) {
    const a = c[k], b = c[k + 1];
    const x0 = Math.floor((Math.min(a.x, b.x) - SM) / SG), x1 = Math.floor((Math.max(a.x, b.x) + SM) / SG);
    const z0 = Math.floor((Math.min(a.z, b.z) - SM) / SG), z1 = Math.floor((Math.max(a.z, b.z) + SM) / SG);
    for (let cx = x0; cx <= x1; cx++) for (let cz = z0; cz <= z1; cz++) {
      const key = cellKey(cx, cz);
      let l = segIndexT.get(key); if (!l) segIndexT.set(key, (l = []));
      l.push(k);
    }
  }
}
const FAR = { d: 1e4, y: 0, s: 0 };
export function nearestTrail(x, z, skipBridge = true) {
  const list = segIndexT.get(cellKey(Math.floor(x / SG), Math.floor(z / SG)));
  if (!list) return FAR;
  const c = trail.coarse;
  let best = 1e18, by = 0, bs = 0;
  for (const k of list) {
    const a = c[k], b = c[k + 1];
    if (skipBridge && (a.bridge || b.bridge)) continue;
    const abx = b.x - a.x, abz = b.z - a.z, l2 = abx * abx + abz * abz || 1;
    let t = ((x - a.x) * abx + (z - a.z) * abz) / l2;
    t = t < 0 ? 0 : t > 1 ? 1 : t;
    const dx = x - (a.x + abx * t), dz = z - (a.z + abz * t), d2 = dx * dx + dz * dz;
    if (d2 < best) { best = d2; by = a.y + (b.y - a.y) * t; bs = a.s + (b.s - a.s) * t; }
  }
  return best === 1e18 ? FAR : { d: Math.sqrt(best), y: by, s: bs };
}

// The trail surface under a walker: among nearby trail segments, the one at the walker's own height, so the
// leg of a switchback just above or below never pulls you up or down.
export function trailNear(x, z, refY, maxD = 2.4) {
  const list = segIndexT.get(cellKey(Math.floor(x / SG), Math.floor(z / SG)));
  if (!list) return null;
  const c = trail.coarse;
  let best = 1e18, bd = 0, by = 0;
  for (const k of list) {
    const a = c[k], b = c[k + 1];
    if (a.bridge || b.bridge) continue;
    const abx = b.x - a.x, abz = b.z - a.z, l2 = abx * abx + abz * abz || 1;
    let t = ((x - a.x) * abx + (z - a.z) * abz) / l2;
    t = t < 0 ? 0 : t > 1 ? 1 : t;
    const d = Math.hypot(x - (a.x + abx * t), z - (a.z + abz * t));
    if (d > maxD) continue;
    const y = a.y + (b.y - a.y) * t, score = d + (refY === undefined ? 0 : Math.abs(y - refY) * 1.5);
    if (score < best) { best = score; bd = d; by = y; }
  }
  return best === 1e18 ? null : { d: bd, y: by };
}
export function trailAt(s) {
  const Pt = trail.pts;
  s = clamp(s, 0, trail.length);
  let lo = 0, hi = Pt.length - 1;
  while (hi - lo > 1) { const m = (lo + hi) >> 1; if (Pt[m].s <= s) lo = m; else hi = m; }
  const a = Pt[lo], b = Pt[hi], t = b.s > a.s ? (s - a.s) / (b.s - a.s) : 0;
  let dx = lerp(a.dx, b.dx, t), dz = lerp(a.dz, b.dz, t);
  const l = Math.hypot(dx, dz) || 1; dx /= l; dz /= l;
  return { x: lerp(a.x, b.x, t), y: lerp(a.y, b.y, t), z: lerp(a.z, b.z, t), dx, dz, bridge: a.bridge && b.bridge ? a.bridge : null, i: lo };
}
const nearBridge = (s, m) => trail.bridges.some((B) => s > B.s0 - m && s < B.s1 + m);
function flattestS(a, b) {
  let best = a, bg = 1e9;
  for (let s = a; s <= b; s += 3) {
    if (nearBridge(s, 16)) continue;
    const g = Math.abs(trailAt(s + 8).y - trailAt(s - 8).y) / 16;
    if (g < bg) { bg = g; best = s; }
  }
  return best;
}

// Can you see this peak's summit from here? (a sightline over the real land, near and far)
function farAt(x, z) {
  const F = MAP.far, fx = clamp((x - F.x0) / F.step, 0, F.w - 1.001), fz = clamp((z - F.z0) / F.step, 0, F.h - 1.001);
  const i = Math.floor(fx), j = Math.floor(fz), tx = fx - i, tz = fz - j, k = j * F.w + i, A = MAP.farAlt;
  return toY(lerp(lerp(A[k], A[k + 1], tx), lerp(A[k + F.w], A[k + F.w + 1], tx), tz));
}
export const PEAK = Object.fromEntries(MAP.peaks.filter((p) => p.alt).map((p) => [p.name, { x: p.x, z: p.z, y: toY(p.alt) }]));
function sightMargin(x, y, z, pk) {
  const dx = pk.x - x, dz = pk.z - z, L = Math.hypot(dx, dz);
  let worst = 1e9;
  for (let d = 3; d < L - 200; d += d < 300 ? 3 : d < 1500 ? 12 : 45) {
    const qx = x + (dx * d) / L, qz = z + (dz * d) / L;
    const g = qx > X0 && qx < X1 && qz > Z0 && qz < Z1 ? demAt(qx, qz) : farAt(qx, qz);
    worst = Math.min(worst, y + ((pk.y - y) * d) / L - g);
  }
  return worst;
}

// Where things sit along the trail (metres from the start in Lukla).
const sG0 = trail.roles.hillary.s1;
function everestS(a, b) { // the spot on the Namche hill where Everest first shows through the gap
  const pk = PEAK['Mount Everest'];
  if (!pk) return flattestS(a, b);
  let best = -1, bm = -1e9;
  for (let s = a; s <= b; s += 5) {
    const p = trailAt(s), m = sightMargin(p.x, p.y + 1.7, p.z, pk);
    if (m > bm + 0.5) { bm = m; best = s; }
  }
  return best;
}
export const FEAT = {
  gate: 45,
  chorten: 90,
  tap: flattestS(trail.endA * 0.3, trail.endA * 0.48),
  mani: flattestS(trail.endA * 0.58, trail.endA * 0.8),
  benkar: nearestTrail(BENKAR.x, BENKAR.z, false).s,
  monjo: nearestTrail(MONJO.x, MONJO.z, false).s,
  jorsale: nearestTrail(JORSALE.x, JORSALE.z, false).s,
  hillary: trail.roles.hillary.s0,
  view: everestS(sG0 + 120, trail.length - 150),
  namcheStupa: flattestS(trail.length - 190, trail.length - 70),
};
FEAT.monjoGate = FEAT.monjo + 46;
PHAKDING.h = trailAt(trail.marks.phakding).y;
const padAlong = (s, r, f, side = 0) => {
  const p = trailAt(s);
  latePads.push({ x: p.x - p.dz * side, z: p.z + p.dx * side, r, f, h: p.y - 0.06, k: 1 });
};
for (const ds of [-4, 0, 4]) padAlong(FEAT.chorten + ds, 4.5, 4);
for (const ds of [-7, -3.5, 0, 3.5, 7]) padAlong(FEAT.mani + ds, 4.2, 4);
padAlong(FEAT.tap, 2.5, 3, 3);
padAlong(FEAT.view, 5, 6, 6);
padAlong(FEAT.monjoGate, 4, 4);
for (const ds of [-3, 0, 3]) padAlong(FEAT.namcheStupa + ds, 5, 5);

// ---------- grids (built by initTerrain) ----------
export const grid = { h: null, tw: null, vw: null };
const base = { h: null, rd: null, ry: null, rw: null };
export const vertexData = { splat: null, color: null, hm: null };

function bil(arr, x, z) {
  const fx = clamp((x - X0) / BC, 0, BNX - 1e-4), fz = clamp((z - Z0) / BC, 0, BNZ - 1e-4);
  const i = Math.floor(fx), j = Math.floor(fz), tx = fx - i, tz = fz - j, W = BNX + 1, k = j * W + i;
  return lerp(lerp(arr[k], arr[k + 1], tx), lerp(arr[k + W], arr[k + W + 1], tx), tz);
}
export const riverDist = (x, z) => bil(base.rd, x, z);
export const riverYAt = (x, z) => bil(base.ry, x, z);
export const riverWAt = (x, z) => bil(base.rw, x, z);
export function forestDensity(x, z) { return fbm(x * 0.008 + 5, z * 0.008, 3); }

export function initTerrain() {
  // 1. coarse base: real land + rivers
  const BW = BNX + 1, BH = BNZ + 1;
  base.h = new Float32Array(BW * BH); base.rd = new Float32Array(BW * BH); base.ry = new Float32Array(BW * BH); base.rw = new Float32Array(BW * BH);
  for (let j = 0; j < BH; j++) {
    const z = Z0 + j * BC;
    for (let i = 0; i < BW; i++) {
      const x = X0 + i * BC, r = riverNearest(x, z), k = j * BW + i;
      base.rd[k] = r.d; base.ry[k] = r.y; base.rw[k] = r.w; base.h[k] = baseNC(x, z);
    }
  }
  // 2. fine grid: pads, river carving, trail benching
  const W = NX + 1, H = NZ + 1, N = W * H;
  grid.h = new Float32Array(N); grid.tw = new Float32Array(N); grid.vw = new Float32Array(N);
  for (let j = 0; j < H; j++) {
    const z = Z0 + j * CELL;
    for (let i = 0; i < W; i++) {
      const x = X0 + i * CELL, k = j * W + i;
      const rd = bil(base.rd, x, z), ry = bil(base.ry, x, z), rw = bil(base.rw, x, z);
      let h = carve(applyPads(earlyPads, x, z, bil(base.h, x, z)), rd, ry, rw), tw = 0;
      h = applyPads(bridgePads, x, z, keepTrailDry(h, x, z, rd, ry, rw));
      const n = nearestTrail(x, z, true);
      if (n.d < 30) {
        const rwk = smoothstep(rw * 0.6, rw + 4, rd), bank = 4.2 + clamp(Math.abs(h - n.y) * 1.5, 6.8, 25);
        if (n.d < bank) h = lerp(h, n.y - 0.06, (1 - smoothstep(4.2, bank, n.d)) * rwk);
        tw = (1 - smoothstep(1.2, 4.2, n.d)) * rwk;
      }
      grid.h[k] = applyPads(latePads, x, z, h);
      grid.tw[k] = tw;
      grid.vw[k] = villageWeight(x, z);
    }
  }
  // 3. per-vertex material weights, tint and the grass height/mask map (zones by real altitude)
  const splat = new Float32Array(N * 4), color = new Float32Array(N * 3), hm = new Float32Array(N * 2);
  for (let j = 0; j < H; j++) {
    const z = Z0 + j * CELL;
    for (let i = 0; i < W; i++) {
      const x = X0 + i * CELL, k = j * W + i, h = grid.h[k], alt = toAlt(h);
      const hl = grid.h[i > 0 ? k - 1 : k], hr = grid.h[i < NX ? k + 1 : k];
      const hd = grid.h[j > 0 ? k - W : k], hu = grid.h[j < NZ ? k + W : k];
      const sl = Math.hypot(hr - hl, hu - hd) / (2 * CELL);
      let avg = 0, cnt = 0;
      for (const [di, dj] of [[-3, 0], [3, 0], [0, -3], [0, 3]]) {
        const ii = clamp(i + di, 0, NX), jj = clamp(j + dj, 0, NZ); avg += grid.h[jj * W + ii]; cnt++;
      }
      const concave = avg / cnt - h;
      const nz = fbm(x * 0.02, z * 0.02, 2), rd = bil(base.rd, x, z), rw = bil(base.rw, x, z), tw = grid.tw[k], vw = grid.vw[k];
      const rock = clamp(smoothstep(1.25, 1.9, sl) * (1 - tw) + smoothstep(4300, 4900, alt + nz * 300) * 0.85, 0, 1);
      const snow = smoothstep(4750, 5150, alt + (nz - 0.5) * 400) * (1 - smoothstep(1.0, 1.6, sl) * 0.85);
      const gravel = 1 - smoothstep(rw + 3, rw + 14, rd);
      const forest = smoothstep(0.43, 0.6, forestDensity(x, z)) * (1 - smoothstep(3800, 4000, alt));
      const dirt = clamp(Math.max(tw, vw * 0.55, forest * 0.45 * (1 - rock)), 0, 1);
      splat[k * 4] = dirt; splat[k * 4 + 1] = rock; splat[k * 4 + 2] = gravel; splat[k * 4 + 3] = snow;
      const ao = clamp(1 - concave * 0.025, 0.72, 1.12) * (1 - forest * 0.18);
      color[k * 3] = ao * (0.96 + nz * 0.08); color[k * 3 + 1] = ao; color[k * 3 + 2] = ao * (0.96 + (1 - nz) * 0.06);
      hm[k * 2] = h;
      hm[k * 2 + 1] = (1 - dirt) * (1 - rock) * (1 - gravel) * (1 - snow) * (1 - vw) * (1 - smoothstep(4200, 4500, alt));
    }
  }
  vertexData.splat = splat; vertexData.color = color; vertexData.hm = hm;
}

// Exact height of the rendered triangle surface.
export function getHeight(x, z) {
  const fx = (x - X0) / CELL, fz = (z - Z0) / CELL;
  const i = clamp(Math.floor(fx), 0, NX - 1), j = clamp(Math.floor(fz), 0, NZ - 1);
  const tx = clamp(fx - i, 0, 1), tz = clamp(fz - j, 0, 1), Wn = NX + 1, k = j * Wn + i;
  const h00 = grid.h[k], h10 = grid.h[k + 1], h01 = grid.h[k + Wn], h11 = grid.h[k + Wn + 1];
  if (tx + tz <= 1) return h00 + (h10 - h00) * tx + (h01 - h00) * tz;
  return h11 + (h01 - h11) * (1 - tx) + (h10 - h11) * (1 - tz);
}
export function slopeAt(x, z) {
  const e = 2;
  return Math.hypot(getHeight(x + e, z) - getHeight(x - e, z), getHeight(x, z + e) - getHeight(x, z - e)) / (2 * e);
}

export function bridgeAt(x, z, refY) {
  for (const B of trail.bridges) {
    const b = B.local(x, z);
    if (b.u >= 0 && b.u <= B.len && Math.abs(b.v) < 0.95) {
      const y = B.deckY(b.u / B.len);
      if (refY === undefined || refY > y - 2.5) return { B, y, u: b.u, v: b.v };
    }
  }
  return null;
}
export const onBridgeDeck = (x, z, refY) => !!bridgeAt(x, z, refY);

// Height a walker stands at: bridge deck, stone trail, or bare ground.
export function groundAt(x, z, refY) {
  const br = bridgeAt(x, z, refY);
  if (br) return br.y + 0.05;
  let h = getHeight(x, z);
  // on the stone trail (the stairs are 2.5 m wide) you walk on the trail itself, even where a switchback's bank pokes up
  const n = trailNear(x, z, refY);
  if (n) h = lerp(n.y + 0.14, Math.max(h, n.y + 0.14), smoothstep(1.5, 2.3, n.d));
  return h;
}

// Map edges, rivers and bridge railings stop you.
export function isBlocked(x, z) {
  if (x < X0 + 15 || x > X1 - 15 || z < Z0 + 15 || z > Z1 - 15) return true;
  const rd = riverDist(x, z), rw = bil(base.rw, x, z);
  if (rd > rw + 40) return false;
  if (nearestTrail(x, z, true).d < 2.2) return false; // the trail may run right along the bank
  let rail = false;
  for (const B of trail.bridges) {
    const b = B.local(x, z);
    if (b.u > -6 && b.u < B.len + 6 && Math.abs(b.v) < (b.u > 0 && b.u < B.len ? 0.85 : 1.4)) return false; // deck and its approaches
    if (b.u > 0.5 && b.u < B.len - 0.5 && Math.abs(b.v) < 2.2) rail = true;
  }
  return rail && rd < rw + 12; // the water itself is open: walk in and the river takes you (main.js)
}

// ---------- meshes ----------
export function buildTerrainMeshes(material) {
  const CH = 64, Wg = NX + 1, out = [];
  const S = vertexData.splat, C = vertexData.color;
  for (let cj = 0; cj < NZ; cj += CH) {
    for (let ci = 0; ci < NX; ci += CH) {
      const nx = Math.min(CH, NX - ci), nz = Math.min(CH, NZ - cj), W = nx + 1, Hn = nz + 1, n = W * Hn;
      const pos = new Float32Array(n * 3), nrm = new Float32Array(n * 3), col = new Float32Array(n * 3), spl = new Float32Array(n * 4);
      for (let j = 0; j < Hn; j++) {
        for (let i = 0; i < W; i++) {
          const gi = ci + i, gj = cj + j, k = gj * Wg + gi, v = j * W + i;
          pos[v * 3] = X0 + gi * CELL; pos[v * 3 + 1] = grid.h[k]; pos[v * 3 + 2] = Z0 + gj * CELL;
          const hl = grid.h[gi > 0 ? k - 1 : k], hr = grid.h[gi < NX ? k + 1 : k];
          const hd = grid.h[gj > 0 ? k - Wg : k], hu = grid.h[gj < NZ ? k + Wg : k];
          const ax = -(hr - hl) / (2 * CELL), az = -(hu - hd) / (2 * CELL), l = Math.hypot(ax, 1, az);
          nrm[v * 3] = ax / l; nrm[v * 3 + 1] = 1 / l; nrm[v * 3 + 2] = az / l;
          col[v * 3] = C[k * 3]; col[v * 3 + 1] = C[k * 3 + 1]; col[v * 3 + 2] = C[k * 3 + 2];
          spl[v * 4] = S[k * 4]; spl[v * 4 + 1] = S[k * 4 + 1]; spl[v * 4 + 2] = S[k * 4 + 2]; spl[v * 4 + 3] = S[k * 4 + 3];
        }
      }
      const idx = new Uint32Array(nx * nz * 6);
      let q = 0;
      for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) {
        const a = j * W + i, b = a + W, c = b + 1, d = a + 1;
        idx[q++] = a; idx[q++] = b; idx[q++] = d; idx[q++] = b; idx[q++] = c; idx[q++] = d;
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      g.setAttribute('normal', new THREE.BufferAttribute(nrm, 3));
      g.setAttribute('color', new THREE.BufferAttribute(col, 3));
      g.setAttribute('splat', new THREE.BufferAttribute(spl, 4));
      g.setIndex(new THREE.BufferAttribute(idx, 1));
      g.computeBoundingSphere();
      const m = new THREE.Mesh(g, material);
      m.receiveShadow = true;
      out.push(m);
    }
  }
  return out;
}

export function buildRiverMeshes(material) {
  return RIVERS.map((r, ri) => {
    const pos = [], uv = [], idx = [], P = r.pts;
    P.forEach((p, i) => {
      const a = P[Math.max(0, i - 1)], b = P[Math.min(P.length - 1, i + 1)];
      const dx = b.x - a.x, dz = b.z - a.z, l = Math.hypot(dx, dz), px = -dz / l, pz = dx / l;
      const y = p.y - 0.7 - ri * 0.03;
      const hw = r.w + 10;
      pos.push(p.x - px * hw, y, p.z - pz * hw, p.x + px * hw, y, p.z + pz * hw);
      const v = (r.flow * p.s) / 26;
      uv.push(0, v, 2, v);
      if (i > 0) { const q = (i - 1) * 2; idx.push(q, q + 2, q + 1, q + 1, q + 2, q + 3); }
    });
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    g.setIndex(idx);
    g.computeVertexNormals();
    // make sure normals face up whichever way the strip was wound
    const n = g.attributes.normal;
    if (n.getY(0) < 0) { for (let i = 0; i < idx.length; i += 3) [idx[i + 1], idx[i + 2]] = [idx[i + 2], idx[i + 1]]; g.setIndex(idx); g.computeVertexNormals(); }
    const m = new THREE.Mesh(g, material);
    m.receiveShadow = true;
    return m;
  });
}

export function buildTrailMesh(material, stepMaterial) {
  const P = trail.pts, pos = [], uv = [], idx = [];
  const across = [[-1.95, -0.12], [-1.2, 0.13], [1.2, 0.13], [1.95, -0.12]];
  let base = 0, i0 = -1;
  const flushRun = (a, b) => {
    for (let i = a; i <= b; i++) {
      const p = P[i], rx = -p.dz, rz = p.dx;
      across.forEach(([o, dy], c) => { pos.push(p.x + rx * o, p.y + dy, p.z + rz * o); uv.push(c / 3 * 1.6, p.s / 2.2); });
      if (i > a) {
        const r0 = base + (i - a - 1) * 4, r1 = r0 + 4;
        for (let c = 0; c < 3; c++) idx.push(r0 + c, r0 + c + 1, r1 + c, r0 + c + 1, r1 + c + 1, r1 + c);
      }
    }
    base += (b - a + 1) * 4;
  };
  for (let i = 0; i < P.length; i++) {
    if (!P[i].bridge && i0 < 0) i0 = i;
    if ((P[i].bridge || i === P.length - 1) && i0 >= 0) { flushRun(i0, P[i].bridge ? i - 1 : i); i0 = -1; }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  const ribbon = new THREE.Mesh(g, material);
  ribbon.receiveShadow = true;

  // Stone stairs where the trail is steep.
  const at = [];
  let lastS = -10;
  for (let i = 2; i < P.length - 2; i++) {
    const p = P[i];
    if (p.bridge || P[i - 2].bridge || P[i + 2].bridge) continue;
    const gr = (P[i + 2].y - P[i - 2].y) / Math.max(0.1, P[i + 2].s - P[i - 2].s);
    if (Math.abs(gr) > 0.13 && p.s - lastS > 1.7) { at.push(p); lastS = p.s; }
  }
  const geo = new THREE.BoxGeometry(2.5, 0.24, 0.6, 2, 1, 1);
  { // box-project the UVs in metres so the stone texture keeps its real size instead of stretching
    const ps = geo.attributes.position, ns = geo.attributes.normal, uv = geo.attributes.uv;
    for (let i = 0; i < ps.count; i++) {
      const x = ps.getX(i), y = ps.getY(i), z = ps.getZ(i), ax = Math.abs(ns.getX(i)), ay = Math.abs(ns.getY(i));
      if (ay > 0.5) uv.setXY(i, x / 1.3 + 0.37, z / 1.3); else if (ax > 0.5) uv.setXY(i, z / 1.3, y / 1.3); else uv.setXY(i, x / 1.3, y / 1.3 + 0.2);
    }
  }
  const steps = new THREE.InstancedMesh(geo, stepMaterial, Math.max(1, at.length));
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), one = new THREE.Vector3(1, 1, 1), v = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0);
  at.forEach((p, i) => {
    q.setFromAxisAngle(up, Math.atan2(p.dx, p.dz) + (Math.sin(p.s) * 0.05));
    v.set(p.x, p.y + 0.13, p.z); m.compose(v, q, one); steps.setMatrixAt(i, m);
  });
  steps.count = at.length;
  steps.castShadow = true; steps.receiveShadow = true;
  return { ribbon, steps };
}
