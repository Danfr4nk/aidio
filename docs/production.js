const INTERVAL = .5;
const FLOOR = -120;
export const round = (value, places = 2) => Number(value.toFixed(places));
const level = power => round(10 * Math.log10(Math.max(1e-12, power)));
const delta = (after, before) => after == null || before == null ? null : round(after - before);
const weightsFor = count => ({
  1: [1], 2: [1, 1], 4: [1, 1, 1.41, 1.41], 6: [1, 1, 1, 0, 1.41, 1.41],
})[count];

function biquad(b, a) {
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  return x => {
    const y = b[0] * x + b[1] * x1 + b[2] * x2 - a[0] * y1 - a[1] * y2;
    x2 = x1; x1 = x; y2 = y1; y1 = y;
    return y;
  };
}

function kWeighting(rate) {
  const k = Math.tan(Math.PI * 1681.974450955533 / rate);
  const q = .7071752369554196;
  const gain = 10 ** (3.999843853973347 / 20);
  const mid = gain ** .4996667741545416;
  const a = 1 + k / q + k * k;
  const shelf = biquad([
    (gain + mid * k / q + k * k) / a,
    2 * (k * k - gain) / a,
    (gain - mid * k / q + k * k) / a,
  ], [2 * (k * k - 1) / a, (1 - k / q + k * k) / a]);
  const hp = Math.tan(Math.PI * 38.13547087602444 / rate);
  const hpQ = .5003270373238773;
  const hpA = 1 + hp / hpQ + hp * hp;
  const highPass = biquad([1, -2, 1], [2 * (hp * hp - 1) / hpA, (1 - hp / hpQ + hp * hp) / hpA]);
  return x => highPass(shelf(x));
}

export function measurePunch(channels, rate) {
  const length = channels[0].length;
  const step = Math.max(1, Math.round(rate * INTERVAL));
  const weights = weightsFor(channels.length);
  const filters = weights?.map(() => kWeighting(rate));
  const points = [];
  const blockPower = [];
  for (let first = 0; first < length; first += step) {
    const end = Math.min(length, first + step);
    let square = 0, peak = 0, weighted = 0;
    for (const [channelIndex, samples] of channels.entries()) {
      const filter = filters?.[channelIndex];
      const weight = weights?.[channelIndex] ?? 0;
      for (let i = first; i < end; i++) {
        const value = samples[i];
        square += value * value;
        peak = Math.max(peak, Math.abs(value));
        if (weight) weighted += weight * filter(value) ** 2;
      }
    }
    const rmsDbfs = level(square / ((end - first) * channels.length));
    const samplePeakDbfs = level(peak * peak);
    blockPower.push(weighted);
    const supportedWindow = weights && end - first === step && blockPower.length >= 6;
    const shortTermPower = supportedWindow ? blockPower.slice(-6).reduce((a, b) => a + b, 0) / (step * 6) : 0;
    points.push({
      startSeconds: first / rate, endSeconds: end / rate,
      shortTermLufs: supportedWindow ? round(Math.max(FLOOR, -.691 + 10 * Math.log10(shortTermPower))) : null,
      rmsDbfs, samplePeakDbfs, crestDb: square > 0 && rmsDbfs > FLOOR ? delta(samplePeakDbfs, rmsDbfs) : null,
    });
  }
  return {
    durationSeconds: length / rate, intervalSeconds: INTERVAL, loudnessWindowSeconds: 3,
    loudnessStatus: weights ? (length >= step * 6 ? 'available' : 'track shorter than 3 seconds') : 'unsupported channel layout',
    points,
    method: 'Ungated 3-second short-term LUFS with BS.1770 K-weighting and channel weights for mono, stereo, quad and 5.1. Each value ends at the point’s endSeconds. RMS, sample peak and crest factor use the current half-second block. Peaks are sample peaks, not true peaks. Crest factor is peak minus RMS, not a transient detector.',
  };
}

function meanPower(points, interval, startSeconds, endSeconds, channels, getValue) {
  const powers = Array(channels).fill(0), durations = Array(channels).fill(0);
  for (let i = Math.max(0, Math.floor(startSeconds / interval) - 1); points[i]?.startSeconds < endSeconds; i++) {
    const point = points[i];
    const overlap = Math.max(0, Math.min(endSeconds, point.endSeconds) - Math.max(startSeconds, point.startSeconds));
    if (!overlap) continue;
    for (let channel = 0; channel < channels; channel++) {
      const value = getValue(point, channel);
      if (value == null) continue;
      powers[channel] += overlap * 10 ** (value / 10);
      durations[channel] += overlap;
    }
  }
  return powers.map((power, i) => durations[i] ? level(power / durations[i]) : null);
}

