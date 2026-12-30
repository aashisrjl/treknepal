// Procedural PBR textures: albedo (+roughness in alpha) and normal maps (+height in alpha),
// all seamlessly tileable and generated at load time, so the game ships no image files.
import * as THREE from 'three';
import { clamp, lerp, smoothstep } from './util.js';
import { fetchAsset } from './assets.js';

function ih(x, y, s) {
  let h = Math.imul(x | 0, 374761393) ^ Math.imul(y | 0, 668265263) ^ Math.imul(s | 0, 1442695041);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}
const wrap = (i, p) => ((i % p) + p) % p;
function tn(x, y, px, py, s) {
  const xi = Math.floor(x), yi = Math.floor(y), fx = x - xi, fy = y - yi;
  const u = fx * fx * (3 - 2 * fx), v = fy * fy * (3 - 2 * fy);
  const x0 = wrap(xi, px), x1 = wrap(xi + 1, px), y0 = wrap(yi, py), y1 = wrap(yi + 1, py);
  const a = ih(x0, y0, s), b = ih(x1, y0, s), c = ih(x0, y1, s), d = ih(x1, y1, s);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}
// Tileable fBm on the unit square (fx, fy integer base frequencies).
function fb(u, v, fx, fy, oct, s) {
  let sum = 0, amp = 0.5, n = 0, m = 1;
  for (let o = 0; o < oct; o++) {
    sum += amp * tn(u * fx * m, v * fy * m, fx * m, fy * m, s + o * 31);
    n += amp; amp *= 0.5; m *= 2;
  }
  return sum / n;
}
// Tileable Worley: [F1, F2, cell id]
function wl(u, v, fx, fy, s) {
  const x = u * fx, y = v * fy, xi = Math.floor(x), yi = Math.floor(y);
  let f1 = 9, f2 = 9, id = 0;
  for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
    const cx = xi + dx, cy = yi + dy, wx = wrap(cx, fx), wy = wrap(cy, fy);
    const px = cx + ih(wx, wy, s), py = cy + ih(wx, wy, s + 7);
    const d = Math.hypot(x - px, y - py);
    if (d < f1) { f2 = f1; f1 = d; id = ih(wx, wy, s + 13); } else if (d < f2) f2 = d;
  }
  return [f1, f2, id];
}
const set = (o, r, g, b, rough, h) => { o[0] = r; o[1] = g; o[2] = b; o[3] = rough; o[4] = h; };

function gen(size, fn, strength) {
  const N = size * size, alb = new Uint8Array(N * 4), H = new Float32Array(N), o = [0, 0, 0, 0, 0];
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      fn(x / size, y / size, o);
      const i = (y * size + x) * 4;
      alb[i] = clamp(o[0], 0, 1) * 255; alb[i + 1] = clamp(o[1], 0, 1) * 255;
      alb[i + 2] = clamp(o[2], 0, 1) * 255; alb[i + 3] = clamp(o[3], 0, 1) * 255;
      H[y * size + x] = o[4];
    }
  }
  const nrm = new Uint8Array(N * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const l = H[y * size + wrap(x - 1, size)], r = H[y * size + wrap(x + 1, size)];
      const d = H[wrap(y - 1, size) * size + x], u = H[wrap(y + 1, size) * size + x];
      const nx = (l - r) * strength, ny = (d - u) * strength, len = Math.hypot(nx, ny, 1);
      const i = (y * size + x) * 4;
      nrm[i] = (nx / len * 0.5 + 0.5) * 255; nrm[i + 1] = (ny / len * 0.5 + 0.5) * 255;
      nrm[i + 2] = (1 / len * 0.5 + 0.5) * 255; nrm[i + 3] = clamp(H[y * size + x], 0, 1) * 255;
    }
  }
  return { alb, nrm, size };
}

