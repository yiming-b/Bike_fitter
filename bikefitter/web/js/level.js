// Phone tilt from the browser's orientation event.
/** pitch: lens above (+) or below (-) horizontal. roll: picture tilt from level. */
export function cameraLevel(beta, gamma) {
  const b = (beta * Math.PI) / 180, g = (gamma * Math.PI) / 180;
  const up = { x: -Math.cos(b) * Math.sin(g), y: Math.sin(b), z: Math.cos(b) * Math.cos(g) };
  const pitch = (-Math.asin(Math.max(-1, Math.min(1, up.z))) * 180) / Math.PI;
  const turn = (Math.atan2(up.x, up.y) * 180) / Math.PI;
  return { pitch, roll: turn - 90 * Math.round(turn / 90) };
}
