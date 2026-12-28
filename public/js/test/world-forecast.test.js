import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FORECAST_HOURS } from '../hours.js';
import { hourly, mixConditions, mixFlow, hoursAt } from '../hourly.js';
import { bestDay, rateFrame, localZone } from '../day-ratings.js';
import { daysFor } from '../outlook-data.js';
import { viewport, prepareRings, flowAt } from '../world-geometry.js';

const spot = { la: 40.58, ln: -73.81, o: 0 };
test('hourly forecast keeps all 85 native points and handles both cadences', () => {
  const rows = FORECAST_HOURS.map((h) => [h + 1, 10, 180, 6, 5]);
  const result = hourly(rows);
  assert.equal(result.length, 337);
  for (const [k, hour] of FORECAST_HOURS.entries()) assert.deepEqual(result[hour], rows[k]);
  assert.equal(result[1][0], 2);
  assert.equal(result[171][0], 172);
  const times = hoursAt(new Date('2026-12-28T12:00:00Z'), localZone(spot));
  assert.ok(times[171].estimated);
  assert.equal(times[174].estimated, false);
});
test('wave from north across 360, wind as vectors and missing swell', () => {
  const r = mixConditions([2, 8, 350, 10, 0], [4, 10, 10, 10, 180], 0.5);
  assert.ok(r[3] < 1e-6);
  assert.equal(r[2], 0);
  assert.equal(mixConditions([0, 0, 0, 1, 0], [4, 10, 10, 10, 180], 0.5)[0], 0);
  const flow = mixFlow([1, 0, 3, 8], [-1, 0, 4, 12], 0.5, true);
  assert.equal(flow[2], 3.5);
  assert.equal(flow[3], 10);
  assert.equal(mixFlow([1, 0, 3, 8], [-1, 0, 3, 12], 0.5, false)[2], 0);
});
test('one peak hour wins, each local period uses its own conditions and night is eligible', () => {
  const times = hoursAt(new Date('2026-12-28T05:00:00Z'), localZone(spot));
  const day = daysFor(times)[0];
  const rows = times.map(() => [2, 6, 180, 14, 180]);
  for (const i of [8, 13, 17, 23]) rows[i] = [i / 2, 12, 180, 4, 0];
  const d = bestDay(rows, times, day, spot);
  assert.deepEqual(
    d.slots.map((s) => s.i),
    [8, 13, 17],
  );
  assert.equal(d.i, 23);
  assert.equal(d.best.frame.score, Math.max(...d.frames.map((h) => h.frame.score)));
  assert.equal(bestDay(rows, times, day, { ...spot, o: null }).best, null);
  assert.equal(rateFrame([0, 0, 0, 0, 0], 0), null);
});
test('daily windows follow local dates across DST and the international date line', () => {
  const t = new Date('2026-03-08T05:00:00Z');
  assert.equal(daysFor(hoursAt(t, localZone(spot)))[0].last, 22);
  const hawaii = hoursAt(t, localZone({ la: 21.66, ln: -158.05 }));
  assert.equal(hawaii[0].date, 'Mar 7');
  const nz = hoursAt(t, localZone({ la: -37.8, ln: 174.8 }));
  assert.equal(nz[0].date, 'Mar 8');
});
test('world projects across the dateline and keeps wrapped coastlines continuous', () => {
  const v = viewport(1000, 500, 179, 53, 12);
  const xy = v.project(-179, 52.5);
  assert.ok(Math.abs(xy[0] - 500) < 70);
  const [lon, lat] = v.unproject(...xy);
  assert.ok(Math.abs(lon + 179) < 1e-6 && Math.abs(lat - 52.5) < 1e-6);
  const [ring] = prepareRings([[17900, -100, -17900, -100, -17900, 100, 17900, -100]]);
  assert.equal(ring.right - ring.left, 2);
  assert.deepEqual(flowAt({ interpolate: () => [0, 10] }, 0, 1, 0).slice(0, 2), [0, -1]);
});