// ---------- recipes ----------
const R = {
  grass(u, v, o) {
    const patch = fb(u, v, 4, 4, 4, 11), bl = fb(u, v, 48, 10, 3, 12), fine = tn(u * 192, v * 192, 192, 192, 13);
    const dry = smoothstep(0.5, 0.72, patch), f = 0.82 + fine * 0.36;
    set(o, lerp(lerp(0.22, 0.36, bl), 0.56, dry * 0.7) * f, lerp(lerp(0.36, 0.5, bl), 0.52, dry * 0.7) * f,
      lerp(lerp(0.09, 0.16, bl), 0.26, dry * 0.7) * f, 0.92, bl * 0.6 + fine * 0.4);
  },
  dirt(u, v, o) {
    const n = fb(u, v, 6, 6, 5, 21), [f1, , id] = wl(u, v, 22, 22, 22);
    const peb = (1 - smoothstep(0.12, 0.34, f1)) * (id > 0.72 ? 1 : 0);
    const damp = 1 - 0.25 * smoothstep(0.55, 0.7, fb(u, v, 3, 3, 3, 23));
    const br = lerp(0.4, 0.52, n) * damp, pc = br * (1.05 + id * 0.25);
    set(o, lerp(br, pc, peb), lerp(br * 0.78, pc * 0.8, peb), lerp(br * 0.55, pc * 0.62, peb), lerp(0.94, 0.75, peb), n * 0.45 + peb * 0.55 * (1 - f1 * 1.5));
  },
  rock(u, v, o) {
    const strata = fb(u, v, 2, 12, 4, 31), big = fb(u, v, 3, 3, 5, 32), [f1, f2, id] = wl(u, v, 5, 7, 33);
    const crack = 1 - smoothstep(0.0, 0.05, f2 - f1);
    const b = 0.34 + big * 0.24 + (strata - 0.5) * 0.12 + (id - 0.5) * 0.08;
    let r = b * 1.03, g = b, bl = b * 0.94;
    const lichen = smoothstep(0.66, 0.72, fb(u, v, 16, 16, 3, 34)) * 0.7;
    r = lerp(r, 0.6, lichen); g = lerp(g, 0.6, lichen); bl = lerp(bl, 0.38, lichen);
    const orange = smoothstep(0.74, 0.8, fb(u, v, 20, 20, 2, 35)) * 0.55;
    r = lerp(r, 0.72, orange); g = lerp(g, 0.45, orange); bl = lerp(bl, 0.2, orange);
    const k = 1 - crack * 0.55;
    set(o, r * k, g * k, bl * k, 0.74, big * 0.5 + (f2 - f1) * 0.6 - crack * 0.35 + strata * 0.2);
  },
  snow(u, v, o) {
    const n = fb(u, v, 4, 4, 5, 41), fine = tn(u * 256, v * 256, 256, 256, 42);
    const sp = fine > 0.985 ? 0.06 : 0, b = 0.88 + n * 0.1 + sp;
    set(o, b * 0.97, b * 0.985, b, 0.42, n * 0.8 + fine * 0.2);
  },
  gravel(u, v, o) {
    const [f1, f2, id] = wl(u, v, 14, 14, 51);
    const dome = Math.sqrt(Math.max(0, 1 - (f1 / 0.62) ** 2)), gap = smoothstep(0.02, 0.12, f2 - f1);
    const g = 0.44 + id * 0.34, warm = ih((id * 9999) | 0, 3, 52) * 0.06;
    set(o, lerp(0.47, g * (1 + warm), gap), lerp(0.43, g, gap), lerp(0.38, g * (0.95 - warm), gap), lerp(0.88, 0.55, gap), dome * gap);
  },
  masonry(u, v, o) {
    const [f1, f2, id] = wl(u, v, 5, 10, 61), edge = f2 - f1, mortar = 1 - smoothstep(0.03, 0.09, edge);
    const n = fb(u, v, 8, 8, 4, 62), t = ih((id * 9999) | 0, 1, 63);
    const g = 0.4 + id * 0.22 + (n - 0.5) * 0.16;
    set(o, lerp(g * (1 + t * 0.08), 0.56, mortar), lerp(g * 0.97, 0.53, mortar), lerp(g * (0.9 - t * 0.05), 0.48, mortar),
      0.86, smoothstep(0.03, 0.2, edge) * 0.7 + n * 0.3);
  },
  whitewash(u, v, o) {
    R.masonry(u, v, o);
    const cover = clamp(0.92 - smoothstep(0.6, 0.76, fb(u, v, 3, 3, 4, 64)) * 0.7, 0, 1);
    const n = fb(u, v, 16, 16, 3, 65);
    o[0] = lerp(o[0], 0.9 - n * 0.06, cover); o[1] = lerp(o[1], 0.885 - n * 0.06, cover); o[2] = lerp(o[2], 0.83 - n * 0.05, cover);
    o[4] = o[4] * (1 - cover * 0.6) + n * 0.1; o[3] = 0.9;
  },
  wood(u, v, o) {
    const ring = Math.sin((v * 24 + fb(u, v, 2, 4, 4, 71) * 5) * Math.PI * 2) * 0.5 + 0.5, fine = fb(u, v, 32, 4, 2, 72);
    const b = 0.6 + ring * 0.18 + fine * 0.12;
    set(o, b, b * 0.93, b * 0.84, 0.62, ring * 0.4 + fine * 0.3);
  },
  tin(u, v, o) {
    const h = 0.5 + 0.5 * Math.cos(u * Math.PI * 2 * 14), streak = fb(u, v, 24, 2, 3, 81);
    const rust = smoothstep(0.7, 0.78, fb(u, v, 6, 6, 4, 82)) * 0.6;
    const b = (0.72 + 0.12 * h) * (0.85 + streak * 0.2);
    set(o, lerp(b, 0.5, rust), lerp(b, 0.34, rust), lerp(b, 0.24, rust), lerp(0.38, 0.8, rust), h);
  },
  bark(u, v, o) {
    const n = fb(u, v, 10, 2, 4, 91), ridge = 1 - Math.abs(2 * n - 1), fine = fb(u, v, 40, 8, 2, 92);
    const b = 0.55 + ridge * 0.5;
    set(o, 0.34 * b * (0.9 + fine * 0.2), 0.26 * b, 0.2 * b, 0.92, ridge * 0.8 + fine * 0.2);
  },
  fabric(u, v, o) {
    const wx = Math.sin(u * Math.PI * 2 * 96), wy = Math.sin(v * Math.PI * 2 * 96);
    const rip = Math.max(smoothstep(0.93, 1, Math.abs(Math.sin(u * Math.PI * 12))), smoothstep(0.93, 1, Math.abs(Math.sin(v * Math.PI * 12))));
    const n = fb(u, v, 8, 8, 3, 101), b = 0.82 + n * 0.08 - rip * 0.05;
    set(o, b, b, b, 0.82, 0.5 + 0.2 * wx * (wy > 0 ? 1 : 0.5) + rip * 0.25);
  },
  quilt(u, v, o) {
    const s = Math.abs(Math.sin(v * Math.PI * 9)), h = Math.sqrt(s), seam = 1 - smoothstep(0.0, 0.12, s);
    const w = 0.5 + 0.5 * Math.sin(u * Math.PI * 2 * 128) * Math.sin(v * Math.PI * 2 * 128);
    const b = 0.9 * (0.78 + 0.22 * h) - seam * 0.12;
    set(o, b, b, b, 0.5, h * 0.9 + w * 0.05);
  },
  fur(u, v, o) {
    const n = fb(u, v, 40, 4, 4, 111), c = fb(u, v, 6, 3, 3, 112);
    const b = 0.5 + 0.5 * n;
    set(o, b * (0.95 + c * 0.1), b, b * 0.95, 0.95, n);
  },
  basket(u, v, o) {
    const a = (u + v) * 12, b = (u - v) * 12;
    const h = 0.5 + 0.5 * Math.sin(a * Math.PI * 2) * Math.sin(b * Math.PI * 2), n = fb(u, v, 16, 16, 2, 121);
    const k = 0.72 + 0.38 * h;
    set(o, 0.6 * k * (0.9 + n * 0.2), 0.46 * k, 0.28 * k, 0.82, h);
  },
  planks(u, v, o) {
    const rows = 6, row = Math.floor(v * rows), fr = v * rows - row, tone = ih(row, 5, 131);
    const g = fb(u, v, 3, 24, 3, 132 + row), gap = smoothstep(0.0, 0.05, fr) * (1 - smoothstep(0.95, 1, fr));
    const k = (0.78 + tone * 0.44) * (0.85 + g * 0.3) * (0.35 + 0.65 * gap);
    set(o, 0.44 * k, 0.32 * k, 0.22 * k, 0.8, gap * 0.8 + g * 0.2);
  },
  needles(u, v, o) {
    const m = Math.max(fb(u, v, 32, 64, 3, 141), fb(u, v, 64, 32, 3, 142)), c = fb(u, v, 4, 4, 3, 143);
    const k = 0.55 + 0.85 * m;
    set(o, 0.12 * k * (0.9 + c * 0.3), 0.23 * k, 0.11 * k, 0.85, m);
  },
  leaves(u, v, o) {
    const [f1, f2, id] = wl(u, v, 10, 10, 151), leaf = smoothstep(0.0, 0.1, f2 - f1), k = (0.7 + 0.5 * id) * (0.55 + 0.45 * leaf);
    set(o, 0.17 * k, 0.31 * k, 0.11 * k, 0.7, leaf * (1 - f1));
  },
  water(u, v, o) {
    const h = fb(u, v, 6, 6, 5, 161) + 0.5 * fb(u, v, 3, 12, 3, 162);
    const streak = smoothstep(0.6, 0.82, fb(u, v, 8, 2, 4, 163)) * 0.85;
    set(o, lerp(0.42, 0.95, streak), lerp(0.6, 0.97, streak), lerp(0.6, 0.97, streak), lerp(0.06, 0.4, streak), h * 0.7);
  },
};

