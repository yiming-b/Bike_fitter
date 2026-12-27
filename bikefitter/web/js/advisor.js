// Predicts how the posture changes when parts of the bike move, then searches
// for the smallest set of changes that brings the rider into range.
import { v, add, sub, mul, dot, dist, norm, polar, circleJoin, flexionAt, elevation, angleAt, clamp, mean, rad } from './geometry.js';
import { strokeMetrics } from './cycle.js';
import { METRICS, ANGLE_ERROR, STILL_OUT } from './targets.js';

// Riders absorb part of a saddle-height change at the ankle. The knee changes
// reported by Ferrer-Roca et al. 2014 and by Bini et al. 2011 are very roughly
// 0.55 and 0.75 of what a rigid ankle would give. We use the high end: it asks for
// smaller moves, so the rider approaches the target without overshooting.
export const LEG_SHARE = 0.75;
// When the bar moves, the trunk gives way more readily than the elbow.
const TRUNK_COST = 1, ELBOW_COST = 1.6;

export const NO_CHANGE = { saddleUp: 0, saddleBack: 0, barUp: 0, barForward: 0, crank: 0 };

/** Saddle movement in bike coordinates: up the seat tube, then back on the rails. */
export function saddleShift(ch, seatAngle) {
  const up = polar(ch.saddleUp, 180 - seatAngle);
  return v(up.x - ch.saddleBack, up.y);
}

export function predictStroke(stroke, change, { seatAngle = 73.5 } = {}) {
  const ch = { ...NO_CHANGE, ...change };
  const s = saddleShift(ch, seatAngle), b = v(ch.barForward, ch.barUp);
  // Upper body: solve once on the average posture.
  const avg = (k) => v(mean(stroke.map((c) => c.j[k].x)), mean(stroke.map((c) => c.j[k].y)));
  const H0 = avg('hip'), S0 = avg('shoulder'), E0 = avg('elbow'), W0 = avg('wrist');
  const trunk = dist(H0, S0), ua = dist(S0, E0), fa = dist(E0, W0);
  const H = add(H0, s), W = add(W0, b);
  const phi0 = elevation(H0, S0), el0 = flexionAt(S0, E0, W0);
  let best = { cost: Infinity, dphi: 0 };
  const moved = norm(s) + norm(b) > 1e-6;
  for (let dphi = moved ? -35 : 0; dphi <= (moved ? 35 : 0); dphi += 0.25) {
    const S = add(H, polar(trunk, phi0 + dphi)), d = dist(S, W);
    if (d > ua + fa || d < Math.abs(ua - fa)) continue;
    const E = circleJoin(S, ua, W, fa, -1);
    const el = flexionAt(S, E, W);
    const cost = TRUNK_COST * dphi ** 2 + ELBOW_COST * (el - el0) ** 2 + (el < 5 ? 40 * (5 - el) ** 2 : 0);
    if (cost < best.cost) best = { cost, dphi };
  }
  const reachable = best.cost < Infinity;
  const turn = (p, from, to) => { // rotate p about the hip by dphi, carry hip along
    const r = sub(p, from), c = Math.cos(rad(best.dphi)), n = Math.sin(rad(best.dphi));
    return add(to, v(r.x * c - r.y * n, r.x * n + r.y * c));
  };
  const out = stroke.map(({ phase, j, n }) => {
    const hip = add(j.hip, s);
    const pedal = v(ch.crank * Math.sin(rad(phase)), ch.crank * Math.cos(rad(phase)));
    // Part of the hip-ankle length change is taken up by the foot.
    let ankle = add(j.ankle, pedal);
    const L0 = dist(j.hip, j.ankle), u = mul(sub(ankle, hip), 1 / dist(ankle, hip));
    const L = L0 + LEG_SHARE * (dist(hip, ankle) - L0);
    const newAnkle = add(hip, mul(u, L)), foot = add(pedal, mul(sub(newAnkle, ankle), 0.3));
    ankle = newAnkle;
    const thigh = dist(j.hip, j.knee), shank = dist(j.knee, j.ankle);
    const knee = circleJoin(hip, thigh, ankle, shank, 1);
    const shoulder = turn(j.shoulder, j.hip, hip), wrist = add(j.wrist, b);
    const elbow = moved ? circleJoin(shoulder, dist(j.shoulder, j.elbow), wrist, dist(j.elbow, j.wrist), -1) : j.elbow;
    return { phase, n, j: { hip, knee, ankle, shoulder, elbow, wrist, heel: add(j.heel, foot), toe: add(j.toe, pedal) } };
  });
  return { stroke: out, reachable };
}

