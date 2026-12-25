// A simulated rider: used by demo mode and by the tests as ground truth.
import { v, add, sub, mul, polar, dist, circleJoin, flexionAt, rad, elevation } from './geometry.js';

export const DEMO_BODY = { thigh: 432, shank: 432, trunk: 505, upperArm: 325, forearm: 262, heelToBall: 150, ballToToe: 58, ankleHeight: 95 };
export const DEMO_BIKE = {
  crankLength: 172.5, wheelDiameter: 678, rearAxle: v(-405, 72), frontAxle: v(590, 72), seatAngle: 73.5, headAngle: 73,
  hipAt: v(-212, 758), bar: v(510, 665),
  saddleOffset: v(-15, -85), saddleLength: 270, saddleTilt: 0,
};
/** Move the parts of a simulated bike the way a plan says. */
export function adjustBike(bike, ch) {
  const up = polar(ch.saddleUp || 0, 180 - bike.seatAngle);
  return {
    ...bike,
    hipAt: add(bike.hipAt, v(up.x - (ch.saddleBack || 0), up.y)),
    bar: add(bike.bar, v(ch.barForward || 0, ch.barUp || 0)),
    crankLength: bike.crankLength + (ch.crank || 0),
    saddleTilt: bike.saddleTilt + (ch.saddleTilt || 0),
  };
}
/** Joint positions at a crank angle. */
export function pose(bike, body, crank, { elbowPref = 18, trunkPref = 45 } = {}) {
  const spindle = v(bike.crankLength * Math.sin(rad(crank)), bike.crankLength * Math.cos(rad(crank)));
  const hip = add(bike.hipAt, v(0, 3 * Math.cos(rad(2 * crank))));
  // Foot pitch: heel up at the back of the stroke, and more so when the leg is stretched.
  const spare = body.thigh + body.shank - dist(hip, add(spindle, v(-110, 110)));
  const pitch = 18 - 12 * Math.sin(rad(crank)) + Math.max(0, 70 - spare) * 0.12;
  const fwd = polar(1, -pitch), up = v(-fwd.y, fwd.x);
  const foot = add(spindle, mul(up, 18));
  const heel = sub(foot, mul(fwd, body.heelToBall)), toe = add(foot, mul(fwd, body.ballToToe));
  const ankle = add(add(heel, mul(fwd, 45)), mul(up, body.ankleHeight - 18));
  const knee = circleJoin(hip, body.thigh, ankle, body.shank, 1);
  // Trunk and elbow settle between the rider's preferences and the bar.
  let best = null;
  for (let t = 5; t < 95; t += 0.5) {
    const s = add(bike.hipAt, polar(body.trunk, t));
    const d = dist(s, bike.bar);
    if (d > body.upperArm + body.forearm || d < 120) continue;
    const e = circleJoin(s, body.upperArm, bike.bar, body.forearm, -1);
    const c = (t - trunkPref) ** 2 + 1.6 * (flexionAt(s, e, bike.bar) - elbowPref) ** 2;
    if (!best || c < best.c) best = { c, s, e };
  }
  const s = best ? best.s : add(bike.hipAt, polar(body.trunk, elevation(bike.hipAt, bike.bar)));
  const e = best ? best.e : circleJoin(s, body.upperArm, bike.bar, body.forearm, -1);
  return { shoulder: s, elbow: e, wrist: bike.bar, hip, knee, ankle, heel, toe };
}
/** Deterministic noise so tests and demo runs are repeatable. */
export function rng(seed = 1) {
  let s = seed >>> 0;
  const u = () => { s = (s + 0x6d2b79f5) >>> 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  return () => Math.sqrt(-2 * Math.log(u() + 1e-12)) * Math.cos(2 * Math.PI * u());
}
/** frames as analyseRide() expects them. bias: {joint:{x,y}} mimics model bias. */
export function simulateRide(bike, body, { seconds = 30, fps = 15, rpm = 85, noise = 6, seed = 1, bias = {}, dropout = 0 } = {}) {
  const g = rng(seed), frames = [];
  for (let i = 0; i < seconds * fps; i++) {
    const t = i / fps, j = pose(bike, body, (t * rpm * 6) % 360);
    for (const k of Object.keys(j)) {
      const b = typeof bias[k] === 'function' ? bias[k]((t * rpm * 6) % 360) : bias[k] || v(0, 0);
      j[k] = v(j[k].x + b.x + g() * noise, j[k].y + b.y + g() * noise);
    }
    frames.push({ t, j, vis: dropout && Math.abs(g()) < dropout ? 0.2 : 0.95 });
  }
  return frames;
}
