// Picture sources. Each has: el, width, height, live, next() -> time in
// seconds (null at the end), begin() before a measured ride, stop().
import { pose as ridePose, DEMO_BIKE, DEMO_BODY, adjustBike, rng } from './simrider.js';
import { v, polar, add, sub, mul } from './geometry.js';

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
function videoEl() {
  const el = document.createElement('video');
  el.muted = true; el.playsInline = true; el.autoplay = true;
  return el;
}
const loaded = (el) => new Promise((ok, no) => {
  if (el.videoWidth) return ok();
  el.onloadeddata = () => ok(); el.onerror = () => no(new Error('This video could not be opened. Try an MP4 (H.264) file.'));
});

class LiveSource {
  constructor(el, label) { this.el = el; this.label = label; this.live = true; }
  get width() { return this.el.videoWidth; }
  get height() { return this.el.videoHeight; }
  begin() {}
  next() {
    return new Promise((ok) => {
      let done = false;
      const end = () => { if (!done) { done = true; ok(performance.now() / 1000); } };
      if (this.el.requestVideoFrameCallback) this.el.requestVideoFrameCallback(end); else requestAnimationFrame(end);
      setTimeout(end, 500);
    });
  }
  stop() { this.el.srcObject?.getTracks().forEach((t) => t.stop()); this.el.srcObject = null; this.onstop?.(); }
}
export async function fromStream(stream, label) {
  const el = videoEl(); el.srcObject = stream; await loaded(el); await el.play().catch(() => {});
  return new LiveSource(el, label);
}
export async function listCameras() {
  const all = await navigator.mediaDevices.enumerateDevices();
  return all.filter((d) => d.kind === 'videoinput');
}
export async function openWebcam(deviceId) {
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: false, video: { ...(deviceId ? { deviceId: { exact: deviceId } } : {}), width: { ideal: 1920 }, height: { ideal: 1080 }, frameRate: { ideal: 60 } },
  });
  return fromStream(stream, stream.getVideoTracks()[0].label || 'Webcam');
}

const FILE_STEP = 1 / 30;
export async function openFile(file) {
  const el = videoEl(); el.loop = true; el.src = URL.createObjectURL(file); await loaded(el); await el.play().catch(() => {});
  let at = null;
  return {
    el, label: file.name, live: false, duration: el.duration,
    get width() { return el.videoWidth; }, get height() { return el.videoHeight; },
    begin() { el.pause(); at = 0; },
    end() { at = null; el.play().catch(() => {}); },
    async next() {
      if (at === null) { await wait(40); return el.currentTime; }
      if (at >= el.duration - 0.02) return null;
      const seeked = new Promise((r) => { el.onseeked = r; setTimeout(r, 1500); });
      el.currentTime = at + 0.001; await seeked;
      const t = at; at += FILE_STEP; return t;
    },
    stop() { el.pause(); URL.revokeObjectURL(el.src); el.removeAttribute('src'); },
  };
}

