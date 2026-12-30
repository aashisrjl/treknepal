// Sky dome, sun & moon, stars, clouds, fog: the whole day/night cycle.
import * as THREE from 'three';
import { lerp, smoothstep, mulberry32 } from './util.js';
import { riverX, riverY, Z0, Z1 } from './terrain.js';
import { RGBELoader } from 'three/addons/loaders/RGBELoader.js';
import { fetchAsset } from './assets.js';

// hour, sky top, horizon, sun intensity, hemisphere intensity
const KEYS = [
  [0, 0x070b1d, 0x141a33, 0.0, 0.16],
  [4.8, 0x0d1430, 0x2a2a48, 0.0, 0.2],
  [5.8, 0x2c3f78, 0xf0a878, 0.5, 0.45],
  [7, 0x3f86d6, 0xd6e6f2, 2.4, 0.85],
  [12, 0x3478cc, 0xe2ecf4, 2.8, 0.95],
  [15.5, 0x5e88bb, 0xe6dccd, 2.2, 0.85],
  [17.6, 0x3d4f86, 0xf4935e, 0.9, 0.55],
  [18.8, 0x1a2148, 0x6a4a6a, 0.0, 0.3],
  [20, 0x080c20, 0x161c36, 0.0, 0.16],
  [24, 0x070b1d, 0x141a33, 0.0, 0.16],
].map(([h, a, b, s, m]) => ({ h, top: new THREE.Color(a), hor: new THREE.Color(b), sun: s, hemi: m }));

function sample(hour) {
  let k = 0;
  while (k < KEYS.length - 2 && KEYS[k + 1].h <= hour) k++;
  const a = KEYS[k], b = KEYS[k + 1], t = (hour - a.h) / (b.h - a.h);
  return {
    top: a.top.clone().lerp(b.top, t), hor: a.hor.clone().lerp(b.hor, t),
    sun: lerp(a.sun, b.sun, t), hemi: lerp(a.hemi, b.hemi, t),
  };
}

