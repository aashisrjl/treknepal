// Trek Nepal. Step 2: Lukla → Phakding → Namche Bazaar, with PBR visuals.
import * as THREE from 'three';
import * as T from './terrain.js';
import { initTerrainTextures, initPropTextures, pbr, loadPhotoTextures } from './textures.js';
import { makeTerrainMaterial, buildGrass, makeWaterMaterial, shared } from './ground.js';
import { buildMountains } from './mountains.js';
import { Sky } from './sky.js';
import * as HUD from './hud.js';
import * as Audio from './audio.js';
import * as Music from './music.js';
import * as Talk from './talk.js';
import * as MiniMap from './minimap.js';
import { makeBike, animateBike, fitRider, riderPose, BIKE } from './bike.js';
import { clamp, lerp, lerpAngle, fmtInt } from './util.js';
import * as Menu from './menu.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { GTAOPass } from 'three/addons/postprocessing/GTAOPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';

const TIME_SCALE = 1; // game minutes per real second (times the clock setting)
// With a guide, Dawa walks with you and gives the tips; trekking on your own, they come from your guidebook.
let DAWA = 'Dawa · your guide';
const solo = () => Menu.choice.guide === 'solo';
function applyGuide() {
  DAWA = solo() ? 'Your guidebook' : 'Dawa · your guide';
  HUD.setGuideName(DAWA);
  dawa.root.visible = !solo();
  if (solo()) dawa.root.position.set(1e5, -500, 1e5); // well out of everyone's way
}
Menu.initMenu();
const step = (msg, pct) => new Promise((r) => { Menu.setProgress(pct, msg); setTimeout(r, 30); });

// ---------- renderer / scene ----------
const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(devicePixelRatio, 1.75));
renderer.setSize(innerWidth, innerHeight);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 0.95;
document.getElementById('app').appendChild(renderer.domElement);

const scene = new THREE.Scene();
scene.fog = new THREE.FogExp2(0xdde8f0, 0.0001);
const camera = new THREE.PerspectiveCamera(56, innerWidth / innerHeight, 0.3, 24000);
// ---------- post: ambient occlusion, a soft bloom, a warm filmic grade ----------
const composer = new EffectComposer(renderer, new THREE.WebGLRenderTarget(innerWidth, innerHeight, { type: THREE.HalfFloatType, samples: 4 }));
composer.setPixelRatio(renderer.getPixelRatio());
composer.setSize(innerWidth, innerHeight);
composer.addPass(new RenderPass(scene, camera));
const gtao = new GTAOPass(scene, camera, innerWidth, innerHeight);
gtao.output = GTAOPass.OUTPUT.Default;
gtao.blendIntensity = 0.85;
gtao.updateGtaoMaterial({ radius: 0.6, distanceExponent: 1.6, thickness: 1.5, scale: 1.2, samples: 12, distanceFallOff: 1, screenSpaceRadius: false });
gtao.updatePdMaterial({ lumaPhi: 10, depthPhi: 2, normalPhi: 3, radius: 6, rings: 2, samples: 12 });
{ // skip objects whose custom shaders the AO normal pass can't reproduce (grass, sky)
  const ro = gtao.renderOverride.bind(gtao), hidden = [];
  gtao.renderOverride = (...args) => {
    if (args[1] === gtao.normalMaterial) scene.traverseVisible((o) => { if (o.userData.noAO) { o.visible = false; hidden.push(o); } });
    ro(...args);
    while (hidden.length) hidden.pop().visible = true;
  };
}
composer.addPass(gtao);
const bloom = new UnrealBloomPass(new THREE.Vector2(innerWidth, innerHeight), 0.22, 0.5, 0.92);
composer.addPass(bloom);
composer.addPass(new OutputPass());
const grade = new ShaderPass({
  uniforms: { tDiffuse: { value: null }, uWarm: { value: 1 }, uVig: { value: 0.32 } },
  vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
  fragmentShader: `uniform sampler2D tDiffuse; uniform float uWarm; uniform float uVig; varying vec2 vUv;
    void main(){
      vec3 c = texture2D(tDiffuse, vUv).rgb;
      float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
      c = mix(vec3(l), c, 1.12);                                   // a little more colour
      c = (c - 0.5) * 1.06 + 0.5;                                  // and contrast
      c += uWarm * (vec3(0.025, 0.012, -0.02) * smoothstep(0.35, 0.9, l) + vec3(-0.012, 0.0, 0.018) * (1.0 - smoothstep(0.0, 0.35, l))); // warm highs, cool shadows
      vec2 d = vUv - 0.5; c *= 1.0 - uVig * dot(d, d) * 1.6;      // soft vignette
      gl_FragColor = vec4(clamp(c, 0.0, 1.0), 1.0);
    }`,
});
composer.addPass(grade);
// quality: 2 = AO + bloom, 1 = bloom only, 0 = plain render. Drops by itself if frames get slow.
// ---------- player settings (saved in the browser) ----------
const SET_DEF = { clickLook: true, quality: 'auto', weather: 'auto', clock: 1, sens: 1, invert: false, bubbles: true, hints: true };
const S = Object.assign({}, SET_DEF, JSON.parse(localStorage.getItem('himal.settings') || '{}'));
const saveS = () => localStorage.setItem('himal.settings', JSON.stringify(S));
let settingsOpen = false, mapOpen = false;
const uiOpen = () => settingsOpen || mapOpen;
let quality = 2, slowT = 0;
function setQuality(q) {
  quality = q; gtao.enabled = q >= 2; bloom.enabled = q >= 1;
  const pr = Math.min(devicePixelRatio, q >= 1 ? 1.75 : 1.25);
  renderer.setPixelRatio(pr); composer.setPixelRatio(pr); composer.setSize(innerWidth, innerHeight);
}
function watchFrameRate(dt) {
  if (S.quality !== 'auto' || quality === 0 || document.hidden) return;
  slowT = dt > 1 / 28 ? slowT + dt : Math.max(0, slowT - dt * 0.5);
  if (slowT > 4) { slowT = 0; setQuality(quality - 1); }
}
addEventListener('resize', () => {
  camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix();
  renderer.setSize(innerWidth, innerHeight);
  composer.setSize(innerWidth, innerHeight);
});

await step('Fetching stone, grass and snow', 3);
await loadPhotoTextures();
await step('Weaving stone, grass and snow', 6);
initTerrainTextures();
initPropTextures();
await step('Meeting the people of Khumbu', 9);
const { loadPeople, poseBody } = await import('./people.js');
await loadPeople();
const { makePerson, animatePerson, makeYak, animateYak, makeDog, animateDog, makeCow, makeChicken, animateChicken } = await import('./characters.js');

// ---------- gear: what you wear changes how the trail treats you ----------
// warm: warmth target bonus · wet: how much cloud and drizzle chill you · chill: how fast you cool down
// load: stamina cost of climbing and running · poles: save the legs on steep steps
const GEAR_FX = {
  down: { name: 'Down jacket', pack: 12, warm: 14, wet: 0.8, chill: 0.65, load: 1.25, poles: true },
  shell: { name: 'Rain shell', pack: 11, warm: 6, wet: 0.35, chill: 0.85, load: 1.12, poles: true },
  fleece: { name: 'Fleece', pack: 6, warm: 0, wet: 1.25, chill: 1.3, load: 0.78, poles: false },
};
// what you are wearing right now: the jacket and hat can go in the bag
const wear = { jacket: true, hat: true };
const gearFx = () => {
  const G = GEAR_FX[Menu.choice.gear];
  if (wear.jacket) return G;
  return { ...G, name: `${G.name} (in bag)`, warm: -5, wet: 1.45, chill: 1.5, load: G.load * 0.92 };
};

// ---------- trekker looks + portraits for the setup screen ----------
function heroLookRaw(c) { const j = wear.jacket, h = wear.hat; wear.jacket = wear.hat = true; const l = heroLook(c); wear.jacket = j; wear.hat = h; return l; }
function heroLook({ who, gear }) {
  const body = who === 'she'
    ? { female: true, skin: 0xd2a07c, hair: 0x1a120c, scale: 0.95, build: 0.92 }
    : { skin: 0xc89270, hair: 0x2a1a10 };
  const kit = {
    down: { jacket: 0xc23b28, pants: 0x2f3a48, hat: 'beanie', hatColor: 0x2c5fa8, pack: 'big', packColor: 0xe58a2b, poles: true, gloves: 0x2a2a2a },
    shell: { jacket: 0x2d5d9a, jacketType: 'cloth', pants: 0x4a4a3e, hat: 'sun', hatColor: 0xd9c9a0, pack: 'big', packColor: 0x3b3f45, poles: true },
    fleece: { jacket: 0x5e6b3c, jacketType: 'cloth', pants: 0x2d2d33, hat: 'cap', hatColor: 0x8a2a1a, pack: 'day', packColor: 0xb5462b, poles: true },
  }[gear];
  const look = { ...body, ...kit, seed: 3 };
  if (who === 'she' && gear === 'down') look.hat = null; // show her hair and braid
  if (!wear.jacket) Object.assign(look, { jacket: who === 'she' ? 0x5a6f8c : 0x55606e, jacketType: 'cloth', gloves: null }); // just the base layer
  if (!wear.hat) look.hat = null;
  return look;
}
const portraits = (() => {
  const r = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true });
  r.setPixelRatio(1); r.toneMapping = THREE.ACESFilmicToneMapping; r.toneMappingExposure = 1.05;
  const sc = new THREE.Scene();
  sc.add(new THREE.HemisphereLight(0xdfe8f5, 0x5a4a3a, 1.5));
  const key = new THREE.DirectionalLight(0xfff0dc, 2.8); key.position.set(2.2, 3, 3); sc.add(key);
  const rim = new THREE.DirectionalLight(0xa8c0ff, 1.6); rim.position.set(-3, 2.5, -2.5); sc.add(rim);
  const cam = new THREE.PerspectiveCamera(24, 1, 0.1, 30);
  let alive = true;
  return {
    shot(look, kind) {
      if (!alive) return null;
      const p = makePerson(look);
      animatePerson(p, 0, 0.016);
      sc.add(p.root);
      if (kind === 'bust') {
        r.setSize(300, 366); cam.aspect = 300 / 366; cam.fov = 24;
        p.root.rotation.y = 0.5; cam.position.set(0.05, 1.78, 2.5); cam.lookAt(0, 1.56, 0);
      } else {
        r.setSize(232, 140); cam.aspect = 232 / 140; cam.fov = 26;
        p.root.rotation.y = 2.3; cam.position.set(0, 1.15, 4.7); cam.lookAt(0, 1.0, 0);
      }
      cam.updateProjectionMatrix();
      r.render(sc, cam);
      sc.remove(p.root);
      return r.domElement.toDataURL('image/png');
    },
    dispose() { if (alive) { alive = false; r.dispose(); r.forceContextLoss(); } },
  };
})();
function renderPortraits(which = 'all') {
  const c = Menu.choice;
  if (which !== 'gear') for (const w of Menu.WHO) Menu.setThumb(`who-${w.id}`, portraits.shot(heroLook({ who: w.id, gear: c.gear }), 'bust'));
  if (which !== 'who') for (const g of Menu.GEAR) Menu.setThumb(`gear-${g.id}`, portraits.shot(heroLook({ who: c.who, gear: g.id }), 'full'));
}
await step('Dressing the trekkers', 14);
renderPortraits();

await step('Carving the Dudh Koshi valley', 22);
T.initTerrain();
await step('Laying the stone trail', 45);
const { buildWorld, colliders, interactables, karmaZones, seats } = await import('./props.js');
const terrainMat = makeTerrainMaterial();
for (const m of T.buildTerrainMeshes(terrainMat)) scene.add(m);
const water = makeWaterMaterial();
for (const m of T.buildRiverMeshes(water.material)) scene.add(m);
const tm = T.buildTrailMesh(pbr('trail', 0xa59d92, { roughness: 0.95, normalScale: 1.4 }), pbr('rock', 0xb5ada2));
scene.add(tm.ribbon, tm.steps);
const grass = buildGrass(scene);
await step('Raising the Himalaya', 60);
buildMountains(scene);
const sky = new Sky(scene, renderer);
await sky.loadPhoto();
await step('Building villages, bridges and forests', 72);
const world = buildWorld(scene);

// ---------- characters ----------
await step('Waking the villages', 90);
let hero = makePerson(heroLook(Menu.choice));
scene.add(hero.root);
const headlamp = new THREE.SpotLight(0xfff1d6, 0, 55, 0.55, 0.5, 1.1);
headlamp.position.set(0, 1.75, 0.2);
const lampTarget = new THREE.Object3D(); lampTarget.position.set(0, 0.4, 9);
hero.root.add(headlamp, lampTarget); headlamp.target = lampTarget;
function rebuildHero() {
  const old = hero;
  hero = makePerson(heroLook(Menu.choice));
  hero.root.position.copy(old.root.position); hero.root.rotation.y = old.root.rotation.y;
  scene.remove(old.root); scene.add(hero.root);
  hero.root.add(headlamp, lampTarget);
  hero.rideHook = riderPose;
  if (state.bike) { hero.ride = state.bike; fitRider(hero, state.bike); }
}

const dawa = makePerson({ jacket: 0x1f5c9e, pants: 0x262626, hat: 'cap', hatColor: 0xd9a82a, pack: 'day', packColor: 0x3a424c, skin: 0xa8714c, seed: 5 });
scene.add(dawa.root);
const pema = makePerson({ jacket: 0x7c2434, jacketType: 'cloth', pants: 0x2a2226, hat: null, apron: true, female: true, skin: 0xb37c55, seed: 7, build: 0.95, scale: 0.96 });
scene.add(pema.root);
pema.root.position.set(world.pemaSpot.x, T.getHeight(world.pemaSpot.x, world.pemaSpot.z), world.pemaSpot.z);
pema.root.rotation.y = world.pemaSpot.yaw;
interactables.push({ id: 'pema', x: world.pemaSpot.x, z: world.pemaSpot.z, r: 2.6, label: 'Talk to Pema' });

// Nima, Pema's son: a young porter in a green cap, resting at the chautara.
const nima = makePerson({ jacket: 0x5a4a3a, jacketType: 'cloth', pants: 0x2d2d2d, hat: 'cap', hatColor: 0x2e8b3e, pack: 'doko', skin: 0xa36b45, seed: 11, scale: 0.97 });
scene.add(nima.root);
const nimaState = { mode: 'rest', s: world.nima.s, speed: 1.05 };
function placeNimaAtRest() {
  nima.root.position.set(world.nima.x, T.getHeight(world.nima.x, world.nima.z), world.nima.z);
  nima.root.rotation.y = world.nima.yaw + Math.PI;
  nimaState.mode = 'rest'; nimaState.s = world.nima.s;
}
placeNimaAtRest();
const nimaTalk = { id: 'nima', x: world.nima.x, z: world.nima.z, r: 3, label: 'Talk to the porter in the green cap' };
interactables.push(nimaTalk);

