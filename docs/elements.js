import {checkKickGrid, classificationMargins, elementMethods, elementTimeline, familyLabel, KICK, sectionBoundaries, wireTransitions} from './element-timeline.js';
import {spectrumSetup} from './spectrum.js';
import {musicalPosition} from './listening.js';

const SIZE = 8192;
const STEP = .05;
const BANDS = [25, 140, 400, 1800, 5000, 13000];
const sum = values => values.reduce((total, value) => total + value, 0);
const rr = (value, places = 2) => Number(value.toFixed(places));
const db = power => 10 * Math.log10(Math.max(1e-12, power));
const hz = midi => 440 * 2 ** ((midi - 69) / 12);
const median = values => {
  if (!values.length) return null;
  const ordered = [...values].sort((a, b) => a - b);
  const middle = Math.floor(ordered.length / 2);
  return ordered.length % 2 ? ordered[middle] : (ordered[middle - 1] + ordered[middle]) / 2;
};

function makeMono(channels) {
  if (channels.length === 1) return channels[0];
  const samples = new Float32Array(channels[0].length);
  for (let i = 0; i < samples.length; i++) {
    for (const channel of channels) samples[i] += channel[i] / channels.length;
  }
  return samples;
}

function powerAt(audio, startSeconds, endSeconds, rate) {
  const first = Math.max(0, Math.floor(startSeconds * rate));
  const end = Math.min(audio.length, Math.floor(endSeconds * rate));
  let power = 0;
  for (let i = first; i < end; i++) power += audio[i] ** 2;
  return power / (end - first || 1);
}

function peakNear(mag, binHz, frequency, margin) {
  const lo = Math.max(1, Math.floor((frequency - margin) / binHz));
  const hi = Math.min(mag.length - 2, Math.ceil((frequency + margin) / binHz));
  let bin = lo;
  for (let i = lo + 1; i <= hi; i++) if (mag[i] > mag[bin]) bin = i;
  if (bin > hi || !mag[bin] || mag[bin] < mag[bin - 1] || mag[bin] < mag[bin + 1]) return null;
  const [a, b, c] = [mag[bin - 1], mag[bin], mag[bin + 1]].map(value => Math.log(Math.max(1e-12, value)));
  const curvature = a - 2 * b + c;
  const correction = curvature ? .5 * (a - c) / curvature : 0;
  return {hz: (bin + correction) * binHz, shape: mag[bin]};
}

function sinusoidalTemplates(harmonics, offHarmonicShare) {
  const fundamental = harmonics[0] || 0;
  if (!fundamental) return null;
  const relative = harmonics.map(a => a / fundamental);
  const oddEnergy = sum(relative.filter((_, i) => i > 0 && i % 2 === 0).map(a => a * a));
  const evenEnergy = sum(relative.filter((_, i) => i % 2 === 1).map(a => a * a));
  const overtone = oddEnergy + evenEnergy;
  const templates = {
    'sine-like': n => n === 1 ? 1 : 0,
    'triangle-like': n => n % 2 ? 1 / n ** 2 : 0,
    'square-like': n => n % 2 ? 1 / n : 0,
    'saw-like': n => 1 / n,
  };
  const rankings = Object.entries(templates).map(([family, template]) => ({
    family,
    distance: rr(Math.sqrt(sum(relative.slice(1).map((value, i) =>
      (Math.sqrt(Math.min(2, value)) - Math.sqrt(template(i + 2))) ** 2)) / (relative.length - 1)), 3),
  })).sort((a, b) => a.distance - b.distance);
  const best = rankings[0];
  const margin = rr(rankings[1].distance - best.distance, 3);
  const observation = offHarmonicShare > .46 ? 'substantial energy between tracked harmonics'
    : overtone < .015 ? 'fundamental-dominant'
      : evenEnergy < oddEnergy * .25 ? 'odd-harmonic emphasis' : 'mixed even and odd harmonics';
  return {observation, rankings, candidateFamily: offHarmonicShare <= .35 && best.distance <= .24 && margin >= .018 ? best.family : null,
    margin, offHarmonicShare: rr(offHarmonicShare, 3), harmonicLevelsRelativeDb: relative.map(value => rr(20 * Math.log10(Math.max(1e-4, value))))};
}