export class Sky {
  constructor(scene, renderer) {
    this.scene = scene; this.renderer = renderer;
    this.uniforms = {
      top: { value: new THREE.Color() }, horizon: { value: new THREE.Color() },
      sunDir: { value: new THREE.Vector3(0, 1, 0) }, sunColor: { value: new THREE.Color(0xfff1d0) }, sunVis: { value: 1 },
      tPhoto: { value: null }, photoAmt: { value: 0 }, photoGain: { value: 1 }, photoTint: { value: new THREE.Color(1, 1, 1) }, photoRot: { value: 0 },
    };
    const skyMat = new THREE.ShaderMaterial({
      uniforms: this.uniforms, side: THREE.BackSide, depthWrite: false, fog: false,
      vertexShader: `varying vec3 vDir; void main(){ vDir = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }`,
      fragmentShader: `uniform vec3 top; uniform vec3 horizon; uniform vec3 sunDir; uniform vec3 sunColor; uniform float sunVis; varying vec3 vDir;
        uniform sampler2D tPhoto; uniform float photoAmt; uniform float photoGain; uniform vec3 photoTint; uniform float photoRot;
        void main(){ vec3 d = normalize(vDir); float h = d.y;
          vec3 col = mix(horizon, top, pow(clamp(h, 0.0, 1.0), 0.55));
          if (photoAmt > 0.001) { // a real photographed sky (clouds and all), turned so its sun sits where ours is
            float az = atan(d.z, d.x) + photoRot;
            vec2 uv = vec2(fract(az / 6.2831853 + 0.5), clamp(0.5 - asin(clamp(h, -1.0, 1.0)) / 3.1415927, 0.0, 1.0));
            vec3 ph = min(texture2D(tPhoto, uv).rgb * photoGain, vec3(2.5)) * photoTint;
            float w = photoAmt * smoothstep(-0.01, 0.06, h);
            // keep the time-of-day colour: scale the photo toward our gradient's brightness and hue near the horizon
            vec3 graded = mix(ph, ph * (horizon / max(dot(horizon, vec3(0.333)), 0.05)) * 0.6, (1.0 - smoothstep(0.0, 0.35, h)) * 0.35);
            col = mix(col, graded, w);
          }
          col = mix(col, horizon * 0.7, clamp(-h * 3.0, 0.0, 1.0));
          float s = max(dot(d, normalize(sunDir)), 0.0);
          col += sunColor * (pow(s, 900.0) * 6.0 + pow(s, 10.0) * 0.3) * sunVis;
          gl_FragColor = vec4(col, 1.0);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
    });
    this.dome = new THREE.Mesh(new THREE.SphereGeometry(15000, 48, 24), skyMat);
    this.dome.renderOrder = -2; this.dome.frustumCulled = false;
    scene.add(this.dome); this.dome.userData.noAO = true;
    // image-based lighting: the sky is rendered into an environment map every so often
    this.pmrem = new THREE.PMREMGenerator(renderer);
    this.envScene = new THREE.Scene();
    this.envScene.add(new THREE.Mesh(new THREE.SphereGeometry(100, 32, 16), skyMat));
    this.envRT = null; this.envHour = -99;

    // stars
    const rnd = mulberry32(99), sp = [];
    for (let i = 0; i < 1800; i++) {
      const u = rnd() * 2 - 1, a = rnd() * Math.PI * 2, y = Math.abs(u) * 0.95 + 0.05, r = Math.sqrt(1 - y * y);
      sp.push(Math.cos(a) * r * 14000, y * 14000, Math.sin(a) * r * 14000);
    }
    const sg = new THREE.BufferGeometry(); sg.setAttribute('position', new THREE.Float32BufferAttribute(sp, 3));
    this.stars = new THREE.Points(sg, new THREE.PointsMaterial({ color: 0xffffff, size: 1.7, sizeAttenuation: false, transparent: true, opacity: 0, fog: false, depthWrite: false }));
    this.stars.renderOrder = -1; this.stars.frustumCulled = false;
    scene.add(this.stars); this.stars.userData.noAO = true;
    this.moon = new THREE.Mesh(new THREE.SphereGeometry(170, 24, 16), new THREE.MeshBasicMaterial({ color: 0xf3f0e0, fog: false }));
    scene.add(this.moon);

    // lights
    this.sun = new THREE.DirectionalLight(0xfff1d6, 2.5);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(4096, 4096); this.sun.shadow.radius = 2.5;
    const sc = this.sun.shadow.camera;
    sc.left = -75; sc.right = 75; sc.top = 75; sc.bottom = -75; sc.near = 10; sc.far = 1000;
    this.sun.shadow.bias = -0.0004; this.sun.shadow.normalBias = 0.6;
    scene.add(this.sun, this.sun.target);
    this.moonLight = new THREE.DirectionalLight(0x9fb4e6, 0);
    scene.add(this.moonLight, this.moonLight.target);
    this.hemi = new THREE.HemisphereLight(0xcfe3ff, 0x4d4a3a, 0.35);
    scene.add(this.hemi);

    this.sunDir = new THREE.Vector3();
    this.clouds = new Clouds(scene);
  }

  // Loads the photographed sky (Poly Haven, CC0) and finds where its sun is, so it can be lined up with ours.
  async loadPhoto() {
    try {
      const buf = await (await fetchAsset('assets/sky.hdr')).arrayBuffer();
      const loader = new RGBELoader().setDataType(THREE.FloatType);
      const t = loader.parse(buf);
      const half = new Uint16Array(t.data.length); // half floats filter linearly on every WebGL2 device
      for (let i = 0; i < half.length; i++) half[i] = THREE.DataUtils.toHalfFloat(Math.min(t.data[i], 60000));
      const tex = new THREE.DataTexture(half, t.width, t.height, THREE.RGBAFormat, THREE.HalfFloatType);
      tex.colorSpace = THREE.LinearSRGBColorSpace; tex.wrapS = THREE.RepeatWrapping;
      tex.magFilter = tex.minFilter = THREE.LinearFilter; tex.generateMipmaps = false; tex.needsUpdate = true;
      // brightest spot = the photo's sun; average of the upper sky = exposure
      let best = -1, bx = 0, sum = 0, n = 0;
      const W = t.width, H = t.height, D = t.data;
      for (let y = 0; y < H / 2; y += 4) for (let x = 0; x < W; x += 4) {
        const i = (y * W + x) * 4, l = D[i] * 0.2126 + D[i + 1] * 0.7152 + D[i + 2] * 0.0722;
        if (l > best) { best = l; bx = x; }
        if (l < 50) { sum += l; n++; }
      }
      const avg = sum / Math.max(1, n);
      this.photoSunAz = (bx / W - 0.5) * Math.PI * 2; // azimuth in the shader's atan(z, x) frame
      this.uniforms.tPhoto.value = tex;
      this.uniforms.photoGain.value = 0.42 / Math.max(avg, 1e-3);
      this.hasPhoto = true;
      this.envHour = -99;
    } catch (e) { console.warn('Sky photo unavailable, using the painted sky.', e); }
  }

  update(hour, dt, camera, focus) {
    const k = sample(hour);
    const phi = (hour - 6) / 12 * Math.PI;
    this.sunDir.set(Math.cos(phi), Math.sin(phi) * 0.9, 0.42 * Math.sin(phi) + 0.2).normalize();
    const sunUp = smoothstep(-0.05, 0.18, this.sunDir.y);
    const night = 1 - smoothstep(-0.12, 0.08, this.sunDir.y);
    const auto = smoothstep(11.5, 14.5, hour) * (1 - smoothstep(19, 22.5, hour));
    const want = this.weatherMode === 'clear' ? 0 : this.weatherMode === 'cloudy' ? 0.9 : this.weatherMode === 'some' ? 0.45 : auto;
    this.cloudNow = this.cloudNow == null ? want : lerp(this.cloudNow, want, 1 - Math.exp(-dt * 0.6));
    const cloud = this.cloudNow;

    const grey = new THREE.Color(0xb9c1c9).multiplyScalar(lerp(0.15, 1, sunUp));
    const top = k.top.clone().lerp(grey, cloud * 0.45);
    const hor = k.hor.clone().lerp(grey, cloud * 0.55);
    this.uniforms.top.value.copy(top); this.uniforms.horizon.value.copy(hor);
    this.uniforms.sunDir.value.copy(this.sunDir);
    this.uniforms.sunVis.value = smoothstep(-0.1, 0.05, this.sunDir.y) * (1 - cloud * 0.6);
    this.uniforms.sunColor.value.set(0xffb070).lerp(new THREE.Color(0xfff4e0), smoothstep(0.0, 0.4, this.sunDir.y));
    if (this.hasPhoto) {
      const day = smoothstep(0.02, 0.3, this.sunDir.y);
      this.uniforms.photoAmt.value = day * (1 - cloud * 0.7);
      this.uniforms.photoTint.value.set(0xffc49a).lerp(new THREE.Color(1, 1, 1), smoothstep(0.08, 0.45, this.sunDir.y)).multiplyScalar(lerp(0.55, 1, day));
      this.uniforms.photoRot.value = this.photoSunAz - Math.atan2(this.sunDir.z, this.sunDir.x);
      this.clouds.photo = this.uniforms.photoAmt.value;
    }

    const fog = this.scene.fog;
    fog.color.copy(hor);
    fog.density = lerp(lerp(0.000075, 0.00022, night), 0.0019, cloud);

    this.sun.intensity = k.sun * sunUp * (1 - cloud * 0.45);
    this.sun.color.copy(this.uniforms.sunColor.value);
    this.sun.position.copy(focus).addScaledVector(this.sunDir, 400);
    this.sun.target.position.copy(focus);
    const moonDir = new THREE.Vector3(-this.sunDir.x, -this.sunDir.y, this.sunDir.z).normalize();
    this.moonLight.intensity = 0.45 * night;
    this.moonLight.position.copy(focus).addScaledVector(moonDir, 400);
    this.moonLight.target.position.copy(focus);
    this.hemi.intensity = k.hemi * 0.35;
    this.hemi.color.copy(top).lerp(new THREE.Color(0xffffff), 0.45);

    this.dome.position.copy(camera.position);
    this.stars.position.copy(camera.position);
    this.stars.material.opacity = night * (1 - cloud * 0.8);
    this.moon.position.copy(camera.position).addScaledVector(moonDir, 12500);
    this.moon.visible = night > 0.05;

    this.clouds.update(dt, cloud, sunUp);
    if (Math.abs(hour - this.envHour) > 0.2) {
      this.envHour = hour;
      const old = this.envRT;
      this.envRT = this.pmrem.fromScene(this.envScene, 0, 0.1, 500);
      this.scene.environment = this.envRT.texture;
      if (old) old.dispose();
    }
    this.scene.environmentIntensity = lerp(0.12, 1.0, sunUp) * (1 - cloud * 0.25);
    const weather = night > 0.6 ? (cloud > 0.3 ? 'Cloudy night' : 'Clear night')
      : cloud > 0.7 ? 'Cloudy' : cloud > 0.15 ? 'Clouds rolling in' : 'Clear';
    return { night, cloud, sunUp, weather };
  }
}

class Clouds {
  constructor(scene) {
    const rnd = mulberry32(5);
    const geo = new THREE.IcosahedronGeometry(1, 2);
    this.highMat = new THREE.MeshLambertMaterial({ color: 0xffffff, emissive: 0xffffff, emissiveIntensity: 0.5, transparent: true, opacity: 0.85, depthWrite: false, fog: false });
    this.lowMat = new THREE.MeshLambertMaterial({ color: 0xffffff, emissive: 0xdfe5ea, emissiveIntensity: 0.45, transparent: true, opacity: 0, depthWrite: false });
    const make = (n, fn) => {
      const list = [];
      for (let i = 0; i < n; i++) {
        const c = fn(), puffs = [];
        const m = 5 + ((rnd() * 5) | 0);
        for (let k = 0; k < m; k++) puffs.push([(rnd() - 0.5) * 2.4, (rnd() - 0.3) * 0.6, (rnd() - 0.5) * 1.4, 0.5 + rnd() * 0.6]);
        c.puffs = puffs; list.push(c);
      }
      return list;
    };
    this.high = make(34, () => ({ x: rnd() * 4400 - 2200, z: rnd() * 4400 - 2200, y: 950 + rnd() * 500, s: 60 + rnd() * 70 }));
    this.low = make(30, () => { const z = Z0 + rnd() * (Z1 - Z0); return { x: riverX(z) + (rnd() < 0.5 ? -1 : 1) * (60 + rnd() * 260), z, y: riverY(z) + 70 + rnd() * 130, s: 16 + rnd() * 18 }; });
    const count = (l) => l.reduce((a, c) => a + c.puffs.length, 0);
    this.highMesh = new THREE.InstancedMesh(geo, this.highMat, count(this.high));
    this.lowMesh = new THREE.InstancedMesh(geo, this.lowMat, count(this.low));
    this.highMesh.frustumCulled = this.lowMesh.frustumCulled = false;
    scene.add(this.highMesh, this.lowMesh); this.highMesh.userData.noAO = this.lowMesh.userData.noAO = true;
    this._m = new THREE.Matrix4(); this._v = new THREE.Vector3(); this._s = new THREE.Vector3(); this._q = new THREE.Quaternion();
    this.write(this.highMesh, this.high, 1);
  }
  write(mesh, list, grow) {
    let i = 0;
    for (const c of list) {
      for (const p of c.puffs) {
        const s = c.s * p[3] * grow;
        this._v.set(c.x + p[0] * c.s, c.y + p[1] * c.s, c.z + p[2] * c.s);
        this._s.set(s, s * 0.6, s);
        this._m.compose(this._v, this._q, this._s);
        mesh.setMatrixAt(i++, this._m);
      }
    }
    mesh.instanceMatrix.needsUpdate = true;
  }
  update(dt, cloud, sunUp) {
    for (const c of this.high) { c.x += 4 * dt; if (c.x > 2400) c.x = -2400; }
    for (const c of this.low) { c.z -= 6 * dt; if (c.z < Z0) { c.z = Z1; } c.x = c.x; }
    this.write(this.highMesh, this.high, 1);
    this.lowMesh.visible = cloud > 0.01;
    if (this.lowMesh.visible) this.write(this.lowMesh, this.low, 0.35 + 0.65 * cloud);
    this.lowMat.opacity = cloud * 0.8;
    this.highMat.opacity = (0.55 + cloud * 0.35) * (1 - (this.photo || 0) * 0.85);
    this.highMesh.visible = this.highMat.opacity > 0.02;
    const b = lerp(0.3, 1, sunUp);
    this.highMat.color.setScalar(b); this.lowMat.color.setScalar(b);
    this.highMat.emissiveIntensity = 0.55 * b; this.lowMat.emissiveIntensity = 0.5 * b;
  }
}
