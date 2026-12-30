// Background music, composed live: a bansuri (bamboo flute) improvising in a Nepali pentatonic mode over a
// tanpura drone, a madal hand drum in the 6/8 jhyaure folk rhythm, and singing bowls at night.
// Every phrase is generated fresh, so it never loops. Moods: 'menu', 'trail', 'village', 'night'.
// Pieces last a few minutes with quiet gaps between them, like most open-world game scores.
import * as Audio from './audio.js';

let ctx, out, verb, flutePW, mood = 'menu', nextMood = 'menu';
let started = false, playing = false, pieceEnd = 0, restUntil = 0, nextPhrase = 0, nextBar = 0, nextDrone = 0, nextBowl = 0;
const SA = 293.66; // D4: the flute's home note
// Bhupali / Deshkar pentatonic: Sa Re Ga Pa Dha, in just intonation, from low Pa to high Ga
const R = { P_: 3 / 4, D_: 5 / 6, S: 1, R: 9 / 8, G: 5 / 4, P: 3 / 2, D: 5 / 3, S2: 2, R2: 9 / 4, G2: 5 / 2 };
const LADDER = ['P_', 'D_', 'S', 'R', 'G', 'P', 'D', 'S2', 'R2', 'G2'];
// the Himal theme: heard at the start of each piece
const THEME = [['S', 1], ['R', 0.5], ['G', 0.5], ['P', 1.5], ['G', 0.5], ['R', 1], ['S', 2], [null, 1], ['D_', 1], ['S', 0.5], ['R', 0.5], ['G', 1], ['R', 1], ['S', 3]];
const rnd = (a, b) => a + Math.random() * (b - a);
const pick = (a) => a[(Math.random() * a.length) | 0];

Audio.onBuild((c) => {
  ctx = c;
  out = ctx.createGain(); out.gain.value = 0; out.connect(Audio.getMusicBus());
  // a big soft reverb: the valley
  verb = ctx.createConvolver(); verb.buffer = impulse(3.8);
  const wet = ctx.createGain(); wet.gain.value = 0.55; verb.connect(wet).connect(Audio.getMusicBus());
  // flute timbre: strong fundamental, a little 2nd and 3rd harmonic
  flutePW = ctx.createPeriodicWave(new Float32Array([0, 0, 0, 0, 0, 0]), new Float32Array([0, 1, 0.32, 0.12, 0.04, 0.015]));
  started = true;
  setInterval(tick, 120);
});
function impulse(sec) {
  const n = ctx.sampleRate * sec, b = ctx.createBuffer(2, n, ctx.sampleRate);
  for (let ch = 0; ch < 2; ch++) { const d = b.getChannelData(ch); for (let i = 0; i < n; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / n, 2.6); }
  return b;
}
function send(node, dry = 1, wet = 0.6) {
  const g = ctx.createGain(); g.gain.value = dry; node.connect(g).connect(out);
  const w = ctx.createGain(); w.gain.value = wet; node.connect(w).connect(verb);
}

export function setMood(m) { nextMood = m; }

// ---------- the scheduler ----------
function tick() {
  if (!started || !Audio.ready() || !Audio.isMusicOn()) { playing = false; return; }
  const t = ctx.currentTime;
  if (nextMood !== mood) { // change of scene: let the current piece fade, start the new one soon
    mood = nextMood;
    if (playing) { pieceEnd = Math.min(pieceEnd, t + 4); }
    restUntil = Math.min(restUntil, t + (mood === 'menu' ? 0.5 : 6));
    if (mood === 'loading') { playing = false; restUntil = t; } // the loading screen: start the tune straight away
  }
  if (!playing) {
    if (t < restUntil) return;
    playing = true;
    const ld = mood === 'loading';
    pieceEnd = t + (mood === 'menu' || ld ? 1e9 : rnd(150, 230));
    out.gain.cancelScheduledValues(t); out.gain.setValueAtTime(out.gain.value, t); out.gain.linearRampToValueAtTime(1, t + (ld ? 1.2 : 6));
    nextDrone = t + 0.2; nextPhrase = t + (ld ? 1.9 : 3.5); nextBar = t + (ld ? 0.3 : mood === 'village' || mood === 'menu' ? 9 : 1e9); nextBowl = t + (mood === 'night' ? 1 : ld ? 0.1 : rnd(20, 50));
    themeNext = true;
  }
  if (t > pieceEnd) { // end of the piece: fade, then rest
    playing = false; out.gain.setTargetAtTime(0, t, 2.5);
    restUntil = t + (mood === 'menu' ? 2 : rnd(35, 75));
    return;
  }
  const ahead = t + (mood === 'loading' ? 2 : 0.4); // schedule further ahead while the game is loading (busy main thread)
  if (nextDrone < ahead) nextDrone = droneCycle(nextDrone);
  if (nextPhrase < ahead) nextPhrase = phrase(nextPhrase);
  if (nextBar < ahead) nextBar = madalBar(nextBar);
  if (nextBowl < ahead) { bowl(nextBowl, pick([SA / 2, SA * 3 / 4, SA * 2 / 3])); nextBowl += mood === 'night' ? rnd(9, 18) : rnd(30, 70); }
}
let themeNext = true;

