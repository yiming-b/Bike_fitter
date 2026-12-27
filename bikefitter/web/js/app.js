import { v, dist, applySim, flexionAt, elevation } from './geometry.js';
import { buildBikeFrame, movedFrame, bikeSetup } from './bikeframe.js';
import { analyseRide, JOINTS, strokeAt, angDiff, correctionsFrom, correctionAt, bodyModel, checkBody } from './cycle.js';
import { STYLES, SYMPTOMS, targetsFor, ANGLE_ERROR } from './targets.js';
import { buildPlan } from './advisor.js';
import { PatchTracker, toGray } from './tracker.js';
import { findSticker, sampleColour, isUsableColour, STICKER_JOINTS } from './markers.js';
import { checkCamera, imageStats } from './camera-check.js';
import { PoseEngine, sideJoints, likelySide } from './pose.js';
import { LegTracker, swapLegs } from './legs.js';
import { DemoSource, openWebcam, openFile, fromStream, listCameras } from './sources.js';
import { openPhoneLink } from './rtc.js';

const MAC = navigator.userAgent.includes('Macintosh');
// ---------- small helpers ----------
const $ = (id) => document.getElementById(id);
function h(tag, props = {}, ...kids) {
  const e = document.createElement(tag);
  for (const [k, x] of Object.entries(props || {})) {
    if (k.startsWith('on')) e.addEventListener(k.slice(2), x); else if (k in e && k !== 'list') e[k] = x; else if (x != null) e.setAttribute(k, x);
  }
  e.append(...kids.flat(9).filter((k) => k != null && k !== false));
  return e;
}
const btn = (text, onclick, cls = '', props = {}) => h('button', { type: 'button', className: `b ${cls}`, onclick, ...props }, text);
let toastTimer; const toast = (t) => { $('toast').textContent = t; $('toast').hidden = false; clearTimeout(toastTimer); toastTimer = setTimeout(() => { $('toast').hidden = true; }, 6000); };
const store = {
  get(k, d) { try { return JSON.parse(localStorage.getItem(`bikefitter.${k}`)) ?? d; } catch { return d; } },
  set(k, x) { try { localStorage.setItem(`bikefitter.${k}`, JSON.stringify(x)); } catch { /* storage full or blocked */ } },
};

// ---------- state ----------
const STEPS = ['Rider', 'Bike', 'Camera', 'Mark the bike', 'Ride', 'Check joints', 'Results'];
const S = {
  step: 0,
  rider: store.get('rider', { style: 'endurance', height: 1750, flexibility: 'average', symptoms: [] }),
  bike: store.get('bike', { support: 'trainer', crankLength: 172.5, rim: 622, tyre: 28, wheelbase: null, seatAngle: 73.5, headAngle: 73, stemLength: 100, stemAngle: -6, spacersBelow: 15, spacersAbove: 10, seatpostUp: null, seatpostDown: null, railsBack: null, railsForward: null }),
  model: store.get('model', 'heavy'), seconds: 40,
  source: null, engine: null, level: null, link: null,
  marks: {}, still: null, frame: null, stickers: { on: false, colour: null },
  ride: null, raw: null, keys: [], analysis: null, plan: null, demoRollers: false,
};
const hw = () => ({ ...S.bike, wheelDiameter: S.bike.rim + 2 * S.bike.tyre, kind: S.rider.style === 'mtb' ? 'mtb' : S.rider.style === 'tt' ? 'tt' : 'road' });
const rollers = () => S.bike.support === 'rollers';
const reach = () => [true, true, true, !!S.source, !!S.frame?.ok && !!S.source, !!S.raw, !!S.plan];

// ---------- picture handling ----------
const view = $('view'), vc = view.getContext('2d');
const work = document.createElement('canvas'), wc = work.getContext('2d', { willReadFrequently: true });
const small = document.createElement('canvas'), sc = small.getContext('2d', { willReadFrequently: true });
const MAX_W = 1440, GRAY_W = 720;
function grab() {
  const s = S.source, k = Math.min(1, MAX_W / Math.max(s.width, s.height));
  const w = Math.round(s.width * k), hh = Math.round(s.height * k);
  if (work.width !== w || work.height !== hh) { work.width = w; work.height = hh; }
  wc.drawImage(s.el, 0, 0, w, hh);
}
function gray(from = work) {
  const k = Math.min(1, GRAY_W / from.width);
  small.width = Math.round(from.width * k); small.height = Math.round(from.height * k);
  sc.drawImage(from, 0, 0, small.width, small.height);
  return { img: toGray(sc.getImageData(0, 0, small.width, small.height)), k };
}
function show(img = work) {
  if (view.width !== img.width || view.height !== img.height) { view.width = img.width; view.height = img.height; }
  vc.drawImage(img, 0, 0);
}
const U = () => view.width / 1000; // line widths that suit any resolution
function dot(p, col, r = 6) { vc.fillStyle = col; vc.strokeStyle = '#000a'; vc.lineWidth = 2 * U(); vc.beginPath(); vc.arc(p.x, p.y, r * U(), 0, 7); vc.fill(); vc.stroke(); }
function skeleton(j, col = '#ffc21a', far = null) {
  if (far) skeleton(far, '#ffffff70');
  const main = far || !col.endsWith('70');
  vc.lineWidth = (main ? 4 : 2) * U(); vc.lineCap = vc.lineJoin = 'round'; vc.strokeStyle = col; vc.beginPath();
  for (const chain of [['wrist', 'elbow', 'shoulder', 'hip', 'knee', 'ankle', 'heel', 'toe', 'ankle']]) chain.forEach((k, i) => (i ? vc.lineTo(j[k].x, j[k].y) : vc.moveTo(j[k].x, j[k].y)));
  vc.stroke(); if (main) for (const k of JOINTS) dot(j[k], col, 5);
}
/**
 * Joints in picture pixels: pose model or demo, then stickers if used.
 * With track ({legs, t, f}), the two legs are told apart by how they turn.
 */
function detect(track) {
  if (S.source.demo) return S.source.detect();
  const pts = S.engine?.detect(work); if (!pts) return null;
  const side = S.frame?.side || likelySide(pts), d = sideJoints(pts, side), other = sideJoints(pts, side === 'left' ? 'right' : 'left');
  d.far = other.j;
  if (track?.f) {
    const mm = (j) => Object.fromEntries(Object.entries(j).map(([k, p]) => [k, track.f.toBike(p)]));
    const r = track.legs.add(track.t, mm(d.j), mm(d.far), d.vis, other.vis); d.swapped = r.swapped;
    if (r.swapped) { const near = d.j; d.j = swapLegs(near, d.far); d.far = swapLegs(d.far, near); }
    d.seen = [d.vis, other.vis];
    d.vis = r.ok ? d.seen[r.swapped ? 1 : 0] : Math.min(d.vis, 0.4);
  }
  if (S.stickers.on && S.stickers.colour) {
    const leg = dist(d.j.hip, d.j.knee) + dist(d.j.knee, d.j.ankle), r = Math.max(24, leg * 0.16);
    const pad = r + 4, xs = STICKER_JOINTS.map((k) => d.j[k].x), ys = STICKER_JOINTS.map((k) => d.j[k].y);
    const x0 = Math.max(0, Math.floor(Math.min(...xs) - pad)), y0 = Math.max(0, Math.floor(Math.min(...ys) - pad));
    const x1 = Math.min(work.width, Math.ceil(Math.max(...xs) + pad)), y1 = Math.min(work.height, Math.ceil(Math.max(...ys) + pad));
    d.found = 0; d.hit = [];
    if (x1 > x0 && y1 > y0) {
      const img = wc.getImageData(x0, y0, x1 - x0, y1 - y0);
      for (const k of STICKER_JOINTS) {
        const q = findSticker(img, v(d.j[k].x - x0, d.j[k].y - y0), S.stickers.colour, r);
        if (q) { d.j[k] = v(q.x + x0, q.y + y0); d.found++; d.hit.push(k); }
      }
    }
  }
  return d;
}

