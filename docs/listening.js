import {describeKeyEstimate} from './key-estimate.js';
import {detectRepeats} from './form.js';

const round = (value, places = 3) => Number(value.toFixed(places));
const QUIET_DBFS = -50;
const RMS_DELTA_DB = 3;
const CENTROID_DELTA_SHARE = .1;
const BAND_RATIO = 2;
const BAND_SHARE_FLOOR = .01;

function makeMusicalTime(rhythm, duration) {
  const initial = rhythm.candidates[0]?.bpm;
  const onsets = rhythm.onsets;
  let bpm = initial ?? null;
  let offset = rhythm.beats[0] ?? null;
  let best = 0;
  // Refine the coarse autocorrelation lag using the phase of measured onsets.
  // Penalize grids with many empty beats so subdivisions do not win by phase alone.
  if (initial && onsets.length >= 8 && onsets.at(-1) - onsets[0] >= 5) {
    const stride = Math.max(1, Math.ceil(onsets.length / 2500));
    const times = onsets.filter((_, i) => i % stride === 0);
    for (const candidate of rhythm.candidates) {
      for (let tick = -30; tick <= 30; tick++) {
        const trial = candidate.bpm * (1 + tick / 1000);
        const period = 60 / trial;
        let x = 0, y = 0;
        for (const t of times) {
          const phase = 2 * Math.PI * t / period;
          x += Math.cos(phase);
          y += Math.sin(phase);
        }
        const coherence = Math.hypot(x, y) / times.length;
        const coverage = Math.min(1, onsets.length * period / Math.max(period, onsets.at(-1) - onsets[0]));
        const score = coherence * (.75 + .25 * coverage);
        if (score < .55 || score <= best) continue;
        best = score;
        bpm = trial;
        offset = ((Math.atan2(y, x) * period / (2 * Math.PI)) + period) % period;
      }
    }
  }
  if (offset !== null && bpm && 60 / bpm - offset < .015) offset = 0;
  const beatsPerBar = 4;
  const top = rhythm.candidates[0], alternative = rhythm.candidates[1];
  const ambiguous = Boolean(top && alternative && top.periodicity - alternative.periodicity < .06
    && Math.abs(1 - alternative.bpm / top.bpm) > .08);
  const status = bpm === null ? 'unavailable' : ambiguous ? 'ambiguous' : 'estimated';
  return {
    bpm: bpm === null ? null : round(bpm, 3),
    beatsPerBar, status, downbeatStatus: bpm === null ? 'unavailable' : 'assumed',
    candidates: rhythm.candidates,
    barLengthSeconds: bpm === null ? null : round(60 / bpm * beatsPerBar, 6),
    firstBeatOffsetSeconds: offset === null ? null : round(Math.min(offset, duration), 6),
    meterAssumption: 'Four beats per bar. Beat timestamps alone do not establish meter or downbeats. The first beat is treated as the first downbeat.',
    positionAssumption: 'Beat positions are fractional and one-based. Audio before the first beat maps to bar 1 beat 1. Positions are null if a beat grid could not be estimated.',
  };
}

export function musicalPosition(seconds, time) {
  if (!time.barLengthSeconds || time.firstBeatOffsetSeconds === null) return {bar: null, beatInBar: null};
  const bars = Math.max(0, (seconds - time.firstBeatOffsetSeconds) / time.barLengthSeconds);
  const beat = round(bars * time.beatsPerBar, 3);
  return {bar: Math.floor(beat / time.beatsPerBar) + 1, beatInBar: round(beat % time.beatsPerBar + 1)};
}

function range(startSeconds, endSeconds, time) {
  const end = musicalPosition(endSeconds, time);
  return {
    seconds: round(startSeconds), startSeconds: round(startSeconds), endSeconds: round(endSeconds),
    ...musicalPosition(startSeconds, time), endBar: end.bar, endBeatInBar: end.beatInBar,
    lengthSeconds: round(endSeconds - startSeconds),
    lengthBars: time.barLengthSeconds ? round((endSeconds - startSeconds) / time.barLengthSeconds) : null,
  };
}

