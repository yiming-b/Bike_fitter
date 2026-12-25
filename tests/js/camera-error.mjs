// How much do camera placement errors change the measured angles?
// Projects the simulated rider through a pinhole camera. Run: node tests/js/camera-error.mjs
import { v, rad } from '../../bikefitter/web/js/geometry.js';
import { pose, DEMO_BIKE, DEMO_BODY } from '../../bikefitter/web/js/simrider.js';
import { strokeMetrics, BINS } from '../../bikefitter/web/js/cycle.js';
import { buildBikeFrame } from '../../bikefitter/web/js/bikeframe.js';

// Distance of each joint from the bike's centre plane towards the camera, mm.
const DEPTH = { shoulder: 180, elbow: 210, wrist: 210, hip: 90, knee: 110, ankle: 115, heel: 115, toe: 125 };
export function measure({ distance = 3500, height = 750, yaw = 0, tilt = 0, along = 0 }) {
  const f = 1400, cy = Math.cos(rad(yaw)), sy = Math.sin(rad(yaw)), ct = Math.cos(rad(tilt)), st = Math.sin(rad(tilt));
  const target = { x: 60, y: height };
  const project = (p, z = 0) => { // camera swung around the target by yaw, slid by `along`, pitched by tilt
    const X = p.x - target.x, x1 = X * cy - z * sy - along, z1 = X * sy + z * cy, y1 = p.y - target.y;
    const d = distance - z1, y2 = y1 * ct + d * st, d2 = d * ct - y1 * st;
    return v(960 + (f * x1) / d2, 540 - (f * y2) / d2);
  };
  const r = DEMO_BIKE.wheelDiameter / 2, fa = DEMO_BIKE.frontAxle;
  const marks = { bb: project(v(0, 0)), rearAxle: project(DEMO_BIKE.rearAxle), frontAxle: project(fa), wheelTop: project(v(fa.x, fa.y + r)), wheelBottom: project(v(fa.x, fa.y - r)) };
  const frame = buildBikeFrame(marks, DEMO_BIKE);
  return strokeMetrics(Array.from({ length: BINS }, (_, i) => {
    const j = pose(DEMO_BIKE, DEMO_BODY, i * 10);
    return { phase: i * 10, j: Object.fromEntries(Object.entries(j).map(([k, p]) => [k, frame.toBike(project(p, DEPTH[k]))])) };
  }));
}
export const TRUE = strokeMetrics(Array.from({ length: BINS }, (_, i) => ({ phase: i * 10, j: pose(DEMO_BIKE, DEMO_BODY, i * 10) })));
if (process.argv[1]?.endsWith('camera-error.mjs')) {
  const cases = { 'ideal, 3.5 m': {}, '2 m away': { distance: 2000 }, '1.5 m away': { distance: 1500 }, 'turned 5°': { yaw: 5 }, 'turned 10°': { yaw: 10 }, 'turned 15°': { yaw: 15 }, 'turned 20°': { yaw: 20 }, 'turned -10°': { yaw: -10 }, 'lens at 1.4 m, tilted': { height: 1130, tilt: 0 }, 'tilted 10°': { tilt: 10 }, 'slid 0.5 m along': { along: 500 } };
  const keys = ['kneeBdc', 'kneeMax', 'hipClosed', 'trunk', 'shoulder', 'elbow', 'kneeForward'];
  console.log('| Camera | ' + keys.join(' | ') + ' |\n|' + '---|'.repeat(keys.length + 1));
  for (const [n, c] of Object.entries(cases)) { const m = measure(c); console.log(`| ${n} | ` + keys.map((k) => (m[k] - TRUE[k]).toFixed(1)).join(' | ') + ' |'); }
}
