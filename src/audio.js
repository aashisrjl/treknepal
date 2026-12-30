// Sound: everything but the voices is synthesised here with Web Audio (no sound files to download):
// the river, wind, birds and crickets, footsteps on stone, grass and bridge planks, yak bells, bridge creaks,
// prayer bells, coins and stamps. People's Nepali voices are pre-recorded clips in assets/voice (tools/make_voices.py).
import { assetURL } from './assets.js';

let ctx = null, master, amb, sfx, voiceBus, noiseBuf, musicBus, musicDuck;
let musicOn = localStorage.getItem('himal.music') !== '0';
const buildHooks = [];
let muted = localStorage.getItem('himal.muted') === '1';
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const rnd = (a, b) => a + Math.random() * (b - a);

const vol = Object.assign({ music: 1, sfx: 1, voice: 1, amb: 1 }, JSON.parse(localStorage.getItem('himal.vol') || '{}'));
export const getVolumes = () => ({ ...vol });
export function setVolume(k, v) {
  vol[k] = v; localStorage.setItem('himal.vol', JSON.stringify(vol));
  if (!ctx) return;
  const t = ctx.currentTime;
  if (k === 'music') musicBus.gain.setTargetAtTime(musicOn ? 0.55 * v : 0, t, 0.1);
  if (k === 'sfx') sfx.gain.setTargetAtTime(0.7 * v, t, 0.05);
  if (k === 'voice') voiceBus.gain.setTargetAtTime(1.0 * v, t, 0.05);
  if (k === 'amb') amb.gain.setTargetAtTime(0.8 * v, t, 0.1);
}
export const isMuted = () => muted;
export function setMuted(m) {
  muted = m; localStorage.setItem('himal.muted', m ? '1' : '0');
  if (master) master.gain.setTargetAtTime(m ? 0 : 0.9, ctx.currentTime, 0.1);
}
export const ready = () => !!ctx && ctx.state === 'running';
// ---- for the music (music.js) ----
export const getCtx = () => ctx;
export const getMusicBus = () => musicBus;
export const getNoise = () => noiseBuf;
export function onBuild(f) { if (ctx) f(ctx); else buildHooks.push(f); }
export const isMusicOn = () => musicOn;
export function setMusicOn(on) {
  musicOn = on; localStorage.setItem('himal.music', on ? '1' : '0');
  if (musicBus) musicBus.gain.setTargetAtTime(on ? 0.55 * vol.music : 0, ctx.currentTime, 0.4);
}
// music steps back while someone is talking
function duck(sec) {
  if (!musicDuck) return;
  const t = ctx.currentTime, g = musicDuck.gain;
  g.cancelScheduledValues(t); g.setTargetAtTime(0.45, t, 0.15); g.setTargetAtTime(1, t + sec, 0.6);
}

// Browsers only allow sound after the player clicks or presses a key.
function unlock() {
  if (!ctx) build();
  if (ctx.state !== 'running') ctx.resume();
}
addEventListener('pointerdown', unlock, { capture: true });
addEventListener('keydown', unlock, { capture: true });
document.addEventListener('visibilitychange', () => { if (!ctx) return; document.hidden ? ctx.suspend() : ctx.resume(); });

