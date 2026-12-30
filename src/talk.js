// Speech bubbles above people's heads, and the popular trek questions people ask each other on the trail.
import * as THREE from 'three';

// ---------- bubbles ----------
let layer = null, camera = null;
const bubbles = new Map(); // target Object3D -> bubble
const v = new THREE.Vector3();
export function initBubbles(cam) {
  camera = cam;
  layer = document.createElement('div'); layer.id = 'bubbles';
  document.body.appendChild(layer);
}
const esc = (t) => String(t ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
// line: { ne (Devanagari), ro (romanised or plain text), en (English) } ; h: head height above the root
export function say(target, line, dur = 4.5, h = 2.05, kind = '') {
  if (!layer || !line) return;
  let b = bubbles.get(target);
  if (!b) { b = { el: document.createElement('div') }; layer.appendChild(b.el); bubbles.set(target, b); }
  b.el.className = `bubble ${kind}`;
  b.el.innerHTML = (line.ne ? `<div class="bn">${esc(line.ne)}</div>` : '') + `<div class="br">${esc(line.ro)}</div>` + (line.en ? `<div class="be">${esc(line.en)}</div>` : '');
  b.t = dur; b.dur = dur; b.h = h * (target.scale?.y || 1); b.target = target;
}
export function clear(target) { const b = bubbles.get(target); if (b) { b.el.remove(); bubbles.delete(target); } }
export function clearAll() { for (const t of [...bubbles.keys()]) clear(t); }
export function updateBubbles(dt, hidden = false) {
  if (!layer) return;
  const W = innerWidth, H = innerHeight;
  for (const [t, b] of bubbles) {
    b.t -= dt;
    if (b.t <= 0) { clear(t); continue; }
    const p = t.position;
    v.set(p.x, p.y + b.h, p.z);
    const d = camera.position.distanceTo(v);
    v.project(camera);
    if (hidden || v.z > 1 || d > 38 || !t.visible) { b.el.style.opacity = '0'; continue; }
    const fade = Math.min(1, b.t / 0.4, (b.dur - b.t) / 0.25 + 0.2) * Math.min(1, (38 - d) / 8);
    const s = Math.max(0.62, Math.min(1.05, 13 / d));
    b.el.style.opacity = fade.toFixed(2);
    b.el.style.transform = `translate(${((v.x + 1) / 2) * W}px, ${((1 - v.y) / 2) * H}px) translate(-50%, -100%) scale(${s.toFixed(3)})`;
  }
}

// ---------- the popular trek questions ----------
// q: how another trekker asks it; opts: answers to pick from (a = the right one); why: the answer, as a
// local, guide or trekker who has been up there would tell you.
export const FAQ = [
  { q: 'How many days does it take to walk from Lukla to Everest Base Camp?', opts: ['About 3 days', 'About 8 days, with two rest days', 'About a month'], a: 1,
    why: 'Most people take about 8 days up, with acclimatisation days in Namche and Dingboche or Pheriche, and 3 or 4 days back down. Plan 12–14 days, plus spare days for Lukla flights.' },
  { q: 'Is the tap water safe to drink up here?', opts: ['Yes, it comes from glaciers', 'Only after you purify it', 'Only above Namche'], a: 1,
    why: 'Not untreated. Use purification tablets, a filter or a UV pen, or buy boiled water at lodges. Please don\'t buy plastic bottles: there is no way to recycle them up here.' },
  { q: 'What are the first signs of altitude sickness?', opts: ['Headache, nausea, no appetite, poor sleep', 'Sunburn and sore feet', 'Feeling very hungry'], a: 0,
    why: 'Headache, nausea, losing your appetite, dizziness and bad sleep. Tell your guide, rest, drink, and don\'t go higher until it passes. If it gets worse, go down. Down is the cure.' },
  { q: 'How much higher should you sleep each night once you are above 3,000 m?', opts: ['As high as you can walk', 'No more than about 300–500 m', 'Exactly 1,000 m'], a: 1,
    why: 'About 300–500 m higher each night, with a rest day every 1,000 m or every 3–4 days. Climb high during the day, sleep low.' },
  { q: 'Why does everyone stay two nights in Namche?', opts: ['For the bakeries', 'To acclimatise: hike high, sleep low', 'Because the trail is closed'], a: 1,
    why: 'To acclimatise. On the rest day you hike up toward Syangboche or the Everest View Hotel, see Everest, and come back down to sleep. (The bakeries help too.)' },
  { q: 'Which side should I pass a mani wall or a chorten on?', opts: ['Keep it on your right', 'Keep it on your left', 'It doesn\'t matter'], a: 0,
    why: 'Keep it on your right, walking clockwise, the way Buddhists do. Prayer wheels are turned clockwise too.' },
  { q: 'A yak train is coming. Where do I stand?', opts: ['On the edge, by the drop', 'On the mountain side, away from the drop', 'In the middle of the trail'], a: 1,
    why: 'Always on the mountain side. Yaks carry wide loads and can bump you; you don\'t want to be on the edge when they do.' },
  { q: 'Which permits do I need for the Everest trek?', opts: ['None at all', 'The Khumbu municipality fee and the Sagarmatha National Park permit', 'Only a visa'], a: 1,
    why: 'Two: the Khumbu Pasang Lhamu Rural Municipality fee (paid at Lukla) and the Sagarmatha National Park permit (checked at Monjo). Keep them with your passport.' },
  { q: 'Do I need a guide in the Khumbu?', opts: ['It\'s illegal to walk without one', 'Not required here at the moment, but a guide or porter helps a lot', 'Guides are only for climbers'], a: 1,
    why: 'Rules for most of Nepal changed in 2023, but the Khumbu has so far still let people trek independently. Check before you go. A local guide or porter makes it safer, and it is a living for families here.' },
  { q: 'When is the best season to trek here?', opts: ['Spring and autumn', 'The monsoon, June to August', 'Only in winter'], a: 0,
    why: 'Spring (March–May) and autumn (late September–November) have the clearest weather. The monsoon brings cloud, rain and cancelled flights; winter is clear but very cold up high.' },
  { q: 'Why are flights to Lukla delayed so often?', opts: ['Pilots take long breaks', 'Pilots need clear weather to see, and the runway is short and sloping', 'Too many passengers'], a: 1,
    why: 'Lukla flights fly by sight into a short, sloping runway at 2,860 m. Any cloud in the valleys and nobody flies. Always keep one or two spare days at the end of your trip.' },
  { q: 'Is it okay to drink beer at altitude?', opts: ['Yes, it helps you sleep', 'Better not, until you are back down', 'Only rakshi, the local spirit'], a: 1,
    why: 'Better not on the way up. Alcohol dries you out and makes altitude sickness worse. Celebrate on the way down, in Namche or Lukla.' },
  { q: 'Can I charge my phone and get Wi-Fi up here?', opts: ['No electricity above Lukla', 'Yes, for a fee; it costs more the higher you go', 'Only at Base Camp'], a: 1,
    why: 'Most lodges charge phones and sell Wi-Fi (many use Everest Link cards). It costs more the higher you go, because power is solar or hydro and scarce. Carry a power bank.' },
  { q: 'Where can I first see Everest on this trail?', opts: ['From Lukla airport', 'From a viewpoint on the Namche hill, if it\'s clear', 'Not until Base Camp'], a: 1,
    why: 'On the hill up to Namche there is a viewpoint where Everest peeks over the Nuptse–Lhotse ridge on a clear morning. Above Namche, near the Everest View Hotel, the view is even better.' },
  { q: 'How cold does it get at night?', opts: ['Around 20 °C', 'Near freezing in Namche, and −10 to −15 °C or colder near Base Camp', 'It never freezes'], a: 1,
    why: 'In the trekking seasons Namche nights are around 0 °C, and near Gorak Shep and Base Camp it can drop to −10 to −15 °C or below. Bring a warm sleeping bag and a down jacket.' },
  { q: 'What does "Sagarmatha" mean?', opts: ['Great river', 'The Nepali name for Everest: the forehead of the sky', 'Snow lion'], a: 1,
    why: 'Sagarmatha is Everest\'s Nepali name, often explained as "forehead of the sky". Sherpas call it Chomolungma, "mother goddess of the world".' },
  { q: 'What is the highest point of the Base Camp trek?', opts: ['Namche Bazaar', 'Kala Patthar, about 5,545 m', 'The summit of Everest'], a: 1,
    why: 'Kala Patthar, a hill above Gorak Shep at about 5,545 m. Base Camp itself is around 5,364 m. From Kala Patthar you see Everest best at sunrise.' },
  { q: 'How much do people usually tip their guide and porter?', opts: ['Nothing, tips are rude', 'Roughly US$15–20 a day for a guide and US$10–15 for a porter, at the end', 'One dollar for the whole trek'], a: 1,
    why: 'Tipping is expected and a big part of their income. A common guideline is roughly US$15–20 a day for a guide and US$10–15 a day for a porter, given at the end of the trek. Give more if they were great.' },
  { q: 'What is that big basket the porters carry?', opts: ['A doko, carried with a strap across the forehead', 'A yak saddle', 'A rice cooker'], a: 0,
    why: 'A doko. The namlo strap goes across the forehead, so the neck takes the weight. Porters carry 30 kg or more, sometimes much more, all the way up.' },
  { q: 'Should I take Diamox for the altitude?', opts: ['Ask a doctor; it can help, but it doesn\'t replace going slowly', 'Never, it\'s dangerous', 'Take it only on the summit'], a: 0,
    why: 'Diamox (acetazolamide) helps some people acclimatise. Talk to a doctor before the trip. It does not replace walking slowly and sleeping low.' },
];
export function faqShort(i) { const q = FAQ[i].q; return q.length > 46 ? q.slice(0, 44).replace(/\s+\S*$/, '') + '…' : q; }