function periodicTrack(values, floor) {
  if (values.length < 30) return null;
  const limit = Math.max(4, Math.floor(values.length * .1));
  const sorted = [...values].sort((a, b) => a - b);
  const range = sorted.at(-limit) - sorted[limit - 1];
  if (range < floor) return null;
  const slope = (median(values.slice(-limit)) - median(values.slice(0, limit))) / (values.length - limit);
  const centered = values.map((x, i) => x - i * slope);
  const mean = sum(centered) / centered.length;
  const correlations = [];
  const maxLag = Math.min(30, Math.floor(values.length / 3));
  for (let lag = 2; lag <= maxLag + 1; lag++) {
    let xy = 0, xx = 0, yy = 0;
    for (let i = lag; i < centered.length; i++) {
      const a = centered[i] - mean, b = centered[i - lag] - mean;
      xy += a * b; xx += a * a; yy += b * b;
    }
    correlations[lag] = xy / Math.sqrt(xx * yy || 1);
  }
  const peaks = correlations.flatMap((correlation, lag) => lag >= 3 && lag <= maxLag && correlation >= .55
    && correlation > correlations[lag - 1] && correlation >= correlations[lag + 1] ? [lag] : []);
  const best = Math.max(...peaks.map(lag => correlations[lag]));
  const lag = peaks.find(index => correlations[index] >= best - .12);
  if (!lag) return null;
  const before = correlations[lag - 1], peak = correlations[lag], after = correlations[lag + 1];
  const curvature = before - 2 * peak + after;
  const offset = curvature ? .5 * (before - after) / curvature : 0;
  return {rateHz: rr(1 / ((lag + offset) * STEP)), excursion: rr(range), periodicity: rr(peak, 3)};
}

function pitchedElements(audio, rate, notes, role, fft) {
  const binHz = rate / SIZE;
  const result = [];
  for (const note of notes) {
    const duration = note.endSeconds - note.startSeconds;
    if (duration < .14 || note.confidence < .65) continue;
    const baseHz = hz(note.midi);
    const frames = [];
    const count = Math.max(1, Math.floor(duration / STEP));
    for (let i = 0; i < count; i++) {
      const seconds = note.startSeconds + (i + .5) * duration / count;
      const mag = fft(audio, Math.round(seconds * rate));
      const fundamental = peakNear(mag, binHz, baseHz, Math.max(binHz * .65, baseHz * .045));
      if (!fundamental || Math.abs(fundamental.hz / baseHz - 1) > .075) continue;
      const harmonics = Array.from({length: 8}, (_, j) => {
        const frequency = fundamental.hz * (j + 1);
        return peakNear(mag, binHz, frequency, Math.max(binHz * .75, frequency * .003))?.shape ?? 0;
      });
      let all = 0, outside = 0, brightness = 0;
      for (let bin = Math.max(1, Math.ceil(fundamental.hz * .75 / binHz));
        bin < mag.length && bin * binHz < fundamental.hz * 8.5; bin++) {
        const harmonic = Math.round(bin * binHz / fundamental.hz);
        const power = mag[bin] ** 2;
        all += power;
        brightness += power * bin * binHz;
        if (Math.abs(bin * binHz - harmonic * fundamental.hz) > Math.max(2 * binHz, harmonic * fundamental.hz * .007)) outside += power;
      }
      if (all) frames.push({harmonics: harmonics.map(a => a / fundamental.shape), outside: outside / all,
        cents: 1200 * Math.log2(fundamental.hz / baseHz), brightness: brightness / all,
        level: db(powerAt(audio, seconds - .015, seconds + .015, rate))});
    }
    if (!frames.length) continue;
    const shape = sinusoidalTemplates(Array.from({length: 8}, (_, i) => median(frames.map(frame => frame.harmonics[i]))),
      median(frames.map(frame => frame.outside)));
    const measured = frames.length === count ? {
      pitch: periodicTrack(frames.map(frame => frame.cents), 12),
      amplitude: periodicTrack(frames.map(frame => frame.level), 1.8),
      brightness: periodicTrack(frames.map(frame => frame.brightness), 35),
    } : {pitch: null, amplitude: null, brightness: null};
    const isolated = ['synth', 'bass', 'lead'].includes(role);
    const cleanInMix = role === 'mix' && note.confidence >= .85 && shape?.offHarmonicShare <= .12;
    const earlyDbfs = db(powerAt(audio, note.startSeconds, note.startSeconds + Math.min(.045, duration / 3), rate));
    const middleDbfs = median(frames.slice(Math.floor(frames.length / 4), Math.max(1, Math.ceil(frames.length * .75))).map(frame => frame.level));
    result.push({
      startSeconds: rr(note.startSeconds, 3), endSeconds: rr(note.endSeconds, 3), note: note.noteName, midi: note.midi,
      pitchConfidence: rr(note.confidence, 3), analyzedFrames: frames.length, medianPitchOffsetCents: rr(median(frames.map(f => f.cents))),
      medianLevelDbfs: rr(median(frames.map(f => f.level))), medianBrightnessHz: rr(median(frames.map(f => f.brightness))), harmonicProfile: shape && {...shape,
        // A voice or bass stem can support a spectral resemblance even if its generator was not a synth.
        candidateFamily: isolated || cleanInMix ? shape.candidateFamily : null},
      articulation: duration < .28 ? 'short note' : duration > .75 ? 'held note' : 'medium-length note',
      durationSeconds: rr(duration, 3), earlyToBodyDb: rr(middleDbfs - earlyDbfs),
      modulation: measured,
    });
  }
  return result;
}

