import {estimateHarmony} from './harmony-track.js';
import {createMapData} from './map-data.js';
import {trackMelody} from './melody.js';
import {listeningAnalysis} from './listening.js';

/* A single-pass short-time spectrum. All timestamps refer to the decoded audio. */
const NOTES = 'C C♯ D D♯ E F F♯ G G♯ A A♯ B'.split(' ');
const BANDS = [20, 60, 250, 500, 2000, 4000, 8000, 20000];
const PROFILES = [
  [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88],
  [6.33, 2.68, 3.52, 5.38, 2.60, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17],
];
const round = (x, places = 3) => Number(x.toFixed(places));
const db = x => round(20 * Math.log10(Math.max(x, 1e-6)), 2);
const hz = midi => 440 * 2 ** ((midi - 69) / 12);
const note = midi => NOTES[midi % 12] + (Math.floor(midi / 12) - 1);
const sum = values => values.reduce((a, b) => a + b, 0);
const average = values => sum(values) / (values.length || 1);
const normalize = values => {
  const total = sum(values) || 1;
  return Array.from(values, value => round(value / total, 5));
};

function spectrumSetup(size) {
  const window = Float64Array.from({length: size}, (_, i) => .5 - .5 * Math.cos(2 * Math.PI * i / size));
  const reverse = new Uint16Array(size);
  const cos = Float64Array.from({length: size / 2}, (_, i) => Math.cos(-2 * Math.PI * i / size));
  const sin = Float64Array.from({length: size / 2}, (_, i) => Math.sin(-2 * Math.PI * i / size));
  for (let i = 1; i < size; i++) reverse[i] = (reverse[i >> 1] >> 1) | ((i & 1) * size / 2);
  const real = new Float64Array(size), imag = new Float64Array(size);
  const magnitude = new Float64Array(size / 2);
  return (samples, center) => {
    for (let i = 0; i < size; i++) {
      real[reverse[i]] = (samples[center + i - size / 2] || 0) * window[i];
      imag[i] = 0;
    }
    for (let span = 2; span <= size; span *= 2) {
      const half = span / 2;
      for (let base = 0; base < size; base += span) for (let j = 0; j < half; j++) {
        const a = base + j, b = a + half, index = j * size / span;
        const re = real[b] * cos[index] - imag[b] * sin[index];
        const im = real[b] * sin[index] + imag[b] * cos[index];
        real[b] = real[a] - re;
        imag[b] = imag[a] - im;
        real[a] += re;
        imag[a] += im;
      }
    }
    for (let i = 0; i < magnitude.length; i++) magnitude[i] = Math.hypot(real[i], imag[i]);
    return magnitude;
  };
}

function rhythm(flux, step) {
  const mean = average(flux);
  const signal = flux.map(value => Math.max(0, value - mean));
  if (flux.length * step < 4 || !signal.some(Boolean)) return {candidates: [], beats: [], onsets: []};
  const onsets = signal.flatMap((value, i) => value > mean * .4 && value > (signal[i - 1] || 0)
    && value >= (signal[i + 1] || 0) ? [round(i * step)] : []);
  const scores = [];
  const min = Math.ceil(60 / (200 * step)), max = Math.floor(60 / (55 * step));
  for (let lag = min - 1; lag <= max + 1; lag++) {
    let xy = 0, xx = 0, yy = 0;
    for (let i = lag; i < signal.length; i++) {
      const x = signal[i], y = signal[i - lag];
      xy += x * y; xx += x * x; yy += y * y;
    }
    scores[lag] = xy / (Math.sqrt(xx * yy) || 1);
  }
  const peaks = [];
  for (let lag = min; lag <= max; lag++) {
    if (scores[lag] < .16 || scores[lag] <= scores[lag - 1] || scores[lag] < scores[lag + 1]) continue;
    const offset = .5 * (scores[lag - 1] - scores[lag + 1]) / (scores[lag - 1] - 2 * scores[lag] + scores[lag + 1]);
    peaks.push({bpm: round(60 / ((lag + offset) * step), 1), periodicity: round(scores[lag])});
  }
  const candidates = peaks.sort((a, b) => b.periodicity - a.periodicity).slice(0, 4);
  const beats = [];
  if (candidates.length) {
    const period = 60 / candidates[0].bpm;
    const phaseScores = new Float64Array(Math.ceil(period / step));
    for (const time of onsets) phaseScores[Math.floor((time % period) / step)]++;
    const phase = phaseScores.indexOf(Math.max(...phaseScores)) * step;
    for (let time = phase; time < flux.length * step; time += period) beats.push(round(time));
  }
  return {candidates, beats, onsets};
}

