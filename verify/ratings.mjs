// Compare scores for the same spot, hour and offshore bearing. Usage:
// node verify/ratings.mjs data/gfs/YYYYMMDD_HHz [009 018 027 036]
import fs from 'node:fs';
import { join } from 'node:path';
import KDBush from 'kdbush';
import { loadGridFromFile } from '../data/scripts/lib/grid-loader.js';
import { parseCoastlineBinary } from '../data/scripts/lib/coastline-binary.js';
import { setKDBush, _setHiresData, findNearestCoastHires } from '../public/js/coastline-hires.js';
import { rateFrame } from '../public/js/day-ratings.js';
import { overallRating, rateSwell, rateWind } from '../public/js/ratings.js';
import { rankNow } from '../public/js/pumping.js';

const [folder, ...frames] = process.argv.slice(2);
if (!folder) throw Error('Provide a folder containing wind and swell SRF2 grids');
if (!frames.length) frames.push('009', '018', '027', '036');
const spots = JSON.parse(fs.readFileSync('public/data/named-spots.json'));
const file = fs.readFileSync('public/assets/coastline-hires.bin');
setKDBush(KDBush);
_setHiresData(parseCoastlineBinary(file.buffer.slice(file.byteOffset, file.byteOffset + file.length)));
const load = (kind, h) => loadGridFromFile(join(folder, kind + '_f' + h.padStart(3, '0') + '.bin'));
const reference = load('swell', frames[0]);
const cases = [];
for (const s of spots) {
  const c = findNearestCoastHires(s.la, s.ln, reference);
  if (s.o == null || !c || c.unreliableBearing || c.distance > 5000) continue;
  const gap = Math.abs(((s.o - c.offshoreDir + 540) % 360) - 180);
  if (gap >= 90) s.shoreEstimate = Math.round(c.offshoreDir);
  else delete s.shoreEstimate;
  cases.push({
    name: s.n,
    region: s.r,
    lat: s.la,
    lon: s.ln,
    stored: s.o,
    geometry: Math.round(c.offshoreDir),
    gap: Math.round(gap * 100) / 100,
  });
}
console.log(
  'Bearing cross-check',
  cases.length,
  'within 5 km,',
  cases.filter((c) => c.gap >= 90).length,
  'differ by 90 degrees or more',
);
// Write a review copy only when requested. Preserve each stored wind
// bearing and report the conflicting estimate separately.
if (process.env.SPOT_REVIEW_FILE) {
  fs.writeFileSync(process.env.SPOT_REVIEW_FILE, JSON.stringify(spots, null, 2));
}
if (process.env.BEARING_REVIEW) {
  const csv = cases
    .filter((c) => c.gap >= 90)
    .sort((a, b) => b.gap - a.gap)
    .map((c) =>
      Object.values(c)
        .map((x) => (typeof x === 'string' ? '"' + x.replaceAll('"', '""') + '"' : x))
        .join(','),
    );
  fs.writeFileSync(
    process.env.BEARING_REVIEW,
    'Name,Region,Latitude,Longitude,Stored offshore (deg),Coast estimate (deg),Difference (deg)\n' +
      csv.join('\n') +
      '\n',
  );
}
console.table(
  cases.filter((c) =>
    ['Rockaway Beach', 'Montauk', 'Mavericks', 'Pipeline', 'Hossegor', 'Uluwatu'].includes(c.name),
  ),
);

// Illustrative candidate only. Wind can improve a rideable swell but can't
// turn zero incoming energy into a session. Coefficients are uncalibrated.
function candidate([h, p, d, v, w], off) {
  const swell = rateSwell(h, p, d, (off + 180) % 360).score;
  const wind = rateWind(v, w, off).score;
  const penalty = Math.exp(-Math.max(v - 15, 0) / 27);
  return Math.min(10, swell * (0.38 + 0.083 * wind) * penalty);
}
const examples = [
  [0.4, 10, 180, 0, 0],
  [3, 10, 180, 7, 0],
  [9, 9, 180, 32, 180],
  [4, 12, 180, 5, 0],
  [4, 12, 180, 34, 0],
  [4, 12, 180, 65, 0],
  [2, 6, 180, 5, 0],
  [2, 14, 180, 5, 0],
];
console.table(
  examples.map((r) => ({
    conditions: r.join('/'),
    spot: rateFrame(r, 0).score.toFixed(2),
    candidate: candidate(r, 0).toFixed(2),
  })),
);
const all = [];
for (const h of frames) {
  const rows = rankNow(spots, load('wind', h), load('swell', h));
  for (const { spot, metrics: m, score } of rows) {
    const values = [m.swHeightFt, m.swPeriod, m.swDir, m.windMph, m.windDir];
    const panel = rateFrame(values, spot.o).score;
    all.push({
      h,
      name: spot.n,
      ranking: score,
      panel,
      diff: Math.abs(score - panel),
      candidate: candidate(values, spot.o),
    });
  }
}
const summary = (rows) => ({
  rows: rows.length,
  changedLabel: rows.filter((d) => overallRating(d.ranking).label !== overallRating(d.panel).label).length,
  gap2: rows.filter((d) => d.diff >= 2).length,
  meanGap: rows.reduce((sum, d) => sum + d.diff, 0) / rows.length,
});
console.table([
  ...frames.map((h) => ({ hour: h, ...summary(all.filter((d) => d.h === h)) })),
  { hour: 'all', ...summary(all) },
]);
console.table(all.sort((a, b) => b.diff - a.diff).slice(0, 4));