const DEFAULT_ROUGH = { grass: 0.9, dirt: 0.92, gravel: 0.85, snow: 0.45, masonry: 0.88, whitewash: 0.9, wood: 0.62, tin: 0.42, bark: 0.92, fabric: 0.82, quilt: 0.5, fur: 0.95, basket: 0.82, planks: 0.82, needles: 0.85, leaves: 0.7, rock: 0.75 };
const STRENGTH = { grass: 3, dirt: 5, rock: 7, snow: 2, gravel: 7, masonry: 6, whitewash: 4, wood: 2, tin: 5, bark: 6, fabric: 3, quilt: 6, fur: 4, basket: 5, planks: 4, needles: 4, leaves: 5, water: 3 };

const store = {};

// ---------- photo-scanned textures (Poly Haven, CC0), packed by tools/pack_textures.py ----------
// <name>_a.webp: albedo + roughness in alpha; <name>_n.webp: normal x, y + height in blue.
// Unpacked here into the same layout the procedural generator makes: alb RGBA, nrm = (x, y, z, height).
const PHOTO = ['grass', 'dirt', 'rock', 'snow', 'gravel', 'masonry', 'whitewash', 'planks', 'tin', 'trail'];
const photo = {};
async function pixels(path) {
  const bmp = await createImageBitmap(await (await fetchAsset(path)).blob(), { premultiplyAlpha: 'none', colorSpaceConversion: 'none' });
  const c = document.createElement('canvas'); c.width = bmp.width; c.height = bmp.height;
  const g = c.getContext('2d', { willReadFrequently: true });
  g.drawImage(bmp, 0, 0);
  return { data: g.getImageData(0, 0, bmp.width, bmp.height).data, size: bmp.width };
}
export async function loadPhotoTextures() {
  try {
    await Promise.all(PHOTO.map(async (n) => {
      const [a, nn] = await Promise.all([pixels(`assets/tex/${n}_a.webp`), pixels(`assets/tex/${n}_n.webp`)]);
      const src = nn.data, nrm = new Uint8Array(src.length);
      for (let i = 0; i < src.length; i += 4) {
        const x = src[i] / 127.5 - 1, y = src[i + 1] / 127.5 - 1, z = Math.sqrt(Math.max(0, 1 - x * x - y * y));
        nrm[i] = src[i]; nrm[i + 1] = src[i + 1]; nrm[i + 2] = (z * 0.5 + 0.5) * 255; nrm[i + 3] = src[i + 2];
      }
      photo[n] = { alb: new Uint8Array(a.data.buffer.slice(0)), nrm, size: a.size };
    }));
    return true;
  } catch (e) {
    console.warn('Photo textures unavailable, using procedural ones.', e);
    for (const k in photo) delete photo[k];
    return false;
  }
}
export const hasPhoto = (n) => !!photo[n];
export const terrainArrays = { albedo: null, normal: null, photo: false };
const TERRAIN_LAYERS = ['grass', 'dirt', 'rock', 'snow', 'gravel'];

