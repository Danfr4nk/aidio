import {trackMelody} from './melody.js';

export function analyzeStem(channels, rate, role) {
  const count = channels[0].length;
  const mono = new Float32Array(count);
  for (let i = 0; i < count; i++) {
    for (const channel of channels) mono[i] += channel[i] / channels.length;
  }
  const windows = [], flux = [];
  const hop = Math.round(rate * .01);
  const lowPass = 1 - Math.exp(-2 * Math.PI * 250 / rate);
  let low = 0, total = 0, lowTotal = 0, windowStart = 0, previous = 0;
  for (let start = 0; start < count; start += hop) {
    const end = Math.min(start + hop, count);
    let frame = 0;
    for (let i = start; i < end; i++) {
      const sample = mono[i];
      low += lowPass * (sample - low);
      lowTotal += low * low;
      frame += sample * sample;
    }
    total += frame;
    const amplitude = Math.log1p(100 * Math.sqrt(frame / (end - start)));
    flux.push(Math.max(0, amplitude - previous));
    previous = amplitude;
    if (end - windowStart >= rate || end === count) {
      windows.push({start: windowStart / rate, end: end / rate,
        rmsDbfs: 10 * Math.log10(Math.max(1e-12, total / (end - windowStart))),
        bandEnergy: [0, total ? Math.min(1, lowTotal / total) : 0]});
      total = 0;
      lowTotal = 0;
      windowStart = end;
    }
  }
  const threshold = flux.reduce((sum, value) => sum + value, 0) / flux.length * 3;
  const onsets = [];
  for (let i = 1; i < flux.length - 1; i++) {
    if (flux[i] > Math.max(.045, threshold) && flux[i] >= flux[i - 1] && flux[i] > flux[i + 1]
      && i * hop / rate - (onsets.at(-1) ?? -1) >= .065) onsets.push(i * hop / rate);
  }
  return {role, durationSeconds: count / rate, windows, onsets,
    notes: role === 'drums' ? [] : trackMelody(mono, rate, () => {}, role === 'bass'),
    method: 'Stem RMS and a 250 Hz one-pole low-pass power proxy. Onsets use positive changes in amplitude. Pitch uses YIN-style estimation with an extended low range for bass.'};
}