function classifyHit(lift, shares) {
  const [low, body, mid, upper, air] = lift;
  const tagged = [];
  if (low >= .5 && shares[0] >= .36) tagged.push('kick-like thump');
  if (body + mid >= .50 && mid >= .18 && shares[1] + shares[2] >= .34) tagged.push('snare/clap-like crack');
  if (upper + air >= .52 && shares[3] + shares[4] >= .23) tagged.push('hat/cymbal-like tick');
  return tagged.length ? tagged : ['unclassified transient'];
}

function fallbackOnsets(audio, rate) {
  const count = Math.ceil(audio.length / rate / .01);
  const levels = Array.from({length: count}, (_, i) =>
    Math.log1p(100 * Math.sqrt(powerAt(audio, i * .01, (i + 1) * .01, rate))));
  const rise = levels.map((value, i) => Math.max(0, value - (levels[i - 1] ?? 0)));
  const threshold = Math.max(.09, 3 * sum(rise) / (count || 1));
  const times = [];
  for (let i = 0; i < count; i++) {
    if (rise[i] > threshold && rise[i] >= (rise[i - 1] ?? 0) && rise[i] > (rise[i + 1] ?? 0)
      && i * .01 - (times.at(-1) ?? -1) >= .055) times.push(i * .01);
  }
  return times;
}

