import {spectrumSetup} from './spectrum.js';

const STEP = .025;
const SIZE = 4096;
const rr = (value, digits = 2) => Number(value.toFixed(digits));
const mean = values => values.reduce((sum, value) => sum + value, 0) / (values.length || 1);
const db = power => 10 * Math.log10(Math.max(1e-12, power));

export function measureBassMotion(channels, rate, drops) {
  const samples = channels.length === 1 ? channels[0] : new Float32Array(channels[0].length);
  if (channels.length > 1) {
    for (let i = 0; i < samples.length; i++) {
      for (const channel of channels) samples[i] += channel[i] / channels.length;
    }
  }
  const spectrum = spectrumSetup(SIZE);
  const binHz = rate / SIZE;
  const scale = 2 / (SIZE ** 2 * .375);
  const bins = [32, 145, 640, 1800].map(hz => Math.max(1, Math.ceil(hz / binHz)));
  return drops.map(({startSeconds, endSeconds}) => {
    const points = [];
    for (let i = 0; startSeconds + i * STEP < endSeconds; i++) {
      const seconds = startSeconds + i * STEP;
      const mag = spectrum(samples, Math.round(seconds * rate));
      const power = [0, 0, 0];
      let dominantBin = bins[0];
      for (let band = 0; band < power.length; band++) {
        for (let k = bins[band]; k < bins[band + 1]; k++) {
          power[band] += mag[k] ** 2 * scale;
          if (band === 0 && mag[k] > mag[dominantBin]) dominantBin = k;
        }
      }
      const low = db(power[0]), body = db(power[1]), upper = db(power[2]);
      points.push([rr(low), rr(body), rr(body - low), rr(upper - body), dominantBin * binHz]);
    }
    return {startSeconds, endSeconds, stepSeconds: STEP, points};
  });
}

export function dropRanges(report) {
  return report.events.filter(event => event.type === 'drop').flatMap(event => {
    const section = report.sections.find(row => row.id === event.sectionId || Math.abs(row.startSeconds - event.seconds) < .01);
    return section && section.endSeconds - event.seconds >= 2
      ? [{startSeconds: event.seconds, endSeconds: section.endSeconds}] : [];
  });
}

function wobbleRate(values, step) {
  if (values.length < 45) return null;
  // A short symmetric moving average removes slower note and phrase contours.
  const radius = Math.round(.30 / step);
  const fast = values.map((value, i) => value
    - mean(values.slice(Math.max(0, i - radius), Math.min(values.length, i + radius + 1))));
  const energy = Math.sqrt(mean(fast.map(value => value ** 2)));
  if (energy < 1.35) return null;
  const corr = new Map();
  const min = Math.floor(1 / 9 / step), max = Math.ceil(1 / 1.25 / step);
  for (let lag = min - 1; lag <= max + 1; lag++) {
    let xy = 0, xx = 0, yy = 0;
    for (let i = lag; i < fast.length; i++) {
      const a = fast[i], b = fast[i - lag];
      xy += a * b; xx += a * a; yy += b * b;
    }
    corr.set(lag, xy / (Math.sqrt(xx * yy) || 1));
  }
  const peaks = [];
  for (let lag = min; lag <= max; lag++) {
    const c = corr.get(lag);
    if (c >= .34 && c > corr.get(lag - 1) && c >= corr.get(lag + 1)) peaks.push(lag);
  }
  const best = Math.max(...peaks.map(lag => corr.get(lag)));
  const lag = peaks.find(lag => corr.get(lag) >= best - .1);
  if (!lag) return null;
  const left = corr.get(lag - 1), top = corr.get(lag), right = corr.get(lag + 1);
  const offset = .5 * (left - right) / (left - 2 * top + right);
  return {rateHz: rr(1 / ((lag + offset) * step)), modulationRmsDb: rr(energy), periodicity: rr(top, 3)};
}

function contour(points, start, length, feature) {
  return Array.from({length: 16}, (_, i) => {
    const lo = Math.round(start + i * length / 16);
    const hi = Math.round(start + (i + 1) * length / 16);
    return mean(points.slice(lo, Math.max(lo + 1, hi)).map(row => row[feature]));
  });
}

