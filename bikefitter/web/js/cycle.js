// From per-frame joints (bike frame, mm) to one representative pedal stroke.
// Every frame is placed by crank angle, so a low camera frame rate is fine:
// many strokes together fill the whole circle.
import {
  v, add, sub, lerp, dist, angleAt, flexionAt, elevation, fitCircle, median, percentile, mean, DEG,
} from './geometry.js';

export const JOINTS = ['shoulder', 'elbow', 'wrist', 'hip', 'knee', 'ankle', 'heel', 'toe'];
export const BINS = 36;
const STEP = 360 / BINS;
export const wrap = (d) => ((d % 360) + 360) % 360;
export const angDiff = (a, b) => wrap(a - b + 180) - 180;

/** Ball of the foot, which sits over the pedal axle. */
export const ballOfFoot = (j) => lerp(j.heel, j.toe, 0.72);
/** Crank angle: 0 = top, 90 = forward, 180 = bottom. */
export const crankAngle = (p, c) => wrap(Math.atan2(p.x - c.x, p.y - c.y) * DEG);

/** Interpolates user corrections {phase, offsets:{joint:{x,y}}} around the circle. */
export function correctionAt(corrections, phase, joint) {
  const list = (corrections || []).filter((c) => c.offsets?.[joint])
    .map((c) => ({ p: wrap(c.phase), o: c.offsets[joint] })).sort((a, b) => a.p - b.p);
  if (!list.length) return v(0, 0);
  if (list.length === 1) return list[0].o;
  let i = list.findIndex((c) => c.p > phase);
  if (i < 0) i = 0;
  const hi = list[i], lo = list[(i - 1 + list.length) % list.length];
  const span = wrap(hi.p - lo.p) || 360;
  return lerp(lo.o, hi.o, wrap(phase - lo.p) / span);
}

/**
 * Turns joints placed by hand in a few pictures into corrections, averaging
 * out small slips of the hand. pics: [{phase, pts:{joint:{x,y}}}] in bike mm.
 * Two facts help: the model's error changes little for joints that hardly
 * move, and a limb keeps the same length in every picture.
 */
export const STILL_SHARE = { shoulder: 0.8, elbow: 0.8, wrist: 0.8, hip: 0.8 };
export function correctionsFrom(stroke, pics) {
  if (!pics.length) return [];
  const out = pics.map(({ phase, pts }) => ({ phase, offsets: Object.fromEntries(JOINTS.map((k) => [k, sub(pts[k], strokeAt(stroke, phase, k))])) }));
  for (const [k, s] of Object.entries(STILL_SHARE)) {
    const m = v(mean(out.map((c) => c.offsets[k].x)), mean(out.map((c) => c.offsets[k].y)));
    for (const c of out) c.offsets[k] = lerp(c.offsets[k], m, s);
  }
  if (pics.length < 3) return out;
  const at = out.map((c) => Object.fromEntries(['hip', 'knee', 'ankle'].map((k) => [k, add(strokeAt(stroke, c.phase, k), c.offsets[k])])));
  const thigh = mean(at.map((p) => dist(p.hip, p.knee))), shank = mean(at.map((p) => dist(p.knee, p.ankle)));
  const pull = (p, a, b, len, wa) => { // move a and b along their line until `len` apart
    const d = sub(p[b], p[a]), n = Math.hypot(d.x, d.y), e = (n - len) / n;
    p[a] = add(p[a], v(d.x * e * wa, d.y * e * wa)); p[b] = sub(p[b], v(d.x * e * (1 - wa), d.y * e * (1 - wa)));
  };
  at.forEach((p, i) => {
    for (let r = 0; r < 25; r++) { pull(p, 'hip', 'knee', thigh, 0.2); pull(p, 'knee', 'ankle', shank, 0.5); }
    for (const k of ['hip', 'knee', 'ankle']) out[i].offsets[k] = sub(p[k], strokeAt(stroke, out[i].phase, k));
  });
  return out;
}

