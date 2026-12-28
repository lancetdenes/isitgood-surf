import { parseCoastlineBinary } from '../data/scripts/lib/coastline-binary.js';
import { packRings, prepareRings } from './world-geometry.js';

// One transferable buffer avoids cloning 150,000 individual polygons.
self.onmessage = ({ data }) => {
  const rings = packRings(prepareRings(parseCoastlineBinary(data)));
  self.postMessage(rings, [rings.buffer]);
};
