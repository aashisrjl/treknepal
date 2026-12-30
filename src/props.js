// Everything that stands on the land: villages, teahouses, bridges, prayer flags, chortens, mani walls,
// forests, boulders, and the Day 2 landmarks between Phakding and Namche Bazaar.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import * as T from './terrain.js';
import { pbr, tex } from './textures.js';
import { Batch, frame, local } from './batch.js';
import { MAP } from './mapdata.js';
import { shared } from './ground.js';
import { clamp, lerp, fbm, vnoise, mulberry32, smoothstep } from './util.js';

const _sm = new Map();
export function std(color, rough = 0.8, extra = {}) {
  const k = color + ':' + rough + JSON.stringify(extra);
  if (!_sm.has(k)) _sm.set(k, new THREE.MeshStandardMaterial({ color, roughness: rough, metalness: 0, ...extra }));
  return _sm.get(k);
}
export const windowMat = new THREE.MeshStandardMaterial({ color: 0x1b2230, emissive: 0xffa04a, emissiveIntensity: 0, roughness: 0.08, metalness: 0.1 });
const steel = () => std(0x5d6267, 0.42, { metalness: 0.85 });
let M = null;
function mats() {
  if (M) return M;
  M = {
    masonry: pbr('masonry', 0xffffff),
    plinth: pbr('masonry', 0xc9c2b6),
    white: pbr('whitewash', 0xffffff),
    wood: (c = 0x8a6a4a) => pbr('wood', c),
    tin: (c) => pbr('tin', c, { metalness: 0.5, roughness: 0.5 }),
    planks: pbr('planks', 0xffffff),
  };
  return M;
}

export const colliders = [];
export const interactables = [];
export const nightLights = [];
export const karmaZones = [];

// ---------- small helpers ----------
function mesh(parent, geo, material, x = 0, y = 0, z = 0) {
  const o = new THREE.Mesh(geo, material);
  o.position.set(x, y, z); o.castShadow = true; o.receiveShadow = true;
  parent.add(o); return o;
}
function scaledBox(w, h, d, s = 1) { // box with UVs in metres / s on every face
  const g = new THREE.BoxGeometry(w, h, d), uv = g.attributes.uv;
  const dims = [[d, h], [d, h], [w, d], [w, d], [w, h], [w, h]];
  for (let f = 0; f < 6; f++) for (let k = 0; k < 4; k++) { const i = f * 4 + k; uv.setXY(i, uv.getX(i) * dims[f][0] / s, uv.getY(i) * dims[f][1] / s); }
  return g;
}
export function textTexture(lines, { w = 512, h = 128, bg = '#7a2e1f', fg = '#f6e7c1', size = 52, border = '#e0b04a' } = {}) {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  const g = c.getContext('2d');
  g.fillStyle = bg; g.fillRect(0, 0, w, h);
  // aged-paint grain
  for (let i = 0; i < 900; i++) { g.fillStyle = `rgba(0,0,0,${Math.random() * 0.06})`; g.fillRect(Math.random() * w, Math.random() * h, 2 + Math.random() * 6, 1 + Math.random() * 2); }
  if (border) { g.strokeStyle = border; g.lineWidth = 8; g.strokeRect(6, 6, w - 12, h - 12); }
  g.fillStyle = fg; g.textAlign = 'center'; g.textBaseline = 'middle';
  const L = Array.isArray(lines) ? lines : [lines];
  L.forEach((t, i) => {
    g.font = `bold ${i === 0 ? size : Math.round(size * 0.52)}px Georgia, serif`;
    g.fillText(t, w / 2, L.length === 1 ? h / 2 : h * (i === 0 ? 0.4 : 0.76));
  });
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8;
  return t;
}
function signMesh(lines, w, h, opts) {
  const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshStandardMaterial({ map: textTexture(lines, opts), roughness: 0.75 }));
  m.castShadow = true; return m;
}
function toWorld(f, lx, lz) {
  const c = Math.cos(f.rot), s = Math.sin(f.rot);
  return { x: f.x + lx * c + lz * s, z: f.z - lx * s + lz * c };
}
function besideTrail(s, side, off) {
  const p = T.trailAt(s);
  const rx = -p.dz * side, rz = p.dx * side;
  return { x: p.x + rx * off, z: p.z + rz * off, rot: Math.atan2(-rx, -rz), p };
}
function addDoorLight(scene, door, y, max = 7) {
  const l = new THREE.PointLight(0xffb36b, 0, 26, 1.2);
  l.position.set(door.x, y + 2.8, door.z);
  l.userData.max = max;
  scene.add(l); nightLights.push(l);
}

// ---------- Sherpa houses & lodges ----------
const ROOFS = [0x2f6db5, 0x3c8a4e, 0xa8362b, 0x2f8f8a, 0x2f6db5, 0x3c8a4e, 0x8a8f94];
const TRIMS = [0x3a2416, 0x2d4a2a, 0x23344f, 0x4a1f1a];

// A Sherpa window: painted frame with small panes, a stepped lintel with a row of little blocks (the Tibetan
// "pema" cornice), a sill, and on whitewashed walls the black trapezoid surround.
function sherpaWindow(b, F, x, y, z, trim, wm, w = 1.25, h = 1.0, surround = true) {
  const tm = mats().wood(trim), dark = std(0x17130f, 0.9), light = mats().wood(0xd9c9a0);
  if (surround) { // trapezoid, wider at the bottom, painted on the wall
    const g = new THREE.BufferGeometry(), hw0 = w / 2 + 0.42, hw1 = w / 2 + 0.24, y0 = -h / 2 - 0.3, y1 = h / 2 + 0.16;
    g.setAttribute('position', new THREE.Float32BufferAttribute([-hw0, y0, 0, hw0, y0, 0, hw1, y1, 0, -hw0, y0, 0, hw1, y1, 0, -hw1, y1, 0], 3));
    g.computeVertexNormals();
    b.add(g, dark, local(F, x, y, z + 0.006));
  }
  // frame: four painted bars around a dark recess, glass set back inside
  b.add(new THREE.BoxGeometry(w, h, 0.02), std(0x0c0b0a, 0.95), local(F, x, y, z + 0.01));
  b.add(new THREE.BoxGeometry(w - 0.02, h - 0.02, 0.03), wm, local(F, x, y, z + 0.045));
  for (const sy of [-1, 1]) b.add(scaledBox(w + 0.2, 0.1, 0.18), tm, local(F, x, y + sy * (h / 2 + 0.05), z + 0.09));
  for (const sx of [-1, 1]) b.add(scaledBox(0.1, h + 0.2, 0.18), tm, local(F, x + sx * (w / 2 + 0.05), y, z + 0.09));
  const cols = w > 1.1 ? 3 : 2, rows = 2;
  for (let i = 1; i < cols; i++) b.add(scaledBox(0.045, h, 0.05), tm, local(F, x - w / 2 + (w * i) / cols, y, z + 0.08));
  for (let j = 1; j < rows; j++) b.add(scaledBox(w, 0.045, 0.05), tm, local(F, x, y - h / 2 + (h * j) / rows, z + 0.08));
  // stepped lintel: three tiers, the middle one a row of small blocks
  b.add(scaledBox(w + 0.5, 0.1, 0.22), tm, local(F, x, y + h / 2 + 0.17, z + 0.11));
  const nb = Math.round((w + 0.6) / 0.12);
  for (let i = 0; i < nb; i++) b.add(new THREE.BoxGeometry(0.06, 0.06, 0.06), i % 2 ? light : tm, local(F, x - (w + 0.6) / 2 + (i + 0.5) * ((w + 0.6) / nb), y + h / 2 + 0.25, z + 0.2));
  b.add(scaledBox(w + 0.75, 0.09, 0.32), tm, local(F, x, y + h / 2 + 0.33, z + 0.15));
  b.add(scaledBox(w + 0.9, 0.05, 0.38), dark, local(F, x, y + h / 2 + 0.4, z + 0.17));
  b.add(scaledBox(w + 0.35, 0.08, 0.24), tm, local(F, x, y - h / 2 - 0.13, z + 0.1));   // sill
}

// Corrugated tin sheet: real ripples in the geometry (they catch the low sun), with overhang and a thickness.
function tinSheet(w, l, waves = 0.18, amp = 0.025) {
  const nx = Math.max(8, Math.round(w / (waves / 4))), g = new THREE.PlaneGeometry(w, l, nx, 1);
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) p.setZ(i, Math.sin((p.getX(i) / waves) * Math.PI * 2) * amp);
  g.rotateX(-Math.PI / 2);
  g.computeVertexNormals();
  return g;
}