function build() {
  ctx = new (window.AudioContext || window.webkitAudioContext)();
  master = ctx.createGain(); master.gain.value = muted ? 0 : 0.9;
  const comp = ctx.createDynamicsCompressor(); comp.threshold.value = -14; comp.ratio.value = 4;
  master.connect(comp).connect(ctx.destination);
  amb = gainTo(master, 0.8 * vol.amb); sfx = gainTo(master, 0.7 * vol.sfx); voiceBus = gainTo(master, 1.0 * vol.voice);
  musicDuck = gainTo(master, 1); musicBus = gainTo(musicDuck, musicOn ? 0.55 * vol.music : 0);
  noiseBuf = ctx.createBuffer(1, ctx.sampleRate * 4, ctx.sampleRate);
  const d = noiseBuf.getChannelData(0);
  for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  buildRiver(); buildWind(); buildCrickets();
  for (const f of buildHooks) f(ctx);
}
function gainTo(dest, v) { const g = ctx.createGain(); g.gain.value = v; g.connect(dest); return g; }
function noise() { const s = ctx.createBufferSource(); s.buffer = noiseBuf; s.loop = true; s.loopStart = Math.random() * 3; s.start(0, Math.random() * 3); return s; }
function filt(type, f, q = 1) { const b = ctx.createBiquadFilter(); b.type = type; b.frequency.value = f; b.Q.value = q; return b; }
function panner(x, y, z, ref = 3, roll = 1.1) {
  const p = ctx.createPanner();
  p.panningModel = 'HRTF'; p.distanceModel = 'inverse'; p.refDistance = ref; p.rolloffFactor = roll; p.maxDistance = 400;
  setPos(p, x, y, z); return p;
}
function setPos(p, x, y, z) {
  if (p.positionX) { const t = ctx.currentTime; p.positionX.setTargetAtTime(x, t, 0.05); p.positionY.setTargetAtTime(y, t, 0.05); p.positionZ.setTargetAtTime(z, t, 0.05); }
  else p.setPosition(x, y, z);
}

// ---------- the river: a deep roar plus a brighter churn, placed at the nearest bank ----------
let river;
function buildRiver() {
  const out = ctx.createGain(); out.gain.value = 0;
  const pan = panner(0, 0, 0, 14, 0.9); out.connect(pan).connect(amb);
  const roar = noise(), r1 = filt('lowpass', 420, 0.5), r2 = filt('peaking', 180, 1); r2.gain.value = 6;
  roar.connect(r1).connect(r2).connect(out);
  const churn = noise(), c1 = filt('bandpass', 1600, 0.6), cg = ctx.createGain(); cg.gain.value = 0.35;
  churn.connect(c1).connect(cg).connect(out);
  const lfo = ctx.createOscillator(), lg = ctx.createGain(); lfo.frequency.value = 0.31; lg.gain.value = 0.12; lfo.connect(lg).connect(cg.gain); lfo.start();
  river = { out, pan };
}
// ---------- wind: stronger up high, in cloud, with gusts ----------
let wind;
function buildWind() {
  const src = noise(), bp = filt('bandpass', 500, 0.7), g = ctx.createGain(); g.gain.value = 0;
  const hp = filt('highpass', 120);
  src.connect(hp).connect(bp).connect(g).connect(amb);
  wind = { bp, g, gust: 0, gustT: 0 };
}
// ---------- crickets at night ----------
let crickets;
function buildCrickets() {
  const o = ctx.createOscillator(); o.frequency.value = 4400; o.type = 'sine';
  const am = ctx.createGain(); am.gain.value = 0;
  const lfo = ctx.createOscillator(); lfo.type = 'square'; lfo.frequency.value = 28;
  const lg = ctx.createGain(); lg.gain.value = 0.5; lfo.connect(lg).connect(am.gain);
  const env = ctx.createGain(); env.gain.value = 0;
  o.connect(am).connect(env).connect(amb); o.start(); lfo.start();
  const slow = ctx.createOscillator(), sg = ctx.createGain(); slow.frequency.value = 0.7; sg.gain.value = 0.5; slow.connect(sg).connect(am.gain); slow.start();
  crickets = env;
}