function transientElements(audio, rate, onsets, role) {
  const size = 2048, binHz = rate / size;
  const fft = spectrumSetup(size);
  function spectrum(seconds) {
    const mag = fft(audio, Math.round(seconds * rate));
    const powers = Array(5).fill(0);
    let centroid = 0, total = 0;
    for (let i = 1, j = 0; i < mag.length && i * binHz < BANDS.at(-1); i++) {
      const frequency = i * binHz;
      if (frequency < BANDS[0]) continue;
      while (frequency >= BANDS[j + 1]) j++;
      const power = mag[i] ** 2;
      powers[j] += power;
      total += power;
      centroid += frequency * power;
    }
    return {powers, centroid: total ? centroid / total : 0};
  }

  const hits = [];
  for (let i = 0; i < onsets.length; i++) {
    const seconds = onsets[i];
    const before = spectrum(Math.max(0, seconds - .035));
    const after = spectrum(seconds + .014);
    const lift = after.powers.map((value, j) => Math.max(0, value - before.powers[j] * 1.1));
    const total = sum(lift);
    if (!total) continue;
    const baseline = db(powerAt(audio, seconds - .03, seconds - .01, rate));
    const attack = [];
    for (let n = 0; n < 10; n++) {
      const at = seconds + .005 * n;
      attack.push(db(powerAt(audio, at, at + .005, rate)));
    }
    const max = Math.max(...attack);
    if (max < -55) continue;
    const peakAt = attack.indexOf(max) * 5;
    const tail = [];
    const end = Math.min(audio.length / rate, onsets[i + 1] ?? Infinity, seconds + .5);
    for (let at = seconds + peakAt / 1000; at + .015 < end; at += .01) {
      tail.push({at, rms: db(powerAt(audio, at, at + .01, rate))});
    }
    const decayIndex = tail.findIndex((row, j) => row.rms <= max - 20 && tail[j + 1]?.rms <= max - 20);
    const shares = after.powers.map(value => value / (sum(after.powers) || 1));
    const changes = lift.map(value => value / total);
    const labels = classifyHit(changes, shares);
    hits.push({
      seconds: rr(seconds, 3), candidates: labels, classificationMargins: classificationMargins(changes, shares), centroidHz: rr(after.centroid, 1),
      attackBandShares: shares.map(value => rr(value, 3)), positiveSpectralChangeShares: changes.map(value => rr(value, 3)),
      peakBlockRmsDbfs: rr(max), aboveBaselineDb: rr(max - baseline), timeToPeakBlockMs: peakAt,
      decay20Ms: role === 'drums' && decayIndex !== -1 ? rr((tail[decayIndex].at - seconds) * 1000, 1) : null,
    });
  }
  for (const label of new Set(hits.flatMap(hit => hit.candidates))) {
    const group = hits.filter(hit => hit.candidates.includes(label));
    const level = median(group.map(hit => hit.peakBlockRmsDbfs));
    for (const hit of group) {
      if (group.length >= 4 && hit.peakBlockRmsDbfs >= level + 3) (hit.accents ??= []).push({family: label, aboveMedianDb: rr(hit.peakBlockRmsDbfs - level)});
    }
  }
  return hits;
}

export function identifyElements(channels, rate, {notes = [], onsets = [], role = 'mix'}) {
  const audio = makeMono(channels);
  const pitched = role === 'drums' ? [] : pitchedElements(audio, rate, notes, role, spectrumSetup(SIZE));
  const hits = role === 'mix' || role === 'drums' ? transientElements(audio, rate, onsets.length ? onsets : fallbackOnsets(audio, rate), role) : [];
  const envelope = [];
  if (['bass', 'synth', 'lead', 'other'].includes(role)) {
    for (let i = 0; i * .02 < audio.length / rate; i++) {
      envelope.push(rr(db(powerAt(audio, i * .02, (i + 1) * .02, rate))));
    }
  }
  return {role, pitched, hits, envelope, envelopeIntervalSeconds: envelope.length ? .02 : null};
}

function gridMetrics(seconds, time) {
  if (time.status !== 'estimated' || !time.bpm || time.firstBeatOffsetSeconds === null || !seconds.length) {
    return {status: 'unavailable', onsetCount: seconds.length};
  }
  const beatSeconds = 60 / time.bpm;
  const subdivisionCounts = Array(4).fill(0), slots = Array(time.beatsPerBar * 4).fill(0);
  const bars = new Map();
  const errors = [];
  for (const at of seconds) {
    const beat = (at - time.firstBeatOffsetSeconds) / beatSeconds;
    if (beat < -.1) continue;
    const ticks = Math.round(beat * 4);
    const slot = (ticks % slots.length + slots.length) % slots.length;
    slots[slot]++;
    subdivisionCounts[slot % 4]++;
    errors.push((beat * 4 - ticks) * beatSeconds * 250);
    const bar = Math.floor(ticks / slots.length) + 1;
    const entries = bars.get(bar) ?? new Set();
    entries.add(slot + 1);
    bars.set(bar, entries);
  }
  if (!errors.length) return {status: 'unavailable', onsetCount: seconds.length};
  const patterns = new Map();
  for (const [bar, entries] of bars) {
    const slots = [...entries].sort((a, b) => a - b);
    const key = slots.join(',');
    const pattern = patterns.get(key) ?? {slots, bars: []};
    pattern.bars.push(bar);
    patterns.set(key, pattern);
  }
  return {
    status: 'estimated', onsetCount: seconds.length, sixteenthSlotCounts: slots, subdivisionCounts,
    offbeatShare: rr(1 - subdivisionCounts[0] / errors.length, 3),
    medianAbsoluteGridOffsetMs: rr(median(errors.map(Math.abs)), 1),
    patterns: [...patterns.values()].sort((a, b) => b.bars.length - a.bars.length).slice(0, 8),
    assumption: 'Sixteenth-note slots are 1-based and use Aidio’s estimated beat grid and assumed downbeat.',
  };
}