const STONE_DARK = 0x9a948b;
export function buildHouse(b, x, y, z, rot, o = {}) {
  const { w = 7, d = 5, floors = 1, h = 2.7, white = true, roof = 0x2f6db5, trim = 0x3a2416, sign = null, scene = null,
    style = white ? 'white' : 'stone', flat = false, lodge = false, seed = 1 } = o;
  const rnd = mulberry32(Math.floor(seed * 9973) + 7);
  const F = frame(x, y, z, rot), m = mats(), H = h * floors, base = 0.6;
  const wallLow = style === 'white' ? m.white : m.masonry;           // ground floor
  const wallHigh = style === 'stone' ? m.masonry : m.white;          // upper floors ('mixed': stone below, white above)
  const tm = m.wood(trim), dark = std(0x17130f, 0.9);
  // stone plinth set into the slope, then the walls
  b.add(scaledBox(w + 0.5, 3.4, d + 0.5), m.plinth, local(F, 0, -1.1, 0), 2.2);
  if (floors > 1 && style !== 'stone') {
    b.add(new THREE.BoxGeometry(w, h, d), style === 'mixed' ? m.masonry : wallLow, local(F, 0, base + h / 2, 0), 2.4);
    b.add(new THREE.BoxGeometry(w, H - h, d), wallHigh, local(F, 0, base + h + (H - h) / 2, 0), 2.4);
  } else b.add(new THREE.BoxGeometry(w, H, d), wallLow, local(F, 0, base + H / 2, 0), 2.4);
  // big dressed corner stones (quoins) on stone walls; a dark rain-splash band at the foot of white walls
  if (style !== 'white') {
    const qH = style === 'mixed' ? h : H;
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) for (let yy = 0.25; yy < qH; yy += 0.5) {
      const long = (Math.round(yy / 0.5) % 2) === 0;
      b.add(scaledBox(long ? 0.62 : 0.34, 0.4, long ? 0.34 : 0.62), m.plinth, local(F, sx * (w / 2 - (long ? 0.29 : 0.15)), base + yy, sz * (d / 2 - (long ? 0.15 : 0.29))), 1.1);
    }
  } else {
    b.add(scaledBox(w + 0.04, 0.35, d + 0.04), std(0x7d7266, 0.95), local(F, 0, base + 0.17, 0), 1.5);
  }
  // floor bands: a timber beam with joist ends poking out, painted
  for (let f = 1; f <= floors; f++) {
    const yb = base + h * f - 0.1;
    b.add(scaledBox(w + 0.14, 0.2, d + 0.14), tm, local(F, 0, yb, 0));
    if (f < floors) for (let k = -w / 2 + 0.35; k <= w / 2 - 0.3; k += 0.45) b.add(scaledBox(0.12, 0.12, 0.22), m.wood(0x5a3a22), local(F, k, yb - 0.17, d / 2 + 0.08));
  }
  const top = base + H;
  let rise = 0;
  if (flat) {
    // old-style flat roof: parapet with firewood stacked along it, a prayer-flag pole at the corner
    b.add(scaledBox(w + 0.3, 0.18, d + 0.3), dark, local(F, 0, top + 0.09, 0));
    for (const [px, pz, pw, pd] of [[0, d / 2, w + 0.3, 0.35], [0, -d / 2, w + 0.3, 0.35], [w / 2, 0, 0.35, d], [-w / 2, 0, 0.35, d]]) {
      b.add(scaledBox(pw, 0.5, pd), wallHigh, local(F, px, top + 0.43, pz), 2.2);
      b.add(scaledBox(pw * 0.96, 0.32, pd * 0.9), m.wood(0x6b5038), local(F, px, top + 0.84, pz)); // firewood
    }
    rise = 0.9;
  } else {
    // low-pitched gable of corrugated tin with real ripples, deep eaves, fascia, ridge cap, rafter ends
    const pitch = 0.27, half = d / 2 + 0.7, slab = half / Math.cos(pitch);
    rise = Math.tan(pitch) * half - 0.7 * Math.tan(pitch);
    const tin = m.tin(roof);
    for (const sd of [1, -1]) {
      const sheet = tinSheet(w + 1.1, slab);
      b.add(sheet, tin, local(F, 0, top + rise / 2 + 0.08, sd * half / 2, sd * pitch, 0, 0), 1.2);
      b.add(scaledBox(w + 1.1, 0.04, slab), std(0x3d3d3d, 0.8), local(F, 0, top + rise / 2 + 0.04, sd * half / 2, sd * pitch, 0, 0)); // underside
      b.add(scaledBox(w + 1.15, 0.16, 0.05), tm, local(F, 0, top - 0.7 * Math.tan(pitch) + 0.02, sd * (half + 0.01), 0, 0, 0));       // fascia
      for (let k = -w / 2; k <= w / 2 + 0.01; k += 0.9) b.add(scaledBox(0.08, 0.1, 0.75), m.wood(0x4a3220), local(F, k, top - 0.02, sd * (d / 2 + 0.35), -sd * pitch, 0, 0));
      // stones holding the sheets down, as everywhere in Khumbu
      for (let k = 0; k < 4 + (rnd() * 4 | 0); k++) {
        const t = 0.2 + rnd() * 0.65, sxp = (rnd() - 0.5) * (w + 0.6);
        b.add(new THREE.DodecahedronGeometry(0.14 + rnd() * 0.1, 0), std(STONE_DARK, 0.9), local(F, sxp, top + 0.1 + rise * (1 - t) + 0.08, sd * half * t, rnd(), rnd(), 0, 1, 0.6, 1));
      }
    }
    b.add(scaledBox(w + 1.15, 0.1, 0.4, 1), tin, local(F, 0, top + rise + 0.1, 0));
    // gable ends
    const gab = new THREE.BufferGeometry(), gp = [];
    for (const sx of [-1, 1]) gp.push(sx * w / 2, 0, -d / 2, sx * w / 2, 0, d / 2, sx * w / 2, rise, 0);
    gab.setAttribute('position', new THREE.Float32BufferAttribute(gp, 3)); gab.computeVertexNormals();
    b.add(gab, wallHigh, local(F, 0, top, 0), 2.4);
    const gab2 = gab.clone(); const pa = gab2.attributes.position;
    for (let i = 0; i < pa.count; i += 3) { const ax = pa.getX(i + 1), ay = pa.getY(i + 1), az = pa.getZ(i + 1); pa.setXYZ(i + 1, pa.getX(i + 2), pa.getY(i + 2), pa.getZ(i + 2)); pa.setXYZ(i + 2, ax, ay, az); }
    gab2.computeVertexNormals();
    b.add(gab2, wallHigh, local(F, 0, top, 0), 2.4);
  }
  // door: painted frame, stepped lintel, plank door with iron bands, stone step
  const doorX = lodge ? w * 0.18 : 0;
  b.add(scaledBox(1.35, 2.3, 0.18), tm, local(F, doorX, base + 1.14, d / 2 + 0.05));
  b.add(scaledBox(1.0, 2.02, 0.08, 0.8), m.planks, local(F, doorX, base + 1.01, d / 2 + 0.12));
  for (const yy of [0.5, 1.5]) b.add(scaledBox(0.95, 0.05, 0.02), steel(), local(F, doorX, base + yy, d / 2 + 0.17));
  b.add(scaledBox(1.9, 0.12, 0.42), tm, local(F, doorX, base + 2.36, d / 2 + 0.18));
  b.add(scaledBox(2.1, 0.07, 0.5), dark, local(F, doorX, base + 2.45, d / 2 + 0.2));
  b.add(scaledBox(1.8, 0.2, 0.9), m.plinth, local(F, doorX, base - 0.04, d / 2 + 0.5), 1.5);
  // windows on every side
  const surround = style !== 'stone';
  const n = Math.max(1, Math.floor((w - 1.4) / 2.1));
  for (let f = 0; f < floors; f++) {
    const wy = base + h * f + h * 0.52;
    const sur = surround && !(style === 'mixed' && f === 0);
    for (let k = 0; k < n; k++) {
      const wx = n === 1 ? w * 0.28 : lerp(-w / 2 + 1.25, w / 2 - 1.25, k / (n - 1));
      if (f === 0 && Math.abs(wx - doorX) < 1.4) continue;
      if (!(lodge && f === 0 && wx < -0.5)) sherpaWindow(b, F, wx, wy, d / 2, trim, windowMat, 1.2, 1.0, sur);
      sherpaWindow(b, frame(x, y, z, rot + Math.PI), -wx, wy, d / 2, trim, windowMat, 1.0, 0.9, sur);
    }
    if (d > 4.5) for (const sx of [1, -1]) sherpaWindow(b, frame(x, y, z, rot + sx * Math.PI / 2), 0, wy, w / 2, trim, windowMat, 0.9, 0.85, sur);
  }
  // upper-floor wooden balcony on big houses and lodges
  if (floors > 1 && (lodge || w > 8)) {
    const by = base + h;
    b.add(scaledBox(w - 0.6, 0.12, 1.1), m.planks, local(F, 0, by + 0.04, d / 2 + 0.55));
    for (let k = -w / 2 + 0.4; k <= w / 2 - 0.39; k += 0.32) b.add(scaledBox(0.05, 0.9, 0.05), tm, local(F, k, by + 0.5, d / 2 + 1.06));
    b.add(scaledBox(w - 0.6, 0.08, 0.1), tm, local(F, 0, by + 0.96, d / 2 + 1.06));
    for (const k of [-w / 2 + 0.35, w / 2 - 0.35]) b.add(scaledBox(0.12, 0.12, 1.1), m.wood(0x4a3220), local(F, k, by - 0.06, d / 2 + 0.55));
  }
  // lodge: glass-fronted dining room on the ground floor (where trekkers sit in the sun)
  const extra = [];
  if (lodge) {
    const sw = w * 0.5, sd2 = 2.4, sx0 = -w / 2 + sw / 2 + 0.1, sh = 2.5;
    b.add(scaledBox(sw, 0.5, sd2), m.plinth, local(F, sx0, base + 0.05, d / 2 + sd2 / 2), 1.5);
    b.add(new THREE.BoxGeometry(sw - 0.1, sh - 0.6, 0.04), windowMat, local(F, sx0, base + 0.3 + (sh - 0.6) / 2 + 0.05, d / 2 + sd2 - 0.03));
    for (const sx of [-1, 1]) b.add(new THREE.BoxGeometry(0.04, sh - 0.6, sd2 - 0.1), windowMat, local(F, sx0 + sx * (sw / 2 - 0.03), base + 0.35 + (sh - 0.6) / 2, d / 2 + sd2 / 2));
    for (let k = 0; k <= 6; k++) b.add(scaledBox(0.08, sh - 0.5, 0.1), tm, local(F, sx0 - sw / 2 + (k * sw) / 6, base + 0.3 + (sh - 0.5) / 2, d / 2 + sd2 - 0.03));
    b.add(scaledBox(sw, 0.08, 0.12), tm, local(F, sx0, base + 1.35, d / 2 + sd2 - 0.03));
    b.add(tinSheet(sw + 0.4, sd2 + 0.4), m.tin(roof), local(F, sx0, base + sh + 0.12, d / 2 + sd2 / 2, 0.1, 0, 0), 1.2);
    b.add(scaledBox(sw + 0.4, 0.14, 0.06), tm, local(F, sx0, base + sh - 0.02, d / 2 + sd2 + 0.2));
    extra.push({ lx: sx0, lz: d / 2 + sd2 / 2, hw: sw / 2 + 0.1, hd: sd2 / 2 + 0.1 });
  }
  // stone chimney with a soot-dark top
  const chx = w / 2 - 1.0, chz = -d / 4;
  b.add(scaledBox(0.6, 1.6, 0.6), m.masonry, local(F, chx, top + rise * 0.4 + 0.6, chz), 1.5);
  b.add(scaledBox(0.7, 0.12, 0.7), dark, local(F, chx, top + rise * 0.4 + 1.45, chz));
  // roof clutter: black water tank, a solar panel tilted to the south
  if (!flat && rnd() < 0.7) {
    b.add(new THREE.CylinderGeometry(0.55, 0.55, 1.1, 16), std(0x16181a, 0.45), local(F, -w / 2 + 1.2, top + rise * 0.55 + 0.75, -d / 4));
    b.add(new THREE.CylinderGeometry(0.2, 0.2, 0.1, 12), std(0x16181a, 0.45), local(F, -w / 2 + 1.2, top + rise * 0.55 + 1.35, -d / 4));
  }
  if (rnd() < 0.55) {
    const py = top + (flat ? 1.1 : rise * 0.5 + 0.55);
    b.add(scaledBox(1.6, 0.05, 1.0), std(0x1a2a4a, 0.25, { metalness: 0.4 }), local(F, 0.6, py, flat ? 0 : -d / 4 + 0.2, -0.45, 0, 0));
    b.add(scaledBox(1.64, 0.03, 1.04), steel(), local(F, 0.6, py - 0.03, flat ? 0 : -d / 4 + 0.2, -0.45, 0, 0));
  }
  // firewood stacked against a side wall, under a scrap of tin
  if (rnd() < 0.75) {
    const sx = rnd() < 0.5 ? -1 : 1, wl = 1.6 + rnd() * 1.6;
    for (let r = 0; r < 5; r++) {
      const log = new THREE.CylinderGeometry(0.07, 0.07, 0.5, 6); log.rotateX(Math.PI / 2);
      for (let k = 0; k < Math.round(wl / 0.15); k++) b.add(log, m.wood(0x7a5a3a + (k % 3) * 0x050302), local(F, sx * (w / 2 + 0.32), base + 0.07 + r * 0.13, -d / 2 + 0.4 + k * 0.15 + (r % 2) * 0.07, 0, Math.PI / 2, 0));
    }
    b.add(tinSheet(0.9, wl + 0.3), m.tin(0x8a8f94), local(F, sx * (w / 2 + 0.35), base + 0.85, -d / 2 + 0.4 + wl / 2, 0, Math.PI / 2, sx * 0.25), 1.2);
  }
  if (sign && scene) {
    const sm = signMesh(sign, Math.min(w * 0.78, 7), 1.05);
    const p = toWorld({ x, z, rot }, 0, d / 2 + 0.14);
    sm.position.set(p.x, y + base + (floors > 1 ? h : h - 0.05) - 0.05, p.z); sm.rotation.y = rot;
    if (floors > 1 && (lodge || w > 8)) { const q = toWorld({ x, z, rot }, 0, d / 2 + 1.13); sm.position.set(q.x, y + base + h + 0.55, q.z); }
    if (floors === 1) { sm.position.y = y + top + 0.25; const q = toWorld({ x, z, rot }, 0, d / 2 + 0.6); sm.position.x = q.x; sm.position.z = q.z; }
    scene.add(sm);
  }
  return { hw: w / 2 + 0.3, hd: d / 2 + 0.3, extra };
}

function houseY(x, z, rot, hw, hd) {
  const f = { x, z, rot }; let lo = 1e9, sum = 0;
  for (const [a, c] of [[-1, -1], [1, -1], [-1, 1], [1, 1], [0, 0]]) { const p = toWorld(f, a * hw, c * hd); const h = T.getHeight(p.x, p.z); sum += h; lo = Math.min(lo, h); }
  return Math.min(sum / 5 - 0.1, lo + 0.4);
}
function placeHouse(b, scene, opts, x, z, rot, yOverride) {
  const w = opts.w ?? 7, d = opts.d ?? 5;
  const y = yOverride ?? houseY(x, z, rot, w / 2 + 0.3, d / 2 + 0.3);
  const hs = buildHouse(b, x, y, z, rot, { ...opts, scene });
  colliders.push({ type: 'box', x, z, hw: hs.hw, hd: hs.hd, rot });
  for (const e of hs.extra) { const c = toWorld({ x, z, rot }, e.lx, e.lz); colliders.push({ type: 'box', x: c.x, z: c.z, hw: e.hw, hd: e.hd, rot }); }
  const door = toWorld({ x, z, rot }, opts.lodge ? w * 0.18 : 0, d / 2 + 1.6);
  return { door, y };
}
function houseFits(x, z, minTrail = 10, minGap = 10) {
  if (T.nearestTrail(x, z, false).d < minTrail) return false;
  if (T.riverDist(x, z) < 18) return false;
  for (const c of colliders) if (Math.hypot(c.x - x, c.z - z) < minGap) return false;
  if (T.inAirstrip(x, z, 10)) return false;
  return T.slopeAt(x, z) < 0.9;
}
function randomHouse(rnd, extra = {}) {
  const r = rnd(), style = r < 0.45 ? 'white' : r < 0.75 ? 'stone' : 'mixed';
  return { w: 6 + rnd() * 3, d: 4.6 + rnd() * 1.4, floors: rnd() < 0.45 ? 2 : 1, roof: ROOFS[(rnd() * ROOFS.length) | 0], trim: TRIMS[(rnd() * TRIMS.length) | 0],
    style, white: style === 'white', flat: rnd() < 0.15, seed: rnd(), ...extra };
}
function scatterHouses(b, scene, cx, cz, radius, count, rnd) {
  let placed = 0;
  for (let tries = 0; tries < 260 && placed < count; tries++) {
    const a = rnd() * Math.PI * 2, r = 12 + rnd() * radius;
    const x = cx + Math.cos(a) * r, z = cz + Math.sin(a) * r;
    if (!houseFits(x, z)) continue;
    const n = T.nearestTrail(x, z, false), tp = T.trailAt(n.s);
    const rot = Math.round(Math.atan2(tp.x - x, tp.z - z) / (Math.PI / 2)) * (Math.PI / 2);
    placeHouse(b, scene, randomHouse(rnd), x, z, rot);
    placed++;
  }
}
// Houses where real buildings stand (OpenStreetMap footprints, thinned out: the land is 1/3 size but the
// houses are full size), turned the way the real ones are and facing the trail.
function realHouses(b, scene, cx, cz, radius, max, rnd) {
  const list = MAP.buildings.filter(([x, z]) => Math.hypot(x - cx, z - cz) < radius)
    .sort((p, q) => Math.hypot(p[0] - cx, p[1] - cz) - Math.hypot(q[0] - cx, q[1] - cz));
  let n = 0;
  for (const [x, z, ang, area, lodge] of list) {
    if (n >= max) break;
    if (!houseFits(x, z, 7, 9.5)) continue;
    const tn = T.nearestTrail(x, z, false), tp = T.trailAt(tn.s);
    let rot = ang - Math.PI / 2;
    if (Math.sin(rot) * (tp.x - x) + Math.cos(rot) * (tp.z - z) < 0) rot += Math.PI;
    const w = clamp(Math.sqrt(area * 1.6), 6, 11), d = clamp(area / w, 4.6, 7.5);
    placeHouse(b, scene, randomHouse(rnd, { w, d, floors: lodge ? 2 + (rnd() < 0.3 ? 1 : 0) : rnd() < 0.45 ? 2 : 1, lodge: !!lodge && w > 8.5 }), x, z, rot);
    n++;
  }
}
function housesAlong(b, scene, list, rnd, minTrail = 8) {
  for (const [s, side, off] of list) {
    const q = besideTrail(Math.max(0, s), side, off);
    if (!houseFits(q.x, q.z, minTrail)) continue;
    placeHouse(b, scene, randomHouse(rnd), q.x, q.z, q.rot);
  }
}
// dry-stone field walls & potato plots
function fields(b, scene, cx, cz, radius, n, rnd) {
  const m = mats();
  for (let k = 0; k < n; k++) {
    const a = rnd() * 6.28, r = 18 + rnd() * radius, x = cx + Math.cos(a) * r, z = cz + Math.sin(a) * r;
    if (!houseFits(x, z, 6, 9) || T.slopeAt(x, z) > 0.45) continue;
    const rot = rnd() * 3, w = 7 + rnd() * 5, d = 5 + rnd() * 4, y = T.getHeight(x, z);
    const F = frame(x, y, z, rot);
    for (const [lx, lz, ww, dd] of [[0, d / 2, w, 0.6], [0, -d / 2, w, 0.6], [w / 2, 0, 0.6, d], [-w / 2, 0, 0.6, d]]) {
      if (lz === d / 2 && rnd() < 0.5) continue;
      b.add(new THREE.BoxGeometry(ww, 1.1, dd), m.masonry, local(F, lx, 0.2, lz), 1.8);
    }
    for (let r2 = 0; r2 < Math.floor(d / 0.9) - 1; r2++) b.add(scaledBox(w - 1, 0.25, 0.45), pbr('dirt', 0x8a7a60), local(F, 0, 0.05, -d / 2 + 0.9 + r2 * 0.9), 0);
  }
}