function aggregate(windows, start, end, harmony) {
  const bands = Array(7).fill(0), chroma = Array(12).fill(0);
  let energy = 0, centroid = 0, active = 0;
  const first = Math.max(0, Math.min(windows.length - 1, Math.floor(start) - 1));
  for (let i = first; i < windows.length && windows[i].start < end; i++) {
    const window = windows[i];
    const weight = Math.max(0, Math.min(end, window.end) - Math.max(start, window.start));
    const power = weight * 10 ** (window.rmsDbfs / 10);
    energy += power;
    if (window.centroidHz > 0) {
      centroid += window.centroidHz * weight;
      active += weight;
    }
    window.bandEnergy.forEach((value, index) => bands[index] += value * power);
    window.chroma.forEach((value, index) => chroma[index] += value * power);
  }
  const total = bands.reduce((a, b) => a + b, 0) || 1;
  return {
    rmsDbfs: round(10 * Math.log10(Math.max(1e-12, energy / (end - start || 1))), 2),
    centroidHz: round(centroid / (active || 1), 1),
    bandEnergy: bands.map(value => value / total),
    chord: harmony(chroma).chord,
  };
}

function bandChanges(previous, current, edges, minimumShare = 0) {
  return current.flatMap((afterShare, index) => {
    const beforeShare = previous[index];
    const high = Math.max(beforeShare, afterShare);
    const low = Math.min(beforeShare, afterShare);
    if (high < minimumShare || high < BAND_RATIO * low || high === low) return [];
    const bandHz = [edges[index], edges[index + 1]];
    return [{
      type: afterShare > beforeShare ? 'entry' : 'exit', bandHz,
      band: bandHz.join('–') + ' Hz',
      evidence: {beforeShare, afterShare, ratio: low ? high / low : null, minimumRatio: BAND_RATIO},
    }];
  });
}

function silenceEvents(report, time, channelLevels) {
  const frames = report.frames;
  const started = channelLevels.findIndex(level => level > QUIET_DBFS);
  if (started < 0) return [];
  const quiet = [];
  let startIndex = -1;
  for (let i = started; i <= frames.length; i++) {
    if (i < frames.length && channelLevels[i] <= QUIET_DBFS) {
      if (startIndex < 0) startIndex = i;
      continue;
    }
    if (startIndex < 0) continue;
    const start = frames[startIndex].time, end = frames[i]?.time ?? report.durationSeconds;
    if (end - start >= 1.5) {
      let maxRms = -120;
      for (let j = startIndex; j < i; j++) maxRms = Math.max(maxRms, channelLevels[j]);
      quiet.push({start, end, maxRms});
    }
    startIndex = -1;
  }
  const onsets = report.rhythm.onsets;
  const gaps = quiet.map(({start, end, maxRms}) => ({
    type: 'silence_gap', ...range(start, end, time),
    evidence: {gapDurationSeconds: round(end - start), maxRmsDbfs: maxRms, quietThresholdDbfs: QUIET_DBFS},
  }));
  let quietIndex = 0;
  for (let i = 1; i < onsets.length; i++) {
    const start = onsets[i - 1], end = onsets[i];
    if (start < frames[started].time || end - start < 1.5) continue;
    while (quietIndex < quiet.length && quiet[quietIndex].end < start - .1) quietIndex++;
    if (quiet[quietIndex]?.start <= end + .1) continue;
    gaps.push({
      type: 'onset_gap', ...range(start, end, time),
      evidence: {gapDurationSeconds: round(end - start), precedingOnsetSeconds: start, followingOnsetSeconds: end},
    });
  }
  return gaps;
}

function sectionEvents(sections, stats, report, time) {
  const loudest = stats.reduce((max, row) => Math.max(max, row.rmsDbfs), -120);
  return sections.flatMap((section, i) => {
    const current = stats[i];
    const previous = stats[i - 1];
    const location = {seconds: section.startSeconds, bar: section.bar, beatInBar: section.beatInBar, sectionId: section.id};
    const events = [];
    if (!previous) return events;
    const rmsJumpDb = round(current.rmsDbfs - previous.rmsDbfs, 2);
    const lowBandBeforeShare = previous.bandEnergy[0] + previous.bandEnergy[1];
    const lowBandAfterShare = current.bandEnergy[0] + current.bandEnergy[1];
    const lowBandSurge = lowBandAfterShare - lowBandBeforeShare;
    const sectionDeficitDb = round(loudest - current.rmsDbfs, 2);
    const rmsFallDb = -rmsJumpDb;
    const lowBandLoss = -lowBandSurge;
    if (i < sections.length - 1 && sectionDeficitDb >= 6
      && (rmsFallDb >= RMS_DELTA_DB || lowBandLoss >= .25 - 1e-9)) {
      events.push({
        ...location, ...range(section.startSeconds, section.endSeconds, time), type: 'breakdown',
        evidence: {
          rmsDbfs: current.rmsDbfs, loudestSectionRmsDbfs: loudest, sectionDeficitDb,
          beforeRmsDbfs: previous.rmsDbfs, afterRmsDbfs: current.rmsDbfs, rmsFallDb,
          lowBandUpperHz: 250, lowBandBeforeShare, lowBandAfterShare, lowBandLoss,
        },
      });
    }
    // The v1 section detector has already gated every noninitial boundary on high novelty.
    if (section.boundaryNovelty > 0 && (lowBandSurge >= .25 - 1e-9 || rmsJumpDb >= RMS_DELTA_DB)) {
      events.push({
        ...location, type: 'drop', evidence: {
          boundaryNovelty: section.boundaryNovelty, lowBandUpperHz: 250,
          lowBandBeforeShare, lowBandAfterShare, lowBandSurge,
          beforeRmsDbfs: previous.rmsDbfs, afterRmsDbfs: current.rmsDbfs, rmsJumpDb,
        },
      });
    }
    for (const change of bandChanges(previous.bandEnergy, current.bandEnergy, report.spectrum.bandEdgesHz)) {
      events.push({...location, ...change});
    }
    return events;
  });
}

