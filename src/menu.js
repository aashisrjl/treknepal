// Start flow: the Trek Nepal title over the live valley with one big Start button; route, guide, trekker and gear are optional
// → loading screen with Nepali music and words → game. The world loads in the background from the first second.
import * as Music from './music.js';
import * as Audio from './audio.js';

const $ = (id) => document.getElementById(id);

export const ROUTES = [
  { id: 'day1', name: 'Lukla → Phakding', sub: 'Day 1 · gentle, through the forest' },
  { id: 'day2', name: 'Phakding → Namche Bazaar', sub: 'Day 2 · Hillary Bridge and the big hill' },
];
export const GUIDE = [
  { id: 'dawa', name: 'With a guide', sub: 'Dawa walks with you, shows the way and explains the culture.' },
  { id: 'solo', name: 'On my own', sub: 'Your guidebook gives the tips. Saves Rs 3,500 a day.' },
];
export const WHO = [
  { id: 'he', name: 'He treks' },
  { id: 'she', name: 'She treks' },
];
export const GEAR = [
  { id: 'down', name: 'Down jacket', sub: 'Warmest at night. Thirsty on sunny climbs.', stats: { warm: 3, wet: 2, light: 1 }, kg: 12 },
  { id: 'shell', name: 'Rain shell', sub: 'Keeps cloud and drizzle out.', stats: { warm: 2, wet: 3, light: 1 }, kg: 11 },
  { id: 'fleece', name: 'Fleece', sub: 'Light and quick, but cold in cloud.', stats: { warm: 1, wet: 1, light: 3 }, kg: 6 },
];
export const TIMES = [
  { id: 'morning', name: 'Morning', hour: 6.75 },
  { id: 'midday', name: 'Midday', hour: 11.5 },
  { id: 'golden', name: 'Golden hour', hour: 16.6 },
];

export const choice = { route: 'day1', guide: 'dawa', who: 'he', gear: 'down', time: 'morning' };

let loaded = false, timePicked = false, onStart = null, onHoverTime = null, onChange = null;

const routeArt = {
  // Small hand-drawn scenes for the route cards (no image files).
  day1: `<svg viewBox="0 0 120 70" preserveAspectRatio="xMidYMid slice"><defs><linearGradient id="r1s" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#9fb9cf"/><stop offset="1" stop-color="#e3d6bd"/></linearGradient></defs>
    <rect width="120" height="70" fill="url(#r1s)"/><path d="M0 34 L22 14 L36 26 L52 8 L72 28 L90 16 L120 32 V70 H0Z" fill="#7d8c99"/>
    <path d="M44 14 L52 8 L60 16 L55 15 L52 18 Z" fill="#f3f1ec"/><path d="M0 46 Q30 34 60 44 T120 40 V70 H0Z" fill="#3f5a36"/>
    <path d="M0 60 Q40 52 60 58 T120 54 V70 H0Z" fill="#6e9aa6"/><path d="M18 50 Q60 40 102 50" stroke="#e9e2d2" stroke-width="1.3" fill="none"/>
    <g fill="#2c4429"><path d="M10 52 l4 -12 l4 12z"/><path d="M98 50 l4 -13 l4 13z"/><path d="M106 52 l3 -9 l3 9z"/></g>
    <g fill="#c8331f"><rect x="40" y="44" width="2" height="2"/><rect x="50" y="42" width="2" height="2"/></g><g fill="#2f6fb0"><rect x="45" y="43" width="2" height="2"/><rect x="66" y="42" width="2" height="2"/></g></svg>`,
  day2: `<svg viewBox="0 0 120 70" preserveAspectRatio="xMidYMid slice"><defs><linearGradient id="r2s" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#7fa3c8"/><stop offset="1" stop-color="#dfe6ea"/></linearGradient></defs>
    <rect width="120" height="70" fill="url(#r2s)"/><path d="M0 40 L30 18 L48 30 L74 4 L96 24 L120 14 V70 H0Z" fill="#6f7c88"/>
    <path d="M66 12 L74 4 L84 14 L78 13 L74 17 L70 13Z" fill="#fbfaf6"/><path d="M0 48 Q60 30 120 46 V70 H0Z" fill="#55703f"/>
    <g fill="#f1ece1" stroke="#4a3a30" stroke-width=".4"><rect x="30" y="44" width="9" height="6"/><rect x="44" y="40" width="9" height="6"/><rect x="58" y="38" width="9" height="6"/><rect x="72" y="40" width="9" height="6"/><rect x="38" y="52" width="9" height="6"/><rect x="54" y="50" width="9" height="6"/><rect x="70" y="50" width="9" height="6"/></g>
    <g fill="#2f6b8f"><rect x="29" y="42.5" width="11" height="2"/><rect x="43" y="38.5" width="11" height="2"/><rect x="57" y="36.5" width="11" height="2"/><rect x="71" y="38.5" width="11" height="2"/></g>
    <g fill="#a8321f"><rect x="37" y="50.5" width="11" height="2"/><rect x="53" y="48.5" width="11" height="2"/><rect x="69" y="48.5" width="11" height="2"/></g></svg>`,
};