function bandsBetween(timeline, start, end) {
  return meanPower(timeline.points, timeline.intervalSeconds, start, end, timeline.bandsHz.length,
    (point, band) => point.levelsDbfs[band]);
}

export function alignBands(main, reference, mainAnchorSeconds, referenceAnchorSeconds) {
  const intervalSeconds = main.intervalSeconds;
  const start = -Math.min(mainAnchorSeconds, referenceAnchorSeconds);
  const end = Math.min(main.durationSeconds - mainAnchorSeconds, reference.durationSeconds - referenceAnchorSeconds);
  const points = [];
  for (let i = Math.floor(start / intervalSeconds); i * intervalSeconds < end; i++) {
    const from = Math.max(start, i * intervalSeconds), to = Math.min(end, (i + 1) * intervalSeconds);
    if (to - from < .001) continue;
    const mainLevelsDbfs = bandsBetween(main, mainAnchorSeconds + from, mainAnchorSeconds + to);
    const referenceLevelsDbfs = bandsBetween(reference, referenceAnchorSeconds + from, referenceAnchorSeconds + to);
    points.push({startSeconds: round(from, 6), endSeconds: round(to, 6), mainLevelsDbfs, referenceLevelsDbfs,
      differenceDb: mainLevelsDbfs.map((value, band) => delta(value, referenceLevelsDbfs[band]))});
  }
  return {
    referenceFileName: reference.fileName, mainAnchorSeconds, referenceAnchorSeconds, intervalSeconds,
    bandsHz: main.bandsHz, points,
    method: 'Elapsed seconds relative to the two user-selected anchors, restricted to overlapping audio. Difference is main track minus reference in dB. Band-power estimates are overlap-weighted; no tempo warp or gain normalization.',
  };
}

function transitionWindow(report, startSeconds, endSeconds) {
  const bands = report.bandTimeline;
  const loudness = report.punchTimeline;
  const start = Math.max(0, startSeconds), end = Math.min(bands.durationSeconds, endSeconds);
  if (end - start < bands.intervalSeconds) return null;
  let peak = FLOOR;
  for (let i = Math.max(0, Math.floor(start / loudness.intervalSeconds) - 1); loudness.points[i]?.startSeconds < end; i++) {
    if (loudness.points[i].endSeconds > start) peak = Math.max(peak, loudness.points[i].samplePeakDbfs);
  }
  const [rmsDbfs] = meanPower(loudness.points, loudness.intervalSeconds, start, end, 1, point => point.rmsDbfs);
  return {
    startSeconds: round(start, 3), endSeconds: round(end, 3),
    levelsDbfs: bandsBetween(bands, start, end), rmsDbfs, samplePeakDbfs: peak,
  };
}

export function profileTransitions(report) {
  const events = report.events.filter(event => event.type === 'drop' || event.type === 'breakdown');
  const profiles = events.map((event, i) => {
    const seconds = event.seconds;
    const before = transitionWindow(report, Math.max(seconds - 2, events[i - 1]?.seconds ?? 0), seconds);
    const next = events[i + 1]?.seconds ?? report.bandTimeline.durationSeconds;
    const after = transitionWindow(report, seconds, Math.min(seconds + 2, next));
    const hold = transitionWindow(report, seconds + 2, Math.min(seconds + 6, next));
    return {
      type: event.type, seconds, before, after, hold,
      afterMinusBeforeDb: before && after ? after.levelsDbfs.map((value, band) => delta(value, before.levelsDbfs[band])) : null,
      holdMinusBeforeDb: before && hold ? hold.levelsDbfs.map((value, band) => delta(value, before.levelsDbfs[band])) : null,
      rmsJumpDb: delta(after?.rmsDbfs, before?.rmsDbfs),
    };
  });
  return {bandsHz: report.bandTimeline.bandsHz, profiles,
    method: 'Detected drops and breakdowns, measured over up to 2 seconds before, 2 seconds after and 2–6 seconds after the boundary. Windows stop at adjacent profiled events and track ends. Band power and RMS are overlap-weighted estimates from half-second blocks.'};
}

export function productionCsv(headers, rows) {
  return [headers, ...rows].map(row => row.map(value => {
    if (value == null) return '';
    if (typeof value === 'number') return value;
    return '"' + (/^\s*[=+@\-\t\r\n]/.test(value) ? "'" : '') + value.replaceAll('"', '""') + '"';
  }).join(',')).join('\r\n') + '\r\n';
}