function heldAcrossBeat(notes, time) {
  if (time.status !== 'estimated' || !time.bpm || time.firstBeatOffsetSeconds === null) return null;
  const beat = 60 / time.bpm, first = time.firstBeatOffsetSeconds;
  return notes.flatMap(note => {
    const relative = (note.startSeconds - first) / beat;
    const subdivision = Math.round(relative * 4);
    if (relative < 0 || subdivision % 4 === 0 || Math.abs(relative * 4 - subdivision) > .4) return [];
    const boundary = first + Math.ceil(relative) * beat;
    return boundary + beat * .12 <= note.endSeconds ? [{
      seconds: note.startSeconds, heldAcrossSeconds: rr(boundary, 3), note: note.note,
    }] : [];
  });
}

function describeSource(raw, time, sections, filename, chords, chartSupplied) {
  let index = 0;
  const pitched = raw.pitched.map(note => {
    while (chords[index]?.endSeconds <= note.startSeconds) index++;
    const chord = chords[index];
    const activeChord = chord && chord.startSeconds <= note.startSeconds && chord.chord
      && (chartSupplied || chord.margin >= .025) ? chord.chord : null;
    return {...note, ...musicalPosition(note.startSeconds, time), activeChord};
  });
  const hits = raw.hits.map(hit => ({...hit, ...musicalPosition(hit.seconds, time)}));
  const families = new Map();
  for (const note of pitched) {
    const family = note.harmonicProfile?.candidateFamily ?? note.harmonicProfile?.observation ?? 'unclassified';
    const stats = families.get(family) ?? {label: family, noteCount: 0, seconds: 0, examples: []};
    stats.noteCount++;
    stats.seconds += note.endSeconds - note.startSeconds;
    if (stats.examples.length < 5) stats.examples.push(note.startSeconds);
    families.set(family, stats);
  }
  const pitchGroups = [...families.values()].sort((a, b) => b.seconds - a.seconds)
    .map(group => ({...group, seconds: rr(group.seconds)}));
  const timeline = elementTimeline(hits, pitched, sections);
  const gridCheck = checkKickGrid(hits, time);
  const pitchRhythm = gridMetrics(pitched.map(note => note.startSeconds), gridCheck.reference);
  const templates = [...new Set(hits.flatMap(hit => hit.candidates))];
  const drums = templates.map(label => {
    const group = hits.filter(hit => hit.candidates.includes(label));
    const centroid = median(group.map(hit => hit.centroidHz));
    const decay = median(group.flatMap(hit => hit.decay20Ms === null ? [] : [hit.decay20Ms]));
    const decayLabel = decay === null ? '' : decay < 90 ? ', short tail' : ', sustained tail';
    const audioDescription = (centroid < 180 ? 'sub/bass-focused' : centroid < 650 ? 'low-mid body'
      : centroid < 2600 ? 'mid-focused attack' : 'bright, high-frequency attack') + decayLabel;
    const family = timeline.elements.find(item => item.family === label);
    return {label, confidence: family.confidence, displayLabel: familyLabel(family), audioDescription, hitCount: group.length, medianCentroidHz: rr(centroid, 1),
      medianAttackMs: median(group.map(hit => hit.timeToPeakBlockMs)),
      medianDecay20Ms: decay, measuredDecayCount: group.filter(hit => hit.decay20Ms !== null).length,
      accents: group.flatMap(hit => hit.accents?.filter(accent => accent.family === label)
        .map(accent => ({seconds: hit.seconds, ...accent})) ?? []),
      grid: {...gridMetrics(group.map(hit => hit.seconds), gridCheck.reference), sanityStatus: gridCheck.status}};
  });
  const regions = sections.map(section => {
    const seconds = section.endSeconds - section.startSeconds;
    const notes = pitched.filter(note => note.startSeconds < section.endSeconds && note.endSeconds > section.startSeconds);
    const picked = Object.fromEntries(templates.map(label => [label, 0]));
    for (const hit of hits) {
      if (hit.seconds >= section.startSeconds && hit.seconds < section.endSeconds) {
        for (const label of hit.candidates) picked[label]++;
      }
    }
    return {sectionId: section.id, startSeconds: section.startSeconds, endSeconds: section.endSeconds,
      noteStarts: notes.filter(note => note.startSeconds >= section.startSeconds).length,
      pitchedCoverage: rr(sum(notes.map(note => Math.min(note.endSeconds, section.endSeconds)
        - Math.max(note.startSeconds, section.startSeconds))) / (seconds || 1), 3),
      medianBrightnessHz: notes.length ? rr(median(notes.map(note => note.medianBrightnessHz))) : null,
      transientCounts: picked};
  });
  return {role: raw.role, fileName: filename, sourceType: raw.role === 'mix' ? 'full mix' : 'user-supplied aligned stem',
    pitchGroups, pitchRhythm: {...pitchRhythm, sanityStatus: gridCheck.status},
    syncopatedHolds: gridCheck.status === 'kick-aligned' ? heldAcrossBeat(pitched, gridCheck.reference) : null,
    gridSanity: {status: gridCheck.status, gridOffsetAppliedSeconds: gridCheck.gridOffsetAppliedSeconds,
      kickOnBeatShare: gridCheck.kickOnBeatShare, kickAttackCount: gridCheck.kickAttackCount},
    pitched, drums, hits, regions, ...timeline};
}