// ---------- prayer flags ----------
const FLAG_COLORS = [0x2a6fdb, 0xf4f4ee, 0xd8372a, 0x2e9b4b, 0xf2c12e].map((c) => new THREE.Color(c));
export class Flags {
  constructor() { this.data = []; this.linePts = []; }
  addPath(points, spacing = 0.55, white = false) {
    let acc = 0, ci = 0;
    for (let i = 0; i < points.length - 1; i++) {
      const a = points[i], b = points[i + 1], seg = a.distanceTo(b);
      const dir = b.clone().sub(a).normalize();
      while (acc < seg) {
        this.data.push({ p: a.clone().lerp(b, acc / seg), dir: dir.clone(), c: white ? 1 : ci++ % 5, ph: Math.random() * 6.28 });
        acc += spacing;
      }
      acc -= seg;
      this.linePts.push(a.x, a.y, a.z, b.x, b.y, b.z);
    }
  }
  addLine(a, b, sag = 0.8, white = false) {
    const n = Math.max(2, Math.ceil(a.distanceTo(b) / 1.5)), pts = [];
    for (let k = 0; k <= n; k++) {
      const t = k / n, p = a.clone().lerp(b, t);
      p.y -= sag * 4 * t * (1 - t);
      pts.push(p);
    }
    this.addPath(pts, 0.55, white);
  }
  build(scene) {
    const geo = new THREE.PlaneGeometry(0.42, 0.36, 2, 2);
    geo.translate(0, -0.2, 0);
    const t = tex('fabric');
    const mat = new THREE.MeshStandardMaterial({ side: THREE.DoubleSide, roughness: 0.9, map: t.map, normalMap: t.normalMap, transparent: true, opacity: 0.94 });
    this.mesh = new THREE.InstancedMesh(geo, mat, this.data.length);
    this.mesh.castShadow = true; this.mesh.frustumCulled = false;
    const up = new THREE.Vector3(0, 1, 0), y = new THREE.Vector3(), z = new THREE.Vector3(), m = new THREE.Matrix4();
    const fade = new THREE.Color();
    this.q0 = this.data.map((f, i) => {
      y.copy(up).addScaledVector(f.dir, -up.dot(f.dir)).normalize();
      z.crossVectors(f.dir, y);
      m.makeBasis(f.dir, y, z);
      fade.copy(FLAG_COLORS[f.c]).lerp(new THREE.Color(0xe8e2d0), Math.random() * 0.35); // sun-bleached
      this.mesh.setColorAt(i, fade);
      return new THREE.Quaternion().setFromRotationMatrix(m);
    });
    scene.add(this.mesh);
    const lg = new THREE.BufferGeometry();
    lg.setAttribute('position', new THREE.Float32BufferAttribute(this.linePts, 3));
    scene.add(new THREE.LineSegments(lg, new THREE.LineBasicMaterial({ color: 0x5a5a5a })));
    this._q = new THREE.Quaternion(); this._m = new THREE.Matrix4(); this._one = new THREE.Vector3(1, 1, 1);
    this.update(0);
  }
  update(t, camPos) {
    const wind = 1 + 0.5 * Math.sin(t * 0.31);
    for (let i = 0; i < this.data.length; i++) {
      const f = this.data[i];
      if (camPos && t > 0 && Math.abs(f.p.x - camPos.x) + Math.abs(f.p.z - camPos.z) > 300) continue;
      const ang = 0.35 * wind + Math.sin(t * 2.7 + f.ph) * 0.4 * wind + Math.sin(t * 7.3 + f.ph * 2) * 0.12;
      this._q.setFromAxisAngle(f.dir, ang).multiply(this.q0[i]);
      this._m.compose(f.p, this._q, this._one);
      this.mesh.setMatrixAt(i, this._m);
    }
    this.mesh.instanceMatrix.needsUpdate = true;
  }
}
function pole(scene, x, z, h = 4) {
  const y = T.getHeight(x, z);
  mesh(scene, new THREE.CylinderGeometry(0.06, 0.1, h + 0.6, 8), mats().wood(0x6e4a2a), x, y + h / 2 - 0.3, z);
  return new THREE.Vector3(x, y + h, z);
}
function trailFlags(scene, flags, s, half = 5) {
  const p = T.trailAt(s), f = { x: p.x, z: p.z, rot: Math.atan2(p.dx, p.dz) };
  const a = toWorld(f, -half, 0), b = toWorld(f, half, 0);
  flags.addLine(pole(scene, a.x, a.z, 4.8), pole(scene, b.x, b.z, 4.8), 0.7);
}

// ---------- chortens & mani walls ----------
function eyesTexture() {
  const c = document.createElement('canvas'); c.width = 256; c.height = 128;
  const g = c.getContext('2d');
  g.fillStyle = '#d9b44a'; g.fillRect(0, 0, 256, 128);
  g.strokeStyle = '#1b2440'; g.fillStyle = '#1b2440'; g.lineWidth = 7; g.lineCap = 'round';
  for (const sx of [-1, 1]) {
    const cx = 128 + sx * 52;
    g.beginPath(); g.moveTo(cx - 34, 52); g.quadraticCurveTo(cx, 30, cx + 34, 52); g.stroke();        // brow
    g.beginPath(); g.ellipse(cx, 70, 30, 11, 0, 0, Math.PI * 2); g.fillStyle = '#f4f0e4'; g.fill(); g.stroke();
    g.beginPath(); g.arc(cx, 70, 9, 0, Math.PI * 2); g.fillStyle = '#1b2440'; g.fill();
  }
  g.lineWidth = 6; g.beginPath(); g.moveTo(128, 70); g.bezierCurveTo(140, 82, 116, 92, 130, 104); g.stroke(); // 'nose'
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}
let _eyes = null;
export function makeChorten(scale = 1) {
  const g = new THREE.Group(), m = mats();
  const tiers = [[3.6, 1.2, -0.1], [3.1, 0.55, 0.78], [2.7, 0.45, 1.28], [2.35, 0.35, 1.68]];
  for (const [w, h, y] of tiers) mesh(g, scaledBox(w, h, w, 1.6), m.white, 0, y, 0);
  const prof = [];
  for (let i = 0; i <= 16; i++) { const a = (i / 16) * Math.PI / 2; prof.push(new THREE.Vector2(Math.cos(a) * 1.15 + 0.001, 1.85 + Math.sin(a) * 1.05)); }
  prof.unshift(new THREE.Vector2(1.18, 1.85));
  mesh(g, new THREE.LatheGeometry(prof, 32), m.white, 0, 0, 0);
  if (!_eyes) _eyes = new THREE.MeshStandardMaterial({ map: eyesTexture(), roughness: 0.55 });
  const gold = std(0xc99a3a, 0.32, { metalness: 0.85 });
  const harm = new THREE.Mesh(new THREE.BoxGeometry(0.95, 0.75, 0.95), [_eyes, _eyes, gold, gold, _eyes, _eyes]);
  harm.position.y = 3.25; harm.castShadow = true; g.add(harm);
  mesh(g, new THREE.BoxGeometry(1.15, 0.12, 1.15), gold, 0, 3.68, 0);
  for (let k = 0; k < 13; k++) mesh(g, new THREE.CylinderGeometry(0.42 - k * 0.022, 0.44 - k * 0.022, 0.1, 20), gold, 0, 3.8 + k * 0.13, 0);
  mesh(g, new THREE.CylinderGeometry(0.42, 0.18, 0.18, 20), gold, 0, 5.55, 0);
  mesh(g, new THREE.SphereGeometry(0.12, 14, 10), gold, 0, 5.72, 0);
  mesh(g, new THREE.ConeGeometry(0.06, 0.3, 10), gold, 0, 5.95, 0);
  g.scale.setScalar(scale);
  return g;
}
function maniTexture() {
  const c = document.createElement('canvas'); c.width = 1024; c.height = 128;
  const g = c.getContext('2d');
  g.fillStyle = '#7f796f'; g.fillRect(0, 0, 1024, 128);
  for (let i = 0; i < 9; i++) {
    g.fillStyle = ['#8b857a', '#756f66', '#938c80'][i % 3];
    g.beginPath(); g.roundRect(i * 113 + 4, 8 + (i % 2) * 4, 105, 108 - (i % 3) * 6, 14); g.fill();
  }
  for (let i = 0; i < 3000; i++) { g.fillStyle = `rgba(${Math.random() < 0.5 ? '0,0,0' : '255,255,255'},${Math.random() * 0.08})`; g.fillRect(Math.random() * 1024, Math.random() * 128, 2, 2); }
  g.font = 'bold 54px Georgia, serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
  ['ༀ', 'མ', 'ཎི', 'པ', 'དྨེ', 'ཧཱུྃ', 'ༀ', 'མ', 'ཎི'].forEach((t, i) => {
    g.fillStyle = ['#efe7d2', '#e2bd55', '#efe7d2', '#d0624d', '#efe7d2', '#79acd9', '#efe7d2', '#e2bd55', '#efe7d2'][i];
    g.fillText(t, i * 113 + 56, 66);
  });
  const t = new THREE.CanvasTexture(c);
  t.wrapS = THREE.RepeatWrapping; t.colorSpace = THREE.SRGBColorSpace; t.repeat.set(1.4, 1); t.anisotropy = 8;
  return t;
}

