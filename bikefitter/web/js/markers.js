// Optional coloured stickers on the joints. The pose model finds roughly where
// each joint is; the sticker nearby then gives its exact position.
import { v, dist } from './geometry.js';

/** Average colour of a small patch, for picking the sticker colour. */
export function sampleColour(img, p, r = 2) {
  let R = 0, G = 0, B = 0, n = 0;
  for (let y = Math.round(p.y) - r; y <= p.y + r; y++) for (let x = Math.round(p.x) - r; x <= p.x + r; x++) {
    if (x < 0 || y < 0 || x >= img.width || y >= img.height) continue;
    const i = 4 * (y * img.width + x); R += img.data[i]; G += img.data[i + 1]; B += img.data[i + 2]; n++;
  }
  return n ? [R / n, G / n, B / n] : null;
}
const hsv = (r, g, b) => {
  const mx = Math.max(r, g, b), d = mx - Math.min(r, g, b);
  const h = !d ? 0 : mx === r ? ((g - b) / d + 6) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [h * 60, mx ? d / mx : 0, mx / 255];
};
export const isUsableColour = (rgb) => { const [, s, val] = hsv(...rgb); return s > 0.45 && val > 0.3; };

/** Finds the sticker nearest to `p` within `reach` px; null if there is none. */
export function findSticker(img, p, colour, reach) {
  const [h0, s0] = hsv(...colour), x0 = Math.max(0, Math.floor(p.x - reach)), y0 = Math.max(0, Math.floor(p.y - reach));
  const w = Math.min(img.width, Math.ceil(p.x + reach) + 1) - x0, h = Math.min(img.height, Math.ceil(p.y + reach) + 1) - y0;
  if (w <= 0 || h <= 0) return null;
  const hit = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = 4 * ((y + y0) * img.width + x + x0), [hh, s, val] = hsv(img.data[i], img.data[i + 1], img.data[i + 2]);
    const dh = Math.abs(((hh - h0 + 540) % 360) - 180);
    if (dh < 16 && s > 0.6 * s0 && val > 0.2) hit[y * w + x] = 1;
  }
  let best = null; // nearest compact blob
  const stack = [];
  for (let k = 0; k < hit.length; k++) if (hit[k] === 1) {
    let n = 0, sx = 0, sy = 0, lx = w, hx = 0, ly = h, hy = 0; stack.push(k); hit[k] = 2;
    while (stack.length) {
      const c = stack.pop(), x = c % w, y = (c - x) / w; n++; sx += x; sy += y;
      lx = Math.min(lx, x); hx = Math.max(hx, x); ly = Math.min(ly, y); hy = Math.max(hy, y);
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const X = x + dx, Y = y + dy;
        if (X >= 0 && Y >= 0 && X < w && Y < h && hit[Y * w + X] === 1) { hit[Y * w + X] = 2; stack.push(Y * w + X); }
      }
    }
    const bw = hx - lx + 1, bh = hy - ly + 1;
    if (n < 12 || n < 0.45 * bw * bh || Math.max(bw, bh) > 3 * Math.min(bw, bh)) continue;
    const q = v(sx / n + x0, sy / n + y0), d = dist(q, p);
    if (d <= reach && (!best || d < best.d)) best = { ...q, d, area: n };
  }
  return best && v(best.x, best.y);
}
export const STICKER_JOINTS = ['shoulder', 'elbow', 'wrist', 'hip', 'knee', 'ankle'];