function harmony(chroma) {
  const total = sum(chroma);
  if (!total) return {keys: [], chord: null};
  const centered = chroma.map(value => value - total / 12);
  const norm = Math.hypot(...centered);
  if (!norm) return {keys: [], chord: null};
  const keys = [];
  const chords = [];
  const chordTypes = [['', [0, 4, 7]], ['m', [0, 3, 7]], ['dim', [0, 3, 6]],
    ['sus2', [0, 2, 7]], ['sus4', [0, 5, 7]], ['7', [0, 4, 7, 10]],
    ['maj7', [0, 4, 7, 11]], ['m7', [0, 3, 7, 10]]];
  for (let root = 0; root < 12; root++) {
    const rotated = centered.map((_, i) => centered[(i + root) % 12]);
    for (let mode = 0; mode < PROFILES.length; mode++) {
      const profile = PROFILES[mode];
      const balanced = profile.map(value => value - average(profile));
      const correlation = sum(balanced.map((value, i) => value * rotated[i])) / (Math.hypot(...balanced) * norm);
      keys.push({label: NOTES[root] + (mode ? ' minor' : ' major'), correlation: round(correlation)});
    }
    for (const [suffix, intervals] of chordTypes) {
      const tones = intervals.map(interval => chroma[(root + interval) % 12] / total);
      if (tones.some(value => value < .075)) continue;
      const score = sum(tones) * .7 + Math.min(...tones) * .9 + tones[0] * .12 - (intervals.length - 3) * .08;
      chords.push({label: NOTES[root] + suffix, score: round(score)});
    }
  }
  return {
    keys: keys.sort((a, b) => b.correlation - a.correlation).slice(0, 4),
    chord: chords.sort((a, b) => b.score - a.score)[0] || null,
  };
}

function structure(windows, duration) {
  if (!windows.length) return [];
  const novelty = windows.map((entry, i) => {
    if (!i) return 0;
    const previous = windows[i - 1];
    return sum(entry.chroma.map((value, j) => Math.abs(value - previous.chroma[j])))
      + sum(entry.bandEnergy.map((value, j) => Math.abs(value - previous.bandEnergy[j])))
      + Math.min(1, Math.abs(entry.rmsDbfs - previous.rmsDbfs) / 18);
  });
  const mean = average(novelty);
  const threshold = mean + Math.sqrt(average(novelty.map(v => (v - mean) ** 2))) * .8;
  const boundaries = [0];
  for (let i = 1; i < novelty.length - 1; i++) {
    if (windows[i].start - windows[boundaries.at(-1)].start < 6 || duration - windows[i].start < 5) continue;
    if (novelty[i] > threshold && novelty[i] >= novelty[i - 1] && novelty[i] >= novelty[i + 1]) boundaries.push(i);
  }
  return boundaries.map((index, i) => {
    const end = boundaries[i + 1];
    const segment = windows.slice(index, end);
    const chords = [...new Set(segment.map(row => row.chord?.label).filter(Boolean))];
    return {
      id: i + 1, start: windows[index].start, end: end === undefined ? round(duration) : windows[end].start,
      meanWindowRmsDbfs: round(average(segment.map(row => row.rmsDbfs)), 2),
      centroidHz: round(average(segment.map(row => row.centroidHz)), 1), chordCandidates: chords,
      boundaryNovelty: round(novelty[index]),
    };
  });
}