// ---- Demo: a drawn rider whose true position is known ----
const PX = 2.75; // mm per picture pixel
export class DemoSource {
  constructor({ rollers = false } = {}) {
    this.el = document.createElement('canvas'); this.el.width = 1280; this.el.height = 720;
    this.label = 'Demo rider'; this.live = true; this.demo = true; this.rollers = rollers; this.rider = true;
    // A plausible badly fitted bike: saddle low, bar low and far.
    this.bike = { ...adjustBike(DEMO_BIKE, { saddleUp: -26, barUp: -45, barForward: 30 }), saddleTilt: 4 };
    this.noise = rng(5); this.t0 = performance.now(); this.draw(0);
  }
  get width() { return 1280; }
  get height() { return 720; }
  begin() {}
  stop() {}
  sway(t) { return this.rollers && this.rider ? { x: 26 * Math.sin(t * 1.3), y: 4 * Math.sin(t * 2.1) } : { x: 0, y: 0 }; }
  px(p, t = this.t) { const s = this.sway(t); return v(600 + p.x / PX + s.x, 575 - p.y / PX + s.y); }
  async next() { await wait(25); const t = (performance.now() - this.t0) / 1000; this.draw(t); return performance.now() / 1000; }
  adjust(ch) { this.bike = adjustBike(this.bike, ch); this.draw(this.t); }
  saddle() {
    const c = add(this.bike.hipAt, this.bike.saddleOffset), d = polar(this.bike.saddleLength / 2, this.bike.saddleTilt);
    return { nose: add(c, d), tail: sub(c, d) };
  }
  truth(t = this.t) { return ridePose(this.bike, DEMO_BODY, (t * 82 * 6) % 360); }
  /** Like the pose model: noisy, and wrong in a way that depends on the crank angle. */
  detect() {
    if (!this.rider) return null;
    const j = this.truth(), a = (this.t * 82 * 6 * Math.PI) / 180, g = this.noise;
    const bias = { hip: v(14, -26), knee: v(-10 * Math.cos(a), 10), shoulder: v(8, -10) }, out = {};
    for (const [k, p] of Object.entries(j)) out[k] = this.px(add(add(p, bias[k] || v(0, 0)), v(g() * 5, g() * 5)));
    return { j: out, vis: 0.95 };
  }
  marks() {
    const b = this.bike, r = b.wheelDiameter / 2, f = b.frontAxle, s = this.saddle(), P = (p) => this.px(p, 0);
    return {
      rearAxle: P(b.rearAxle), frontAxle: P(f), bb: P(v(0, 0)), wheelTop: P(v(f.x, f.y + r)), wheelBottom: P(v(f.x, f.y - r)),
      wheelFront: P(v(f.x + r, f.y)), wheelRear: P(v(f.x - r, f.y)), saddleNose: P(s.nose), saddleTail: P(s.tail), bar: P(b.bar),
      trackA: P(b.rearAxle), trackB: P(f), trackC: P(v(395, 560)),
    };
  }
  draw(t) {
    this.t = t;
    const c = this.el.getContext('2d'), b = this.bike, P = (p) => this.px(p, t);
    c.fillStyle = '#c9cdc8'; c.fillRect(0, 0, 1280, 720); c.fillStyle = '#9da39c'; c.fillRect(0, 575 + 267 / PX, 1280, 200);
    const line = (pts, w, col) => { c.strokeStyle = col; c.lineWidth = w; c.lineCap = c.lineJoin = 'round'; c.beginPath(); pts.forEach((p, i) => { const q = P(p); i ? c.lineTo(q.x, q.y) : c.moveTo(q.x, q.y); }); c.stroke(); };
    const ring = (p, r, w, col) => { const q = P(p); c.strokeStyle = col; c.lineWidth = w; c.beginPath(); c.arc(q.x, q.y, r / PX, 0, 7); c.stroke(); };
    const R = b.wheelDiameter / 2, head = v(395, 560), headLow = v(435, 430), seat = v(-150, 510), s = this.saddle();
    const j = this.truth(t), ang = (t * 82 * 6 * Math.PI) / 180, crank = v(b.crankLength * Math.sin(ang), b.crankLength * Math.cos(ang));
    if (this.rider) { const o = ridePose(b, DEMO_BODY, (t * 82 * 6 + 180) % 360); line([o.hip, o.knee, o.ankle, o.toe], 34, '#7d8a94'); }
    for (const w of [b.rearAxle, b.frontAxle]) { ring(w, R - 14, 11, '#23282b'); ring(w, R - 40, 3, '#5a6266'); ring(w, 22, 6, '#23282b'); }
    line([b.rearAxle, v(-480, -262)], 9, '#4b5357'); line([b.rearAxle, v(-320, -262)], 9, '#4b5357');
    line([v(0, 0), seat, head, headLow, v(0, 0), b.rearAxle, seat], 11, '#b4432c'); line([headLow, b.frontAxle], 10, '#b4432c');
    const mid = mul(add(s.nose, s.tail), 0.5);
    line([seat, add(mid, v(0, -25))], 8, '#2d3336'); line([s.tail, s.nose], 13, '#23282b');
    line([head, v(380, 610), v(b.bar.x - 60, b.bar.y - 10), b.bar], 9, '#2d3336');
    line([mul(crank, -1), crank], 9, '#2d3336'); ring(v(0, 0), 85, 6, '#2d3336');
    for (const [k, p] of [[0, b.rearAxle], [1, b.frontAxle], [2, head]]) { // taped targets for the tracker
      const q = P(p); c.fillStyle = '#fff'; c.fillRect(q.x - 9, q.y - 9, 18, 18); c.fillStyle = '#111';
      if (k === 0) { c.fillRect(q.x - 9, q.y - 9, 9, 9); c.fillRect(q.x, q.y, 9, 9); } else if (k === 1) c.fillRect(q.x - 9, q.y - 9, 18, 9); else { c.beginPath(); c.arc(q.x, q.y, 5, 0, 7); c.fill(); }
    }
    if (!this.rider) return;
    line([j.hip, j.shoulder], 62, '#2f6f73'); line([j.hip, j.knee], 46, '#26343c'); line([j.knee, j.ankle], 32, '#d8a47f');
    line([j.ankle, j.heel, j.toe], 20, '#f2f2ee'); line([j.shoulder, j.elbow], 26, '#2f6f73'); line([j.elbow, j.wrist], 20, '#d8a47f');
    const h = P(add(j.shoulder, v(150, 210))); c.fillStyle = '#d8a47f'; c.beginPath(); c.arc(h.x, h.y, 38, 0, 7); c.fill();
    c.fillStyle = '#e8e6df'; c.beginPath(); c.arc(h.x - 3, h.y - 9, 43, Math.PI * 0.95, Math.PI * 1.98); c.fill();
    for (const k of ['shoulder', 'elbow', 'wrist', 'hip', 'knee', 'ankle']) { const q = P(j[k]); c.fillStyle = '#fff'; c.beginPath(); c.arc(q.x, q.y, 4, 0, 7); c.fill(); }
  }
}
