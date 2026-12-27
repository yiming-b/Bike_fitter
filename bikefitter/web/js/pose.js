// Pose model wrapper. Each picture is analysed on its own ("IMAGE" mode): the
// model's built-in smoothing would lag behind fast-moving feet and shrink the
// measured range of motion.
import { v } from './geometry.js';

const LEFT = { shoulder: 11, elbow: 13, wrist: 15, hip: 23, knee: 25, ankle: 27, heel: 29, toe: 31 };
export class PoseEngine {
  static async create(model = 'heavy') {
    const { FilesetResolver, PoseLandmarker } = await import('/assets/vision_bundle.mjs');
    const files = await FilesetResolver.forVisionTasks('/assets/wasm');
    const make = (delegate) => PoseLandmarker.createFromOptions(files, {
      baseOptions: { modelAssetPath: `/assets/pose_landmarker_${model}.task`, delegate }, runningMode: 'IMAGE', numPoses: 1,
    });
    const e = new PoseEngine();
    e.model = model;
    try { e.task = await make('GPU'); e.delegate = 'GPU'; } catch { e.task = await make('CPU'); e.delegate = 'CPU'; }
    return e;
  }
  /** Returns 33 points in canvas pixels, or null when nobody is seen. */
  detect(canvas) {
    const r = this.task.detect(canvas), lm = r.landmarks?.[0];
    const out = lm && lm.map((p) => ({ x: p.x * canvas.width, y: p.y * canvas.height, vis: p.visibility ?? 0 }));
    r.close?.();
    return out || null;
  }
}
/** Picks the joints on one side. vis is low if any leg joint is hidden. */
export function sideJoints(points, side) {
  const j = {}, seen = {};
  for (const [k, i] of Object.entries(LEFT)) { const p = points[side === 'right' ? i + 1 : i]; j[k] = v(p.x, p.y); seen[k] = p.vis; }
  const all = Object.values(seen), legs = Math.min(seen.hip, seen.knee, seen.ankle);
  return { j, vis: legs < 0.4 ? Math.min(legs, 0.49) : all.reduce((a, b) => a + b, 0) / all.length };
}
/** The side nearest the camera, from which way the rider faces: hands ahead of hips. Steadier than asking which side is clearer. */
export const likelySide = (p) => (p[15].x + p[16].x < p[23].x + p[24].x ? 'left' : 'right');
