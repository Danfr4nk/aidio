const PITCHES = 'C C♯ D E♭ E F F♯ G A♭ A B♭ B'.split(' ');
const DEGREES = ['I', '♭II', 'II', '♭III', 'III', 'IV', '♯IV', 'V', '♭VI', 'VI', '♭VII', 'VII'];
const NATURALS = {C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11};
const pc = n => (n % 12 + 12) % 12;
const round = (n, places = 2) => Number(n.toFixed(places));
const sum = numbers => numbers.reduce((total, n) => total + n, 0);
const db = power => round(10 * Math.log10(Math.max(1e-12, power)));
const overlap = (a, b) => Math.max(0, Math.min(a.endSeconds, b.endSeconds) - Math.max(a.startSeconds, b.startSeconds));

export function parsePitch(label) {
  const match = /^([A-G])([#♯b♭]?)$/.exec(label);
  if (!match) return null;
  const accidental = {'': 0, '#': 1, '♯': 1, b: -1, '♭': -1};
  return pc(NATURALS[match[1]] + accidental[match[2]]);
}

export function parseChord(label) {
  const match = /^([A-G][#♯b♭]?)(m|dim|aug|sus2|sus4)?(?:\/([A-G][#♯b♭]?))?$/.exec(label ?? '');
  if (!match) return null;
  const [, root, suffix = '', bass] = match;
  const pitch = parsePitch(root);
  const intervals = {'': [0, 4, 7], m: [0, 3, 7], dim: [0, 3, 6], aug: [0, 4, 8], sus2: [0, 2, 7], sus4: [0, 5, 7]};
  return {root: pitch, quality: suffix, bass: bass ? parsePitch(bass) : null, tones: intervals[suffix].map(n => pc(pitch + n))};
}

export function parseChart(text, duration) {
  const rows = [];
  for (const [index, line] of text.split(/\r?\n/).entries()) {
    if (!line.trim()) continue;
    const match = /^(\d+(?:\.\d+)?)(?:\s*,\s*|\s+)(\S+)\s*$/.exec(line.trim());
    const seconds = match ? Number(match[1]) : NaN;
    if (!match || !Number.isFinite(seconds) || seconds >= duration
      || seconds <= (rows.at(-1)?.startSeconds ?? -1) || (match[2] !== 'N' && !parseChord(match[2]))) {
      throw new Error('Check line ' + (index + 1) + '. Use increasing seconds and a chord such as 12.5 Em or 24 Bm/D. Use N for no chord.');
    }
    rows.push({startSeconds: seconds, chord: match[2] === 'N' ? null : match[2]});
  }
  return rows.map((row, index) => ({...row, endSeconds: rows[index + 1]?.startSeconds ?? duration}));
}

const PERMUTATIONS = [[0, 1, 2], [0, 2, 1], [1, 0, 2], [1, 2, 0], [2, 0, 1], [2, 1, 0]];
function voiceLeading(from, to) {
  const commonPitchClasses = from.tones.filter(tone => to.tones.includes(tone)).map(tone => PITCHES[tone]);
  const minimumSemitones = Math.min(...PERMUTATIONS.map(order => sum(from.tones.map((tone, i) => {
    const distance = Math.abs(tone - to.tones[order[i]]);
    return Math.min(distance, 12 - distance);
  }))));
  return {commonPitchClasses, minimumSemitones};
}

export function roman(chord, tonic) {
  const degree = DEGREES[pc(chord.root - tonic)];
  const quality = chord.quality;
  const number = quality === 'm' || quality === 'dim' ? degree.toLowerCase() : degree;
  const suffix = quality === 'dim' ? '°' : quality === 'm' ? '' : quality;
  return number + suffix + (chord.bass === null ? '' : '/' + DEGREES[pc(chord.bass - tonic)]);
}

function chordItems(report, chart) {
  const source = chart.length ? chart : report.tonal.chords;
  const items = [];
  for (const row of source) {
    const parsed = parseChord(row.chord);
    const reliable = chart.length || (row.margin >= .012 && row.endSeconds - row.startSeconds >= .45);
    const chord = parsed && reliable ? row.chord : null;
    const previous = items.at(-1);
    if (previous && previous.chord === chord && Math.abs(previous.endSeconds - row.startSeconds) < .01) {
      previous.endSeconds = row.endSeconds;
      continue;
    }
    items.push({chord, parsed: chord ? parsed : null, startSeconds: row.startSeconds, endSeconds: row.endSeconds});
  }
  return items;
}

function patternId(sequence) {
  return sequence.map(item => [item.parsed.root, item.parsed.quality, item.parsed.bass].join(':')).join('|');
}

function findLoops(items, duration, tonalCenters) {
  const candidates = new Map();
  for (let i = 0; i < items.length; i++) {
    for (let length = 3; length <= 8 && i + length <= items.length; length++) {
      const sequence = items.slice(i, i + length);
      if (sequence.some(item => !item.parsed)) break;
      if (new Set(sequence.map(item => item.chord)).size < 2) continue;
      const key = patternId(sequence);
      const group = candidates.get(key) ?? {sequence, occurrences: []};
      if (group.occurrences.at(-1)?.endSeconds > sequence[0].startSeconds) continue;
      group.occurrences.push({startSeconds: sequence[0].startSeconds, endSeconds: sequence.at(-1).endSeconds});
      candidates.set(key, group);
    }
  }
  const stronger = [...candidates.values()].filter(group => group.occurrences.length >= 2)
    .sort((a, b) => (b.sequence.length * b.occurrences.length) - (a.sequence.length * a.occurrences.length));
  const loops = [];
  for (const {sequence, occurrences} of stronger) {
    const covered = occurrences.every(occurrence => loops.some(loop => loop.occurrences.some(other =>
      other.startSeconds <= occurrence.startSeconds && other.endSeconds >= occurrence.endSeconds)));
    if (covered) continue;
    const parsed = sequence.map(item => item.parsed);
    const transitions = parsed.map((chord, i) => ({from: sequence[i].chord, to: sequence[(i + 1) % parsed.length].chord,
      closure: i === parsed.length - 1, ...voiceLeading(chord, parsed[(i + 1) % parsed.length])}));
    const totalSemitones = sum(transitions.map(item => item.minimumSemitones));
    const durations = occurrences.flatMap(occurrence => {
      const index = items.findIndex(item => item.startSeconds === occurrence.startSeconds);
      return items.slice(index, index + sequence.length).map(row => row.endSeconds - row.startSeconds);
    });
    const observedCycleReturns = occurrences.filter(occurrence =>
      items.some(item => item.chord === sequence[0].chord && Math.abs(item.startSeconds - occurrence.endSeconds) < .01))
      .map(occurrence => occurrence.endSeconds);
    const endings = new Map();
    const prefix = patternId(sequence.slice(0, -1));
    for (let index = 0; index + sequence.length <= items.length; index++) {
      const fragment = items.slice(index, index + sequence.length);
      if (fragment.some(item => !item.parsed) || patternId(fragment.slice(0, -1)) !== prefix) continue;
      const ending = fragment.at(-1);
      if (ending.chord === sequence.at(-1).chord) continue;
      const times = endings.get(ending.chord) ?? [];
      times.push(ending.startSeconds);
      endings.set(ending.chord, times);
    }
    loops.push({
      chords: sequence.map(item => item.chord),
      normalizedPattern: parsed.map(chord => ({rootOffset: pc(chord.root - parsed[0].root), quality: chord.quality,
        bassOffset: chord.bass === null ? null : pc(chord.bass - parsed[0].root)})),
      romanNumerals: tonalCenters.map(({key, tonic}) => ({key, progression: parsed.map(chord => roman(chord, tonic))})),
      occurrences, coveragePercent: round(100 * sum(occurrences.map(row => row.endSeconds - row.startSeconds)) / duration),
      medianChordSeconds: round(median(durations)),
      commonPitchClasses: parsed[0].tones.filter(tone => parsed.every(chord => chord.tones.includes(tone))).map(tone => PITCHES[tone]),
      transitions, observedCycleReturns, totalSemitones, meanSemitones: round(totalSemitones / parsed.length),
      alternateEndings: [...endings].map(([chord, startTimes]) => ({chord, startTimes})),
    });
    if (loops.length === 6) break;
  }
  return loops;
}

function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

function pitchMetrics(notes, tonic) {
  const pitchSeconds = Array(12).fill(0);
  const registerSeconds = {};
  const pitched = notes.filter(note => note.confidence >= .65);
  for (const note of pitched) {
    const duration = note.endSeconds - note.startSeconds;
    pitchSeconds[pc(note.midi)] += duration;
    const octave = Math.floor(note.midi / 12) - 1;
    registerSeconds[octave] = round((registerSeconds[octave] ?? 0) + duration, 3);
  }
  const total = sum(pitchSeconds);
  const motifs = new Map();
  for (let i = 0; i + 3 < pitched.length; i++) {
    const notes = pitched.slice(i, i + 4);
    const spacing = notes.slice(1).map((note, j) => note.startSeconds - notes[j].startSeconds);
    if (spacing.some(interval => interval < .07 || interval > 1.5)) continue;
    const intervals = notes.slice(1).map((note, j) => note.midi - notes[j].midi);
    const timing = spacing.map(interval => Math.round(interval / median(spacing) * 4) / 4);
    const id = intervals.join(',') + '|' + timing.join(',');
    const group = motifs.get(id) ?? {intervals, relativeOnsetSpacings: timing, occurrences: []};
    if (group.occurrences.at(-1)?.endSeconds > notes[0].startSeconds) continue;
    group.occurrences.push({startSeconds: notes[0].startSeconds, endSeconds: notes.at(-1).endSeconds, startMidi: notes[0].midi,
      onsetSpanSeconds: notes.at(-1).startSeconds - notes[0].startSeconds});
    motifs.set(id, group);
  }
  const repeated = [...motifs.values()].filter(group => group.occurrences.length > 1)
    .sort((a, b) => b.occurrences.length - a.occurrences.length).slice(0, 8);
  for (const motif of repeated) {
    const reference = motif.occurrences[0];
    for (const occurrence of motif.occurrences) {
      occurrence.transpositionSemitones = occurrence.startMidi - reference.startMidi;
      occurrence.onsetSpanRatio = round(occurrence.onsetSpanSeconds / reference.onsetSpanSeconds);
    }
  }
  return {
    noteCount: pitched.length, pitchSeconds: round(total), pitchClassSeconds: pitchSeconds.map(n => round(n)),
    registerSeconds, minimumMidi: pitched.reduce((low, note) => Math.min(low ?? Infinity, note.midi), null),
    maximumMidi: pitched.reduce((high, note) => Math.max(high ?? -Infinity, note.midi), null),
    scaleDegreeSeconds: tonic === null ? null : PITCHES.map((_, i) => round(pitchSeconds[pc(tonic + i)])),
    minorPentatonicShare: !total || tonic === null ? null : round(sum([0, 3, 5, 7, 10].map(i => pitchSeconds[pc(tonic + i)])) / total, 3),
    motifs: repeated,
  };
}

function groove(onsets, time) {
  if (time.status !== 'estimated' || !time.bpm || time.firstBeatOffsetSeconds === null || !onsets.length) {
    return {status: 'unavailable', onsetCount: onsets.length};
  }
  const period = 60 / time.bpm;
  const bins = [0, 0, 0, 0];
  const offsets = [];
  for (const onset of onsets) {
    const beats = (onset - time.firstBeatOffsetSeconds) / period;
    bins[(Math.round(beats * 4) % 4 + 4) % 4]++;
    offsets.push((beats - Math.round(beats)) * period * 1000);
  }
  return {status: 'estimated', onsetCount: onsets.length, quarterBeatPhaseCounts: bins,
    offbeatShare: round((onsets.length - bins[0]) / onsets.length, 3),
    medianBeatOffsetMs: round(median(offsets), 1),
    medianAbsoluteBeatOffsetMs: round(median(offsets.map(Math.abs)), 1)};
}

function audioRegion(windows, region, sideWindows = []) {
  let weight = 0, power = 0, low = 0, side = 0, stereo = false;
  for (let i = Math.max(0, Math.floor(region.startSeconds) - 1); i < windows.length; i++) {
    const row = windows[i];
    if (row.start >= region.endSeconds) break;
    const length = overlap(region, {startSeconds: row.start, endSeconds: row.end});
    const energy = length * 10 ** (row.rmsDbfs / 10);
    weight += length;
    power += energy;
    low += energy * ((row.bandEnergy?.[0] ?? 0) + (row.bandEnergy?.[1] ?? 0));
    if (sideWindows[i] != null && length) {
      side += sideWindows[i] * length;
      stereo = true;
    }
  }
  return {rmsDbfs: db(power / (weight || 1)), lowBandShare: power ? round(low / power, 3) : null,
    stereoSideRmsDbfs: stereo ? db(side / (weight || 1)) : null,
    stereoSideToMidDb: stereo && power ? db(side / (weight || 1)) - db(power / (weight || 1)) : null};
}

function compareOccurrence(report, stems, region) {
  const seconds = region.endSeconds - region.startSeconds;
  const notes = report.melody.notes.filter(note => overlap(note, region) > 0);
  const measurements = audioRegion(report.windows, region, report.mixSidePower);
  const onsetsPerSecond = round(report.rhythm.onsets.filter(time => time >= region.startSeconds && time < region.endSeconds).length / seconds);
  const pitchMetricsForRegion = pitchMetrics(notes.map(note => ({...note,
    startSeconds: Math.max(note.startSeconds, region.startSeconds), endSeconds: Math.min(note.endSeconds, region.endSeconds),
  })), null);
  return {...region, ...measurements, onsetsPerSecond, mixPitchRegisterSeconds: pitchMetricsForRegion.registerSeconds,
    stems: stems.map(stem => ({role: stem.role, filename: stem.filename, ...audioRegion(stem.windows, region)}))};
}

export function buildMusicLayers(report, chart = [], stems = [], keyOverride = '') {
  const keys = keyOverride ? [{label: keyOverride}] : report.tonal.keyCandidates.slice(0, 3);
  const tonalCenters = keys.map(({label}) => ({key: label, tonic: parsePitch(label.split(' ')[0])}))
    .filter(key => key.tonic !== null);
  const items = chordItems(report, chart);
  const loops = findLoops(items, report.durationSeconds, tonalCenters);
  const contrasts = loops.slice(0, 4).map(loop => ({
    chords: loop.chords,
    occurrences: loop.occurrences.slice(0, 12).map(region => compareOccurrence(report, stems, region)),
  }));
  const repeatContrasts = report.form.repeatGroups.map(group => ({group: group.id, similarity: group.similarity,
    occurrences: report.sections.filter(section => group.sectionIds.includes(section.id))
      .map(section => compareOccurrence(report, stems, section))}));
  const names = new Map();
  const transitions = [], threeChordAnchors = [];
  for (let i = 0; i < items.length; i++) {
    const item = items[i], next = items[i + 1];
    if (!item.parsed) continue;
    const stats = names.get(item.chord) ?? {chord: item.chord, count: 0, seconds: 0};
    stats.count++;
    stats.seconds += item.endSeconds - item.startSeconds;
    names.set(item.chord, stats);
    if (next?.parsed) transitions.push({...voiceLeading(item.parsed, next.parsed),
      from: item.chord, to: next.chord, seconds: next.startSeconds});
    const third = items[i + 2];
    if (next?.parsed && third?.parsed) {
      const common = item.parsed.tones.filter(tone => next.parsed.tones.includes(tone) && third.parsed.tones.includes(tone));
      if (common.length) threeChordAnchors.push({startSeconds: item.startSeconds, endSeconds: third.endSeconds,
        chords: [item.chord, next.chord, third.chord], pitchClasses: common.map(tone => PITCHES[tone])});
    }
  }
  const source = chart.length ? 'user-supplied timed chart' : 'estimated from mix';
  const tonic = tonalCenters[0]?.tonic ?? null;
  const stemLayers = stems.map(stem => {
    const pitch = pitchMetrics(stem.notes, tonic);
    const noteHarmony = [];
    let index = 0;
    for (const note of stem.notes.filter(note => note.confidence >= .65)) {
      while (items[index]?.endSeconds <= note.startSeconds) index++;
      const chord = items[index];
      if (!chord?.parsed || chord.startSeconds > note.startSeconds) continue;
      const notePc = pc(note.midi);
      noteHarmony.push({seconds: note.startSeconds, midi: note.midi, chord: chord.chord,
        chordTone: chord.parsed.tones.includes(notePc), intervalAboveRoot: pc(notePc - chord.parsed.root),
        isRoot: notePc === chord.parsed.root});
    }
    const pitchedOnsets = stem.notes.filter(note => note.confidence >= .65).map(note => note.startSeconds);
    return {...stem, pitch, groove: groove(stem.onsets, report.musicalTime), noteHarmony,
      pitchOnsetGroove: groove(pitchedOnsets, report.musicalTime),
      bassMotion: stem.role === 'bass' ? stem.notes.slice(1).map((note, i) => ({
        seconds: note.startSeconds, semitones: note.midi - stem.notes[i].midi,
        gapSeconds: round(note.startSeconds - stem.notes[i].endSeconds),
      })) : null};
  });
  const bassAndDrums = [];
  for (const bass of stemLayers.filter(stem => stem.role === 'bass')) {
    for (const drums of stemLayers.filter(stem => stem.role === 'drums')) {
      let i = 0;
      const offsets = [];
      for (const note of bass.notes.filter(note => note.confidence >= .65)) {
        while (i + 1 < drums.onsets.length && drums.onsets[i + 1] <= note.startSeconds) i++;
        const previous = drums.onsets[i], next = drums.onsets[i + 1];
        if (previous === undefined) break;
        const nearest = next !== undefined && Math.abs(note.startSeconds - next) < Math.abs(note.startSeconds - previous) ? next : previous;
        const offsetMs = round((note.startSeconds - nearest) * 1000, 1);
        if (Math.abs(offsetMs) <= 150) offsets.push({seconds: note.startSeconds, offsetMs});
      }
      bassAndDrums.push({bass: bass.filename, drums: drums.filename, maxPairDistanceMs: 150, offsets,
        medianOffsetMs: offsets.length ? round(median(offsets.map(item => item.offsetMs)), 1) : null});
    }
  }
  const recurringChords = new Set(loops.flatMap(loop => loop.chords));
  return {
    harmony: {source, keySource: keyOverride ? 'user-supplied' : 'estimated from mix', tonalCenters, loops, transitions, threeChordAnchors,
      chart: chart.length ? chart : undefined,
      vocabulary: [...names.values()].map(item => ({...item, seconds: round(item.seconds),
        inDetectedLoop: recurringChords.has(item.chord)})),
      method: 'Minimum circular pitch-class distance across all triad permutations, including implied loop closure. This theory calculation ignores chord voicing, octave and slash bass. Roman numerals label root and quality; a slash gives the supplied bass scale degree.'},
    pitch: {source: 'predominant pitch in mix', ...pitchMetrics(report.melody.notes, tonic)},
    groove: {source: 'mix onsets; instrument unspecified', ...groove(report.rhythm.onsets, report.musicalTime), bassAndDrums},
    arrangement: {contrasts, repeatContrasts, method: 'Compare RMS, low-frequency share, stereo side level and side-to-mid ratio, onset density and pitch register in matched passages. Side level is RMS of (L−R)/2.'},
    stems: stemLayers,
  };
}
