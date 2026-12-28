import { decodeShore } from './shore-snap.js';

self.onmessage = ({ data }) => {
  const shore = decodeShore(data);
  self.postMessage(shore, [shore.rings.buffer, shore.blocks.buffer]);
};