// One loop at a time; starting a new one ends the old.
let loopId = 0;
async function loop(fn) {
  const id = ++loopId;
  while (id === loopId && S.source) {
    const t = await S.source.next();
    if (id !== loopId) return;
    if (t === null || (S.source.width && (grab(), await fn(t)) === false)) return;
  }
}
const stopLoop = () => { loopId++; };
async function needEngine() {
  if (S.source?.demo || (S.engine && S.engine.model === S.model)) return true;
  toast('Loading the pose model…');
  try { S.engine = await PoseEngine.create(S.model); $('toast').hidden = true; return true; } catch (e) {
    console.error(e); toast('The pose model did not load. Run “python -m bikefitter --download-only” and reload the page.'); return false;
  }
}
function setSource(src) {
  if (S.source && S.source !== src) S.source.stop();
  S.source = src; S.remeasure = false; S.marks = {}; S.still = null; S.frame = null; S.raw = S.plan = S.analysis = null; S.keys = [];
}

// ---------- steps ----------
function go(i) {
  stopLoop(); S.step = i; view.onpointerdown = view.onpointermove = view.onpointerup = view.onkeydown = null; view.className = ''; view.removeAttribute('tabindex'); $('big').hidden = true;
  render(); $('panel').focus({ preventScroll: true }); $('panel').scrollTop = 0; scrollTo(0, 0);
}
function render() {
  const can = reach();
  $('steps').replaceChildren(...STEPS.map((n, i) => h('li', {}, h('button', { type: 'button', className: can[i] && i < S.step ? 'done' : '', disabled: !can[i], ariaCurrent: i === S.step ? 'step' : null, onclick: () => go(i) }, h('i', {}, can[i] && i < S.step ? '✓' : `${i + 1}`), h('span', {}, n)))));
  const split = (S.step === 2 && showLive()) || (S.step > 2 && S.step <= 5);
  $('main').className = split ? 'split' : ''; $('stage').hidden = !split;
  $('panel').replaceChildren(...[riderStep, bikeStep, cameraStep, markStep, rideStep, jointStep, resultStep][S.step]().flat().filter(Boolean));
}
const actions = (...kids) => h('div', { className: 'actions' }, kids);
const field = (label, input, hint) => h('label', { className: 'f' }, label, input, hint && h('small', {}, hint));
function number(obj, key, { min, max, step = 1, optional = false, scale = 1 } = {}) {
  return h('input', { type: 'number', name: key, min, max, step, required: !optional, value: obj[key] == null ? '' : obj[key] / scale, oninput: (e) => { if (e.target.checkValidity()) obj[key] = e.target.value === '' ? null : +e.target.value * scale; } });
}
const select = (obj, key, options, cast = (x) => x) => h('select', { name: key, onchange: (e) => { obj[key] = cast(e.target.value); } }, Object.entries(options).map(([val, text]) => h('option', { value: val, selected: String(obj[key]) === val }, text)));
function nextIfValid(i) {
  const bad = $('panel').querySelector('input:invalid');
  if (bad) { const d = bad.closest('details'); if (d) d.open = true; bad.focus(); bad.reportValidity(); return; }
  store.set('rider', S.rider); store.set('bike', S.bike); go(i);
}

function riderStep() {
  const r = S.rider, set = new Set(r.symptoms);
  return [
    h('h1', {}, 'About the rider'),
    h('p', {}, 'Bike Fitter watches you pedal, measures your joint angles, and tells you which parts of the bike to move. Everything stays on this computer.'),
    h('div', { className: 'grid' },
      field('Riding style', select(r, 'style', Object.fromEntries(Object.entries(STYLES).map(([k, s]) => [k, s.name])))),
      field('Height (cm)', number(r, 'height', { min: 120, max: 220, scale: 10 }), 'Used to check that the measurements make sense.'),
      field('Flexibility', select(r, 'flexibility', { low: 'Low – cannot reach my toes', average: 'Average – fingertips reach my toes', high: 'High – palms reach the floor' }), 'Standing, knees straight.')),
    h('h2', {}, 'Any discomfort when riding?'),
    h('fieldset', { className: 'checks' }, Object.entries(SYMPTOMS).map(([k, t]) => h('label', {}, h('input', { type: 'checkbox', checked: set.has(k), onchange: (e) => { e.target.checked ? set.add(k) : set.delete(k); r.symptoms = [...set]; } }), t))),
    h('p', { className: 'note' }, 'This is a guide, not medical advice. See a clinician about pain that lasts or numbness that does not go away.'),
    actions(btn('Next: the bike', () => nextIfValid(1), 'main'), btn('Try the demo', () => { setSource(new DemoSource({ rollers: false })); Object.assign(S.bike, { support: 'trainer', crankLength: 172.5, rim: 622, tyre: 28, wheelbase: null }); go(2); })),
  ];
}

function bikeStep() {
  const b = S.bike, o = { optional: true, min: 0, max: 200 };
  return [
    h('h1', {}, 'About the bike'),
    h('p', { className: 'soft' }, 'These set the scale, so check them against the bike.'),
    h('div', { className: 'grid' },
      field('How is the bike held?', select(b, 'support', { trainer: 'Trainer (bike stays still)', rollers: 'Rollers (bike moves about)' })),
      field('Crank length (mm)', number(b, 'crankLength', { min: 130, max: 200, step: 0.5 }), 'Stamped inside the crank arm.'),
      field('Front wheel size', select(b, 'rim', { 622: '700c / 29"', 584: '650b / 27.5"', 559: '26"', 571: '650c' }, Number)),
      field('Tyre width (mm)', number(b, 'tyre', { min: 18, max: 80 }), 'Printed on the tyre. 1 inch is 25 mm.'),
      field('Wheelbase (mm), if known', number(b, 'wheelbase', { min: 850, max: 1400, optional: true }), 'From the maker’s size chart. Improves the scale.')),
    h('details', { className: 'panelbox', open: store.get('bikeMore', false), ontoggle: (e) => store.set('bikeMore', e.target.open) }, h('summary', {}, 'What can be adjusted', h('small', {}, 'Optional. It lets the advice fit your parts.')),
      h('p', { className: 'soft' }, 'Leave a box empty if you do not know. The advice then cannot warn you about that limit.'),
      h('h3', {}, 'Handlebar'), h('div', { className: 'grid' },
        field('Stem length (mm)', number(b, 'stemLength', { min: 30, max: 150, optional: true }), 'Leave empty for one-piece bars or a quill stem.'),
        field('Stem angle (°)', number(b, 'stemAngle', { min: -40, max: 40 }), 'Negative when it points down (most road stems: −6).'),
        field('Spacers under the stem (mm)', number(b, 'spacersBelow', { min: 0, max: 80 })),
        field('Spacers above the stem (mm)', number(b, 'spacersAbove', { min: 0, max: 80 }))),
      h('h3', {}, 'Saddle'), h('div', { className: 'grid' },
        field('Seatpost can go up (mm)', number(b, 'seatpostUp', o), 'Until its minimum-insertion mark.'),
        field('Seatpost can go down (mm)', number(b, 'seatpostDown', o)),
        field('Saddle can slide back (mm)', number(b, 'railsBack', { ...o, max: 60 }), 'Stay within the marks on the rails.'),
        field('Saddle can slide forward (mm)', number(b, 'railsForward', { ...o, max: 60 }))),
      h('h3', {}, 'Frame'), h('div', { className: 'grid' },
        field('Seat tube angle (°)', number(b, 'seatAngle', { min: 65, max: 82, step: 0.1 }), 'From the size chart; 73–74 is typical for road.'),
        field('Head tube angle (°)', number(b, 'headAngle', { min: 60, max: 76, step: 0.1 })))),
    actions(btn('Next: the camera', () => nextIfValid(2), 'main'), btn('Back', () => go(0))),
  ];
}

