import { test } from 'node:test';
import assert from 'node:assert/strict';
import { GridStore } from '../grid-store.js';
import { parseBinary } from '../grid.js';

const current = Date.parse('2026-12-26T14:34:00Z');
function manifest(run) {
  return { model: 'gfs', path: '/data/gfs/' + run, run };
}

test('opens on nearest valid time, including the 3h to 6h cadence change', async () => {
  const { readRun } = await import('../forecast-run.js');
  const run = readRun(manifest('20261226_06z'), current);
  assert.equal(run.hour, 9);
  assert.equal(run.state, 'fresh');
  assert.equal(run.time.toISOString(), '2026-12-26T06:00:00.000Z');
  assert.equal(readRun(manifest('20261219_12z'), current).hour, 168);
  assert.equal(readRun(manifest('20261219_12z'), current + 3600000).hour, 174);
});

test('warns on delayed runs and blocks expired or mismatched forecasts', async () => {
  const { readRun } = await import('../forecast-run.js');
  assert.equal(readRun(manifest('20261225_18z'), current).state, 'delayed');
  assert.equal(readRun(manifest('20260928_06z'), current).state, 'expired');
  for (const invalid of ['20260231_00z', '20261226_18z', '20261226_07z', 'bad']) {
    assert.throws(() => readRun(manifest(invalid), current));
  }
  assert.throws(() => readRun({ ...manifest('20261226_06z'), path: '/data/other' }, current));
  const demo = readRun({ model: 'demo', run: 'demo', path: '/data/demo' }, current);
  assert.equal(demo.state, 'demo');
  assert.equal(demo.hour, 0);
});

test('background downloads stay close to the cursor and respect data saver', async () => {
  const { nearbyHours } = await import('../forecast-run.js');
  assert.deepEqual(nearbyHours(168), [174, 165, 180]);
  assert.deepEqual(nearbyHours(336), [330]);
  assert.deepEqual(nearbyHours(0), [3, 6]);
  assert.deepEqual(nearbyHours(12, { saveData: true }), []);
  assert.deepEqual(nearbyHours(12, { effectiveType: '2g' }), []);
});

test('a jump drops stale speculative downloads but retains explicit work', async () => {
  const store = new GridStore({ concurrency: 0 });
  const old = store.load('old', 3);
  const panel = store.load('panel', 0);
  store.cancelPrefetch();
  assert.equal(await old, null);
  assert.equal(store.isNegative('old'), false);
  assert.equal(store.load('panel', 0), panel);
  store.reset();
});

test('rejects an empty SRF2 grid even with correct magic', () => {
  const bad = new Uint8Array(32);
  bad.set([83, 82, 70, 50]);
  assert.throws(() => parseBinary(bad.buffer));
});

test('a cancelled ranking stops requesting later grids', async () => {
  const { rankPeak } = await import('../pumping.js');
  const hours = [];
  const result = await rankPeak([], async h => {
    hours.push(h);
    return { wind: null, swell: null };
  }, [3, 6, 9], n => n === 0);
  assert.equal(result, null);
  assert.deepEqual(hours, [3]);
});

test('a bad point cube version fails before any further range reads', async t => {
  const { computeForecast } = await import('../forecast.js');
  const header = new Uint8Array(64);
  const view = new DataView(header.buffer);
  header.set([83, 67, 85, 66]);
  view.setUint32(4, 1440, true);
  view.setUint32(8, 721, true);
  view.setFloat32(20, .25, true);
  view.setFloat32(24, .25, true);
  view.setUint32(28, 85, true);
  view.setUint32(32, 5, true);
  view.setUint32(36, 2, true);
  t.mock.method(globalThis, 'fetch', async () => new Response(header, { status: 206 }));
  await assert.rejects(computeForecast(40, -73, '/bad-cube'), /invalid cube header/i);
});
