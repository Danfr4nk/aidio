import {spectrumSetup} from './spectrum.js';

export const BANDS_HZ = [[23, 65], [65, 150], [150, 350], [350, 2000], [2000, 4500], [4500, 11000]];
const FFT_SIZE = 16384;
const PERIOD = .5;
const FRAMES_PER_POINT = 4;
const FLOOR = -120;
const round = n => Number(n.toFixed(2));
const toDb = power => round(10 * Math.log10(Math.max(10 ** (FLOOR / 10), power)));

export function measureBandTimeline(channels, sampleRate, progress = () => {}) {
  const durationSeconds = channels[0].length / sampleRate;
  const spectralFrame = spectrumSetup(FFT_SIZE);
  const binHz = sampleRate / FFT_SIZE;
  const mappings = BANDS_HZ.map(([lo, hi]) => {
    const first = Math.max(1, Math.floor(lo / binHz - .5));
    const last = Math.min(FFT_SIZE / 2 - 1, Math.ceil(hi / binHz + .5));
    return Array.from({length: Math.max(0, last - first + 1)}, (_, offset) => {
      const bin = first + offset;
      const overlap = Math.min(hi, (bin + .5) * binHz) - Math.max(lo, (bin - .5) * binHz);
      return [bin, Math.max(0, overlap / binHz)];
    }).filter(([, fraction]) => fraction > 0);
  });
  // Parseval scaling for a one-sided FFT using a periodic Hann window (mean square 3/8).
  const scale = 2 / (FFT_SIZE ** 2 * (3 / 8));
  const points = [];
  for (let index = 0; index * PERIOD < durationSeconds; index++) {
    const startSeconds = index * PERIOD;
    const endSeconds = Math.min(startSeconds + PERIOD, durationSeconds);
    const powers = Array(BANDS_HZ.length).fill(0);
    for (let frame = 0; frame < FRAMES_PER_POINT; frame++) {
      const center = Math.floor((startSeconds + (endSeconds - startSeconds) * (frame + .5) / FRAMES_PER_POINT) * sampleRate);
      for (const samples of channels) {
        const mag = spectralFrame(samples, center);
        for (let i = 0; i < mappings.length; i++) {
          for (const [bin, fraction] of mappings[i]) powers[i] += mag[bin] ** 2 * fraction;
        }
      }
    }
    points.push({
      startSeconds, endSeconds: Number(endSeconds.toFixed(6)),
      levelsDbfs: powers.map((power, i) => mappings[i].length
        ? toDb(power * scale / (channels.length * FRAMES_PER_POINT)) : null),
    });
    if (index % 20 === 0) progress(startSeconds / durationSeconds);
  }
  const summary = BANDS_HZ.map((bandHz, index) => {
    const levels = points.map(point => point.levelsDbfs[index]).filter(level => level !== null);
    const sorted = [...levels].sort((a, b) => a - b);
    return {
      bandHz,
      medianDbfs: sorted[Math.floor((sorted.length - 1) * .5)] ?? null,
      p90Dbfs: sorted[Math.floor((sorted.length - 1) * .9)] ?? null,
    };
  });
  return {
    durationSeconds, bandsHz: BANDS_HZ, intervalSeconds: PERIOD, floorDbfs: FLOOR, points, summary,
    method: 'Absolute mean-square power in each band (dBFS), averaged across channels and four Hann FFT frames per 0.5 seconds. No per-track level normalization. A full-scale sine within one band measures about −3 dBFS.',
  };
}