const GUIDE = `<svg class="guide" viewBox="0 0 520 210" role="img" aria-label="Camera position: level with the saddle, three to four metres away, square to the bike">
<g fill="none" stroke="currentColor" stroke-width="2"><g transform="translate(20 20)"><circle cx="35" cy="120" r="30"/><circle cx="135" cy="120" r="30"/><path d="M35 120 60 70 115 65 135 120M60 70 78 122 115 65M78 122H35M52 60h22M115 65v-10h14"/></g>
<path d="M215 170V95m-14 75 14-25 14 25"/><rect x="200" y="74" width="30" height="18" rx="3"/><path stroke-dasharray="5 5" d="M198 83H95"/></g>
<text x="20" y="195" font-size="14" fill="currentColor">Side: lens at saddle height, level</text>
<g fill="none" stroke="currentColor" stroke-width="2" transform="translate(300 0)"><path stroke-width="5" d="M30 40h150"/><path d="M160 26v28M55 35v10"/><rect x="92" y="142" width="26" height="18" rx="3"/><path stroke-dasharray="5 5" d="M105 140 38 42M105 140 172 42"/></g>
<text x="300" y="195" font-size="14" fill="currentColor">Above: same distance to both axles</text><text x="414" y="70" font-size="14" fill="currentColor">3–4 m</text></svg>`;
function guide() { const d = h('div'); d.innerHTML = GUIDE; return d; } // constant markup only

const checkList = (items) => h('ul', { className: 'status' }, items.map((c) => h('li', { className: c.status }, h('b', {}, c.label), c.msg)));
/** Problems in full; everything that is fine in one line. */
function checkSummary(items) {
  const rank = { bad: 0, warn: 1, unknown: 2 }, todo = items.filter((c) => c.status !== 'ok').sort((x, y) => rank[x.status] - rank[y.status]), fine = items.filter((c) => c.status === 'ok');
  const n = todo.filter((c) => c.status !== 'unknown').length;
  return [
    h('p', { className: `verdict ${n ? 'warn' : todo.length ? '' : 'ok'}` }, n ? `${n} thing${n > 1 ? 's' : ''} to improve` : todo.length ? 'Good so far' : 'The picture looks good'),
    todo.length ? checkList(todo) : '',
    fine.length ? h('p', { className: 'fine' }, `✓ ${fine.map((c) => c.label).join(' · ')}`) : '',
  ];
}
const icon = (body) => { const d = h('span', { className: 'icon' }); d.innerHTML = `<svg viewBox="0 0 48 48" width="44" height="44" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`; return d; }; // constant markup only
const ICONS = {
  phone: '<rect x="14" y="5" width="20" height="38" rx="4"/><path d="M22 37h4"/>',
  webcam: '<circle cx="24" cy="20" r="14"/><circle cx="24" cy="20" r="5"/><path d="M14 43h20M24 34v9"/>',
  file: '<rect x="5" y="10" width="38" height="28" rx="4"/><path d="M20 18v12l10-6z"/>',
};
const cam = { choosing: false, mode: null, status: '' }; // which part of the camera step to show
const showLive = () => !!S.source && !cam.choosing;
async function use(get) {
  try {
    const s = await get(); if (!s) return;
    const was = S.source; // a phone that dropped and came back: carry on, keep the marks
    if (s.phone && was?.phone && !cam.choosing && was.width && (work.width / work.height).toFixed(2) === (s.width / s.height).toFixed(2)) { S.source = s; was.stop(); toast(Object.keys(S.marks).length ? 'Phone reconnected. If it moved, mark the bike again.' : 'Phone reconnected.'); return; }
    if (!s.phone) { S.link?.close(); S.link = null; }
    setSource(s); S.level = null; cam.choosing = false; cam.mode = null; if (S.step === 2) go(2);
  } catch (e) { toast(e.name === 'NotAllowedError' ? MAC ? 'Camera access was blocked. Allow it in System Settings › Privacy & Security › Camera, for your browser, and try again.' : 'Camera access was blocked. Allow it in the address bar and try again.' : e.name === 'NotFoundError' ? 'No webcam was found. Plug one in, or use a phone.' : `Could not open it: ${e.message || e.name}`); }
}
const deviceOf = (s) => s.el.srcObject?.getVideoTracks()[0]?.getSettings().deviceId;
async function useWebcam(id) {
  const saved = store.get('webcam', null);
  await use(async () => {
    let s; if (id) s = await openWebcam(id); else { try { s = await openWebcam(saved || undefined); } catch (e) { if (!saved || e.name === 'NotAllowedError') throw e; s = await openWebcam(); } }
    s.webcam = true; if (id) store.set('webcam', id); return s;
  });
}
async function usePhone() {
  S.link?.close(); S.link = null; cam.mode = 'phone'; cam.status = 'Waiting for the phone…';
  const tell = (t) => { cam.status = t; const e = $('phone-status'); if (e) e.textContent = t; else toast(t); };
  try {
    S.link = await openPhoneLink({
      onStream: (st) => use(async () => Object.assign(await fromStream(st, 'Phone'), { phone: true })), onLevel: (l) => { S.level = l; },
      onState: (s) => { const m = { 'phone-open': 'Phone found. Now tap “Start camera” on it.', disconnected: 'Phone connection interrupted.', failed: 'The phone could not connect. Try home Wi-Fi or a phone hotspot.', expired: 'The phone link expired. Go back and choose the phone again.' }[s]; if (m) tell(m); },
    });
  } catch { cam.mode = null; toast('Could not make a phone link.'); }
  if (S.step === 2) go(2);
}
function cameraStep() { return showLive() ? cameraLive() : cam.mode === 'phone' && S.link ? cameraPhone() : cameraChoose(); }

