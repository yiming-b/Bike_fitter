import test from 'node:test';
import assert from 'node:assert/strict';
import { v, dist, flexionAt, angleAt, fitCircle, fitSim, applySim, invertSim, circleJoin } from '../../bikefitter/web/js/geometry.js';
import { analyseRide, strokeMetrics, correctionAt, correctionsFrom, strokeAt, JOINTS, BINS, bodyModel, checkBody } from '../../bikefitter/web/js/cycle.js';
import { buildPlan, predictStroke, outside, chooseStem, stemPosition, assess } from '../../bikefitter/web/js/advisor.js';
import { buildBikeFrame, bikeSetup, wheelYaw, movedFrame } from '../../bikefitter/web/js/bikeframe.js';
import { targetsFor, STYLES, METRICS } from '../../bikefitter/web/js/targets.js';
import { LegTracker, swapLegs } from '../../bikefitter/web/js/legs.js';
import { whatToDo } from '../../bikefitter/web/js/advisor.js';
import { simulateRide, pose, adjustBike, DEMO_BIKE, DEMO_BODY, rng } from '../../bikefitter/web/js/simrider.js';

const near = (a, b, tol, msg = '') => assert.ok(Math.abs(a - b) <= tol, `${msg} ${a} vs ${b} (±${tol})`);
const HW = { kind: 'road', seatAngle: 73.5, headAngle: 73, crankLength: 172.5, stemLength: 100, stemAngle: -6, spacersBelow: 15, spacersAbove: 15, seatpostUp: 80, seatpostDown: 80, railsBack: 20, railsForward: 20 };
const truth = (bike, body = DEMO_BODY) => strokeMetrics(Array.from({ length: BINS }, (_, i) => ({ phase: i * 10, j: pose(bike, body, i * 10) })));
const ride = (bike, o = {}, body = DEMO_BODY) => analyseRide(simulateRide(bike, body, o), { crankLength: bike.crankLength, corrections: o.corrections });

test('angles and circle intersections', () => {
  near(angleAt(v(1, 0), v(0, 0), v(0, 1)), 90, 1e-9);
  near(flexionAt(v(0, 2), v(0, 1), v(0, 0)), 0, 1e-6);
  const k = circleJoin(v(0, 800), 430, v(0, 0), 430, 1);
  assert.ok(k.x > 0, 'the knee bends forward'); near(dist(k, v(0, 0)), 430, 1e-6);
});
test('circle fit ignores outliers', () => {
  const pts = Array.from({ length: 60 }, (_, i) => v(10 + 170 * Math.cos(i), -5 + 170 * Math.sin(i)));
  for (let i = 0; i < 8; i++) pts.push(v(900 + i * 9, 400));
  const f = fitCircle(pts); near(f.r, 170, 1); near(f.c.x, 10, 1);
});
test('similarity fit round-trips', () => {
  const T0 = { a: 1.1, b: 0.2, tx: 30, ty: -8 }, src = [v(0, 0), v(100, 5), v(40, 80)];
  const T = fitSim(src, src.map((p) => applySim(T0, p)));
  near(T.a, 1.1, 1e-9); const p = invertSim(T)(applySim(T, v(7, 9))); near(p.x, 7, 1e-9); near(p.y, 9, 1e-9);
});

