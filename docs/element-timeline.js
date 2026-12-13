export const KICK = 'kick-like thump';
export const SNARE = 'snare/clap-like crack';
export const HAT = 'hat/cymbal-like tick';
export const UNKNOWN = 'unclassified transient';
export const PITCHED = 'pitched layer';
export const DRUMS = [KICK, SNARE, HAT];
export const MARGIN_THRESHOLD = .08;
const rr = (value, places = 2) => Number(value.toFixed(places));
const percent = value => Math.round(value * 100) + '%';

export function classificationMargins(lift, shares) {
  const [low, body, mid, upper, air] = lift;
  return {
    [KICK]: Math.min(low - .50, shares[0] - .36),
    [SNARE]: Math.min(body + mid - .50, mid - .18, shares[1] + shares[2] - .34),
    [HAT]: Math.min(upper + air - .52, shares[3] + shares[4] - .23),
  };
}

export function median(values) {
  if (!values.length) return null;
  const ordered = [...values].sort((a, b) => a - b);
  const middle = Math.floor(ordered.length / 2);
  return ordered.length % 2 ? ordered[middle] : (ordered[middle - 1] + ordered[middle]) / 2;
}

export function familyLabel(item) {
  return item.family + (item.confidence < .5 ? ' (weak candidate)' : '');
}

export function checkKickGrid(hits, time) {
  const kicks = hits.filter(hit => hit.candidates.includes(KICK));
  const base = {kickAttackCount: kicks.length, gridOffsetAppliedSeconds: null, kickOnBeatShare: null};
  if (time.status !== 'estimated' || !time.bpm || time.firstBeatOffsetSeconds == null || !kicks.length) {
    return {...base, status: 'unavailable', reference: time};
  }
  const period = 60 / time.bpm;
  let offset = 0, strongest = -1;
  for (let step = 0; step < 4; step++) {
    const shift = period * step / 4;
    const count = kicks.filter(hit => {
      const ticks = Math.round((hit.seconds - time.firstBeatOffsetSeconds - shift) / period * 4);
      return ticks % 4 === 0;
    }).length;
    if (count > strongest) {
      strongest = count;
      offset = shift;
    }
  }
  const share = strongest / kicks.length;
  const status = share < .5 || kicks.length < 8 ? 'grid uncertain' : 'kick-aligned';
  return {...base, status, gridOffsetAppliedSeconds: rr(offset, 6), kickOnBeatShare: rr(share, 4),
    reference: {...time, firstBeatOffsetSeconds: time.firstBeatOffsetSeconds + offset}};
}

function sectionMetrics(events, section) {
  const duration = section.endSeconds - section.startSeconds;
  const count = events.length;
  const centroid = median(events.flatMap(event => event.centroidHz > 0 ? [event.centroidHz] : []));
  const level = median(events.flatMap(event => Number.isFinite(event.levelDbfs) ? [event.levelDbfs] : []));
  return {
    sectionId: section.id, startSeconds: section.startSeconds, endSeconds: section.endSeconds,
    attackCount: count, densityPerSecond: duration > 0 ? rr(count / duration, 4) : 0,
    medianCentroidHz: centroid === null ? null : rr(centroid, 1),
    medianLevelDbfs: level === null ? null : rr(level),
  };
}