function duckingCandidates(stems) {
  const cues = [];
  for (const drums of stems.filter(item => item.role === 'drums')) {
    const hits = drums.elementMeasurements.hits.filter(hit => hit.candidates.includes(KICK));
    const times = hits.map(hit => hit.seconds);
    for (const other of stems.filter(item => ['bass', 'synth', 'lead', 'other'].includes(item.role))) {
      const envelope = other.elementMeasurements.envelope;
      const samples = [];
      for (let i = 1; i < times.length - 1; i++) {
        const time = times[i];
        if (times[i + 1] - time < .24 || time - times[i - 1] < .17) continue;
        const pre = envelope.slice(Math.round((time - .14) / .02), Math.round((time - .05) / .02));
        const dip = envelope.slice(Math.round((time + .02) / .02), Math.round((time + .12) / .02));
        const recovery = envelope.slice(Math.round((time + .14) / .02), Math.round((time + .24) / .02));
        if (!pre.length || !dip.length || !recovery.length) continue;
        const before = median(pre);
        if (before < -42) continue;
        samples.push({seconds: time, dipDb: rr(before - median(dip)), recoveryDb: rr(median(recovery) - median(dip))});
      }
      const matching = samples.filter(sample => sample.dipDb >= 2 && sample.recoveryDb >= 1.5);
      if (samples.length >= 6 && matching.length >= samples.length * .60) cues.push({
        type: 'kick-aligned level ducking', stemRole: other.role, stem: other.filename, drums: drums.filename,
        matchedHits: matching.length, measuredHits: samples.length,
        medianDipDb: rr(median(matching.map(sample => sample.dipDb))),
        medianRecoveryDb: rr(median(matching.map(sample => sample.recoveryDb))), examples: matching.slice(0, 20),
        interpretation: 'Consistent with ducking or deliberately gated performance. The detection does not establish a sidechain compressor.',
      });
    }
  }
  return cues;
}