for (const dir of [1, -1]) test(`bike frame is metric and forward-positive, facing ${dir > 0 ? 'right' : 'left'}`, () => {
  const s = 0.5, px = (x, y) => v(640 + dir * x * s, 500 - y * s);
  const marks = { bb: px(0, 0), rearAxle: px(-405, 72), frontAxle: px(590, 72), wheelTop: px(590, 411), wheelBottom: px(590, -267), wheelFront: px(929, 72), wheelRear: px(251, 72), saddleNose: px(-60, 690), saddleTail: px(-330, 690), bar: px(500, 610) };
  const f = buildBikeFrame(marks, { wheelDiameter: 678 });
  assert.equal(f.side, dir > 0 ? 'right' : 'left');
  near(f.mmPerPx, 2, 1e-6); near(f.points.bar.x, 500, 1e-6); near(f.points.bar.y, 610, 1e-6);
  const b = f.toImage(v(100, 200)), q = f.toBike(b); near(q.x, 100, 1e-6); near(q.y, 200, 1e-6);
  const st = bikeSetup(f.points); near(st.barDrop, 80, 1e-6); near(st.saddleTilt, 0, 1e-6); near(st.saddleSetback, 60, 1e-6);
  assert.ok(wheelYaw(marks).yaw < 1e-3);
  // Rollers: the whole picture shifts and turns a little.
  const T = { a: Math.cos(0.03), b: Math.sin(0.03), tx: 25, ty: -12 };
  const m = movedFrame(f, T).toBike(applySim(T, marks.bar)); near(m.x, 500, 1e-6); near(m.y, 610, 1e-6);
});
test('missing marks are reported', () => assert.deepEqual(buildBikeFrame({ bb: v(0, 0) }, { wheelDiameter: 678 }).missing, ['rearAxle', 'frontAxle', 'wheelTop', 'wheelBottom']));

test('stroke analysis recovers true angles from noisy, slow video', () => {
  const t = truth(DEMO_BIKE);
  for (const [fps, seed] of [[30, 1], [12, 2], [9, 3]]) {
    const a = ride(DEMO_BIKE, { fps, seed, noise: 8, dropout: 0.1 });
    assert.ok(a.ok, a.error);
    for (const k of ['kneeBdc', 'kneeMax', 'trunk', 'hipClosed', 'elbow', 'shoulder']) near(a.metrics[k], t[k], 2, `${k} at ${fps} fps`);
    near(a.metrics.kneeForward, t.kneeForward, 8); near(a.quality.cadence, 85, 2); near(a.quality.circleRadius, 172.5, 4);
  }
});
test('rides that cannot be trusted are refused', () => {
  assert.equal(ride(DEMO_BIKE, { seconds: 2 }).ok, false);
  const still = Array.from({ length: 200 }, (_, i) => ({ t: i / 20, vis: 1, j: pose(DEMO_BIKE, DEMO_BODY, 90) }));
  assert.equal(analyseRide(still, {}).ok, false);
  const back = simulateRide(DEMO_BIKE, DEMO_BODY, { rpm: -85 });
  assert.match(analyseRide(back, { crankLength: 172.5 }).error, /backwards/);
  const wrong = analyseRide(simulateRide(DEMO_BIKE, DEMO_BODY), { crankLength: 140 });
  assert.ok(wrong.quality.warnings.some((w) => /crank/.test(w)));
});
test('joint corrections remove a bias that changes around the stroke', () => {
  const bias = { hip: v(-10, -30), knee: (p) => v(-18 * Math.cos((p * Math.PI) / 180), 12) };
  const t = truth(DEMO_BIKE), raw = ride(DEMO_BIKE, { bias });
  assert.ok(Math.abs(raw.metrics.kneeBdc - t.kneeBdc) > 6, 'the bias matters');
  const corrections = [0, 90, 180, 270].map((phase) => ({ phase, offsets: { hip: v(10, 30), knee: v(-bias.knee(phase).x, -12) } }));
  const fixed = ride(DEMO_BIKE, { bias, corrections });
  near(fixed.metrics.kneeBdc, t.kneeBdc, 1.5); near(fixed.metrics.kneeMax, t.kneeMax, 1.5);
});
test('corrections interpolate across the top of the stroke', () => {
  const c = [{ phase: 350, offsets: { hip: v(10, 0) } }, { phase: 30, offsets: { hip: v(20, 0) } }];
  near(correctionAt(c, 10, 'hip').x, 15, 1e-9); near(correctionAt(c, 0, 'hip').x, 12.5, 1e-9); assert.equal(correctionAt([], 0, 'hip').x, 0);
});
test('body model matches the rider', () => {
  const b = bodyModel(ride(DEMO_BIKE).stroke); near(b.thigh, DEMO_BODY.thigh, 8); near(b.trunk, DEMO_BODY.trunk, 8);
  assert.equal(checkBody(b, 1760).length, 0); assert.ok(checkBody(b, 2150).length > 0);
});

