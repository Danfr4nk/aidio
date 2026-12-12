const NOTES = 'C C♯ D D♯ E F F♯ G G♯ A A♯ B'.split(' ');
const STATES = NOTES.flatMap((name, root) => [false, true].map(minor => ({
  label: name + (minor ? 'm' : ''), root, minor,
  tones: [root, (root + (minor ? 3 : 4)) % 12, (root + 7) % 12],
})));
const STEP = .25;
const sum = values => values.reduce((a, b) => a + b, 0);
const round = (n, digits = 3) => Number(n.toFixed(digits));
const unit = values => {
  const total = sum(values) || 1;
  return values.map(value => value / total);
};

function tonalFrame(mag, binHz) {
  const bass = Array(12).fill(0);
  const mid = Array(12).fill(0);
  const upper = Array(12).fill(0);
  const last = Math.min(mag.length - 2, Math.floor(2100 / binHz));
  let peak = 0;
  for (let i = Math.ceil(35 / binHz); i <= last; i++) peak = Math.max(peak, mag[i]);
  for (let i = Math.ceil(35 / binHz); i <= last; i++) {
    if (mag[i] < peak * .025 || mag[i] <= mag[i - 1] || mag[i] < mag[i + 1]) continue;
    const offset = .5 * (mag[i - 1] - mag[i + 1]) / (mag[i - 1] - 2 * mag[i] + mag[i + 1]);
    const frequency = (i + offset) * binHz;
    const pitch = 69 + 12 * Math.log2(frequency / 440);
    const midi = Math.round(pitch);
    const weight = mag[i] ** .7 * (1 - Math.abs(pitch - midi));
    (frequency < 150 ? bass : frequency < 620 ? mid : upper)[midi % 12] += weight;
  }
  const low = unit(bass), middle = unit(mid), high = unit(upper);
  return {bass: low, chroma: middle.map((value, i) => value * .60 + high[i] * .26 + low[i] * .14)};
}

export function estimateHarmony(samples, rate, duration, spectrumSetup, legacyHarmony, frames) {
  const size = 16384;
  const spectrum = spectrumSetup(size);
  const observations = [];
  const global = Array(12).fill(0);
  for (let index = 0; index * STEP < duration; index++) {
    const seconds = index * STEP;
    const active = (frames[Math.round(seconds / .02)]?.rmsDbfs ?? -120) > -50;
    const {chroma, bass} = active
      ? tonalFrame(spectrum(samples, Math.floor((seconds + STEP / 2) * rate)), rate / size)
      : {chroma: Array(12).fill(0), bass: Array(12).fill(0)};
    const scores = STATES.map(({tones, root}) => {
      const [r, third, fifth] = tones.map(tone => chroma[tone]);
      return .58 * (r + third + fifth) + .21 * bass[root] + .16 * Math.min(r, third, fifth) + .05 * r;
    });
    const ordered = [...scores].sort((a, b) => b - a);
    const observed = active && ordered[0] >= .24;
    if (observed) chroma.forEach((value, i) => global[i] += value);
    observations.push({seconds, observed, scores});
  }

  const unclear = STATES.length;
  let totals = Array(unclear + 1).fill(0);
  const predecessors = [];
  for (const frame of observations) {
    const path = new Uint8Array(unclear + 1);
    let best = 0;
    for (let i = 1; i < totals.length; i++) if (totals[i] > totals[best]) best = i;
    const next = totals.map((value, i) => {
      const staying = value;
      const switching = totals[best] - .075;
      path[i] = staying >= switching ? i : best;
      const emission = i === unclear ? (frame.observed ? .22 : .9) : (frame.observed ? frame.scores[i] : 0);
      return Math.max(staying, switching) + emission;
    });
    predecessors.push(path);
    totals = next;
  }
  let state = totals.indexOf(Math.max(...totals));
  const trajectory = [];
  for (let i = observations.length - 1; i >= 0; i--) {
    const obs = observations[i];
    const margin = state === unclear ? 0 : obs.scores[state] - Math.max(...obs.scores.filter((_, j) => j !== state));
    trajectory.push({seconds: obs.seconds, chord: STATES[state]?.label ?? null, margin});
    state = predecessors[i][state];
  }
  trajectory.reverse();

  const chords = [];
  for (const frame of trajectory) {
    const endSeconds = Math.min(duration, frame.seconds + STEP);
    const previous = chords.at(-1);
    if (previous?.chord === frame.chord) {
      previous.endSeconds = endSeconds;
      previous.marginSum += frame.margin;
      previous.count++;
    } else {
      chords.push({startSeconds: frame.seconds, endSeconds, chord: frame.chord, marginSum: frame.margin, count: 1});
    }
  }
  const timeline = chords.map(({count, marginSum, ...chord}) => ({
    ...chord, margin: round(marginSum / count),
  }));
  const keys = legacyHarmony(global).keys;
  return {
    chords: timeline,
    keyCandidates: keys,
    keyStatus: !keys.length ? 'unavailable' : keys[0].correlation - keys[1].correlation < .09 ? 'ambiguous' : 'candidate',
    method: 'Register-balanced spectral pitch classes, bass-weighted major/minor triads and a continuity penalty. Chord margins and key correlations are heuristic. Inversions and extensions are outside this estimator.',
  };
}