const fig = (x, c, s = 1) => `<g transform="translate(${x} 22) scale(${s})"><circle cx="0" cy="0" r="5" fill="#c89270"/><path d="M-7 8 h14 l2 22 h-18z" fill="${c}"/><rect x="-6" y="30" width="5" height="16" fill="#2a2a2a"/><rect x="1" y="30" width="5" height="16" fill="#2a2a2a"/></g>`;
const guideArt = {
  dawa: `<svg viewBox="0 0 120 70" preserveAspectRatio="xMidYMid slice"><rect width="120" height="70" fill="#9db4c6"/><path d="M0 50 Q60 40 120 52 V70 H0Z" fill="#55703f"/>${fig(48, '#c8402e')}${fig(72, '#1f5c9e')}<rect x="66" y="12" width="12" height="4" fill="#d9a82a"/></svg>`,
  solo: `<svg viewBox="0 0 120 70" preserveAspectRatio="xMidYMid slice"><rect width="120" height="70" fill="#9db4c6"/><path d="M0 50 Q60 40 120 52 V70 H0Z" fill="#55703f"/>${fig(58, '#c8402e')}<rect x="70" y="34" width="12" height="15" rx="1" fill="#e9dfc6" stroke="#6b5a45"/><path d="M76 35 v13" stroke="#6b5a45"/></svg>`,
};
const dots = (n) => '<i class="dot on"></i>'.repeat(n) + '<i class="dot"></i>'.repeat(3 - n);
function card(kind, item, extra = '') {
  const stats = item.stats ? `<span class="stats"><span>Warmth ${dots(item.stats.warm)}</span><span>Rain ${dots(item.stats.wet)}</span>
    <span>Light ${dots(item.stats.light)}</span><span>${item.kg} kg</span></span>` : '';
  return `<button type="button" class="opt ${kind}" data-kind="${kind}" data-id="${item.id}">
    <span class="thumb" data-thumb="${kind}-${item.id}">${extra}</span>
    <span class="txt"><b>${item.name}</b>${item.sub ? `<small>${item.sub}</small>` : ''}${stats}</span><i class="tick"></i></button>`;
}