function buildChorten(scene, flags) {
  const s = T.FEAT.chorten, p = T.trailAt(s);
  const g = makeChorten(1); g.position.set(p.x, p.y - 0.1, p.z); g.rotation.y = Math.atan2(p.dx, p.dz); scene.add(g);
  colliders.push({ type: 'circle', x: p.x, z: p.z, r: 2.0 });
  karmaZones.push({ id: 'chorten', name: 'chorten', x: p.x, z: p.z, fx: p.dx, fz: p.dz, half: 1.8, s, st: { inside: false } });
  const top = new THREE.Vector3(p.x, p.y + 5.8, p.z), f = { x: p.x, z: p.z, rot: Math.atan2(p.dx, p.dz) };
  for (const [lx, lz] of [[7, 7], [-7, 7], [7, -7], [-7, -7]]) { const w = toWorld(f, lx, lz); flags.addLine(top, pole(scene, w.x, w.z, 2.6), 0.6); }
}
function buildMani(scene, flags, s, id = 'mani', len = 11) {
  const p = T.trailAt(s), rot = Math.atan2(p.dx, p.dz);
  const a = T.trailAt(s - 6), b = T.trailAt(s + 6), grade = (b.y - a.y) / 12;
  const g = new THREE.Group(); g.position.set(p.x, p.y - 0.06, p.z); g.rotation.set(-Math.atan(grade), rot, 0, 'YXZ'); scene.add(g);
  const m = mats();
  mesh(g, scaledBox(1.3, 2.4, len, 1.2), m.masonry, 0, 0, 0);
  mesh(g, scaledBox(1.55, 0.22, len + 0.25, 1.2), m.masonry, 0, 1.28, 0);
  const tx = maniTexture();
  for (const side of [1, -1]) {
    const pl = new THREE.Mesh(new THREE.PlaneGeometry(len - 0.6, 0.85), new THREE.MeshStandardMaterial({ map: tx, roughness: 0.9, normalMap: tex('masonry').normalMap }));
    pl.position.set(side * 0.66, 0.6, 0); pl.rotation.y = side * Math.PI / 2; g.add(pl);
  }
  const ends = [];
  for (const zs of [-1, 1]) {
    const c = makeChorten(0.42); c.position.set(0, -0.05, zs * (len / 2 + 0.9)); g.add(c);
    ends.push(new THREE.Vector3(0, 2.5, zs * (len / 2 + 0.9)));
  }
  g.updateMatrixWorld(true);
  const [e0, e1] = ends.map((v) => v.applyMatrix4(g.matrixWorld));
  flags.addLine(e0, e1, 0.35);
  const f = { x: p.x, z: p.z, rot };
  for (const [lx, lz, e] of [[5, -len / 2 - 5, e0], [-5, -len / 2 - 5, e0], [5, len / 2 + 5, e1], [-5, len / 2 + 5, e1]]) {
    const w = toWorld(f, lx, lz); flags.addLine(e, pole(scene, w.x, w.z, 2.4), 0.4);
  }
  colliders.push({ type: 'box', x: p.x, z: p.z, hw: 0.95, hd: len / 2 + 1.7, rot });
  karmaZones.push({ id, name: 'mani wall', x: p.x, z: p.z, fx: p.dx, fz: p.dz, half: len / 2 + 1.6, s, st: { inside: false } });
}

// ---------- Lukla ----------
function buildAirstrip(scene, b) {
  const A = T.AIRSTRIP;
  const ang = Math.atan2(A.h1 - A.h0, A.hd * 2);
  const g = new THREE.Group();
  g.position.set(A.x, (A.h0 + A.h1) / 2 + 0.1, A.z); g.rotation.set(-ang, A.rot, 0, 'YXZ'); scene.add(g);
  const len = A.hd * 2 / Math.cos(ang);
  mesh(g, scaledBox(22, 0.4, len, 4), pbr('gravel', 0x77757a, { roughness: 0.9 }), 0, 0, 0);
  const paint = std(0xeeeeea, 0.7);
  for (let k = 0; k < 14; k++) mesh(g, new THREE.BoxGeometry(0.5, 0.42, 6), paint, 0, 0.02, -len / 2 + 12 + k * 13);
  for (let k = -4; k <= 4; k++) mesh(g, new THREE.BoxGeometry(1.2, 0.42, 5), paint, k * 2.1, 0.02, -len / 2 + 4);
  // A twin-prop STOL plane parked at the top of the strip, nose pointing down the runway.
  const p = new THREE.Group(); p.position.set(-5, 0.2, len / 2 - 22); g.add(p);
  const white = std(0xf2f2f0, 0.35, { metalness: 0.2 }), red = std(0xb8322a, 0.4, { metalness: 0.2 }), dark = std(0x1a2230, 0.1);
  const fus = [];
  for (const [z, r] of [[-7, 0.05], [-6.6, 0.6], [-5.6, 0.95], [-4, 1.08], [3, 1.08], [5.5, 0.6], [6.8, 0.3]]) fus.push(new THREE.Vector2(r, z));
  const fg = new THREE.LatheGeometry(fus, 24); fg.rotateX(Math.PI / 2); fg.scale(1, 1.05, 1);
  mesh(p, fg, white, 0, 1.75, 0);
  mesh(p, new THREE.BoxGeometry(2.0, 0.28, 9.6), red, 0, 1.6, -0.6).scale.set(1.1, 1, 1);
  mesh(p, new THREE.BoxGeometry(1.6, 0.42, 0.7), dark, 0, 2.3, -5.4).rotation.x = -0.5;
  mesh(p, roundBoxLike(17.5, 0.26, 2.0), white, 0, 2.9, -1.6);
  for (const sx of [-3.2, 3.2]) {
    const n = mesh(p, new THREE.CylinderGeometry(0.42, 0.48, 2.6, 16), white, sx, 2.55, -2.6); n.rotation.x = Math.PI / 2;
    mesh(p, new THREE.BoxGeometry(0.12, 2.6, 0.18), std(0x222222, 0.5), sx, 2.55, -3.95);
  }
  mesh(p, new THREE.BoxGeometry(0.26, 2.8, 2.4), red, 0, 3.6, 5.2);
  mesh(p, roundBoxLike(6, 0.2, 1.6), white, 0, 2.6, 5.6);
  for (const sx of [-1.4, 1.4]) mesh(p, new THREE.CylinderGeometry(0.35, 0.35, 0.25, 14).rotateZ(Math.PI / 2), std(0x151515, 0.8), sx, 0.4, -1);
  mesh(p, new THREE.CylinderGeometry(0.3, 0.3, 0.22, 14).rotateZ(Math.PI / 2), std(0x151515, 0.8), 0, 0.35, -5.5);
  const side = T.airstripLocal(T.LUKLA.x, T.LUKLA.z).lx > 0 ? 1 : -1, af = { x: A.x, z: A.z, rot: A.rot };
  const tp = toWorld(af, side * (A.hw + 10), -A.hd * 0.3);
  placeHouse(b, scene, { w: 16, d: 6, floors: 1, roof: 0xa8362b, sign: ['TENZING–HILLARY AIRPORT'] }, tp.x, tp.z, A.rot - side * Math.PI / 2);
}
function roundBoxLike(w, h, d) { const g = new THREE.CapsuleGeometry(h / 2, w - h, 4, 12); g.rotateZ(Math.PI / 2); g.scale(1, 1, d / h); return g; }

function buildGate(scene, flags, s, lines, roofColor = 0x2f7a45) {
  const p = T.trailAt(s), rot = Math.atan2(p.dx, p.dz), f = { x: p.x, z: p.z, rot };
  const g = new THREE.Group(); g.position.set(p.x, T.getHeight(p.x, p.z) - 0.1, p.z); g.rotation.y = rot; scene.add(g);
  const m = mats();
  for (const sx of [-2.6, 2.6]) {
    mesh(g, scaledBox(1.05, 5.2, 1.05, 1.5), m.white, sx, 2.1, 0);
    mesh(g, scaledBox(1.15, 0.4, 1.15), m.wood(0x8e2a22), sx, 3.9, 0);
    mesh(g, scaledBox(1.35, 0.8, 1.35, 1.5), m.masonry, sx, 0.1, 0);
    const w = toWorld(f, sx, 0); colliders.push({ type: 'circle', x: w.x, z: w.z, r: 0.78 });
  }
  mesh(g, scaledBox(6.6, 0.9, 1.3), m.wood(0x8e2a22), 0, 4.9, 0);
  mesh(g, scaledBox(6.9, 0.18, 1.5), std(0xd9a93a, 0.4, { metalness: 0.6 }), 0, 5.44, 0);
  for (const sd of [1, -1]) mesh(g, scaledBox(7.6, 0.06, 1.25, 1.2), m.tin(roofColor), 0, 5.8, sd * 0.5).rotation.x = sd * 0.5;
  for (const side of [1, -1]) {
    const sm = signMesh(lines, 4.8, 0.82, { size: 44 });
    sm.position.set(0, 4.9, side * 0.67); if (side < 0) sm.rotation.y = Math.PI; g.add(sm);
  }
  const top = (sx) => { const w = toWorld(f, sx, 0); return new THREE.Vector3(w.x, g.position.y + 5.6, w.z); };
  for (const sx of [-1, 1]) {
    const a = toWorld(f, sx * 9, 3), c = toWorld(f, sx * 9, -3);
    flags.addLine(top(sx * 3.2), pole(scene, a.x, a.z, 3.5), 0.9);
    flags.addLine(top(sx * 3.2), pole(scene, c.x, c.z, 3.5), 0.9);
  }
  return { g, f, y: g.position.y };
}

function buildLukla(scene, flags, rnd) {
  const b = new Batch();
  buildAirstrip(scene, b);
  const ls = besideTrail(14, 1, 11);
  const lodge = placeHouse(b, scene, { w: 11, d: 6.5, floors: 2, roof: 0x3c8a4e, trim: 0x2d4a2a, lodge: true, style: 'mixed', seed: 0.21, sign: ['HIMALAYAN SUNRISE LODGE', 'Lukla · ' + T.fmtAlt(T.LUKLA.h)] }, ls.x, ls.z, ls.rot);
  interactables.push({ id: 'lukla', x: lodge.door.x, z: lodge.door.z, r: 3.5, label: 'Enter Himalayan Sunrise Lodge', warm: true });
  addDoorLight(scene, lodge.door, lodge.y);
  housesAlong(b, scene, [[4, -1, 10], [24, -1, 10.5], [30, 1, 10], [50, -1, 10], [56, 1, 10.5], [-6, 1, 9]], rnd);
  realHouses(b, scene, T.LUKLA.x, T.LUKLA.z, 110, 40, rnd);
  fields(b, scene, T.LUKLA.x, T.LUKLA.z, 60, 8, rnd);
  b.flush(scene);
  for (let k = 0; k < 4; k++) {
    const a = rnd() * Math.PI * 2, x = T.LUKLA.x + Math.cos(a) * 60, z = T.LUKLA.z + Math.sin(a) * 60;
    flags.addLine(pole(scene, x, z, 5), pole(scene, x + 14, z + 6, 5), 1.2);
  }
  const p = ls.p;
  return { x: lodge.door.x + (p.x - lodge.door.x) * 0.45, z: lodge.door.z + (p.z - lodge.door.z) * 0.45, yaw: Math.atan2(p.dx, p.dz) };
}

function buildTap(scene) {
  const q = besideTrail(T.FEAT.tap, 1, 3.0), m = mats();
  const g = new THREE.Group(); g.position.set(q.x, T.getHeight(q.x, q.z) - 0.05, q.z); g.rotation.y = q.rot; scene.add(g);
  mesh(g, scaledBox(1.5, 0.35, 1.1, 1), m.masonry, 0, 0.1, 0);
  mesh(g, scaledBox(0.4, 1.15, 0.4, 1), m.masonry, 0, 0.7, -0.3);
  mesh(g, new THREE.CylinderGeometry(0.035, 0.035, 0.4, 10).rotateX(Math.PI / 2), steel(), 0, 1.0, -0.08);
  mesh(g, new THREE.CylinderGeometry(0.2, 0.17, 0.32, 18, 1, true), std(0x2a6fdb, 0.35), 0, 0.44, 0.15);
  const sm = signMesh(['DRINKING WATER'], 1.1, 0.28, { size: 60, bg: '#1f4f8a', fg: '#ffffff', border: null });
  sm.position.set(0, 1.45, -0.09); g.add(sm);
  colliders.push({ type: 'circle', x: q.x, z: q.z, r: 0.75 });
  interactables.push({ id: 'tap', x: q.x, z: q.z, r: 3.2, label: 'Fill your water bottle' });
}

