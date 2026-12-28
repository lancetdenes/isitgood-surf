import { parseCoastlineBinary } from '../data/scripts/lib/coastline-binary.js';
import { computeAdaptiveBearing, normLon180 } from './coastline-shared.js';
import { haversineKm } from './spot-snap.js';
import { latitude, mercator, packRings, prepareRings } from './world-geometry.js';

// Reuse the projected lines drawn on the map. A continent can have >100,000
// vertices, so index small runs of segments instead of entire polygons.
export function indexShore(rings) {
  const blocks = [];
  for (let k = 0; k < rings.length; ) {
    const first = k + 6,
      last = first + rings[k] - 2;
    k = last + 2;
    let area = 0;
    for (let i = first; i < last; i += 2) {
      area += (rings[i] - rings[i + 2]) * (rings[i + 1] + rings[i + 3]);
    }
    area += (rings[last] - rings[first]) * (rings[last + 1] + rings[first + 1]);
    // GSHHG ocean-facing land rings run counterclockwise. Lake boundaries
    // have the reverse winding. Collapsed rings have no usable orientation.
    if (area <= 0) continue;
    for (let start = first; start < last; start += 128) {
      const end = Math.min(start + 128, last);
      let west = Infinity,
        east = -Infinity,
        south = Infinity,
        north = -Infinity;
      for (let i = start; i <= end; i += 2) {
        west = Math.min(west, rings[i]);
        east = Math.max(east, rings[i]);
        south = Math.min(south, rings[i + 1]);
        north = Math.max(north, rings[i + 1]);
      }
      blocks.push(west, east, south, north, start, end, first, last);
    }
  }
  return { rings, blocks: new Float32Array(blocks) };
}

// Project onto the actual shore between vertices. Expand the search until
// the great-circle disk covers the winning distance, including ocean clicks.
export function nearestShore({ rings, blocks }, la, ln) {
  const rad = Math.PI / 180;
  const y = mercator(la);
  let best;
  for (const radius of [0.1, 1, 8, 32, 180]) {
    const south = mercator(la - radius),
      north = mercator(la + radius);
    const dx =
      Math.abs(la) + radius >= 90 ? 180 : Math.asin(Math.sin(radius * rad) / Math.cos(la * rad)) / rad;
    for (let k = 0; k < blocks.length; k += 8) {
      if (blocks[k + 2] > north || blocks[k + 3] < south) continue;
      const middle = (blocks[k] + blocks[k + 1]) / 2;
      const x = ln + 360 * Math.round((middle - ln) / 360);
      if (blocks[k] > x + dx || blocks[k + 1] < x - dx) continue;
      for (let i = blocks[k + 4]; i < blocks[k + 5]; i += 2) {
        const ax = rings[i],
          ay = rings[i + 1],
          bx = rings[i + 2],
          by = rings[i + 3];
        if (
          Math.min(ax, bx) > x + dx ||
          Math.max(ax, bx) < x - dx ||
          Math.min(ay, by) > north ||
          Math.max(ay, by) < south
        )
          continue;
        const u = bx - ax,
          v = by - ay,
          length2 = u * u + v * v;
        if (!length2) continue;
        const t = Math.max(0, Math.min(1, ((x - ax) * u + (y - ay) * v) / length2));
        const lon = normLon180(ax + t * u),
          lat = latitude(ay + t * v);
        const km = haversineKm(la, ln, lat, lon);
        if (!best || km < best.km)
          best = { la: lat, ln: lon, km, i, first: blocks[k + 6], last: blocks[k + 7] };
      }
    }
    if (best && best.km <= radius * rad * 6371) break;
  }
  if (!best) return null;
  const vertex = (_, n) => {
    const i = best.first + 2 * n;
    if (i < best.first || i > best.last) return null;
    return [normLon180(rings[i]), latitude(rings[i + 1])];
  };
  const along = computeAdaptiveBearing(vertex, 0, (best.i - best.first) / 2);
  return { la: best.la, ln: best.ln, km: best.km, o: (along + 270) % 360 };
}

export function decodeShore(buffer) {
  return indexShore(packRings(prepareRings(parseCoastlineBinary(buffer))));
}

// One download and one worker for both the detailed map and the click index.
let pending;
async function load() {
  const response = await fetch('assets/coastline-hires.bin', { signal: AbortSignal.timeout?.(16000) });
  if (!response.ok) throw Error('Coastline unavailable');
  const bytes = await response.arrayBuffer();
  if (typeof Worker !== 'function') return decodeShore(bytes);
  const worker = new Worker(new URL('./world-coast-worker.js', import.meta.url), { type: 'module' });
  try {
    return await new Promise((resolve, reject) => {
      worker.onmessage = (e) => resolve(e.data);
      worker.onerror = reject;
      worker.postMessage(bytes, [bytes]);
    });
  } finally {
    worker.terminate();
  }
}
export function loadShore() {
  return (pending ??= load().catch((error) => {
    pending = null;
    throw error;
  }));
}