function dataTex(arr, size, srgb) {
  const t = new THREE.DataTexture(arr, size, size, THREE.RGBAFormat);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.generateMipmaps = true; t.minFilter = THREE.LinearMipmapLinearFilter; t.magFilter = THREE.LinearFilter;
  t.anisotropy = 8;
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  t.needsUpdate = true;
  return t;
}
function arrayTex(list, key, size, srgb) {
  const per = size * size * 4, data = new Uint8Array(per * list.length);
  list.forEach((g, i) => data.set(g[key], per * i));
  const t = new THREE.DataArrayTexture(data, size, size, list.length);
  t.format = THREE.RGBAFormat; t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.generateMipmaps = true; t.minFilter = THREE.LinearMipmapLinearFilter; t.magFilter = THREE.LinearFilter;
  t.anisotropy = 8;
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  t.needsUpdate = true;
  return t;
}

export function initTerrainTextures() {
  const usePhoto = TERRAIN_LAYERS.every((n) => photo[n]);
  const size = usePhoto ? photo.grass.size : 512;
  const layers = TERRAIN_LAYERS.map((n) => (usePhoto ? photo[n] : gen(512, R[n], STRENGTH[n])));
  terrainArrays.albedo = arrayTex(layers, 'alb', size, true);
  terrainArrays.normal = arrayTex(layers, 'nrm', size, false);
  terrainArrays.photo = usePhoto;
  // rock is also used on boulders
  TERRAIN_LAYERS.forEach((n, i) => { store[n] = { map: dataTex(layers[i].alb, size, true), normalMap: dataTex(layers[i].nrm, size, false) }; });
  if (photo.trail) store.trail = { map: dataTex(photo.trail.alb, photo.trail.size, true), normalMap: dataTex(photo.trail.nrm, photo.trail.size, false) };
  else store.trail = store.gravel;
}
export function initPropTextures() {
  for (const [name, size] of [['masonry', 512], ['whitewash', 512], ['wood', 256], ['tin', 256], ['bark', 256], ['fabric', 256],
    ['quilt', 256], ['fur', 256], ['basket', 256], ['planks', 256], ['needles', 256], ['leaves', 256], ['water', 256]]) {
    if (photo[name]) { const p = photo[name]; store[name] = { map: dataTex(p.alb, p.size, true), normalMap: dataTex(p.nrm, p.size, false), photo: true }; continue; }
    const g = gen(size, R[name], STRENGTH[name]);
    store[name] = { map: dataTex(g.alb, size, true), normalMap: dataTex(g.nrm, size, false) };
  }
}

export const tex = (name) => store[name];

const matCache = new Map();
export function pbr(name, color = 0xffffff, opts = {}) {
  const key = name + ':' + color + ':' + JSON.stringify(opts);
  let m = matCache.get(key);
  if (!m) {
    const t = store[name];
    const ns = opts.normalScale ?? 1;
    const o = { ...opts }; delete o.normalScale;
    m = new THREE.MeshStandardMaterial({
      map: t.map, normalMap: t.normalMap, normalScale: new THREE.Vector2(ns, ns), color,
      roughness: DEFAULT_ROUGH[name] ?? 0.8, metalness: 0, ...o,
    });
    matCache.set(key, m);
  }
  return m;
}
