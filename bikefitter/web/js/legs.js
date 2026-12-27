// Keeps the near and far leg apart. In a side view the pose model sometimes
// puts the near leg's points on the far leg, above all in dim light or dark
// clothes. One picture cannot settle which is which, but pedalling can: the feet
// are half a turn apart and turn steadily, so a swap looks like a half-turn jump.
import { dist } from './geometry.js';
import { crankAngle, angDiff, ballOfFoot } from './cycle.js';

const LEG = ['knee', 'ankle', 'heel', 'toe'], O = { x: 0, y: 0 };
const JUMP = 45, CAP = 5; // degrees that count as one unit of surprise, and its limit
const PRIOR = 0.25; // how much one picture's own labels are trusted

/** Pedalling speed (degrees a second) that best explains the steps, whichever leg each angle came from. */
export function pedalRate(frames) {
  const steps = [];
  for (let i = 1; i < frames.length; i++) {
    const dt = frames[i].t - frames[i - 1].t;
    if (dt > 0 && dt < 0.3) frames[i].p.forEach((a, k) => frames[i - 1].p.forEach((b, q) => { if (frames[i].fits[k] && frames[i - 1].fits[q]) steps.push([angDiff(a, b), dt]); }));
  }
  if (steps.length < 24) return null;
  let best = { s: 0, w: null };
  for (let r = 210; r <= 810; r += 10) for (const w of [r, -r]) {
    let s = 0;
    for (const [d, dt] of steps) s += Math.exp(-((angDiff(d, w * dt) / 25) ** 2));
    if (s > best.s) best = { s, w };
  }
  return best.w;
}

export class LegTracker {
  constructor(crankLength = 170) { this.crank = crankLength; this.frames = []; this.cost = [0, 0]; this.rate = null; this.swapped = false; }

  /**
   * near, far: joints in bike mm, as the model labelled them.
   * ok is false when neither foot is anywhere near the pedals' circle: the model lost the legs.
   */
  add(t, near, far, visNear = 1, visFar = 1) {
    const balls = [near, far].map(ballOfFoot), last = this.frames.findLast((f) => f.ok);
    const fits = balls.map((b) => { const r = Math.hypot(b.x, b.y) / this.crank; return r > 0.45 && r < 1.7; });
    const f = { t, near, far, p: balls.map((b) => crankAngle(b, O)), fits, ok: fits[0] || fits[1], v: [visNear, visFar] };
    this.frames.push(f);
    if (this.frames.length % 5 === 0) this.rate = pedalRate(this.frames.slice(-40)) ?? this.rate;
    if (f.ok) {
      const { cost } = this.step(this.cost, last, f, this.rate), m = Math.min(...cost);
      this.cost = cost.map((c) => Math.min(c - m, 12)); this.swapped = this.cost[1] < this.cost[0];
    }
    return { swapped: this.swapped, ok: f.fits[this.swapped ? 1 : 0] };
  }

  /** One step of a two-state Viterbi search: 0 = labels right, 1 = swapped. */
  step(cost, a, b, rate) {
    const own = (s) => PRIOR * s + 0.5 * Math.max(0, b.v[1 - s] - b.v[s]) + (b.fits[s] ? 0 : 2), from = [0, 0];
    const dt = a ? b.t - a.t : 9, linked = rate && dt > 0 && dt < 0.8;
    const out = [0, 1].map((s) => {
      const c = [0, 1].map((q) => cost[q] + (linked && b.fits[s] && a.fits[q] ? Math.min(CAP, (angDiff(b.p[s] - a.p[q], rate * dt) / JUMP) ** 2) : 0));
      from[s] = c[1] < c[0] ? 1 : 0;
      return c[from[s]] + own(s);
    });
    return { cost: out, from };
  }