// ---------- tanpura: Pa, Sa, Sa, low Sa, plucked again and again ----------
function droneCycle(t) {
  const night = mood === 'night', base = SA / 2;
  const notes = [base * 3 / 4, base, base, base / 2]; // low Pa, Sa, Sa, lower Sa
  notes.forEach((f, i) => pluck(t + i * 0.62, f, night ? 0.05 : 0.07));
  return t + 0.62 * 4 + rnd(0, 0.15);
}
function pluck(t, f, vol) {
  const g = ctx.createGain(), lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.Q.value = 2;
  lp.frequency.setValueAtTime(3200, t); lp.frequency.exponentialRampToValueAtTime(700, t + 2.5);
  g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(vol, t + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, t + 3.6);
  for (const det of [-3, 4]) { // two detuned strings: the jawari buzz
    const o = ctx.createOscillator(); o.type = 'sawtooth'; o.frequency.value = f; o.detune.value = det;
    o.connect(lp); o.start(t); o.stop(t + 3.8);
  }
  lp.connect(g); send(g, 0.8, 0.5);
}

// ---------- bansuri ----------
function makePhrase() {
  if (themeNext) { themeNext = false; return THEME.map(([n, d]) => [n, d]); }
  const low = mood === 'night';
  let i = low ? 2 + ((Math.random() * 3) | 0) : 3 + ((Math.random() * 4) | 0);
  const len = 4 + ((Math.random() * 6) | 0), notes = [];
  for (let k = 0; k < len; k++) {
    const r = Math.random();
    i += r < 0.4 ? 1 : r < 0.8 ? -1 : r < 0.9 ? 2 : -2;
    i = Math.max(0, Math.min(low ? 6 : 9, i));
    notes.push([LADDER[i], pick([0.5, 0.5, 1, 1, 1, 1.5, 2])]);
  }
  // land on Sa or Pa, long
  const end = pick(low ? ['S', 'P_', 'S'] : ['S', 'P', 'S2', 'S', 'G']);
  notes.push([end, pick([2.5, 3, 4])]);
  return notes;
}
function phrase(t) {
  const beat = mood === 'night' ? 0.62 : mood === 'trail' ? 0.5 : 0.44;
  const notes = makePhrase();
  const o = ctx.createOscillator(); o.setPeriodicWave(flutePW);
  const g = ctx.createGain(); g.gain.value = 0;
  // breath: noise tuned to the note
  const n = ctx.createBufferSource(); n.buffer = Audio.getNoise(); n.loop = true;
  const bp = ctx.createBiquadFilter(); bp.type = 'bandpass'; bp.Q.value = 9;
  const ng = ctx.createGain(); ng.gain.value = 0.09;
  n.connect(bp).connect(ng).connect(g);
  // vibrato that blooms on long notes
  const lfo = ctx.createOscillator(); lfo.frequency.value = 5.2; const vd = ctx.createGain(); vd.gain.value = 0;
  lfo.connect(vd); vd.connect(o.detune);
  o.connect(g);
  const tone = ctx.createBiquadFilter(); tone.type = 'lowpass'; tone.frequency.value = 3200;
  g.connect(tone); send(tone, 0.55, 0.75);
  const vol = mood === 'night' ? 0.11 : 0.14;
  let at = t, prev = null;
  for (const [name, d] of notes) {
    const dur = d * beat;
    if (!name) { g.gain.setTargetAtTime(0, at, 0.06); at += dur; prev = null; continue; }
    const f = SA * R[name] * (mood === 'night' ? 0.5 : 1);
    if (prev && Math.random() < 0.35 && dur > beat) { // meend: glide into the note
      o.frequency.setValueAtTime(prev, at); o.frequency.exponentialRampToValueAtTime(f, at + 0.18);
    } else {
      if (Math.random() < 0.2 && dur > beat * 0.9) { // kan: a quick grace note from above
        o.frequency.setValueAtTime(f * 9 / 8, at); o.frequency.setValueAtTime(f, at + 0.06);
      } else o.frequency.setValueAtTime(f, at);
    }
    bp.frequency.setValueAtTime(f, at);
    // articulate: a small breath dip between notes, a soft swell on long ones
    g.gain.setTargetAtTime(prev ? vol * 0.55 : 0, at, 0.015);
    g.gain.setTargetAtTime(vol, at + 0.03, 0.05);
    if (dur > beat * 1.4) { vd.gain.setTargetAtTime(0, at, 0.05); vd.gain.setTargetAtTime(16, at + 0.35, 0.3); g.gain.setTargetAtTime(vol * 1.1, at + dur * 0.4, 0.4); }
    else vd.gain.setTargetAtTime(3, at, 0.1);
    at += dur; prev = f;
  }
  g.gain.setTargetAtTime(0, at - 0.25, 0.25);
  for (const s of [o, n, lfo]) { s.start(t); s.stop(at + 1.5); }
  // breathe before the next phrase
  return at + (mood === 'night' ? rnd(4, 9) : rnd(1.5, 5));
}