function phrases(sections, duration, time) {
  if (!time.barLengthSeconds || time.status === 'ambiguous') {
    return sections.map(section => ({start: section.startSeconds, end: section.endSeconds, boundarySource: 'section'}));
  }
  const span = time.barLengthSeconds * 4;
  const shortSections = sections.filter(section => section.lengthBars < 3.999);
  const boundaries = [{seconds: 0, source: 'track'}, {seconds: duration, source: 'track'}];
  for (let start = time.firstBeatOffsetSeconds + span; start < duration; start += span) {
    if (!shortSections.some(section => start > section.startSeconds && start < section.endSeconds)) {
      boundaries.push({seconds: start, source: 'four-bar grid'});
    }
  }
  for (const section of shortSections) {
    if (section.startSeconds > 0) boundaries.push({seconds: section.startSeconds, source: 'section'});
    if (section.endSeconds < duration) boundaries.push({seconds: section.endSeconds, source: 'section'});
  }
  boundaries.sort((a, b) => a.seconds - b.seconds);
  const unique = boundaries.filter((boundary, index) => index === 0 || boundary.seconds - boundaries[index - 1].seconds > .002);
  return unique.slice(0, -1).map((boundary, i) => ({
    start: boundary.seconds, end: unique[i + 1].seconds,
    boundarySource: boundary.source === 'section' || unique[i + 1].source === 'section' ? 'section' : 'four-bar grid',
  }));
}

function deltaLog(report, sections, time, notes, harmony, chords) {
  const log = [];
  let previous;
  let noteIndex = 0, chordIndex = 0;
  for (const {start, end, boundarySource} of phrases(sections, report.durationSeconds, time)) {
    const current = aggregate(report.windows, start, end, harmony);
    while (notes[noteIndex]?.endSeconds <= start) noteIndex++;
    const pitched = notes[noteIndex]?.startSeconds < end;
    while (chords[chordIndex]?.endSeconds <= start) chordIndex++;
    const chordDurations = new Map();
    for (let i = chordIndex; chords[i]?.startSeconds < end; i++) {
      const item = chords[i];
      if (item.chord && item.margin >= .025) {
        const overlap = Math.min(end, item.endSeconds) - Math.max(start, item.startSeconds);
        chordDurations.set(item.chord, (chordDurations.get(item.chord) ?? 0) + overlap);
      }
    }
    const ranked = [...chordDurations].sort((a, b) => b[1] - a[1]);
    const chord = ranked[0]?.[1] >= (end - start) * .3 ? ranked[0][0] : null;
    const changes = [];
    if (!previous) {
      changes.push('Opening RMS ' + current.rmsDbfs + ' dBFS', 'centroid ' + current.centroidHz + ' Hz',
        chord ? 'harmony ' + chord : 'harmony unclear', pitched ? 'predominant pitch detected' : 'no predominant pitch detected');
    } else {
      const rms = round(current.rmsDbfs - previous.rmsDbfs, 2);
      if (Math.abs(rms) >= RMS_DELTA_DB) changes.push('RMS ' + (rms > 0 ? '+' : '') + rms + ' dB');
      const centroid = current.centroidHz - previous.centroidHz;
      if (centroid && Math.abs(centroid) >= Math.max(10, previous.centroidHz * CENTROID_DELTA_SHARE)) {
        changes.push('centroid ' + (centroid > 0 ? 'rose' : 'fell') + ' to ' + current.centroidHz + ' Hz');
      }
      if (chord !== previous.chordLabel) changes.push(chord ? 'harmony changed to ' + chord : 'harmony unclear');
      if (pitched !== previous.pitched) changes.push(pitched ? 'predominant pitch detected' : 'no predominant pitch detected');
      for (const change of bandChanges(previous.bandEnergy, current.bandEnergy, report.spectrum.bandEdgesHz, BAND_SHARE_FLOOR)) {
        const {beforeShare, afterShare} = change.evidence;
        if (Math.abs(afterShare - beforeShare) < .04) continue;
        changes.push(change.band + ' energy share ' + round(beforeShare * 100, 1) + '% → ' + round(afterShare * 100, 1) + '%');
      }
    }
    if (changes.length) log.push({...range(start, end, time), boundarySource, description: changes.join(', ') + '.'});
    previous = {...current, chordLabel: chord, pitched};
  }
  return log;
}

