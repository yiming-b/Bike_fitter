// 2-D geometry helpers. "Bike frame" = millimetres, origin at the bottom
// bracket, x towards the front wheel, y up.
export const DEG = 180 / Math.PI;
export const v = (x, y) => ({ x, y });
export const add = (a, b) => v(a.x + b.x, a.y + b.y);
export const sub = (a, b) => v(a.x - b.x, a.y - b.y);
export const mul = (a, k) => v(a.x * k, a.y * k);
export const dot = (a, b) => a.x * b.x + a.y * b.y;
export const norm = (a) => Math.hypot(a.x, a.y);
export const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
export const mid = (a, b) => v((a.x + b.x) / 2, (a.y + b.y) / 2);
export const lerp = (a, b, t) => v(a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t);
export const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));
export const rad = (d) => d / DEG;
export const polar = (r, deg) => v(r * Math.cos(rad(deg)), r * Math.sin(rad(deg)));

/** Included angle at b, in degrees (0..180). */
export function angleAt(a, b, c) {
  const u = sub(a, b), w = sub(c, b);
  const n = norm(u) * norm(w);
  return n ? Math.acos(clamp(dot(u, w) / n, -1, 1)) * DEG : NaN;
}
/** Clinical flexion: 0 = straight limb. */
export const flexionAt = (a, b, c) => 180 - angleAt(a, b, c);
/** Direction of a->b above the horizontal (y up), degrees. */
export const elevation = (a, b) => Math.atan2(b.y - a.y, b.x - a.x) * DEG;

export function median(xs) {
  const s = xs.filter(Number.isFinite).sort((a, b) => a - b);
  if (!s.length) return NaN;
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}
export function percentile(xs, p) {
  const s = xs.filter(Number.isFinite).sort((a, b) => a - b);
  if (!s.length) return NaN;
  const i = clamp(p, 0, 1) * (s.length - 1), k = Math.floor(i);
  return s[k] + (s[Math.min(k + 1, s.length - 1)] - s[k]) * (i - k);
}
export const mean = (xs) => xs.reduce((a, b) => a + b, 0) / xs.length;

function circleLsq(pts) { // Kasa fit about the centroid
  const c = v(mean(pts.map((p) => p.x)), mean(pts.map((p) => p.y)));
  let xx = 0, yy = 0, xy = 0, xz = 0, yz = 0, zz = 0;
  for (const p of pts) {
    const x = p.x - c.x, y = p.y - c.y, z = x * x + y * y;
    xx += x * x; yy += y * y; xy += x * y; xz += x * z; yz += y * z; zz += z;
  }
  const det = xx * yy - xy * xy;
  if (Math.abs(det) < 1e-9) return null;
  const a = (xz * yy - yz * xy) / det / 2, b = (yz * xx - xz * xy) / det / 2;
  return { c: v(c.x + a, c.y + b), r: Math.sqrt(a * a + b * b + zz / pts.length) };
}
/** Circle fit that discards gross outliers. Returns {c, r, rms, inliers}. */
export function fitCircle(points) {
  const n = points.length;
  if (n < 6) return null;
  // Start from the three-point circle that suits most points (fixed sampling).
  let pts = points, fit = null, best = Infinity;
  for (let i = 0; i < 120; i++) {
    const a = (i * 7919) % n, b = (a + 1 + ((i * 104729) % (n - 1))) % n, c = (b + 1 + ((i * 1299709) % (n - 1))) % n;
    if (a === c || a === b || b === c) continue;
    const f = circleLsq([points[a], points[b], points[c]]);
    if (!f) continue;
    const m = median(points.map((p) => Math.abs(dist(p, f.c) - f.r)));
    if (m < best) { best = m; fit = f; }
  }
  if (!fit) return null;
  pts = points.filter((p) => Math.abs(dist(p, fit.c) - fit.r) <= Math.max(3 * 1.4826 * best, 0.04 * fit.r));
  for (let i = 0; i < 6; i++) {
    if (pts.length < 6) return null;
    fit = circleLsq(pts);
    if (!fit) return null;
    const res = points.map((p) => Math.abs(dist(p, fit.c) - fit.r));
    const lim = Math.max(3 * 1.4826 * median(res), 0.04 * fit.r);
    const next = points.filter((_, k) => res[k] <= lim);
    if (next.length === pts.length) break;
    pts = next;
  }
  const rms = Math.sqrt(mean(pts.map((p) => (dist(p, fit.c) - fit.r) ** 2)));
  return { ...fit, rms, inliers: pts.length / points.length };
}

/** Intersection of two circles lying to the left of p->q (sign=1) or right. */
export function circleJoin(p, r1, q, r2, sign) {
  const d = dist(p, q);
  const dd = clamp(d, Math.abs(r1 - r2) + 1e-6, r1 + r2 - 1e-6);
  const a = (dd * dd + r1 * r1 - r2 * r2) / (2 * dd);
  const h = Math.sqrt(Math.max(0, r1 * r1 - a * a));
  const u = mul(sub(q, p), 1 / (d || 1));
  return v(p.x + u.x * a - sign * u.y * h, p.y + u.y * a + sign * u.x * h);
}

// Similarity transform  q = [a -b; b a] p + t, optionally mirrored in x first.
export const applySim = (T, p) => {
  const x = T.flip ? -p.x : p.x;
  return v(T.a * x - T.b * p.y + T.tx, T.b * x + T.a * p.y + T.ty);
};
export function invertSim(T) {
  const s = T.a * T.a + T.b * T.b;
  return (q) => {
    const x = q.x - T.tx, y = q.y - T.ty;
    const px = (T.a * x + T.b * y) / s, py = (-T.b * x + T.a * y) / s;
    return v(T.flip ? -px : px, py);
  };
}
/** Least-squares similarity mapping src[i] -> dst[i] (no mirroring). */
export function fitSim(src, dst) {
  const n = src.length;
  if (n < 2) return null;
  const cs = v(mean(src.map((p) => p.x)), mean(src.map((p) => p.y)));
  const cd = v(mean(dst.map((p) => p.x)), mean(dst.map((p) => p.y)));
  let ss = 0, a = 0, b = 0;
  for (let i = 0; i < n; i++) {
    const p = sub(src[i], cs), q = sub(dst[i], cd);
    ss += dot(p, p); a += p.x * q.x + p.y * q.y; b += p.x * q.y - p.y * q.x;
  }
  if (ss < 1e-9) return null;
  a /= ss; b /= ss;
  const T = { a, b, tx: cd.x - (a * cs.x - b * cs.y), ty: cd.y - (b * cs.x + a * cs.y) };
  T.rms = Math.sqrt(mean(src.map((p, i) => dist(applySim(T, p), dst[i]) ** 2)));
  return T;
}