export function initMenu() {
  $('routeOpts').innerHTML = ROUTES.map((r) => card('route', r, routeArt[r.id])).join('');
  $('guideOpts').innerHTML = GUIDE.map((g) => card('guide', g, guideArt[g.id])).join('');
  $('whoOpts').innerHTML = WHO.map((w) => card('who', w)).join('');
  $('gearOpts').innerHTML = GEAR.map((g) => card('gear', g)).join('');
  document.querySelectorAll('.opt').forEach((el) => {
    el.addEventListener('click', () => pick(el.dataset.kind, el.dataset.id));
  });
  refresh();
  const closeSetup = () => { $('setup').classList.add('hidden'); if (onChange) onChange('next'); };
  $('nextBtn').addEventListener('click', () => { closeSetup(); requestStart(); });
  $('backBtn').addEventListener('click', closeSetup);
  $('startBtn').addEventListener('click', requestStart);
  { // the dawn panorama behind the loading screen too (its gradients get their own ids, the originals sit in a hidden element)
    const bg = $('setup').querySelector('.setup-bg').cloneNode(true);
    bg.innerHTML = bg.innerHTML.replace(/id="([^"]+)"/g, 'id="ld-$1"').replace(/url\(#([^)]+)\)/g, 'url(#ld-$1)').replace(/href="#([^"]+)"/g, 'href="#ld-$1"');
    $('loading').prepend(bg);
    // and on the home page, in place of the plain grey backdrop
    const hb = $('setup').querySelector('.setup-bg').cloneNode(true);
    hb.innerHTML = hb.innerHTML.replace(/id="([^"]+)"/g, 'id="hm-$1"').replace(/url\(#([^)]+)\)/g, 'url(#hm-$1)').replace(/href="#([^"]+)"/g, 'href="#hm-$1"');
    hb.classList.add('backdrop', 'keep');
    const old = $('title').querySelector('.backdrop'); if (old) old.replaceWith(hb); else $('title').prepend(hb);
  }
  $('setupBtn').addEventListener('click', () => $('setup').classList.remove('hidden'));
  document.querySelectorAll('[data-panel]').forEach((b) => b.addEventListener('click', () => openInfo(b.dataset.panel)));
  $('infoClose').addEventListener('click', () => $('info').classList.add('hidden'));
  $('fsBtn').addEventListener('click', toggleFullscreen);
  document.addEventListener('fullscreenchange', syncFs); document.addEventListener('webkitfullscreenchange', syncFs);
  addEventListener('keydown', (e) => { if (e.code === 'Escape') $('info').classList.add('hidden'); });
  $('info').addEventListener('click', (e) => { if (e.target === $('info')) $('info').classList.add('hidden'); });
}

// Full screen: standard API with the Safari prefix as a fallback; some embedded browsers refuse it.
const fsEl = () => document.fullscreenElement || document.webkitFullscreenElement;
export function toggleFullscreen() {
  const d = document.documentElement;
  try {
    const r = fsEl() ? (document.exitFullscreen || document.webkitExitFullscreen).call(document)
      : (d.requestFullscreen || d.webkitRequestFullscreen).call(d, { navigationUI: 'hide' });
    if (r && r.catch) r.catch(() => fsRefused());
    const want = !fsEl();
    setTimeout(() => { if (want && !fsEl()) fsRefused(); }, 1200); // some browsers just ignore the request
  } catch (e) { fsRefused(); }
}
function fsRefused() {
  for (const id of ['fsBtn', 'fsHud']) {
    const b = $(id); if (!b || b.dataset.busy) continue;
    const t = b.textContent; b.dataset.busy = '1';
    b.textContent = 'Blocked by this browser'; b.title = 'This browser window does not allow full screen. Open trek-nepal.html in Chrome, Edge or Firefox, or press F11.';
    setTimeout(() => { b.textContent = t; delete b.dataset.busy; }, 2500);
  }
}
function syncFs() {
  const on = !!fsEl();
  $('fsBtn').textContent = on ? '⛶ Exit full screen' : '⛶ Full screen';
  const h = $('fsHud'); if (h) h.textContent = on ? '⛶ Exit' : '⛶';
}