/** Distance outside a range, 0 inside. Sign: + above, - below. */
export const outside = (x, [lo, hi]) => (x > hi ? x - hi : x < lo ? x - lo : 0);

/** Misses up to half the measurement error count as borderline. */
// Unchecked, the pose model misplaces the feet: knee-over-pedal was 55-62 mm out
// on the synthetic cyclist (tests/synthetic), so it must not drive any advice.
const tolerance = (key, err) => (METRICS[key].unit === '°' ? err : err >= ANGLE_ERROR.raw ? 200 : err * 4);
const borderline = (key, err) => tolerance(key, err) / 2;

export function assess(metrics, targets, method = 'corrected') {
  const err = ANGLE_ERROR[method];
  return Object.entries(targets).map(([key, range]) => {
    const m = METRICS[key], value = metrics[key], off = outside(value, range);
    const tol = tolerance(key, err);
    const status = !Number.isFinite(value) ? 'unknown' : off === 0 ? 'ok' : Math.abs(off) <= borderline(key, err) ? 'borderline' : 'off';
    return { key, ...m, value, range, off, tolerance: tol, status };
  });
}

const LIMITS = { saddleUp: [-60, 60], saddleBack: [-35, 35], barUp: [-80, 80], barForward: [-60, 60] };
const CHANGE_COST = { saddleUp: 0.012, saddleBack: 0.02, barUp: 0.012, barForward: 0.014 }; // per mm

/** Searches for the smallest useful change. */
export function optimise(stroke, targets, opts = {}) {
  const now = strokeMetrics(stroke);
  // Leave good values alone; aim a little inside the range for bad ones.
  // Misses within measurement error are not worth moving parts for.
  const err = ANGLE_ERROR[opts.method || 'corrected'];
  const aim = Object.fromEntries(Object.entries(targets).map(([k, [lo, hi]]) => {
    const off = outside(now[k], [lo, hi]);
    if (Math.abs(off) <= borderline(k, err)) return [k, [Math.min(lo, now[k]), Math.max(hi, now[k])]];
    const m = 0.1 * (hi - lo);
    return [k, [lo + m, hi - m]];
  }));
  // The saddle is set for the legs and the bar for the upper body, so do not
  // disturb a good saddle position to fix a reach problem.
  const legsFine = Math.abs(outside(now.kneeBdc, targets.kneeBdc)) <= borderline('kneeBdc', err);
  const setbackFine = Math.abs(outside(now.kneeForward, targets.kneeForward)) <= borderline('kneeForward', err);
  const keep = { saddleUp: legsFine ? 12 : 1, saddleBack: setbackFine ? 6 : 1, barUp: 1, barForward: 1 };
  const score = (ch) => {
    const { stroke: s, reachable } = predictStroke(stroke, ch, opts);
    const m = strokeMetrics(s);
    let c = reachable ? 0 : 1e4;
    for (const [k, r] of Object.entries(aim)) c += METRICS[k].weight * (outside(m[k], r) / METRICS[k].sigma) ** 2;
    for (const [k, w] of Object.entries(CHANGE_COST)) c += w * keep[k] * Math.abs(ch[k]) * 4;
    return c;
  };
  const search = (crank) => {
    let ch = { ...NO_CHANGE, crank }, best = score(ch);
    const keys = Object.keys(LIMITS);
    for (const step of [16, 8, 4, 2, 1]) {
      for (let improved = true, guard = 0; improved && guard < 40; guard++) {
        improved = false;
        const moves = keys.flatMap((k) => [{ [k]: step }, { [k]: -step }]);
        for (const a of [1, -1]) for (const b of [1, -1]) {
          moves.push({ saddleUp: a * step, barUp: b * step }, { barUp: a * step, barForward: b * step }, { saddleUp: a * step, saddleBack: b * step });
        }
        for (const mv of moves) {
          const c = { ...ch };
          for (const [k, d] of Object.entries(mv)) c[k] = clamp(c[k] + d, ...LIMITS[k]);
          const sc = score(c);
          if (sc < best - 1e-6) { best = sc; ch = c; improved = true; }
        }
      }
    }
    return { change: ch, cost: best };
  };
  let result = search(0);
  // A new crankset is expensive: offer it only for a clear remaining gain.
  const left = strokeMetrics(predictStroke(stroke, result.change, opts).stroke);
  const tightKnee = outside(left.kneeMax, targets.kneeMax) > 2, tightHip = outside(left.hipClosed, targets.hipClosed) < -2;
  let crank = null;
  if ((tightKnee || tightHip) && opts.crankLength) {
    for (const d of [-2.5, -5, -7.5, -10]) {
      if (opts.crankLength + d < 150) break;
      const r = search(d);
      if (r.cost < 0.6 * result.cost && (!crank || r.cost < 0.85 * crank.cost)) crank = r;
    }
  }
  const finish = (r) => {
    const p = predictStroke(stroke, r.change, opts);
    return { ...r, stroke: p.stroke, metrics: strokeMetrics(p.stroke) };
  };
  result = finish(result);
  if (crank) result.withCrank = finish(crank);
  result.before = now;
  return result;
}

