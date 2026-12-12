import {analyze} from './analysis.js';

self.onmessage = ({data}) => {
  try {
    const report = analyze(data.channels, data.rate, fraction => self.postMessage({fraction}));
    self.postMessage({report});
  } catch (error) {
    self.postMessage({error: error.message});
  }
};