export function analyze(channels, rate, progress = () => {}, includeMap = false) {
  const count = channels[0].length;
  const duration = count / rate;
  const mono = new Float32Array(count);
  const channelStats = channels.map(() => ({peak: 0, energy: 0, nearFullScaleSamples: 0}));
  let waveformPeak = 0;
  const waveform = [];
  const waveStride = Math.max(1, Math.ceil(count / 650));
  let stereoProduct = 0;
  for (let i = 0; i < count; i++) {
    let framePeak = 0;
    let mixed = 0;
    for (let j = 0; j < channels.length; j++) {
      const value = channels[j][i], stats = channelStats[j];
      const absolute = Math.abs(value);
      stats.peak = Math.max(stats.peak, absolute);
      stats.energy += value * value;
      if (absolute >= .999) stats.nearFullScaleSamples++;
      framePeak = Math.max(framePeak, absolute);
      mixed += value;
    }
    mono[i] = mixed / channels.length;
    if (channels.length === 2) stereoProduct += channels[0][i] * channels[1][i];
    waveformPeak = Math.max(waveformPeak, framePeak);
    if ((i + 1) % waveStride === 0 || i === count - 1) {
      waveform.push(round(waveformPeak, 4));
      waveformPeak = 0;
    }
  }

  const size = rate > 50000 ? 8192 : 4096;
  const hop = Math.max(1, Math.round(rate * .02));
  const step = hop / rate, binHz = rate / size;
  const spectrum = spectrumSetup(size);
  const map = includeMap ? createMapData(mono, binHz, size) : null;
  const previous = new Float64Array(size / 2);
  const bandForBin = previous.map((_, i) => BANDS.findIndex((low, j) => i * binHz >= low && i * binHz < BANDS[j + 1]));
  const pitchForBin = previous.map((_, i) => i * binHz >= 50 && i * binHz <= 5000 ? 69 + 12 * Math.log2(i * binHz / 440) : -1);
  const globalChroma = Array(12).fill(0), globalBands = Array(7).fill(0);
  const flux = [], frames = [], windows = [], channelLevels = [];
  let local = [];
  const mixSidePower = [];
  let localSideEnergy = 0, localSideSamples = 0;
  let centroidTotal = 0, bandwidthTotal = 0, rolloffTotal = 0, flatnessTotal = 0, activeFrames = 0;
  const flush = end => {
    if (!local.length) return;
    const chroma = Array(12).fill(0), bands = Array(7).fill(0);
    for (const frame of local) {
      frame.chroma.forEach((value, i) => chroma[i] += value);
      frame.bands.forEach((value, i) => bands[i] += value);
    }
    windows.push({
      start: local[0].time, end: round(end), rmsDbfs: db(Math.sqrt(average(local.map(frame => frame.energy)))),
      centroidHz: round(average(local.map(frame => frame.centroid)), 1),
      chroma: normalize(chroma), bandEnergy: normalize(bands), chord: harmony(chroma).chord,
    });
    mixSidePower.push(channels.length === 2 ? localSideEnergy / localSideSamples : null);
    localSideEnergy = 0;
    localSideSamples = 0;
    local = [];
  };
  for (let center = 0, index = 0; center < count; center += hop, index++) {
    const mag = spectrum(mono, center);
    map?.add(center, mag);
    const chroma = Array(12).fill(0), bands = Array(7).fill(0);
    let total = 0, weighted = 0, squareWeighted = 0, rise = 0, logTotal = 0, bins = 0;
    let energy = 0;
    const end = Math.min(center + hop, count);
    for (let i = center; i < end; i++) energy += mono[i] ** 2;
    energy /= end - center;
    let loudestChannelEnergy = energy;
    if (channels.length > 1 && energy <= 10 ** (-50 / 10)) {
      for (const channel of channels) {
        let channelEnergy = 0;
        for (let i = center; i < end; i++) channelEnergy += channel[i] ** 2;
        loudestChannelEnergy = Math.max(loudestChannelEnergy, channelEnergy / (end - center));
      }
    }
    channelLevels.push(db(Math.sqrt(loudestChannelEnergy)));
    let strongest = 0, dominantMidi = null;
    for (let i = 1; i < mag.length; i++) {
      const power = mag[i] ** 2, freq = i * binHz;
      const band = bandForBin[i];
      if (band >= 0) {
        bands[band] += power;
        total += power;
        weighted += freq * power;
        squareWeighted += freq ** 2 * power;
        logTotal += Math.log(power + 1e-12);
        bins++;
      }
      const compressed = Math.log1p(mag[i]);
      if (index) rise += Math.max(0, compressed - previous[i]);
      previous[i] = compressed;
      if (pitchForBin[i] < 0 || i === mag.length - 1 || mag[i] <= mag[i - 1] || mag[i] < mag[i + 1]) continue;
      const curvature = mag[i - 1] - 2 * mag[i] + mag[i + 1];
      const offset = curvature ? .5 * (mag[i - 1] - mag[i + 1]) / curvature : 0;
      const midi = Math.round(69 + 12 * Math.log2((i + offset) * binHz / 440));
      chroma[midi % 12] += power;
      if (power > strongest) {
        strongest = power;
        dominantMidi = midi;
      }
    }
    const centroid = total ? weighted / total : 0;
    let rolloff = 0;
    if (total && energy > 1e-10) {
      let cumulative = 0;
      for (let i = 1; i < mag.length; i++) {
        if (bandForBin[i] >= 0) cumulative += mag[i] ** 2;
        if (cumulative >= total * .85) { rolloff = i * binHz; break; }
      }
      centroidTotal += centroid;
      bandwidthTotal += Math.sqrt(Math.max(0, squareWeighted / total - centroid ** 2));
      rolloffTotal += rolloff;
      flatnessTotal += Math.exp(logTotal / bins) / (total / bins + 1e-12);
      activeFrames++;
      chroma.forEach((value, i) => globalChroma[i] += value);
      bands.forEach((value, i) => globalBands[i] += value);
    } else {
      dominantMidi = null;
      chroma.fill(0);
      bands.fill(0);
    }
    const time = round(center / rate);
    if (local.length && center / rate - local[0].time >= .999) flush(center / rate);
    local.push({time, energy, centroid, chroma, bands});
    if (channels.length === 2) {
      for (let i = center; i < end; i++) localSideEnergy += ((channels[0][i] - channels[1][i]) / 2) ** 2;
      localSideSamples += end - center;
    }
    flux.push(rise);
    frames.push({time, rmsDbfs: db(Math.sqrt(energy)), centroidHz: round(centroid, 1),
      rolloffHz: round(rolloff, 1), onsetStrength: round(rise),
      dominantPitch: dominantMidi === null ? null : {
        note: note(dominantMidi), midi: dominantMidi, nominalHz: round(hz(dominantMidi), 1),
        peakPowerShare: round(strongest / total),
      }});
    if (index % 100 === 0) progress(center / count * .65);
  }
  flush(duration);
  const peak = Math.max(...channelStats.map(stats => stats.peak));
  const rms = Math.sqrt(average(channelStats.map(stats => stats.energy / count)));
  const stereoDenominator = channels.length === 2 ? Math.sqrt(channelStats[0].energy * channelStats[1].energy) : 0;
  const legacy = {
    schemaVersion: 1, durationSeconds: round(duration), sampleRateHz: rate, channels: channels.length,
    signal: {peakDbfs: db(peak), rmsDbfs: db(rms), crestDb: rms ? round(20 * Math.log10(peak / rms), 2) : null,
      stereoCorrelation: stereoDenominator ? round(stereoProduct / stereoDenominator) : null,
      channels: channelStats.map(stats => ({peakDbfs: db(stats.peak), rmsDbfs: db(Math.sqrt(stats.energy / count)),
        nearFullScaleSamples: stats.nearFullScaleSamples}))},
    rhythm: rhythm(flux, step), harmony: {keyCandidates: harmony(globalChroma).keys, chroma: normalize(globalChroma)},
    spectrum: {bandEdgesHz: BANDS, bandEnergy: normalize(globalBands),
      meanCentroidHz: round(centroidTotal / (activeFrames || 1), 1),
      meanBandwidthHz: round(bandwidthTotal / (activeFrames || 1), 1),
      meanRolloff85Hz: round(rolloffTotal / (activeFrames || 1), 1),
      meanFlatness: round(flatnessTotal / (activeFrames || 1), 5)},
    sections: structure(windows, duration), windows, frames, waveform,
    methods: {
      timing: 'Times are seconds from the start of the decoded audio. Tempo candidates use onset autocorrelation. Beats are a fixed-period grid, with half/double-time ambiguity and drift on variable-tempo audio.',
      harmony: 'FFT peak chroma and major/minor profile correlation. Chords are template matches over approximately one second. Scores are heuristic, not calibrated probabilities.',
      pitch: 'Dominant spectral peak rounded to the nearest equal-tempered note. It can track a harmonic, bass note or accompaniment rather than the lead melody.',
      spectrum: 'Hann-windowed spectrum of an equal-weight channel mix. Band energy is the relative squared magnitude within the listed frequencies. Anti-phase material may cancel in the mix.',
      signal: 'RMS and sample peak in dBFS, with a -120 dBFS floor. Near-full-scale sample counts do not establish clipping. Stereo correlation is defined only for two non-silent channels.',
      sections: 'Candidate boundaries use changes in chroma, band energy and RMS. Section numbers do not imply song roles.',
      scope: 'The report does not transcribe lyrics, identify instruments or performers, isolate stems, or transfer audio to Sammy.',
    },
  };
  const notes = trackMelody(mono, rate, fraction => progress(.65 + fraction * .34));
  const tonal = estimateHarmony(mono, rate, legacy.durationSeconds, spectrumSetup, harmony, frames);
  const report = listeningAnalysis(legacy, notes, harmony, tonal, channelLevels);
  report.mixSidePower = mixSidePower;
  return includeMap ? {report, map: map.finish()} : report;
}