// ---- Front end: turn a bar movement into a stem and spacers ----
/** Bar-clamp position relative to the top of the headset. */
export function stemPosition({ length, angle, spacers, headAngle, clampHeight = 40 }) {
  const steer = polar(spacers + clampHeight / 2, 180 - headAngle);
  return add(steer, polar(length, 90 - headAngle + angle));
}
export function chooseStem(hw, want) {
  const head = hw.headAngle, cur = { length: hw.stemLength, angle: hw.stemAngle, spacers: hw.spacersBelow };
  const p0 = stemPosition({ ...cur, headAngle: head });
  const total = hw.spacersBelow + hw.spacersAbove;
  const angles = [...new Set([-17, -6, 6, 17, hw.stemAngle, -hw.stemAngle])];
  const lengths = [...new Set([hw.stemLength, 40, 50, 60, 70, 80, 90, 100, 110, 120])]
    .filter((l) => (hw.kind === 'mtb' ? l <= 90 : l >= 60) || l === hw.stemLength);
  let best = null;
  for (const length of lengths) for (const angle of angles) for (let spacers = 0; spacers <= total; spacers += 5) {
    const d = sub(stemPosition({ length, angle, spacers, headAngle: head }), p0);
    const miss = Math.hypot(d.x - want.x, d.y - want.y);
    const flip = angle === -cur.angle && length === cur.length && angle !== cur.angle;
    const swap = length !== cur.length || (angle !== cur.angle && !flip);
    const cost = miss + (swap ? 6 : flip ? 2 : 0) + Math.abs(spacers - cur.spacers) * 0.03;
    if (!best || cost < best.cost) best = { length, angle, spacers, dx: d.x, dy: d.y, miss, swap, flip, cost };
  }
  return best;
}

// ---- Written advice ----
/** One plain sentence for a line of the results table. single: metrics if only that step is done. */
export function whatToDo(r, { steps, single, after, limit }) {
  if (r.status === 'unknown') return 'Check the joints and measure again.';
  const left = outside(after, r.range), still = Math.abs(left) > limit, show = `${Math.round(after)}${r.unit}`;
  if (r.status !== 'off') return still ? `The steps may push this to ${show}. Check it when you measure again.` : r.status === 'borderline' ? 'Too close to call. No change needed.' : '';
  const helps = steps.filter((s, i) => single[i] && Math.abs(outside(single[i][r.key], r.range)) < 0.85 * Math.abs(r.off));
  const which = helps.length && `Step${helps.length > 1 ? 's' : ''} ${helps.map((s) => s.priority).join(' and ')}`, then = STILL_OUT[r.key][(still ? left : r.off) > 0 ? 1 : 0];
  const parts = helps.some((s) => s.limited) ? ' Your present parts may not reach that far.' : '';
  if (!helps.length) return still ? `No step here fixes this. ${then[0].toUpperCase()}${then.slice(1)}.` : 'The steps together should fix this.';
  return still ? `${which} should bring it closer, to about ${show}. If it is still out when you measure again, ${then}.` : `${which} should fix this.${parts}`;
}
const mm = (x) => `${Math.round(Math.abs(x))} mm`;
/**
 * hw: hardware the rider described. setup: from bikeSetup().
 * Returns ordered steps; each has {part, title, detail, first, why, priority}.
 */
