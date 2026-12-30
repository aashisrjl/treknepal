// Mini map (top left, turns with the camera) and the full trail map (opens with Tab or a click on the mini map).
// Rivers and the trail are drawn once into a cached picture; each frame only moves and turns that picture,
// then adds the walked part, the place names and your arrow, so the map costs almost nothing per frame.
let trail = [], places = [], cache = null, X0 = 0, Z0 = 0;
const CS = 0.8; // cache pixels per metre
const PAD = 320;

export function initMap(trailPts, riverList, placeList) {
  trail = trailPts.filter((_, i) => i % 2 === 0).map((p) => ({ x: p.x, z: p.z, b: !!p.bridge }));
  places = placeList;
  let x0 = 1e9, x1 = -1e9, z0 = 1e9, z1 = -1e9;
  for (const p of trail) { x0 = Math.min(x0, p.x); x1 = Math.max(x1, p.x); z0 = Math.min(z0, p.z); z1 = Math.max(z1, p.z); }
  X0 = x0 - PAD; Z0 = z0 - PAD;
  cache = document.createElement('canvas');
  cache.width = Math.ceil((x1 - x0 + PAD * 2) * CS); cache.height = Math.ceil((z1 - z0 + PAD * 2) * CS);
  const ctx = cache.getContext('2d');
  const P = (x, z) => [(x - X0) * CS, (z - Z0) * CS];
  const line = (pts) => { ctx.beginPath(); pts.forEach((p, i) => { const [sx, sy] = P(p.x, p.z); i ? ctx.lineTo(sx, sy) : ctx.moveTo(sx, sy); }); };
  ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  for (const r of riverList) { line(r.pts); ctx.strokeStyle = 'rgb(96,156,200)'; ctx.lineWidth = Math.max(3, r.w * CS * 1.1); ctx.stroke(); }
  line(trail); ctx.strokeStyle = 'rgba(245,235,215,0.6)'; ctx.lineWidth = 4; ctx.stroke();
  ctx.fillStyle = '#f2e6c8';
  for (const p of trail) if (p.b) { const [sx, sy] = P(p.x, p.z); ctx.fillRect(sx - 2.5, sy - 2.5, 5, 5); }
}

const sizes = new WeakMap();
addEventListener('resize', () => { sizes.delete(document.getElementById('miniMap')); sizes.delete(document.getElementById('bigMap')); });
function sizeCanvas(c) {
  let s = sizes.get(c);
  if (!s || !s.w) {
    const r = c.getBoundingClientRect(), d = Math.min(devicePixelRatio || 1, 2);
    s = { w: Math.round(r.width * d), h: Math.round(r.height * d), d }; sizes.set(c, s);
    if (s.w && (c.width !== s.w || c.height !== s.h)) { c.width = s.w; c.height = s.h; }
  }
  return s;
}
export function resetSize(c) { sizes.delete(c); }

// the walked part, place names and you, on top of the cached picture
function overlay(ctx, map, done, px, pz, yaw, small, d, near) {
  const n = Math.max(0, Math.min(trail.length, Math.round(done * trail.length)));
  ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  if (n > 1) {
    ctx.beginPath(); let started = false;
    for (let i = 0; i < n; i++) {
      const p = trail[i];
      if (near && Math.abs(p.x - px) + Math.abs(p.z - pz) > near) { started = false; continue; }
      const [sx, sy] = map(p.x, p.z);
      if (started) ctx.lineTo(sx, sy); else { ctx.moveTo(sx, sy); started = true; }
    }
    ctx.strokeStyle = '#d6aa50'; ctx.lineWidth = (small ? 3 : 4) * d; ctx.stroke();
  }
  ctx.textAlign = 'center';
  ctx.font = `600 ${(small ? 11 : 14) * d}px Mukta, sans-serif`;
  for (const pl of places) {
    if (near && Math.abs(pl.x - px) + Math.abs(pl.z - pz) > near) continue;
    const [sx, sy] = map(pl.x, pl.z);
    ctx.beginPath(); ctx.arc(sx, sy, (small ? 3.5 : 5) * d, 0, 7);
    ctx.fillStyle = pl.goal ? '#c8331f' : '#f5efe3'; ctx.fill(); ctx.lineWidth = 1.5 * d; ctx.strokeStyle = 'rgba(0,0,0,0.6)'; ctx.stroke();
    const ty = sy - (small ? 7 : 10) * d;
    ctx.lineWidth = 3 * d; ctx.strokeStyle = 'rgba(10,8,6,0.85)'; ctx.strokeText(pl.label, sx, ty);
    ctx.fillStyle = pl.goal ? '#ffd9a0' : '#f5efe3'; ctx.fillText(pl.label, sx, ty);
  }
  const [sx, sy] = map(px, pz), [ax, ay] = map(px + Math.sin(yaw), pz + Math.cos(yaw));
  const a = Math.atan2(ay - sy, ax - sx), s = (small ? 8 : 10) * d;
  ctx.save(); ctx.translate(sx, sy); ctx.rotate(a);
  ctx.beginPath(); ctx.moveTo(s, 0); ctx.lineTo(-s * 0.7, s * 0.65); ctx.lineTo(-s * 0.35, 0); ctx.lineTo(-s * 0.7, -s * 0.65); ctx.closePath();
  ctx.fillStyle = '#ffcf5a'; ctx.fill(); ctx.lineWidth = 2 * d; ctx.strokeStyle = '#1a130c'; ctx.stroke();
  ctx.restore();
}

