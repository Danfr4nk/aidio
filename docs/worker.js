import {analyzeStem} from './stem.js';
import {analyze} from './analysis.js';

self.onmessage = ({data}) => {
  try {
    if (data.role) {
      self.postMessage({stem: analyzeStem(data.channels, data.rate, data.role)});
      return;
    }
    const {report, map} = analyze(data.channels, data.rate, fraction => self.postMessage({fraction}), true);
    self.postMessage({report, map}, [map.minMax.buffer, map.spectrum.buffer]);
  } catch (error) {
    self.postMessage({error: error.message});
  }
};