export function elementTimeline(hits, pitched, sections) {
  const allSections = sections.map(section => ({id: section.id, startSeconds: section.startSeconds, endSeconds: section.endSeconds}));
  const total = hits.length;
  const unknown = hits.filter(hit => hit.candidates.includes(UNKNOWN)).length;
  const families = [...DRUMS, UNKNOWN, PITCHED];
  const elements = [];
  for (const family of families) {
    const events = family === PITCHED ? pitched.map(note => ({
      seconds: note.startSeconds, endSeconds: note.endSeconds, centroidHz: null, levelDbfs: note.medianLevelDbfs, strong: note.pitchConfidence >= .8,
    })) : hits.filter(hit => hit.candidates.includes(family)).map(hit => ({
      seconds: hit.seconds, centroidHz: hit.centroidHz, levelDbfs: hit.peakBlockRmsDbfs,
      strong: (hit.classificationMargins?.[family] ?? -1) >= MARGIN_THRESHOLD,
    }));
    if (!events.length) continue;
    const level = median(events.flatMap(event => Number.isFinite(event.levelDbfs) ? [event.levelDbfs] : []));
    const centroid = median(events.flatMap(event => event.centroidHz > 0 ? [event.centroidHz] : []));
    let index = 0;
    const rows = allSections.map(section => {
      while (events[index]?.seconds < section.startSeconds) index++;
      const first = index;
      while (events[index]?.seconds < section.endSeconds) index++;
      return sectionMetrics(events.slice(first, index), section);
    });
    elements.push({
      family, attackCount: events.length, shareOfAttacks: rr(events.length / (family === PITCHED ? total + pitched.length : total), 4),
      shareBasis: family === PITCHED ? 'all transient attacks plus pitched onsets' : 'all transient attacks; family labels can overlap',
      firstHeardSeconds: events[0].seconds, lastHeardSeconds: events.at(-1).endSeconds ?? events.at(-1).seconds,
      confidence: rr(events.filter(event => event.strong).length / events.length, 4),
      medianCentroidHz: centroid === null ? null : rr(centroid, 1), medianLevelDbfs: level === null ? null : rr(level),
      sections: rows,
    });
  }
  return {elements, sections: allSections,
    coverage: {
      attackCount: total, classifiedCount: total - unknown, unclassifiedCount: unknown,
      classifiedShare: total ? rr((total - unknown) / total, 4) : null,
      unclassifiedShare: total ? rr(unknown / total, 4) : null,
      candidateFamilyCount: elements.filter(element => element.family !== PITCHED).length,
      classifiedFamilyCount: elements.filter(element => DRUMS.includes(element.family)).length,
      pitchedLayerDetected: pitched.length > 0,
    }};
}

export function coverageLines(coverage) {
  if (!coverage.attackCount) return ['Classified attacks · no measured attacks.', 'Unclassified attacks · no measured attacks.',
    'Detected families · 0' + (coverage.pitchedLayerDetected ? ' + pitched layer.' : '.')];
  const caveat = coverage.unclassifiedShare > .4
    ? ' Full-mix transients can contain layered and pitched sounds. A drum stem raises classification confidence.' : '';
  return [
    'Classified attacks · ' + percent(coverage.classifiedShare) + ' (' + coverage.classifiedCount + '/' + coverage.attackCount + ').',
    'Unclassified attacks · ' + percent(coverage.unclassifiedShare) + ' (' + coverage.unclassifiedCount + '/' + coverage.attackCount + ').' + caveat,
    'Detected families · ' + coverage.candidateFamilyCount + ' transient families including any unclassified group'
      + (coverage.pitchedLayerDetected ? ' + pitched layer.' : '.'),
  ];
}

function centroidDifference(before, after) {
  return before > 0 && after > 0 ? rr(10 * Math.log10(after / before)) : null;
}

function changesAt(elements, before, after, qualifies) {
  return elements.flatMap(element => {
    const a = element.sections[before], b = element.sections[after];
    const from = a.densityPerSecond, to = b.densityPerSecond;
    if (from === to || !qualifies(from, to, element.family)) return [];
    return [{
      family: element.family, confidence: element.confidence, label: familyLabel(element),
      densityBefore: rr(from), densityAfter: rr(to),
      centroidBeforeHz: a.medianCentroidHz, centroidAfterHz: b.medianCentroidHz,
      centroidShiftDb: centroidDifference(a.medianCentroidHz, b.medianCentroidHz),
      change: !from ? 'entry' : !to ? 'exit' : to > from ? 'increase' : 'collapse',
    }];
  });
}