/** 1 of 3: one question, three answers. */
function cameraChoose() {
  const file = h('input', { type: 'file', accept: 'video/*', hidden: true, onchange: (e) => e.target.files[0] && use(() => openFile(e.target.files[0])) });
  const card = (id, title, text, onclick, tag) => h('button', { type: 'button', className: 'card', onclick }, icon(ICONS[id]), h('b', {}, title), h('span', {}, text), tag ? h('em', {}, tag) : '');
  return [
    h('h1', {}, 'What will film you?'),
    h('p', { className: 'soft' }, 'It stands to the side of the bike, 3–4 m away, at saddle height.'),
    h('div', { className: 'cards' },
      card('phone', 'Use a phone', 'Best picture, and easy to place. No app needed.', usePhone, 'Recommended'),
      card('webcam', 'Use a webcam', 'One that you can move to the side of the bike.', () => useWebcam()),
      card('file', 'Open a video', 'A side-on ride you have already filmed.', () => file.click())), file,
    h('p', { className: 'soft' }, 'Just looking? ', h('button', { type: 'button', className: 'link', onclick: () => use(() => new DemoSource({ rollers: rollers() })) }, 'Use the demo rider')),
    actions(S.source ? btn(`Keep using: ${S.source.label}`, () => { cam.choosing = false; go(2); }, 'main') : '', btn('Back', () => go(1))),
  ];
}
/** 2 of 3, for phones only: connect it. */
function cameraPhone() {
  const links = S.link.links, leave = () => { S.link?.close(); S.link = null; cam.mode = null; go(2); };
  if (!links.length) return [h('h1', {}, 'Connect your phone'), h('p', { className: 'note' }, 'This computer is not on a network, so a phone cannot reach it. Join Wi-Fi and try again.'), actions(btn('Choose something else', leave))];
  const code = h('div', { className: 'code' }), pick = (l) => code.replaceChildren(h('img', { className: 'qr', src: l.qr, alt: 'Code to scan with the phone' }), h('p', { className: 'url soft' }, l.url)); pick(links[0]);
  return [
    h('h1', {}, 'Connect your phone'),
    h('div', { className: 'connect' }, code, h('div', {},
      h('ol', { className: 'how' }, h('li', {}, h('b', {}, 'Join the same Wi-Fi'), 'as this computer.'), h('li', {}, h('b', {}, 'Scan the code'), 'with the phone’s camera and open the link.'),
        h('li', {}, h('b', {}, 'Accept the warning'), 'Choose “Advanced” or “Show details”, then continue. It appears because this computer made its own certificate.'), h('li', {}, h('b', {}, 'Tap “Start camera”'), 'and turn the phone sideways.')),
      h('p', { className: 'waiting', id: 'phone-status', role: 'status' }, cam.status))),
    h('details', {}, h('summary', {}, 'Page not loading on the phone?'),
      h('ol', {}, h('li', {}, 'Check that the phone is on Wi-Fi, not mobile data.'), h('li', {}, 'Turn off any VPN on both.'),
        MAC ? h('li', {}, 'In System Settings, look at Network › Firewall: if it is on, allow Bike Fitter. Then look at Privacy & Security › Local Network: turn on your browser.')
          : h('li', {}, 'Windows Firewall may be blocking it, often without asking. Open PowerShell as administrator and run this once:',
          h('code', { className: 'cmd' }, `New-NetFirewallRule -DisplayName 'Bike Fitter phone camera' -Direction Inbound -Action Allow -Protocol TCP -LocalPort ${new URL(links[0].url).port || 443} -RemoteAddress LocalSubnet`))),
      links.length > 1 ? field('Or try another address', h('select', { onchange: (e) => pick(links[e.target.value]) }, links.map((l, i) => h('option', { value: i }, new URL(l.url).hostname)))) : '',
      h('p', { className: 'soft' }, 'No administrator rights? Use a webcam, or film with the phone, copy the video here and choose “Open a video”.')),
    actions(btn('Choose something else', leave)),
  ];
}
/** 3 of 3: check the picture. */
function cameraLive() {
  const checks = h('div', { className: 'checkbox' }, h('p', { className: 'verdict' }, 'Checking the picture…')), src = S.source, real = src.live && !src.demo, other = h('div');
  if (src.webcam) listCameras().then((c) => { if (c.length > 1) other.replaceChildren(field('Webcam', h('select', { onchange: (e) => useWebcam(e.target.value) }, c.map((d, i) => h('option', { value: d.deviceId, selected: d.deviceId === deviceOf(src) }, d.label || `Camera ${i + 1}`))))); }).catch(() => {});
  runCamera(checks);
  const roll = h('input', { type: 'checkbox', checked: S.demoRollers, onchange: (e) => { S.demoRollers = e.target.checked; S.bike.support = S.demoRollers ? 'rollers' : 'trainer'; use(() => new DemoSource({ rollers: S.demoRollers })); } });
  return [
    h('h1', {}, 'Check the picture'),
    h('div', { className: 'using' }, h('span', {}, `Using: ${src.label}`), h('button', { type: 'button', className: 'link', onclick: () => { cam.choosing = true; go(2); } }, 'Change')),
    other, src.demo ? h('label', { className: 'tick' }, roll, 'Put the demo bike on rollers') : '',
    checks,
    h('details', { open: real && !store.get('placed', false) }, h('summary', {}, 'Where to put the camera'), guide(),
      h('p', { className: 'soft' }, 'To check that it is square, measure from the lens to each wheel axle. The two distances should match within 5 cm.')),
    src.demo ? '' : h('details', { open: S.stickers.on }, h('summary', {}, 'More options'), stickerBox(),
      field('Pose model', h('select', { onchange: (e) => { S.model = e.target.value; store.set('model', S.model); go(2); } }, [['heavy', 'Heavy – most accurate'], ['full', 'Full – faster']].map(([k, t]) => h('option', { value: k, selected: S.model === k }, t))), 'Choose “Full” if the frame rate is low.')),
    actions(btn('Next: mark the bike', () => { if (real) store.set('placed', true); go(3); }, 'main'), btn('Back', () => go(1))),
  ];
}
function stickerBox() {
  const st = S.stickers, c = st.colour;
  return h('div', {}, h('label', { className: 'tick' }, h('input', { type: 'checkbox', checked: st.on, onchange: (e) => { st.on = e.target.checked; go(2); } }), 'I am wearing coloured stickers'),
    h('p', { className: 'soft' }, 'They make the joints more accurate. Use 2–3 cm round stickers in one bright colour, on the hip bone, outer knee, ankle bone, shoulder tip, outer elbow and wrist.'),
    st.on ? h('p', { className: 'note' }, c ? 'Sticker colour set. Click another sticker to change it.' : 'Now click one of the stickers in the picture.') : '');
}
async function runCamera(checks) {
  if (S.stickers.on) {
    view.className = 'aim';
    view.onpointerdown = (e) => {
      const c = sampleColour(wc.getImageData(0, 0, work.width, work.height), at(e));
      if (!c || !isUsableColour(c)) return toast('That colour is too grey or dark to follow. Use a brighter sticker.');
      S.stickers.colour = c; render();
    };
  }
  await needEngine();
  let last = 0, fps = 0, shown = 0, seen = 0;
  loop((t) => {
    const a = performance.now(), d = detect(); show();
    if (d) skeleton(d.j, d.vis >= 0.6 ? '#5fd38d' : '#ffc21a', d.far);
    if (last && ++seen > 4) fps = fps ? fps * 0.9 + 0.1 * (1000 / Math.max(1, a - last)) : 1000 / Math.max(1, a - last);
    last = a;
    if (a - shown > 500) {
      shown = a;
      checks.replaceChildren(...checkSummary(checkCamera({ width: S.source.width, height: S.source.height, fps, stats: imageStats(gray().img), body: d && { points: Object.values(d.j).map((p) => v(p.x * S.source.width / work.width, p.y * S.source.height / work.height)), vis: d.vis }, level: S.level })).filter(Boolean));
    }
  });
}