const walkers = [
  { p: makePerson({ jacket: 0x2f7d5a, hat: 'sun', hatColor: 0xd9c9a0, pack: 'big', packColor: 0x3a5aa8, poles: true, skin: 0xe8c3a0, hair: 0xc9a060, seed: 21 }), s: 260, dir: 1, speed: 1.2, who: 'Trekker from Germany', line: 'Namaste! First day too? My legs say yes.' },
  { p: makePerson({ jacket: 0x8a4fb0, hat: 'beanie', hatColor: 0x333333, pack: 'big', packColor: 0xc0392b, skin: 0xd9a47c, seed: 22 }), s: 640, dir: -1, speed: 1.35, who: 'Trekker heading home', line: 'Namaste! We just came down from Base Camp. Go slow up there. It is worth it.' },
  { p: makePerson({ jacket: 0x6b5a45, jacketType: 'cloth', pants: 0x2d2d2d, hat: 'cap', hatColor: 0x8a3a2a, pack: 'doko', skin: 0xa8714c, seed: 23 }), s: 900, dir: -1, speed: 0.9, who: 'Porter', line: 'namaste', porter: true, voice: 'm2' },
  { p: makePerson({ jacket: 0xe0b23a, hat: 'beanie', hatColor: 0x1f6f8b, pack: 'big', packColor: 0x2f2f2f, poles: true, skin: 0x8d5a3b, seed: 24 }), s: 1700, dir: 1, speed: 1.15, who: 'Trekker from Kathmandu', line: 'Namaste! My first time in Khumbu too. Namche tonight?' },
  { p: makePerson({ jacket: 0x4a5a3a, jacketType: 'cloth', pants: 0x333333, hat: 'cap', hatColor: 0x444444, pack: 'doko', skin: 0x9a6440, seed: 25 }), s: 2500, dir: -1, speed: 0.95, who: 'Porter', line: 'bistarai', porter: true, voice: 'm1' },
  { p: makePerson({ jacket: 0x3b6ea8, hat: 'sun', hatColor: 0xf0ece0, pack: 'day', packColor: 0xb5462b, poles: true, skin: 0xf0d0b5, hair: 0x8a5a30, seed: 26 }), s: 3500, dir: -1, speed: 1.25, who: 'Trekker from Japan', line: 'Konnichiwa, namaste! We saw Everest this morning from up there!' },
];
// The trail's own people: mostly Nepali. Porters, Sherpa guides, villagers carrying loads home, monks, kids.
const NEP_SKIN = [0x9a6440, 0xa8714c, 0x8d5a3b, 0xb37c55, 0x93603f, 0xa36b45];
const CLOTH = [0x6b5a45, 0x4a5a3a, 0x5a4a3a, 0x3e3a36, 0x6a3a2a, 0x2f3d52, 0x55463a];
const BRIGHT = [0x7c2434, 0x2a6fdb, 0xc0392b, 0x2e8b57, 0xd35400, 0x8e44ad, 0xe0b23a];
// greeting lines are ids into the recorded Nepali voice lines (tools/voice_lines.json)
const NEP_LINES = ['namaste', 'kaha', 'bistarai', 'khana', 'yatra', 'tashi', 'namcheclose', 'chiso', 'kahabata', 'pani'];
const rndP = (() => { let a = 90210; return () => { a |= 0; a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; })();
const pickP = (arr) => arr[(rndP() * arr.length) | 0];
function localPerson(kind, seed) {
  const skin = pickP(NEP_SKIN);
  switch (kind) {
    case 'porter': return { look: { jacket: pickP(CLOTH), jacketType: 'cloth', pants: 0x2d2d2d, hat: rndP() < 0.6 ? 'cap' : 'beanie', hatColor: pickP(CLOTH), pack: 'doko', skin, seed }, who: 'Porter', porter: true, speed: 0.85 + rndP() * 0.2, line: pickP(['baato', 'bhari', 'bistarai', 'namaste']), voice: pickP(['m1', 'm2']) };
    case 'woman': return { look: { jacket: pickP(BRIGHT), jacketType: 'cloth', pants: 0x2a2226, hat: null, apron: true, female: true, skin, seed, build: 0.95, scale: 0.95, pack: rndP() < 0.45 ? 'doko' : null, load: rndP() < 0.6 ? 'wood' : 'sacks' }, who: 'Village woman', speed: 0.95 + rndP() * 0.2, voice: pickP(['f1', 'f2']) };
    case 'guide': return { look: { jacket: pickP([0x1f5c9e, 0xc0392b, 0x2e2e2e, 0x2e8b57]), pants: 0x262626, hat: 'cap', hatColor: pickP(BRIGHT), pack: 'day', packColor: 0x3a424c, skin, seed }, who: 'Sherpa guide', speed: 1.15 + rndP() * 0.2, voice: pickP(['m1', 'm2']), line: pickP(['tashi', 'yatra', 'pani', 'bistarai']) };
    case 'monk': return { look: { jacket: 0x7a1f24, jacketType: 'cloth', pants: 0x7a1f24, hat: null, hair: 0x1a1410, skin, seed }, who: 'Monk', speed: 0.9, voice: 'm1', line: pickP(['tashi', 'namaste']) };
    case 'kid': return { look: { jacket: pickP(BRIGHT), jacketType: 'cloth', pants: 0x2a2a3a, hat: rndP() < 0.5 ? 'beanie' : null, hatColor: pickP(BRIGHT), skin, seed, scale: 0.62, pack: rndP() < 0.5 ? 'day' : null, packColor: pickP(BRIGHT) }, who: 'Village kid', speed: 1.2, line: pickP(['k_choc', 'k_photo', 'kahabata', 'namaste']), voice: 'kid' };
    case 'man': default: return { look: { jacket: pickP(CLOTH), jacketType: 'cloth', pants: 0x333333, hat: 'cap', hatColor: pickP(CLOTH), skin, seed, pack: rndP() < 0.35 ? 'doko' : null, load: rndP() < 0.5 ? 'wood' : 'sacks' }, who: 'Villager', speed: 0.95 + rndP() * 0.2, voice: pickP(['m1', 'm2']) };
  }
}
const KINDS = ['porter', 'porter', 'porter', 'woman', 'woman', 'guide', 'man', 'man', 'monk', 'kid'];
const FROM = ['Germany', 'Australia', 'India', 'the USA', 'Korea', 'France', 'Kathmandu', 'Japan', 'Brazil', 'the UK', 'Israel', 'China'];
const TREK_SKIN = [0xf0d0b5, 0xe8c3a0, 0xd9a47c, 0x8d5a3b, 0xc68a5e, 0xf2d6c0, 0x6b4430];
function trekkerPerson(seed) {
  const female = rndP() < 0.45;
  return { look: { jacket: pickP([0xc8402e, 0x2f7d5a, 0x3b6ea8, 0xe0b23a, 0x8a4fb0, 0x1f6f8b, 0xd35400]), hat: pickP(['sun', 'beanie', 'cap']), hatColor: pickP([0xd9c9a0, 0x333333, 0xf0ece0, 0x8a2a2a]),
    pack: rndP() < 0.6 ? 'big' : 'day', packColor: pickP([0x3a5aa8, 0xc0392b, 0x2f2f2f, 0xe08a2a]), poles: rndP() < 0.7, skin: pickP(TREK_SKIN), hair: pickP([0xc9a060, 0x8a5a30, 0x16110d, 0x4a3020]), female, seed },
    who: `Trekker from ${pickP(FROM)}`, speed: 1.05 + rndP() * 0.3, voice: female ? pickP(['f1', 'f2']) : pickP(['m1', 'm2']),
    line: pickP(['Hi! Namaste!', 'Namaste! Beautiful day, huh?', 'Namaste! How are your legs?', 'Hello! Namaste!']) };
}
{
  const L = T.trail.length, n = 50;
  for (let k = 0; k < n; k++) {
    let s0 = 30 + ((k + rndP() * 0.8) / n) * (L - 60);
    for (let g = 0; g < 20 && T.trailAt(s0).bridge; g++) s0 += 7;
    const P = localPerson(pickP(KINDS), 200 + k);
    walkers.push({ p: makePerson(P.look), s: s0, dir: rndP() < 0.5 ? 1 : -1, speed: P.speed, who: P.who, line: P.line || pickP(NEP_LINES), porter: !!P.porter, local: true, voice: P.voice });
  }
  // porter groups: two to four porters walking together a few steps apart, the same load style, the same slow pace
  for (let g = 0; g < 9; g++) {
    let s0 = 120 + ((g + rndP() * 0.6) / 9) * (L - 240);
    const dir = g % 3 === 1 ? -1 : 1, size = 2 + ((rndP() * 3) | 0), speed = 0.82 + rndP() * 0.12;
    const load = pickP(['boxes', 'plywood', 'gas', 'sacks', 'duffels', 'mixed']);
    for (let m = 0; m < size; m++) {
      let sm = s0 - dir * m * (3.5 + rndP() * 1.5);
      for (let q = 0; q < 20 && T.trailAt(sm).bridge; q++) sm += 7;
      const P = localPerson('porter', 700 + g * 5 + m); P.look.load = load;
      walkers.push({ p: makePerson(P.look), s: sm, dir, speed, who: 'Porter', line: P.line, porter: true, local: true, voice: P.voice, group: g });
    }
  }
  for (let k = 0; k < 8; k++) {
    let s0 = 80 + ((k + 0.5) / 8) * (L - 160) + rndP() * 60;
    for (let g = 0; g < 20 && T.trailAt(s0).bridge; g++) s0 += 7;
    const P = trekkerPerson(300 + k);
    walkers.push({ p: makePerson(P.look), s: s0, dir: k % 2 ? -1 : 1, speed: P.speed, who: P.who, line: P.line, voice: P.voice, foreign: true });
  }
}
Talk.initBubbles(camera);
const TREKKER_VOICES = ['m1', 'f2', 'm2', 'm1', 'm2', 'f1'];
walkers.forEach((w, i) => {
  scene.add(w.p.root); w.off = 0.9; w.y = T.trailAt(w.s).y; w.meet = 0; w.vs = w.speed;
  w.voice = w.voice || TREKKER_VOICES[i % TREKKER_VOICES.length]; w.rate = 0.94 + rndP() * 0.12;
  if (!w.local && !w.porter) w.foreign = true;
  w.asker = w.foreign && w.dir > 0; // on the way up they have questions; coming down they have tips
});

// People who stay put: neighbours chatting by the trail in each village, and the Namche market.
const standers = [];
function addStander(look, x, z, yaw, who, line, talkTo) {
  const p = makePerson(look); scene.add(p.root);
  p.root.position.set(x, T.getHeight(x, z), z); p.root.rotation.y = yaw;
  const st = { p, x, z, yaw, who, line, talkTo, greeted: false, meet: 0, rate: 0.94 + rndP() * 0.12, chatT: 3 + rndP() * 8 };
  colliders.push({ type: 'circle', x, z, r: 0.3 });
  standers.push(st); return st;
}
function freeSpot(x, z) {
  if (T.isBlocked(x, z) || T.riverDist(x, z) < T.riverWAt(x, z) + 5) return false;
  const h = T.getHeight(x, z);
  for (const [ox, oz] of [[0.8, 0], [-0.8, 0], [0, 0.8], [0, -0.8]]) if (Math.abs(T.getHeight(x + ox, z + oz) - h) > 0.45) return false;
  for (const c of colliders) {
    if (c.type === 'circle') { if (Math.hypot(x - c.x, z - c.z) < c.r + 1.3) return false; }
    else if (Math.hypot(x - c.x, z - c.z) < Math.hypot(c.hw, c.hd) + 1.2) return false;
  }
  return true;
}
{
  const villageS = [40, 90, 140, T.trail.marks.phakding - 20, T.trail.marks.phakding + 40, T.FEAT.monjo, T.FEAT.benkar ?? T.trail.roles.benkar.s0 - 60, T.FEAT.monjoGate - 40, T.FEAT.jorsale, T.trail.length - 60, T.trail.length - 25];
  for (const vs of [...villageS, ...villageS]) { // two groups of neighbours chatting in each village
    for (let tries = 0; tries < 12; tries++) {
      const s0 = vs + (rndP() - 0.5) * 50, tp = T.trailAt(s0);
      if (tp.bridge) continue;
      const side = rndP() < 0.5 ? 1 : -1, lat = 2.9 + rndP() * 0.8;
      const nx = -tp.dz * side, nz = tp.dx * side;
      const ax = tp.x + nx * lat, az = tp.z + nz * lat, bx = ax + tp.dx * 1.15, bz = az + tp.dz * 1.15;
      if (!freeSpot(ax, az) || !freeSpot(bx, bz) || T.nearestTrail(ax, az).d < 2.4 || T.nearestTrail(bx, bz).d < 2.4) continue;
      const A = localPerson(pickP(['woman', 'man', 'porter', 'monk']), 400 + standers.length), B = localPerson(pickP(['woman', 'man', 'kid', 'guide']), 401 + standers.length);
      const ya = Math.atan2(bx - ax, bz - az), a = addStander(A.look, ax, az, ya, A.who, pickP(NEP_LINES));
      const b = addStander(B.look, bx, bz, ya + Math.PI, B.who, B.line || pickP(NEP_LINES));
      a.talkTo = b; b.talkTo = a; a.porter = !!A.porter; b.porter = !!B.porter;
      a.voice = A.voice; b.voice = B.voice; a.chatLead = true;
      break;
    }
  }
  // locals resting at some of the benches, stones and chautaras: one on their own, or two chatting
  const spots = [...new Set(seats.map((q) => q.s))];
  spots.forEach((sv, k) => {
    if (k % 3 !== 1) return; // leave most seats free for you
    const here = seats.filter((q) => q.s === sv), pair = here.length > 1 && rndP() < 0.55;
    const made = [];
    for (const q of pair ? here.slice(0, 2) : [here[(rndP() * here.length) | 0]]) {
      const P = localPerson(pickP(['woman', 'man', 'guide', 'monk', 'man']), 600 + standers.length);
      const st = addStander(P.look, q.x, q.z, q.yaw, P.who, P.line || pickP(NEP_LINES));
      st.voice = P.voice; st.seated = true; q.taken = st;
      st.p.sit = true; st.p.sitH = q.y - T.getHeight(q.x, q.z) + 0.06;
      made.push(st);
    }
    if (made.length === 2) { made[0].talkTo = made[1]; made[1].talkTo = made[0]; made[0].chatLead = true; }
  });
  const SHOP = ['Shopkeeper', 's_come', 's_wool', 's_apple', 's_flags'];
  world.namche.stalls.forEach((st, k) => {
    const K = localPerson(k % 2 ? 'woman' : 'man', 500 + k);
    const keeper = addStander(K.look, st.keeper.x, st.keeper.z, st.keeper.yaw, SHOP[0], SHOP[1 + (k % 4)]);
    keeper.voice = K.voice; keeper.shop = true; keeper.chatT = 4 + k * 2.5;
    if (k % 3 !== 2) {
      const C = localPerson(pickP(['woman', 'man', 'guide', 'monk', 'kid']), 520 + k);
      const c = addStander(C.look, st.front.x, st.front.z, st.front.yaw, C.who, C.line || pickP(NEP_LINES), keeper);
      c.voice = C.voice;
      keeper.talkTo = c;
    }
  });
}

// ---------- village dogs ----------
// Every Khumbu village has a few: asleep in the sun, trotting about, barking at yaks, and now and then
// one decides to walk with you for a while before going home.
const dogs = [];
{
  const L = T.trail.length;
  const homes = [40, 150, T.trail.marks.phakding - 30, T.trail.marks.phakding + 40, T.FEAT.benkar ?? T.trail.roles.benkar.s0 - 60,
    T.FEAT.monjoGate - 50, T.FEAT.monjo, T.FEAT.jorsale, T.FEAT.jorsale + 50, L - 70, L - 30];
  let n = 0;
  const place = (x, z) => {
    if (!freeSpot(x, z) || T.riverDist(x, z) < T.riverWAt(x, z) + 4 || T.isBlocked(x, z)) return false;
    const d = makeDog(n + 1); scene.add(d.root);
    const sleeper = n % 3 === 0;
    dogs.push({ d, home: { x, z }, x, z, y: T.groundAt(x, z), yaw: rndP() * 6.28, mode: sleeper ? 'sleep' : 'idle', t: 2 + rndP() * 6,
      sleeper, follow: 0, barkT: 0, met: false, pitch: 1.25 - d.k * 0.35 });
    n++; return true;
  };
  for (const hs of homes) {
    for (let tries = 0, made = 0; tries < 14 && made < 2; tries++) {
      const tp = T.trailAt(hs + (rndP() - 0.5) * 40), side = rndP() < 0.5 ? 1 : -1, lat = 2.2 + rndP() * 3;
      if (tp.bridge) continue;
      if (place(tp.x - tp.dz * side * lat, tp.z + tp.dx * side * lat)) made++;
    }
  }
  world.namche.stalls.forEach((st, k) => { if (k % 3 === 1) place(st.front.x + 2.2, st.front.z + 1.5); });
}
function dogTarget(g, r) {
  for (let i = 0; i < 8; i++) {
    const a = Math.random() * 6.28, d = 2 + Math.random() * r, x = g.home.x + Math.cos(a) * d, z = g.home.z + Math.sin(a) * d;
    if (!T.isBlocked(x, z) && T.riverDist(x, z) > T.riverWAt(x, z) + 3 && freeSpot(x, z)) return { x, z };
  }
  return { x: g.home.x, z: g.home.z };
}
function updateDogs(dt, t) {
  if (!dt) return;
  const yaks = [];
  for (const tr of trains) for (const y of tr.yaks) yaks.push(y.y.root.position);
  for (const g of dogs) {
    const near = Math.hypot(g.x - player.x, g.z - player.z);
    g.d.root.visible = near < 160;
    if (!g.d.root.visible) continue;
    g.t -= dt; g.barkT -= dt;
    let speed = 0, alert = 0, goal = null;
    // a yak train close by: up on its feet, barking
    const yakNear = yaks.some((p) => Math.hypot(p.x - g.x, p.z - g.z) < 14);
    if (yakNear && g.mode === 'sleep' && !g.sleeper) g.mode = 'idle';
    if (yakNear && g.mode !== 'sleep' && g.barkT < 0) { g.barkT = 3 + Math.random() * 5; Audio.bark(g.x, g.y + 0.5, g.z, g.pitch, 2 + ((Math.random() * 2) | 0)); }
    // meeting you
    if (near > 25) g.met = false;
    if (near < 7 && !g.met) {
      g.met = true;
      if (g.mode === 'sleep' && near < 4 && Math.random() < 0.3) { g.mode = 'idle'; g.t = 3; }
      if (g.mode !== 'sleep' && Math.random() < 0.25 && g.barkT < 0) { g.barkT = 6; Audio.bark(g.x, g.y + 0.5, g.z, g.pitch, 1 + ((Math.random() * 2) | 0)); }
      if (g.mode !== 'sleep' && Math.random() < 0.4) { g.mode = 'follow'; g.follow = 30 + Math.random() * 40; }
    }
    if (g.mode === 'sleep') {
      if (near < 5) alert = 0.6; // lifts its head to look at you
      if (!g.sleeper && g.t < 0) { g.mode = 'idle'; g.t = 4 + Math.random() * 6; }
    } else if (g.mode === 'idle') {
      if (near < 8) alert = 1;
      if (g.t < 0) {
        const r = Math.random();
        if (r < 0.25) { g.mode = 'sleep'; g.t = 20 + Math.random() * 40; }
        else { g.mode = 'walk'; g.goal = dogTarget(g, 10); g.t = 15; }
      }
    } else if (g.mode === 'walk' || g.mode === 'home') {
      goal = g.goal; speed = g.mode === 'home' ? 1.6 : 1.0;
      if (Math.hypot(goal.x - g.x, goal.z - g.z) < 0.4 || g.t < 0) { g.mode = 'idle'; g.t = 3 + Math.random() * 8; goal = null; speed = 0; }
    } else if (g.mode === 'follow') { // trot along a couple of metres behind and beside you
      alert = 0.7;
      const bx = player.x - Math.sin(player.yaw) * 2.2 + Math.cos(player.yaw) * 1.1, bz = player.z - Math.cos(player.yaw) * 2.2 - Math.sin(player.yaw) * 1.1;
      const d = Math.hypot(bx - g.x, bz - g.z);
      if (d > 0.5) { goal = { x: bx, z: bz }; speed = Math.min(4.2, 0.6 + d * 1.4); }
      if (Math.hypot(g.x - g.home.x, g.z - g.home.z) > g.follow || near > 25) { g.mode = 'home'; g.goal = dogTarget(g, 4); g.t = 60; }
    }
    if (goal) {
      const dx = goal.x - g.x, dz = goal.z - g.z, d = Math.hypot(dx, dz);
      if (d > 0.05) {
        g.yaw = lerpAngle(g.yaw, Math.atan2(dx, dz), 1 - Math.exp(-dt * 6));
        const st = Math.min(d, speed * dt);
        const nx = g.x + Math.sin(g.yaw) * st, nz = g.z + Math.cos(g.yaw) * st;
        if (!T.isBlocked(nx, nz) && !(T.riverDist(nx, nz) < T.riverWAt(nx, nz) + 1.5 && !T.bridgeAt(nx, nz, g.y))) { g.x = nx; g.z = nz; }
        else if (g.mode !== 'follow') { g.mode = 'idle'; g.t = 2; }
      }
    } else if (near < 9 && g.mode !== 'sleep') g.yaw = lerpAngle(g.yaw, Math.atan2(player.x - g.x, player.z - g.z), 1 - Math.exp(-dt * 2));
    const pos = { x: g.x, z: g.z }; resolveCollisions(pos, 0.3); g.x = pos.x; g.z = pos.z;
    if (Math.hypot(g.x - player.x, g.z - player.z) < 0.6) { const e = Math.hypot(g.x - player.x, g.z - player.z) || 1; g.x = player.x + (g.x - player.x) / e * 0.6; g.z = player.z + (g.z - player.z) / e * 0.6; }
    g.y = T.groundAt(g.x, g.z, g.y);
    g.d.root.position.set(g.x, g.y, g.z); g.d.root.rotation.y = g.yaw;
    g.d.lookYaw = near < 9 ? clamp(relYaw(g.d.root, player.x, player.z), -1, 1) : null;
    animateDog(g.d, goal ? speed : 0, dt, t, g.mode === 'sleep' ? 1 : 0, alert);
  }
}

// ---------- cows and chickens ----------
// Cows graze at the edge of each village and wander slowly; hens peck about near the houses and scatter, flapping, when you walk through.
const cows = [], hens = [];
{
  const L = T.trail.length;
  const homes = [60, T.trail.marks.phakding - 10, T.trail.marks.phakding + 60, T.FEAT.benkar ?? T.trail.roles.benkar.s0 - 60,
    T.FEAT.monjoGate - 70, T.FEAT.monjo + 20, T.FEAT.jorsale - 20, T.FEAT.jorsale + 70, L - 90];
  const spot = (s0, lat0, latR) => {
    for (let k = 0; k < 16; k++) {
      const tp = T.trailAt(s0 + (Math.random() - 0.5) * 50); if (tp.bridge) continue;
      const side = Math.random() < 0.5 ? 1 : -1, lat = lat0 + Math.random() * latR;
      const x = tp.x - tp.dz * side * lat, z = tp.z + tp.dx * side * lat;
      if (freeSpot(x, z) && !T.isBlocked(x, z) && T.riverDist(x, z) > T.riverWAt(x, z) + 5 && T.slopeAt(x, z) < 0.55) return { x, z };
    }
    return null;
  };
  homes.forEach((hs, i) => {
    for (let c = 0; c < (i % 2 ? 2 : 1); c++) {
      const q = spot(hs, 6, 10); if (!q) continue;
      const y = makeCow(cows.length + 1); scene.add(y.root);
      cows.push({ y, home: q, x: q.x, z: q.z, gy: T.groundAt(q.x, q.z), yaw: Math.random() * 6.28, mode: 'graze', t: 5 + Math.random() * 10, mooT: 10 + Math.random() * 40 });
    }
    const q = spot(hs, 3, 4); if (!q) return;
    const n = 3 + ((Math.random() * 3) | 0);
    for (let c = 0; c < n; c++) {
      const h = makeChicken(hens.length + 1); scene.add(h.root);
      const x = q.x + (Math.random() - 0.5) * 2.5, z = q.z + (Math.random() - 0.5) * 2.5;
      hens.push({ h, home: q, x, z, gy: T.groundAt(x, z), yaw: Math.random() * 6.28, mode: 'peck', t: Math.random() * 3, goal: null, cluckT: Math.random() * 20, spd: 0 });
    }
  });
}
function okGround(x, z) { return !T.isBlocked(x, z) && T.riverDist(x, z) > T.riverWAt(x, z) + 2 && !colliders.some((c) => Math.abs(c.x - x) < 6 && Math.abs(c.z - z) < 6 && (c.type === 'circle' ? Math.hypot(c.x - x, c.z - z) < c.r + 0.4 : Math.hypot(c.x - x, c.z - z) < Math.hypot(c.hw, c.hd) * 0.8)); }
function updateFarm(dt, t) {
  if (!dt) return;
  for (const c of cows) {
    const near = Math.hypot(c.x - player.x, c.z - player.z);
    c.y.root.visible = near < 170; if (!c.y.root.visible) continue;
    c.t -= dt; c.mooT -= dt;
    let speed = 0;
    if (c.mode === 'graze') { c.y.graze = 1; if (c.t < 0) { c.mode = Math.random() < 0.6 ? 'walk' : 'look'; c.t = c.mode === 'walk' ? 8 : 4 + Math.random() * 4;
      const a = Math.random() * 6.28, r = Math.random() * 7; c.goal = { x: c.home.x + Math.cos(a) * r, z: c.home.z + Math.sin(a) * r }; } }
    else if (c.mode === 'look') { c.y.graze = 0; if (near < 12) c.yaw = lerpAngle(c.yaw, Math.atan2(player.x - c.x, player.z - c.z), 1 - Math.exp(-dt * 0.8)); if (c.t < 0) { c.mode = 'graze'; c.t = 8 + Math.random() * 14; } }
    else if (c.mode === 'walk') {
      c.y.graze = 0;
      const dx = c.goal.x - c.x, dz = c.goal.z - c.z, d = Math.hypot(dx, dz);
      if (d < 0.3 || c.t < 0) { c.mode = 'graze'; c.t = 8 + Math.random() * 14; }
      else {
        c.yaw = lerpAngle(c.yaw, Math.atan2(dx, dz), 1 - Math.exp(-dt * 1.5)); speed = 0.45;
        const nx = c.x + Math.sin(c.yaw) * speed * dt, nz = c.z + Math.cos(c.yaw) * speed * dt;
        if (okGround(nx, nz) && Math.hypot(nx - player.x, nz - player.z) > 1.4) { c.x = nx; c.z = nz; } else { c.mode = 'graze'; c.t = 5; }
      }
    }
    if (c.mooT < 0) { c.mooT = 25 + Math.random() * 50; if (near < 70) Audio.moo(c.x, c.gy + 1.2, c.z, 0.9 + (cows.indexOf(c) % 3) * 0.08); }
    c.gy = T.groundAt(c.x, c.z, c.gy);
    c.y.root.position.set(c.x, c.gy, c.z); c.y.root.rotation.y = c.yaw;
    animateYak(c.y, speed, dt, t);
    if (near < 1.2) pushFrom(c.y.root.position, 1.2); // you walk around a cow, not through it
  }
  for (const c of hens) {
    const near = Math.hypot(c.x - player.x, c.z - player.z);
    c.h.root.visible = near < 90; if (!c.h.root.visible) continue;
    c.t -= dt; c.cluckT -= dt;
    // you come close: they run off a few metres, flapping and squawking
    if (near < 2.2 && c.mode !== 'flee') {
      c.mode = 'flee'; c.t = 1.2; c.h.flap = 0.6;
      const a = Math.atan2(c.x - player.x, c.z - player.z) + (Math.random() - 0.5) * 0.8;
      c.goal = { x: c.x + Math.sin(a) * 3.5, z: c.z + Math.cos(a) * 3.5 };
      if (c.cluckT < 15) { c.cluckT = 20; Audio.cluck(c.x, c.gy + 0.3, c.z, 4 + ((Math.random() * 3) | 0)); }
    }
    let spd = 0, pecking = false;
    if (c.mode === 'peck') { pecking = true; if (c.t < 0) { c.mode = 'walk'; c.t = 2; const a = Math.random() * 6.28, r = Math.random() * 3.5; c.goal = { x: c.home.x + Math.cos(a) * r, z: c.home.z + Math.sin(a) * r }; } }
    if (c.mode === 'walk' || c.mode === 'flee') {
      const dx = c.goal.x - c.x, dz = c.goal.z - c.z, d = Math.hypot(dx, dz);
      if (d < 0.15 || c.t < 0) { c.mode = 'peck'; c.t = 2 + Math.random() * 5; }
      else {
        spd = c.mode === 'flee' ? 2.6 : 0.45;
        c.yaw = lerpAngle(c.yaw, Math.atan2(dx, dz), 1 - Math.exp(-dt * (c.mode === 'flee' ? 14 : 5)));
        const nx = c.x + Math.sin(c.yaw) * spd * dt, nz = c.z + Math.cos(c.yaw) * spd * dt;
        if (okGround(nx, nz)) { c.x = nx; c.z = nz; } else { c.mode = 'peck'; c.t = 1; }
      }
    }
    if (c.cluckT < 0) { c.cluckT = 14 + Math.random() * 30; if (near < 25) Audio.cluck(c.x, c.gy + 0.3, c.z, 2 + ((Math.random() * 3) | 0)); }
    c.gy = T.groundAt(c.x, c.z, c.gy);
    c.h.root.position.set(c.x, c.gy, c.z); c.h.root.rotation.y = c.yaw;
    animateChicken(c.h, spd, dt, t, pecking);
  }
}

// ---------- bicycles ----------
// A few mountain bikes stand on their kickstands in the villages. Ride where the trail is gentle;
// steep climbs and stone steps are too much, so you get off and walk (and can take another bike higher up).
const bikes = [];
const RIDE = { maxUp: 0.17 }; // uphill only: going down you can ride anywhere, stairs and grass included
function addBike(x, z, yaw, seed) {
  const b = makeBike(seed); scene.add(b.root);
  b.x = x; b.z = z; b.yaw = yaw; b.v = 0; b.lean = 0; b.pitch = 0; b.parked = true;
  b.it = { id: 'bike', x, z, r: 1.9, label: 'Ride the bicycle', ref: b };
  interactables.push(b.it); bikes.push(b);
  parkBike(b); return b;
}
function bikeGround(b) { // height under each wheel, for pitch on slopes
  const fx = Math.sin(b.yaw), fz = Math.cos(b.yaw);
  const hR = T.groundAt(b.x + fx * BIKE.RA.z, b.z + fz * BIKE.RA.z), hF = T.groundAt(b.x + fx * BIKE.FA.z, b.z + fz * BIKE.FA.z);
  return { hR, hF, y: lerp(hR, hF, -BIKE.RA.z / BIKE.wheelbase), pitch: -Math.atan2(hF - hR, BIKE.wheelbase) };
}
function parkBike(b) {
  b.parked = true; b.v = 0;
  const g = bikeGround(b);
  b.root.position.set(b.x, g.y, b.z); b.root.rotation.set(g.pitch, b.yaw, -0.13); // leaning on its stand
  b.it.x = b.x; b.it.z = b.z;
  animateBike(b, 0, 0, 0.28, 0);
}
{
  const homes = [25, 70, T.trail.marks.phakding - 30, T.trail.marks.phakding + 30, T.FEAT.benkar ?? T.trail.roles.benkar.s0,
    T.FEAT.monjo + 30, T.FEAT.jorsale + 10, T.FEAT.jorsale + 60, T.trail.length - 40];
  homes.forEach((hs, i) => {
    for (let k = 0; k < 16; k++) {
      const tp = T.trailAt(hs + (rndP() - 0.5) * 30); if (tp.bridge) continue;
      const side = rndP() < 0.5 ? 1 : -1, lat = 2.0 + rndP() * 0.6;
      const x = tp.x - tp.dz * side * lat, z = tp.z + tp.dx * side * lat;
      if (!freeSpot(x, z) || T.nearestTrail(x, z).d < 1.6) continue;
      const yaw = Math.atan2(tp.dx, tp.dz) + (rndP() < 0.5 ? 0 : Math.PI) + (rndP() - 0.5) * 0.3;
      addBike(x, z, yaw, i + 1);
      break;
    }
  });
}
// and one waiting at the top of every big climb, so after walking up you can ride on
{
  const L = T.trail.length;
  const spot = (hs, seed) => {
    for (let k = 0; k < 24; k++) {
      const tp = T.trailAt(hs + k * 2 + (rndP() - 0.5) * 6); if (tp.bridge) continue;
      const side = k % 2 ? 1 : -1, lat = 1.9 + rndP() * 0.7;
      const x = tp.x - tp.dz * side * lat, z = tp.z + tp.dx * side * lat;
      if (!freeSpot(x, z) || T.nearestTrail(x, z).d < 1.5) continue;
      if (bikes.some((b) => Math.hypot(b.x - x, b.z - z) < 50)) return;
      return addBike(x, z, Math.atan2(tp.dx, tp.dz) + (rndP() - 0.5) * 0.4, seed);
    }
  };
  let minY = T.trailAt(0).y, n = 0;
  for (let s0 = 0; s0 < L - 10; s0 += 5) {
    const y = T.trailAt(s0).y;
    if (y < minY) minY = y;
    const ahead = (T.trailAt(Math.min(L, s0 + 25)).y - y) / 25;
    if (y - minY > 8 && ahead < 0.06) { spot(s0 + 4, 20 + n++); minY = y; }
  }
}
hero.rideHook = riderPose;
const bikeBar = document.getElementById('bikeBar');
function mountBike(b) {
  if (!b || state.bike) return;
  if (state.sitting) standUp();
  state.bike = b; b.parked = false; b.v = 0; b.steer = 0; b.lean = 0;
  player.x = b.x; player.z = b.z; player.yaw = b.yaw; player.vx = player.vz = 0;
  b.it.r = 0; hero.ride = b; hero.rideEffort = 0;
  fitRider(hero, b);
  cam.yaw = lerpAngle(cam.yaw, b.yaw + Math.PI, 0.6);
  Audio.bikeBell(b.x, player.y + 1, b.z);
  once('bikeHelp', () => HUD.toast('On the bike: W to pedal, S to brake (hold S when stopped to roll back), A/D to steer, Shift for a faster gear, R rings the bell, E gets off. Steep climbs and stone steps are too much for a bike: get off and walk there.', 'You', 7));
}
function dismount(silent) {
  const b = state.bike; if (!b) return;
  state.bike = null; hero.ride = null; hero.rideW = 0; hero.rideEffort = 0;
  b.x = player.x; b.z = player.z; b.yaw = player.yaw;
  // step off to the left (or right if that is blocked), the bike stays on its stand
  for (const sd of [1, -1]) {
    const nx = b.x + Math.cos(b.yaw) * 0.8 * sd, nz = b.z - Math.sin(b.yaw) * 0.8 * sd;
    if (!T.isBlocked(nx, nz)) { player.x = nx; player.z = nz; break; }
  }
  player.y = T.groundAt(player.x, player.z, player.y);
  hero.root.rotation.set(0, player.yaw, 0);
  b.it.r = 1.9; parkBike(b);
  if (!silent) Audio.step('stone', 0.6);
}
document.getElementById('bikeOff').addEventListener('click', (e) => { e.stopPropagation(); e.currentTarget.blur(); if (state.bike) dismount(); });
document.getElementById('bikeBellBtn').addEventListener('click', (e) => { e.stopPropagation(); e.currentTarget.blur(); ringBell(); });
function ringBell() {
  const b = state.bike; if (!b) return;
  Audio.bikeBell(b.x, player.y + 1, b.z);
  b.bellG.rotation.y = 0.6; // the striker flicks
}
let steepT = 0, tickT = 0, tyreT = 0;
function updateRide(dt, env) {
  const b = state.bike;
  const right = keys.KeyD || keys.ArrowRight, left = keys.KeyA || keys.ArrowLeft;
  let thr = keys.KeyW || keys.ArrowUp ? 1 : 0, brake = !!(keys.KeyS || keys.ArrowDown), tIn = (right ? 1 : 0) - (left ? 1 : 0);
  if (stick.on && Math.hypot(stick.x, stick.y) > 0.18) { thr = clamp(-stick.y * 1.2, 0, 1); brake = stick.y > 0.55; tIn = clamp(stick.x * 1.3, -1, 1); }
  const fast = keys.ShiftLeft || keys.ShiftRight || stick.run;
  const fx = Math.sin(player.yaw), fz = Math.cos(player.yaw);
  // how steep is the trail just ahead (real steepness: the map keeps it at every scale)
  const h0 = T.groundAt(player.x, player.z, player.y);
  const grade = (T.groundAt(player.x + fx * 2.2, player.z + fz * 2.2, player.y + 1) - h0) / 2.2;
  const tooSteepUp = grade > RIDE.maxUp, down = clamp((-grade - 0.08) * 5, 0, 1); // 0 on the flat, 1 on stairs going down
  // pedalling, gravity, rolling resistance, air
  let acc = thr * (state.stamina > 5 ? (fast ? 2.6 : 2.0) : 0.7) - 9.8 * grade * 0.92 - 0.3 - 0.014 * b.v * b.v;
  if (brake) acc -= 6.5;
  if (tooSteepUp) acc = Math.min(acc, -4); // the wheel spins on the steps: you cannot ride this
  if (down > 0 && !thr && !brake) acc -= 0.6 * down; // you feather the brakes a little on the way down
  const vmax = fast ? 8.5 : 5.8;
  if (b.v < 0 || (brake && !thr && b.v < 0.05)) { // stopped and holding S: push the bike backwards with your feet
    b.v = brake && !thr ? lerp(b.v, -1.1, 1 - Math.exp(-dt * 2.5)) : Math.min(0, b.v + 4 * dt);
  } else b.v = clamp(b.v + acc * dt, 0, Math.max(vmax, b.v));
  if (b.v > vmax && thr) b.v = lerp(b.v, vmax, 1 - Math.exp(-dt * 2));
  b.v = Math.min(b.v, lerp(11, 7.5, down)); // down the stone steps you hold it to a safe speed
  if (tooSteepUp && (thr || b.v < 0.5)) {
    steepT += dt;
    if (steepT > 0.3) once('bikeSteepUp', () => HUD.toast('Too steep and too many stone steps to ride up. Get off (E) and walk; there is another bike at the top of each big climb.', 'You', 5));
  } else steepT = Math.max(0, steepT - dt);
  bikeBar.classList.toggle('steep', steepT > 0.3);
  // steering: the faster you go, the less you turn the bar
  const smax = lerp(0.6, 0.14, clamp(b.v / 8, 0, 1));
  let want = -tIn * smax;
  if (!tIn && locked() && b.v > 0.3) { // in mouse look, ride where you look
    let d = cam.yaw + Math.PI - player.yaw; d = Math.atan2(Math.sin(d), Math.cos(d));
    want = clamp(d * 1.4, -smax, smax);
  }
  b.steer = lerp(b.steer, want, 1 - Math.exp(-dt * 7));
  let yawRate = (b.v * Math.tan(b.steer)) / BIKE.wheelbase;
  if (Math.abs(b.v) < 0.3 && tIn) yawRate = -tIn * 0.9; // shuffling the bike round with your feet
  player.yaw += yawRate * dt;
  if (!locked()) cam.yaw += yawRate * dt;
  // move
  const x0 = player.x, z0 = player.z, y0 = player.y;
  const nfx = Math.sin(player.yaw), nfz = Math.cos(player.yaw);
  if (Math.abs(b.v) > 0.01 && !tryMove(nfx * b.v * dt, nfz * b.v * dt)) { if (b.v > 2.5) { Audio.tyre(player.x, player.y, player.z, 0.4); HUD.toast('Bump! Watch the trail.', 'You', 1.4); } b.v = 0; }
  resolveCollisions(player);
  if (T.isBlocked(player.x, player.z)) { player.x = x0; player.z = z0; b.v = 0; }
  b.x = player.x; b.z = player.z; b.yaw = player.yaw;
  const g = bikeGround(b);
  player.y = g.y;
  if (!state.over && !T.bridgeAt(player.x, player.z, player.y) && T.riverDist(player.x, player.z) < T.riverWAt(player.x, player.z) + 1 &&
    player.y < T.riverYAt(player.x, player.z) + 0.6) { dismount(true); swept(); return; }
  // lean into turns (and wobble a little when slow), pitch with the slope
  const wob = b.v < 2 ? Math.sin(clock * 2.7) * 0.025 * (1 - b.v / 2) : 0;
  b.lean = lerp(b.lean, clamp(-Math.atan((b.v * yawRate) / 9.8), -0.5, 0.5) + wob, 1 - Math.exp(-dt * 6));
  b.pitch = lerp(b.pitch, g.pitch, 1 - Math.exp(-dt * 10));
  // going down stairs and rough ground: the wheels drop off each step and the fork soaks it up
  b.dist = (b.dist || 0) + Math.abs(b.v) * dt;
  const rough = down * clamp(b.v / 2, 0, 1);
  const stepPh = (b.dist / 0.36) % 1, bump = rough * (stepPh < 0.25 ? -stepPh * 4 : -(1 - (stepPh - 0.25) / 0.75)) * 0.035;
  if (rough > 0.3 && stepPh < (b.lastPh ?? 1)) Audio.tyre(player.x, player.y, player.z, 0.12 * rough);
  b.lastPh = stepPh;
  b.root.position.set(player.x, player.y + bump, player.z);
  b.root.rotation.set(b.pitch + Math.sin(b.dist * 17.4) * 0.018 * rough, player.yaw, b.lean);
  // cranks turn only while pedalling (lower gear on climbs); coasting the freewheel ticks
  const pedal = thr > 0 && !tooSteepUp;
  const gear = (fast ? 2.9 : 2.3) * lerp(1, 0.55, clamp(grade / 0.15, 0, 1));
  const cad = pedal ? Math.max(b.v, 0.8) / BIKE.R / gear : 0;
  if (!pedal && down > 0.2) { // pedals level on the descent, like a real rider
    const lv = Math.round((b.crankA - Math.PI / 2) / Math.PI) * Math.PI + Math.PI / 2;
    b.crankA = lerp(b.crankA, lv, 1 - Math.exp(-dt * 6));
  }
  animateBike(b, b.v, dt, b.steer, cad);
  b.bellG.rotation.y = lerp(b.bellG.rotation.y, 0, 1 - Math.exp(-dt * 10));
  if (!pedal && b.v > 0.6) { tickT -= dt * b.v * 3; if (tickT < 0) { tickT = 1; Audio.freewheel(player.x, player.y + 0.4, player.z); } }
  if (Math.abs(b.v) > 0.8) { tyreT -= dt * Math.abs(b.v); if (tyreT < 0) { tyreT = 0.6 + Math.random() * 0.8; Audio.tyre(player.x, player.y, player.z, T.bridgeAt(player.x, player.z, player.y) ? 0.14 : 0.07); } }
  // the rider
  hero.root.position.copy(b.root.position); hero.root.rotation.copy(b.root.rotation);
  hero.rideDown = lerp(hero.rideDown || 0, !pedal ? down : 0, 1 - Math.exp(-dt * 4));
  hero.rideEffort = lerp(hero.rideEffort || 0, pedal ? clamp(0.25 + grade * 6 + (fast ? 0.3 : 0), 0, 1) : 0, 1 - Math.exp(-dt * 3));
  animatePerson(hero, 0, dt, 0, 0, 0);
  const moved = Math.hypot(player.x - x0, player.z - z0);
  player.speed = moved / Math.max(dt, 1e-4); player.running = false; player.turn = 0;
  state.dist += moved;
  player.climb = lerp(player.climb, ((player.y - y0) * T.ALT_SCALE / 2) / Math.max(dt, 1e-4), Math.min(1, dt * 4));
  headlamp.intensity = state.headlamp ? 16 : 0;
  const last = crumbs[crumbs.length - 1];
  if (Math.hypot(player.x - last.x, player.z - last.z) > 0.4) { crumbs.push({ x: player.x, z: player.z }); if (crumbs.length > 300) crumbs.shift(); }
  // pedalling is work, coasting is rest; a climb on the bike still costs stamina
  updateBody(dt, env, pedal && moved > 0.001);
}
function updateBikes() {
  for (const b of bikes) b.root.visible = Math.hypot(b.x - player.x, b.z - player.z) < 160;
  const show = !!state.bike && state.started && !state.photo && !HUD.isModalOpen();
  bikeBar.classList.toggle('hidden', !show);
}

// Yak trains. Below Namche they are often dzopkyo (yak–cow crossbreeds), but everyone calls them yaks.
const YAK_COLORS = [[0x1c1714, null], [0x2e211a, 0xe8e2d6], [0x3a2a1e, null], [0x151210, 0xd9d2c4], [0x4a3626, null]];
function makeTrain(s, dir, n, seed) {
  const yaks = [];
  for (let i = 0; i < n; i++) {
    const [c, p] = YAK_COLORS[(seed + i) % YAK_COLORS.length];
    const y = makeYak({ color: c, patch: p, seed: seed * 10 + i });
    scene.add(y.root); yaks.push({ y, s, py: 0 });
  }
  const herder = makePerson({ jacket: 0x6a3a2a, jacketType: 'cloth', pants: 0x2a2a2a, hat: 'beanie', hatColor: 0x8a2a2a, skin: 0x9a6440, seed: seed + 40 });
  scene.add(herder.root);
  return { s, dir, speed: 0.9, yaks, herder, gap: 4.6, warned: false, near: 0, safe: true, bumped: false, s0: s };
}
const trains = [
  makeTrain(T.FEAT.jorsale + 120, -1, 4, 1),
  makeTrain(T.FEAT.hillary + 330, -1, 5, 2),
  makeTrain(T.trail.length - 160, -1, 4, 3),
];

// ---------- state ----------
const LUKLA_ALT = Math.round(T.toAlt(T.LUKLA.h));
const PHAK_ALT = Math.round(T.toAlt(T.PHAKDING.h));
const NAMCHE_ALT = Math.round(T.toAlt(T.NAMCHE.h));
const OBJ = {
  1: [['gate', 'Walk through the Lukla gate'], ['chorten', 'Pass the chorten, keeping it on your right'], ['mani', 'Pass the mani wall, keeping it on your right'],
    ['bridge', 'Cross the Dudh Koshi suspension bridge'], ['phakding', "Reach Pema's Teahouse in Phakding"], ['sleep', 'Eat dal bhat & sleep for the night']],
  2: [['monjo', 'Buy your Sagarmatha National Park permit in Monjo'], ['yaks', 'Let a yak train pass: wait on the uphill side'], ['hillary', 'Cross the high Hillary Suspension Bridge'],
    ['nima', "Find Pema's son Nima on the Namche hill"], ['everest', 'See Everest from the viewpoint'], ['namche', 'Reach Namche Bazaar and rest at the lodge']],
};
const ROUTE = { 1: 'Lukla → Phakding', 2: 'Phakding → Namche Bazaar' };
const freshState = () => ({
  started: false, photo: false, over: false,
  day: 1, minutes: 6 * 60 + 45,
  stamina: 100, water: 85, warmth: 70, ams: 0,
  money: 15000, karma: 0, pack: gearFx().pack,
  sleepAlt: LUKLA_ALT, maxAlt: LUKLA_ALT,
  obj: {}, once: {}, cool: {}, deck: null,
  breakfast: false, dinner: false, shower: false, talkedPema: false, lunch: false, talkedNima: false, permit: false,
  dist: 0, minStamina: 100, spent: 0, arrival: null, dayStartAlt: LUKLA_ALT,
  headlamp: false, poles: false, stamps: ['Lukla'], faqSeen: [], faqRight: 0,
});
let state = freshState();

const player = { x: 0, z: 0, y: 0, yaw: 0, climb: 0, running: false, speed: 0, s: 0, offTrail: 0 };
const crumbs = [];
const cam = { yaw: 0, pitch: 0.22, dist: 6.5, target: new THREE.Vector3() };

function placePlayer(x, z, yaw) {
  if (state.bike) dismount(true);
  player.x = x; player.z = z; player.yaw = yaw;
  player.y = T.groundAt(player.x, player.z); player.climb = 0;
  cam.yaw = yaw + Math.PI; cam.pitch = 0.22; cam.y = undefined; player.vx = player.vz = 0;
  cam.target.set(player.x, player.y + 1.6, player.z);
  crumbs.length = 0; crumbs.push({ x: player.x, z: player.z });
  dawa.root.position.set(player.x - Math.sin(yaw) * 2.5 + 1, 0, player.z - Math.cos(yaw) * 2.5);
  dawa.root.position.y = T.groundAt(dawa.root.position.x, dawa.root.position.z);
  if (solo()) dawa.root.position.set(1e5, -500, 1e5);
  world.forceLOD(new THREE.Vector3(x, 0, z));
}
placePlayer(world.spawn.x, world.spawn.z, world.spawn.yaw);

// ---------- input ----------
const keys = {};
addEventListener('keydown', (e) => {
  if (e.code === 'Tab' && state.started) e.preventDefault();
  if (settingsOpen) { if (e.code === 'Escape' || e.code === 'KeyO') openSettings(false); return; }
  if (mapOpen) { if (e.code === 'Escape' || e.code === 'Tab' || e.code === 'KeyM' && false) openMap(false); return; }
  if (HUD.isModalOpen()) { if (e.code === 'Escape') HUD.closeModal(); return; }
  keys[e.code] = true;
  if (!state.started) return;
  if (e.code === 'KeyE') interact();
  if (e.code === 'KeyR') ringBell();
  if (e.code === 'KeyG') { setQuality((quality + 2) % 3); S.quality = quality; saveS(); syncSettings(); HUD.toast(['Graphics: fast', 'Graphics: balanced', 'Graphics: best (shadows in corners)'][quality], 'You', 1.8); }
  if (e.code === 'KeyL') toggleLamp();
  if (e.code === 'KeyP') togglePhoto();
  if (e.code === 'KeyH') showHelp();
  if (e.code === 'KeyM') toggleSound();
  if (e.code === 'KeyN') toggleMusic();
  if (e.code === 'KeyF') Menu.toggleFullscreen();
  if (e.code === 'KeyO') openSettings(true);
  if (e.code === 'Tab') openMap(true);
  if (e.code === 'KeyB') openBag();
});
addEventListener('keyup', (e) => { keys[e.code] = false; });
addEventListener('blur', () => { for (const k in keys) keys[k] = false; });
const canvas = renderer.domElement;
let drag = null;
canvas.addEventListener('contextmenu', (e) => e.preventDefault());
// Mouse look: click the game once and the mouse turns the camera without holding a button (Esc frees the cursor).
// Dragging still works too, e.g. if the browser refuses to lock the pointer.
// If the browser will not lock the pointer (some embedded browsers refuse), "free look" does the same with the
// cursor visible: the camera follows the mouse's movement until you click again or press Esc.
let freeLook = false, downAt = null;
const locked = () => document.pointerLockElement === canvas || freeLook;
const canLook = () => state.started && !HUD.isModalOpen() && !state.photo && !uiOpen();
let lastPtr = 'mouse';
canvas.addEventListener('pointerdown', (e) => {
  lastPtr = e.pointerType || 'mouse';
  downAt = { x: e.clientX, y: e.clientY };
  if (e.button === 2 && canLook() && currentInteract) { interact(); downAt = null; return; } // right-click works like E
  if (locked()) return;
  drag = { x: e.clientX, y: e.clientY }; canvas.setPointerCapture(e.pointerId);
});
canvas.addEventListener('pointerup', (e) => { drag = null; if (canvas.hasPointerCapture(e.pointerId)) canvas.releasePointerCapture(e.pointerId); });
canvas.addEventListener('click', (e) => { // a click (not a drag) turns mouse look on, or off again in free look
  if (!downAt || Math.hypot(e.clientX - downAt.x, e.clientY - downAt.y) > 6 || !canLook()) return;
  if (locked() && currentInteract) { interact(); return; } // in mouse look, a click works like E when there is something to use
  if (freeLook) { setFreeLook(false); return; }
  if (document.pointerLockElement === canvas) return;
  if (!S.clickLook || lastPtr === 'touch') return; // the setting is off, or a finger: drag to look instead
  try { const r = canvas.requestPointerLock(); if (r && r.catch) r.catch(() => setFreeLook(true)); } catch (err) { setFreeLook(true); }
});
function setFreeLook(on) {
  freeLook = on; drag = null;
  canvas.style.cursor = on ? 'crosshair' : '';
  if (on) once('freeLook', () => HUD.toast('Mouse look on: move the mouse to look around, W walks where you look, A/D turn. Click again or press Esc to stop.', 'You', 5));
}
document.addEventListener('pointerlockerror', () => { if (canLook()) setFreeLook(true); });
document.addEventListener('pointerlockchange', () => {
  drag = null;
  if (document.pointerLockElement === canvas) once('mouseLook', () => HUD.toast('Mouse look on: move the mouse to look around, W walks where you look, A/D turn. Press Esc to get the cursor back.', 'You', 5));
});
addEventListener('keydown', (e) => { if (e.code === 'Escape' && freeLook) setFreeLook(false); });
canvas.addEventListener('pointermove', (e) => {
  if (locked()) {
    cam.yaw -= e.movementX * (freeLook ? 0.0045 : 0.0026) * S.sens;
    cam.pitch = clamp(cam.pitch + e.movementY * (freeLook ? 0.003 : 0.0019) * S.sens * (S.invert ? -1 : 1), -0.15, 1.25);
    return;
  }
  if (!drag) return;
  cam.yaw -= (e.clientX - drag.x) * 0.006 * S.sens;
  cam.pitch = clamp(cam.pitch + (e.clientY - drag.y) * 0.004 * S.sens * (S.invert ? -1 : 1), -0.15, 1.25);
  drag.x = e.clientX; drag.y = e.clientY;
});
canvas.addEventListener('wheel', (e) => { cam.dist = clamp(cam.dist * (1 + Math.sign(e.deltaY) * 0.1), 2.5, 30); }, { passive: true });

// ---------- movement ----------
function tryMove(dx, dz) {
  const nx = player.x + dx, nz = player.z + dz;
  if (T.isBlocked(nx, nz)) return false;
  const step = Math.hypot(dx, dz);
  // off the trail, slopes steeper than ~48° stop you (judged over half a metre, not one frame's tiny step);
  // on the trail and its stairs you can always walk
  if (step > 1e-5 && T.nearestTrail(nx, nz).d > 2.3) {
    const ux = dx / step, uz = dz / step;
    if ((T.groundAt(player.x + ux * 0.5, player.z + uz * 0.5, player.y) - T.groundAt(player.x, player.z, player.y)) / 0.5 > 1.1) return false;
  }
  player.x = nx; player.z = nz;
  return true;
}
function resolveCollisions(p, R = 0.35) {
  for (const c of colliders) {
    if (c.off) continue;
    const dx = p.x - c.x, dz = p.z - c.z;
    if (c.type === 'circle') {
      const d = Math.hypot(dx, dz), m = c.r + R;
      if (d < m && d > 1e-4) { p.x = c.x + (dx / d) * m; p.z = c.z + (dz / d) * m; }
    } else {
      if (dx * dx + dz * dz > (c.hw + c.hd + 1) ** 2) continue;
      const cs = Math.cos(c.rot), sn = Math.sin(c.rot);
      const lx = dx * cs - dz * sn, lz = dx * sn + dz * cs;
      const ex = c.hw + R - Math.abs(lx), ez = c.hd + R - Math.abs(lz);
      if (ex > 0 && ez > 0) {
        let nlx = lx, nlz = lz;
        if (ex < ez) nlx = Math.sign(lx || 1) * (c.hw + R); else nlz = Math.sign(lz || 1) * (c.hd + R);
        p.x = c.x + nlx * cs + nlz * sn; p.z = c.z - nlx * sn + nlz * cs;
      }
    }
  }
}
let lastStep = 0;
function updatePlayer(dt, env) {
  if (state.bike) return updateRide(dt, env);
  if (state.sitting) {
    if (keys.KeyW || keys.KeyA || keys.KeyS || keys.KeyD || keys.ArrowUp || keys.ArrowDown || keys.ArrowLeft || keys.ArrowRight || stick.on && Math.hypot(stick.x, stick.y) > 0.3) standUp();
    else {
      const st = state.sitting, gy = T.getHeight(st.x, st.z);
      player.x = st.x; player.z = st.z; player.y = gy; player.speed = 0; player.climb = 0; player.turn = 0; player.running = false;
      player.yaw = lerpAngle(player.yaw, st.yaw, 1 - Math.exp(-dt * 8));
      hero.sit = true; hero.sitH = st.y - gy + 0.06;
      hero.root.position.set(player.x, player.y, player.z); hero.root.rotation.y = player.yaw;
      animatePerson(hero, 0, dt, 0, 0, 0);
      updateBody(dt, env, false);
      return;
    }
  }
  // W/S walk forward and back; A/D turn you (and the camera with you), so no mouse is needed.
  // Holding the mouse down to look around switches to steering by the camera: then A/D side-step.
  let iy = 0, ix = 0, tIn = 0;
  if (keys.KeyW || keys.ArrowUp) iy += 1;
  if (keys.KeyS || keys.ArrowDown) iy -= 1;
  const right = keys.KeyD || keys.ArrowRight, left = keys.KeyA || keys.ArrowLeft;
  const stickOn = stick.on && Math.hypot(stick.x, stick.y) > 0.18;
  const camSteer = !!drag || locked() || stickOn; // walk where the camera looks
  if (stickOn) { ix = stick.x; iy = -stick.y; }
  else if (drag) ix = (right ? 1 : 0) - (left ? 1 : 0);
  else tIn = (right ? 1 : 0) - (left ? 1 : 0);
  player.turnIn = lerp(player.turnIn || 0, tIn, 1 - Math.exp(-dt * 10)); // ease in and out of the turn
  if (Math.abs(player.turnIn) > 0.002) {
    const dyaw = -player.turnIn * (iy !== 0 ? 1.8 : 2.2) * dt;
    player.yaw += dyaw; cam.yaw += dyaw;
  }
  const x0 = player.x, z0 = player.z, y0 = player.y;
  const moving = ix !== 0 || iy !== 0;
  player.fwd = iy > 0 && ix === 0;
  player.running = false;
  if (moving) {
    let dx, dz;
    if (camSteer) { // steer by the camera
      const l = Math.hypot(ix, iy), fx = -Math.sin(cam.yaw), fz = -Math.cos(cam.yaw), rx = Math.cos(cam.yaw), rz = -Math.sin(cam.yaw);
      dx = (fx * iy + rx * ix) / l; dz = (fz * iy + rz * ix) / l;
    } else { dx = Math.sin(player.yaw) * iy; dz = Math.cos(player.yaw) * iy; }
    const running = (keys.ShiftLeft || keys.ShiftRight || stickOn && (stick.run || Math.hypot(stick.x, stick.y) > 0.97)) && state.stamina > 4 && !(iy < 0 && !camSteer);
    const back = iy < 0 && !camSteer; // stepping backwards: slower, and no running
    let spd = back ? 1.6 : running ? 5.6 : 3.1;
    spd *= 1 - (state.pack - 8) * 0.012; // a light pack is a little quicker, a heavy one slower
    if (state.stamina < 20) spd *= 0.75;
    if (state.stamina < 2) spd *= 0.7;
    if (state.ams > 0.55) spd *= 0.7;
    const g = (T.groundAt(player.x + dx * 0.8, player.z + dz * 0.8, player.y) - player.y) / 0.8;
    if (g > 0) spd *= clamp(1 - g * 0.85, 0.35, 1);
    player.running = running;
    player.vx = lerp(player.vx || 0, dx * spd, 1 - Math.exp(-dt * 7)); // ease into the stride
    player.vz = lerp(player.vz || 0, dz * spd, 1 - Math.exp(-dt * 7));
    const yaw0 = player.yaw;
    if (camSteer) player.yaw = lerpAngle(player.yaw, Math.atan2(dx, dz), 1 - Math.exp(-dt * 9));
    let dy = player.yaw - yaw0; dy = Math.atan2(Math.sin(dy), Math.cos(dy));
    player.turn = lerp(player.turn || 0, (dy - player.turnIn * 1.8 * dt * (camSteer ? 0 : 1)) / Math.max(dt, 1e-4), 1 - Math.exp(-dt * 6));
  } else {
    player.vx = lerp(player.vx || 0, 0, 1 - Math.exp(-dt * 9)); // a couple of settling steps, not a dead stop
    player.vz = lerp(player.vz || 0, 0, 1 - Math.exp(-dt * 9));
    player.turn = lerp(player.turn || 0, -player.turnIn * 2.2, 1 - Math.exp(-dt * 6));
  }
  if (Math.hypot(player.vx, player.vz) > 0.02) {
    const sx = player.vx * dt, sz = player.vz * dt;
    if (!tryMove(sx, sz)) { if (!tryMove(sx, 0)) tryMove(0, sz); }
  }
  resolveCollisions(player);
  if (T.isBlocked(player.x, player.z)) { player.x = x0; player.z = z0; }
  const g = T.groundAt(player.x, player.z, player.y);
  player.y = g > player.y ? g : lerp(player.y, g, Math.min(1, dt * 20));
  if (!state.over && !T.bridgeAt(player.x, player.z, player.y) && T.riverDist(player.x, player.z) < T.riverWAt(player.x, player.z) + 1 &&
    player.y < T.riverYAt(player.x, player.z) + 0.6) swept();
  const moved = Math.hypot(player.x - x0, player.z - z0);
  player.speed = moved / Math.max(dt, 1e-4);
  state.dist += moved;
  player.climb = lerp(player.climb, ((player.y - y0) * T.ALT_SCALE / 2) / Math.max(dt, 1e-4), Math.min(1, dt * 4)); // in the old 2:1 units, so stamina costs stay tuned
  hero.root.position.set(player.x, player.y, player.z);
  hero.root.rotation.y = player.yaw;
  animatePerson(hero, player.speed, dt, player.climb, clamp((30 - state.stamina) / 30, 0, 1), player.turn || 0);
  const stepN = Math.floor(hero.phase / Math.PI); // one footfall per half stride
  if (stepN !== lastStep) {
    lastStep = stepN;
    const inTown = Math.hypot(player.x - T.NAMCHE.x, player.z - T.NAMCHE.z) < 150;
    if (player.speed > 0.4) Audio.step(T.bridgeAt(player.x, player.z, player.y) ? 'wood' : T.nearestTrail(player.x, player.z).d < 1.7 || inTown ? 'stone' : 'grass', player.running ? 1.35 : 1);
  }
  headlamp.intensity = state.headlamp ? 16 : 0;
  const last = crumbs[crumbs.length - 1];
  if (Math.hypot(player.x - last.x, player.z - last.z) > 0.4) {
    crumbs.push({ x: player.x, z: player.z });
    if (crumbs.length > 300) crumbs.shift();
  }
  updateBody(dt, env, moving && moved > 0.001);
}

// ---------- body: stamina, water, warmth, altitude ----------
const nearWarm = () => interactables.some((i) => i.warm && Math.hypot(i.x - player.x, i.z - player.z) < 10);
function updateBody(dt, env, moving) {
  const alt = T.toAlt(player.y);
  state.maxAlt = Math.max(state.maxAlt, alt);
  const maxSt = 100 - Math.max(0, alt - 3000) / 40;
  const G = gearFx();
  const load = G.load * (state.poles ? 0.88 : 1);
  let dSt;
  if (moving) {
    dSt = -0.12 - (Math.max(0, player.climb) * 3.2 + (player.running ? 3.2 : 0)) * load;
    if (player.climb <= 0.05 && !player.running) dSt += 1.4;
  } else dSt = state.sitting ? 32 : 7; // sitting down: fully rested in a few seconds
  if (state.water < 15) dSt = dSt > 0 ? dSt * 0.5 : dSt - 0.3;
  if (state.warmth < 25) dSt = dSt > 0 ? dSt * 0.5 : dSt - 0.3;
  state.stamina = clamp(state.stamina + dSt * dt, 0, maxSt);
  if (state.sitting && !state.restFull && state.stamina >= maxSt - 0.01) {
    state.restFull = true;
    HUD.toast('Stamina full. Press E, W or Get up when you are ready.', 'You', 3.5);
  }
  state.minStamina = Math.min(state.minStamina, state.stamina);
  // A down jacket in the midday sun on a climb: you sweat, and drink more.
  const overheat = Menu.choice.gear === 'down' && wear.jacket && moving && env.sunUp > 0.7 && env.cloud < 0.4 && player.climb > 0.2 && !nearWarm();
  state.overheat = overheat;
  state.water = clamp(state.water - dt * (0.035 + (moving ? 0.05 : 0) + (player.running ? 0.12 : 0) + Math.max(0, player.climb) * 0.1 + (overheat ? 0.09 : 0)), 0, 100);
  let target = lerp(26, 78, env.sunUp) - env.cloud * 12 * G.wet + G.warm - (wear.hat ? 0 : lerp(6, 2, env.sunUp)) + (moving ? 8 : 0) + (player.running ? 6 : 0) - Math.max(0, alt - 3000) / 100;
  if (nearWarm()) target = 92;
  const rate = target > state.warmth ? 1.5 : 0.22 * G.chill;
  state.warmth = clamp(state.warmth + clamp(target - state.warmth, -rate * dt, rate * dt), 0, 100);

  // AMS builds when you are more than 500 m above where you last slept (and above 3,000 m).
  // Rushing, running and being dehydrated make it worse.
  const threshold = Math.max(3000, state.sleepAlt + 500);
  if (alt > threshold) {
    let rate2 = ((alt - threshold) / 600) * 0.0042;
    rate2 *= 1 + Math.max(0, player.climb - 0.35) * 1.8 + (player.running ? 0.8 : 0) + (state.water < 30 ? 0.6 : 0);
    if (!moving) rate2 *= 0.5;
    state.ams += rate2 * dt;
  } else state.ams = Math.max(0, state.ams - dt * (alt < threshold - 300 ? 0.012 : 0.004));
  HUD.setAMSEffects(state.ams);
  if (state.ams >= 1 && !state.over) rescue();
}

// ---------- companions & trail life ----------
function updateDawa(dt) {
  if (solo()) return;
  let need = 2.8, i = crumbs.length - 1;
  let tx = crumbs[i].x, tz = crumbs[i].z;
  while (i > 0 && need > 0) {
    const a = crumbs[i], b = crumbs[i - 1], d = Math.hypot(a.x - b.x, a.z - b.z);
    if (d >= need) { const t = need / d; tx = lerp(a.x, b.x, t); tz = lerp(a.z, b.z, t); need = 0; break; }
    need -= d; tx = b.x; tz = b.z; i--;
  }
  const p = dawa.root.position;
  const dx = tx - p.x, dz = tz - p.z, d = Math.hypot(dx, dz);
  if (Math.hypot(player.x - p.x, player.z - p.z) > 30) { p.x = tx; p.z = tz; }
  let spd = 0;
  if (d > 0.15) {
    spd = Math.min(d * 2.5, 6.5);
    const k = Math.min(1, (spd * dt) / d);
    p.x += dx * k; p.z += dz * k;
    dawa.root.rotation.y = lerpAngle(dawa.root.rotation.y, Math.atan2(dx, dz), 1 - Math.exp(-dt * 8));
  } else {
    dawa.root.rotation.y = lerpAngle(dawa.root.rotation.y, Math.atan2(player.x - p.x, player.z - p.z), 1 - Math.exp(-dt * 3));
  }
  for (const w of walkers) { // step around people instead of through them
    if (!w.p.root.visible) continue;
    const q = w.p.root.position, ex = p.x - q.x, ez = p.z - q.z, e = Math.hypot(ex, ez);
    if (e < 0.75 && e > 1e-4) { p.x = q.x + (ex / e) * 0.75; p.z = q.z + (ez / e) * 0.75; }
  }
  resolveCollisions(p);
  const y0 = p.y;
  p.y = T.groundAt(p.x, p.z, p.y);
  animatePerson(dawa, spd, dt, (p.y - y0) / Math.max(dt, 1e-4));
}
function pushFrom(c, r) {
  const dx = player.x - c.x, dz = player.z - c.z, d = Math.hypot(dx, dz);
  if (d < r && d > 1e-4) {
    const nx = c.x + (dx / d) * r, nz = c.z + (dz / d) * r;
    if (!T.isBlocked(nx, nz)) { player.x = nx; player.z = nz; }
  }
}
function walkTrail(obj, s, dir, off, dt) { // place a walker at s, keeping to the left of travel
  const tp = T.trailAt(s), tdx = tp.dx * dir, tdz = tp.dz * dir;
  const x = tp.x + tdz * off, z = tp.z - tdx * off;
  const y = T.groundAt(x, z, obj.position.y || tp.y);
  obj.position.set(x, y, z);
  obj.rotation.y = lerpAngle(obj.rotation.y, Math.atan2(tdx, tdz), 1 - Math.exp(-dt * 6));
  return tp;
}
// Meeting people: they look at you, slow down, step aside to give you room, and greet you with palms together.
// Nobody walks through anybody: walkers keep left, queue behind slower people, and stop rather than overlap.
let talkCool = 0, heroGreet = 0;
const personTalk = { id: 'person', x: 0, z: 0, r: 0, label: '', ref: null };
interactables.push(personTalk);
function chatBubble(st, id) { Talk.say(st.p.root, Audio.lineInfo(id), 3.8); }
// what a local says depends on the moment: almost there, tired, a steep bit, or just a friendly "ke chha?"
const CASUAL = ['kechha_ho', 'oho_kechha', 'sanchai', 'thik_chha', 'himal_ramro', 'jaau_na'];
function greetLine(o) {
  if (o.foreign || o.shop || !o.voice) return o.line;
  const r = Math.random();
  if (o.voice === 'kid') return r < 0.5 ? o.line : pickP(['kechha_ho', 'jaau_na', 'namaste']);
  const goal = state.day === 1 ? T.trail.marks.phakding : T.trail.length;
  const left = goal - T.nearestTrail(player.x, player.z).s;
  if (left > 0 && left < 650 && r < 0.7) return pickP(['aba_dherai', Menu.choice.who === 'she' ? 'aaipugna_didi' : 'aaipugna_dai']);
  if (state.stamina < 35 && r < 0.6) return pickP(['thaaknu', 'aaram', 'bistarai']);
  if (player.climb > 0.25 && r < 0.4) return 'ukaalo';
  return r < 0.45 ? o.line : pickP(CASUAL);
}
function greetToast(who, line, porter, voice = null, pos = null, rate = 1, person = null) {
  if (voice) Audio.speak(Audio.lineInfo(line) ? line : 'namaste', voice, pos, rate); // they say it out loud, in Nepali
  if (person) Talk.say(person.root, Audio.lineInfo(line) || { ro: line }, 4.5); // and the words float above their head
  else if (talkCool <= 0) { talkCool = 5; HUD.toast(Audio.lineText(line) || line, who, 4); }
  if (person && ['kechha_ho', 'oho_kechha', 'sanchai', 'thaaknu'].includes(line)) setTimeout(() => { // you answer: "all good!"
    if (!state.started) return;
    Audio.speak('thik_chha', Menu.choice.who === 'she' ? 'f1' : 'm1', null, 1.08, 0.75);
    Talk.say(hero.root, Audio.lineInfo('thik_chha'), 3);
  }, 1500);
  if (porter) once('porterTip', () => HUD.toast('Porters carry 30–60 kg on that doko, with the strap across their forehead. Always give them the trail.', DAWA));
}
function relYaw(obj, x, z) { let d = Math.atan2(x - obj.position.x, z - obj.position.z) - obj.rotation.y; return Math.atan2(Math.sin(d), Math.cos(d)); }
function updateWalkers(dt) {
  const L = T.trail.length;
  talkCool -= dt; heroGreet -= dt;
  const yakPos = [];
  for (const tr of trains) for (const y of tr.yaks) yakPos.push(y.y.root.position);
  // world-side lateral of every walker, for queueing (left of travel = +off for dir 1, so world lateral = off*dir)
  for (const w of walkers) {
    const pos = w.p.root.position, near = Math.hypot(pos.x - player.x, pos.z - player.z);
    const visible = near < 240;
    w.p.root.visible = visible;
    if (!visible) { w.s += w.dir * w.speed * dt; if (w.s > L - 8 || w.s < 6) w.dir *= -1; const tp = T.trailAt(w.s); pos.set(tp.x, tp.y, tp.z); continue; }
    const tp0 = T.trailAt(w.s), tdx = tp0.dx * w.dir, tdz = tp0.dz * w.dir;
    const lx = tdz, lz = -tdx; // left of travel
    // where is the player relative to my path?
    const px = player.x - tp0.x, pz = player.z - tp0.z;
    const pAhead = px * tdx + pz * tdz, pLat = px * lx + pz * lz;
    let spd = w.speed;
    let off = tp0.bridge || T.riverDist(tp0.x, tp0.z) < 34 ? 0.45 : 0.9;
    for (const z of karmaZones) if (Math.abs(w.s - z.s) < z.half + 3) off = z.id === 'stupa' ? 4.4 : 2.6;
    // step aside for the player coming the other way or standing in the path
    // (the side-step is kept until they are past you, so nobody wobbles back into your way)
    if (w.dodge == null && pAhead > 0 && pAhead < 5 && Math.abs(pLat - w.off) < 1.1) {
      w.dodge = clamp(pLat > 0.3 ? pLat - 1.25 : pLat + 1.25, tp0.bridge ? -0.5 : -1.2, tp0.bridge ? 0.5 : 1.25);
    }
    if (w.dodge != null) {
      if (pAhead < -1.2 || pAhead > 7 || Math.abs(pLat - w.dodge) > 3) w.dodge = null;
      else { off = w.dodge; if (Math.abs(pLat - off) < 0.8 || tp0.bridge) spd = pAhead > 0.4 ? 0 : spd; } // no room: wait for them to pass
    }
    // queue behind slower walkers, and never walk into anyone
    for (const o of walkers) {
      if (o === w || !o.p.root.visible) continue;
      const gap = (o.s - w.s) * w.dir; // > 0: they are ahead of me along my direction
      if (gap <= 0 || gap > 2.2) continue;
      const latW = w.off * w.dir, latO = o.off * o.dir;
      if (Math.abs(latW - latO) > 0.75) continue;
      if (o.dir === w.dir) spd = Math.min(spd, gap < 1.3 ? 0 : o.vs ?? o.speed);
      else { off = Math.max(off, 1.15); if (gap < 1.0) spd = 0; } // coming at me in my lane: squeeze left, then stop
    }
    for (const yp of yakPos) if (Math.hypot(yp.x - pos.x, yp.z - pos.z) < 3) { spd = 0; off = Math.max(off, 1.2); }
    if (Math.hypot(dawa.root.position.x - pos.x, dawa.root.position.z - pos.z) < 0.8 && pAhead > 0) spd = 0;
    // greeting (again each time you meet: once you have been 30 m apart they will greet you next time too)
    if (near > 30) w.greeted = false;
    if (near < 7 && !w.greeted && pAhead > 0) {
      w.greeted = true; w.meet = 7; heroGreet = 3.5;
      greetToast(w.who, greetLine(w), w.porter, w.voice, pos, w.rate, w.p);
      if (w.asker && w.askQ == null && state.started) { // a popular trek question, waiting for your answer
        const open = Talk.FAQ.map((_, i) => i).filter((i) => !state.faqSeen.includes(i));
        if (open.length) {
          w.askQ = open[(Math.random() * open.length) | 0]; state.faqSeen.push(w.askQ); w.waitQ = 10;
          setTimeout(() => Talk.say(w.p.root, { ro: `Can I ask you something? ${Talk.FAQ[w.askQ].q}`, en: 'Press E to answer' }, 10, 2.05, 'ask'), 1200);
        }
      }
    }
    if (w.waitQ > 0) { w.waitQ -= dt; if (near < 4.5) spd = 0; else if (near > 9) w.waitQ = 0; }
    if (w.meet > 0) { w.meet -= dt; if (near < 3.2) spd = Math.min(spd, 0.35); }
    if (pAhead > 0 && pAhead < 1.3 && Math.abs(pLat - w.off) < 0.75) spd = 0; // you are right in front of them
    w.vs = lerp(w.vs ?? w.speed, spd, 1 - Math.exp(-dt * 5));
    w.s += w.dir * w.vs * dt;
    if (w.s > L - 8) { w.s = L - 8; w.dir = -1; }
    if (w.s < 6) { w.s = 6; w.dir = 1; }
    w.off = lerp(w.off, off, Math.min(1, dt * 2.5));
    const y0 = pos.y;
    walkTrail(w.p.root, w.s, w.dir, w.off, dt);
    if (w.meet > 0 && pAhead < 0) w.meet = Math.min(w.meet, 0.6); // passed each other: hands down, walk on
    w.p.gesture = w.meet > 0.8 && near < 5.5 && !w.porter;
    w.p.lookYaw = near < 7 ? relYaw(w.p.root, player.x, player.z) : null;
    animatePerson(w.p, w.vs, dt, (pos.y - y0) / Math.max(dt, 1e-4));
    if (near < 1.0) pushFrom(pos, 0.9);
  }
  // people standing and chatting
  for (const st of standers) {
    const near = Math.hypot(st.x - player.x, st.z - player.z);
    st.p.root.visible = near < 200;
    if (!st.p.root.visible) continue;
    st.meet -= dt;
    if (near > 30) st.greeted = false;
    if (near < 5 && !st.greeted) { st.greeted = true; st.meet = 3; st.chatT = Math.max(st.chatT, 6); greetToast(st.who, greetLine(st), st.porter, st.voice, st.p.root.position, st.rate, st.p); heroGreet = 2.2; }
    // neighbours talking to each other, and shopkeepers calling out to people passing by
    st.chatT -= dt;
    if (st.chatT < 0 && near < 30 && near > 4) {
      if (st.shop) {
        st.chatT = 9 + Math.random() * 8;
        const id = ['s_come', 's_wool', 's_apple', 's_flags'][(Math.random() * 4) | 0];
        Audio.speak(id, st.voice, st.p.root.position, st.rate, 0.9); chatBubble(st, id);
      } else if (st.chatLead) {
        st.chatT = 10 + Math.random() * 10;
        const k = 1 + ((Math.random() * 6) | 0), b = st.talkTo;
        Audio.speak(`c${k}a`, st.voice, st.p.root.position, st.rate, 0.8).then((d) => { if (d) st.reply = { t: d + 0.35, id: `c${k}b` }; });
        chatBubble(st, `c${k}a`);
        st.talking = 2;
      } else st.chatT = 30;
    }
    if (st.reply) {
      st.reply.t -= dt;
      if (st.reply.t <= 0) {
        const b = st.talkTo, id = st.reply.id; st.reply = null;
        Audio.speak(id, b.voice, b.p.root.position, b.rate, 0.8);
        chatBubble(b, id);
        b.talking = 2;
      }
    }
    st.talking = Math.max(0, (st.talking || 0) - dt);
    let face = st.yaw;
    if (st.meet > 0 && near < 6 && !st.seated) face = Math.atan2(player.x - st.x, player.z - st.z); // turn toward you (sitting: just the head)
    st.p.root.rotation.y = lerpAngle(st.p.root.rotation.y, face, 1 - Math.exp(-dt * 3));
    st.p.gesture = st.meet > 1 && near < 5 && !st.porter;
    st.p.lookYaw = near < 7 ? relYaw(st.p.root, player.x, player.z) : (st.talkTo ? relYaw(st.p.root, st.talkTo.x, st.talkTo.z) : null);
    st.p.lookUp = st.talking > 0 ? Math.sin(clock * 9 + st.x) * 0.06 : 0; // a little nodding while they talk
    animatePerson(st.p, 0, dt);
  }
  // the nearest person you can talk to (E)
  let tp = null, td = 3.0;
  for (const w of walkers) { if (!w.p.root.visible) continue; const d = Math.hypot(w.p.root.position.x - player.x, w.p.root.position.z - player.z); if (d < td) { td = d; tp = w; } }
  for (const st of standers) { const d = Math.hypot(st.x - player.x, st.z - player.z); if (d < td) { td = d; tp = st; } }
  personTalk.ref = tp; personTalk.r = tp ? 3.0 : 0;
  if (tp) {
    personTalk.x = tp.p.root.position.x; personTalk.z = tp.p.root.position.z;
    personTalk.label = tp.askQ != null && !tp.answered ? `Answer the trekker's question` : tp.foreign ? `Chat with the ${tp.who.replace('Trekker', 'trekker')}` : tp.who === 'Village kid' ? 'Say hello to the kid' : `Ask the ${tp.who.toLowerCase()} about the trek`;
  }
  // you greet back: palms together when you are standing still, a nod when walking
  const greeter = heroGreet > 0;
  hero.gesture = greeter && player.speed < 0.6;
  let best = null, bd = 7;
  if (greeter) for (const w of walkers) { if (!w.p.root.visible) continue; const d = Math.hypot(w.p.root.position.x - player.x, w.p.root.position.z - player.z); if (d < bd) { bd = d; best = w.p.root.position; } }
  if (greeter) for (const st of standers) { const d = Math.hypot(st.x - player.x, st.z - player.z); if (d < bd) { bd = d; best = st; } }
  hero.lookYaw = best ? relYaw(hero.root, best.x, best.z) : null;
}

// Yak trains: an uphill/downhill test at the player's spot decides whether they pass you safely.
function uphillSide(s) {
  const tp = T.trailAt(s), rx = -tp.dz, rz = tp.dx;
  const hp = T.getHeight(tp.x + rx * 5, tp.z + rz * 5), hm = T.getHeight(tp.x - rx * 5, tp.z - rz * 5);
  return { sign: Math.sign(hp - hm) || 1, rx, rz, tp };
}
function updateTrains(dt, t) {
  for (const tr of trains) {
    const lead = tr.yaks[0];
    tr.callT = (tr.callT ?? 4) - dt; // the herder calls them on
    if (tr.callT < 0 && dt > 0) {
      tr.callT = 7 + Math.random() * 7;
      const hp = tr.herder.root.position;
      if (Math.hypot(hp.x - player.x, hp.z - player.z) < 45) { Audio.speak('herder', tr.dir > 0 ? 'm1' : 'm2', hp, 0.97 + Math.random() * 0.08); Talk.say(tr.herder.root, Audio.lineInfo('herder'), 2.5); }
    }
    const dLead = Math.hypot(lead.y.root.position.x - player.x, lead.y.root.position.z - player.z);
    const ahead = (player.s - tr.s) * tr.dir; // > 0: player is in front of the train
    // slow down a little behind the player on bridges, otherwise plod on
    tr.s += tr.dir * tr.speed * dt;
    const tail = tr.s - tr.dir * tr.gap * tr.yaks.length;
    if ((tr.dir < 0 && tail < T.FEAT.benkar - 40) || (tr.dir > 0 && tr.s > T.trail.length - 20)) {
      if (dLead > 220 || dt === 0) { tr.s = tr.s0; tr.warned = false; tr.bumped = false; tr.near = 0; tr.safe = true; }
    }
    tr.yaks.forEach((Y, i) => {
      const s = tr.s - tr.dir * i * tr.gap;
      const y0 = Y.y.root.position.y;
      walkTrail(Y.y.root, s, tr.dir, 0.05, dt);
      animateYak(Y.y, tr.speed, dt, t);
      Y.bellT = (Y.bellT ?? Math.random()) - dt; // each yak's bell clanks with its stride
      if (Y.bellT < 0) {
        Y.bellT = 0.55 + Math.random() * 0.7;
        const bp = Y.y.root.position;
        if (dt > 0 && Math.abs(bp.x - camera.position.x) + Math.abs(bp.z - camera.position.z) < 160) Audio.bell(bp.x, bp.y + 1.2, bp.z, 820 + ((i * 137) % 5) * 90, 0.45);
      }
      void y0;
      const yp = Y.y.root.position, d = Math.hypot(yp.x - player.x, yp.z - player.z);
      if (state.day === 2 && d < 3) tr.near = Math.max(tr.near, 1);
      if (d < 1.25) {
        const u = uphillSide(player.s), v = (player.x - u.tp.x) * u.rx + (player.z - u.tp.z) * u.rz;
        const safe = v * u.sign > 1.15;
        if (!safe && !tr.bumped && state.started) {
          tr.bumped = true; tr.safe = false;
          state.stamina = Math.max(0, state.stamina - 22);
          const nx = player.x - u.rx * u.sign * 1.4, nz = player.z - u.rz * u.sign * 1.4;
          if (!T.isBlocked(nx, nz)) { player.x = nx; player.z = nz; }
          HUD.toast("Oof! A yak's load shoved you toward the drop. Next time step to the UPHILL side, against the mountain.", DAWA, 5.5);
        }
        pushFrom(yp, 1.25);
      }
    });
    const hp = T.trailAt(tr.s - tr.dir * (tr.yaks.length * tr.gap + 1.5));
    const y0 = tr.herder.root.position.y;
    walkTrail(tr.herder.root, tr.s - tr.dir * (tr.yaks.length * tr.gap + 1.5), tr.dir, 0.4, dt);
    animatePerson(tr.herder, tr.speed, dt, (tr.herder.root.position.y - y0) / Math.max(dt, 1e-4));
    void hp;
    if (state.day !== 2) continue;
    if (!tr.warned && ahead > 0 && ahead < 45 && player.offTrail < 6) {
      tr.warned = true;
      const u = uphillSide(player.s);
      const side = (u.sign > 0) === (tr.dir > 0) ? 'LEFT' : 'RIGHT';
      HUD.toast(`Hear the bells? Yaks coming! Step to the uphill side, the mountain side (your ${side} as they come), and wait for them to pass.`, DAWA, 6);
    }
    // whole train passed the player?
    const tailS = tr.s - tr.dir * tr.gap * (tr.yaks.length - 1);
    if (tr.warned && tr.near && (player.s - tailS) * tr.dir < -4 && !tr.done) {
      tr.done = true;
      if (!tr.bumped) {
        if (!state.obj.yaks) { state.obj.yaks = true; state.karma += 1; HUD.toast('+1 karma. Perfect: you waited on the uphill side and the yaks passed safely.', 'Karma', 4.5); }
        HUD.toast('Good. A yak will not push you on purpose, but those loads are wide. On the downhill side one bump can send you over the edge.', DAWA);
      }
    }
  }
}

function updateNima(dt) {
  if (nimaState.mode === 'rest') { animatePerson(nima, 0, dt); return; }
  const L = T.trail.length;
  const near = Math.hypot(nima.root.position.x - player.x, nima.root.position.z - player.z) < 1.3;
  if (nimaState.mode === 'walk' && !near) nimaState.s += nimaState.speed * dt;
  if (nimaState.s > L - 28) { nimaState.s = L - 28; nimaState.mode = 'arrived'; }
  const y0 = nima.root.position.y;
  walkTrail(nima.root, nimaState.s, 1, 0.9, dt);
  nimaTalk.x = nima.root.position.x; nimaTalk.z = nima.root.position.z;
  animatePerson(nima, nimaState.mode === 'walk' && !near ? nimaState.speed : 0, dt, (nima.root.position.y - y0) / Math.max(dt, 1e-4));
}

// ---------- karma: walk clockwise around chortens & mani walls ----------
function updateKarma() {
  for (const z of karmaZones) {
    const dx = player.x - z.x, dz = player.z - z.z;
    const u = dx * z.fx + dz * z.fz, v = -dx * z.fz + dz * z.fx;
    const inside = Math.abs(u) < z.half + 2.5 && Math.abs(v) < 8;
    if (inside && !z.st.inside) z.st = { inside: true, entryU: u, sumV: 0, n: 0 };
    else if (inside) { if (Math.abs(u) < z.half) { z.st.sumV += v; z.st.n++; } }
    else if (z.st.inside) {
      z.st.inside = false;
      const crossed = Math.sign(z.st.entryU) !== Math.sign(u) && Math.abs(u - z.st.entryU) > z.half * 2 && z.st.n > 3;
      if (crossed) onKarmaPass(z, Math.sign(z.st.sumV) === -Math.sign(u - z.st.entryU));
    }
  }
}
function onKarmaPass(z, correct) {
  if (correct) {
    state.karma += 1;
    HUD.toast(`+1 karma. You kept the ${z.name} on your right, like the locals do.`, 'Karma', 4);
    if (state.day === 1 && !state.obj[z.id] && (z.id === 'chorten' || z.id === 'mani')) {
      state.obj[z.id] = true;
      if (z.id === 'mani') HUD.toast('Om mani padme hum. Those stones are carved by hand, some of them hundreds of years ago.', DAWA);
    }
  } else {
    HUD.toast(`Ah, we passed the ${z.name} on the wrong side. Locals always keep it on their right. Want to go round once more?`, DAWA);
  }
}

// ---------- events ----------
function once(key, fn) { if (!state.once[key]) { state.once[key] = true; fn(); } }
function tip(key, cooldown, fn) {
  const now = performance.now() / 1000;
  if ((state.cool[key] || 0) < now) { state.cool[key] = now + cooldown; fn(); }
}
const near = (nt, s, r, d = 10) => Math.abs(nt.s - s) < r && nt.d < d;
function checkEvents(env) {
  const hour = (state.minutes / 60) % 24;
  const nt = T.nearestTrail(player.x, player.z, false);
  if (nt.d < 40) player.s = nt.s;
  player.offTrail = nt.d;

  // bridges: remember which deck we stand on, and notice when we step off the far end
  const br = T.bridgeAt(player.x, player.z, player.y);
  if (br) state.deck = br.B;
  else if (state.deck) {
    const B = state.deck; state.deck = null;
    if (player.s > B.s1 - 1 && nt.d < 8) onBridgeCrossed(B);
  }

  if (state.day === 1) {
    if (!state.obj.gate && near(nt, T.FEAT.gate, 2.5, 4)) {
      state.obj.gate = true; spend(2000); state.stamps.push('Khumbu permit');
      HUD.toast('Khumbu entry permit checked and stamped. Rs 2,000 paid.', 'Checkpoint', 4.5);
      HUD.toast('Welcome to the Khumbu! From here there are no roads, only trails. Everything you see was carried up by people or yaks.', DAWA);
    }
    if (near(nt, T.FEAT.chorten, 22)) once('chortenTip', () => HUD.toast("A chorten! Walk around it so it stays on your RIGHT side. That's the respectful way, and it brings good karma.", DAWA));
    if (near(nt, T.FEAT.mani, 26)) once('maniTip', () => HUD.toast('A mani wall ahead: stones carved with "Om mani padme hum". Same rule: keep it on your right.', DAWA));
    if (near(nt, T.FEAT.tap, 20) && state.water < 90) once('tapTip', () => HUD.toast('There is a village tap here. Press E to top up your bottle. We purify it, of course.', DAWA));
    if (near(nt, T.trail.endA, 30, 12)) once('bridgeTip', () => HUD.toast('The Dudh Koshi means "milk river": glacier water from Everest itself. The bridge sways a little. Just keep walking.', DAWA));
    if (!state.obj.phakding && Math.hypot(player.x - world.phakDoor.x, player.z - world.phakDoor.z) < 16) {
      state.obj.phakding = true; state.arrival = state.minutes; state.stamps.push('Phakding');
      HUD.toast(hour < 18 ? 'Namaste! Welcome to Phakding. Come in, come in, the kettle is on.' : 'Namaste! You walked in the dark? Come in quickly, it is cold!', 'Pema · teahouse owner');
      HUD.toast('We made it. Go in, press E at the door. Have dal bhat, then rest. Tomorrow is the big climb to Namche.', DAWA);
    }
    if (player.s > T.trail.marks.phakding + 60 && !state.obj.sleep) tip('wrongway1', 60, () => HUD.toast("That is tomorrow's trail! Phakding is behind us. Let's rest there first.", DAWA));
  } else {
    if (near(nt, T.FEAT.benkar, 30)) once('benkar', () => HUD.toast('Benkar. Look across the river: that waterfall comes straight off the snows of Kusum Kanguru.', DAWA));
    if (near(nt, T.FEAT.monjoGate, 30, 14) && !state.permit) once('monjoTip', () => HUD.toast('This is Monjo, the gate of Sagarmatha National Park. We need the park permit. The office is right here on the right: press E at its door.', DAWA));
    if (near(nt, T.FEAT.monjo - 70, 26)) once('mani2', () => HUD.toast('Another mani wall. You know the rule!', DAWA, 3.5));
    if (near(nt, T.FEAT.jorsale, 30, 14)) once('jorsale', () => HUD.toast('Jorsale, the last village before the big climb. Eat something here. After the Hillary Bridge it is uphill all the way to Namche.', DAWA));
    if (near(nt, T.FEAT.hillary, 45, 14)) once('hillaryTip', () => HUD.toast('There it is: the Hillary Suspension Bridge, high above the Dudh Koshi and Bhote Koshi. If yaks are on it, wait until they cross. It does not get wide enough for both of you!', DAWA, 7));
    if (player.s > T.FEAT.hillary + 140 && T.toAlt(player.y) > 3000) once('hillStart', () => HUD.toast('Now the Namche hill: 600 metres up. Small steps, slow and steady. Drink every chance you get.', DAWA));
    if (Math.hypot(player.x - world.nima.x, player.z - world.nima.z) < 18 && !state.talkedNima) once('nimaSpot', () => HUD.toast('Look, a porter resting at the chautara. Green cap… big doko… could that be Pema’s son?', DAWA));
    if (!state.obj.everest && Math.hypot(player.x - world.view.x, player.z - world.view.z) < 14) {
      if (env.cloud < 0.45 && env.night < 0.3) {
        state.obj.everest = true; state.stamps.push('First view of Everest');
        HUD.toast('Stop. Look north-east, up the valley, above the ridge. The black pyramid with a plume of snow: Sagarmatha, Chomolungma, Mount Everest. 8,849 m. And beside it, Lhotse.', DAWA, 8);
        HUD.toast('Press P for photo mode if you want a picture. Many people cry a little here. It is fine.', DAWA, 5);
      } else tip('cloudyView', 40, () => HUD.toast('This is where Everest shows itself… but not through these clouds. Mornings are clearest.', DAWA));
    }
    if (near(nt, T.FEAT.namcheStupa, 30, 14)) once('namcheStupa', () => HUD.toast('The stupa at the entrance to Namche. Walk around it clockwise, then welcome to the Sherpa capital!', DAWA));
    if (!state.obj.namche && !state.arrival && Math.hypot(player.x - world.namche.door.x, player.z - world.namche.door.z) < 32) { // the real trail ends mid-town, ~25 m short of the lodge
      state.arrival = state.minutes; state.stamps.push('Namche Bazaar');
      HUD.toast(`Namche Bazaar, ${fmtInt(NAMCHE_ALT)} m! Market, bakeries, and the last ATM for a long time. Our lodge is right in front of you.`, DAWA);
    }
  }

  if (hour >= 12.3 && !state.arrival) once('clouds' + state.day, () => HUD.toast('See the clouds coming up the valley? Afternoons are cloudy here. That is why we always start early.', DAWA));
  if (hour >= 16.5 && !state.arrival) once('late' + state.day, () => HUD.toast('The sun drops behind the ridge early in the mountains. We should keep moving.', DAWA));
  if (hour >= 18.2 && !state.arrival) once('dark' + state.day, () => HUD.toast('Getting dark. Press L to switch on your headlamp.', DAWA));
  if (state.stamina < 18) tip('stamina', 45, () => HUD.toast('Bistari, bistari: slowly, slowly. Walk at a pace where you can still talk. Stop for a minute to catch your breath.', DAWA));
  if (state.water < 25) tip('water', 60, () => HUD.toast('Drink! You lose a lot of water up here even when it is cool. Fill up at a tap or teahouse.', DAWA));
  if (state.warmth < 30) tip('warm', 60, () => HUD.toast(Menu.choice.gear === 'fleece'
    ? 'A fleece is light, but it does not keep out the cold up here. Keep moving, and warm up inside a teahouse.'
    : 'You are getting cold. Keep moving, or get inside a teahouse.', DAWA));
  if (state.overheat) tip('overheat', 120, () => HUD.toast('You are sweating in that down jacket! On sunny climbs it makes you thirsty. Drink more, and save it for the evening.', DAWA));
  if (Menu.choice.gear === 'shell' && env.cloud > 0.6) tip('shellCloud', 300, () => HUD.toast('Good choice, that shell. The cloud is damp, but it keeps the wet and wind out.', DAWA));
  if (nt.d > 70) tip('offtrail', 50, () => HUD.toast('Hey, the trail is back that way! The slopes are steep and it is easy to get lost.', DAWA));
  if (state.ams > 0.2) once('ams0' + state.day, () => HUD.toast('Feel that thin air? Your head may ache a little. We are climbing a lot today, so go slower and keep drinking.', DAWA));
  if (state.ams > 0.4) tip('ams1', 40, () => HUD.toast('Headache getting worse? That is altitude sickness. Slow down. If it keeps growing, we must go DOWN.', DAWA));
  if (state.ams > 0.7) tip('ams2', 25, () => HUD.toast(solo() ? 'This is serious: confusion and stumbling mean AMS is getting dangerous. Descend now!' : 'This is serious. Descend now, or I will have to call a helicopter!', DAWA, 5));
}
function onBridgeCrossed(B) {
  if (B === T.trail.roles.day1 && state.day === 1 && !state.obj.bridge) {
    state.obj.bridge = true; HUD.toast('Bridge crossed! Phakding is just up the west bank.', DAWA, 4);
  } else if (B === T.trail.roles.benkar && state.day === 2) {
    once('benkarBr', () => HUD.toast('Back to the east bank. Monjo is not far now.', DAWA, 3.5));
  } else if (B === T.trail.roles.hillary && state.day === 2 && !state.obj.hillary) {
    state.obj.hillary = true; state.stamps.push('Hillary Bridge');
    HUD.toast('You crossed the Hillary Bridge! Named for Sir Edmund Hillary, who did so much for Sherpa schools and hospitals after Everest.', DAWA, 6);
  }
}

// ---------- sitting down to rest: benches, flat stones and chautaras by the trail ----------
const seatSpot = { id: 'sit', x: 0, z: 0, r: 0, label: 'Sit and rest', ref: null };
interactables.push(seatSpot);
const sitBtn = document.getElementById('sitBtn');
sitBtn.addEventListener('click', (e) => { e.stopPropagation(); if (HUD.isModalOpen() || !state.started) return; state.sitting ? standUp() : seatSpot.ref && sitDown(seatSpot.ref); sitBtn.blur(); });
function updateSeats() {
  if (state.sitting) { seatSpot.x = player.x; seatSpot.z = player.z; seatSpot.r = 5; seatSpot.label = 'Get up'; seatSpot.ref = state.sitting; }
  else {
    let best = null, bd = 2.1;
    for (const st of seats) { if (st.taken) continue; const d = Math.hypot(st.x - player.x, st.z - player.z); if (d < bd) { bd = d; best = st; } }
    seatSpot.ref = best; seatSpot.r = best ? 2.1 : 0; seatSpot.label = best ? `Sit on the ${best.kind === 'bench' ? 'bench' : best.kind === 'stones' ? 'stone' : 'chautara'} and rest` : '';
    if (best) { seatSpot.x = best.x; seatSpot.z = best.z; }
  }
  const show = state.started && !state.photo && !HUD.isModalOpen() && !state.bike && (state.sitting || seatSpot.ref);
  sitBtn.classList.toggle('hidden', !show);
  if (show) {
    const up = !!state.sitting; sitBtn.classList.toggle('up', up);
    const t = up ? '🧍 Get up <kbd>E</kbd>' : '🪑 Sit down <kbd>E</kbd>';
    if (sitBtn.dataset.t !== t) { sitBtn.innerHTML = t; sitBtn.dataset.t = t; }
  }
}
function sitDown(st) {
  if (!st || state.sitting || state.over) return;
  state.sitting = st; st.taken = 'you'; state.restFull = false;
  player.vx = player.vz = 0;
  Audio.step('stone', 0.6);
  once('sitTip', () => HUD.toast('Good idea. Sit for a minute, drink some water, look at the mountains. Your legs will thank you.', DAWA, 5));
}
function standUp() {
  if (!state.sitting) return;
  const st = state.sitting; st.taken = null; state.sitting = null;
  // step off towards the trail, in front of the seat
  player.x = st.x + Math.sin(st.yaw) * 0.75; player.z = st.z + Math.cos(st.yaw) * 0.75;
  player.y = T.groundAt(player.x, player.z, player.y);
  hero.sit = false;
}

let currentInteract = null;
let lastPromptFor = null;
function updatePrompt() {
  if (state.bike) { currentInteract = null; HUD.show('prompt', false); lastPromptFor = null; return; }
  let best = null, bd = 1e9;
  for (const i of interactables) {
    if (state.sitting && i.id !== 'sit' && i.id !== 'person') continue;
    if (i.id === 'pema' && state.day !== 1 && Math.hypot(i.x - player.x, i.z - player.z) > 3) continue;
    const d = Math.hypot(i.x - player.x, i.z - player.z);
    if (d < i.r && d < bd) { best = i; bd = d; }
  }
  currentInteract = best;
  HUD.show('prompt', !!best && !state.photo && best.id !== 'sit'); // sitting has its own button
  if (best && best !== lastPromptFor) { lastPromptFor = best; HUD.setHTML('prompt', `<kbd>${document.body.classList.contains('touch') ? 'Tap' : 'E'}</kbd> ${best.label}`); }
  if (!best) lastPromptFor = null;
}

// ---------- interactions ----------
function spend(n) { state.money -= n; state.spent += n; Audio.coin(); }
function canPay(n) { if (state.money >= n) return true; HUD.toast('Not enough rupees for that.', 'You', 2.5); return false; }
function interact() {
  if (state.bike) return dismount();
  if (!currentInteract) return;
  ({ sit: () => (state.sitting ? standUp() : sitDown(seatSpot.ref)), person: () => talkToPerson(personTalk.ref), lukla: luklaLodge, phakding: phakdingTeahouse, tap: fillTap, pema: talkPema, monjo: monjoOffice, jorsale: jorsaleLunch, nima: talkNima, wheels: spinWheels, namche: namcheLodge, bike: () => mountBike(currentInteract.ref) })[currentInteract.id]();
}
// ---------- talking with people on the trail: the popular trek questions ----------
function talkToPerson(o) {
  if (!o) return;
  if (o.askQ != null && !o.answered) return answerQuestion(o);
  if (o.who === 'Village kid') {
    Audio.speak('k_choc', 'kid', o.p.root.position, o.rate);
    HUD.modal('Village kid', '<p>The kid grins, presses palms together and then holds out a hand.</p><p class="quote">"Namaste! Chocolate?"</p><p class="muted">Giving sweets to kids teaches them to beg from trekkers, and there are no dentists up here. A smile and a namaste is the better gift.</p>', [
      { label: 'Namaste! (smile and wave)', primary: true, onClick: () => Talk.say(o.p.root, { ro: 'Namaste! Bye bye!' }, 3) }]);
    return;
  }
  if (o.foreign) return trekkerTip(o);
  askLocal(o);
}
function answerQuestion(o) {
  const F = Talk.FAQ[o.askQ];
  HUD.modal(o.who, `<p>The trekker stops and catches their breath.</p><p class="quote">"${F.q}"</p>`, F.opts.map((t, i) => ({ label: t, onClick: () => {
    const right = i === F.a; o.answered = true; o.waitQ = 0;
    if (right) {
      state.faqRight = (state.faqRight || 0) + 1; state.karma += 1;
      HUD.toast('+1 karma. You helped a fellow trekker.', 'Karma', 3.5);
      if (state.faqRight === 3 && !state.stamps.includes('Trail wisdom')) state.stamps.push('Trail wisdom');
    }
    HUD.modal(right ? 'Right!' : 'Not quite', `<p>${right ? 'The trekker nods and thanks you.' : (solo() ? 'You look it up in your guidebook.' : 'Dawa leans in to help.')}</p><p class="quote">"${F.why}"</p>`, [{ label: 'Namaste!', primary: true,
      onClick: () => { Talk.say(o.p.root, { ro: right ? 'Thanks! That really helps.' : 'Oh! Good to know. Thank you!' }, 3.5); Audio.speak('namaste', o.voice, o.p.root.position, o.rate); } }]);
  } })));
}
function trekkerTip(o) { // trekkers coming down have been up there
  const i = (Math.random() * Talk.FAQ.length) | 0, F = Talk.FAQ[i];
  HUD.modal(o.who, `<p>${o.dir < 0 ? 'Coming down from the high valleys, sunburnt and happy, they share what they learned.' : 'You walk together for a minute.'}</p>
    <p class="muted">"Someone asked us this all the time: <i>${F.q}</i>"</p><p class="quote">"${F.why}"</p>`, [{ label: 'Thanks! Namaste!', primary: true,
    onClick: () => Talk.say(o.p.root, { ro: o.dir < 0 ? 'Enjoy it! Go slowly up there!' : 'See you in Namche!' }, 3) }]);
}
function askLocal(o) {
  Audio.speak('namaste', o.voice, o.p.root.position, o.rate);
  const pool = Talk.FAQ.map((_, i) => i).sort(() => Math.random() - 0.5).slice(0, 3);
  HUD.modal(`Ask the ${o.who.toLowerCase()}`, `<p>${o.who === 'Shopkeeper' ? 'The shopkeeper leans on the counter, happy to chat.' : 'They stop and smile. They know this trail better than anyone.'}</p><p class="muted">What do you ask?</p>`, [
    ...pool.map((i) => ({ label: Talk.FAQ[i].q, onClick: () => {
      const F = Talk.FAQ[i];
      HUD.modal(o.who, `<p class="muted">You ask: "${F.q}"</p><p class="quote">"${F.why}"</p>`, [{ label: 'Dhanyabaad! (Thank you!)', primary: true,
        onClick: () => { Audio.speak('yatra', o.voice, o.p.root.position, o.rate); Talk.say(o.p.root, Audio.lineInfo('yatra'), 3.5); } }]);
    } })),
    { label: 'Never mind, thank you' },
  ]);
}
function fillTap() { state.water = 100; HUD.toast('Bottle filled and purification tablet in. Water: 100%.', 'You', 3); }
function luklaLodge() {
  Audio.speak('lodge_hi', 'f2');
  HUD.modal('Himalayan Sunrise Lodge · Lukla', `
    <p>The dining room smells of woodsmoke and butter tea. Ang Dolma, who runs the lodge, smiles at you over the counter.</p>
    <p class="quote">"First time in Khumbu? Walk slowly, drink plenty, and in a few days you will see Everest."</p>`, [
    { label: state.breakfast ? 'Breakfast eaten ✓' : 'Tibetan bread &amp; milk tea <small>Rs 450</small>', disabled: state.breakfast, onClick: () => {
      if (!canPay(450)) return; spend(450); state.breakfast = true;
      state.stamina = 100; state.warmth = Math.min(100, state.warmth + 25);
      HUD.toast('Warm bread with honey and sweet milk tea. Stamina and warmth restored.', 'You', 3.5);
    } },
    { label: 'Refill water bottle <small>Rs 100</small>', onClick: () => { if (!canPay(100)) return; spend(100); state.water = 100; HUD.toast('Water: 100%.', 'You', 2); } },
    { label: 'Back to the trail', primary: true },
  ]);
}
function phakdingTeahouse() {
  if (state.day === 2) {
    Audio.speak('pema_bye', 'f1');
    HUD.modal("Pema's Teahouse · Phakding", `<p>Pema waves you off from the doorway.</p><p class="quote">"Go, go, the morning is the best time! And remember Nima: green cap, big doko!"</p>`, [
      { label: 'Refill water bottle <small>Rs 100</small>', onClick: () => { if (!canPay(100)) return; spend(100); state.water = 100; HUD.toast('Water: 100%.', 'You', 2); } },
      { label: 'Onward to Namche', primary: true }]);
    return;
  }
  if (!state.pemaHi) { state.pemaHi = true; Audio.speak('pema_hi', 'f1'); }
  HUD.modal("Pema's Teahouse · Phakding", `
    <p>A low wooden dining room with a yak-dung stove in the middle. Trekkers' boots are drying around it. Pema's daughter writes your order in a notebook.</p>
    <p class="muted">Prices go up as you climb, because everything is carried up on someone's back.</p>`, [
    { label: state.dinner ? 'Dal bhat eaten ✓' : 'Dal bhat <small>Rs 650 · free refills!</small>', disabled: state.dinner, onClick: () => {
      if (!canPay(650)) return; spend(650); state.dinner = true; state.stamina = 100; state.warmth = Math.min(100, state.warmth + 20);
      setTimeout(() => Audio.speak('pema_more', 'f1'), 900);
      HUD.modal('Dal bhat', `<p>Rice, lentil soup, potato curry, greens and a spoon of fiery tomato achar. Before you finish, Pema is back with more rice.</p><p class="quote">"Dal bhat power, 24 hour!"</p>`, [{ label: 'Delicious', primary: true, onClick: phakdingTeahouse }]);
    } },
    { label: state.shower ? 'Hot shower ✓' : 'Hot shower <small>Rs 300</small>', disabled: state.shower, onClick: () => {
      if (!canPay(300)) return; spend(300); state.shower = true; state.warmth = 100;
      HUD.toast('A gas-heated shower. Enjoy it. At 4,500 m the same shower costs Rs 800, if there is one at all.', 'You', 4.5);
      phakdingTeahouse();
    } },
    { label: 'Talk to Pema', onClick: talkPema },
    { label: 'Sleep here tonight <small>Rs 500</small>', primary: true, onClick: sleepPhakding },
    { label: 'Leave' },
  ]);
}
function talkPema() {
  if (state.day === 2) { Audio.speak('pema_bye', 'f1'); HUD.toast('Safe trek! Tell Nima to eat properly!', 'Pema', 3.5); return; }
  state.talkedPema = true;
  HUD.modal('Pema Sherpa', `
    <p>Pema wipes her hands on her striped apron and sits with you for a minute.</p>
    <p class="quote">"You came from Lukla today? Good, good, not too fast. My son Nima is a porter. This week he carries for a group going to Namche. If you meet a boy with a green cap and a very big doko, tell him his mother says to eat properly!"</p>
    <p class="muted">📖 New story: <b>Pema's son Nima</b> continues on the trail to Namche.</p>`, [
    { label: '"I\'ll look out for him."', primary: true },
  ]);
  if (!state.stamps.includes("Pema's story")) state.stamps.push("Pema's story");
}
function monjoOffice() {
  if (state.permit) { HUD.toast('Your permit is already stamped. Enjoy the park!', 'Ranger', 3); return; }
  Audio.speak('ranger_hi', 'm1');
  HUD.modal('Sagarmatha National Park · Monjo', `
    <p>A ranger in a green fleece checks your passport and fills in a permit by hand, with a carbon copy for the office.</p>
    <p class="quote">"Sagarmatha National Park is a UNESCO World Heritage Site. Please carry your rubbish out, and don't buy firewood. The forests here grow very slowly."</p>
    <p class="muted">Fee for foreign visitors: Rs 3,000. It pays for rangers, trail repairs and conservation.</p>`, [
    { label: 'Pay for the permit <small>Rs 3,000</small>', primary: true, onClick: () => {
      if (!canPay(3000)) return; spend(3000);
      state.permit = true; state.obj.monjo = true; state.stamps.push('Sagarmatha NP');
      world.monjo.open = true; world.monjo.barrier.off = true;
      setTimeout(() => Audio.speak('ranger_ok', 'm1'), 500);
      HUD.toast('Permit stamped. The ranger lifts the barrier for you.', 'Ranger', 3.5);
      HUD.toast('From here on we are inside the national park. Look out for musk deer and Himalayan tahr on the cliffs!', DAWA);
    } },
    { label: 'Not yet' },
  ]);
}
function jorsaleLunch() {
  Audio.speak('jorsale_hi', 'f2');
  HUD.modal('Namaste Guest House · Jorsale', `
    <p>A sunny terrace by the river. A big pot of noodle soup is already steaming on the stove.</p>
    <p class="quote">"Eat well! Namche hill is long. Two hours for strong people, three for normal people. Take three."</p>`, [
    { label: state.lunch ? 'Lunch eaten ✓' : 'Thukpa noodle soup <small>Rs 550</small>', disabled: state.lunch, onClick: () => {
      if (!canPay(550)) return; spend(550); state.lunch = true; state.stamina = 100; state.warmth = Math.min(100, state.warmth + 20); state.water = Math.min(100, state.water + 15);
      HUD.toast('Hot thukpa with vegetables and a little chilli. Stamina restored.', 'You', 3.5);
    } },
    { label: 'Ginger lemon honey tea <small>Rs 200</small>', onClick: () => { if (!canPay(200)) return; spend(200); state.warmth = 100; state.water = Math.min(100, state.water + 20); HUD.toast('Hot and sweet. Ginger tea is the classic remedy for the trail.', 'You', 3); } },
    { label: 'Refill water bottle <small>Rs 150</small>', onClick: () => { if (!canPay(150)) return; spend(150); state.water = 100; HUD.toast('Water: 100%.', 'You', 2); } },
    { label: 'Back to the trail', primary: true },
  ]);
}
function talkNima() {
  if (state.talkedNima) { HUD.toast(nimaState.mode === 'arrived' ? 'See you at the lodge! The dal bhat in Namche is good too.' : 'Bistari, bistari! See you in Namche!', 'Nima', 3); return; }
  const fromPema = state.talkedPema;
  Audio.speak('nima_hi', 'm2');
  const intro = fromPema
    ? `<p>You mention Pema, and the young porter's tired face breaks into a grin.</p><p class="quote">"You stayed with my mother? She told you to tell me to eat properly, didn't she? Every time!"</p>`
    : `<p>The young porter in the green cap is catching his breath, his doko resting on the stone platform.</p><p class="quote">"Namaste! I am Nima. My mother has a teahouse in Phakding. Did you stay there? No? Next time!"</p>`;
  HUD.modal('Nima · porter', `${intro}
    <p class="quote">"This load is 45 kilos: gas, rice and beer for a lodge in Namche. Up the hill it feels like 90. But it pays for my sister's school."</p>`, [
    { label: 'Share your chocolate bar with him', primary: true, onClick: () => { state.karma += 2; finishNima('He laughs and pockets half for later. "For the top of the hill!" (+2 karma)'); } },
    { label: 'Offer some of your water <small>−25 water</small>', onClick: () => { state.water = Math.max(0, state.water - 25); state.karma += 1; finishNima('He drinks gratefully. "Dhanyabad, thank you!" (+1 karma)'); } },
    { label: 'Wish him luck', onClick: () => finishNima('"Thank you! See you in Namche!"') },
  ]);
}
function finishNima(msg) {
  Audio.speak('nima_thanks', 'm2');
  state.talkedNima = true; state.obj.nima = true;
  if (!state.stamps.includes("Nima's story")) state.stamps.push("Nima's story");
  HUD.toast(msg, 'Nima', 4.5);
  HUD.toast('Porters like Nima carry everything up these hills. Respect them, tip your own porter well, and never let anyone carry more than is fair.', DAWA, 6);
  nimaState.mode = 'walk';
}
function spinWheels() {
  world.spinWheels();
  once('wheels', () => { state.karma += 1; HUD.toast('+1 karma. Each turn of a prayer wheel sends its mantras out into the world, like reading them all.', 'Karma', 4.5); });
}
function namcheLodge() {
  Audio.speak('namche_hi', 'm1');
  HUD.modal('Yeti Dawn Lodge · Namche Bazaar', `
    <p>A warm dining room with a tall window looking across the valley to the cliffs of Kongde. Trekkers from a dozen countries are playing cards around the stove.</p>
    <p class="muted">Namche prices: everything here came up the hill you just climbed, on a yak or on someone like Nima.</p>`, [
    { label: state.dinner ? 'Dinner eaten ✓' : 'Sherpa stew (shakpa) <small>Rs 800</small>', disabled: state.dinner, onClick: () => {
      if (!canPay(800)) return; spend(800); state.dinner = true; state.stamina = 100; state.warmth = Math.min(100, state.warmth + 20);
      HUD.modal('Shakpa', '<p>A thick stew of hand-torn noodles, potato, radish and greens. Just what your legs needed.</p>', [{ label: 'Delicious', primary: true, onClick: namcheLodge }]);
    } },
    { label: 'Garlic soup <small>Rs 450 · "good for altitude"</small>', onClick: () => { if (!canPay(450)) return; spend(450); state.ams = Math.max(0, state.ams - 0.05); state.warmth = Math.min(100, state.warmth + 15); HUD.toast('Every lodge swears by garlic soup. Mostly it is the warm water and rest that help.', DAWA, 4.5); } },
    { label: 'Sleep here tonight <small>Rs 800</small>', primary: true, onClick: sleepNamche },
    { label: 'Leave' },
  ]);
}

// ---------- days ----------
function fmtTime(m) { const hh = Math.floor((m / 60) % 24), mm = Math.floor(m % 60); return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`; }
function summary(title, place, extra) {
  const goals = OBJ[state.day], done = goals.filter(([k]) => state.obj[k]).length;
  return `<div class="summary">
      <div><b>${fmtTime(state.arrival ?? state.minutes)}</b><span>arrived in ${place}</span></div>
      <div><b>${(state.dist / 1000).toFixed(2)} km</b><span>walked</span></div>
      <div><b>${state.karma}</b><span>karma</span></div>
      <div><b>Rs ${fmtInt(state.spent)}</b><span>spent</span></div>
      <div><b>${Math.round(state.minStamina)}%</b><span>lowest stamina</span></div>
      <div><b>${done}/${goals.length}</b><span>goals</span></div>
    </div>${extra}`;
}
function sleepPhakding() {
  if (!canPay(500)) return;
  spend(500); state.obj.sleep = true;
  const sleepAlt = Math.round(T.toAlt(player.y)), prevSleep = state.sleepAlt;
  state.sleepAlt = sleepAlt;
  HUD.modal('Day 1 complete · Lukla → Phakding', summary('', 'Phakding', `
    <p>🏔️ <b>Climb high, sleep low.</b> You started at ${fmtInt(prevSleep)} m and tonight you sleep at ${fmtInt(sleepAlt)} m.
    Sleeping lower than your highest point helps your body adjust to the altitude.</p>
    <p>${state.dinner ? 'Full of dal bhat, you sleep well.' : 'You skipped dinner. Your legs will remember that tomorrow.'}
    ${state.talkedPema ? "Pema's words about Nima stay with you." : ''}</p>
    <p><b>Tomorrow:</b> Phakding → Namche Bazaar (${fmtInt(NAMCHE_ALT)} m). The national park, the Hillary Bridge, yak trains, and your first real altitude gain.</p>`), [
    { label: 'Wake up for Day 2', primary: true, onClick: () => startDay2(false) },
    { label: 'Restart Day 1', onClick: restart },
  ]);
}
function sleepNamche() {
  if (!canPay(800)) return;
  spend(800); state.obj.namche = true;
  const sleepAlt = Math.round(T.toAlt(player.y)), gain = sleepAlt - state.sleepAlt;
  state.sleepAlt = sleepAlt;
  HUD.modal('Day 2 complete · Phakding → Namche Bazaar', summary('', 'Namche', `
    <p>🏔️ You climbed <b>${fmtInt(gain)} m</b> today and you sleep at ${fmtInt(sleepAlt)} m. That is more than the 500 m a day that is safe above 3,000 m,
    which is why <b>every</b> sensible trek takes a rest day here. Your body makes more red blood cells over the next days.</p>
    <p>${state.obj.everest ? 'You fall asleep thinking about that first view of Everest.' : 'Everest hid in the clouds today. Tomorrow morning, from the hill above Namche, you will get another chance.'}
    ${state.talkedNima ? ' Somewhere below in the lodge kitchen, Nima is finally eating properly.' : ''}</p>
    <p class="muted"><b>Coming in Step 3:</b> an acclimatisation day in Namche: the hike to the Everest View Hotel, the Sherpa museum, the Saturday market, then on to Tengboche monastery.</p>`), [
    { label: 'Wake up in Namche (free roam)', primary: true, onClick: () => {
      state.day = 3; state.minutes = (state.minutes - (state.minutes % 1440)) + 1440 + 6 * 60 + 40;
      state.stamina = 100; state.warmth = 75; state.water = Math.max(state.water, 70); state.ams = 0; state.dinner = false;
      HUD.toast('Good morning from Namche! Rest day. Explore the bowl, spin the prayer wheels, and walk up the hill for a view. Climb high, sleep low.', DAWA, 7);
    } },
    { label: 'Replay Day 2', onClick: () => startDay2(true) },
  ]);
}
function startDay2(fresh) {
  if (fresh) {
    const keep = { money: 15000 - 2000 - 500 - 650, karma: 2, stamps: ['Lukla', 'Khumbu permit', 'Phakding', "Pema's story"], talkedPema: true };
    state = freshState();
  if (!wear.jacket || !wear.hat) { wear.jacket = wear.hat = true; rebuildHero(); } Object.assign(state, keep);
    state.sleepAlt = PHAK_ALT; state.maxAlt = LUKLA_ALT;
    for (const z of karmaZones) z.st = { inside: false };
    for (const w of walkers) w.greeted = false;
    for (const st of standers) st.greeted = false;
    world.monjo.open = false; world.monjo.barrier.off = false;
    state.started = true;
  }
  state.day = 2; state.obj = {}; state.arrival = null; state.once = {};
  applyGuide(); if (solo()) state.money += 3500;
  state.minutes = (Math.floor(state.minutes / 1440) + (fresh ? 1 : 1)) * 1440 + 6 * 60 + 30;
  state.stamina = 100; state.warmth = 75; state.water = Math.max(state.water, 80); state.ams = 0;
  state.dinner = false; state.shower = false; state.lunch = false; state.talkedNima = false;
  state.dist = 0; state.minStamina = 100; state.spent = 0; state.dayStartAlt = PHAK_ALT;
  for (const tr of trains) { tr.s = tr.s0; tr.warned = false; tr.done = false; tr.bumped = false; tr.near = 0; }
  placeNimaAtRest();
  HUD.clearToasts(); HUD.setAMSEffects(0);
  placePlayer(world.day2Spawn.x, world.day2Spawn.z, world.day2Spawn.yaw);
  HUD.initProfile(T.trail.pts, T.toAlt, profileMarks());
  HUD.toast(`Good morning! Today is the big one: from Phakding up to Namche Bazaar, ${fmtInt(NAMCHE_ALT)} m. About 800 metres up, most of it in the last few hours.`, DAWA, 7);
  HUD.toast('We follow the river north: Benkar, then the national park gate at Monjo, Jorsale for lunch, then the Hillary Bridge and the hill.', DAWA, 6.5);
}
function rescue() {
  state.over = true;
  HUD.modal('🚁 Helicopter rescue', `
    <p>Your headache turned into confusion and you could barely walk. ${solo() ? 'A passing guide called' : 'Dawa called'} a rescue helicopter and you were flown down to Lukla.</p>
    <p><b>Acute Mountain Sickness</b> is real and dangerous. You climbed more than 500 m above where you slept, too quickly.
    Climb slowly, drink, take rest days, and <b>descend</b> when symptoms start.</p>
    <p class="muted">Cost of the rescue: about US$ 4,000+. Always have insurance that covers helicopter evacuation.</p>`, [
    { label: state.day === 2 ? 'Try Day 2 again' : 'Try again', primary: true, onClick: () => (state.day === 2 ? startDay2(true) : restart()) },
  ]);
}
// Walked into the river: glacier water at a run, nobody gets out of that. The day starts again.
function swept() {
  state.over = true;
  Audio.splash();
  const river = (T.riverNearestName && T.riverNearestName(player.x, player.z)) || 'Dudh Koshi';
  hero.root.visible = false;
  let left = 5;
  const again = () => { clearInterval(timer); hero.root.visible = true; HUD.closeModal?.(); state.day === 2 ? startDay2(true) : restart(); };
  HUD.modal('🌊 Swept away', `
    <p>You stepped into the ${river}. It is glacier melt, close to freezing, and it moves faster than you can stand.
    The current took you in a second.</p>
    <p>Never go near the water's edge on these rivers. Stay on the trail and cross only on the bridges.</p>
    <p class="muted" id="sweptCount">Starting the day again in ${left}…</p>`, [
    { label: state.day === 2 ? 'Try Day 2 again' : 'Try again', primary: true, onClick: again },
  ]);
  const timer = setInterval(() => {
    left--; const el = document.getElementById('sweptCount');
    if (el) el.textContent = `Starting the day again in ${left}…`;
    if (left <= 0) again();
  }, 1000);
}
function restart() {
  if (state.bike) dismount(true);
  if (state.sitting) { state.sitting.taken = null; state.sitting = null; } hero.sit = false;
  Talk.clearAll(); for (const w of walkers) { w.askQ = null; w.answered = false; w.waitQ = 0; }
  state = freshState();
  for (const z of karmaZones) z.st = { inside: false };
  for (const w of walkers) w.greeted = false;
  for (const st of standers) st.greeted = false;
  world.monjo.open = false; world.monjo.barrier.off = false;
  for (const tr of trains) { tr.s = tr.s0; tr.warned = false; tr.done = false; tr.bumped = false; }
  placeNimaAtRest();
  HUD.clearToasts();
  placePlayer(world.spawn.x, world.spawn.z, world.spawn.yaw);
  state.started = true;
  HUD.setAMSEffects(0);
  HUD.initProfile(T.trail.pts, T.toAlt, profileMarks());
  intro();
}
function toggleSound() {
  Audio.setMuted(!Audio.isMuted());
  syncSoundButtons();
  if (state.started) HUD.toast(Audio.isMuted() ? 'Sound off (M to turn it back on).' : 'Sound on.', 'You', 1.6);
}
function toggleMusic() {
  Audio.setMusicOn(!Audio.isMusicOn());
  syncSoundButtons(); document.getElementById('ldMusic')?.classList.toggle('off', !Audio.isMusicOn());
  if (state.started) HUD.toast(Audio.isMusicOn() ? 'Music on.' : 'Music off (N to turn it back on).', 'You', 1.6);
}
for (const id of ['musBtn', 'musHud']) document.getElementById(id)?.addEventListener('click', (e) => { e.stopPropagation(); toggleMusic(); e.currentTarget.blur(); });
function syncSoundButtons() {
  const set = (id, t) => { const b = document.getElementById(id); if (b) b.textContent = t; };
  set('musBtn', Audio.isMusicOn() ? '🎵 Music on' : '🎵 Music off'); set('musHud', Audio.isMusicOn() ? '🎵 On' : '🎵 Off'); set('sndBtn', Audio.isMuted() ? '🔇 Sound off' : '🔊 Sound on'); set('sndHud', Audio.isMuted() ? '🔇 Off' : '🔊 On'); }
for (const id of ['sndBtn', 'sndHud']) document.getElementById(id)?.addEventListener('click', (e) => { e.stopPropagation(); toggleSound(); e.currentTarget.blur(); });
document.getElementById('fsHud')?.addEventListener('click', (e) => { e.stopPropagation(); Menu.toggleFullscreen(); e.currentTarget.blur(); });
syncSoundButtons();

// ---------- settings panel (right side) ----------
const $s = (q) => document.querySelectorAll(`#settings ${q}`);
function applySettings() {
  if (S.quality !== 'auto') setQuality(+S.quality);
  sky.weatherMode = S.weather;
  document.body.classList.toggle('nobubbles', !S.bubbles);
  document.body.classList.toggle('nohints', !S.hints);
}
function syncSettings() {
  const cur = { clickLook: S.clickLook ? '1' : '0', music: Audio.isMusicOn() ? '1' : '0', sound: Audio.isMuted() ? '0' : '1', weather: S.weather, clock: String(S.clock),
    quality: String(S.quality), invert: S.invert ? '1' : '0', bubbles: S.bubbles ? '1' : '0', hints: S.hints ? '1' : '0' };
  const h = ((state.minutes / 60) % 24);
  for (const seg of $s('.seg')) {
    const k = seg.dataset.set;
    for (const b of seg.children) {
      b.classList.toggle('on', k === 'hour' ? Math.abs(+b.dataset.v - h) < 0.75 : b.dataset.v === cur[k]);
    }
  }
  const v = Audio.getVolumes();
  for (const r of $s('input[data-vol]')) r.value = v[r.dataset.vol];
  $s('input[data-set="sens"]')[0].value = S.sens;
}
function openSettings(on) {
  settingsOpen = on;
  document.getElementById('settings').classList.toggle('hidden', !on);
  if (on) { if (document.pointerLockElement) document.exitPointerLock(); setFreeLook(false); drag = null; for (const k in keys) keys[k] = false; syncSettings(); }
}
document.getElementById('setBtn').addEventListener('click', (e) => { e.stopPropagation(); e.currentTarget.blur(); openSettings(true); });
document.getElementById('setClose').addEventListener('click', () => openSettings(false));
document.getElementById('setFs').addEventListener('click', () => Menu.toggleFullscreen());
document.getElementById('settings').addEventListener('click', (e) => {
  const b = e.target.closest('.seg button'); if (!b) return;
  const k = b.parentElement.dataset.set, v = b.dataset.v;
  if (k === 'music') { if ((v === '1') !== Audio.isMusicOn()) toggleMusic(); }
  else if (k === 'sound') { if ((v === '0') !== Audio.isMuted()) toggleSound(); }
  else if (k === 'hour') { state.minutes = Math.floor(state.minutes / 1440) * 1440 + +v * 60; }
  else if (k === 'weather') S.weather = v;
  else if (k === 'clock') S.clock = +v;
  else if (k === 'quality') { S.quality = v === 'auto' ? 'auto' : +v; if (v === 'auto') setQuality(2); }
  else if (k === 'invert') S.invert = v === '1';
  else if (k === 'clickLook') { S.clickLook = v === '1'; if (!S.clickLook) { setFreeLook(false); if (document.pointerLockElement) document.exitPointerLock(); } }
  else if (k === 'bubbles') S.bubbles = v === '1';
  else if (k === 'hints') S.hints = v === '1';
  saveS(); applySettings(); syncSettings();
});
document.getElementById('settings').addEventListener('input', (e) => {
  const r = e.target;
  if (r.dataset.vol) Audio.setVolume(r.dataset.vol, +r.value);
  if (r.dataset.set === 'sens') { S.sens = +r.value; saveS(); }
});
document.getElementById('setReset').addEventListener('click', () => {
  Object.assign(S, SET_DEF); saveS();
  for (const k of ['music', 'sfx', 'voice', 'amb']) Audio.setVolume(k, 1);
  setQuality(2); applySettings(); syncSettings();
});
applySettings();

// ---------- map ----------
function mapPlaces() {
  const at = (s) => T.trailAt(s);
  const P = (s, label, goal) => { const p = at(s); return { x: p.x, z: p.z, label, goal }; };
  const L = T.trail.length, d1 = state.day <= 1;
  return [P(0, 'Lukla'), P(T.trail.marks.phakding, 'Phakding', d1), P(T.FEAT.benkar ?? T.trail.roles.benkar.s0, 'Benkar'), P(T.FEAT.monjo, 'Monjo'),
    P(T.FEAT.jorsale, 'Jorsale'), P(T.FEAT.hillary, 'Hillary Bridge'), P(T.FEAT.view, 'Everest view'), P(L, 'Namche Bazaar', !d1)];
}
MiniMap.initMap(T.trail.pts, T.RIVERS, mapPlaces());
const miniC = document.getElementById('miniMap'), bigC = document.getElementById('bigMap');
let mapT = 0, bigT = 0, placesDay = -1, placesList = null;
function drawMaps(dt = 1) {
  mapT -= dt; bigT -= dt;
  if (placesDay !== state.day) { placesDay = state.day; placesList = mapPlaces(); bigT = 0; }
  const done = clamp(player.s / T.trail.length, 0, 1);
  if (mapT <= 0 && !state.photo) { mapT = 1 / 20; MiniMap.drawMini(miniC, player.x, player.z, player.yaw, cam.yaw, done, placesList); }
  if (mapOpen && bigT <= 0) { bigT = 0.5; MiniMap.drawBig(bigC, player.x, player.z, player.yaw, done); }
}
function openMap(on) {
  mapOpen = on;
  document.getElementById('mapView').classList.toggle('hidden', !on);
  if (on) { if (document.pointerLockElement) document.exitPointerLock(); setFreeLook(false); drag = null; for (const k in keys) keys[k] = false; hudT = 0; bigT = 0; MiniMap.resetSize(bigC); requestAnimationFrame(() => drawMaps(0)); }
}
document.getElementById('miniWrap').addEventListener('click', (e) => { e.stopPropagation(); e.currentTarget.blur(); openMap(true); });
document.getElementById('mapBtn').addEventListener('click', (e) => { e.stopPropagation(); e.currentTarget.blur(); openMap(true); });
document.getElementById('mapClose').addEventListener('click', () => openMap(false));
document.getElementById('mapView').addEventListener('click', (e) => { if (e.target.id === 'mapView') openMap(false); });

// ---------- the bag: trekking poles, headlamp and what you carry ----------
function applyPoles() {
  hero.poles = !!state.poles;
  for (const A of hero.arms) if (A.pole) A.pole.visible = hero.poles;
}
function baseHat() { return heroLookRaw(Menu.choice).hat; }
function hasHat() { return !!baseHat(); }
function hatName() { return { beanie: 'Woolly hat', sun: 'Sun hat', cap: 'Cap' }[baseHat()] || 'Hat'; }
function toggleLamp() { state.headlamp = !state.headlamp; HUD.toast(state.headlamp ? 'Headlamp on.' : 'Headlamp off.', 'You', 1.6); }
function openBag() {
  if (!state.started || HUD.isModalOpen() || uiOpen()) return;
  if (document.pointerLockElement) document.exitPointerLock(); setFreeLook(false);
  const item = (id, ic, name, sub, on, use = true) => `<button class="bagitem ${use ? 'use' : ''} ${on ? 'on' : ''}" ${use ? `data-bag="${id}"` : 'disabled'}><span class="ic">${ic}</span><span><b>${name}</b><small>${sub}</small></span></button>`;
  const html = `<p class="muted">Click an item to use it or put it away.</p><div class="bag">
    ${item('poles', '🦯', state.poles ? 'Trekking poles · in your hands' : 'Trekking poles', state.poles ? 'They take weight off your legs on the steep steps. Click to put them away.' : 'Take them out for the climbs: steps cost less stamina.', state.poles)}
    ${item('jacket', '🧥', wear.jacket ? `${GEAR_FX[Menu.choice.gear].name} · wearing it` : `${GEAR_FX[Menu.choice.gear].name} · in the bag`, wear.jacket ? 'Too hot on the climb? Click to take it off and pack it.' : 'Cold, cloudy or getting dark? Click to put it back on.', wear.jacket)}
    ${item('hat', '🧢', hatName() + (wear.hat ? ' · wearing it' : ' · in the bag'), wear.hat ? 'Click to take it off.' : 'Click to put it back on. Your head loses heat fast up here.', wear.hat, hasHat())}
    ${item('lamp', '🔦', state.headlamp ? 'Headlamp · on' : 'Headlamp', 'For the forest at dusk and the walk after dark (L).', state.headlamp)}
    ${item('water', '🧴', `Water bottle · ${Math.round(state.water)}%`, state.water > 5 ? 'Drink a few sips.' : 'Empty. Fill it at a village tap.', false, state.water > 5)}
    ${item('', '🪪', state.obj?.permit || state.day > 1 ? 'Permits' : 'TIMS card', 'Show them at the Monjo checkpoint.', false, false)}
    ${item('', '💵', `Rupees · Rs ${fmtInt(state.money)}`, 'For tea, dal bhat and the lodge.', false, false)}
    ${item('', '🎒', 'Your pack', `It weighs ${state.pack} kg.`, false, false)}
  </div>`;
  HUD.modal('Your bag', html, [{ label: 'Close', primary: true }]);
  document.querySelectorAll('[data-bag]').forEach((b) => b.addEventListener('click', () => {
    const id = b.dataset.bag;
    if (id === 'poles') { state.poles = !state.poles; applyPoles(); HUD.toast(state.poles ? 'You take your trekking poles out of the bag.' : 'You strap the poles back on your bag.', 'You', 2.2); }
    if (id === 'jacket') { wear.jacket = !wear.jacket; rebuildHero(); HUD.toast(wear.jacket ? 'You pull your jacket back on. Warmer already.' : 'You take off your jacket and pack it. Cooler for the climb, but you will feel the cold in cloud and at night.', 'You', 3); }
    if (id === 'hat') { wear.hat = !wear.hat; rebuildHero(); HUD.toast(wear.hat ? 'Hat back on.' : 'Hat off and in the bag.', 'You', 2); }
    if (id === 'lamp') toggleLamp();
    if (id === 'water') { const sip = Math.min(state.water, 25); state.water -= sip; state.stamina = Math.min(100, state.stamina + sip * 0.4); HUD.toast('A few cold sips. Better.', 'You', 2); }
    HUD.closeModal(); openBag();
  }));
}
document.getElementById('bagBtn').addEventListener('click', (e) => { e.stopPropagation(); e.currentTarget.blur(); openBag(); });
document.getElementById('prompt').addEventListener('click', (e) => { e.stopPropagation(); e.currentTarget.blur(); if (canLook()) interact(); });

// ---------- touch: a stick on the left to walk, drag anywhere else to look ----------
const isTouch = matchMedia('(pointer: coarse)').matches || navigator.maxTouchPoints > 0 && !matchMedia('(pointer: fine)').matches;
const stick = { on: false, x: 0, y: 0, id: null, run: false };
if (isTouch) document.body.classList.add('touch');
{
  const joy = document.getElementById('joy'), knob = document.getElementById('joyKnob');
  const move = (e) => {
    const r = joy.getBoundingClientRect(), cx = r.left + r.width / 2, cy = r.top + r.height / 2, R = r.width / 2;
    let dx = (e.clientX - cx) / R, dy = (e.clientY - cy) / R; const m = Math.hypot(dx, dy);
    if (m > 1) { dx /= m; dy /= m; }
    stick.x = dx; stick.y = dy; knob.style.transform = `translate(${dx * R * 0.6}px, ${dy * R * 0.6}px)`;
  };
  joy.addEventListener('pointerdown', (e) => { stick.on = true; stick.id = e.pointerId; try { joy.setPointerCapture(e.pointerId); } catch (err) { /* synthetic pointer */ } move(e); e.preventDefault(); });
  joy.addEventListener('pointermove', (e) => { if (stick.on && e.pointerId === stick.id) move(e); });
  const end = (e) => { if (e.pointerId !== stick.id) return; stick.on = false; stick.x = stick.y = 0; knob.style.transform = ''; };
  joy.addEventListener('pointerup', end); joy.addEventListener('pointercancel', end);
  const run = document.getElementById('tRun');
  run.addEventListener('pointerdown', (e) => { e.preventDefault(); stick.run = !stick.run; run.classList.toggle('on', stick.run); });
  document.getElementById('tLamp').addEventListener('pointerdown', (e) => { e.preventDefault(); if (state.started) toggleLamp(); });
}
function togglePhoto() { state.photo = !state.photo; HUD.show('hud', !state.photo); HUD.show('photoHint', state.photo); }
function showHelp() {
  HUD.modal('How to trek', `
    <ul class="help">
      <li><kbd>W</kbd><kbd>S</kbd> walk · <kbd>A</kbd><kbd>D</kbd> turn · <kbd>Shift</kbd> run (uses stamina) · click the game for mouse look (Esc frees the cursor) · scroll to zoom</li>
      <li><kbd>E</kbd> interact · <kbd>L</kbd> headlamp · <kbd>P</kbd> photo mode · <kbd>H</kbd> this help</li>
      <li><b>Stamina</b> drains when you climb or run and comes back when you rest. <b>Water</b> drains slowly, so refill at taps and teahouses.
      <b>Warmth</b> drops at night and in cloud.</li>
      <li><b>Your gear:</b> ${gearHelp()}</li>
      <li><b>Altitude:</b> above 3,000 m, being more than 500 m above where you last slept causes AMS. It grows faster if you rush or run. Climb high, sleep low.</li>
      <li><b>Trail culture:</b> walk with chortens, stupas and mani walls on your <b>right</b>. Give way to porters, and when yaks come, step to the <b>uphill</b> side.</li>
    </ul>`, [{ label: 'Got it', primary: true }]);
}
function intro() {
  applyGuide();
  if (solo()) {
    state.money += 3500; // the guide's daily wage stays in your pocket
    HUD.toast(`Welcome to Lukla, ${fmtInt(LUKLA_ALT)} m. You are trekking on your own, so you have Rs 3,500 more to spend. Today is gentle: down through the forest to Phakding by the river.`, DAWA, 7);
  } else
  HUD.toast(`Namaste! I am Dawa, your guide. Welcome to Lukla, ${fmtInt(LUKLA_ALT)} m. Today is gentle: down through the forest to Phakding by the river.`, DAWA, 7);
  HUD.toast('Have breakfast at the lodge first (press E at the door), then follow the stone trail north through the gate.', DAWA, 6.5);
}

// ---------- HUD ----------
function profileMarks() {
  const at = (s) => T.trailAt(s).y;
  return [
    { s: 0, y: at(0), label: `Lukla ${fmtInt(LUKLA_ALT)}`, align: 'left', top: true },
    { s: T.trail.marks.phakding, y: at(T.trail.marks.phakding), label: 'Phakding' },
    { s: T.FEAT.monjo, y: at(T.FEAT.monjo), label: 'Monjo' },
    { s: T.FEAT.hillary, y: at(T.FEAT.hillary), label: 'Hillary Br.' },
    { s: T.FEAT.view, y: at(T.FEAT.view), label: 'View' },
    { s: T.trail.length, y: at(T.trail.length), label: `Namche ${fmtInt(NAMCHE_ALT)}`, align: 'right', top: true },
  ];
}
HUD.initProfile(T.trail.pts, T.toAlt, profileMarks());
let hudT = 0;
let stampCount = -1;
function updateHUD(dt, env) {
  HUD.updateToast(dt);
  if (stampCount >= 0 && state.stamps.length > stampCount) Audio.stamp();
  stampCount = state.stamps.length;
  hudT -= dt; if (hudT > 0) return; hudT = 0.1;
  HUD.setText('clock', fmtTime(state.minutes % 1440)); HUD.setText('clock2', fmtTime(state.minutes % 1440));
  HUD.setText('dayLabel', `Day ${state.day}`);
  HUD.setText('route', state.day <= 2 ? ROUTE[state.day] : 'Namche Bazaar · rest day');
  HUD.setText('weather', env.weather);
  HUD.setText('alt', fmtInt(T.toAlt(player.y)) + ' m');
  const ams = state.ams < 0.25 ? 'None' : state.ams < 0.5 ? 'Mild headache' : state.ams < 0.8 ? 'Moderate. Descend!' : 'SEVERE';
  HUD.setText('ams', ams);
  HUD.setText('acclim', `slept at ${fmtInt(state.sleepAlt)} m`);
  HUD.setBar('barStamina', state.stamina); HUD.setBar('barWater', state.water); HUD.setBar('barWarmth', state.warmth, 30);
  HUD.setText('money', `Rs ${fmtInt(state.money)}`);
  HUD.setText('karma', String(state.karma));
  HUD.setText('pack', `${state.pack} kg`);
  HUD.setText('gearName', gearFx().name);
  HUD.renderStamps(state.stamps);
  HUD.renderObjectives((OBJ[Math.min(state.day, 2)]).map(([k, t]) => ({ text: t, done: !!state.obj[k] })));
  HUD.drawProfile(player.s, T.trailAt(player.s).y);
}

// ---------- camera ----------
const tmpV = new THREE.Vector3();
function updateCamera(dt) {
  // follow camera: trails a little behind, swings round behind the walker after a moment, leads the view ahead
  const mv = Math.hypot(player.vx || 0, player.vz || 0);
  cam.idle = drag || locked() ? 0 : (cam.idle || 0) + dt;
  if (locked() && !canLook()) { if (freeLook) setFreeLook(false); else document.exitPointerLock(); } // free the cursor for buttons
  if (mv > 0.6 && player.fwd && cam.idle > 1.2) {
    const behind = player.yaw + Math.PI;
    let d = behind - cam.yaw; d = Math.atan2(Math.sin(d), Math.cos(d));
    cam.yaw += d * (1 - Math.exp(-dt * 1.4 * Math.min(1, (cam.idle - 1.2) / 1.5)));
  }
  const lead = 0.45;
  tmpV.set(player.x + (player.vx || 0) * lead, player.y + 1.55, player.z + (player.vz || 0) * lead);
  cam.target.x = lerp(cam.target.x, tmpV.x, 1 - Math.exp(-dt * 6));
  cam.target.z = lerp(cam.target.z, tmpV.z, 1 - Math.exp(-dt * 6));
  cam.target.y = lerp(cam.target.y, tmpV.y, 1 - Math.exp(-dt * 4)); // soak up the step bounce
  const cp = Math.cos(cam.pitch);
  const px = cam.target.x + Math.sin(cam.yaw) * cp * cam.dist;
  const pz = cam.target.z + Math.cos(cam.yaw) * cp * cam.dist;
  let py = cam.target.y + Math.sin(cam.pitch) * cam.dist;
  py = Math.max(py, T.getHeight(px, pz) + 1.2);
  cam.y = cam.y === undefined ? py : lerp(cam.y, py, 1 - Math.exp(-dt * 8));
  camera.position.set(px, Math.max(cam.y, T.getHeight(px, pz) + 1.0), pz);
  camera.lookAt(cam.target);
  // a touch of FOV widening when running sells the speed
  const fov = 56 + (player.running ? 4 : 0);
  if (Math.abs(camera.fov - fov) > 0.01) { camera.fov = lerp(camera.fov, fov, 1 - Math.exp(-dt * 3)); camera.updateProjectionMatrix(); }
}

// ---------- title screen: slow camera over the valley, time-of-day previews ----------
function vantage(route) {
  if (route === 'day2') {
    const N = T.NAMCHE, ny = T.getHeight(N.x, N.z);
    const a = T.trailAt(T.trail.length - 150);
    const dx = N.x - a.x, dz = N.z - a.z, l = Math.hypot(dx, dz) || 1;
    return { pos: new THREE.Vector3(a.x - (dx / l) * 60 - (dz / l) * 70, a.y + 45, a.z - (dz / l) * 60 + (dx / l) * 70), look: new THREE.Vector3(N.x, ny + 25, N.z) };
  }
  const p0 = T.trailAt(0), p1 = T.trailAt(700);
  const dx = p1.x - p0.x, dz = p1.z - p0.z, l = Math.hypot(dx, dz) || 1;
  return { pos: new THREE.Vector3(p0.x - (dx / l) * 40, p0.y + 26, p0.z - (dz / l) * 40),
    look: new THREE.Vector3(p0.x + (dx / l) * 500, p0.y + 40, p0.z + (dz / l) * 500) };
}
let previewHour = Menu.TIMES[0].hour;
function menuCamera(t) {
  const v = vantage(Menu.choice.route);
  const a = Math.sin(t * 0.045) * 0.22;
  const ox = v.pos.x - v.look.x, oz = v.pos.z - v.look.z;
  const x = v.look.x + ox * Math.cos(a) - oz * Math.sin(a), z = v.look.z + ox * Math.sin(a) + oz * Math.cos(a);
  camera.position.set(x, Math.max(v.pos.y + Math.sin(t * 0.07) * 3, T.getHeight(x, z) + 4), z);
  camera.lookAt(v.look);
  return v;
}
let thumbsFor = null;
function renderTimeThumbs() {
  if (thumbsFor === Menu.choice.route || !Menu.titleVisible()) return;
  thumbsFor = Menu.choice.route;
  const c = document.createElement('canvas'); c.width = 320; c.height = 200;
  const g = c.getContext('2d');
  for (const t of Menu.TIMES) {
    const v = menuCamera(0);
    const e = sky.update(t.hour, 0.016, camera, v.look);
    world.update(clock, 0.016, e, v.look);
    grass.update(v.look);
    renderer.render(scene, camera);
    const W = renderer.domElement.width, H = renderer.domElement.height;
    const sw = Math.min(W, H * 1.6), sh = sw / 1.6;
    g.drawImage(renderer.domElement, (W - sw) / 2, (H - sh) / 2, sw, sh, 0, 0, 320, 200);
    Menu.setThumb(`time-${t.id}`, c.toDataURL('image/jpeg', 0.85));
  }
}
Menu.onTimeHover((h) => { previewHour = h; });
Menu.onChoiceChange((kind) => {
  if (kind === 'gear') renderPortraits('who');
  else if (kind === 'who') renderPortraits('gear');
  else if (kind === 'next' && menuReady) renderTimeThumbs();
});
let menuReady = false;

// ---------- loop ----------
let last = performance.now(), clock = 0;
let env = { night: 0, cloud: 0, sunUp: 1, weather: 'Clear' };
function frame(now) {
  const dt = Math.min(0.05, (now - last) / 1000); last = now; clock += dt;
  const active = state.started && !HUD.isModalOpen() && !state.over && !uiOpen();
  if (active) {
    state.minutes += dt * TIME_SCALE * S.clock;
    updatePlayer(dt, env);
    updateDawa(dt);
    updateKarma();
    checkEvents(env);
  }
  const live = state.started && !HUD.isModalOpen() && !uiOpen() ? dt : 0;
  updateWalkers(live);
  updateTrains(live, clock);
  updateDogs(live, clock);
  updateFarm(live, clock);
  updateNima(live);
  animatePerson(pema, 0, dt);
  pema.root.rotation.y = lerpAngle(pema.root.rotation.y,
    Math.hypot(player.x - pema.root.position.x, player.z - pema.root.position.z) < 12
      ? Math.atan2(player.x - pema.root.position.x, player.z - pema.root.position.z) : world.pemaSpot.yaw, 1 - Math.exp(-dt * 3));
  updateSeats();
  updateBikes();
  updatePrompt();
  if (!state.bike && (hero.poles !== !!state.poles || hero.arms[0].pole?.visible !== !!state.poles)) applyPoles();
  if (state.started) drawMaps(dt);
  if (state.started && !wear.jacket && state.warmth < 35) once('jacketCold', () => HUD.toast('You are getting cold. Your jacket is in the bag: press B to put it back on.', 'You', 5));
  if (state.started && !state.poles && player.climb > 0.35 && !state.sitting) once('polesTip', () => HUD.toast('Steep steps ahead. Your trekking poles are in your bag: press B or click 🎒 Bag to take them out.', 'You', 5));
  env = sky.update((state.minutes / 60) % 24, dt, camera, hero.root.position);
  shared.time.value = clock;
  shared.wind.value = 0.8 + env.cloud * 0.8;
  world.update(clock, dt, env, hero.root.position);
  water.update(dt);
  grass.update(hero.root.position);
  if (state.started) updateCamera(dt);
  else { state.minutes = previewHour * 60; menuCamera(clock); }
  if (state.started) updateHUD(dt, env);
  if (state.started) watchFrameRate(dt);
  updateSound(dt, env);
  Talk.updateBubbles(dt, state.photo || HUD.isModalOpen() || !state.started);
  composer.render(dt);
  requestAnimationFrame(frame);
}

// ---------- sound ----------
let riverT = 0, riverInfo = null;
function nearestRiverPoint(x, z) { // follow the distance field down to the nearest bank
  const d = T.riverDist(x, z);
  if (!(d < 400)) return null;
  const e = 2, gx = T.riverDist(x + e, z) - T.riverDist(x - e, z), gz = T.riverDist(x, z + e) - T.riverDist(x, z - e), l = Math.hypot(gx, gz) || 1;
  const px = x - (gx / l) * d, pz = z - (gz / l) * d;
  return { x: px, z: pz, y: T.riverYAt(px, pz) + 1, d, w: T.riverWAt(px, pz) };
}
let moodT = 0;
const VILLAGES = [T.LUKLA, T.PHAKDING, T.BENKAR, T.MONJO, T.JORSALE, T.NAMCHE].filter(Boolean);
function updateSound(dt, env) {
  if (!Audio.ready()) return;
  moodT -= dt;
  if (moodT < 0) {
    moodT = 1;
    const inVillage = VILLAGES.some((v) => Math.hypot(v.x - player.x, v.z - player.z) < (v === T.NAMCHE ? 200 : 110));
    Music.setMood(!state.started ? (Menu.loadingVisible() ? 'loading' : 'menu') : (env.night || 0) > 0.6 ? 'night' : inVillage ? 'village' : 'trail');
  }
  const at = state.started ? player : { x: camera.position.x, y: camera.position.y, z: camera.position.z };
  riverT -= dt;
  if (riverT < 0) { riverT = 0.25; riverInfo = nearestRiverPoint(at.x, at.z); }
  const alt = T.toAlt(state.started ? player.y : T.getHeight(at.x, at.z));
  Audio.update(dt, {
    cam: camera, alt, night: env.night || 0, cloud: env.cloud || 0, river: riverInfo,
    onBridge: state.started && !!T.bridgeAt(player.x, player.z, player.y),
    forest: alt < 3800 ? clamp(T.forestDensity(at.x, at.z) * 1.6, 0, 1) : 0,
  });
}
HUD.onToastShow((t) => { if (t.who === 'Karma') Audio.templeBell(); else Audio.pop(); });

function gearHelp() {
  return {
    down: 'the <b>down jacket</b> keeps you warmest at night and up high, but the 12 kg pack is heavier, and on sunny climbs you sweat and get thirsty.',
    shell: 'the <b>rain shell</b> keeps cloud and drizzle out and holds warmth well. The pack is 11 kg.',
    fleece: 'the <b>fleece</b> and small 6 kg daypack make climbing and running easier, but you get cold fast in cloud and at night.',
  }[Menu.choice.gear];
}
function begin(day2, hour = null) {
  portraits.dispose();
  rebuildHero();
  HUD.show('hud', true);
  state.started = true;
  if (day2) startDay2(true); else intro();
  if (hour != null) state.minutes = Math.floor(state.minutes / 1440) * 1440 + Math.round(hour * 60);
  state.pack = gearFx().pack;
}
await step('Ready', 100);
menuReady = true;
renderTimeThumbs();
Menu.markLoaded();
Menu.whenStart((c) => begin(c.route === 'day2', c.hour));
requestAnimationFrame(frame);

// Debug hook for testing in the console.
window.__himal = { stick: () => stick, bikes, mountBike, dismount, colliders, interactables, walkers, standers, dogs, cows, hens, Audio, Music, Talk,
  gfx: { get quality() { return quality; }, set: setQuality }, hero: () => hero, dawa: () => dawa, pose: (p) => poseBody(p.sb, p),
  menu: Menu.choice, body: (dt, env, moving) => updateBody(dt, env, moving),
  state: () => state, player, T, world, camera, cam, renderer, scene,
  teleport: (s, side = 0) => { const p = T.trailAt(s); placePlayer(p.x - p.dz * side, p.z + p.dx * side, Math.atan2(p.dx, p.dz)); },
  hour: (h) => { state.minutes = Math.floor(state.minutes / 1440) * 1440 + h * 60; },
  day2: () => { for (const id of ['setup', 'title', 'topbar']) document.getElementById(id).classList.add('hidden'); begin(true); },
};