export function sectionBoundaries(timeline) {
  return timeline.sections.slice(1).map((section, i) => ({
    seconds: section.startSeconds, sectionBefore: timeline.sections[i].id, sectionAfter: section.id,
    elementEvidence: changesAt(timeline.elements, i, i + 1, (from, to) =>
      !from || !to || Math.abs(to - from) >= .5 * from),
    patternChanges: changesAt(timeline.elements, i, i + 1, (from, to, family) =>
      DRUMS.includes(family) && Math.abs(to - from) >= .7 && Math.max(from, to) >= 1.7 * Math.min(from, to)),
  }));
}

function lowShare(section) {
  const bands = section?.snappedBandEnergy;
  return bands ? bands[0] + bands[1] : null;
}

export function wireTransitions(report, elementReport) {
  const boundaries = elementReport.sectionBoundaries;
  const existing = new Map(report.transitionProfiles.profiles.map(profile => [profile.seconds, profile]));
  for (const [i, boundary] of boundaries.entries()) {
    const before = report.sections[i], after = report.sections[i + 1];
    const from = lowShare(before), to = lowShare(after);
    const bassCollapse = from !== null && to !== null && from >= .2 && (from - to >= .20 || to <= from * .60);
    const drumCollapses = boundary.elementEvidence.filter(change => DRUMS.includes(change.family)
      && ['exit', 'collapse'].includes(change.change));
    const profile = existing.get(boundary.seconds);
    const recovering = existing.get(before.startSeconds)?.type === 'breakdown' || boundaries[i - 1]?.classification?.type === 'stop_and_slam';
    const type = bassCollapse && drumCollapses.length ? 'stop_and_slam'
      : profile?.type === 'drop' ? 'drop'
        : profile?.type === 'breakdown' ? 'breakdown'
          : recovering && from !== null && to !== null && to - from >= .15 ? 'return' : 'transition';
    const reasons = [];
    if (bassCollapse) reasons.push('Local low-band energy share collapsed.');
    for (const collapse of drumCollapses) reasons.push(collapse.label + ' density fell ' + collapse.densityBefore.toFixed(1)
      + ' → ' + collapse.densityAfter.toFixed(1) + '/s.');
    if (profile) reasons.push('Existing production event: ' + profile.type + '.');
    if (type === 'return') reasons.push('Low-band share recovered after a breakdown or stop-and-slam.');
    boundary.classification = {type, reasons, lowBandBeforeShare: from, lowBandAfterShare: to};
  }
  return boundaries;
}

export function profileElementEvidence(profile, boundaries) {
  const boundary = boundaries.find(row => Math.abs(row.seconds - profile.seconds) < .002);
  return {...profile, elementEvidence: boundary?.elementEvidence ?? [], patternChanges: boundary?.patternChanges ?? [],
    classification: boundary?.classification ?? {type: profile.type, reasons: ['Existing production event.']}};
}

function matchSections(a, b, alignment, durationA, durationB) {
  const pairs = [];
  for (const main of a) {
    const normalized = alignment ? 1 : durationB / (durationA || 1);
    const offset = alignment ? alignment.referenceAnchorSeconds - alignment.mainAnchorSeconds : 0;
    const start = main.startSeconds * normalized + offset, end = main.endSeconds * normalized + offset;
    let best = null;
    for (const reference of b) {
      const overlap = Math.max(0, Math.min(end, reference.endSeconds) - Math.max(start, reference.startSeconds));
      const span = Math.max(end, reference.endSeconds) - Math.min(start, reference.startSeconds);
      const score = span ? overlap / span : 0;
      if (score >= .25 && (!best || score > best.overlapScore)) {
        best = {mainSectionId: main.id, referenceSectionId: reference.id, overlapScore: score,
          mainStartSeconds: main.startSeconds, referenceStartSeconds: reference.startSeconds};
      }
    }
    if (best) pairs.push({...best, overlapScore: rr(best.overlapScore, 3)});
  }
  return pairs;
}