// ---------- marking ----------
const MARKS = [
  ['rearAxle', 'Rear axle', 'Centre of the rear axle. With the wheel off, use the trainer axle.'],
  ['frontAxle', 'Front axle', 'Centre of the front hub.'],
  ['bb', 'Bottom bracket', 'Centre of the crank axle.'],
  ['wheelTop', 'Front tyre, top', 'Outer edge of the tyre at its highest point.'],
  ['wheelBottom', 'Front tyre, bottom', 'Where the tyre touches the ground or block.'],
  ['wheelFront', 'Front tyre, front edge', 'Outer edge, level with the axle. Checks that the camera is square.', true],
  ['wheelRear', 'Front tyre, rear edge', 'Outer edge, level with the axle.', true],
  ['saddleNose', 'Saddle nose', 'Front tip, on the top surface.', true],
  ['saddleTail', 'Saddle tail', 'Back edge, on the top surface.', true],
  ['bar', 'Hand position', 'Where the palm rests: brake hoods, grips or arm pads.', true],
];
const TRACKS = [
  ['trackA', 'Follow point 1', 'A clear spot on the frame that nothing passes in front of. A taped black-and-white square works best.'],
  ['trackB', 'Follow point 2', 'Another spot, far from the first.'],
  ['trackC', 'Follow point 3', 'A third spot, for example on the head tube.', true],
];
const at = (e) => { const r = view.getBoundingClientRect(); return v(((e.clientX - r.left) * view.width) / r.width, ((e.clientY - r.top) * view.height) / r.height); };
function drawLoupe(c, img, p) {
  const x = c.getContext('2d'), z = 4, n = c.width / z; x.imageSmoothingEnabled = false; x.fillStyle = '#000'; x.fillRect(0, 0, c.width, c.height);
  x.drawImage(img, p.x - n / 2, p.y - n / 2, n, n, 0, 0, c.width, c.height);
  x.strokeStyle = '#ffc21a'; x.lineWidth = 1.5; x.beginPath(); x.moveTo(c.width / 2, 0); x.lineTo(c.width / 2, c.height); x.moveTo(0, c.height / 2); x.lineTo(c.width, c.height / 2); x.stroke();
}
/** Drag, click-to-place and arrow keys for a set of named points. */
function pointEditor({ img, get, set, names, current, select: pick, draw, loupe }) {
  let drag = null;
  view.className = 'aim'; view.tabIndex = 0;
  const redraw = (p) => { show(img); draw(); if (p) drawLoupe(loupe, img, p); };
  view.onpointerdown = (e) => {
    const p = at(e), hit = names().filter((k) => get(k)).map((k) => [k, dist(get(k), p)]).sort((a, b) => a[1] - b[1])[0];
    drag = hit && hit[1] < 16 * U() ? hit[0] : current(); if (!drag) return;
    view.setPointerCapture(e.pointerId); if (drag !== current()) pick(drag, false); if (!(hit && hit[1] < 16 * U())) set(drag, p); redraw(get(drag));
  };
  view.onpointermove = (e) => { const p = at(e); if (drag) set(drag, p); redraw(p); };
  view.onpointerup = () => { const d = drag; drag = null; if (d) pick(d, true); };
  view.onkeydown = (e) => {
    const m = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key], k = current(); if (!m || !k) return;
    e.preventDefault(); const q = get(k) || v(view.width / 2, view.height / 2), s = e.shiftKey ? 10 : 1; set(k, v(q.x + m[0] * s, q.y + m[1] * s)); redraw(get(k));
  };
  redraw(get(current()) || get(names().find((k) => get(k))) || v(view.width / 2, view.height / 2));
  return redraw;
}
function markStep() {
  const defs = [...MARKS, ...(rollers() ? TRACKS : [])], names = defs.map((d) => d[0]);
  const loupe = h('canvas', { className: 'loupe', width: 180, height: 180 }), list = h('div'), info = h('div'), now = h('div', { role: 'status' });
  const nextBtn = btn('Next: ride', () => go(4), 'main');
  let cur = names.find((n) => !S.marks[n]) || null;
  const update = () => {
    S.frame = buildBikeFrame(S.marks, hw());
    const chip = ([k, label]) => h('button', { type: 'button', className: `chip ${S.marks[k] ? 'ok' : ''}`, ariaPressed: k === cur, onclick: () => { cur = k; update(); redraw?.(S.marks[k]); } }, label);
    const must = defs.filter((d) => !d[3]), extra = defs.filter((d) => d[3]), C = defs.find((d) => d[0] === cur);
    now.replaceChildren(...(C ? [h('b', {}, C[1]), h('p', {}, C[2])] : [h('b', {}, 'All marked'), h('p', {}, 'Drag any dot to adjust it.')]));
    list.replaceChildren(h('h2', {}, `Needed (${must.filter((d) => S.marks[d[0]]).length} of ${must.length})`), h('div', { className: 'chips' }, must.map(chip)), h('h2', {}, 'Recommended'), h('div', { className: 'chips' }, extra.map(chip)));
    const need = defs.filter((d) => !d[3] && !S.marks[d[0]]); nextBtn.disabled = need.length > 0;
    if (S.frame.ok) {
      const st = bikeSetup(S.frame.points, S.bike.seatAngle), f = (x) => `${Math.round(x)} mm`;
      const c = checkCamera({ width: S.still.width, height: S.still.height, marks: S.marks, frame: S.frame }).filter((x) => ['yaw', 'aim', 'tilt', 'scale'].includes(x.id));
      const rows = [['Wheelbase', f(S.frame.wheelbase)], st.saddleHeight && ['Saddle height from crank axle', f(st.saddleHeight)], st.saddleTilt != null && ['Saddle tilt', `${Math.abs(st.saddleTilt).toFixed(1)}° nose ${st.saddleTilt >= 0 ? 'up' : 'down'}`], st.barDrop != null && ['Saddle to hands, drop', f(st.barDrop)], st.barReach != null && ['Saddle nose to hands', f(st.barReach)]].filter(Boolean);
      info.replaceChildren(h('h2', {}, 'Measured bike'), h('table', {}, h('tbody', {}, rows.map(([a, b]) => h('tr', {}, h('td', {}, a), h('td', { className: 'n' }, b))))), checkList(c));
    } else info.replaceChildren();
  };
  let redraw = null;
  const freeze = () => {
    stopLoop(); if (S.source.demo) { S.source.rider = false; S.source.draw(0); } grab(); if (S.source.demo) S.source.rider = true;
    S.still = document.createElement('canvas'); S.still.width = work.width; S.still.height = work.height; S.still.getContext('2d').drawImage(work, 0, 0);
  };
  const start = () => {
    redraw = pointEditor({
      img: S.still, loupe, names: () => names, current: () => cur, get: (k) => S.marks[k],
      set: (k, p) => { S.marks[k] = p; S.raw = S.plan = null; }, select: (k, done) => { cur = done && k === cur ? names.find((n) => !S.marks[n]) || k : k; update(); },
      draw: () => {
        const m = S.marks;
        if (m.wheelTop && m.wheelBottom && m.frontAxle) { vc.strokeStyle = '#ffc21a99'; vc.lineWidth = 2 * U(); vc.beginPath(); vc.arc(m.frontAxle.x, m.frontAxle.y, dist(m.wheelTop, m.wheelBottom) / 2, 0, 7); vc.stroke(); }
        for (const k of names) if (m[k]) dot(m[k], k === cur ? '#fff' : '#ffc21a', k === cur ? 7 : 5);
      },
    });
  };
  if (!S.still) freeze();
  queueMicrotask(() => { start(); update(); });
  const again = Object.keys(S.marks).length > 0 && S.remeasure;
  return [
    h('h1', {}, 'Mark the bike'),
    h('p', {}, again ? 'The picture is new. Marks were kept: drag the saddle and hand marks to their new places.' : 'Get off the bike so the saddle can be seen. Then click the point named below. Drag a dot to adjust it, or use the arrow keys.'),
    h('div', { className: 'aimbox' }, loupe, now),
    h('div', { className: 'row' }, btn('Take a new picture', async () => { await S.source.next(); freeze(); start(); update(); }), S.source.demo ? btn('Place marks for me', () => { S.marks = S.source.marks(); if (!rollers()) for (const [k] of TRACKS) delete S.marks[k]; cur = null; update(); redraw(S.marks.saddleNose); }) : ''),
    list, info,
    actions(nextBtn, btn('Back', () => go(2))),
  ];
}