// ---------- one-shot sounds ----------
function env(g, t, a, peak, dec) { g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(peak, t + a); g.gain.exponentialRampToValueAtTime(0.0001, t + a + dec); }
function chirp(t, pan) {
  const o = ctx.createOscillator(), g = ctx.createGain(), p = ctx.createStereoPanner(); p.pan.value = pan;
  const f = rnd(2600, 4600), d = rnd(0.05, 0.13);
  o.frequency.setValueAtTime(f, t); o.frequency.exponentialRampToValueAtTime(f * rnd(0.7, 1.35), t + d);
  env(g, t, 0.01, rnd(0.02, 0.05), d); o.connect(g).connect(p).connect(amb); o.start(t); o.stop(t + d + 0.05);
}
function birdSong() {
  const t = ctx.currentTime + 0.02, pan = rnd(-0.9, 0.9), n = 2 + ((Math.random() * 5) | 0);
  for (let i = 0; i < n; i++) chirp(t + i * rnd(0.08, 0.16), pan);
}
// A footstep. surface: 'stone' (crunchy click), 'grass' (soft), 'wood' (hollow plank on a bridge)
export function step(surface = 'stone', loud = 1) {
  if (!ready()) return;
  const t = ctx.currentTime, s = ctx.createBufferSource(); s.buffer = noiseBuf; const g = ctx.createGain();
  const off = Math.random() * 3;
  if (surface === 'wood') {
    const b = filt('bandpass', rnd(180, 240), 5), b2 = filt('bandpass', 900, 2);
    s.connect(b).connect(g); s.connect(b2).connect(g); env(g, t, 0.004, 0.9 * loud, 0.14);
  } else if (surface === 'grass') {
    const b = filt('lowpass', 900, 0.7); s.connect(b).connect(g); env(g, t, 0.012, 0.22 * loud, 0.09);
  } else {
    const b = filt('bandpass', rnd(1500, 2600), 0.9), l = filt('lowpass', 300); s.connect(b).connect(g); s.connect(l).connect(g); env(g, t, 0.003, 0.32 * loud, 0.07);
  }
  g.connect(sfx); s.start(t, off, 0.25);
}
// A yak bell: an inharmonic clank, placed in the world
// a dog barking: a few short, rough "woof"s (pitch set by the dog's size)
export function bark(x, y, z, pitch = 1, n = 2) {
  if (!ready()) return;
  const p = panner(x, y, z, 4, 1.1); p.connect(sfx);
  let t = ctx.currentTime + 0.02;
  for (let i = 0; i < n; i++) {
    const d = rnd(0.11, 0.17), f0 = rnd(330, 420) * pitch;
    const o = ctx.createOscillator(), g = ctx.createGain(), bp = ctx.createBiquadFilter();
    o.type = 'sawtooth'; o.frequency.setValueAtTime(f0 * 0.8, t); o.frequency.linearRampToValueAtTime(f0, t + 0.025); o.frequency.exponentialRampToValueAtTime(f0 * 0.55, t + d);
    bp.type = 'bandpass'; bp.frequency.value = 950 * pitch; bp.Q.value = 1.6;
    env(g, t, 0.012, 0.5, d);
    o.connect(bp).connect(g).connect(p); o.start(t); o.stop(t + d + 0.05);
    const nz = noise(), ng = ctx.createGain(), nf = ctx.createBiquadFilter(); // breathy rasp
    nf.type = 'bandpass'; nf.frequency.value = 1600 * pitch; nf.Q.value = 0.9;
    env(ng, t, 0.008, 0.22, d * 0.8);
    nz.connect(nf).connect(ng).connect(p); nz.stop(t + d + 0.05);
    t += d + rnd(0.12, 0.22);
  }
}
// a cow lowing: a long, low, nasal "mooo" that bends down at the end
export function moo(x, y, z, pitch = 1) {
  if (!ready()) return;
  const p = panner(x, y, z, 5, 1.0); p.connect(sfx);
  const t = ctx.currentTime + 0.02, d = rnd(1.0, 1.5), f = rnd(105, 135) * pitch;
  const o = ctx.createOscillator(), g = ctx.createGain(), lp = ctx.createBiquadFilter(), fm = ctx.createBiquadFilter();
  o.type = 'sawtooth'; o.frequency.setValueAtTime(f * 0.85, t); o.frequency.linearRampToValueAtTime(f, t + 0.25); o.frequency.linearRampToValueAtTime(f * 0.78, t + d);
  lp.type = 'lowpass'; lp.frequency.setValueAtTime(380, t); lp.frequency.linearRampToValueAtTime(900, t + 0.35); lp.frequency.linearRampToValueAtTime(420, t + d);
  fm.type = 'peaking'; fm.frequency.value = 700; fm.Q.value = 3; fm.gain.value = 9; // the "oo" formant
  g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.35, t + 0.18); g.gain.setValueAtTime(0.35, t + d - 0.3); g.gain.exponentialRampToValueAtTime(0.0001, t + d);
  o.connect(lp).connect(fm).connect(g).connect(p); o.start(t); o.stop(t + d + 0.05);
}
// a hen clucking: a few short, pitched "bok"s
export function cluck(x, y, z, n = 3) {
  if (!ready()) return;
  const p = panner(x, y, z, 2.5, 1.2); p.connect(sfx);
  let t = ctx.currentTime + 0.02;
  for (let i = 0; i < n; i++) {
    const d = rnd(0.05, 0.08), f = rnd(700, 950) * (i === n - 1 && n > 2 ? 1.35 : 1);
    const o = ctx.createOscillator(), g = ctx.createGain(), bp = ctx.createBiquadFilter();
    o.type = 'square'; o.frequency.setValueAtTime(f, t); o.frequency.exponentialRampToValueAtTime(f * 0.7, t + d);
    bp.type = 'bandpass'; bp.frequency.value = 1400; bp.Q.value = 2;
    env(g, t, 0.006, 0.16, d);
    o.connect(bp).connect(g).connect(p); o.start(t); o.stop(t + d + 0.03);
    t += d + rnd(0.07, 0.16);
  }
}
// a bicycle bell: two bright dings
export function bikeBell(x, y, z) {
  if (!ready()) return;
  const p = panner(x, y, z, 3, 1.1); p.connect(sfx);
  for (const off of [0, 0.16]) {
    const t = ctx.currentTime + 0.01 + off;
    for (const [r, a, d] of [[1, 1, 0.55], [2.32, 0.45, 0.35], [4.1, 0.2, 0.2]]) {
      const o = ctx.createOscillator(), g = ctx.createGain(); o.frequency.value = 2650 * r * rnd(0.995, 1.005);
      env(g, t, 0.002, 0.22 * a, d); o.connect(g).connect(p); o.start(t); o.stop(t + d * 1.6 + 0.05);
    }
  }
}
// the freewheel ticking while you coast
export function freewheel(x, y, z, vol = 0.12) {
  if (!ready()) return;
  const p = panner(x, y, z, 1.5, 1.4); p.connect(sfx);
  const t = ctx.currentTime + 0.005, n = ctx.createBufferSource(), bp = ctx.createBiquadFilter(), g = ctx.createGain();
  n.buffer = noiseBuf; bp.type = 'bandpass'; bp.frequency.value = rnd(4200, 5200); bp.Q.value = 6;
  env(g, t, 0.001, vol, 0.012); n.connect(bp).connect(g).connect(p); n.start(t, Math.random() * 3); n.stop(t + 0.03);
}
// tyres rolling on gravel and stone
export function tyre(x, y, z, vol = 0.1) {
  if (!ready()) return;
  const p = panner(x, y, z, 2, 1.2); p.connect(sfx);
  const t = ctx.currentTime + 0.005, n = ctx.createBufferSource(), lp = ctx.createBiquadFilter(), g = ctx.createGain();
  n.buffer = noiseBuf; lp.type = 'bandpass'; lp.frequency.value = rnd(900, 2200); lp.Q.value = 1.2;
  env(g, t, 0.004, vol, 0.04); n.connect(lp).connect(g).connect(p); n.start(t, Math.random() * 3); n.stop(t + 0.08);
}
export function bell(x, y, z, base = 1000, vol = 0.5) {
  if (!ready()) return;
  const t = ctx.currentTime, p = panner(x, y, z, 4, 1.2); p.connect(amb);
  for (const [r, a, d] of [[1, 1, 0.5], [2.76, 0.5, 0.3], [5.4, 0.3, 0.18], [8.93, 0.15, 0.1]]) {
    const o = ctx.createOscillator(), g = ctx.createGain(); o.frequency.value = base * r * rnd(0.99, 1.01);
    env(g, t, 0.003, vol * a, d * rnd(0.8, 1.3)); o.connect(g).connect(p); o.start(t); o.stop(t + d * 1.5 + 0.1);
  }
}
// A deep temple bell (prayer wheels, karma)
export function templeBell(vol = 0.35) {
  if (!ready()) return;
  const t = ctx.currentTime;
  for (const [r, a, d] of [[1, 1, 3.5], [2.0, 0.4, 2.2], [2.98, 0.3, 1.6], [4.1, 0.15, 1]]) {
    const o = ctx.createOscillator(), g = ctx.createGain(); o.frequency.value = 392 * r;
    env(g, t, 0.005, vol * a, d); o.connect(g).connect(sfx); o.start(t); o.stop(t + d + 0.2);
  }
}
export function coin() {
  if (!ready()) return;
  const t = ctx.currentTime;
  for (const [dt, f] of [[0, 2093], [0.07, 2637], [0.12, 3136]]) {
    const o = ctx.createOscillator(), g = ctx.createGain(); o.type = 'triangle'; o.frequency.value = f;
    env(g, t + dt, 0.003, 0.12, 0.25); o.connect(g).connect(sfx); o.start(t + dt); o.stop(t + dt + 0.35);
  }
}
export function stamp() {
  if (!ready()) return;
  const t = ctx.currentTime, o = ctx.createOscillator(), g = ctx.createGain();
  o.frequency.setValueAtTime(150, t); o.frequency.exponentialRampToValueAtTime(60, t + 0.12);
  env(g, t, 0.003, 0.6, 0.16); o.connect(g).connect(sfx); o.start(t); o.stop(t + 0.3);
  const s = ctx.createBufferSource(); s.buffer = noiseBuf; const ng = ctx.createGain(), b = filt('bandpass', 1200, 0.8);
  env(ng, t, 0.002, 0.25, 0.05); s.connect(b).connect(ng).connect(sfx); s.start(t, 0, 0.1);
}
export function pop() {
  if (!ready()) return;
  const t = ctx.currentTime, o = ctx.createOscillator(), g = ctx.createGain();
  o.frequency.setValueAtTime(700, t); o.frequency.exponentialRampToValueAtTime(1050, t + 0.06);
  env(g, t, 0.005, 0.05, 0.1); o.connect(g).connect(sfx); o.start(t); o.stop(t + 0.2);
}
export function splash() {
  if (!ready()) return;
  const t = ctx.currentTime, s = noise(), b = filt('lowpass', 2500), g = ctx.createGain();
  b.frequency.setValueAtTime(3000, t); b.frequency.exponentialRampToValueAtTime(300, t + 2.5);
  env(g, t, 0.02, 1.0, 2.6); s.connect(b).connect(g).connect(sfx); s.stop(t + 3);
}
function creak(x, y, z) {
  const t = ctx.currentTime, o = ctx.createOscillator(), g = ctx.createGain(), b = filt('bandpass', 600, 6), p = panner(x, y, z, 3, 1);
  o.type = 'sawtooth'; o.frequency.setValueAtTime(rnd(70, 110), t); o.frequency.linearRampToValueAtTime(rnd(90, 150), t + 0.35);
  env(g, t, 0.05, 0.12, 0.35); o.connect(b).connect(g).connect(p).connect(amb); o.start(t); o.stop(t + 0.5);
}