export function compareElements(main, reference, alignment, durationA, durationB) {
  const matches = matchSections(main.sections, reference.sections, alignment, durationA, durationB);
  const families = [...new Set([...main.elements, ...reference.elements].map(element => element.family))];
  const mainBoundaries = sectionBoundaries(main), referenceBoundaries = sectionBoundaries(reference);
  const familyChanges = (family, boundaries) => boundaries.flatMap(boundary =>
    [...boundary.elementEvidence, ...boundary.patternChanges.filter(change =>
      !boundary.elementEvidence.some(evidence => evidence.family === change.family))]
      .filter(evidence => evidence.family === family)
      .map(evidence => ({...evidence, seconds: boundary.seconds, sectionAfter: boundary.sectionAfter})));
  return {
    matchingMethod: alignment ? 'overlap after applying the selected A/B anchors'
      : 'approximate overlap at the same fraction of track duration',
    sectionMatches: matches,
    families: families.map(family => {
      const a = main.elements.find(element => element.family === family), b = reference.elements.find(element => element.family === family);
      const mainDensity = a ? a.attackCount / durationA : 0;
      const referenceDensity = b ? b.attackCount / durationB : 0;
      return {
        family, presence: a && b ? 'both' : a ? 'main only' : 'reference only',
        mainConfidence: a?.confidence ?? null, referenceConfidence: b?.confidence ?? null,
        mainDensity: rr(mainDensity), referenceDensity: rr(referenceDensity),
        densityDifferencePerSecond: rr(referenceDensity - mainDensity),
        centroidShiftHz: a?.medianCentroidHz > 0 && b?.medianCentroidHz > 0 ? rr(b.medianCentroidHz - a.medianCentroidHz, 1) : null,
        centroidShiftDb: centroidDifference(a?.medianCentroidHz, b?.medianCentroidHz),
        matchedSections: matches.map(match => {
          const before = a?.sections.find(row => row.sectionId === match.mainSectionId);
          const after = b?.sections.find(row => row.sectionId === match.referenceSectionId);
          return {...match, mainDensity: rr(before?.densityPerSecond ?? 0), referenceDensity: rr(after?.densityPerSecond ?? 0),
            densityDifferencePerSecond: rr((after?.densityPerSecond ?? 0) - (before?.densityPerSecond ?? 0)),
            centroidShiftDb: centroidDifference(before?.medianCentroidHz, after?.medianCentroidHz)};
        }),
        mainChanges: familyChanges(family, mainBoundaries), referenceChanges: familyChanges(family, referenceBoundaries),
      };
    }),
  };
}

export const elementMethods = [
  'Attack coverage counts each transient once. Transient family shares can overlap. The pitched layer counts tracked note onsets against transient attacks plus pitched onsets, and has no spectral-centroid value. Its level is median note-frame RMS.',
  'Family confidence is the share of attacks clearing every original family rule by at least 0.08 of band or change share. Pitched confidence uses a tracker score of at least 0.80. Unclassified attacks have no qualifying margin. Confidence below 0.50 is a weak candidate.',
  'Element evidence compares full adjacent section densities. A change requires at least 50% relative to the preceding density or an entry/exit. Centroid shift dB means 10 × log10(after Hz / before Hz); it is a frequency ratio, not a sound level.',
  'Stop-and-slam requires a drum-family density collapse on the same boundary as a low-band share collapse (at least 20 percentage points or 40% relative, from an initial share of at least 20%). The classification describes the boundary and draws on candidate evidence.',
  'Kick offsets are tested at 0, ¼, ½ and ¾ of a beat relative to the original grid. Kicks assigned to the nearest on-beat sixteenth slot count as on-beat. Below 50% on-beat, or with fewer than eight kicks, statistics are labeled grid uncertain. A kick-aligned beat phase still leaves the bar downbeat assumed.',
];