// ---------- ride ----------
function rideStep() {
  const bar = h('progress', { max: 1, value: 0, ariaLabel: 'Progress' }), live = h('div', { className: 'live' }), msg = h('p', { role: 'status' });
  const secs = h('select', { onchange: (e) => { S.seconds = +e.target.value; } }, [20, 40, 60].map((s) => h('option', { value: s, selected: S.seconds === s }, `${s} seconds`)));
  const startB = btn('Start', () => run(), 'main');
  const tell = (d, f) => {
    const j = Object.fromEntries(Object.entries(d.j).map(([k, p]) => [k, f.toBike(p)]));
    const cell = (n, x) => h('div', {}, h('span', {}, n), h('div', { className: 'stat' }, `${Math.round(x)}°`));
    live.replaceChildren(cell('Knee bend', flexionAt(j.hip, j.knee, j.ankle)), cell('Back', elevation(j.hip, j.shoulder)), cell('Elbow bend', flexionAt(j.shoulder, j.elbow, j.wrist)));
  };
  let tracker = null, tk = 1;
  const arm = () => {
    tracker = null; if (!rollers()) return true;
    const g = gray(S.still); tk = g.k;
    tracker = new PatchTracker(g.img, TRACKS.map(([k]) => S.marks[k]).filter(Boolean).map((p) => v(p.x * tk, p.y * tk))); tracker.lost = 3;
    return tracker.ok;
  };
  const place = () => {
    if (!tracker) return S.frame;
    const T = tracker.update(gray().img); return T && movedFrame(S.frame, { ...T, tx: T.tx / tk, ty: T.ty / tk });
  };
  const idle = () => { let n = 0; const legs = new LegTracker(S.bike.crankLength); loop((t) => { const f = place(), d = detect({ legs, t, f }); show(); if (d) skeleton(d.j, undefined, d.far); if (f && d && n++ % 5 === 0) tell(d, f); if (tracker) msg.textContent = f ? 'Following the bike.' : 'Looking for the bike: check the follow points are not covered.'; }); };
  async function run() {
    startB.disabled = true; if (!(await needEngine())) { startB.disabled = false; return; }
    if (S.source.live) for (let c = 5; c > 0; c--) { $('big').hidden = false; $('big').textContent = c; await new Promise((r) => setTimeout(r, S.source.demo ? 200 : 1000)); if (S.step !== 4) return; }
    $('big').hidden = true; msg.textContent = 'Measuring. Keep a steady, normal rhythm.';
    const frames = [], snaps = [], legs = new LegTracker(S.bike.crankLength); let t0 = null, lost = 0, found = 0; arm(); S.source.begin();
    const limit = S.source.live ? S.seconds : Math.min(S.seconds, S.source.duration || S.seconds);
    const finish = () => { S.source.end?.(); const swapped = settleLegs(frames, legs); S.ride = { frames, swapped, snaps, lost, stickerRate: found / Math.max(1, frames.length) / STICKER_JOINTS.length }; analyse(msg, startB, idle); };
    await loop((t) => {
      t0 ??= t; const f = place(), d = detect({ legs, t: t - t0, f }); show();
      if (!f) lost++;
      if (d && f) {
        skeleton(d.j, undefined, d.far); found += d.found || 0;
        const rec = { t: t - t0, j: Object.fromEntries(Object.entries(d.j).map(([k, p]) => [k, f.toBike(p)])), vis: d.vis, swapped: d.swapped, hit: d.hit, seen: d.seen };
        frames.push(rec);
        if (frames.length % 6 === 0) tell(d, f);
        // Keep pictures for the joint check, spread over the whole ride.
        if (d.vis >= 0.5) {
          const c = document.createElement('canvas'); c.width = work.width; c.height = work.height; c.getContext('2d').drawImage(work, 0, 0);
          snaps.push({ rec, img: c, f }); if (snaps.length > 48) snaps.shift();
        }
      }
      bar.value = (t - t0) / limit;
      if (t - t0 >= limit) { setTimeout(finish); return false; }
      return true;
    });
    if (!S.source.live && S.step === 4 && t0 !== null && !S.raw && startB.disabled && bar.value < 1) finish();
  }
  const ready = arm();
  needEngine().then(() => S.step === 4 && !startB.disabled && idle());
  return [
    h('h1', {}, 'Ride'),
    h('ol', { className: 'how' }, ['Warm up for 5 minutes, in the shoes and shorts you ride in.', 'Choose a gear you could hold for an hour, at 80–90 turns a minute.', 'Put your hands where they usually rest and look ahead.', 'Press Start, then ride until the bar is full.'].map((t) => h('li', {}, t))),
    ready ? '' : h('p', { className: 'note bad' }, 'The follow points cannot be tracked. Go back and pick spots with clear contrast.'),
    field('Measure for', secs), live, bar, msg, actions(startB, btn('Back', () => go(3))),
  ];
}
/** Looks back over the whole ride to settle which leg is which. Returns how many pictures had them swapped. */
function settleLegs(frames, legs) {
  if (legs.frames.length !== frames.length) return 0; // the demo has only one leg to follow
  let n = 0;
  legs.resolve().forEach((r, i) => {
    const f = frames[i], keep = r.swapped === f.swapped ? f.hit || [] : []; // stickers beat the model, if on the right leg
    f.j = { ...f.j, ...Object.fromEntries(['knee', 'ankle', 'heel', 'toe'].filter((k) => !keep.includes(k)).map((k) => [k, r.j[k]])) };
    f.vis = r.ok ? f.seen[r.swapped ? 1 : 0] : Math.min(f.vis, 0.4); f.legsLost = !r.ok; if (r.swapped) n++;
  });
  return n;
}
function analyse(msg, startB, idle) {
  const r = analyseRide(S.ride.frames, { crankLength: S.bike.crankLength });
  if (!r.ok) { startB.disabled = false; msg.textContent = r.error; S.raw = null; idle(); return; }
  S.raw = r; S.plan = null;
  const phase = new Map(r.usableFrames.map((f, i) => [f, r.phases[i]]));
  const pool = S.ride.snaps.filter((s) => phase.has(s.rec));
  // The extra one before the top matters: the model's knee error changes fast there.
  S.keys = [180, 315, 0, 90, 270].flatMap((want) => {
    const best = pool.map((s) => ({ s, d: Math.abs(angDiff(phase.get(s.rec), want)) })).sort((a, b) => a.d - b.d)[0];
    if (!best || best.d > 30) return [];
    const p = phase.get(best.s.rec), pts = Object.fromEntries(JOINTS.map((k) => [k, best.s.f.toImage(strokeAt(r.stroke, p, k))]));
    return [{ want, phase: p, t: best.s.rec.t, img: best.s.img, f: best.s.f, pts, done: false }];
  });
  S.ride.snaps = [];
  go(5);
}

