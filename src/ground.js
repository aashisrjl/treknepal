// Ground rendering: the splatted PBR terrain shader, wind-blown grass and the glacial river.
import * as THREE from 'three';
import * as T from './terrain.js';
import { terrainArrays, tex } from './textures.js';
import { mulberry32 } from './util.js';

export const shared = { time: { value: 0 }, wind: { value: 1 } };

// ---------- terrain ----------
export function makeTerrainMaterial() {
  const m = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1, metalness: 0 });
  m.onBeforeCompile = (sh) => {
    sh.uniforms.tAlb = { value: terrainArrays.albedo };
    sh.uniforms.tNrm = { value: terrainArrays.normal };
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', `#include <common>
        attribute vec4 splat; varying vec4 vSplat; varying vec3 vWPos; varying vec3 vWNrm;`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        vSplat = splat; vWPos = (modelMatrix * vec4(position, 1.0)).xyz; vWNrm = normalize(mat3(modelMatrix) * normal);`);
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>
        uniform sampler2DArray tAlb; uniform sampler2DArray tNrm;
        varying vec4 vSplat; varying vec3 vWPos; varying vec3 vWNrm;
        float tRough; vec3 tWN;
        vec4 A(vec2 uv, float l) { return texture(tAlb, vec3(uv, l)); }
        vec4 Nn(vec2 uv, float l) { vec4 n = texture(tNrm, vec3(uv, l)); n.xy = n.xy * 2.0 - 1.0; return n; }
        float th(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
        float tvn(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
          return mix(mix(th(i), th(i + vec2(1, 0)), f.x), mix(th(i + vec2(0, 1)), th(i + vec2(1, 1)), f.x), f.y); }
        // anti-tiling: two copies of the layer at noise-chosen offsets, blended by a slow noise,
        // so no repeat is visible from a distance (albedo and normal move together)
        void ST(vec2 uv, float l, out vec4 a, out vec4 n) {
          float k = tvn(uv * 0.37) * 7.0, i = floor(k), f = fract(k);
          vec2 oa = fract(sin(vec2(3.1, 7.7) * i) * 103.0), ob = fract(sin(vec2(3.1, 7.7) * (i + 1.0)) * 103.0);
          vec2 dx = dFdx(uv), dy = dFdy(uv);
          vec4 a0 = textureGrad(tAlb, vec3(uv + oa, l), dx, dy), a1 = textureGrad(tAlb, vec3(uv + ob, l), dx, dy);
          vec4 n0 = textureGrad(tNrm, vec3(uv + oa, l), dx, dy), n1 = textureGrad(tNrm, vec3(uv + ob, l), dx, dy);
          float b = smoothstep(0.25, 0.75, f + (n1.a - n0.a) * 0.4);
          a = mix(a0, a1, b); n = mix(n0, n1, b); n.xy = n.xy * 2.0 - 1.0;
        }
        void blendL(inout vec3 col, inout float rough, inout vec3 wn, inout float h, vec4 a, vec3 n, float lh, float w) {
          float b = clamp((w - 0.5) * 4.0 + (lh - h) * 1.5 + 0.5, 0.0, 1.0) * step(0.002, w);
          col = mix(col, a.rgb, b); rough = mix(rough, a.a, b); wn = mix(wn, n, b); h = mix(h, lh, b);
        }`)
      .replace('#include <map_fragment>', `
        vec3 N0 = normalize(vWNrm);
        vec2 p = vWPos.xz;
        float dist = length(vWPos - cameraPosition);
        float far = smoothstep(18.0, 140.0, dist);
        // grass (two scales to hide tiling)
        vec4 ga, gn, ga2, gn2; ST(p / 3.3, 0.0, ga, gn); ST(p / 23.0, 0.0, ga2, gn2);
        ga = mix(ga, ga2, far * 0.7);
        vec3 col = ga.rgb; float rough = ga.a; vec3 wn = vec3(gn.x, 0.0, gn.y) * (1.0 - far); float h = gn.a;
        // dirt / trail
        if (vSplat.x > 0.002) { vec4 da, dn; ST(p / 2.6, 1.0, da, dn); da = mix(da, A(p / 13.0, 1.0), far * 0.5);
          blendL(col, rough, wn, h, da, vec3(dn.x, 0.0, dn.y) * 1.2, dn.a, vSplat.x); }
        // river gravel
        if (vSplat.z > 0.002) { vec4 va, vn; ST(p / 2.2, 4.0, va, vn);
          blendL(col, rough, wn, h, va, vec3(vn.x, 0.0, vn.y) * 1.3, vn.a, vSplat.z); }
        // rock: triplanar
        if (vSplat.y > 0.002) {
          vec3 bw = pow(abs(N0), vec3(4.0)); bw /= (bw.x + bw.y + bw.z);
          float rs = 1.0 / 8.0;
          vec4 ry, rx, rz, ny, nx, nz;
          ST(vWPos.xz * rs, 2.0, ry, ny); ST(vWPos.zy * rs, 2.0, rx, nx); ST(vWPos.xy * rs, 2.0, rz, nz);
          vec4 ra = ry * bw.y + rx * bw.x + rz * bw.z;
          vec3 rn = vec3(ny.x, 0.0, ny.y) * bw.y + vec3(0.0, nx.y, nx.x) * bw.x + vec3(nz.x, nz.y, 0.0) * bw.z;
          float rh = ny.a * bw.y + nx.a * bw.x + nz.a * bw.z;
          // far away: a big, untiled rock face, banded by strata and streaked down the fall line
          float vfar = smoothstep(60.0, 400.0, dist);
          float strata = tvn(vWPos.xz * 0.018) * 0.6 + tvn(vWPos.xz * 0.07 + 13.0) * 0.4;
          vec3 rfar = mix(vec3(0.085, 0.078, 0.07), vec3(0.2, 0.185, 0.165), strata);
          ra.rgb = mix(ra.rgb, rfar * (0.8 + ra.rgb * 0.5), vfar * 0.6);
          blendL(col, rough, wn, h, ra, rn * 1.5 * (1.0 - vfar * 0.85), rh, vSplat.y);
        }
        // snow
        if (vSplat.w > 0.002) { vec4 sa, sn; ST(p / 11.0, 3.0, sa, sn);
          blendL(col, rough, wn, h, sa, vec3(sn.x, 0.0, sn.y) * 0.6, sn.a + 0.3, vSplat.w); }
        // large-scale tone variation
        float macro = A(p / 211.0, 2.0).g * 0.6 + tvn(p / 37.0) * 0.4;
        col *= 0.8 + macro * 0.42;
        diffuseColor.rgb *= col;
        tRough = rough;
        tWN = normalize(N0 + wn);`)
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = roughness * tRough;')
      .replace('#include <normal_fragment_maps>', 'normal = normalize((viewMatrix * vec4(tWN, 0.0)).xyz);');
  };
  return m;
}

// ---------- grass ----------
export function buildGrass(scene) {
  const W = T.NX + 1, H = T.NZ + 1, src = T.vertexData.hm;
  const hmTex = new THREE.DataTexture(src, W, H, THREE.RGFormat, THREE.FloatType);
  hmTex.minFilter = hmTex.magFilter = THREE.LinearFilter; hmTex.needsUpdate = true;

  const SIZE = 72, COUNT = 120000, rnd = mulberry32(77);
  const base = new THREE.BufferGeometry();
  // a tapered, slightly curved blade: 7 verts, 5 tris; y = 0..1
  const bp = [-0.5, 0, 0, 0.5, 0, 0, -0.42, 0.35, 0.02, 0.42, 0.35, 0.02, -0.28, 0.68, 0.07, 0.28, 0.68, 0.07, 0, 1, 0.16];
  base.setAttribute('position', new THREE.Float32BufferAttribute(bp, 3));
  base.setAttribute('normal', new THREE.Float32BufferAttribute(new Array(21).fill(0).map((_, i) => (i % 3 === 1 ? 1 : 0)), 3));
  base.setIndex([0, 1, 2, 1, 3, 2, 2, 3, 4, 3, 5, 4, 4, 5, 6]);
  const g = new THREE.InstancedBufferGeometry().copy(base);
  const blade = new Float32Array(COUNT * 4), extra = new Float32Array(COUNT * 2);
  for (let i = 0; i < COUNT; i++) {
    blade[i * 4] = rnd() * SIZE; blade[i * 4 + 1] = rnd() * SIZE; blade[i * 4 + 2] = rnd() * 6.283; blade[i * 4 + 3] = 0.16 + rnd() * rnd() * 0.42;
    extra[i * 2] = rnd(); extra[i * 2 + 1] = 0.035 + rnd() * 0.04;
  }
  g.setAttribute('aBlade', new THREE.InstancedBufferAttribute(blade, 4));
  g.setAttribute('aExtra', new THREE.InstancedBufferAttribute(extra, 2));
  g.instanceCount = COUNT;

  const center = { value: new THREE.Vector3() };
  const mat = new THREE.MeshStandardMaterial({ roughness: 0.85, metalness: 0, side: THREE.DoubleSide });
  mat.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, { hMap: { value: hmTex }, gCenter: center, time: shared.time, wind: shared.wind });
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', `#include <common>
        uniform sampler2D hMap; uniform vec3 gCenter; uniform float time; uniform float wind;
        attribute vec4 aBlade; attribute vec2 aExtra; varying float vH; varying float vR;`)
      .replace('#include <beginnormal_vertex>', 'vec3 objectNormal = vec3(0.0, 1.0, 0.0);')
      .replace('#include <begin_vertex>', `
        const float S = ${SIZE.toFixed(1)};
        vec2 wxz = gCenter.xz + mod(aBlade.xy - gCenter.xz + S * 0.5, S) - S * 0.5;
        vec2 huv = ((wxz - vec2(${T.X0.toFixed(1)}, ${T.Z0.toFixed(1)})) / ${T.CELL.toFixed(1)} + 0.5) / vec2(${W}.0, ${H}.0);
        vec2 hm = texture2D(hMap, huv).rg;
        float d = length(wxz - gCenter.xz);
        float fade = 1.0 - smoothstep(S * 0.3, S * 0.5, d);
        float hgt = aBlade.w * smoothstep(0.25, 0.75, hm.g) * fade;
        float c = cos(aBlade.z), s = sin(aBlade.z);
        float y = position.y;
        vec3 lp = vec3(position.x * aExtra.y, y * hgt, position.z * hgt);
        float sway = (sin(time * 1.9 + wxz.x * 0.21 + wxz.y * 0.13) * 0.6 + sin(time * 3.7 + wxz.x * 0.7) * 0.25) * wind;
        lp.z += sway * 0.22 * y * y * hgt;
        vec3 transformed = vec3(lp.x * c - lp.z * s, lp.y, lp.x * s + lp.z * c) + vec3(wxz.x, hm.r - 0.03, wxz.y);
        vH = y; vR = aExtra.x;`)
      .replace('#include <project_vertex>', `vec4 mvPosition = viewMatrix * vec4(transformed, 1.0); gl_Position = projectionMatrix * mvPosition;`)
      .replace('#include <worldpos_vertex>', 'vec4 worldPosition = vec4(transformed, 1.0);');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying float vH; varying float vR;')
      .replace('#include <color_fragment>', `
        vec3 gBase = mix(vec3(0.035, 0.07, 0.018), vec3(0.06, 0.095, 0.025), vR);
        vec3 gTip = mix(vec3(0.12, 0.2, 0.045), vec3(0.24, 0.26, 0.09), vR * vR);
        diffuseColor.rgb = mix(gBase, gTip, vH);`);
  };
  const mesh = new THREE.Mesh(g, mat);
  mesh.frustumCulled = false; mesh.receiveShadow = true; mesh.userData.noAO = true;
  scene.add(mesh);
  return { mesh, update(camPos) { center.value.copy(camPos); } };
}

// ---------- river ----------
export function makeWaterMaterial() {
  const t = tex('water');
  t.map.repeat.set(1, 1); t.normalMap.repeat.set(1, 1);
  const m = new THREE.MeshStandardMaterial({
    color: 0x8aa3a0, map: t.map, normalMap: t.normalMap, normalScale: new THREE.Vector2(0.9, 0.9),
    roughness: 0.24, metalness: 0.0, envMapIntensity: 0.55,
  });
  return { material: m, update(dt) { t.map.offset.y -= dt * 0.85; t.normalMap.offset.y -= dt * 0.85; } };
}
