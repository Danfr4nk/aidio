import {dropRanges, measureBassMotion} from './drop-phrases.js';
import {elementTimeline} from './element-timeline.js';
import {identifyElements} from './elements.js';
import {measurePunch, profileTransitions} from './production.js';
import {measureBandTimeline} from './band-timeline.js';
import {analyzeStem} from './stem.js';
import {analyze} from './analysis.js';

self.onmessage = ({data}) => {
  try {
    if (data.bandComparison) {
      const bandTimeline = measureBandTimeline(data.channels, data.rate);
      const report = analyze(data.channels, data.rate);
      const elements = identifyElements(data.channels, data.rate, {notes: report.melody.notes, onsets: report.rhythm.onsets});
      const timeline = elementTimeline(elements.hits, elements.pitched, report.sections);
      self.postMessage({bandTimeline, elementTimeline: timeline});
      return;
    }
    if (data.role) {
      const stem = analyzeStem(data.channels, data.rate, data.role);
      stem.elementMeasurements = identifyElements(data.channels, data.rate, stem);
      if (data.role === 'bass' && data.dropRanges?.length) stem.bassMotion = measureBassMotion(data.channels, data.rate, data.dropRanges);
      self.postMessage({stem});
      return;
    }
    const {report, map} = analyze(data.channels, data.rate, fraction => self.postMessage({fraction: fraction * .78}), true);
    report.bandTimeline = measureBandTimeline(data.channels, data.rate, fraction => self.postMessage({fraction: .78 + fraction * .16}));
    report.punchTimeline = measurePunch(data.channels, data.rate);
    report.transitionProfiles = profileTransitions(report);
    self.postMessage({fraction: .95});
    report.elementMeasurements = identifyElements(data.channels, data.rate, {
      notes: report.melody.notes, onsets: report.rhythm.onsets,
    });
    report.dropBassMotion = measureBassMotion(data.channels, data.rate, dropRanges(report));
    self.postMessage({report, map}, [map.minMax.buffer, map.spectrum.buffer, map.lab.buffer, map.volume.buffer]);
  } catch (error) {
    self.postMessage({error: error.message});
  }
};