test('predicting no change changes nothing', () => {
  const a = ride(DEMO_BIKE), m = strokeMetrics(predictStroke(a.stroke, {}).stroke);
  for (const k of ['kneeBdc', 'trunk', 'elbow', 'hipClosed']) near(m[k], a.metrics[k], 0.05, k);
});
test('predicted directions are right', () => {
  const s = ride(DEMO_BIKE).stroke, m0 = strokeMetrics(s), m = (c) => strokeMetrics(predictStroke(s, c).stroke);
  assert.ok(m({ saddleUp: 15 }).kneeBdc < m0.kneeBdc - 2); assert.ok(m({ barUp: 30 }).trunk > m0.trunk + 1);
  assert.ok(m({ barForward: 30 }).trunk < m0.trunk - 1); assert.ok(m({ saddleBack: 20 }).kneeForward < m0.kneeForward - 5);
  assert.ok(m({ crank: -10 }).kneeMax < m0.kneeMax - 1);
});
test('a good position gets no advice', () => {
  const p = buildPlan({ analysis: ride(DEMO_BIKE), targets: targetsFor({ style: 'endurance' }), setup: { saddleTilt: -1 }, hw: HW });
  assert.deepEqual(p.steps, []);
});
test('single faults produce the matching fix', () => {
  const plan = (ch) => buildPlan({ analysis: ride(adjustBike(DEMO_BIKE, ch)), targets: targetsFor({ style: 'endurance' }), setup: {}, hw: HW });
  assert.match(plan({ saddleUp: -35 }).steps[0].title, /^Raise the saddle 10 mm/);
  assert.match(plan({ saddleUp: 30 }).steps[0].title, /^Lower the saddle 10 mm/);
  const far = plan({ barForward: 40, barUp: -50 }); assert.equal(far.steps[0].part, 'bar'); assert.match(far.steps[0].title, /higher|closer/);
  assert.match(plan({ barForward: -70, barUp: 40 }).steps.find((s) => s.part === 'bar').title, /lower|further/);
});
test('following the advice in 10 mm stages converges for many riders and bikes', () => {
  const g = rng(42); let solved = 0; const N = 40;
  for (let i = 0; i < N; i++) {
    const k = 1 + 0.06 * Math.max(-1.6, Math.min(1.6, g()));
    const body = Object.fromEntries(Object.entries(DEMO_BODY).map(([n, x]) => [n, x * k]));
    let bike = { ...DEMO_BIKE, hipAt: v(-212 * k, 758 * k), bar: v(510 * k, 665 * k) };
    bike = adjustBike(bike, { saddleUp: g() * 20, saddleBack: g() * 10, barUp: g() * 20, barForward: g() * 20 });
    const targets = targetsFor({ style: 'endurance' });
    const miss = (m) => Object.entries(targets).reduce((s, [n, r]) => s + METRICS[n].weight * Math.abs(outside(m[n], r)) / (n === 'kneeForward' ? 4 : 1), 0);
    const before = miss(truth(bike, body));
    for (let round = 0; round < 8; round++) {
      const p = buildPlan({ analysis: ride(bike, { seed: i * 10 + round, seconds: 15 }, body), targets, setup: {}, hw: HW });
      if (!p.steps.length) break;
      const c = p.change; bike = adjustBike(bike, { ...c, saddleUp: Math.max(-10, Math.min(10, c.saddleUp)) });
    }
    const m = truth(bike, body), after = miss(m);
    assert.ok(after <= before + 2, `rider ${i} got worse: ${before} -> ${after}`);
    if (Math.abs(outside(m.kneeBdc, targets.kneeBdc)) <= 3 && Math.abs(outside(m.trunk, targets.trunk)) <= 3) solved++;
  }
  assert.ok(solved >= N * 0.95, `${solved}/${N} solved`);
});
test('hardware limits are respected', () => {
  const analysis = ride(adjustBike(DEMO_BIKE, { saddleUp: -40 }));
  const s = buildPlan({ analysis, targets: targetsFor({ style: 'endurance' }), setup: {}, hw: { ...HW, seatpostUp: 5 } }).steps[0];
  assert.ok(s.limited); assert.match(s.detail, /minimum-insertion/);
});
test('saddle tilt advice', () => {
  const p = (t) => buildPlan({ analysis: ride(DEMO_BIKE), targets: targetsFor({ style: 'endurance' }), setup: { saddleTilt: t }, hw: HW }).steps;
  assert.match(p(6)[0].title, /nose down/); assert.match(p(-12)[0].title, /nose up/); assert.equal(p(-2).length, 0);
});
test('uncertain joints make the advice more cautious', () => {
  const analysis = ride(adjustBike(DEMO_BIKE, { saddleUp: -14 })), targets = targetsFor({ style: 'endurance' });
  assert.equal(assess(analysis.metrics, targets, 'raw').some((r) => r.status === 'off'), false);
  const p = buildPlan({ analysis, targets, setup: {}, hw: HW, method: 'raw' });
  assert.equal(p.steps.length, 0); assert.ok(p.notes.some((n) => /not been checked/.test(n)));
});
test('stem geometry', () => {
  const p = stemPosition({ length: 100, angle: -17, spacers: 0, headAngle: 73 }); near(p.y, 20 * Math.sin((73 * Math.PI) / 180), 0.1, 'a -17° stem is level');
  const s = chooseStem(HW, v(0, 20)); assert.ok(s.dy > 12 && s.miss < 8);
  const none = chooseStem(HW, v(0, 0)); assert.equal(none.swap, false); assert.equal(none.spacers, 15);
});
test('targets stay valid for every style, flexibility and symptom', () => {
  for (const style of Object.keys(STYLES)) for (const flexibility of ['low', 'average', 'high']) for (const symptoms of [[], ['kneeFront'], ['kneeBack', 'lowBack'], ['kneeFront', 'kneeBack', 'hands']]) {
    const t = targetsFor({ style, flexibility, symptoms });
    for (const [k, [lo, hi]] of Object.entries(t)) assert.ok(METRICS[k] && lo < hi, `${style} ${k}`);
  }
});
import { measure, TRUE } from './camera-error.mjs';
test('camera placement within the guide keeps angles usable', () => {
  for (const c of [{}, { yaw: 5 }, { yaw: -5 }, { distance: 3000, along: 200 }, { tilt: 4 }]) {
    const m = measure(c); for (const k of ['kneeBdc', 'trunk', 'kneeMax']) near(m[k], TRUE[k], 3, `${k} ${JSON.stringify(c)}`);
  }
});
test('small slips of the hand are averaged out across the pictures', () => {
  const T = truth(DEMO_BIKE), a = ride(DEMO_BIKE, { bias: { hip: v(-10, -30), knee: v(8, 8) } }), g = rng(9), was = [], now = [];
  for (let n = 0; n < 40; n++) {
    const pics = [180, 315, 0, 90, 270].map((phase) => ({ phase, pts: Object.fromEntries(Object.entries(pose(DEMO_BIKE, DEMO_BODY, phase)).map(([k, p]) => [k, v(p.x + g() * 11, p.y + g() * 11)])) }));
    const plain = pics.map((c) => ({ phase: c.phase, offsets: Object.fromEntries(JOINTS.map((k) => { const m = strokeAt(a.stroke, c.phase, k); return [k, v(c.pts[k].x - m.x, c.pts[k].y - m.y)]; })) }));
    const err = (corrections) => ride(DEMO_BIKE, { bias: { hip: v(-10, -30), knee: v(8, 8) }, corrections }).metrics.kneeBdc - T.kneeBdc;
    was.push(err(plain) ** 2); now.push(err(correctionsFrom(a.stroke, pics)) ** 2);
  }
  const rms = (x) => Math.sqrt(x.reduce((p, q) => p + q) / x.length);
  assert.ok(rms(now) < 0.92 * rms(was), `${rms(now)} vs ${rms(was)}`); assert.ok(rms(now) < 3.5);
});
test('misplaced feet cannot trigger saddle advice when joints are unchecked', () => {
  const analysis = ride(DEMO_BIKE, { bias: { heel: v(-60, 0), toe: v(-60, 0) } }), targets = targetsFor({ style: 'endurance' });
  assert.ok(analysis.metrics.kneeForward > targets.kneeForward[1] + 20);
  assert.deepEqual(buildPlan({ analysis, targets, setup: {}, hw: HW, method: 'raw' }).steps, []);
});