// ---------- joint check ----------
const JOINT_HELP = {
  hip: ['Hip', 'The bony bump at the side of the hip, where the leg turns. Not the waistband.'], knee: ['Knee', 'Centre of the outer knee, at the joint line.'], ankle: ['Ankle', 'The outer ankle bone.'],
  heel: ['Heel', 'Back of the shoe, just above the sole.'], toe: ['Toe', 'Front tip of the shoe.'], shoulder: ['Shoulder', 'The bony tip on top of the outer shoulder.'], elbow: ['Elbow', 'The outer elbow bone.'], wrist: ['Wrist', 'Middle of the wrist.'],
};
const POS = { 180: 'Pedal at the bottom', 0: 'Pedal at the top', 90: 'Pedal forward', 270: 'Pedal back', 315: 'Pedal nearly at the top' };
let keyIndex = 0;
function jointStep() {
  if (!S.keys.length) return [h('h1', {}, 'Check joints'), h('p', {}, 'No clear pictures were kept.'), btn('See results', () => { compute(); go(6); }, 'main')];
  keyIndex = Math.min(keyIndex, S.keys.length - 1);
  const K = S.keys[keyIndex], loupe = h('canvas', { className: 'loupe', width: 180, height: 180 }), list = h('div'), now = h('div', { role: 'status' }); let cur = 'hip', redraw;
  const update = () => {
    now.replaceChildren(h('b', {}, JOINT_HELP[cur][0]), h('p', {}, JOINT_HELP[cur][1]));
    list.replaceChildren(h('div', { className: 'chips' }, Object.entries(JOINT_HELP).map(([k, [n]]) => h('button', { type: 'button', className: 'chip', ariaPressed: k === cur, onclick: () => { cur = k; update(); redraw(K.pts[k]); } }, n))));
  };
  queueMicrotask(() => {
    redraw = pointEditor({ img: K.img, loupe, names: () => JOINTS, current: () => cur, get: (k) => K.pts[k], set: (k, p) => { K.pts[k] = p; K.touched = true; }, select: (k) => { cur = k; update(); }, draw: () => { skeleton(K.pts); dot(K.pts[cur], '#fff', 7); } });
    update();
  });
  const left = S.keys.filter((k) => !k.done).length;
  const confirm = () => { K.done = true; seedRest(); const n = S.keys.findIndex((k) => !k.done); if (n < 0) { compute(); go(6); } else { keyIndex = n; go(5); } };
  return [
    h('h1', {}, POS[K.want]),
    h('p', {}, 'The pose model is often 10° out. Drag each dot onto the real joint. These corrections apply to your whole ride, so they matter more than anything else here.'),
    h('div', { className: 'tabs' }, h('span', {}, `Picture ${keyIndex + 1} of ${S.keys.length}`), S.keys.map((k, i) => h('button', { type: 'button', className: k.done ? 'done' : '', title: POS[k.want], ariaLabel: POS[k.want], ariaPressed: i === keyIndex, onclick: () => { keyIndex = i; go(5); } }, k.done ? '✓' : `${i + 1}`))),
    h('div', { className: 'aimbox' }, loupe, now), list,
    h('p', { className: 'links' }, h('button', { type: 'button', className: 'link', onclick: () => { compute(); go(6); } }, 'Skip checking')),
    S.source?.demo ? h('div', { className: 'row' }, btn('Snap to the demo rider’s joints', () => {
      let best = null; // the demo knows the truth: match it to this crank angle
      for (let t = 0; t < 60 / 82; t += 0.002) { const j = S.source.truth(t), b = v(j.heel.x + 0.72 * (j.toe.x - j.heel.x), j.heel.y + 0.72 * (j.toe.y - j.heel.y)); const a = Math.atan2(b.x - S.raw.circle.c.x, b.y - S.raw.circle.c.y) * 180 / Math.PI, d = Math.abs(angDiff(a, K.phase)); if (!best || d < best.d) best = { d, j }; }
      for (const k of JOINTS) K.pts[k] = K.f.toImage(best.j[k]); K.touched = true; redraw(K.pts[cur]);
    })) : '',
    actions(btn(left > 1 || !K.done ? 'These are right' : 'See results', confirm, 'main'), btn('Ride again', () => go(4))),
  ];
}
const fixes = (keys) => correctionsFrom(S.raw.stroke, keys.map((k) => ({ phase: k.phase, pts: Object.fromEntries(JOINTS.map((n) => [n, k.f.toBike(k.pts[n])])) })));
/** Start the unchecked pictures from what the checked ones taught us. */
function seedRest() {
  const c = fixes(S.keys.filter((k) => k.done));
  for (const k of S.keys) if (!k.done && !k.touched) for (const n of JOINTS) {
    const p = strokeAt(S.raw.stroke, k.phase, n), o = correctionAt(c, k.phase, n); k.pts[n] = k.f.toImage(v(p.x + o.x, p.y + o.y));
  }
}
function compute() {
  const done = S.keys.filter((k) => k.done);
  const corrections = fixes(done);
  S.method = done.length >= 3 ? (S.stickers.on && S.ride.stickerRate > 0.8 ? 'marker' : 'corrected') : 'raw';
  S.analysis = analyseRide(S.ride.frames, { crankLength: S.bike.crankLength, corrections });
  S.setup = bikeSetup(S.frame.points, S.bike.seatAngle);
  S.plan = buildPlan({ analysis: S.analysis, targets: targetsFor(S.rider), setup: S.setup, hw: hw(), method: S.method, symptoms: S.rider.symptoms });
  const hist = store.get('history', []);
  hist.push({ at: new Date().toISOString(), demo: !!S.source?.demo, method: S.method, style: S.rider.style, metrics: S.analysis.metrics, saddleHeight: S.setup.saddleHeight, barDrop: S.setup.barDrop });
  store.set('history', hist.slice(-50));
}

