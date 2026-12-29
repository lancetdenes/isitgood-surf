import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  count,
  sample,
  validateGrid,
  unpack,
  timeline,
  daysFor,
  sameHour,
  bearing,
  hue,
  tint,
  scales,
  waveSize,
  waveCeiling,
  windCeiling,
  windBearing,
  fromDirection,
  rescoreShortlist,
} from '../outlook-data.js';

test('Bight interpolation masks land and averages directions across north', () => {
  const grid = {
    cols: 2,
    rows: 2,
    cells: [[[100, 0, 100, 359, 80]], [[100, 0, 200, 1, 100]], [[100, 0, 0, 0, 0]], [[100, 0, 0, 0, 0]]],
  };
  const [height, period, dir, speed, from] = sample(grid, 0.5, 0.5, 0);
  assert.ok(Math.abs(height - 150 / 30.48) < 0.001);
  assert.equal(period, 9);
  assert.equal(bearing(dir), 'N');
  assert.equal(bearing(from), 'W');
  assert.ok(Math.abs(speed - 2.23694) < 0.001);
});

test('wind and waves use separate scales with matching legends and bounded extremes', () => {
  assert.notEqual(hue(6, true), hue(20, false));
  assert.notDeepEqual(tint(6, true), tint(20, false));
  assert.notDeepEqual(tint(18, true), tint(12, true));
  for (const [layer, { levels, ticks, ink, wash }] of scales.entries()) {
    const rgb = (hex) =>
      hex
        .slice(1)
        .match(/../g)
        .map((c) => parseInt(c, 16));
    assert.equal(ticks.at(-1), levels.at(-1));
    levels.forEach((v, i) => {
      assert.deepEqual(tint(v, layer), rgb(wash[i]));
      assert.equal(hue(v, layer), 'rgb(' + rgb(ink[i]).join(',') + ')');
    });
    assert.equal(hue(100, layer), hue(levels.at(-1), layer));
    assert.deepEqual(tint(-1, layer), tint(0, layer));
  }
});

test('calendar handles partial days, the year boundary and Eastern daylight time', () => {
  const winter = timeline(new Date('2026-12-31T12:00:00Z'));
  const days = daysFor(winter.slice(0, count));
  assert.equal(days[0].date, 'Dec 31');
  assert.equal(days[1].date, 'Jan 1');
  assert.equal(winter[0].hour24, 7);
  assert.equal(sameHour(winter, days[1], 0), 8);
  assert.equal(sameHour(winter, days[0], days[1].first), 0);
  const spring = timeline(new Date('2026-03-08T06:00:00Z'));
  assert.equal(spring[0].hour24, 1);
  assert.equal(spring[1].hour24, 5);
  assert.equal(spring.at(-1).time - spring[count - 1].time, 168 * 3600000);
});

test('both demo products decode for all core times and both ranking windows', () => {
  const load = (name) =>
    JSON.parse(readFileSync(new URL('../../../data/demo/' + name + '.json', import.meta.url)));
  const grid = validateGrid(load('bight'));
  assert.equal(grid.hours.at(-1), 168);
  const data = load('rankings');
  const book = unpack(data);
  for (const group of book.rows) {
    assert.equal(group.length, count + 2);
    for (const [i, entries] of group.entries()) {
      const [id, k] = i < count ? [entries[0], i] : entries[0];
      assert.ok(book.read(id, k).every(Number.isFinite));
      assert.ok(i === count + 1 ? k >= count : k < count);
    }
  }
  data.rows[0][count + 1][0][1] = 0;
  assert.throws(() => unpack(data), /Incomplete/);
  grid.cells[0].pop();
  assert.throws(() => validateGrid(grid), /Incomplete/);
});

test('inset uses absolute offshore size bands and a shared week ceiling with headroom for big swell', () => {
  assert.deepEqual([0, 1.2, 2.9, 3, 5.9, 6, 11.9, 12, 25].map(waveSize), [
    '',
    'Small',
    'Small',
    'Medium',
    'Medium',
    'Large',
    'Large',
    'Very large',
    'Very large',
  ]);
  assert.equal(waveCeiling([[0], [2]]), 3);
  assert.equal(waveCeiling([[0], [2], [3.1]]), 6);
  assert.equal(waveCeiling([[5], [7.1]]), 9);
  assert.equal(waveCeiling([[2], [11.9]]), 12);
  assert.equal(waveCeiling([[2], [14.2]]), 18);
  assert.equal(waveCeiling([[26.5], [3.1]]), 30);
});

test('wind and wave axes cover still conditions and extreme peaks', () => {
  assert.equal(windCeiling([[0, 0, 0, 0]]), 5);
  assert.equal(windCeiling([[0, 0, 0, 6]]), 10);
  assert.equal(windCeiling([[0, 0, 0, 17]]), 20);
  assert.equal(windCeiling([[0, 0, 0, 42]]), 50);
  for (let peak = 0; peak < 100; peak += 0.25) {
    const rows = [
      [0, 0, 0, 0],
      [peak, 10, 88, peak, 279],
    ];
    assert.ok(windCeiling(rows) >= peak && waveCeiling(rows) >= peak);
  }
  assert.equal(windBearing(0.2, 180), 'Calm');
  assert.equal(windBearing(10, 359.9), 'N');
  assert.equal(fromDirection(359.9), 'from N 0°');
  assert.equal(fromDirection(-90), 'from W 270°');
});

test('old shortlists keep the same candidates and select peaks in the right week', () => {
  const book = {
    names: [
      ['A', 'US', 10, 20],
      ['B', 'US', 30, 40],
    ],
    read: (id, k) => [id === 0 ? 1 : k === 6 || k === 70 ? 8 : 4, 14, 180, 5, 0],
    rows: [
      Array.from({ length: count + 2 }, (_, k) =>
        k < count
          ? [0, 1]
          : [
              [0, k === count ? 0 : count],
              [1, k === count ? 0 : count],
            ],
      ),
    ],
  };
  rescoreShortlist(book, 0, [
    { la: 10, ln: 20, o: 0 },
    { la: 30, ln: 40, o: 0 },
  ]);
  assert.deepEqual(book.rows[0][0], [1, 0]);
  assert.deepEqual(book.rows[0][count][0], [1, 6]);
  assert.deepEqual(book.rows[0][count + 1][0], [1, 70]);
  assert.equal(book.names[1][4], 0);
});
