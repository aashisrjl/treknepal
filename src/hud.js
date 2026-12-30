// DOM overlay: bars, objectives, toasts, dialogs, elevation profile.
import { clamp } from './util.js';

const $ = (id) => document.getElementById(id);
const cache = new Map();

export function setText(id, t) {
  if (cache.get(id) !== t) { cache.set(id, t); $(id).textContent = t; }
}
export function setHTML(id, h) {
  if (cache.get(id) !== h) { cache.set(id, h); $(id).innerHTML = h; }
}
export function setBar(id, v, warn = 25) {
  const el = $(id);
  el.style.width = clamp(v, 0, 100).toFixed(1) + '%';
  el.classList.toggle('low', v < warn);
}
export function show(id, v) { $(id).classList.toggle('hidden', !v); }

export function renderObjectives(items) {
  setHTML('objectives', items.map((o) => `<li class="${o.done ? 'done' : ''}"><span>${o.done ? '✓' : '○'}</span>${o.text}</li>`).join(''));
}

// ----- toasts -----
const queue = [];
let cur = null, curT = 0, gap = 0;
let guideName = 'Dawa · your guide';
export function setGuideName(n) { guideName = n; }
export function toast(text, who = guideName, dur = 6.5) {
  if (queue.some((q) => q.text === text) || (cur && cur.text === text)) return;
  queue.push({ text, who, dur });
}
export function updateToast(dt) {
  if (cur) {
    curT -= dt;
    if (curT <= 0) { cur = null; $('toast').classList.add('hidden'); gap = 0.35; }
    return;
  }
  if (gap > 0) { gap -= dt; return; }
  if (queue.length) {
    cur = queue.shift(); curT = cur.dur;
    $('toastWho').textContent = cur.who; $('toastText').textContent = cur.text;
    $('toast').classList.remove('hidden');
    if (toastHook) toastHook(cur);
  }
}
let toastHook = null;
export function onToastShow(fn) { toastHook = fn; }
export function clearToasts() { queue.length = 0; cur = null; $('toast').classList.add('hidden'); }

// ----- dialogs -----
let open = false;
export const isModalOpen = () => open;
export function modal(title, html, buttons) {
  open = true;
  $('modalTitle').textContent = title;
  $('modalBody').innerHTML = html;
  const bc = $('modalButtons'); bc.innerHTML = '';
  for (const b of buttons) {
    const el = document.createElement('button');
    el.innerHTML = b.label;
    if (b.disabled) el.disabled = true;
    if (b.primary) el.classList.add('primary');
    el.onclick = () => { closeModal(); if (b.onClick) b.onClick(); };
    bc.appendChild(el);
  }
  $('modal').classList.remove('hidden');
  const first = bc.querySelector('button:not([disabled])');
  if (first) first.focus();
}
export function closeModal() { open = false; $('modal').classList.add('hidden'); }

// ----- stamps -----
export function renderStamps(list) {
  setHTML('stamps', list.map((s) => `<span class="stamp">${s}</span>`).join(''));
}

// ----- elevation profile -----
let prof = null;
export function initProfile(pts, toAlt, marks) {
  const cv = $('profile'), W = cv.width, H = cv.height;
  const L = pts[pts.length - 1].s;
  let lo = Infinity, hi = -Infinity;
  for (const p of pts) { const a = toAlt(p.y); lo = Math.min(lo, a); hi = Math.max(hi, a); }
  lo -= 40; hi += 60;
  const X = (s) => 12 + (s / L) * (W - 24);
  const Y = (a) => H - 16 - ((a - lo) / (hi - lo)) * (H - 36);
  const bg = document.createElement('canvas'); bg.width = W; bg.height = H;
  const g = bg.getContext('2d');
  const grad = g.createLinearGradient(0, 0, 0, H);
  grad.addColorStop(0, 'rgba(255,255,255,0.35)'); grad.addColorStop(1, 'rgba(255,255,255,0.02)');
  g.beginPath(); g.moveTo(X(0), H - 14);
  for (const p of pts) g.lineTo(X(p.s), Y(toAlt(p.y)));
  g.lineTo(X(L), H - 14); g.closePath(); g.fillStyle = grad; g.fill();
  g.beginPath();
  pts.forEach((p, i) => (i ? g.lineTo : g.moveTo).call(g, X(p.s), Y(toAlt(p.y))));
  g.strokeStyle = 'rgba(255,255,255,0.9)'; g.lineWidth = 2; g.stroke();
  g.font = '600 11px system-ui, sans-serif'; g.fillStyle = 'rgba(255,255,255,0.92)';
  for (const m of marks) {
    const x = X(m.s);
    g.fillRect(x - 0.5, Y(toAlt(m.y)) - 4, 1, 8);
    g.textAlign = m.align || 'center';
    g.fillText(m.label, x + (m.align === 'left' ? 2 : m.align === 'right' ? -2 : 0), m.top ? 12 : H - 3);
  }
  prof = { cv, ctx: cv.getContext('2d'), bg, X, Y, toAlt };
}
export function drawProfile(s, y) {
  if (!prof) return;
  const { ctx, bg, X, Y, toAlt } = prof;
  ctx.clearRect(0, 0, bg.width, bg.height);
  ctx.drawImage(bg, 0, 0);
  const x = X(s), yy = Y(toAlt(y));
  ctx.beginPath(); ctx.arc(x, yy, 5, 0, Math.PI * 2);
  ctx.fillStyle = '#d6b06e'; ctx.fill(); ctx.lineWidth = 2; ctx.strokeStyle = '#fff'; ctx.stroke();
}

export function setAMSEffects(level) {
  $('vignette').style.opacity = clamp((level - 0.2) * 1.4, 0, 0.95).toFixed(2);
  const blur = Math.max(0, level - 0.5) * 5;
  document.querySelector('#app canvas').style.filter = blur > 0.05 ? `blur(${blur.toFixed(2)}px)` : '';
}
