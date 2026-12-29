import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FORECAST_HOURS } from '../hours.js';
import { hourly, mixConditions, mixFlow, hoursAt } from '../hourly.js';
import { bestDay, rateFrame, localZone, displayScore } from '../day-ratings.js';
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

test('a zoomed forecast reuses one bounded crop for both layers and the whole week', async (t) => {
  const { openSync, readSync, closeSync } = await import('node:fs');
  const { loadMapWindow, computeForecast } = await import('../forecast.js');
  const fd = openSync(new URL('../../../data/demo/points.bin', import.meta.url), 'r');
  t.after(() => closeSync(fd));
  let reads = 0,
    bytes = 0;
  t.mock.method(globalThis, 'fetch', async (url, { headers }) => {
    const [, a, b] = headers.Range.match(/^bytes=(\d+)-(\d+)$/);
    const chunk = Buffer.alloc(Number(b) - Number(a) + 1);
    readSync(fd, chunk, 0, chunk.length, Number(a));
    reads++;
    bytes += chunk.length;
    return new Response(chunk, { status: 206 });
  });
  const root = 'https://fixture.invalid/demo';
  for (const x of [-122.4, 0.1, 179.9]) {
    const v = viewport(1080, 548, x, 37.5, 32);
    bytes = 0;
    const crop = await loadMapWindow(root + '/points.bin', v);
    assert.ok(bytes < 1801000);
    assert.ok(crop.covers(v));
    assert.ok(crop.covers(viewport(1080, 548, x, 37.5, 64)));
    assert.ok(!crop.covers(viewport(1080, 548, x, 37.5, 1)));
    for (const px of [0, 540, 1080]) {
      const [lon, lat] = v.unproject(px, 300);
      const point = await computeForecast(lat, lon, root);
      const before = reads;
      for (const i of [0, 7, 56]) {
        const wind = flowAt(crop.grid(i, 0), 0, crop.unwrap(lon), lat);
        const waves = flowAt(crop.grid(i, 1), 1, crop.unwrap(lon), lat);
        assert.ok(Math.abs(wind[2] - point.hours[i].windSpeedMs * 2.23694) < 0.001);
        assert.ok(Math.abs(waves[2] * 0.3048 - point.hours[i].swellHeightM) < 0.001);
      }
      assert.equal(reads, before);
    }
  }
  const before = reads;
  assert.equal(await loadMapWindow(root + '/points.bin', viewport(1080, 548, 0, 0, 1)), null);
  assert.equal(reads, before);
});

test('reviewed break directions accept incoming swell and offshore wind', async () => {
  const { readFileSync } = await import('node:fs');
  const spots = JSON.parse(readFileSync(new URL('../../data/named-spots.json', import.meta.url)));
  for (const [name, swell, wind] of [
    ['Pipeline', 315, 125],
    ['Banzai Pipeline', 315, 125],
    ['Ehukai', 315, 125],
    ['Rockaway Beach', 165, 340],
    ['Long Beach', 175, 350],
    ['Huntington Beach', 230, 50],
  ]) {
    const s = spots.find((p) => p.n === name);
    assert.equal(s.bearingReviewed, true);
    const incoming = rateFrame([5, 12, swell, 7, wind], s.o);
    const reverse = rateFrame([5, 12, (swell + 180) % 360, 7, wind], s.o);
    assert.equal(incoming.wind, 'Clean offshore');
    assert.ok(incoming.score > reverse.score + 2, name);
  }
});

test('a rounded score never advertises the next grade', () => {
  assert.equal(displayScore(4.49), '4.4');
  assert.equal(displayScore(4.5), '4.5');
  assert.equal(displayScore(6.499), '6.4');
  assert.equal(displayScore(6.5), '6.5');
  assert.equal(displayScore(7.67), '7.7');
});

test('calm cannot supply missing surf and strong wind keeps changing the score', () => {
  const rate = (height, speed, wind = 0, swell = 180) => rateFrame([height, 12, swell, speed, wind], 0).score;
  assert.equal(rate(0.4, 0), 0);
  assert.equal(rate(6, 0, 0, 0), 0);
  assert.ok(rate(4, 5) > rate(4, 15));
  assert.ok(rate(4, 15) > rate(4, 34));
  assert.ok(rate(4, 34) > rate(4, 65));
  assert.ok(rate(4, 9, 0) > rate(4, 9, 90));
  assert.ok(rate(4, 9, 90) > rate(4, 9, 180));
  assert.ok(Math.abs(rate(4, 10, 44.99) - rate(4, 10, 45.01)) < 0.01);
  assert.ok(Math.abs(rate(4, 9.99) - rate(4, 10.01)) < 0.01);
  assert.equal(rate(4, 10, 359), rate(4, 10, 1));
  for (const mph of [0, 3, 5, 10, 12, 15, 25, 40, 65]) {
    for (let angle = 0; angle < 360; angle += 5) {
      const score = rate(38, mph, angle);
      assert.ok(Number.isFinite(score) && score <= 10 && score >= 0);
    }
  }
});

test('a buffered drag preserves scale and projected location across the dateline', () => {
  const frame = viewport(1000, 500, 179, 30, 5);
  const buffer = viewport(1140, 600, 179, 30, 5, 1000);
  assert.equal(frame.scale, buffer.scale);
  const [x, y] = frame.project(-179, 31);
  const [a, b] = buffer.project(-179, 31);
  assert.equal(a - x, 70);
  assert.equal(b - y, 50);
});
