const NAMES = 'C C♯ D D♯ E F F♯ G G♯ A A♯ B'.split(' ');
const FLOOR = .00316227766; // -50 dBFS
const MIN_CONFIDENCE = .6;

export function trackMelody(samples, rate, progress, bass = false) {
  // The bass mode uses a longer window for periods near 25 Hz.
  const stride = bass ? 8 : 4;
  const half = (bass ? 4096 : 2048) / stride / 2;
  const length = Math.ceil(samples.length / stride);
  const reduced = new Float32Array(length + half * 2);
  for (let i = 0; i < length; i++) {
    const start = i * stride;
    for (let j = start; j < Math.min(start + stride, samples.length); j++) reduced[i + half] += samples[j] / stride;
  }
  const pitchRate = rate / stride, hop = 512 / stride;
  const lowLag = Math.max(2, Math.floor(pitchRate / (bass ? 350 : 1600)));
  const highLag = Math.min(half - 2, Math.ceil(pitchRate / (bass ? 25 : 55)));
  const difference = new Float64Array(highLag + 2);
  const notes = [];
  let pending;

  function finish() {
    if (pending && (pending.end - pending.start) / pitchRate >= .08) {
      const midi = Math.round(pending.pitchSum / pending.frames);
      notes.push({
        startSeconds: pending.start / pitchRate,
        endSeconds: Math.min(pending.end / pitchRate, samples.length / rate),
        midi,
        noteName: NAMES[midi % 12] + (Math.floor(midi / 12) - 1),
        confidence: pending.confidenceSum / pending.frames,
      });
    }
    pending = undefined;
  }

  for (let center = 0; center < length; center += hop) {
    if (center % (hop * 256) === 0) progress(center / length);
    let power = 0;
    for (let i = center; i < center + hop; i++) power += reduced[i + half] ** 2;
    if (power / hop < FLOOR ** 2) {
      finish();
      continue;
    }
    let total = 0;
    let lag = 0;
    for (let test = 1; test <= highLag + 1; test++) {
      let sum = 0;
      for (let i = center; i < center + half; i++) {
        const delta = reduced[i] - reduced[i + test];
        sum += delta * delta;
      }
      total += sum;
      difference[test] = total ? sum * test / total : 1;
      const candidate = test - 1;
      if (candidate >= lowLag && difference[candidate] < difference[candidate - 1]
          && difference[candidate] <= difference[test] && 1 - difference[candidate] >= MIN_CONFIDENCE) {
        lag = candidate;
        break;
      }
    }
    if (!lag) {
      finish();
      continue;
    }
    const curvature = difference[lag - 1] - 2 * difference[lag] + difference[lag + 1];
    const offset = curvature ? .5 * (difference[lag - 1] - difference[lag + 1]) / curvature : 0;
    const midi = 69 + 12 * Math.log2(pitchRate / ((lag + offset) * 440));
    if (pending && Math.abs(midi - pending.pitchSum / pending.frames) > 1) finish();
    pending ??= {start: center, end: center, pitchSum: 0, confidenceSum: 0, frames: 0};
    pending.end = Math.min(center + hop, length);
    pending.pitchSum += midi;
    pending.confidenceSum += 1 - difference[lag];
    pending.frames++;
  }
  finish();
  return notes;
}