// ---------- madal: jhyaure 6/8 ----------
const JHYAURE = [['dhin', 1], null, ['ta', 0.6], ['dhin', 0.8], ['ta', 0.7], ['ta', 0.4]];
function madalBar(t) {
  const e = 0.24; // an eighth note
  for (let bar = 0; bar < 2; bar++) {
    JHYAURE.forEach((h, i) => {
      if (!h) return;
      let [kind, v] = h;
      if (bar === 1 && i === 5 && Math.random() < 0.5) { hit(t + (bar * 6 + 5) * e, 'ta', 0.5); hit(t + (bar * 6 + 5.5) * e, 'ta', 0.4); return; }
      hit(t + (bar * 6 + i) * e, kind, v);
    });
  }
  return t + 12 * e;
}
function hit(t, kind, v) {
  const g = ctx.createGain();
  if (kind === 'dhin') {
    const o = ctx.createOscillator(); o.frequency.setValueAtTime(140, t); o.frequency.exponentialRampToValueAtTime(72, t + 0.18);
    g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.22 * v, t + 0.006); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.42);
    o.connect(g); o.start(t); o.stop(t + 0.5);
  } else {
    const s = ctx.createBufferSource(); s.buffer = Audio.getNoise(); const bp = ctx.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = 2400; bp.Q.value = 1.5;
    const o = ctx.createOscillator(); o.frequency.value = 380; const og = ctx.createGain();
    og.gain.setValueAtTime(0.0001, t); og.gain.exponentialRampToValueAtTime(0.06 * v, t + 0.003); og.gain.exponentialRampToValueAtTime(0.0001, t + 0.09);
    o.connect(og).connect(g); o.start(t); o.stop(t + 0.12);
    g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.11 * v, t + 0.002); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.07);
    s.connect(bp).connect(g); s.start(t, Math.random() * 3, 0.1);
  }
  send(g, 0.6, 0.25);
}

// ---------- singing bowl ----------
function bowl(t, f) {
  for (const [r, a, d] of [[1, 1, 9], [2.71, 0.45, 6], [5.1, 0.2, 3.5]]) {
    for (const det of [0, 1.3]) { // close pairs beat slowly: the bowl's wah-wah
      const o = ctx.createOscillator(), g = ctx.createGain(); o.frequency.value = f * r + det;
      g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.035 * a, t + 0.03); g.gain.exponentialRampToValueAtTime(0.0001, t + d);
      o.connect(g); send(g, 0.7, 0.8); o.start(t); o.stop(t + d + 0.1);
    }
  }
}

// for testing from the console
export function debug() { return { started, playing, mood, nextMood, out: out ? +out.gain.value.toFixed(3) : null, t: ctx ? +ctx.currentTime.toFixed(1) : 0, nextPhrase: +nextPhrase.toFixed(1) }; }