// ---------- suspension bridges ----------
function buildBridge(scene, flags, B, rnd) {
  const rot = Math.atan2(B.ux, B.uz), rx = -B.uz, rz = B.ux, high = !!B.high;
  const P = (t, v, dy) => new THREE.Vector3(lerp(B.E.x, B.W.x, t) + rx * v, B.deckY(t) + dy, lerp(B.E.z, B.W.z, t) + rz * v);
  const st = steel(), m = mats();
  // deck: planks, or steel grating on the big bridge
  const n = Math.ceil(B.len / 0.34);
  const deckMat = high ? std(0x6f7377, 0.55, { metalness: 0.7 }) : m.planks;
  const planks = new THREE.InstancedMesh(scaledBox(1.9, 0.07, 0.3, 1.2), deckMat, n + 1);
  const d = new THREE.Object3D();
  for (let k = 0; k <= n; k++) {
    const t = k / n, slope = ((B.hW - B.hE) - B.sag * Math.PI * Math.cos(Math.PI * t)) / B.len;
    d.position.copy(P(t, 0, -0.04)); d.rotation.set(-Math.atan(slope), rot + (high ? 0 : (rnd() - 0.5) * 0.03), 0, 'YXZ'); d.updateMatrix();
    planks.setMatrixAt(k, d.matrix);
  }
  planks.castShadow = planks.receiveShadow = true; scene.add(planks);
  const tube = (fn, r = 0.035) => {
    const pts = []; for (let k = 0; k <= 48; k++) pts.push(fn(k / 48));
    const tm = new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 80, r, 8), st); tm.castShadow = true; scene.add(tm);
    return pts;
  };
  const rails = [];
  const railH = high ? 1.25 : 1.08;
  for (const v of [-0.95, 0.95]) {
    rails.push(tube((t) => P(t, v, railH), high ? 0.05 : 0.035));
    tube((t) => P(t, v, 0.08), 0.03);
    if (high) {
      // main cables hang from the tower tops, hangers drop to the deck edge
      const cab = tube((t) => { const q = P(t, v * 1.25, 0); q.y = lerp(B.hE, B.hW, t) + 3.4 - (B.sag + 3.0) * Math.sin(Math.PI * t) + 1.0; return q; }, 0.06);
      for (let k = 2; k < cab.length - 2; k += 2) {
        const a = cab[k], t = k / (cab.length - 1), bq = P(t, v, railH);
        const hm = new THREE.Mesh(new THREE.TubeGeometry(new THREE.LineCurve3(a, bq), 1, 0.015, 4), st); scene.add(hm);
      }
    }
    const nh = Math.ceil(B.len / 1.4);
    for (let k = 0; k <= nh; k++) {
      const q = P(k / nh, v, railH / 2 + 0.04);
      const hm = new THREE.Mesh(new THREE.BoxGeometry(0.03, railH, 0.03), st); hm.position.copy(q); scene.add(hm);
    }
    const pos = [], idx = [];
    for (let k = 0; k <= 48; k++) { const a = P(k / 48, v, 0.08), c = P(k / 48, v, railH); pos.push(a.x, a.y, a.z, c.x, c.y, c.z); if (k) { const i = (k - 1) * 2; idx.push(i, i + 1, i + 2, i + 1, i + 3, i + 2); } }
    const pg = new THREE.BufferGeometry(); pg.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); pg.setIndex(idx); pg.computeVertexNormals();
    scene.add(new THREE.Mesh(pg, new THREE.MeshStandardMaterial({ color: 0x9aa0a6, metalness: 0.6, roughness: 0.4, transparent: true, opacity: 0.25, side: THREE.DoubleSide, depthWrite: false })));
  }
  const tops = [];
  for (const [t, back] of [[0, -1], [1, 1]]) {
    const base = P(t, 0, 0), g = new THREE.Group(); g.position.copy(base); g.rotation.y = rot; scene.add(g);
    const th = high ? 5.0 : 2.7;
    mesh(g, scaledBox(high ? 5 : 3.6, high ? 8 : 3.4, high ? 4 : 2.6, 1.5), m.masonry, 0, high ? -4.1 : -1.75, back * 1.2);
    for (const sx of [-1.3, 1.3]) mesh(g, new THREE.BoxGeometry(0.3, th + 0.9, 0.3), st, sx, th / 2 + 0.2, back * 0.2);
    mesh(g, new THREE.BoxGeometry(2.9, 0.26, 0.32), st, 0, th + 0.1, back * 0.2);
    if (high) mesh(g, new THREE.BoxGeometry(2.9, 0.2, 0.3), st, 0, th * 0.55, back * 0.2);
    for (const sx of [-1.3, 1.3]) {
      const top = new THREE.Vector3(base.x + rx * sx, base.y + th + 0.15, base.z + rz * sx);
      tops.push(top);
      const anc = new THREE.Vector3(base.x + rx * sx * 1.7 + B.ux * back * (high ? 14 : 9), 0, base.z + rz * sx * 1.7 + B.uz * back * (high ? 14 : 9));
      anc.y = T.getHeight(anc.x, anc.z);
      mesh(scene, scaledBox(1.2, 1.2, 1.2, 1), m.masonry, anc.x, anc.y + 0.2, anc.z);
      scene.add(new THREE.Mesh(new THREE.TubeGeometry(new THREE.LineCurve3(top, anc.clone().add(new THREE.Vector3(0, 0.6, 0))), 1, 0.045, 6), st));
      flags.addLine(top, anc.clone().add(new THREE.Vector3(0, 0.8, 0)), 0.3);
    }
  }
  for (const r of rails) flags.addPath(r, high ? 0.42 : 0.5);
  if (high) for (const r of rails) flags.addPath(r.map((q) => q.clone().add(new THREE.Vector3(0, 0.45, 0))), 0.5, true); // white khata scarves
  flags.addLine(tops[0], tops[2], high ? 4.0 : 2.0);
  flags.addLine(tops[1], tops[3], high ? 4.0 : 2.0);
  return { P, rot };
}

// ---------- Phakding & Day 2 villages ----------
function teaTable(scene, f, lx, lz) {
  const m = mats(), w = toWorld(f, lx, lz);
  const tbl = new THREE.Group(); tbl.position.set(w.x, T.getHeight(w.x, w.z), w.z); tbl.rotation.y = f.rot; scene.add(tbl);
  mesh(tbl, scaledBox(2.2, 0.08, 1.0, 0.8), m.wood(0x8a5e38), 0, 0.8, 0);
  for (const sx of [-0.95, 0.95]) for (const sz of [-0.4, 0.4]) mesh(tbl, scaledBox(0.07, 0.8, 0.07), m.wood(0x6a4628), sx, 0.4, sz);
  for (const sz of [0.85, -0.85]) { mesh(tbl, scaledBox(2.2, 0.06, 0.34, 0.8), m.wood(0x6a4628), 0, 0.45, sz); }
  // thermos and cups
  mesh(tbl, new THREE.CylinderGeometry(0.07, 0.07, 0.32, 14), std(0xc33b2f, 0.3), -0.5, 1.0, 0);
  for (const cx of [0.2, 0.5]) mesh(tbl, new THREE.CylinderGeometry(0.04, 0.035, 0.09, 12), std(0xf3efe6, 0.3), cx, 0.88, 0.1);
  colliders.push({ type: 'box', x: w.x, z: w.z, hw: 1.2, hd: 1.1, rot: f.rot });
}
function buildTeahouse(b, scene, flags, s, opts, id, label) {
  const e = T.trailAt(s);
  const side = opts.side ?? 1, off = opts.off ?? 12;
  const q = besideTrail(s, side, off);
  const tea = placeHouse(b, scene, { w: 11, d: 7, floors: 2, lodge: true, style: 'mixed', seed: s * 0.37, ...opts }, q.x, q.z, q.rot);
  interactables.push({ id, x: tea.door.x, z: tea.door.z, r: 3.8, label, warm: true });
  addDoorLight(scene, tea.door, tea.y);
  const f = { x: q.x, z: q.z, rot: q.rot };
  teaTable(scene, f, 4, 6.4);
  const roofTop = (lx) => { const w = toWorld(f, lx, 0); return new THREE.Vector3(w.x, tea.y + 0.6 + 5.4 + 1.3, w.z); };
  for (const [lx, px, pz] of [[-5.5, -14, 10], [5.5, 14, 10]]) { const w = toWorld(f, px, pz); flags.addLine(roofTop(lx), pole(scene, w.x, w.z, 4.5), 1.1); }
  return { door: tea.door, f, y: tea.y, e };
}

function buildPhakding(scene, flags, rnd) {
  const b = new Batch();
  const sP = T.trail.marks.phakding;
  const end = T.trailAt(sP);
  const tx = end.x + end.dx * 10 - end.dz * 13, tz = end.z + end.dz * 10 + end.dx * 13;
  const rot = Math.atan2(-end.dx + end.dz * 0.9, -end.dz - end.dx * 0.9);
  const tea = placeHouse(b, scene, { w: 11, d: 7, floors: 2, roof: 0x2f6db5, trim: 0x23344f, lodge: true, style: 'white', seed: 0.43, sign: ["PEMA'S TEAHOUSE", 'Phakding · ' + T.fmtAlt(T.PHAKDING.h)] }, tx, tz, rot);
  interactables.push({ id: 'phakding', x: tea.door.x, z: tea.door.z, r: 3.8, label: "Enter Pema's Teahouse", warm: true });
  addDoorLight(scene, tea.door, tea.y);
  const f = { x: tx, z: tz, rot };
  teaTable(scene, f, 4, 6.2);
  housesAlong(b, scene, [[sP - 16, -1, 10], [sP - 38, -1, 10.5], [sP - 40, 1, 10], [sP - 62, 1, 10], [sP + 24, 1, 10], [sP + 40, -1, 10.5], [sP + 58, 1, 10]], rnd);
  realHouses(b, scene, T.PHAKDING.x, T.PHAKDING.z, 80, 18, rnd);
  fields(b, scene, T.PHAKDING.x, T.PHAKDING.z, 40, 7, rnd);
  b.flush(scene);
  const roofTop = (lx) => { const w = toWorld(f, lx, 0); return new THREE.Vector3(w.x, tea.y + 0.6 + 5.4 + 1.3, w.z); };
  for (const [lx, px, pz] of [[-5.5, -14, 10], [5.5, 14, 10], [-5.5, -12, -10], [5.5, 12, -10]]) { const w = toWorld(f, px, pz); flags.addLine(roofTop(lx), pole(scene, w.x, w.z, 4.5), 1.1); }
  const pema = toWorld(f, 3.3, 4.7); // beside the door, clear of the glass dining room
  const morning = toWorld(f, 0.5, 6.5);
  return { door: tea.door, pema: { x: pema.x, z: pema.z, yaw: f.rot }, morning: { x: morning.x, z: morning.z, yaw: Math.atan2(end.dx, end.dz) } };
}

function buildMonjo(scene, flags, rnd) {
  const b = new Batch();
  const gate = buildGate(scene, flags, T.FEAT.monjoGate, ['SAGARMATHA NATIONAL PARK', 'Entry checkpoint · Monjo · ' + T.fmtAlt(T.trailAt(T.FEAT.monjoGate).y)], 0xa8362b);
  // office with a window counter, just before the gate
  const q = besideTrail(T.FEAT.monjoGate - 9, 1, 8.5);
  const off = placeHouse(b, scene, { w: 8, d: 5, floors: 1, roof: 0x3c8a4e, trim: 0x2d4a2a, style: 'stone', seed: 0.77, sign: ['NATIONAL PARK OFFICE', 'Permits · Rs 3,000'] }, q.x, q.z, q.rot);
  interactables.push({ id: 'monjo', x: off.door.x, z: off.door.z, r: 3.6, label: 'Show passport & buy the National Park permit' });
  addDoorLight(scene, off.door, off.y);
  // boom barrier across the gate
  const g = gate.g, boom = new THREE.Group(); boom.position.set(-2.1, 1.2, 0.9); g.add(boom);
  mesh(boom, new THREE.BoxGeometry(4.3, 0.12, 0.12), std(0xe8e4dc, 0.5), 2.15, 0, 0);
  for (let k = 0; k < 4; k++) mesh(boom, new THREE.BoxGeometry(0.5, 0.13, 0.13), std(0xc0302a, 0.5), 0.5 + k * 1.05, 0, 0);
  const bw = toWorld(gate.f, 0, 0.9);
  const barrier = { type: 'box', x: bw.x, z: bw.z, hw: 2.0, hd: 0.25, rot: gate.f.rot, off: false };
  colliders.push(barrier);
  housesAlong(b, scene, [[T.FEAT.monjo - 30, 1, 10], [T.FEAT.monjo - 10, -1, 9], [T.FEAT.monjo + 12, 1, 10], [T.FEAT.monjo + 26, -1, 10], [T.FEAT.monjo + 70, 1, 10]], rnd);
  realHouses(b, scene, T.MONJO.x, T.MONJO.z, 55, 10, rnd);
  fields(b, scene, T.MONJO.x, T.MONJO.z, 35, 6, rnd);
  b.flush(scene);
  return { boom, barrier, open: false };
}
function buildJorsale(scene, flags, rnd) {
  const b = new Batch();
  const tea = buildTeahouse(b, scene, flags, T.FEAT.jorsale, { side: -1, off: 11.5, roof: 0xa8362b, trim: 0x4a1f1a, sign: ['NAMASTE GUEST HOUSE', 'Jorsale · Last village before Namche'] }, 'jorsale', 'Lunch at Namaste Guest House');
  housesAlong(b, scene, [[T.FEAT.jorsale - 24, 1, 10], [T.FEAT.jorsale + 18, -1, 10], [T.FEAT.jorsale + 22, 1, 10], [T.FEAT.jorsale + 46, -1, 10.5]], rnd);
  realHouses(b, scene, T.JORSALE.x, T.JORSALE.z, 45, 8, rnd);
  fields(b, scene, T.JORSALE.x, T.JORSALE.z, 30, 5, rnd);
  b.flush(scene);
  return tea;
}
function buildBenkar(scene, flags, rnd) {
  const b = new Batch();
  housesAlong(b, scene, [[T.FEAT.benkar - 14, 1, 10], [T.FEAT.benkar + 6, -1, 9.5], [T.FEAT.benkar + 24, 1, 10]], rnd);
  realHouses(b, scene, T.BENKAR.x, T.BENKAR.z, 45, 8, rnd);
  b.flush(scene);
  trailFlags(scene, flags, T.FEAT.benkar + 2);
}

