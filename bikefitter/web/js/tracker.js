// Follows fixed points on the bike frame when it moves about on rollers.
// Patches are always matched to the first frame, so errors do not build up.
import { applySim, fitSim, dist, v } from './geometry.js';

/** RGBA -> grey, optionally shrunk so matching stays fast. */
export function toGray(img) {
  const n = img.width * img.height, g = new Float32Array(n), d = img.data;
  for (let i = 0, k = 0; i < n; i++, k += 4) g[i] = 0.299 * d[k] + 0.587 * d[k + 1] + 0.114 * d[k + 2];
  return { data: g, width: img.width, height: img.height };
}
function patch(g, cx, cy, r) {
  const n = (2 * r + 1) ** 2, out = new Float32Array(n);
  if (cx - r < 0 || cy - r < 0 || cx + r >= g.width || cy + r >= g.height) return null;
  let s = 0, k = 0;
  for (let y = cy - r; y <= cy + r; y++) for (let x = cx - r; x <= cx + r; x++) s += out[k++] = g.data[y * g.width + x];
  s /= n; let e = 0;
  for (k = 0; k < n; k++) { out[k] -= s; e += out[k] * out[k]; }
  e = Math.sqrt(e);
  if (e < 4 * (2 * r + 1)) return null; // flat patch: nothing to follow
  for (k = 0; k < n; k++) out[k] /= e;
  return out;
}
function ncc(g, t, cx, cy, r) {
  if (cx - r < 0 || cy - r < 0 || cx + r >= g.width || cy + r >= g.height) return -1;
  let s = 0, ss = 0, st = 0, k = 0;
  for (let y = cy - r; y <= cy + r; y++) {
    let i = y * g.width + cx - r;
    for (let x = 0; x <= 2 * r; x++) { const a = g.data[i++]; s += a; ss += a * a; st += a * t[k++]; }
  }
  const e = ss - (s * s) / k;
  return e > 1 ? st / Math.sqrt(e) : -1;
}

export class PatchTracker {
  /** points: at least two marks on the frame, in pixels of `gray`. */
  constructor(gray, points, { radius = 11, search = 16, accept = 0.6 } = {}) {
    Object.assign(this, { radius, search, accept, lost: 0, T: { a: 1, b: 0, tx: 0, ty: 0 } });
    this.items = points.map((p) => ({ p: v(Math.round(p.x), Math.round(p.y)) }))
      .map((o) => ({ ...o, t: patch(gray, o.p.x, o.p.y, radius) })).filter((o) => o.t);
    this.ok = this.items.length >= 2;
  }
  /** Returns the transform reference -> now, or null when the bike is lost. */
  update(gray) {
    if (!this.ok) return null;
    const reach = this.lost ? Math.min(this.search * (1 + this.lost), 4 * this.search) : this.search;
    const hits = this.items.map((o) => this.#find(gray, o, reach)).filter(Boolean);
    let T = null, use = hits;
    if (hits.length >= 2) {
      T = fitSim(use.map((h) => h.p), use.map((h) => h.q));
      if (hits.length >= 3 && T.rms > 2) { // drop the point that disagrees most
        T = hits.map((_, i) => hits.filter((_, k) => k !== i))
          .map((h) => fitSim(h.map((x) => x.p), h.map((x) => x.q))).sort((a, b) => a.rms - b.rms)[0];
      }
      const scale = Math.hypot(T.a, T.b), turn = Math.abs(Math.atan2(T.b, T.a));
      if (T.rms > 4 || scale < 0.85 || scale > 1.15 || turn > 0.35) T = null;
    }
    if (!T) { this.lost++; return null; }
    this.lost = 0; this.T = T;
    return T;
  }
  #find(g, o, reach) {
    const c = applySim(this.T, o.p), r = this.radius, x0 = Math.round(c.x), y0 = Math.round(c.y);
    let best = -1, bx = 0, by = 0;
    const scan = (cx, cy, span, step) => {
      for (let y = cy - span; y <= cy + span; y += step) for (let x = cx - span; x <= cx + span; x += step) {
        const s = ncc(g, o.t, x, y, r);
        if (s > best) { best = s; bx = x; by = y; }
      }
    };
    scan(x0, y0, reach, 2); scan(bx, by, 2, 1);
    if (best < this.accept) return null;
    const peak = (a, b, d) => { const q = a - 2 * b + d; return q < 0 ? Math.max(-0.5, Math.min(0.5, (a - d) / (2 * q))) : 0; };
    const q = v(
      bx + peak(ncc(g, o.t, bx - 1, by, r), best, ncc(g, o.t, bx + 1, by, r)),
      by + peak(ncc(g, o.t, bx, by - 1, r), best, ncc(g, o.t, bx, by + 1, r)));
    return { p: o.p, q, score: best };
  }
}
export const motion = (T, p) => dist(applySim(T, p), p);