// Nepali words and trail manners while the valley loads
const TIPS = [
  ['नमस्ते · Namaste', 'Hello, with your palms together. Say it to everyone on the trail.'],
  ['धन्यवाद · Dhanyabad', 'Thank you.'],
  ['बिस्तारै · Bistarai', 'Slowly. The best way to go up in the mountains.'],
  ['पानी · Pani', 'Water. Drink a lot of it up high.'],
  ['चिया · Chiya', 'Sweet milk tea, in every teahouse along the trail.'],
  ['जाम् जाम् · Jam jam', "Let's go!"],
  ['माने · Mani stones', 'Walk to the left of mani walls and chortens, clockwise.'],
  ['चौँरी · Yaks first', 'Yak and porter trains have right of way: wait on the mountain side.'],
  ['दाल भात · Dal bhat', 'Rice and lentils. Dal bhat power, 24 hour!'],
];
let tipI = (Math.random() * TIPS.length) | 0, tipTimer = 0, loadShownAt = 0;
function showTip() {
  const [ne, en] = TIPS[tipI++ % TIPS.length], box = $('ldTip');
  box.classList.remove('in'); void box.offsetWidth;
  $('tipNe').textContent = ne; $('tipEn').textContent = en; box.classList.add('in');
}
// On phones: go full screen and hold landscape (Android allows it; on iPhone the "turn your phone" notice does the job)
export function phoneLandscape() {
  if (!document.body.classList.contains('touch')) return;
  const d = document.documentElement, lock = () => { try { screen.orientation?.lock?.('landscape').catch(() => {}); } catch (e) { /* not allowed here */ } };
  try {
    if (!(document.fullscreenElement || document.webkitFullscreenElement) && (d.requestFullscreen || d.webkitRequestFullscreen)) {
      const r = (d.requestFullscreen || d.webkitRequestFullscreen).call(d, { navigationUI: 'hide' });
      if (r && r.then) r.then(lock, () => {}); else lock();
    } else lock();
  } catch (e) { /* full screen refused */ }
}
function requestStart() {
  if (timePicked) return;
  timePicked = true;
  phoneLandscape();
  $('title').classList.add('hidden'); $('setup').classList.add('hidden'); $('loading').classList.remove('hidden');
  loadShownAt = performance.now();
  Music.setMood('loading');
  showTip(); tipTimer = setInterval(showTip, 4200);
  refresh(); maybeStart();
}
export function loadingVisible() { return !$('loading').classList.contains('hidden'); }
function pick(kind, id) {
  choice[kind] = id;
  refresh();
  if (onChange) onChange(kind);
}

function refresh() {
  document.querySelectorAll('.opt').forEach((el) => el.classList.toggle('on', choice[el.dataset.kind] === el.dataset.id));
  $('footNote').textContent = choice.guide === 'solo'
    ? 'You trek on your own: no guide is needed in the Khumbu (check the current rules before a real trek).'
    : 'Dawa, your guide, meets you at the trailhead.';
  const nm = (list, id) => list.find((x) => x.id === id)?.name || '';
  $('choiceSum').textContent = [nm(ROUTES, choice.route), nm(GUIDE, choice.guide), nm(WHO, choice.who), nm(GEAR, choice.gear)].filter(Boolean).join(' · ');
  $('ldMusic').classList.toggle('off', !Audio.isMusicOn());
}

function maybeStart() {
  if (!loaded || !timePicked || !onStart) return;
  const wait = 5200 - (performance.now() - loadShownAt); // let the loading screen and its tune be seen and heard
  if (wait > 0) { setTimeout(maybeStart, wait); return; }
  const cb = onStart; onStart = null;
  clearInterval(tipTimer);
  $('loading').classList.add('fade'); $('setup').classList.add('hidden');
  setTimeout(() => { $('loading').classList.add('hidden'); $('title').classList.add('hidden'); $('topbar').classList.add('hidden'); $('info').classList.add('hidden'); cb({ ...choice, hour: TIMES.find((t) => t.id === choice.time).hour }); }, 450);
}

