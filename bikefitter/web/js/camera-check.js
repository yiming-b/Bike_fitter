// Live advice about the camera. Limits come from tests/js/camera-error.mjs.
import { wheelYaw } from './bikeframe.js';
import { v } from './geometry.js';

/** Brightness and sharpness of a grey image. */
export function imageStats({ data, width, height }) {
  let s = 0, dark = 0, bright = 0, lap = 0, n = 0;
  for (let y = 2; y < height - 2; y += 2) for (let x = 2; x < width - 2; x += 2) {
    const i = y * width + x, g = data[i]; s += g; n++;
    if (g < 25) dark++; if (g > 245) bright++;
    lap += (4 * g - data[i - 1] - data[i + 1] - data[i - width] - data[i + width]) ** 2;
  }
  return { mean: s / n, dark: dark / n, bright: bright / n, sharp: lap / n };
}
const item = (id, label, status, msg) => ({ id, label, status, msg });

export function checkCamera({ width, height, fps, stats, body, level, marks, frame }) {
  const out = [];
  const big = Math.max(width, height);
  out.push(item('res', 'Picture size', big >= 1280 ? 'ok' : big >= 960 ? 'warn' : 'bad', big >= 1280 ? `${width}×${height}` : `${width}×${height} is small. Choose 720p or more if you can.`));
  if (width < height) out.push(item('orient', 'Orientation', 'bad', 'Turn the phone sideways so the whole bike fits.'));
  if (stats) {
    const [st, msg] = stats.mean < 55 ? ['bad', 'Too dark. Add light on the rider’s side; dim light also blurs the feet.']
      : stats.bright > 0.25 ? ['warn', 'Very bright areas. Avoid a window behind the rider.'] : ['ok', 'Good'];
    out.push(item('light', 'Light', st, msg));
  }
  if (fps) out.push(item('fps', 'Frames measured per second', fps >= 8 ? 'ok' : fps >= 4 ? 'warn' : 'bad', fps >= 8 ? `${fps.toFixed(0)}` : `${fps.toFixed(1)}: slow. Choose the “Full” pose model under More options, or ride longer.`));
  if (level) {
    const p = Math.abs(level.pitch), r = Math.abs(level.roll);
    out.push(item('pitch', 'Lens level', p <= 4 ? 'ok' : p <= 10 ? 'warn' : 'bad', p <= 4 ? 'Level' : `Tilt the phone ${level.pitch > 0 ? 'down' : 'up'} ${p.toFixed(0)}°, and change its height instead of its tilt.`));
    out.push(item('roll', 'Horizon', r <= 3 ? 'ok' : 'warn', r <= 3 ? 'Level' : `Picture leans ${r.toFixed(0)}°.`));
  }
  if (!body) out.push(item('body', 'Rider in view', 'unknown', 'Sit on the bike to check this.'));
  else {
    const m = 0.03, ys = body.points.map((p) => p.y / height), xs = body.points.map((p) => p.x / width);
    const cut = Math.min(...ys) < m || Math.max(...ys) > 1 - m || Math.min(...xs) < m || Math.max(...xs) > 1 - m;
    const tall = Math.max(...ys) - Math.min(...ys);
    out.push(cut ? item('body', 'Rider in view', 'bad', 'Part of the rider is at the edge. Move the camera back.')
      : body.vis < 0.6 ? item('body', 'Rider in view', 'warn', 'The rider is hard to see. Wear close-fitting clothes that contrast with the background.')
        : tall < 0.45 ? item('body', 'Rider in view', 'warn', 'The rider looks small. Move a little closer or zoom in (not the wide lens).')
          : item('body', 'Rider in view', 'ok', 'Whole rider visible'));
  }
  if (frame?.ok) {
    const w = wheelYaw(marks);
    if (w) {
      const lim = Math.max(10, w.detectable);
      out.push(w.inconsistent ? item('yaw', 'Camera square to the bike', 'warn', 'The wheel looks wider than it is tall. Check the four tyre marks.')
        : w.yaw <= lim ? item('yaw', 'Camera square to the bike', 'ok', `Within the ${lim.toFixed(0)}° this check can see. Measure lens-to-axle distances for better.`)
          : item('yaw', 'Camera square to the bike', w.yaw > 15 ? 'bad' : 'warn', `Turned about ${w.yaw.toFixed(0)}°. Make the lens equally far from both axles.`));
    }
    const c = frame.toBike(v(width / 2, height / 2));
    const okX = Math.abs(c.x - 50) < 400, okY = c.y > 250 && c.y < 950;
    out.push(okX && okY ? item('aim', 'Camera aim', 'ok', 'Centred on the bike')
      : item('aim', 'Camera aim', 'warn', !okX ? `Slide the camera towards the ${c.x > 50 ? 'rear' : 'front'} wheel so it faces the middle of the bike.` : `Move the camera ${c.y >= 950 ? 'down' : 'up'}, to about saddle height.`));
    if (Math.abs(frame.axleTilt) > 4) out.push(item('tilt', 'Bike level in picture', 'warn', `The axle line leans ${Math.abs(frame.axleTilt).toFixed(0)}°. Level the camera, or put a block under the front wheel.`));
    if (frame.scaleMismatch != null && Math.abs(frame.scaleMismatch) > 0.04) out.push(item('scale', 'Scale', 'warn', `Wheel size and wheelbase disagree by ${Math.abs(frame.scaleMismatch * 100).toFixed(0)}%. Check both numbers and marks.`));
  }
  return out;
}
