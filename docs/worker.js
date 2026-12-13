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
      self.postMessage({stem: analyzeStem(data.channels, data.rate, data.role)});
      return;
    }
    const {report, map} = analyze(data.channels, data.rate, fraction => self.postMessage({fraction: fraction * .85}), true);
    report.bandTimeline = measureBandTimeline(data.channels, data.rate, fraction => self.postMessage({fraction: .85 + fraction * .15}));
    report.punchTimeline = measurePunch(data.channels, data.rate);
    report.transitionProfiles = profileTransitions(report);
    self.postMessage({report, map}, [map.minMax.buffer, map.spectrum.buffer]);
  } catch (error) {
    self.postMessage({error: error.message});
  }
};