// Waterfall pouring down the east wall opposite Benkar.
function buildWaterfall(scene) {
  // find the river beside Benkar, then climb the far wall from its bank
  let best = null;
  for (const R of T.RIVERS) for (const p of R.pts) { const d = Math.hypot(p.x - T.BENKAR.x, p.z - T.BENKAR.z); if (!best || d < best.d) best = { d, p, R }; }
  const rp = best.p, ax = (rp.x - T.BENKAR.x) / best.d, az = (rp.z - T.BENKAR.z) / best.d, px = -az, pz = ax;
  const pts = [];
  for (let t = 70; t > best.R.w + 4; t -= 2) { const x = rp.x + ax * t + px * Math.sin(t * 0.08) * 2, z = rp.z + az * t + pz * Math.sin(t * 0.08) * 2; pts.push(new THREE.Vector3(x, T.getHeight(x, z) + 0.35, z)); }
  const pos = [], uv = [], idx = [];
  let s = 0;
  pts.forEach((p, i) => {
    if (i) s += p.distanceTo(pts[i - 1]);
    const w = 1.6 + i * 0.05;
    pos.push(p.x - px * w, p.y, p.z - pz * w, p.x + px * w, p.y, p.z + pz * w); uv.push(0, s / 6, 1, s / 6);
    if (i) { const q = (i - 1) * 2; idx.push(q, q + 1, q + 2, q + 1, q + 3, q + 2); }
  });
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx); g.computeVertexNormals();
  const c = document.createElement('canvas'); c.width = 128; c.height = 256;
  const g2 = c.getContext('2d');
  for (let i = 0; i < 160; i++) {
    const x = Math.random() * 128, w = 2 + Math.random() * 7, a = 0.15 + Math.random() * 0.5;
    const gr = g2.createLinearGradient(0, 0, 0, 256);
    gr.addColorStop(0, `rgba(255,255,255,${a})`); gr.addColorStop(Math.random(), `rgba(235,245,250,${a * 0.3})`); gr.addColorStop(1, `rgba(255,255,255,${a})`);
    g2.fillStyle = gr; g2.fillRect(x, 0, w, 256);
  }
  const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.colorSpace = THREE.SRGBColorSpace;
  const m = new THREE.MeshStandardMaterial({ color: 0xffffff, map: t, roughness: 0.3, transparent: true, side: THREE.DoubleSide, depthWrite: false });
  scene.add(new THREE.Mesh(g, m));
  return (dt) => { t.offset.y += dt * 1.6; };
}

// Chautara: the stone rest platform porters set their loads on.
function buildChautara(scene, s) {
  const q = besideTrail(s, -1, 3.6), m = mats();
  const y = T.getHeight(q.x, q.z);
  const g = new THREE.Group(); g.position.set(q.x, y, q.z); g.rotation.y = q.rot; scene.add(g);
  mesh(g, scaledBox(4.2, 1.6, 2.4, 1.2), m.masonry, 0, -0.1, 0);
  mesh(g, scaledBox(4.4, 0.15, 2.6, 1), m.plinth, 0, 0.72, 0);
  colliders.push({ type: 'box', x: q.x, z: q.z, hw: 2.2, hd: 1.3, rot: q.rot });
  const stand = toWorld({ x: q.x, z: q.z, rot: q.rot }, 1.2, 2.4);
  return { x: stand.x, z: stand.z, yaw: q.rot, seat: { x: q.x, y: y + 0.8, z: q.z } };
}

// ---------- rest spots: benches, flat stones and chautaras along the trail, where you can sit ----------
export const seats = []; // { x, z, y (seat top), yaw (facing), kind, s }
function flatRock(r, seed) {
  const g = displace(new THREE.IcosahedronGeometry(r, 2), r * 0.18, 2.2, seed), p = g.attributes.position;
  for (let i = 0; i < p.count; i++) { // a flat top to sit on, and a flat bottom in the ground
    const y = p.getY(i);
    if (y > r * 0.45) p.setY(i, r * 0.45 + (y - r * 0.45) * 0.12);
    if (y < -r * 0.5) p.setY(i, -r * 0.5);
  }
  g.computeVertexNormals();
  return g;
}
function buildRestSpots(scene, rnd, avoid) {
  const b = new Batch(), m = mats(), rock = pbr('rock', 0xc4bdb0, { roughness: 0.9 });
  const seat = pbr('wood', 0x8a6440), L = T.trail.length;
  const KINDS = ['bench', 'stones', 'chautara', 'bench', 'stones'];
  let n = 0;
  for (let s = 170; s < L - 110; s += 210 + rnd() * 80) {
    if (avoid.some((a) => Math.abs(a - s) < 75)) continue;
    let q = null;
    for (const side of [-1, 1]) for (const off of [2.5, 3.1]) {
      if (q) continue;
      const c = besideTrail(s, side, off);
      if ([-14, -6, 0, 6, 14].some((d) => T.trailAt(s + d).bridge)) continue;
      if (T.riverDist(c.x, c.z) < T.riverWAt(c.x, c.z) + 7 || T.isBlocked(c.x, c.z)) continue;
      const h = [[-1.2, 0], [1.2, 0], [0, -0.7], [0, 0.7]].map(([lx, lz]) => { const w = toWorld(c, lx, lz); return T.getHeight(w.x, w.z); });
      const dh = Math.max(...h) - Math.min(...h);
      if (dh > 1.5) continue; // far too steep
      c.dh = dh; c.hTop = Math.max(...h); c.hLow = Math.min(...h);
      if (colliders.some((k) => Math.hypot(k.x - c.x, k.z - c.z) < (k.r || Math.max(k.hw || 0, k.hd || 0) || 1) + 2.4)) continue;
      if (T.nearestTrail(c.x, c.z, false).d < 1.8) continue; // not on the path itself
      q = c;
    }
    if (!q) continue;
    // on a slope only a built-up stone platform works: a chautara with its foundation stepping down the hill
    const steep = q.dh > 0.55, kind = steep ? 'chautara' : KINDS[n++ % KINDS.length];
    const y = steep ? q.hTop - 0.3 : T.getHeight(q.x, q.z) - 0.04;
    if (steep) b.add(scaledBox(3.3, q.hTop - q.hLow + 0.4, 1.9, 1.2), m.masonry, local(frame(q.x, y, q.z, q.rot), 0, -(q.hTop - q.hLow + 0.4) / 2 + 0.1, -0.1));
    const F = frame(q.x, y, q.z, q.rot); // local +z faces the trail
    const add = (lx, lz, top) => { const w = toWorld(q, lx, lz); seats.push({ x: w.x, z: w.z, y: y + top, yaw: q.rot, kind, s }); };
    if (kind === 'bench') {
      for (const sx of [-0.72, 0.72]) b.add(scaledBox(0.32, 0.6, 0.42, 0.8), m.masonry, local(F, sx, 0.13, 0));
      b.add(scaledBox(1.9, 0.07, 0.44, 1), seat, local(F, 0, 0.465, 0));
      b.add(scaledBox(1.9, 0.05, 0.08, 1), seat, local(F, 0, 0.44, 0.2)); // front lip
      add(-0.45, 0.02, 0.5); add(0.45, 0.02, 0.5);
      colliders.push({ type: 'box', x: q.x, z: q.z, hw: 0.95, hd: 0.25, rot: q.rot });
    } else if (kind === 'stones') {
      // stool-sized flat stones, so knees and feet stay clear in front; a bigger one behind to put a pack on
      const spots = [[-0.75, 0, 0.31], [0.7, 0.08, 0.3], [0.0, -0.9, 0.45]];
      spots.forEach(([lx, lz, r], i) => {
        if (i === 2 && rnd() < 0.4) return;
        const sy = i < 2 ? 1.5 : 1.0;
        b.add(flatRock(r, lx * 7 + s), rock, local(F, lx, r * 0.5 * sy - 0.03, lz, 0, (rnd() - 0.5) * 0.6, 0, 1.3, sy, 0.9));
        if (i < 2) add(lx, lz - 0.06, r * 1.425 - 0.02);
        colliders.push({ type: 'circle', ...toWorld(q, lx, lz), r: r * 1.1 });
      });
    } else { // chautara: a low stone platform where porters set down their loads and rest
      b.add(scaledBox(3.0, 0.95, 1.5, 1.2), m.masonry, local(F, 0, 0.12, -0.1));
      b.add(scaledBox(3.15, 0.1, 1.65, 1), m.plinth, local(F, 0, 0.62, -0.1));
      add(-0.75, 0.42, 0.67); add(0.75, 0.42, 0.67);
      colliders.push({ type: 'box', x: toWorld(q, 0, -0.1).x, z: toWorld(q, 0, -0.1).z, hw: 1.55, hd: 0.8, rot: q.rot });
    }
  }
  b.flush(scene);
  return seats;
}

function buildViewpoint(scene, flags, s) {
  const q = besideTrail(s, 1, 6), m = mats();
  const y = T.getHeight(q.x, q.z);
  const g = new THREE.Group(); g.position.set(q.x, y, q.z); g.rotation.y = q.rot + Math.PI; scene.add(g);
  mesh(g, scaledBox(2.4, 0.1, 0.5, 0.8), m.wood(0x7a5432), 0, 0.5, 0);
  for (const sx of [-1, 1]) mesh(g, scaledBox(0.3, 0.5, 0.45, 0.6), m.masonry, sx, 0.25, 0);
  const sm = signMesh(['EVEREST VIEWPOINT', 'Look north-east up the valley'], 1.7, 0.5, { size: 46, bg: '#2a4a2a' });
  sm.position.set(1.8, 1.4, 0); sm.rotation.y = Math.PI; g.add(sm);
  mesh(g, new THREE.CylinderGeometry(0.05, 0.05, 1.6, 8), m.wood(0x6e4a2a), 1.8, 0.8, 0.05);
  const a = toWorld({ x: q.x, z: q.z, rot: q.rot }, -5, 2), c = toWorld({ x: q.x, z: q.z, rot: q.rot }, 5, 2);
  flags.addLine(pole(scene, a.x, a.z, 4), pole(scene, c.x, c.z, 4), 0.8);
  return { x: q.x, z: q.z, s };
}

// ---------- Namche Bazaar ----------
function prayerWheels(scene, x, z, rot) {
  const m = mats(), y = T.getHeight(x, z);
  const g = new THREE.Group(); g.position.set(x, y, z); g.rotation.y = rot; scene.add(g);
  mesh(g, scaledBox(6, 0.5, 1.6, 1.2), m.masonry, 0, 0.1, 0);
  for (const sx of [-2.9, 2.9]) mesh(g, scaledBox(0.25, 2.6, 0.25), m.wood(0x7a2a20), sx, 1.4, 0.6);
  for (const sd of [1, -1]) mesh(g, scaledBox(6.8, 0.06, 1.2, 1.2), m.tin(0x3c8a4e), 0, 2.95, sd * 0.42).rotation.x = sd * 0.35;
  mesh(g, scaledBox(6.4, 0.2, 0.2), m.wood(0x7a2a20), 0, 2.7, 0.6);
  const wheels = [];
  const wm = std(0xb3312a, 0.4), gold = std(0xcf9f3c, 0.3, { metalness: 0.85 });
  for (let k = 0; k < 9; k++) {
    const w = new THREE.Group(); w.position.set(-2.4 + k * 0.6, 1.3, 0.25); g.add(w);
    mesh(w, new THREE.CylinderGeometry(0.22, 0.22, 0.75, 20), wm, 0, 0, 0);
    mesh(w, new THREE.CylinderGeometry(0.235, 0.235, 0.08, 20), gold, 0, 0.36, 0);
    mesh(w, new THREE.CylinderGeometry(0.235, 0.235, 0.08, 20), gold, 0, -0.36, 0);
    mesh(w, new THREE.CylinderGeometry(0.025, 0.025, 1.4, 6), gold, 0, 0, 0);
    wheels.push(w);
  }
  colliders.push({ type: 'box', x, z, hw: 3.1, hd: 0.9, rot });
  const front = toWorld({ x, z, rot }, 0, 1.6);
  interactables.push({ id: 'wheels', x: front.x, z: front.z, r: 3.2, label: 'Spin the prayer wheels (clockwise)' });
  return wheels;
}