/** Share of pictures where neither leg could be followed (see legs.js). */
export const lostLegs = (frames) => frames.filter((f) => f.legsLost).length / Math.max(1, frames.length);

/** frames: [{t (s), j:{joint:{x,y}}, vis}] */
export function analyseRide(frames, { crankLength = 170, corrections = [] } = {}) {
  const good = frames.filter((f) => f.vis >= 0.5 && JOINTS.every((k) => f.j[k] && Number.isFinite(f.j[k].x)));
  const quality = { frames: frames.length, usable: frames.length ? good.length / frames.length : 0, warnings: [] };
  const fail = (msg) => ({ ok: false, error: msg, quality });
  // Usable synthetic rides lost at most 11% of pictures in tests; a ride that lost half gave angles 20-50 degrees out.
  if (frames.length >= 60 && lostLegs(frames) > 0.3) return fail('The legs were lost in too many pictures. Add light, wear clothes that stand out from the background, or use stickers.');
  if (good.length < 60) return fail('Too few clear frames. Check that the whole rider is visible and well lit.');
  const circle = fitCircle(good.map((f) => ballOfFoot(f.j)));
  if (!circle || circle.r < 0.4 * crankLength || circle.r > 1.8 * crankLength) {
    return fail('No steady pedalling circle found. Pedal continuously and check the bike marks and scale.');
  }
  const phases = good.map((f) => crankAngle(ballOfFoot(f.j), circle.c));

  // Cadence, direction and stroke count from the unwrapped crank angle.
  let turned = 0, time = 0, back = 0, moves = 0;
  for (let i = 1; i < good.length; i++) {
    const dt = good[i].t - good[i - 1].t, d = angDiff(phases[i], phases[i - 1]);
    if (dt <= 0 || dt > 0.25) continue;
    turned += d; time += dt; moves++; if (d < 0) back++;
  }
  if (turned < 0 && moves > 20 && back / moves > 0.6) {
    return fail('The pedals appear to turn backwards. Check that the front and rear axle marks are not swapped.');
  }
  const strokes = Math.abs(turned) / 360;
  quality.strokes = strokes;
  quality.cadence = time ? (turned / 360 / time) * 60 : NaN;
  quality.circleRadius = circle.r;
  quality.circleRms = circle.rms;
  quality.scaleError = circle.r / crankLength - 1;
  if (strokes < 8) quality.warnings.push('Fewer than 8 full pedal strokes were seen; ride longer.');
  if (quality.usable < 0.7) quality.warnings.push('Many frames were unclear. Improve lighting or contrast.');
  if (Math.abs(quality.scaleError) > 0.15) {
    quality.warnings.push(`The foot circle measures ${Math.round(circle.r)} mm but the crank is ${crankLength} mm. Check the wheel size and marks; millimetre values may be off.`);
  }
  if (circle.rms > 0.12 * circle.r) quality.warnings.push('Foot tracking is noisy; treat the results with care.');

  // Median joint position in each crank-angle bin.
  const cells = Array.from({ length: BINS }, () => []);
  good.forEach((f, i) => cells[Math.round(phases[i] / STEP) % BINS].push(f));
  const empty = cells.filter((c) => !c.length).length;
  if (empty > BINS / 4) return fail('Parts of the pedal stroke were never seen clearly. Ride longer or raise the frame rate.');
  const stroke = cells.map((c, b) => {
    const phase = b * STEP, j = {};
    for (const k of JOINTS) {
      if (!c.length) { j[k] = null; continue; }
      j[k] = add(v(median(c.map((f) => f.j[k].x)), median(c.map((f) => f.j[k].y))), correctionAt(corrections, phase, k));
    }
    return { phase, j, n: c.length };
  });
  for (let b = 0; b < BINS; b++) if (!stroke[b].n) { // fill gaps from neighbours
    let lo = 1, hi = 1;
    while (!cells[(b - lo + BINS) % BINS].length) lo++;
    while (!cells[(b + hi) % BINS].length) hi++;
    for (const k of JOINTS) {
      stroke[b].j[k] = lerp(stroke[(b - lo + BINS) % BINS].j[k], stroke[(b + hi) % BINS].j[k], lo / (lo + hi));
    }
  }
  // Rocking repeats every stroke, so measure it on the averaged stroke, before
  // corrections, where random tracking noise has mostly cancelled out.
  const hipY = cells.filter((c) => c.length).map((c) => median(c.map((f) => f.j.hip.y)));
  const rock = percentile(hipY, 0.97) - percentile(hipY, 0.03);
  return { ok: true, stroke, phases, usableFrames: good, circle, quality, hipRock: rock, metrics: strokeMetrics(stroke, rock) };
}