function alternatingPhrases(track, bpm) {
  if (!bpm || track.points.length < 50) return null;
  const beat = 60 / bpm;
  const steps = track.points.length;
  const features = [0, 1, 2, 3];
  const scales = [7, 7, 8, 8];
  const distance = (a, b) => mean(features.map(feature => mean(a[feature].map((value, i) =>
    Math.min(3, Math.abs(value - b[feature][i]) / scales[feature])))));
  let best = null;
  for (const beats of [1, 2, 4, 8, 16]) {
    const n = beats * beat / track.stepSeconds;
    const frameOffset = Math.max(1, Math.round(beat / 4 / track.stepSeconds));
    // Test short pickups as well as section starts. The same offsets are used for all phrases.
    for (let shift = 0; shift <= Math.min(steps - n * 4, Math.max(n, 2 * beat / track.stepSeconds)); shift += frameOffset) {
      const count = Math.min(12, Math.floor((steps - shift) / n));
      const vectors = Array.from({length: count}, (_, k) => features.map(feature => contour(track.points, shift + k * n, n, feature)));
      const scopes = Array.from({length: count - 3}, (_, i) => {
        const [a, b, a2, b2] = vectors.slice(i, i + 4);
        const within = mean([distance(a, a2), distance(b, b2)]);
        const across = mean([distance(a, b), distance(a, b2), distance(a2, b), distance(a2, b2)]);
        return {i, within, across, gap: across - within};
      });
      for (const scope of scopes) {
        const phrases = vectors.slice(scope.i, scope.i + 4);
        if (phrases.some(phrase => mean(phrase[0]) < -45)) continue;
        if (scope.across < .3 || scope.gap < .14 || scope.within > scope.across * .73) continue;
        const score = scope.gap * (1 + .07 * Math.log2(beats)) - .008 * scope.i;
        if (best && score <= best.score) continue;
        best = {scope, beats, n, shift, score};
      }
    }
  }
  if (!best) return null;
  const {scope, beats, n, shift} = best;
  const phrases = ['A', 'B', 'A', 'B'].map((label, i) => {
    const start = shift + (scope.i + i) * n, end = start + n;
    const rows = track.points.slice(Math.round(start), Math.round(end));
    return {
      label, startSeconds: rr(track.startSeconds + start * track.stepSeconds, 3),
      endSeconds: rr(track.startSeconds + end * track.stepSeconds, 3),
      meanSubDbfs: rr(mean(rows.map(row => row[0]))), meanBodyDbfs: rr(mean(rows.map(row => row[1]))),
      bodyToSubDb: rr(mean(rows.map(row => row[2]))),
      dominantLowBinHz: rr(mean(rows.map(row => row[4])), 1),
    };
  });
  const a = phrases.filter(row => row.label === 'A'), b = phrases.filter(row => row.label === 'B');
  return {pattern: 'A/B/A/B', beatsPerPhrase: beats, phrases,
    contrast: {
      responseSubDifferenceDb: rr(mean(b.map(row => row.meanSubDbfs)) - mean(a.map(row => row.meanSubDbfs))),
      responseBodyDifferenceDb: rr(mean(b.map(row => row.meanBodyDbfs)) - mean(a.map(row => row.meanBodyDbfs))),
      responseBodyToSubDifferenceDb: rr(mean(b.map(row => row.bodyToSubDb)) - mean(a.map(row => row.bodyToSubDb))),
    },
    withinFamilyDistance: rr(scope.within, 3), betweenFamilyDistance: rr(scope.across, 3)};
}

export function analyzeDropPhrases(mix, bass, bpm) {
  return mix.map((track, index) => {
    const isolated = bass?.tracks[index];
    const active = isolated?.points.filter(row => row[0] > -48 || row[1] > -48).length;
    const useStem = Boolean(isolated?.points.length && active >= isolated.points.length * .20);
    const selected = useStem ? isolated : track;
    const source = useStem ? 'aligned bass stem' : 'full mix';
    const windows = [];
    for (let i = 0; i * STEP + 1.9 <= selected.endSeconds - selected.startSeconds; i += 40) {
      const rows = selected.points.slice(i, i + 80);
      if (mean(rows.map(row => row[0])) < -47) continue;
      const bodyToSub = wobbleRate(rows.map(row => row[2]), selected.stepSeconds);
      const bodyLevel = wobbleRate(rows.map(row => row[1]), selected.stepSeconds);
      if (bodyToSub) windows.push({
        startSeconds: rr(selected.startSeconds + i * selected.stepSeconds, 3),
        endSeconds: rr(selected.startSeconds + (i + rows.length) * selected.stepSeconds, 3),
        bodyToSub, bodyLevel,
      });
    }
    const score = window => window.bodyToSub.periodicity + (window.bodyLevel
      && Math.abs(window.bodyLevel.rateHz / window.bodyToSub.rateHz - 1) < .2 ? .12 : 0);
    const ordered = [...windows].sort((a, b) => score(b) - score(a));
    return {
      startSeconds: track.startSeconds, endSeconds: track.endSeconds, source,
      sourceFileName: useStem ? bass.filename : null,
      wobbleCandidates: windows,
      strongestWobble: ordered[0] ?? null,
      callAndResponse: alternatingPhrases(selected, bpm),
    };
  });
}
