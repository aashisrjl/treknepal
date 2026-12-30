// The real Himalaya around the valley (elevation data out to 12 km each way), with snow by altitude and erosion shading.
import * as THREE from 'three';
import { vnoise, smoothstep, lerp, clamp } from './util.js';
import { tex } from './textures.js';

import { MAP } from './mapdata.js';
import { X0, X1, Z0, Z1, toY, toAlt } from './terrain.js';

export function buildMountains(scene) {
  const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.92, metalness: 0 });
  // No tiled texture (it read as scales from afar): erosion streaks running down the fall line, rock bands
  // and grit, all from world-space noise, plus a bump from the same noise so the faces catch the light.
  mat.onBeforeCompile = (sh) => {
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vMW; varying vec3 vMN;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvMW = (modelMatrix * vec4(position, 1.0)).xyz; vMN = normalize(mat3(modelMatrix) * normal);');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>
        varying vec3 vMW; varying vec3 vMN;
        float mh(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
        float mn(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
          return mix(mix(mh(i), mh(i + vec2(1, 0)), f.x), mix(mh(i + vec2(0, 1)), mh(i + vec2(1, 1)), f.x), f.y); }
        float rockField(vec3 w, vec3 n) {
          vec2 h = normalize(n.xz + 1e-4);           // downslope direction
          vec2 acr = vec2(-h.y, h.x);                 // across the slope
          float a = dot(w.xz, acr);
          float streak = mn(vec2(a * 0.045, w.y * 0.004)) * 0.55 + mn(vec2(a * 0.13, w.y * 0.012)) * 0.3 + mn(vec2(a * 0.4, w.y * 0.03)) * 0.15;
          float bands = mn(vec2(w.y * 0.03 + mn(w.xz * 0.004) * 2.0, 0.0));
          return streak * 0.75 + bands * 0.25;
        }`)
      .replace('#include <color_fragment>', `#include <color_fragment>
        float rf = rockField(vMW, vMN);
        float snowy = smoothstep(0.75, 0.9, diffuseColor.b);  // keep snow clean
        diffuseColor.rgb *= mix(0.62 + rf * 0.7, 0.94 + rf * 0.1, snowy);`)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
        { vec3 wN = normalize(vMN); vec3 e = vec3(6.0, 0.0, 0.0);
          float f0 = rockField(vMW, wN), fx = rockField(vMW + e.xyy, wN), fz = rockField(vMW + e.yyx, wN), fy = rockField(vMW + e.yxy, wN);
          vec3 g = vec3(fx - f0, fy - f0, fz - f0) / 6.0;
          vec3 bn = normalize(wN - (g - wN * dot(g, wN)) * 90.0);
          normal = normalize((viewMatrix * vec4(bn, 0.0)).xyz); }`);
  };
  const cRock = new THREE.Color(0x6b6560), cRock2 = new THREE.Color(0x8a8178), cScrub = new THREE.Color(0x6b6a45);
  const cSnow = new THREE.Color(0xeef2f8), cBlue = new THREE.Color(0xc9d6e8), cForest = new THREE.Color(0x3d4a2a), c = new THREE.Color();
  const meshes = [];
  // The real land around the playable valley, out to 12 km each way (36 km at real scale): Thamserku,
  // Kongde, Kusum Kanguru, and from the Namche hill Everest, Lhotse, Nuptse and Ama Dablam on the skyline.
  const F = MAP.far, W = F.w, H = F.h, st = F.step, alt = MAP.farAlt;
  const ys = new Float32Array(W * H);
  const edge = (x, z) => Math.min(x - F.x0, F.x1 - x, z - F.z0, F.z1 - z);
  const inside = (x, z, m) => x > X0 + m && x < X1 - m && z > Z0 + m && z < Z1 - m;
  for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) {
    const x = F.x0 + i * st, z = F.z0 + j * st, k = j * W + i;
    let y = toY(alt[k]);
    y -= smoothstep(1500, 0, edge(x, z)) * 400;            // sink the outer rim into the haze
    if (inside(x, z, -2)) y -= inside(x, z, 60) ? 80 : 6; // tuck under the detailed valley
    ys[k] = y;
  }
  const CH = 100;
  for (let cj = 0; cj < H - 1; cj += CH) for (let ci = 0; ci < W - 1; ci += CH) {
    const nx = Math.min(CH, W - 1 - ci), nz = Math.min(CH, H - 1 - cj), w = nx + 1, n = w * (nz + 1);
    const pos = new Float32Array(n * 3), nrm = new Float32Array(n * 3), cols = new Float32Array(n * 3), idx = [];
    for (let j = 0; j <= nz; j++) for (let i = 0; i <= nx; i++) {
      const gi = ci + i, gj = cj + j, k = gj * W + gi, v = j * w + i;
      const x = F.x0 + gi * st, z = F.z0 + gj * st, y = ys[k];
      pos[v * 3] = x; pos[v * 3 + 1] = y; pos[v * 3 + 2] = z;
      const hl = ys[gi > 0 ? k - 1 : k], hr = ys[gi < W - 1 ? k + 1 : k], hd = ys[gj > 0 ? k - W : k], hu = ys[gj < H - 1 ? k + W : k];
      const ax = -(hr - hl) / (2 * st), az = -(hu - hd) / (2 * st), l = Math.hypot(ax, 1, az), ny = 1 / l;
      nrm[v * 3] = ax / l; nrm[v * 3 + 1] = ny; nrm[v * 3 + 2] = az / l;
      const a = alt[k], nzv = vnoise(x * 0.004, z * 0.004);
      c.copy(cRock).lerp(cRock2, vnoise(x * 0.01, y * 0.012));
      if (a < 4700) c.lerp(cScrub, smoothstep(4700, 4000, a) * 0.8 * smoothstep(0.55, 0.85, ny));
      if (a < 3900) c.lerp(cForest, smoothstep(3900, 3500, a) * smoothstep(0.45, 0.8, ny) * 0.85);
      const snowLine = 4950 + nzv * 500;
      const snowy = smoothstep(snowLine, snowLine + 300, a) * smoothstep(0.3, 0.55, ny + nzv * 0.15);
      c.lerp(cSnow, snowy);
      if (snowy > 0.5) c.lerp(cBlue, (1 - ny) * 0.4);
      cols[v * 3] = c.r; cols[v * 3 + 1] = c.g; cols[v * 3 + 2] = c.b;
    }
    for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) {
      const gx = F.x0 + (ci + i) * st, gz = F.z0 + (cj + j) * st;
      if (inside(gx, gz, 60) && inside(gx + st, gz + st, 60)) continue; // hidden under the valley anyway
      const a0 = j * w + i, b0 = a0 + w, c0 = b0 + 1, d0 = a0 + 1;
      idx.push(a0, b0, d0, b0, c0, d0);
    }
    if (!idx.length) continue;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('normal', new THREE.BufferAttribute(nrm, 3));
    g.setAttribute('color', new THREE.BufferAttribute(cols, 3));
    g.setIndex(idx);
    g.computeBoundingSphere();
    const m = new THREE.Mesh(g, mat);
    m.receiveShadow = false;
    scene.add(m);
    meshes.push(m);
  }
  return meshes;
}
