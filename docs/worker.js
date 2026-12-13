import {identifyElements} from './elements.js';
import {measurePunch, profileTransitions} from './production.js';
import {measureBandTimeline} from './band-timeline.js';
import {analyzeStem} from './stem.js';
import {analyze} from './analysis.js';

self.onmessage = ({data}) => {
  try {
    if (data.bandComparison) {
      self.postMessage({bandTimeline: measureBandTimeline(data.channels, data.rate)});
      return;
    }
    if (data.role) {
      const stem = analyzeStem(data.channels, data.rate, data.role);
      stem.elementMeasurements = identifyElements(data.channels, data.rate, stem);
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
    self.postMessage({report, map}, [map.minMax.buffer, map.spectrum.buffer]);
  } catch (error) {
    self.postMessage({error: error.message});
  }
};
