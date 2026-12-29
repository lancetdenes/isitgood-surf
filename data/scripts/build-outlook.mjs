// Build the small homepage downloads from exactly the grids served on the
// world map. Keep only one wind/swell pair in memory at a time.
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { basename, join } from 'node:path';
import { parseBinary } from '../../public/js/grid.js';
import { FORECAST_HOURS, baseHours, extendedHours } from '../../public/js/hours.js';
import { interpolateSwellMasked, rankNow, rankPeak } from '../../public/js/pumping.js';

const [dir, output = dir] = process.argv.slice(2);
if (!dir) throw Error('Usage: node data/scripts/build-outlook.mjs <run directory> [output]');
const readSpots = name => JSON.parse(readFileSync(new URL('../../public/data/' + name + '.json', import.meta.url)));
const groups = [
  readSpots('named-spots'),
  readSpots('coast-points').map(({ n, c, la, ln, o }) => ({ n, r: c, la, ln, o })),
];

function load(hour) {
  function grid(kind) {
    const file = kind + '_f' + String(hour).padStart(3, '0') + '.bin';
    const bytes = readFileSync(join(dir, file));
    return parseBinary(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length));
  }
  return { wind: grid('wind'), swell: grid('swell') };
}

// The Bight viewport uses 0.25 degree samples, north to south. The five
// values per sample are u/v (cm/s), height (cm), bearing (deg), period (ds).
const west = -75, north = 42, cols = 19, rows = 12;
const cells = Array.from({ length: rows * cols }, () => []);
function collectBight({ wind, swell }) {
  for (const grid of [wind, swell]) {
    if (basename(dir) !== 'demo' && (grid.dx !== .25 || grid.dy !== .25)) throw Error('Expected quarter-degree GFS');
  }
  cells.forEach((series, i) => {
    const lon = west + (i % cols) / 4, lat = north - Math.floor(i / cols) / 4;
    const [u, v] = wind.interpolate(lon, lat);
    const [h, d, p] = swell.interpolate(lon, lat);
    series.push([u * 100, v * 100, h * 100, d, p * 10].map(Math.round));
  });
}

const ids = new Map();
function identify(spot) {
  if (!ids.has(spot)) ids.set(spot, ids.size);
  return ids.get(spot);
}
const rankings = [[], []];
const core = baseHours();
for (const h of core) {
  const pair = load(h);
  collectBight(pair);
  groups.forEach((spots, i) => {
    rankings[i].push(rankNow(spots, pair.wind, pair.swell).map(({ spot }) => identify(spot)));
  });
}
for (const hours of [core, extendedHours()]) {
  for (const [i, spots] of groups.entries()) {
    const peaks = await rankPeak(spots, load, hours);
    rankings[i].push(peaks.map(({ spot, peakHour }) => [identify(spot), FORECAST_HOURS.indexOf(peakHour)]));
  }
}
if (rankings.some(group => group.some(list => !list.length))) throw Error('Empty surf rankings');

// Only ship time series for spots that appear in at least one top 100.
// This makes every detail view available without another network request.
const spots = [...ids.keys()];
const names = spots.map(s => [s.n, s.r, s.la, s.ln, s.o]);
const series = spots.map(() => []);
const compass = deg => Math.round((deg + 360) / 22.5) % 16;
for (const hour of FORECAST_HOURS) {
  const { wind, swell } = load(hour);
  spots.forEach(({ ln, la }, i) => {
    const [u, v] = wind.interpolate(ln, la);
    const sea = interpolateSwellMasked(swell, ln, la);
    series[i].push([
      Math.round((sea?.height ?? 0) * 32.8084), Math.round(sea?.period ?? 0),
      compass(sea?.direction ?? 0), Math.round(Math.hypot(u, v) * 2.23694),
      compass(Math.atan2(-u, -v) * 180 / Math.PI),
    ]);
  });
}
mkdirSync(output, { recursive: true });
function save(file, data) {
  const json = JSON.stringify(data, (key, value) => {
    if (value == null || (typeof value === 'number' && !Number.isFinite(value))) {
      throw Error('Invalid data in ' + file);
    }
    return value;
  });
  writeFileSync(join(output, file), json);
  console.log(file, json.length, 'bytes');
}
save('bight.json', { west, north, cols, rows, hours: core, cells });
save('rankings.json', { ratingVersion: 2, hours: FORECAST_HOURS, names, rows: rankings, series });