// ---------- results ----------
function compareFigure() {
  const NS = 'http://www.w3.org/2000/svg', el = (n, a) => { const e = document.createElementNS(NS, n); for (const [k, x] of Object.entries(a)) e.setAttribute(k, x); return e; };
  const a = S.analysis.stroke, b = S.plan.predictedStroke, at180 = (s) => Object.fromEntries(JOINTS.map((k) => [k, strokeAt(s, 180, k)])), A = at180(a), B = at180(b);
  const P = S.frame.points, r = hw().wheelDiameter / 2, all = [...Object.values(A), ...Object.values(B), v(P.rearAxle.x - r, P.rearAxle.y - r), v(P.frontAxle.x + r, 0)];
  const x0 = Math.min(...all.map((p) => p.x)) - 40, x1 = Math.max(...all.map((p) => p.x)) + 40, y0 = Math.min(...all.map((p) => p.y)) - 20, y1 = Math.max(...all.map((p) => p.y)) + 60;
  const svg = el('svg', { viewBox: `${x0} ${-y1} ${x1 - x0} ${y1 - y0}`, class: 'compare', role: 'img', 'aria-label': 'Position now and after the changes, pedal at the bottom' });
  for (const w of [P.rearAxle, P.frontAxle]) svg.append(el('circle', { cx: w.x, cy: -w.y, r: r - 8, fill: 'none', stroke: 'var(--line)', 'stroke-width': 14 }));
  const path = (j) => ['wrist', 'elbow', 'shoulder', 'hip', 'knee', 'ankle', 'heel', 'toe'].map((k, i) => `${i ? 'L' : 'M'}${j[k].x.toFixed(1)} ${(-j[k].y).toFixed(1)}`).join('');
  const line = (j, col, w) => { svg.append(el('path', { d: path(j), fill: 'none', stroke: col, 'stroke-width': w, 'stroke-linejoin': 'round', 'stroke-linecap': 'round' })); for (const k of JOINTS) svg.append(el('circle', { cx: j[k].x, cy: -j[k].y, r: w, fill: col })); };
  line(A, 'var(--soft)', 9); if (S.plan.steps.some((s) => s.part !== 'saddle-tilt')) line(B, 'var(--accent)', 12);
  return svg;
}
function resultStep() {
  const p = S.plan, q = S.analysis.quality, err = ANGLE_ERROR[S.method], fmt = (x, u) => (Number.isFinite(x) ? `${Math.round(x)}${u}` : '–');
  const word = { ok: 'In range', borderline: 'Borderline', off: 'Out of range', unknown: 'Not seen' };
  const odd = checkBody(bodyModel(S.analysis.stroke), S.rider.height), names = { thigh: 'thigh', shank: 'lower leg', trunk: 'torso', upperArm: 'upper arm', forearm: 'forearm' };
  const past = store.get('history', []).slice(-6).reverse();
  const moved = p.steps.some((s) => s.part !== 'saddle-tilt');
  return [
    h('h1', {}, p.steps.length ? 'What to change' : 'Your position looks good'),
    p.steps.length ? h('p', {}, 'Work from the top. Do one step, then measure again: each change affects the ones after it.') : h('p', {}, S.method === 'raw' ? 'Nothing is clearly out of range, but the joints were not checked, so small problems could be hidden.' : 'Nothing is clearly out of range. If something still hurts, note it on the first step and measure again.'),
    h('ol', { className: 'plan' }, p.steps.map((s) => h('li', { 'data-part': s.part }, h('h3', {}, s.title), h('p', {}, `Why: ${s.why}.`), s.detail ? h('p', {}, s.detail) : '', s.first ? h('p', {}, s.first) : ''))),
    p.notes.map((n) => h('p', { className: 'note' }, n)),
    h('div', { className: 'row' },
      p.steps.length || !S.source ? btn('I made a change: measure again', () => again(), 'main') : btn('Measure again', () => again()),
      S.source?.demo && p.steps.length ? btn('Make these changes on the demo bike', () => { const c = p.change, tilt = p.steps.find((s) => s.part === 'saddle-tilt'); S.source.adjust({ ...c, saddleUp: Math.max(-10, Math.min(10, c.saddleUp)), saddleTilt: tilt ? tilt.delta : 0 }); again(); S.marks = S.source.marks(); if (!rollers()) for (const [k] of TRACKS) delete S.marks[k]; go(3); }) : '',
      ),
    h('p', { className: 'links' }, [['Improve the joint check', () => go(5)], ['Save as file', save], ['Print', () => print()]].map(([t, f]) => h('button', { type: 'button', className: 'link', onclick: f }, t))),
    h('h2', {}, 'Your angles'),
    p.table.some((r) => r.status === 'off') ? h('p', {}, 'You do not need to fix each line on its own: the steps above already aim at all of them. Do step 1, measure again, and stop once nothing is out of range and you are comfortable.') : '',
    h('div', { className: 'scroll' }, h('table', { id: 'angles' }, h('thead', {}, h('tr', {}, ['Measurement', 'Now', 'Target', 'After changes', 'What to do'].map((t) => h('th', {}, t)))), h('tbody', {}, p.table.map((r) => h('tr', { 'data-key': r.key }, h('td', {}, r.label), h('td', { className: 'n' }, fmt(r.value, r.unit)), h('td', { className: 'n' }, `${r.range.map(Math.round).join(' to ')}${r.unit}`), h('td', { className: 'n' }, fmt(p.prediction[r.key], r.unit)), h('td', { className: 'todo' }, h('b', { className: `${r.status}-t` }, word[r.status]), r.todo ? h('small', {}, r.todo) : '')))))),
    h('p', { className: 'soft' }, `Likely error of each angle: about ±${err}°. “Borderline” means the miss is too small to act on. “After changes” is an estimate for all steps together. Only the knee-at-the-bottom target rests on strong research; the others are common fitting practice.`),
    h('h2', {}, moved ? 'Position now and after the changes' : 'Your position'), compareFigure(),
    h('p', { className: 'legend' }, h('span', {}, h('i', { style: 'background:var(--soft)' }), 'Now'), moved ? h('span', {}, h('i', { style: 'background:var(--accent)' }), 'After') : ''),
    h('h2', {}, 'Measurement quality'),
    h('p', {}, `${Math.round(q.strokes)} pedal strokes at ${Math.round(q.cadence)} turns a minute, from ${q.frames} pictures. The foot circle measured ${Math.round(q.circleRadius)} mm for a ${S.bike.crankLength} mm crank.${S.ride.swapped ? ` In ${S.ride.swapped} pictures the model mixed up the two legs, and this was put right.` : ''}`),
    q.warnings.map((w) => h('p', { className: 'note bad' }, w)),
    S.ride.lost > 0.1 * q.frames ? h('p', { className: 'note bad' }, 'The bike was lost from view for part of the ride. Use bolder follow points.') : '',
    odd.length ? h('p', { className: 'note bad' }, `Some body lengths look wrong for your height (${odd.map((o) => names[o.segment]).join(', ')}). Recheck the joints, the wheel size and your height.`) : '',
    h('h2', {}, 'Earlier measurements'),
    h('div', { className: 'scroll' }, h('table', {}, h('thead', {}, h('tr', {}, ['When', 'Knee, bottom', 'Back', 'Saddle height'].map((t) => h('th', {}, t)))), h('tbody', {}, past.map((e) => h('tr', {}, h('td', {}, new Date(e.at).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' }) + (e.demo ? ' (demo)' : '')), h('td', { className: 'n' }, fmt(e.metrics.kneeBdc, '°')), h('td', { className: 'n' }, fmt(e.metrics.trunk, '°')), h('td', { className: 'n' }, fmt(e.saddleHeight, ' mm'))))))),
  ];
}
function again() { S.remeasure = true; S.still = null; S.raw = null; S.plan = null; S.analysis = null; S.keys = []; keyIndex = 0; if (S.source) go(3); else go(2); }
function save() {
  const data = { app: 'Bike Fitter', at: new Date().toISOString(), rider: S.rider, bike: S.bike, method: S.method, setup: S.setup, metrics: S.analysis.metrics, quality: S.analysis.quality, body: bodyModel(S.analysis.stroke), steps: p2(S.plan.steps), notes: S.plan.notes };
  const a = h('a', { href: URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' })), download: `bike-fit-${data.at.slice(0, 10)}.json` }); a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
const p2 = (steps) => steps.map(({ part, title, why, detail, first }) => ({ part, title, why, detail, first }));
new EventSource('/api/open'); // tells the server that this window is open
addEventListener('beforeunload', () => { S.source?.stop(); });
if (new URLSearchParams(location.search).has('test')) window.__app = { S, go, applySim };
render();
