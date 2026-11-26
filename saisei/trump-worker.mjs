import { compareFirepower } from './trump.mjs';

self.onmessage = ({ data: state }) => {
  try {
    self.postMessage({ rows: compareFirepower(state) });
  } catch (error) {
    self.postMessage({ error: error.message });
  }
};