// ---------- Nepali voices ----------
let lines = null;
const buffers = new Map();
async function loadIndex() {
  try { lines = await (await fetch(assetURL('assets/voice/lines.json'))).json(); } catch (e) { lines = {}; console.warn('voices', e); }
}
loadIndex(); // the words are needed for speech bubbles even before sound is unlocked
async function clip(id, slot) {
  const key = `${id}.${slot}`;
  if (!buffers.has(key)) buffers.set(key, fetch(assetURL(`assets/voice/${key}.mp3`)).then((r) => r.arrayBuffer()).then((a) => ctx.decodeAudioData(a)).catch(() => null));
  return buffers.get(key);
}
export const lineText = (id) => { const L = lines && lines[id]; return L ? (L.en ? `${L.ro} (${L.en})` : L.ro) : null; };
export const lineInfo = (id) => (lines && lines[id]) || null;
const speaking = new Set();
// Say a line in a voice slot (f1 f2 m1 m2 kid). At a world position if given, else close by (dialogues).
// rate nudges each person's voice a little so two people with the same slot still sound different.
export async function speak(id, slot, pos = null, rate = 1, vol = 1) {
  if (!ready() || !lines) return 0;
  const L = lines[id]; if (!L) return 0;
  if (!L.voices.includes(slot)) slot = L.voices[0];
  if (speaking.size >= 3) return 0;
  const buf = await clip(id, slot); if (!buf) return 0;
  const s = ctx.createBufferSource(); s.buffer = buf; s.playbackRate.value = rate;
  const g = ctx.createGain(); g.gain.value = vol;
  s.connect(g);
  if (pos) g.connect(panner(pos.x, pos.y + 1.6, pos.z, 2.5, 1.3)).connect(voiceBus); else g.connect(voiceBus);
  speaking.add(s); s.onended = () => speaking.delete(s);
  duck(buf.duration / rate);
  s.start();
  return buf.duration / rate;
}
// warm the cache for lines that will be needed soon
export function preload(ids, slots) { if (!ready() || !lines) return; for (const id of ids) for (const sl of slots) if (lines[id]?.voices.includes(sl)) clip(id, sl); }