const near = (stroke, phase) => { // average of the bin at `phase` and its neighbours
  const b = Math.round(phase / STEP) % BINS;
  return [stroke[(b + BINS - 1) % BINS], stroke[b], stroke[(b + 1) % BINS]];
};
export function strokeMetrics(stroke, hipRock = NaN) {
  const knee = stroke.map(({ j }) => flexionAt(j.hip, j.knee, j.ankle));
  const hip = stroke.map(({ j }) => angleAt(j.shoulder, j.hip, j.knee));
  const smooth = (xs) => xs.map((_, i) => mean([xs.at(i - 1), xs[i], xs[(i + 1) % xs.length]]));
  const kneeS = smooth(knee), hipS = smooth(hip);
  const avg = (fn) => mean(stroke.map(({ j }) => fn(j)));
  const ankle = smooth(stroke.map(({ j }) => angleAt(j.knee, j.ankle, j.toe)));
  return {
    kneeBdc: mean(near(stroke, 180).map(({ j }) => flexionAt(j.hip, j.knee, j.ankle))),
    kneeMin: Math.min(...kneeS),
    kneeMax: Math.max(...kneeS),
    hipClosed: Math.min(...hipS),
    trunk: avg((j) => elevation(j.hip, j.shoulder)),
    shoulder: avg((j) => angleAt(j.hip, j.shoulder, j.elbow)),
    elbow: avg((j) => flexionAt(j.shoulder, j.elbow, j.wrist)),
    kneeForward: mean(near(stroke, 90).map(({ j }) => j.knee.x - ballOfFoot(j).x)),
    ankleRange: Math.max(...ankle) - Math.min(...ankle),
    hipRock,
  };
}

/** Rider segment lengths (mm) from the corrected stroke. */
export function bodyModel(stroke) {
  const len = (a, b) => median(stroke.map(({ j }) => dist(j[a], j[b])));
  return {
    thigh: len('hip', 'knee'), shank: len('knee', 'ankle'), foot: len('heel', 'toe'),
    trunk: len('hip', 'shoulder'), upperArm: len('shoulder', 'elbow'), forearm: len('elbow', 'wrist'),
  };
}
/** Expected lengths as fractions of stature (Drillis & Contini 1966). */
export const BODY_FRACTIONS = { thigh: 0.245, shank: 0.246, trunk: 0.288, upperArm: 0.186, forearm: 0.146 };
export function checkBody(model, height) {
  if (!height) return [];
  return Object.entries(BODY_FRACTIONS).flatMap(([k, f]) => {
    const e = model[k] / (f * height) - 1;
    return Math.abs(e) > 0.18 ? [{ segment: k, measured: model[k], expected: f * height, error: e }] : [];
  });
}
/** Joint position on the averaged stroke at any crank angle. */
export function strokeAt(stroke, phase, joint) {
  const f = wrap(phase) / STEP, i = Math.floor(f) % BINS;
  return lerp(stroke[i].j[joint], stroke[(i + 1) % BINS].j[joint], f - Math.floor(f));
}
