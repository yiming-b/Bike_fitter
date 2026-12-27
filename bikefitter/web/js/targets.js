// Target ranges. Every number is explained, with sources and evidence grade,
// in docs/bike-fitting-guide.md. Keep the two in step.
// Grade A = systematic review or several studies; B = single/observational
// studies; C = common fitter convention, weak or no research support.
export const METRICS = {
  kneeBdc:     { label: 'Knee bend, pedal at the bottom', unit: '°', grade: 'A', sigma: 1, weight: 3 },
  kneeMax:     { label: 'Greatest knee bend, pedal near the top', unit: '°', grade: 'C', sigma: 1, weight: 1 },
  hipClosed:   { label: 'Tightest hip angle', unit: '°', grade: 'C', sigma: 1, weight: 1.2 },
  trunk:       { label: 'Back angle above horizontal', unit: '°', grade: 'C', sigma: 1, weight: 1.5 },
  shoulder:    { label: 'Arm-to-torso angle', unit: '°', grade: 'C', sigma: 1, weight: 1 },
  elbow:       { label: 'Elbow bend', unit: '°', grade: 'B', sigma: 1, weight: 1 },
  kneeForward: { label: 'Knee ahead of pedal axle, pedal forward', unit: ' mm', grade: 'C', sigma: 3, weight: 0.6 },
};
const base = { kneeBdc: [33, 43], kneeMax: [100, 116], hipClosed: [48, 90], shoulder: [70, 95], elbow: [10, 30], kneeForward: [-25, 15] };
export const STYLES = {
  endurance:   { name: 'Road – endurance', targets: { ...base, trunk: [43, 55] } },
  performance: { name: 'Road – performance', targets: { ...base, trunk: [35, 45], hipClosed: [44, 90] } },
  gravel:      { name: 'Gravel', targets: { ...base, trunk: [43, 55] } },
  mtb:         { name: 'Mountain bike (cross-country)', targets: { ...base, trunk: [42, 55], elbow: [15, 40] } },
  city:        { name: 'City / upright', targets: { ...base, trunk: [55, 80], shoulder: [45, 85], elbow: [10, 45], kneeForward: [-60, 15] } },
  tt:          { name: 'Triathlon / time trial', targets: { ...base, trunk: [12, 28], hipClosed: [38, 90], shoulder: [70, 95], elbow: [75, 105], kneeForward: [0, 90] } },
};

export const SYMPTOMS = {
  kneeFront: 'Pain at the front of the knee',
  kneeBack: 'Pain behind the knee',
  lowBack: 'Lower-back pain',
  neck: 'Neck or shoulder pain',
  hands: 'Numb or sore hands',
  saddle: 'Saddle discomfort or numbness',
};

/** Ranges for this rider: style, then flexibility, then reported symptoms. */
export function targetsFor(rider) {
  const style = STYLES[rider.style] || STYLES.endurance;
  const t = Object.fromEntries(Object.entries(style.targets).map(([k, r]) => [k, [...r]]));
  const s = new Set(rider.symptoms || []);
  const shift = (k, lo, hi = lo) => { t[k][0] += lo; t[k][1] += hi; };
  if (rider.style !== 'tt' && rider.style !== 'city') {
    if (rider.flexibility === 'low') shift('trunk', 4);
    if (rider.flexibility === 'high') shift('trunk', -4, 0);
  }
  if (s.has('lowBack') || s.has('neck') || s.has('hands')) shift('trunk', 3, 5);
  if (s.has('kneeFront') && !s.has('kneeBack')) t.kneeBdc = [33, 38];
  if (s.has('kneeBack') && !s.has('kneeFront')) t.kneeBdc = [38, 43];
  return t;
}

/** What to do if a value is still out after the planned steps: [below the range, above it]. */
export const STILL_OUT = {
  kneeBdc: ['lower the saddle 3–5 mm at a time', 'raise the saddle 3–5 mm at a time'],
  kneeMax: ['leave it: less bend at the top is not a problem', 'try shorter cranks; the saddle can only rise until the knee at the bottom is near its lower limit'],
  hipClosed: ['raise the handlebar, or try shorter cranks', 'leave it: a more open hip is not a problem'],
  trunk: ['raise the handlebar or bring it closer, or keep this if you can hold it in comfort', 'keep it if you are comfortable; lower the handlebar only if you want to be more aerodynamic'],
  shoulder: ['the reach is short: move the handlebar forward', 'the reach is long: bring the handlebar closer'],
  elbow: ['relax your elbows and measure again; if they stay straight, bring the handlebar closer', 'check that you are holding the bar as you normally do; if so, move it forward'],
  kneeForward: ['leave it unless your knees hurt: the evidence for this one is weak', 'leave it unless your knees hurt: the evidence for this one is weak'],
};

/** Likely error of one angle (degrees), by how the joints were located. */
export const ANGLE_ERROR = { marker: 3, corrected: 4, raw: 12 };