// ---------- per frame ----------
let birdT = 2, creakT = 1;
// info: { cam: THREE camera, alt, night, cloud, river: {x, y, z, d, w} | null, onBridge, forest }
export function update(dt, info) {
  if (!ready()) return;
  const t = ctx.currentTime, L = ctx.listener, c = info.cam;
  const e = c.matrixWorld.elements, dir = { x: -e[8], y: -e[9], z: -e[10] }; // the way the camera looks
  if (L.positionX) {
    L.positionX.setTargetAtTime(c.position.x, t, 0.05); L.positionY.setTargetAtTime(c.position.y, t, 0.05); L.positionZ.setTargetAtTime(c.position.z, t, 0.05);
    L.forwardX.setTargetAtTime(dir.x, t, 0.05); L.forwardY.setTargetAtTime(dir.y, t, 0.05); L.forwardZ.setTargetAtTime(dir.z, t, 0.05);
    L.upX.value = 0; L.upY.value = 1; L.upZ.value = 0;
  } else { L.setPosition(c.position.x, c.position.y, c.position.z); L.setOrientation(dir.x, dir.y, dir.z, 0, 1, 0); }
  // river
  const R = info.river;
  if (R) {
    setPos(river.pan, R.x, R.y, R.z);
    const near = clamp(1 - R.d / 260, 0, 1);
    river.out.gain.setTargetAtTime(near * near * clamp(R.w / 7, 0.5, 1.4) * 1.3, t, 0.3);
  } else river.out.gain.setTargetAtTime(0, t, 0.3);
  // wind
  wind.gustT -= dt;
  if (wind.gustT < 0) { wind.gustT = rnd(2, 7); wind.gust = Math.random(); }
  const wv = clamp(0.05 + (info.alt - 2600) / 2400, 0.05, 0.6) * (0.5 + wind.gust * 0.8) * (1 + info.cloud * 0.6);
  wind.g.gain.setTargetAtTime(wv * 0.35, t, 1.5);
  wind.bp.frequency.setTargetAtTime(350 + wind.gust * 500, t, 2);
  // creatures
  const day = 1 - info.night;
  crickets.gain.setTargetAtTime(info.night > 0.6 && info.alt < 3300 ? 0.012 : 0, t, 2);
  birdT -= dt;
  if (birdT < 0) { birdT = rnd(1.2, 5); if (day > 0.5 && info.alt < 3900 && Math.random() < 0.4 + info.forest * 0.6) birdSong(); }
  // bridge
  creakT -= dt;
  if (info.onBridge && creakT < 0) { creakT = rnd(0.8, 2.5); creak(c.position.x + rnd(-3, 3), c.position.y - 2, c.position.z + rnd(-3, 3)); }
}

// for testing from the console: what is playing and how loud
export function debug() {
  return { state: ctx?.state, muted, river: river?.out.gain.value, wind: wind?.g.gain.value, crickets: crickets?.gain.value,
    speaking: speaking.size, cached: buffers.size, lines: lines ? Object.keys(lines).length : 0 };
}