function buildNamche(scene, flags, rnd) {
  const b = new Batch(), N = T.NAMCHE_BOWL, m = mats();
  // stupa at the entrance
  const sp = T.trailAt(T.FEAT.namcheStupa);
  const stupa = makeChorten(1.8); stupa.position.set(sp.x, sp.y - 0.15, sp.z); stupa.rotation.y = Math.atan2(sp.dx, sp.dz); scene.add(stupa);
  colliders.push({ type: 'circle', x: sp.x, z: sp.z, r: 3.6 });
  karmaZones.push({ id: 'stupa', name: 'stupa', x: sp.x, z: sp.z, fx: sp.dx, fz: sp.dz, half: 3.4, s: T.FEAT.namcheStupa, st: { inside: false } });
  const top = new THREE.Vector3(sp.x, sp.y + 10.5, sp.z), sf = { x: sp.x, z: sp.z, rot: Math.atan2(sp.dx, sp.dz) };
  for (let k = 0; k < 8; k++) { const a = (k / 8) * Math.PI * 2, w = toWorld(sf, Math.cos(a) * 13, Math.sin(a) * 13); flags.addLine(top, pole(scene, w.x, w.z, 3.2), 1.0); }

  // terraced amphitheatre of lodges
  const homes = [];
  for (let fl = 0; fl < N.rings; fl++) {
    const r = N.r0 + (fl + 0.38) * N.step, y = N.h + fl * N.rise;
    const da = 13.5 / r;
    for (let th = -1.35; th <= 1.35; th += da) {
      let nearLane = false;
      for (const l of T.NAMCHE_LANES) if (Math.abs(th - l) * r < 8) nearLane = true;
      if (nearLane) continue;
      if (fl === 0 && Math.abs(th) < 0.5) continue; // the big lodge goes here
      const { x, z } = T.bowlXZ(th, r);
      if (T.bowlTerrace(x, z).sector < 0.97) continue;
      homes.push({ x, z, y, rot: Math.atan2(N.x - x, N.z - z), fl });
    }
  }
  for (const h of homes) {
    const st = rnd(), o = randomHouse(rnd, { w: 7 + rnd() * 3.5, d: 6, floors: rnd() < 0.7 ? 2 : 3, style: st < 0.65 ? 'white' : st < 0.85 ? 'mixed' : 'stone', h: 2.6 });
    const hs = buildHouse(b, h.x, h.y - 0.05, h.z, h.rot, o);
    colliders.push({ type: 'box', x: h.x, z: h.z, hw: hs.hw, hd: hs.hd, rot: h.rot });
  }
  // the lodge on the lowest terrace, facing the trail
  const { x: lx, z: lz } = T.bowlXZ(0, N.r0 + 0.42 * N.step);
  const lodgeRot = Math.atan2(N.x - lx, N.z - lz);
  const lodge = buildHouse(b, lx, N.h - 0.05, lz, lodgeRot, { w: 13, d: 7, floors: 3, roof: 0x2f6db5, trim: 0x23344f, lodge: true, style: 'mixed', seed: 0.61, sign: ['YETI DAWN LODGE', 'Namche Bazaar · ' + T.fmtAlt(N.h)], scene });
  colliders.push({ type: 'box', x: lx, z: lz, hw: lodge.hw, hd: lodge.hd, rot: lodgeRot });
  for (const e of lodge.extra) colliders.push({ type: 'box', x: lx + e.lx, z: lz + e.lz, hw: e.hw, hd: e.hd, rot: lodgeRot });
  const door = toWorld({ x: lx, z: lz, rot: lodgeRot }, 13 * 0.18, 3.5 + 1.6);
  interactables.push({ id: 'namche', x: door.x, z: door.z, r: 3.8, label: 'Enter Yeti Dawn Lodge', warm: true });
  addDoorLight(scene, door, N.h, 9);
  // terrace retaining walls
  for (let fl = 1; fl <= N.rings; fl++) {
    const r = N.r0 + fl * N.step - 1.6, y = N.h + (fl - 1) * N.rise;
    for (let th = -1.5; th <= 1.5; th += 4.5 / r) {
      let nearLane = false;
      for (const l of T.NAMCHE_LANES) if (Math.abs(th - l) * r < 4.5) nearLane = true;
      if (nearLane) continue;
      const { x, z } = T.bowlXZ(th, r);
      if (T.bowlTerrace(x, z).sector < 0.9) continue;
      const F = frame(x, y + N.rise * 0.5 - 0.4, z, -th - N.ang);
      b.add(new THREE.BoxGeometry(4.7, N.rise + 0.8, 1.2), m.masonry, local(F, 0, 0, 0, -0.08), 2.2);
    }
  }
  // stone steps up the lanes
  for (const l of T.NAMCHE_LANES) {
    for (let r = N.r0 + 2; r < N.r0 + N.rings * N.step; r += 0.8) {
      const { x, z } = T.bowlXZ(l, r);
      const F = frame(x, T.getHeight(x, z) + 0.05, z, -l - N.ang);
      b.add(scaledBox(3.2, 0.25, 0.85, 1), m.plinth, local(F, 0, 0, 0), 0);
    }
  }
  // market stalls in the square
  const goods = [0xc0392b, 0x2a6fdb, 0xe2b33c, 0x2e8b57, 0x8e44ad, 0xd35400];
  const stalls = [];
  for (let k = 0; k < 6; k++) {
    const a = -0.9 + k * 0.36, { x, z } = T.bowlXZ(a, 15);
    const F = frame(x, N.h, z, Math.atan2(N.x - x, N.z - z));
    b.add(scaledBox(2.4, 0.08, 1.2), m.wood(0x7a5432), local(F, 0, 0.85, 0));
    for (const sx of [-1.1, 1.1]) for (const sz of [-0.5, 0.5]) b.add(scaledBox(0.07, 0.85, 0.07), m.wood(0x6a4628), local(F, sx, 0.42, sz));
    for (let g2 = 0; g2 < 5; g2++) b.add(new THREE.BoxGeometry(0.4, 0.18, 0.5), pbr('fabric', goods[(k + g2) % goods.length]), local(F, -0.9 + g2 * 0.45, 0.98, 0.1, 0, rnd() * 0.3, 0));
    for (const sx of [-1.2, 1.2]) b.add(scaledBox(0.06, 2.2, 0.06), m.wood(0x6a4628), local(F, sx, 1.1, -0.55));
    b.add(scaledBox(2.8, 0.04, 1.6, 1), pbr('fabric', goods[k]), local(F, 0, 2.2, 0, 0.18));
    const w = toWorld({ x, z, rot: Math.atan2(N.x - x, N.z - z) }, 0, 0);
    colliders.push({ type: 'box', x: w.x, z: w.z, hw: 1.3, hd: 0.7, rot: Math.atan2(N.x - x, N.z - z) });
    const sr = Math.atan2(N.x - x, N.z - z), kp = toWorld({ x, z, rot: sr }, 0, -1.25), fr = toWorld({ x, z, rot: sr }, 0, 1.5);
    stalls.push({ keeper: { x: kp.x, z: kp.z, yaw: sr }, front: { x: fr.x, z: fr.z, yaw: sr + Math.PI } });
  }
  b.flush(scene);
  const wp = toWorld({ x: N.x, z: N.z, rot: -N.ang }, 18, 6);
  const wheels = prayerWheels(scene, wp.x, wp.z, -Math.PI / 2 + 0.3 - N.ang);
  // flags criss-crossing the bowl
  for (let k = 0; k < 8; k++) {
    const a = -1.2 + rnd() * 2.4, a2 = a + (rnd() - 0.5) * 0.8, r1 = 30 + rnd() * 60, r2 = r1 + 10 + rnd() * 20;
    const q1 = T.bowlXZ(a, r1), q2 = T.bowlXZ(a2, r2), p1 = new THREE.Vector3(q1.x, 0, q1.z), p2 = new THREE.Vector3(q2.x, 0, q2.z);
    p1.y = T.getHeight(p1.x, p1.z) + 9; p2.y = T.getHeight(p2.x, p2.z) + 9;
    flags.addLine(p1, p2, 2);
  }
  const host = toWorld({ x: lx, z: lz, rot: lodgeRot }, -2.6, 4.8);
  return { door, wheels, stalls, host: { x: host.x, z: host.z, yaw: lodgeRot } };
}