export function listeningAnalysis(report, rawNotes, harmony, tonal, channelLevels) {
  const time = makeMusicalTime(report.rhythm, report.durationSeconds);
  const boundaries = report.sections.map((section, index) => {
    if (!index || !time.barLengthSeconds || time.status === 'ambiguous') return section.start;
    const nearest = time.firstBeatOffsetSeconds + Math.round((section.start - time.firstBeatOffsetSeconds) / time.barLengthSeconds) * time.barLengthSeconds;
    return Math.max(0, Math.min(report.durationSeconds, nearest));
  });
  boundaries.push(report.durationSeconds);
  const stats = report.sections.map((_, index) => aggregate(report.windows, boundaries[index], boundaries[index + 1], harmony));
  const sections = report.sections.map((section, index) => ({
    ...section, ...range(boundaries[index], boundaries[index + 1], time),
    snappedRmsDbfs: stats[index].rmsDbfs, snappedBandEnergy: stats[index].bandEnergy,
  }));
  const notes = rawNotes.map(note => ({
    ...note, ...range(note.startSeconds, note.endSeconds, time), confidence: round(note.confidence),
  }));
  const pitchPresentSections = sections.filter(section => notes.some(note =>
    note.startSeconds < section.endSeconds && note.endSeconds > section.startSeconds)).map(section => section.id);
  const {groups, labels} = detectRepeats(sections, report.windows);
  for (const section of sections) {
    const group = labels.get(section.id);
    if (group) section.repeatGroup = group;
  }
  const chords = tonal.chords.map(chord => ({
    ...chord, ...range(chord.startSeconds, chord.endSeconds, time),
  }));
  const events = [...silenceEvents(report, time, channelLevels), ...sectionEvents(sections, stats, report, time)]
    .sort((a, b) => a.seconds - b.seconds);
  return {
    ...report,
    schemaVersion: 2,
    sections,
    musicalTime: time,
    events,
    tonal: {...tonal, chords},
    keyEstimate: describeKeyEstimate(tonal, report.harmony),
    form: {
      repeatGroups: groups,
      method: 'Candidate repeat pairs compare duration, ordered chroma and band balance across eight points per region. A repeat match does not identify a verse or chorus.',
    },
    deltaLog: deltaLog(report, sections, time, notes, harmony, chords),
    melody: {
      note: 'predominant-pitch track, not a verified transcription',
      notes, pitchPresentSections, leadPresentSections: pitchPresentSections,
      leadPresentSectionsMeaning: 'Legacy alias for pitchPresentSections. Source identity was not estimated.',
    },
    pins: [],
    listeningMethods: {
      sections: 'Legacy start/end and section statistics are unchanged. startSeconds/endSeconds retain the detected boundaries when tempo is ambiguous. Otherwise they may snap to the estimated four-beat grid. The downbeat is assumed. Snapped statistics are weighted by the overlap with legacy measurement windows.',
      phrases: 'Four-bar grid, with section endpoints used for short sections or ambiguous tempo. The first entry establishes a baseline. Later entries omit unchanged phrases. Centroid changes require 10 Hz and 10%; RMS changes require 3 dB. A named chord must occupy at least 30% of the phrase with a positive template margin of 0.025 or more. Band changes require a twofold ratio and at least 1% share on one side to appear in the phrase log.',
      events: 'Silence requires all channels at or below −50 dBFS for at least 1.5 seconds after audio begins. Separate onset gaps of at least 1.5 seconds may contain sustained sound. Breakdowns need a deficit of at least 6 dB from the loudest region and a local fall of at least 3 dB RMS or 25 percentage points of energy share below 250 Hz. Band changes need a twofold ratio. A null ratio means the smaller share is zero.',
      melody: 'YIN-style pitch over approximately 2048 source samples every 512 samples, with a −50 dBFS gate and minimum confidence 0.6.',
    },
  };
}
