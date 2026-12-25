// Turns the points the user marks on the picture into a metric bike frame.
import { v, sub, dist, mid, clamp, DEG, applySim, invertSim, elevation, dot, mul } from './geometry.js';

/** marks: image pixels (y down). bike: {wheelDiameter, wheelbase?}. */
export function buildBikeFrame(marks, bike) {
  const need = ['rearAxle', 'frontAxle', 'bb', 'wheelTop', 'wheelBottom'];
  const missing = need.filter((k) => !marks[k]);
  if (missing.length) return { ok: false, missing };
  const facingRight = marks.frontAxle.x > marks.rearAxle.x;
  const wheelPx = dist(marks.wheelTop, marks.wheelBottom);
  const axlePx = dist(marks.rearAxle, marks.frontAxle);
  const fromWheel = bike.wheelDiameter / wheelPx;
  const fromBase = bike.wheelbase ? bike.wheelbase / axlePx : null;
  const mmPerPx = fromBase ?? fromWheel;
  // x axis = rear axle -> front axle; y axis = up.
  const u = mul(sub(marks.frontAxle, marks.rearAxle), 1 / axlePx);
  const up = facingRight ? v(u.y, -u.x) : v(-u.y, u.x);
  const toBike = (p) => {
    const d = sub(p, marks.bb);
    return v(dot(d, u) * mmPerPx, dot(d, up) * mmPerPx);
  };
  const toImage = (q) => v(
    marks.bb.x + (q.x * u.x + q.y * up.x) / mmPerPx,
    marks.bb.y + (q.x * u.y + q.y * up.y) / mmPerPx);
  const points = {};
  for (const [k, p] of Object.entries(marks)) if (p) points[k] = toBike(p);
  return {
    ok: true, side: facingRight ? 'right' : 'left', facingRight, mmPerPx, toBike, toImage, points,
    scaleMismatch: fromBase ? fromWheel / fromBase - 1 : null,
    axleTilt: Math.atan2(u.y, Math.abs(u.x)) * DEG,
    wheelbase: axlePx * mmPerPx,
  };
}

/** Frame coordinates when the bike has moved: tracker maps reference px -> current px. */
export function movedFrame(frame, T) {
  if (!T) return frame;
  const back = invertSim(T);
  return { ...frame, toBike: (p) => frame.toBike(back(p)), toImage: (q) => applySim(T, frame.toImage(q)) };
}

/** Contact-point summary of the current bike set-up, mm and degrees. */
export function bikeSetup(points, seatAngle = 73.5) {
  const out = {};
  const { saddleNose: n, saddleTail: t, bar } = points;
  if (n && t) {
    const top = mid(n, t);
    out.saddleHeight = Math.hypot(top.x, top.y);
    out.saddleSetback = -n.x;
    out.saddleTilt = elevation(t, n); // + = nose up
    out.saddle = top;
    if (bar) { out.barDrop = top.y - bar.y; out.barReach = bar.x - n.x; }
  }
  if (bar) out.bar = bar;
  out.seatAngle = seatAngle;
  return out;
}

/**
 * Camera squareness from the front wheel, which should look like a circle.
 * The cosine is insensitive to small angles, so we report a detection limit too.
 */
export function wheelYaw(marks, clickErrorPx = 2) {
  const { wheelTop: a, wheelBottom: b, wheelFront: c, wheelRear: d } = marks;
  if (!a || !b || !c || !d) return null;
  const ratio = dist(c, d) / dist(a, b);
  const eps = (clickErrorPx * 2) / dist(a, b);
  return {
    ratio,
    yaw: Math.acos(clamp(ratio, 0, 1)) * DEG,
    detectable: Math.acos(clamp(1 - eps, 0, 1)) * DEG,
    inconsistent: ratio > 1 + 2 * eps,
  };
}