export function setProgress(pct, msg) {
  $('loadFill').style.width = pct + '%';
  $('loadWalker').style.left = pct + '%';
  $('loadPct').textContent = Math.round(pct) + ' %';
  if (msg) $('loadMsg').textContent = msg;
}
export function setThumb(key, url) {
  const el = document.querySelector(`[data-thumb="${key}"]`);
  if (!el) return;
  if (!url) return;
  const backs = { who: 'linear-gradient(#8ea3b5, #c4b393)', gear: 'linear-gradient(#93a7b8, #c4b393)' };
  const back = backs[key.split('-')[0]];
  el.style.backgroundImage = back ? `url(${url}), ${back}` : `url(${url})`;
  el.classList.add('shot');
}
export function markLoaded() {
  loaded = true;
  $('loadLine').classList.add('done'); $('loadMsg').textContent = 'Ready. Jam jam!';
  $('title').classList.add('live');
  refresh(); maybeStart();
}
export function whenStart(cb) { onStart = cb; maybeStart(); }
export function onTimeHover(cb) { onHoverTime = cb; }
export function onChoiceChange(cb) { onChange = cb; }
export function titleVisible() { return !$('title').classList.contains('hidden'); }

const INFO = {
  about: `<h2>About Trek Nepal</h2>
    <p>Trek Nepal is a free trekking game that runs in your browser.
    You walk the real trail from Lukla to Namche Bazaar in the Khumbu, the way to Everest.</p>
    <p class="chips"><span>Lukla</span><span>Phakding</span><span>Benkar</span><span>Monjo</span><span>Jorsale</span><span>Hillary Bridge</span><span>Namche Bazaar</span></p>
    <p>Walk with Dawa, your guide, or on your own with a guidebook. Let yak trains pass on the uphill side, keep chortens on your right, drink water, eat dal bhat,
    and climb slowly so the altitude does not catch you. If the sky is clear, you will see Everest from the Namche hill.</p>
    <p class="muted">Nothing to install. Ground, wall and sky photographs from Poly Haven, and the people from Quaternius's
    Universal Base Characters, all public domain (CC0). The valley is the real Khumbu at one-third scale: elevation from
    AWS Terrain Tiles (SRTM and others), and the trail, rivers, bridges, villages and buildings from
    OpenStreetMap, © OpenStreetMap contributors (ODbL). Nepali voices: Piper <i>ne_NP-google-medium</i>,
    trained on Google's Nepali speech data (OpenSLR 43, CC-BY-SA 4.0); the recorded lines are shared under the same licence.
    The music (bansuri, tanpura, madal and singing bowls), all other sounds and everything else are made in code when the game loads.</p>`,
  controls: `<h2>Controls</h2>
    <div class="ctrl"><span><kbd>W</kbd><kbd>S</kbd></span>walk forward / back</div>
    <div class="ctrl"><span><kbd>A</kbd><kbd>D</kbd></span>turn left / right (hold the mouse to side-step)</div>
    <div class="ctrl"><span><kbd>Shift</kbd></span>run (costs stamina)</div>
    <div class="ctrl"><span><kbd>Mouse</kbd></span>click the game once, then move the mouse to look (Esc frees the cursor)</div>
    <div class="ctrl"><span><kbd>E</kbd></span>talk, enter, spin prayer wheels, sit on a bench or stone / get up</div>
    <div class="ctrl"><span><kbd>L</kbd></span>headlamp</div>
    <div class="ctrl"><span><kbd>F</kbd></span>full screen on / off</div>
    <div class="ctrl"><span><kbd>M</kbd></span>sound on / off</div>
    <div class="ctrl"><span><kbd>N</kbd></span>music on / off</div>
    <div class="ctrl"><span><kbd>P</kbd></span>photo mode</div>
    <div class="ctrl"><span><kbd>H</kbd></span>help and trail tips</div>`,
};
function openInfo(which) {
  $('infoBody').innerHTML = INFO[which];
  $('info').classList.remove('hidden');
}