  /** After the ride: the best answer for every picture. ok is false where no leg fits. */
  resolve() {
    const F = this.frames.filter((f) => f.ok), rate = pedalRate(F); let cost = [0, 0]; const back = [];
    F.forEach((f, i) => { const r = this.step(cost, F[i - 1], f, rate); cost = r.cost; back.push(r.from); });
    let s = cost[1] < cost[0] ? 1 : 0; const pick = new Array(F.length);
    for (let i = F.length - 1; i >= 0; i--) { pick[i] = s; s = back[i][s]; }
    const at = F.map((f, i) => f.p[pick[i]]), found = new Map();
    F.forEach((f, i) => {
      let near = 0, seen = 0; // agrees with a steady turn through its neighbours?
      if (rate) for (let k = Math.max(0, i - 3); k <= Math.min(F.length - 1, i + 3); k++) {
        if (k === i || !F[k].fits[pick[k]] || Math.abs(F[k].t - f.t) > 0.5) continue;
        seen++; if (Math.abs(angDiff(at[i] - at[k], rate * (f.t - F[k].t))) < 80) near++;
      }
      found.set(f, { swapped: !!pick[i], ok: f.fits[pick[i]] && (seen < 2 || near >= seen / 3), phase: at[i] });
    });
    const out = this.frames.map((f) => {
      const o = found.get(f) || { swapped: false, ok: false, phase: 0 };
      return { ...o, j: o.swapped ? swapLegs(f.near, f.far) : { ...f.near }, other: o.swapped ? f.near : f.far };
    });
    // The knee alone can also jump across: compare with its smooth path round the stroke.
    const good = out.filter((o) => o.ok), path = good.length > 30 && smoothPath(good.map((o) => [o.phase, o.j.knee]));
    if (path) for (const o of good) {
      const u = path(o.phase), d = dist(o.j.knee, u);
      if (d > 50 && dist(o.other.knee, u) < d / 2) o.j.knee = o.other.knee;
    }
    return out;
  }
}
/** Fits x and y as two waves per turn, paying little attention to points far off it. */
function smoothPath(pts) {
  const row = (p) => { const a = (p * Math.PI) / 180; return [1, Math.cos(a), Math.sin(a), Math.cos(2 * a), Math.sin(2 * a)]; };
  const rows = pts.map(([p]) => row(p)); let w = pts.map(() => 1), cx, cy;
  for (let pass = 0; pass < 8; pass++) {
    const A = Array.from({ length: 5 }, () => new Array(7).fill(0));
    rows.forEach((r, i) => { for (let a = 0; a < 5; a++) { for (let b = 0; b < 5; b++) A[a][b] += w[i] * r[a] * r[b]; A[a][5] += w[i] * r[a] * pts[i][1].x; A[a][6] += w[i] * r[a] * pts[i][1].y; } });
    for (let c = 0; c < 5; c++) { // Gauss-Jordan
      let m = c; for (let q = c + 1; q < 5; q++) if (Math.abs(A[q][c]) > Math.abs(A[m][c])) m = q;
      if (Math.abs(A[m][c]) < 1e-6) return null;
      [A[c], A[m]] = [A[m], A[c]];
      for (let q = 0; q < 5; q++) if (q !== c) { const f = A[q][c] / A[c][c]; for (let k = c; k < 7; k++) A[q][k] -= f * A[c][k]; }
    }
    cx = A.map((r, i) => r[5] / r[i]); cy = A.map((r, i) => r[6] / r[i]);
    w = rows.map((r, i) => 1 / (1 + (dist(at(r), pts[i][1]) / 25) ** 2) ** 2);
  }
  function at(r) { return { x: r.reduce((s, q, i) => s + q * cx[i], 0), y: r.reduce((s, q, i) => s + q * cy[i], 0) }; }
  return (p) => at(row(p));
}
/** The joints to use when the legs are swapped in one picture. */
export const swapLegs = (near, far) => ({ ...near, ...Object.fromEntries(LEG.map((k) => [k, far[k]])) });
