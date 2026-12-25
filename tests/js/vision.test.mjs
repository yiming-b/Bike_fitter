import test from 'node:test';
import assert from 'node:assert/strict';
import { PatchTracker, toGray } from '../../bikefitter/web/js/tracker.js';
import { findSticker, sampleColour, isUsableColour } from '../../bikefitter/web/js/markers.js';
import { cameraLevel } from '../../bikefitter/web/js/level.js';
import { applySim, dist, v } from '../../bikefitter/web/js/geometry.js';
import { rng } from '../../bikefitter/web/js/simrider.js';

function picture(T = { a: 1, b: 0, tx: 0, ty: 0 }, hide = -1, W = 480, H = 270) {
  const img = { width: W, height: H, data: new Uint8ClampedArray(W * H * 4) }, g = rng(3);
  const pts = [v(100, 200), v(380, 200), v(330, 90)];
  for (let i = 0; i < W * H; i++) { const c = 120 + 5 * g(); img.data.set([c, c, c, 255], i * 4); }
  pts.forEach((p, k) => { // a distinct little pattern at each point
    if (k === hide) return;
    const q = applySim(T, p);
    for (let y = -9; y <= 9; y++) for (let x = -9; x <= 9; x++) {
      const on = [x * y > 0, Math.hypot(x, y) < 6, x + y > 0][k];
      const i = 4 * ((Math.round(q.y) + y) * W + Math.round(q.x) + x), c = on ? 235 : 20;
      img.data.set([c, c, c, 255], i);
    }
  });
  return { img, pts };
}
test('tracker follows a bike wandering on rollers, even with one point hidden', () => {
  const { img, pts } = picture(), tr = new PatchTracker(toGray(img), pts);
  assert.ok(tr.ok);
  for (let f = 1; f <= 30; f++) {
    const th = 0.03 * Math.sin(f / 5), T = { a: Math.cos(th), b: Math.sin(th), tx: 35 * Math.sin(f / 6), ty: 6 * Math.sin(f / 3) };
    const got = tr.update(toGray(picture(T, f % 7 === 0 ? 1 : -1).img));
    assert.ok(got, `frame ${f}`);
    for (const p of pts) assert.ok(dist(applySim(got, p), applySim(T, p)) < 2, `frame ${f}`);
  }
});
test('tracker says when it is lost and refuses blank patches', () => {
  const { img, pts } = picture(), tr = new PatchTracker(toGray(img), pts);
  const blank = { width: 480, height: 270, data: new Uint8ClampedArray(480 * 270 * 4).fill(120) };
  assert.equal(tr.update(toGray(blank)), null);
  assert.ok(tr.update(toGray(img)), 'recovers');
  assert.equal(new PatchTracker(toGray(blank), pts).ok, false);
});
test('stickers are found near the joint, others ignored', () => {
  const W = 200, H = 200, img = { width: W, height: H, data: new Uint8ClampedArray(W * H * 4).fill(130) };
  const dot = (cx, cy, r, c) => { for (let y = -r; y <= r; y++) for (let x = -r; x <= r; x++) if (x * x + y * y <= r * r) img.data.set([...c, 255], 4 * ((cy + y) * W + cx + x)); };
  dot(110, 95, 5, [30, 220, 60]); dot(175, 100, 5, [30, 220, 60]); dot(95, 100, 5, [220, 30, 30]);
  for (let x = 60; x < 140; x++) img.data.set([30, 220, 60, 255], 4 * (125 * W + x)); // a green stripe is not a dot
  const c = sampleColour(img, v(110, 95)); assert.ok(isUsableColour(c)); assert.equal(isUsableColour([120, 118, 121]), false);
  const q = findSticker(img, v(100, 100), c, 40); assert.ok(dist(q, v(110, 95)) < 0.6);
  assert.equal(findSticker(img, v(30, 30), c, 20), null);
});
test('phone level', () => {
  const up = cameraLevel(90, 0); assert.ok(Math.abs(up.pitch) < 1e-9 && Math.abs(up.roll) < 1e-9);
  assert.ok(Math.abs(cameraLevel(0, 0).pitch + 90) < 1e-6, 'flat on a table looks down');
  const side = cameraLevel(0, -90); assert.ok(Math.abs(side.pitch) < 1e-6 && Math.abs(side.roll) < 1e-6, 'landscape');
  assert.ok(Math.abs(cameraLevel(80, 0).pitch + 10) < 1e-6);
});
