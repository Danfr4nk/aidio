const timeLabel = seconds => seconds.toFixed(2) + ' s';
const signed = value => (value > 0 ? '+' : '') + value.toFixed(1);

function patternLabel(grid) {
  if (grid.status !== 'estimated') return 'beat grid unresolved';
  const pattern = grid.patterns[0];
  const exact = pattern?.bars.length >= 2 ? ' · common sixteenth slots ' + pattern.slots.join(', ')
    + ' in ' + pattern.bars.length + ' bars' : '';
  return Math.round(grid.offbeatShare * 100) + '% off-beat onsets' + exact;
}

export function describeElements(elements, time = null, sourceFilter = null) {
  const nearby = seconds => time === null || Math.abs(seconds - time) <= 7;
  const sections = [];
  for (const source of elements.sources.filter(source => !sourceFilter || source === sourceFilter)) {
    const lines = [];
    const localNotes = source.pitched.filter(note => time === null
      || (note.startSeconds <= time + 7 && note.endSeconds >= time - 7));
    const localHits = source.hits.filter(hit => nearby(hit.seconds));
    const pitch = source.pitchGroups.slice(0, 3);
    if (time === null && pitch.length) lines.push('Pitched timbres: ' + pitch.map(group =>
      group.label + ' for ' + group.seconds.toFixed(1) + ' s of tracked notes; example ' + timeLabel(group.examples[0])).join(' · ') + '.');
    if (localNotes.length) {
      const held = localNotes.filter(note => note.articulation === 'held note').length;
      const brief = localNotes.filter(note => note.articulation === 'short note').length;
      const lowest = localNotes.reduce((a, b) => b.midi < a.midi ? b : a);
      const highest = localNotes.reduce((a, b) => b.midi > a.midi ? b : a);
      lines.push('Pitch register ' + lowest.note + '–' + highest.note + ' · ' + held + ' held notes and ' + brief + ' short notes among '
        + localNotes.length + ' tracked events.');
    }
    if (localNotes.length) {
      const notes = localNotes.slice(0, 12);
      const selected = time === null ? notes : notes.slice(0, 8);
      lines.push('Played pitches (candidate): ' + selected.map(note => note.note + ' at ' + timeLabel(note.startSeconds)
        + ' (' + note.durationSeconds.toFixed(2) + ' s, ' + (note.harmonicProfile?.candidateFamily ?? note.harmonicProfile?.observation ?? 'unclassified timbre')
        + (note.activeChord ? ', over ' + note.activeChord : '') + ')').join(' · ') + '.');
      if (time === null) lines.push('Pitched rhythm: ' + patternLabel(source.pitchRhythm) + '.');
    }
    if (source.syncopatedHolds?.length) {
      const holds = source.syncopatedHolds.filter(hold => nearby(hold.seconds));
      if (holds.length) lines.push('Off-beat notes held across a beat: ' + holds.slice(0, 5).map(item =>
        item.note + ' at ' + timeLabel(item.seconds) + ' across ' + timeLabel(item.heldAcrossSeconds)).join(' · ') + '.');
    }
    const modulation = localNotes.flatMap(note => Object.entries(note.modulation).flatMap(([name, result]) => result ? [{note, name, result}] : []))
      .sort((a, b) => b.result.periodicity - a.result.periodicity);
    for (const {note, name, result} of modulation.slice(0, 4)) {
      const unit = name === 'pitch' ? 'cents' : name === 'amplitude' ? 'dB' : 'Hz';
      lines.push('Periodic ' + name + ' movement on ' + note.note + ' at ' + timeLabel(note.startSeconds)
        + ': about ' + result.rateHz + ' Hz, ' + result.excursion + ' ' + unit + ' central range.');
    }

    for (const group of source.drums) {
      const hits = localHits.filter(hit => hit.candidates.includes(group.label));
      if (!hits.length) continue;
      const amount = time === null ? ' · ' + patternLabel(group.grid) : '';
      const examples = hits.slice(0, 4).map(hit => timeLabel(hit.seconds)).join(', ');
      lines.push(group.label + ': ' + hits.length + ' candidate attacks · ' + group.audioDescription + ' · median centroid '
        + group.medianCentroidHz + ' Hz' + (group.medianDecay20Ms === null ? '' : ' · median 20 dB decay '
        + group.medianDecay20Ms + ' ms') + amount + ' · examples ' + examples + '.');
      const accents = group.accents.filter(hit => nearby(hit.seconds));
      if (accents.length) lines.push('Attacks above their family median: ' + accents.slice(0, 4).map(hit =>
        timeLabel(hit.seconds) + ' (' + signed(hit.aboveMedianDb) + ' dB)').join(', ') + '.');
    }
    if (time === null) {
      const changes = [];
      for (let i = 1; i < source.regions.length; i++) {
        const a = source.regions[i - 1], b = source.regions[i];
        for (const [label, count] of Object.entries(b.transientCounts)) {
          if (label === 'unclassified transient') continue;
          const before = a.transientCounts[label] / Math.max(.01, a.endSeconds - a.startSeconds);
          const after = count / Math.max(.01, b.endSeconds - b.startSeconds);
          const difference = after - before;
          if (Math.abs(difference) < .7 || Math.max(before, after) < 1.7 * Math.min(before, after)) continue;
          changes.push({seconds: b.startSeconds, label, before, after, difference});
        }
      }
      changes.sort((a, b) => Math.abs(b.difference) - Math.abs(a.difference));
      for (const change of changes.slice(0, 4)) lines.push('Pattern change at ' + timeLabel(change.seconds) + ': '
        + change.label + ' density ' + change.before.toFixed(1) + ' → ' + change.after.toFixed(1) + ' /s.');
    }
    sections.push({title: source.role === 'mix' ? 'Full mix · candidate elements' : source.role + ' stem · ' + source.fileName,
      lines: lines.length ? lines : ['No clearly measurable element in this view.']});
  }
  if (!sourceFilter || sourceFilter.role === 'mix') {
    const lines = [];
    for (const cue of elements.production) {
      if (cue.type === 'kick-aligned level ducking') {
        if (time === null || cue.examples.some(item => nearby(item.seconds))) lines.push(cue.stemRole + ' stem dips by '
          + cue.medianDipDb + ' dB around ' + cue.matchedHits + ' of ' + cue.measuredHits + ' measured kick-like attacks, then recovers '
          + cue.medianRecoveryDb + ' dB. ' + cue.interpretation);
      } else if (cue.type === 'stereo side energy') {
        const regions = cue.regions.filter(row => row.sideToMidDb !== null && nearby(row.seconds))
          .sort((a, b) => b.sideToMidDb - a.sideToMidDb);
        if (regions.length) {
          const high = regions[0], low = regions.at(-1);
          lines.push('Stereo side-to-mid level ' + low.sideToMidDb.toFixed(1) + ' dB near ' + timeLabel(low.seconds)
            + ' to ' + high.sideToMidDb.toFixed(1) + ' dB near ' + timeLabel(high.seconds) + '.');
        }
      } else if (['spectral brightening', 'spectral darkening'].includes(cue.type)) {
        if (nearby(cue.seconds) || (time !== null && time >= cue.seconds && time <= cue.endSeconds)) {
          lines.push(cue.type + ' from ' + timeLabel(cue.seconds) + ' to ' + timeLabel(cue.endSeconds)
            + ' · centroid ' + cue.beforeCentroidHz + ' → ' + cue.afterCentroidHz + ' Hz. ' + cue.interpretation);
        }
      } else if (nearby(cue.seconds)) {
        const band = cue.bandChanges[0];
        if (band) lines.push(cue.type + ' at ' + timeLabel(cue.seconds) + ' · ' + band.bandHz.join('–') + ' Hz '
          + signed(band.changeDb) + ' dB' + (band.heldDb === null ? '' : ', ' + signed(band.heldDb) + ' dB held') + '.');
      }
    }
    if (lines.length) sections.push({title: 'Production cues', lines});
  }
  return sections;
}

export function elementsMarkdown(elements, time = null) {
  const sections = describeElements(elements, time);
  const grid = elements.rhythmReference;
  return ['# Element Identifier', '',
    grid.status === 'estimated' ? 'Rhythm reference · ' + grid.bpm + ' BPM (' + grid.source + '), first beat '
      + timeLabel(grid.firstBeatOffsetSeconds) + '.' : 'Rhythm reference unresolved. Onsets remain available in seconds.',
    '', ...sections.flatMap(section => ['## ' + section.title, '', ...section.lines.map(line => '- ' + line), '']),
    '## Methods and interpretation', '', ...elements.methods.map(method => '- ' + method), ''].join('\n');
}
