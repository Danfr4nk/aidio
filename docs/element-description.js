import {coverageLines, familyLabel, HAT, UNKNOWN} from './element-timeline.js';

const timeLabel = seconds => seconds.toFixed(2) + ' s';
const signed = value => (value > 0 ? '+' : '') + value.toFixed(1);

function patternLabel(grid) {
  if (grid.status !== 'estimated') return 'grid uncertain · beat statistics unavailable';
  const pattern = grid.patterns[0];
  const exact = pattern?.bars.length >= 2 ? ' · common sixteenth slots ' + pattern.slots.join(', ')
    + ' in ' + pattern.bars.length + ' bars' : '';
  return Math.round(grid.offbeatShare * 100) + '% off-beat onsets'
    + (grid.sanityStatus === 'kick-aligned' ? '' : ' (grid uncertain)') + exact;
}

export function describeElements(elements, time = null, sourceFilter = null) {
  const nearby = seconds => time === null || Math.abs(seconds - time) <= 7;
  const sections = [];
  for (const source of elements.sources.filter(source => !sourceFilter || source === sourceFilter)) {
    const lines = [];
    const localNotes = source.pitched.filter(note => time === null
      || (note.startSeconds <= time + 7 && note.endSeconds >= time - 7));
    const localHits = source.hits.filter(hit => nearby(hit.seconds));
    const pitch = source.pitchGroups.filter(group => group.noteCount >= 3 && group.seconds >= 1).slice(0, 3);
    if (time === null && pitch.length) lines.push('Pitched timbres: ' + pitch.map(group =>
      group.label + ' for ' + group.seconds.toFixed(1) + ' s across ' + group.noteCount + ' tracked notes; example ' + timeLabel(group.examples[0])).join(' · ') + '.');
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

    for (const group of source.drums.filter(group => group.label !== UNKNOWN)) {
      const hits = localHits.filter(hit => hit.candidates.includes(group.label));
      if (!hits.length) continue;
      const amount = time === null ? ' · ' + patternLabel(group.grid) : '';
      const examples = hits.slice(0, 4).map(hit => timeLabel(hit.seconds)).join(', ');
      lines.push(group.displayLabel + ' · ' + Math.round(group.confidence * 100) + '% confidence: ' + hits.length + ' candidate attacks · ' + group.audioDescription + ' · median centroid '
        + group.medianCentroidHz + ' Hz' + (group.medianDecay20Ms === null ? '' : ' · median 20 dB decay '
        + group.medianDecay20Ms + ' ms') + amount + ' · examples ' + examples + '.');
      const accents = group.accents.filter(hit => nearby(hit.seconds));
      if (accents.length) lines.push('Attacks above their family median: ' + accents.slice(0, 4).map(hit =>
        timeLabel(hit.seconds) + ' (' + signed(hit.aboveMedianDb) + ' dB)').join(', ') + '.');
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

export function gridSanityLine(source) {
  const grid = source.gridSanity;
  if (grid.gridOffsetAppliedSeconds === null) return 'Kick alignment · grid uncertain; no usable kick/beat reference.';
  const kick = source.drums.find(group => group.label === 'kick-like thump');
  return 'Kick alignment · offset +' + grid.gridOffsetAppliedSeconds.toFixed(3) + ' s, '
    + (grid.kickOnBeatShare * 100).toFixed(1) + '% on-beat across ' + grid.kickAttackCount + ' kick-like candidates' + (kick?.confidence < .5 ? ' (weak candidate family)' : '')
    + (grid.status === 'grid uncertain' ? ' (grid uncertain).' : ' (kick-aligned; bar downbeat assumed).');
}

export function arrangementLines(elements, time = null, limit = 8) {
  const boundaries = elements.sectionBoundaries
    .filter(row => time === null || Math.abs(row.seconds - time) <= 7)
    .filter(row => row.classification.type !== 'transition' || row.elementEvidence.some(item => item.family !== UNKNOWN));
  const priority = {stop_and_slam: 4, drop: 3, breakdown: 2, return: 2, transition: 1};
  const impact = row => Math.max(0, ...row.elementEvidence.filter(item => item.family !== UNKNOWN)
    .map(item => Math.abs(item.densityAfter - item.densityBefore)));
  const featured = [...boundaries].sort((a, b) => priority[b.classification.type] - priority[a.classification.type]
    || impact(b) - impact(a)).slice(0, limit).sort((a, b) => a.seconds - b.seconds);
  return featured.map(row => {
    const selected = row.elementEvidence.filter(evidence => evidence.family !== UNKNOWN)
      .sort((a, b) => Math.abs(b.densityAfter - b.densityBefore) - Math.abs(a.densityAfter - a.densityBefore)).slice(0, 3);
    return timeLabel(row.seconds) + ' · ' + row.classification.type.replaceAll('_', '-') + ' · S' + row.sectionBefore + ' → S' + row.sectionAfter
      + (selected.length ? ' · ' + selected.map(evidence => evidence.label + ' ' + evidence.densityBefore.toFixed(1)
        + ' → ' + evidence.densityAfter.toFixed(1) + '/s').join('; ') : '') + '.';
  });
}

export function comparisonLines(elements) {
  return elements.comparison.flatMap(comparison => {
    const lines = [comparison.mainTrack + ' vs ' + comparison.referenceTrack + ' · ' + comparison.matchingMethod + '.'];
    for (const family of comparison.families) {
      let name = family.family;
      const weak = [];
      if (family.mainConfidence !== null && family.mainConfidence < .5) weak.push('main');
      if (family.referenceConfidence !== null && family.referenceConfidence < .5) weak.push('reference');
      if (weak.length) name += ' (weak candidate in ' + weak.join(' and ') + ')';
      const strongest = [...family.matchedSections].sort((a, b) => Math.abs(b.densityDifferencePerSecond) - Math.abs(a.densityDifferencePerSecond))[0];
      const shifts = family.centroidShiftHz === null ? '' : ' · centroid Δ ' + signed(family.centroidShiftHz) + ' Hz';
      lines.push(name + ' · ' + family.presence + ' · ' + family.mainDensity.toFixed(1) + ' → ' + family.referenceDensity.toFixed(1)
        + '/s' + shifts + (strongest ? ' · S' + strongest.mainSectionId + '/S' + strongest.referenceSectionId + ': '
          + strongest.mainDensity.toFixed(1) + ' → ' + strongest.referenceDensity.toFixed(1) + '/s' : '') + '.');
      const describe = changes => changes.map(change => change.change + ' at ' + timeLabel(change.seconds)
        + ' (' + change.densityBefore.toFixed(1) + ' → ' + change.densityAfter.toFixed(1) + '/s)').join(', ');
      const boundaryChanges = changes => changes.filter(change => ['entry', 'exit'].includes(change.change));
      const keyChanges = changes => family.family === HAT ? boundaryChanges(changes).concat(
        changes.filter(change => !['entry', 'exit'].includes(change.change))) : boundaryChanges(changes).slice(0, 2);
      const a = keyChanges(family.mainChanges), b = keyChanges(family.referenceChanges);
      if (a.length) lines.push(name + ' in main · ' + describe(a) + '.');
      if (b.length) lines.push(name + ' in reference · ' + describe(b) + '.');
    }
    return lines;
  });
}

export function elementsMarkdown(elements, time = null) {
  const sections = describeElements(elements, time);
  const grid = elements.rhythmReference;
  const headings = ['Element / confidence', ...elements.sections.map(section => 'S' + section.id)];
  const table = [
    '| ' + headings.join(' | ') + ' |',
    '| ' + headings.map(() => '---').join(' | ') + ' |',
    ...elements.elements.map(family => '| ' + familyLabel(family) + ' · ' + (family.confidence * 100).toFixed(0) + '% | '
      + family.sections.map(row => row.attackCount ? row.densityPerSecond.toFixed(1) : '·').join(' | ') + ' |'),
  ];
  return ['# Element Identifier', '', '## Element coverage', '', ...coverageLines(elements.coverage).map(line => '- ' + line), '',
    '## Element timeline', '', 'Attacks per second by detected section.', '', ...table, '',
    elements.sections.map(section => 'S' + section.id + ' ' + timeLabel(section.startSeconds)).join(' · '), '',
    ...(elements.dropPhrases?.length ? ['## What the bass does in the drops', '',
      ...dropPhraseLines(elements, time).map(line => '- ' + line), ''] : []),
    '## Boundary evidence', '', ...arrangementLines(elements, time, Infinity).map(line => '- ' + line), '',
    ...(elements.comparison.length ? ['## Element comparison', '', ...comparisonLines(elements).map(line => '- ' + line), ''] : []),
    ...sections.flatMap(section => ['## ' + section.title, '', ...section.lines.map(line => '- ' + line), '']),
    '## Methods and interpretation', '',
    grid.status === 'estimated' ? 'Rhythm reference · ' + grid.bpm + ' BPM (' + grid.source + '), first beat '
      + timeLabel(grid.firstBeatOffsetSeconds) + '.' : 'Rhythm reference unresolved. Onsets remain available in seconds.',
    ...elements.sources.map(source => '- ' + source.role + ': ' + gridSanityLine(source)), '',
    ...elements.methods.map(method => '- ' + method), ''].join('\n');
}

export function dropPhraseLines(elements, time = null) {
  return (elements.dropPhrases ?? []).flatMap(drop => {
    if (time !== null && (time < drop.startSeconds - 7 || time > drop.endSeconds + 7)) return [];
    const wobble = drop.strongestWobble;
    const pattern = drop.callAndResponse;
    const lines = [];
    if (wobble) {
      lines.push('Drop ' + timeLabel(drop.startSeconds) + ' · wobble-bass candidate around '
        + wobble.startSeconds.toFixed(2) + '–' + timeLabel(wobble.endSeconds) + '. Bass body opens and closes against the sub about '
        + wobble.bodyToSub.rateHz + ' times/s (' + drop.source + ').');
    }
    if (pattern) {
      const contrast = pattern.contrast;
      const low = contrast.responseSubDifferenceDb;
      const body = contrast.responseBodyDifferenceDb;
      lines.push('Drop ' + timeLabel(drop.startSeconds) + ' · A/B/A/B call-and-response candidate (' + pattern.beatsPerPhrase
        + ' beats per phrase; ' + elements.dropPhraseTiming + '). ' + pattern.phrases.map(phrase =>
          phrase.label + ' ' + phrase.startSeconds.toFixed(2) + '–' + timeLabel(phrase.endSeconds)).join(' · ')
        + '. Response vs. call: ' + signed(low) + ' dB sub, ' + signed(body) + ' dB bass body.');
    }
    return lines.length ? lines : ['Drop ' + timeLabel(drop.startSeconds) + ' · no strong wobble or alternating bass-phrase evidence.'];
  });
}