// ---------- vegetation & boulders, with near/far detail levels ----------
function displace(geo, amp, freq, seed, flatBottom = false) {
  const p = geo.attributes.position, v = new THREE.Vector3();
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i);
    const n = (vnoise(v.x * freq + seed, v.z * freq + v.y * 0.7) - 0.5) * 2 + (vnoise(v.x * freq * 2.3 - seed, v.y * freq * 2.3) - 0.5);
    const l = v.length() || 1;
    v.multiplyScalar(1 + (n * amp) / l);
    if (flatBottom && v.y < -0.25) v.y = -0.25 + (v.y + 0.25) * 0.25;
    p.setXYZ(i, v.x, v.y, v.z);
  }
  geo.computeVertexNormals();
  return geo;
}
function scaleUV(g, su, sv) { const uv = g.attributes.uv; for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * su, uv.getY(i) * sv); return g; }
function windy(base, strength) {
  const m = base.clone();
  m.customProgramCacheKey = () => 'windy' + strength;
  m.onBeforeCompile = (sh) => {
    sh.uniforms.time = shared.time; sh.uniforms.wind = shared.wind;
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nuniform float time; uniform float wind;')
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        #ifdef USE_INSTANCING
          vec3 ip = vec3(instanceMatrix[3]);
        #else
          vec3 ip = vec3(0.0);
        #endif
        float sw = (sin(time * 1.3 + ip.x * 0.05 + ip.z * 0.07) + 0.4 * sin(time * 3.1 + ip.x * 0.3)) * ${strength.toFixed(3)} * wind * max(position.y - 1.0, 0.0);
        transformed.x += sw; transformed.z += sw * 0.6;`);
  };
  return m;
}

function treeParts() {
  const bark = pbr('bark', 0xffffff);
  const nt = tex('needles'), lt = tex('leaves');
  const needles = windy(new THREE.MeshStandardMaterial({ map: nt.map, normalMap: nt.normalMap, roughness: 0.85, side: THREE.DoubleSide }), 0.018);
  const leaves = windy(new THREE.MeshStandardMaterial({ map: lt.map, normalMap: lt.normalMap, roughness: 0.75 }), 0.025);
  const bloom = windy(std(0xd23a52, 0.6), 0.025);
  const T0 = (r0, r1, h, seg = 10, hs = 6) => scaleUV(new THREE.CylinderGeometry(r0, r1, h, seg, hs).translate(0, h / 2, 0), 2, h / 1.5);

  // blue pine / fir: layered drooping whorls
  const pineNear = [], pineFar = [];
  pineNear.push(displace(T0(0.06, 0.3, 8.5), 0.03, 2, 1));
  const whorl = [];
  for (let k = 0; k < 9; k++) {
    const t = k / 8, r = lerp(2.0, 0.45, t), y = 1.8 + t * 6.4;
    const c = new THREE.ConeGeometry(r, 1.7, 16, 3, true);
    const p = c.attributes.position;
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i), yy = p.getY(i), z = p.getZ(i), a = Math.atan2(z, x);
      const jag = 1 + 0.22 * Math.sin(a * 7 + k) + 0.12 * Math.sin(a * 13 + k * 2);
      const edge = (0.85 - yy) / 1.7;
      p.setXYZ(i, x * jag, yy - edge * edge * 0.45 * r, z * jag);
    }
    c.translate(0, y, 0); c.computeVertexNormals(); scaleUV(c, 3, 1);
    whorl.push(c);
  }
  pineNear.push(mergeGeometries(whorl));
  pineFar.push(new THREE.CylinderGeometry(0.1, 0.25, 2, 5).translate(0, 1, 0));
  pineFar.push(mergeGeometries([new THREE.ConeGeometry(2.0, 4.2, 8).translate(0, 3.6, 0), new THREE.ConeGeometry(1.3, 3.4, 8).translate(0, 6.3, 0)]));

  // broadleaf (oak / alder): trunk, limbs, lumpy crown
  const limbs = [T0(0.16, 0.3, 3.2)];
  for (const [a, tilt, l] of [[0, 0.6, 2.2], [2.1, 0.7, 2.0], [4.2, 0.55, 2.3]]) {
    const g = T0(0.06, 0.12, l, 7, 2); g.rotateZ(tilt); g.rotateY(a); g.translate(0, 2.8, 0); limbs.push(g);
  }
  const broadNear = [mergeGeometries(limbs)], crown = [];
  for (const [x, y, z, r] of [[0, 4.6, 0, 1.9], [1.3, 4.1, 0.4, 1.3], [-1.1, 4.2, -0.6, 1.4], [0.2, 5.6, 0.5, 1.3], [-0.4, 4.0, 1.2, 1.2], [0.7, 4.3, -1.2, 1.2]]) {
    const g = displace(new THREE.IcosahedronGeometry(r, 2), r * 0.22, 1.2, x * 3 + z); g.translate(x, y, z); scaleUV(g, 3, 3); crown.push(g);
  }
  broadNear.push(mergeGeometries(crown));
  const broadFar = [new THREE.CylinderGeometry(0.15, 0.25, 3.2, 5).translate(0, 1.6, 0), displace(new THREE.IcosahedronGeometry(2.3, 1), 0.3, 1, 3).translate(0, 4.6, 0)];

  // rhododendron: gnarled multi-stem with flower clusters
  const stems = [];
  for (const [a, tilt] of [[0, 0.25], [2.2, 0.35], [4.1, 0.3]]) { const g = T0(0.07, 0.14, 2.4, 7, 3); g.rotateZ(tilt); g.rotateY(a); stems.push(displace(g, 0.04, 2, a)); }
  const rhodoNear = [mergeGeometries(stems)], rcrown = [], flowers = [];
  for (const [x, y, z, r] of [[0, 2.6, 0, 1.4], [1.0, 2.2, 0.5, 1.0], [-0.9, 2.3, -0.4, 1.0], [0.3, 3.1, -0.6, 0.9]]) {
    const g = displace(new THREE.IcosahedronGeometry(r, 2), r * 0.2, 1.4, x * 5); g.translate(x, y, z); scaleUV(g, 3, 3); rcrown.push(g);
  }
  rhodoNear.push(mergeGeometries(rcrown));
  const fr = mulberry32(9);
  for (let k = 0; k < 26; k++) {
    const a = fr() * 6.28, e = fr() * 1.2 - 0.2, r = 1.15 + fr() * 0.3;
    const g = new THREE.IcosahedronGeometry(0.17 + fr() * 0.08, 1);
    g.translate(Math.cos(a) * Math.cos(e) * r, 2.5 + Math.sin(e) * r, Math.sin(a) * Math.cos(e) * r);
    flowers.push(g);
  }
  rhodoNear.push(mergeGeometries(flowers));
  const rhodoFar = [new THREE.CylinderGeometry(0.1, 0.15, 2, 5).translate(0, 1, 0), displace(new THREE.IcosahedronGeometry(1.7, 1), 0.2, 1, 5).translate(0, 2.5, 0)];
  const fl = mergeGeometries([0, 1, 2, 3, 4].map((k) => new THREE.IcosahedronGeometry(0.4, 0).translate(Math.cos(k * 1.3) * 1.5, 2.4 + (k % 2) * 0.6, Math.sin(k * 1.3) * 1.5)));
  rhodoFar.push(fl);

  return {
    pine: { near: [[pineNear[0], bark], [pineNear[1], needles]], far: [[pineFar[0], bark], [pineFar[1], needles]] },
    broad: { near: [[broadNear[0], bark], [broadNear[1], leaves]], far: [[broadFar[0], bark], [broadFar[1], leaves]] },
    rhodo: { near: [[rhodoNear[0], bark], [rhodoNear[1], leaves], [rhodoNear[2], bloom]], far: [[rhodoFar[0], bark], [rhodoFar[1], leaves], [rhodoFar[2], bloom]] },
  };
}
function rockParts() {
  const rm = pbr('rock', 0xd6d2ca, { roughness: 0.85 }), gran = pbr('rock', 0xf2efe8, { roughness: 0.7 });
  const out = {};
  for (let v = 0; v < 3; v++) {
    const near = displace(new THREE.IcosahedronGeometry(1, 3), 0.28, 1.3, v * 7.7, true); scaleUV(near, 2, 2);
    const far = displace(new THREE.IcosahedronGeometry(1, 1), 0.25, 1.3, v * 7.7, true);
    out['rock' + v] = { near: [[near, rm]], far: [[far, rm]] };
    out['gran' + v] = { near: [[near, gran]], far: [[far, gran]] };
  }
  return out;
}

class LOD {
  constructor(scene, parts, nearR = 170) {
    this.nearR = nearR; this.types = {};
    for (const [name, def] of Object.entries(parts)) {
      this.types[name] = { def, list: [], mats: null };
    }
    this.scene = scene; this.last = new THREE.Vector3(1e9, 0, 0);
  }
  add(type, x, y, z, s, r, sy = 1, tilt = 0) { this.types[type].list.push({ x, y, z, s, r, sy, tilt }); }
  build() {
    const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), v = new THREE.Vector3(), sc = new THREE.Vector3();
    for (const T0 of Object.values(this.types)) {
      const L = T0.list; if (!L.length) continue;
      T0.mats = new Float32Array(L.length * 16);
      L.forEach((t, i) => { e.set(t.tilt, t.r, t.tilt * 0.5); q.setFromEuler(e); v.set(t.x, t.y, t.z); sc.set(t.s, t.s * t.sy, t.s); m4.compose(v, q, sc); m4.toArray(T0.mats, i * 16); });
      T0.near = T0.def.near.map(([g, mat]) => { const im = new THREE.InstancedMesh(g, mat, L.length); im.castShadow = true; im.receiveShadow = true; im.count = 0; this.scene.add(im); return im; });
      T0.far = T0.def.far.map(([g, mat]) => { const im = new THREE.InstancedMesh(g, mat, L.length); im.castShadow = false; im.receiveShadow = true; im.frustumCulled = false; this.scene.add(im); return im; });
    }
  }
  update(cam, force = false) {
    if (!force && Math.abs(cam.x - this.last.x) + Math.abs(cam.z - this.last.z) < 12) return;
    this.last.copy(cam);
    const R2 = this.nearR * this.nearR;
    for (const T0 of Object.values(this.types)) {
      if (!T0.mats) continue;
      let nn = 0, nf = 0;
      const nA = T0.near.map((m) => m.instanceMatrix.array), fA = T0.far.map((m) => m.instanceMatrix.array);
      T0.list.forEach((t, i) => {
        const dx = t.x - cam.x, dz = t.z - cam.z, src = T0.mats.subarray(i * 16, i * 16 + 16);
        if (dx * dx + dz * dz < R2) { for (const a of nA) a.set(src, nn * 16); nn++; } else { for (const a of fA) a.set(src, nf * 16); nf++; }
      });
      for (const m of T0.near) { m.count = nn; m.instanceMatrix.needsUpdate = true; m.boundingSphere = null; }
      for (const m of T0.far) { m.count = nf; m.instanceMatrix.needsUpdate = true; }
    }
  }
}

function buildVegetation(scene) {
  const rnd = mulberry32(42);
  const trees = new LOD(scene, treeParts(), 160), rocks = new LOD(scene, rockParts(), 120);
  const nearVillage = (x, z, pad) => {
    for (const v of [[T.LUKLA, 75], [T.PHAKDING, 55], [T.BENKAR, 40], [T.MONJO, 45], [T.JORSALE, 42]]) if (Math.hypot(x - v[0].x, z - v[0].z) < v[1] + pad) return true;
    if (Math.hypot(x - T.NAMCHE.x, z - T.NAMCHE.z) < 140 + pad) return true;
    return T.inAirstrip(x, z, 20);
  };
  let total = 0;
  for (let k = 0; k < 100000 && total < 15000; k++) {
    const x = lerp(T.X0 + 20, T.X1 - 20, rnd()), z = lerp(T.Z0 + 20, T.Z1 - 20, rnd());
    if (T.riverDist(x, z) < 16) continue;
    const h = T.getHeight(x, z), alt = T.toAlt(h);
    if (alt > 3850 + fbm(x * 0.01, z * 0.01, 2) * 250) continue;
    if (T.slopeAt(x, z) > 1.5) continue;
    if (T.forestDensity(x, z) < 0.4) continue;
    if (nearVillage(x, z, 0)) continue;
    if (T.nearestTrail(x, z, false).d < 5.5) continue;
    let near = false;
    for (const c of colliders) if (Math.abs(c.x - x) < 8 && Math.abs(c.z - z) < 8) { near = true; break; }
    if (near) continue;
    const r = rnd();
    const type = alt < 2850 ? (r < 0.42 ? 'broad' : r < 0.68 ? 'rhodo' : 'pine') : alt < 3300 ? (r < 0.6 ? 'pine' : r < 0.85 ? 'rhodo' : 'broad') : (r < 0.8 ? 'pine' : 'rhodo');
    const s = 0.75 + rnd() * 0.85;
    trees.add(type, x, h - 0.3, z, s, rnd() * 6.28, 0.85 + rnd() * 0.35, (rnd() - 0.5) * 0.08);
    total++;
  }
  // hillside rocks
  let nr = 0;
  for (let k = 0; k < 6000 && nr < 1300; k++) {
    const x = lerp(T.X0 + 20, T.X1 - 20, rnd()), z = lerp(T.Z0 + 20, T.Z1 - 20, rnd());
    const rd = T.riverDist(x, z);
    if (rd < 10) continue;
    if (T.nearestTrail(x, z, false).d < 3.5) continue;
    if (nearVillage(x, z, -20)) continue;
    const sl = T.slopeAt(x, z), s = (rd < 40 ? 1.0 : 0.45) + rnd() * (sl > 0.6 ? 2.6 : 1.4);
    rocks.add('rock' + ((rnd() * 3) | 0), x, T.getHeight(x, z) - s * 0.15, z, s, rnd() * 6.28, 0.6 + rnd() * 0.35, (rnd() - 0.5) * 0.3);
    nr++;
  }
  // granite boulders choking the rivers
  for (const R of T.RIVERS) {
    for (let k = 0; k < R.pts.length * 2.4; k++) {
      const i = (rnd() * (R.pts.length - 1)) | 0, a = R.pts[i], b = R.pts[i + 1];
      const t = rnd(), x0 = lerp(a.x, b.x, t), z0 = lerp(a.z, b.z, t);
      const dx = b.x - a.x, dz = b.z - a.z, l = Math.hypot(dx, dz) || 1, off = (rnd() - 0.5) * (R.w * 2 + 14);
      const x = x0 - (dz / l) * off, z = z0 + (dx / l) * off;
      if (x < T.X0 + 10 || x > T.X1 - 10 || z < T.Z0 + 10 || z > T.Z1 - 10) continue;
      let onBridge = false;
      for (const B of T.trail.bridges) { const q = B.local(x, z); if (q.u > -6 && q.u < B.len + 6 && Math.abs(q.v) < 6) onBridge = true; }
      if (onBridge) continue;
      const s = 0.6 + rnd() * rnd() * 3.2;
      rocks.add('gran' + ((rnd() * 3) | 0), x, Math.min(T.getHeight(x, z), lerp(a.y, b.y, t) - 0.5) + s * 0.15, z, s, rnd() * 6.28, 0.65 + rnd() * 0.3, (rnd() - 0.5) * 0.4);
    }
  }
  trees.build(); rocks.build();
  return { update(cam, force) { trees.update(cam, force); rocks.update(cam, force); } };
}

// ---------- assemble ----------
export function buildWorld(scene) {
  const rnd = mulberry32(2026);
  const flags = new Flags();

  const spawn = buildLukla(scene, flags, rnd);
  buildGate(scene, flags, T.FEAT.gate, ['WELCOME TO KHUMBU', 'Pasang Lhamu Gate · Lukla']);
  buildChorten(scene, flags);
  buildTap(scene);
  buildMani(scene, flags, T.FEAT.mani);
  for (const B of T.trail.bridges) buildBridge(scene, flags, B, rnd);
  const phak = buildPhakding(scene, flags, rnd);
  buildBenkar(scene, flags, rnd);
  const waterfall = buildWaterfall(scene);
  const monjo = buildMonjo(scene, flags, rnd);
  buildMani(scene, flags, T.FEAT.monjo - 70, 'mani2', 9);
  const jorsale = buildJorsale(scene, flags, rnd);
  const sG0 = T.trail.roles.hillary.s1;
  const nimaS = sG0 + (T.trail.length - sG0) * 0.33;
  const nima = buildChautara(scene, nimaS);
  const view = buildViewpoint(scene, flags, T.FEAT.view);
  const namche = buildNamche(scene, flags, rnd);
  buildRestSpots(scene, rnd, [T.trail.marks.phakding, T.FEAT.benkar ?? 0, T.FEAT.monjo, T.FEAT.monjoGate, T.FEAT.jorsale, T.FEAT.view, T.FEAT.gate, T.FEAT.chorten, T.FEAT.mani, T.FEAT.tap, nimaS, T.trail.length - 150, 60, T.FEAT.monjo - 70].filter((v) => v != null));
  for (const s of [T.FEAT.tap - 40, T.FEAT.mani - 45, T.trail.startC + 25, T.FEAT.monjo - 110, T.FEAT.jorsale + 70, T.FEAT.hillary - 60, nimaS + 140]) trailFlags(scene, flags, s);
  // every other real village and hamlet on the map, at its real place
  const bv = new Batch();
  for (const [nm, p] of Object.entries(MAP.places)) {
    if (['Lukla', 'Phakding', 'Benkar', 'Monjo', 'Jorsale', 'Namche Bazaar'].includes(nm)) continue;
    if (p.x < T.X0 + 40 || p.x > T.X1 - 40 || p.z < T.Z0 + 40 || p.z > T.Z1 - 40) continue;
    const onRoute = T.nearestTrail(p.x, p.z, false).d < 200;
    realHouses(bv, scene, p.x, p.z, p.kind === 'village' ? 55 : 35, onRoute ? 12 : 7, rnd);
    if (onRoute) fields(bv, scene, p.x, p.z, 35, 4, rnd);
  }
  bv.flush(scene);
  const veg = buildVegetation(scene);
  flags.build(scene);

  let wheelSpin = 0;
  return {
    spawn, phakDoor: phak.door, pemaSpot: phak.pema, day2Spawn: phak.morning,
    monjo, jorsaleDoor: jorsale.door, nima: { ...nima, s: nimaS }, view, namche,
    spinWheels() { wheelSpin = 4; },
    update(t, dt, env, camPos) {
      flags.update(t, camPos);
      waterfall(dt);
      veg.update(camPos);
      windowMat.emissiveIntensity = env.night * 2.2 + env.cloud * 0.25;
      for (const l of nightLights) l.intensity = env.night * l.userData.max;
      // the barrier lifts once the permit is bought
      monjo.boom.rotation.z = lerp(monjo.boom.rotation.z, monjo.open ? 1.35 : 0, Math.min(1, dt * 2));
      if (wheelSpin > 0) { wheelSpin -= dt; for (const w of namche.wheels) w.rotation.y -= dt * 3 * Math.min(1, wheelSpin); }
    },
    forceLOD(cam) { veg.update(cam, true); },
  };
}