export function buildElementReport(report, stems, override = null, chart = []) {
  const usable = stems.filter(stem => stem.elementMeasurements);
  const time = override ?? report.musicalTime;
  const chartSupplied = chart.length > 0;
  const chords = chartSupplied ? chart : report.tonal?.chords ?? [];
  const sources = [describeSource(report.elementMeasurements, time, report.sections, report.fileName, chords, chartSupplied),
    ...usable.map(stem => describeSource(stem.elementMeasurements, time, report.sections, stem.filename, chords, chartSupplied))];
  const production = duckingCandidates(usable);
  for (const profile of report.transitionProfiles.profiles) {
    if (!profile.afterMinusBeforeDb) continue;
    const bandChanges = profile.afterMinusBeforeDb.map((db, i) => ({
      bandHz: report.transitionProfiles.bandsHz[i], changeDb: db, heldDb: profile.holdMinusBeforeDb?.[i] ?? null,
    })).filter(change => Number.isFinite(change.changeDb)).sort((a, b) => Math.abs(b.changeDb) - Math.abs(a.changeDb));
    production.push({type: profile.type, seconds: profile.seconds, rmsJumpDb: profile.rmsJumpDb, bandChanges: bandChanges.slice(0, 3)});
  }
  for (const section of report.sections) {
    const duration = section.endSeconds - section.startSeconds;
    if (duration < 5 || !report.windows) continue;
    const windows = report.windows.filter(row => row.start >= section.startSeconds && row.end <= section.endSeconds
      && row.rmsDbfs > -52 && row.centroidHz > 0);
    if (windows.length < 5) continue;
    const trim = Math.max(2, Math.floor(windows.length / 3));
    const early = windows.slice(0, trim), late = windows.slice(-trim);
    const before = median(early.map(row => row.centroidHz)), after = median(late.map(row => row.centroidHz));
    const earlyHigh = median(early.map(row => sum(row.bandEnergy.slice(4))));
    const lateHigh = median(late.map(row => sum(row.bandEnergy.slice(4))));
    if (Math.abs(after - before) >= 220 && Math.abs(after - before) / Math.max(before, after) >= .32
      && Math.abs(lateHigh - earlyHigh) >= .08 && Math.sign(after - before) === Math.sign(lateHigh - earlyHigh)) {
      production.push({type: after > before ? 'spectral brightening' : 'spectral darkening', seconds: section.startSeconds,
        endSeconds: section.endSeconds, beforeCentroidHz: rr(before), afterCentroidHz: rr(after),
        beforeHighBandShare: rr(earlyHigh, 3), afterHighBandShare: rr(lateHigh, 3),
        interpretation: 'Filter movement, changing notes or changing layers can all produce this shift.'});
    }
  }
  if (report.channels === 2) {
    production.push({type: 'stereo side energy', correlation: report.signal.stereoCorrelation,
      regions: report.sections.map(section => {
        let side = 0, mid = 0, total = 0;
        for (let i = Math.max(0, Math.floor(section.startSeconds) - 1); report.windows[i]?.start < section.endSeconds; i++) {
          const window = report.windows[i];
          const length = Math.max(0, Math.min(section.endSeconds, window.end) - Math.max(section.startSeconds, window.start));
          side += length * (report.mixSidePower[i] ?? 0);
          mid += length * 10 ** (window.rmsDbfs / 10);
          total += length;
        }
        return {sectionId: section.id, seconds: section.startSeconds, sideToMidDb: total && mid
          ? rr(db(side / total) - db(mid / total)) : null};
      }),
    });
  }
  const timeline = {elements: sources[0].elements, sections: sources[0].sections, coverage: sources[0].coverage};
  const boundaries = sectionBoundaries(timeline);
  wireTransitions(report, {sectionBoundaries: boundaries});
  return {sources, production, ...timeline, sectionBoundaries: boundaries, comparison: [], chordContextSource: chartSupplied ? 'applied chord chart' : 'timed chord estimate',
    rhythmReference: {source: override ? 'user-supplied' : 'automatic', status: time.status,
      bpm: time.bpm, firstBeatOffsetSeconds: time.firstBeatOffsetSeconds, beatsPerBar: time.beatsPerBar},
    methods: [
      ...elementMethods,
      'Pitched timbres are measured around predominant-pitch notes. Harmonic templates compare the recorded spectrum to ideal sine, triangle, square and saw spectra. Filtering, distortion, layering, voice and FM can give similar spectra. The original oscillator, wavetable, FM routing, preset and sample identity are unresolved.',
      'Modulation rates are autocorrelation candidates for pitch cents, block RMS and harmonic-window brightness over sufficiently long notes. The rates describe recorded movement; modulation source and routing are unresolved.',
      'Drum families are candidates from pre/post transient spectra and attack-band energy. Mix transients can be pitched or layered. A drum stem supports stronger descriptions and decay measurements. Accents are attacks at least 3 dB above their family median.',
      'Detected syncopated holds start on a non-beat sixteenth-note slot and sustain into the next beat. Timing measurements require an estimated beat grid. An assumed downbeat does not identify meter with certainty.',
      'Kick-aligned ducking tests require both a drum stem and an aligned pitched stem. Measured dips and recoveries can also arise from arranged note envelopes.',
    ]};
}