test('swapped legs are put back, and lost ones are dropped', () => {
  const bike = DEMO_BIKE, r = rng(4), wrong = (a, b) => dist(a.ankle, b.ankle) > 60 || dist(a.knee, b.knee) > 60;
  for (const fps of [10, 28]) {
    const legs = new LegTracker(bike.crankLength), truthAt = [], lost = []; let live = 0;
    for (let i = 0; i < 300; i++) {
      const t = i / fps + r() * 0.004, near = pose(bike, DEMO_BODY, (t * 492) % 360), far = pose(bike, DEMO_BODY, (t * 492 + 180) % 360);
      let a = near, b = far; const x = i % 25;
      if (x >= 5 && x < 11) { a = swapLegs(near, far); b = swapLegs(far, near); } // 6 pictures in a row
      else if (x === 15) { a = { ...near, knee: far.knee }; b = { ...far, knee: near.knee }; } // the knee only
      else if (x === 20) { a = { ...near, heel: v(-60, 20), toe: v(20, 10) }; b = a; lost.push(i); }
      truthAt.push(near); const o = legs.add(t, a, b);
      if (i > 50 && x !== 15 && x !== 20 && wrong(o.swapped ? swapLegs(a, b) : a, near)) live++;
    }
    const out = legs.resolve();
    assert.equal(out.filter((o, i) => o.ok && wrong(o.j, truthAt[i])).length, 0, `${fps} a second`);
    assert.ok(lost.every((i) => !out[i].ok)); assert.ok(out.filter((o) => o.ok).length >= 280);
    assert.ok(live <= 6, `live mistakes ${live}`);
  }
});
test('every line that is out of range says what to do', () => {
  for (const change of [{}, { saddleUp: 45 }, { saddleUp: -40, barForward: 50 }, { barUp: -70 }]) {
    const bike = adjustBike(DEMO_BIKE, change), analysis = ride(bike, { noise: 0 });
    const plan = buildPlan({ analysis, targets: targetsFor({ style: 'endurance', flexibility: 'average' }), setup: {}, hw: HW });
    for (const r of plan.table) if (r.status === 'off') { assert.match(r.todo, /^(Step|No step|The steps)/); assert.doesNotMatch(r.todo, /NaN|undefined/); }
  }
  const row = { key: 'kneeBdc', unit: '°', range: [33, 43], status: 'off', off: 8 }, step = { priority: 1 };
  const ask = (single, after) => whatToDo(row, { steps: [step], single: [{ kneeBdc: single }], after, limit: 2 });
  assert.equal(ask(40, 40), 'Step 1 should fix this.');
  assert.match(ask(48, 48), /closer, to about 48°.*raise the saddle/);
  assert.match(ask(51, 51), /^No step here fixes this\. Raise the saddle/);
});
