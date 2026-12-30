// The real Khumbu, from tools/build_map.py: elevation grids (AWS Terrain Tiles) and OpenStreetMap vectors,
// at 1/3 scale. Loaded once, before the terrain module runs (top-level await).
import { fetchAsset } from './assets.js';

async function heights(path, w, h, base) {
  const bmp = await createImageBitmap(await (await fetchAsset(path)).blob(), { premultiplyAlpha: 'none', colorSpaceConversion: 'none' });
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  const g = c.getContext('2d', { willReadFrequently: true });
  g.drawImage(bmp, 0, 0);
  const d = g.getImageData(0, 0, w, h).data, out = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) out[i] = base + (d[i * 4] * 256 + d[i * 4 + 1]) / 10;
  return out;
}

const info = await (await fetchAsset('assets/map/map.json')).json();
const [nearAlt, farAlt] = await Promise.all([
  heights('assets/map/near.png', info.near.w, info.near.h, info.altBase),
  heights('assets/map/far.png', info.far.w, info.far.h, info.altBase),
]);
export const MAP = { ...info, nearAlt, farAlt };