export function buildPlan({ analysis, targets, setup, hw, method = 'corrected', symptoms = [] }) {
  const seatAngle = hw.seatAngle || 73.5;
  const opt = optimise(analysis.stroke, targets, { seatAngle, crankLength: hw.crankLength, method });
  const table = assess(analysis.metrics, targets, method);
  const by = Object.fromEntries(table.map((r) => [r.key, r]));
  const c = opt.change, steps = [], notes = [];
  const sure = (...keys) => keys.some((k) => by[k].status === 'off');
  const reasons = (...keys) => keys.filter((k) => by[k].status === 'off')
    .map((k) => `${by[k].label.replace(/^./, (x) => x.toLowerCase())} is ${Math.round(by[k].value)}${by[k].unit} (target ${by[k].range.map(Math.round).join('–')}${by[k].unit})`).join('; ');

  if (Math.abs(c.saddleUp) >= 3) {
    const up = c.saddleUp > 0, room = up ? hw.seatpostUp : hw.seatpostDown;
    const s = { part: 'saddle-height', delta: c.saddleUp, title: Math.abs(c.saddleUp) > 10 ? `${up ? 'Raise' : 'Lower'} the saddle 10 mm (about ${mm(c.saddleUp)} in total)` : `${up ? 'Raise' : 'Lower'} the saddle ${mm(c.saddleUp)}`, why: reasons('kneeBdc', 'kneeMax', 'hipClosed'), sure: sure('kneeBdc', 'kneeMax', 'hipClosed') };
    if (Math.abs(c.saddleUp) > 10) s.first = 'Go in 10 mm stages: ride, then measure again before the next one. The later steps here will change as you do.';
    s.detail = 'Mark the post with tape first, so you can go back.';
    if (room != null && Math.abs(c.saddleUp) > room) {
      s.detail = up
        ? `The post has only ${mm(room)} before its minimum-insertion mark. Never go past the mark: fit a longer seatpost.`
        : `The post only goes down ${mm(room)} more. Use a shorter post or a lower-profile saddle; if neither is enough, the frame is too tall.`;
      s.limited = true;
    }
    steps.push(s);
  }
  if (Math.abs(c.saddleBack) >= 4) {
    const back = c.saddleBack > 0, room = back ? hw.railsBack : hw.railsForward;
    const s = { part: 'saddle-setback', delta: c.saddleBack, title: `Slide the saddle ${mm(c.saddleBack)} ${back ? 'back' : 'forward'}`, why: reasons('kneeForward', 'hipClosed', 'shoulder', 'trunk'), sure: sure('kneeForward', 'hipClosed', 'shoulder', 'trunk'), detail: 'Keep the same saddle tilt, and recheck the height afterwards: sliding back also lengthens the reach to the pedals.' };
    if (room != null && Math.abs(c.saddleBack) > room) {
      s.detail = `The rails allow only ${mm(room)} more. ${back ? 'Use a seatpost with more setback.' : 'Use a zero-setback seatpost.'}`;
      s.limited = true;
    }
    steps.push(s);
  }
  if (Number.isFinite(setup?.saddleTilt)) {
    const t = setup.saddleTilt;
    const lo = symptoms.includes('saddle') || symptoms.includes('lowBack') ? -6 : -4;
    if (t > 2 || t < lo - 2) {
      steps.push({ part: 'saddle-tilt', delta: (t > 2 ? -1 : 1) * Math.round(Math.abs(t - (t > 2 ? -1 : lo))), title: t > 2 ? `Tip the saddle nose down about ${Math.round(t + 1)}°` : `Bring the saddle nose up about ${Math.round(lo - t)}°`, why: `the saddle is ${Math.abs(t).toFixed(0)}° nose-${t > 0 ? 'up' : 'down'}; level to slightly nose-down suits most riders`, detail: 'Change 1–2° at a time. If you slide forward or load your hands, you have gone too far.', sure: Math.abs(t - (t > 2 ? 2 : lo - 2)) > 1.5 });
    }
  }
  if (Math.abs(c.barUp) >= 5 || Math.abs(c.barForward) >= 5) {
    const words = [];
    if (Math.abs(c.barUp) >= 5) words.push(`${mm(c.barUp)} ${c.barUp > 0 ? 'higher' : 'lower'}`);
    if (Math.abs(c.barForward) >= 5) words.push(`${mm(c.barForward)} ${c.barForward > 0 ? 'further away' : 'closer'}`);
    const s = { part: 'bar', delta: { up: c.barUp, forward: c.barForward }, title: `Bring the ${hw.kind === 'tt' ? 'arm pads' : 'handlebar'} ${words.join(' and ')}`, why: reasons('trunk', 'shoulder', 'elbow', 'hipClosed'), sure: sure('trunk', 'shoulder', 'elbow', 'hipClosed') };
    if (hw.kind === 'tt') s.detail = 'Use pad spacers for height and the pad mounting holes for reach.';
    else if (hw.stemLength) {
      const st = chooseStem(hw, v(c.barForward, c.barUp));
      s.stem = st;
      const bits = [];
      if (st.swap) bits.push(`fit a ${st.length} mm, ${st.angle > 0 ? '+' : ''}${st.angle}° stem`);
      else if (st.flip) bits.push('flip the stem over');
      const ds = st.spacers - hw.spacersBelow;
      if (ds) bits.push(`${ds > 0 ? 'move' : 'take'} ${Math.abs(ds)} mm of spacers ${ds > 0 ? 'from above to below the stem' : 'from below and put them above the stem'}`);
      s.detail = bits.length ? `To do it: ${bits.join(', and ')}. That moves the bar ${mm(st.dy)} ${st.dy >= 0 ? 'up' : 'down'} and ${mm(st.dx)} ${st.dx >= 0 ? 'forward' : 'back'}. Never cut the steerer until the fit has settled.` : 'Your current stem is already the closest standard option; small gains may come from rotating the bar or moving the levers.';
      if (st.miss > 12) {
        s.limited = true;
        const rx = c.barForward - st.dx, ry = c.barUp - st.dy;
        s.detail += ` Stem and spacers alone still miss by ${mm(st.miss)}. ${Math.abs(ry) >= Math.abs(rx) ? (ry > 0 ? 'Consider a riser bar.' : 'Consider a lower headset cover.') : (rx < 0 ? 'Consider a shorter-reach bar.' : 'Consider a longer-reach bar.')} For a future frame, look for about ${mm(ry)} ${ry > 0 ? 'more' : 'less'} stack and ${mm(rx)} ${rx > 0 ? 'more' : 'less'} reach.`;
      }
    }
    if (Math.hypot(c.barUp, c.barForward) > 25) s.first = 'Try about 20 mm of this first, using spacers or by flipping the stem, then measure again before you buy parts.';
    steps.push(s);
  }
  if (opt.withCrank) {
    const d = opt.withCrank.change.crank;
    notes.push(`Moving parts alone leaves the top of the stroke tight. Cranks of ${hw.crankLength + d} mm (${mm(d)} shorter) would open it up; raise the saddle by about the same amount. Normal crank lengths make little difference to power.`);
  }
  if (analysis.metrics.hipRock > 25) notes.push(`The hip moves ${mm(analysis.metrics.hipRock)} up and down. Rocking hips usually mean the saddle is too high: if the knee angle is near its lower limit, lower the saddle 3–5 mm.`);
  if (method === 'raw') notes.push('Joint positions have not been checked by you, so angles can be off by 10° or more. Check the joints before you touch the bike.');
  if (symptoms.length) notes.push('You reported pain or numbness. Pain that lasts, or any numbness that does not go away soon after riding, should be seen by a clinician.');
  steps.forEach((s, i) => { s.priority = i + 1; if (!s.why) s.why = i ? 'keeps the rest of your position in range after the changes above' : 'brings several near-limit angles back together'; });
  const alone = { 'saddle-height': { saddleUp: c.saddleUp }, 'saddle-setback': { saddleBack: c.saddleBack }, bar: { barUp: c.barUp, barForward: c.barForward } };
  const single = steps.map((s) => alone[s.part] && strokeMetrics(predictStroke(analysis.stroke, alone[s.part], { seatAngle }).stroke));
  for (const r of table) r.todo = whatToDo(r, { steps, single, after: opt.metrics[r.key], limit: borderline(r.key, ANGLE_ERROR[method]) });
  return { steps, notes, table, prediction: opt.metrics, predictedStroke: opt.stroke, change: c, optimum: opt };
}
