// A light overview of the same GSHHG rings used at close range. Keep the
// original vertices near the shore once the user has zoomed in.
import { readFileSync, writeFileSync } from 'node:fs';
import { parseCoastlineBinary } from './lib/coastline-binary.js';
const bytes = readFileSync('public/assets/coastline-hires.bin');
const { offsets, lons, lats, nFeatures } = parseCoastlineBinary(
  bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length),
);
const rings = [];
for (let i = 0; i < nFeatures; i++) {
  const ring = [];
  let a = Infinity,
    b = Infinity;
  for (let j = offsets[i]; j < offsets[i + 1]; j++) {
    const x = Math.round(lons[j] * 100),
      y = Math.round(lats[j] * 100);
    if ((a - x) ** 2 + (b - y) ** 2 < 9 ** 2) continue;
    ring.push(x, y);
    a = x;
    b = y;
  }
  if (ring.length >= 6) rings.push(ring);
}
writeFileSync('public/assets/world-coast.json', JSON.stringify(rings) + '\n');