// mini map: about 220 m around you, turned so the way the camera looks is up
export function drawMini(c, px, pz, yaw, camYaw, done, places2) {
  if (!cache) return;
  if (places2) places = places2;
  const { w: W, h: H, d } = sizeCanvas(c); if (!W || W < 24 || H < 24) { sizes.delete(c); return; }
  const ctx = c.getContext('2d');
  ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.clearRect(0, 0, W, H);
  ctx.save();
  ctx.beginPath(); ctx.arc(W / 2, H / 2, W / 2 - 1, 0, 7); ctx.clip();
  ctx.fillStyle = 'rgb(34,43,32)'; ctx.fillRect(0, 0, W, H);
  const k = (W / 2) / 220, L = camYaw + Math.PI, cs = Math.cos(L), sn = Math.sin(L);
  // world (dx, dz) -> screen: x = -dx cos L + dz sin L, y = -(dx sin L + dz cos L)
  ctx.setTransform(-cs * k, -sn * k, sn * k, -cs * k, W / 2, H / 2);
  ctx.translate(X0 - px, Z0 - pz); ctx.scale(1 / CS, 1 / CS);
  ctx.drawImage(cache, 0, 0);
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  const map = (x, z) => { const dx = x - px, dz = z - pz; return [W / 2 + (-dx * cs + dz * sn) * k, H / 2 - (dx * sn + dz * cs) * k]; };
  overlay(ctx, map, done, px, pz, yaw, true, d, 420);
  ctx.restore();
  ctx.beginPath(); ctx.arc(W / 2, H / 2, W / 2 - 1.5 * d, 0, 7); ctx.lineWidth = 2 * d; ctx.strokeStyle = 'rgba(214,170,80,0.75)'; ctx.stroke();
  const [nx, ny] = map(px, pz - 1e4), na = Math.atan2(ny - H / 2, nx - W / 2), r = W / 2 - 10 * d;
  ctx.font = `700 ${11 * d}px Mukta, sans-serif`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillStyle = '#f5efe3'; ctx.fillText('N', W / 2 + Math.cos(na) * r, H / 2 + Math.sin(na) * r); ctx.textBaseline = 'alphabetic';
}

// full map: the whole route, north up
export function drawBig(c, px, pz, yaw, done) {
  if (!cache) return;
  const { w: W, h: H, d } = sizeCanvas(c); if (!W || W < 24 || H < 24) { sizes.delete(c); return; }
  const ctx = c.getContext('2d');
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.fillStyle = '#222c21'; ctx.fillRect(0, 0, W, H);
  const pad = 30 * d, cw = cache.width / CS, ch = cache.height / CS;
  const k = Math.min((W - pad * 2) / (cw - PAD), (H - pad * 2) / (ch - PAD * 1.4));
  const ox = W / 2 - (cw / 2) * k, oz = H / 2 - (ch / 2) * k;
  ctx.drawImage(cache, ox, oz, cw * k, ch * k);
  const map = (x, z) => [ox + (x - X0) * k, oz + (z - Z0) * k];
  overlay(ctx, map, done, px, pz, yaw, false, d, 0);
  ctx.font = `700 ${14 * d}px Mukta, sans-serif`; ctx.fillStyle = '#f5efe3'; ctx.textAlign = 'center';
  ctx.fillText('N ↑', W - 30 * d, 26 * d);
}
