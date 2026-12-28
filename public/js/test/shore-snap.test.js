import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { decodeShore, indexShore, nearestShore } from '../shore-snap.js';
import { packRings, prepareRings } from '../world-geometry.js';
import { COASTLINE_FIXTURES } from '../../../test/fixtures/coastline-spots.js';

function shape(...rings) {
  return indexShore(packRings(prepareRings(rings)));
}
test('projects onto an unnamed segment, without using a vertex or an inland lake', () => {
  const shore = shape(
    [0, 0, 400, 0, 400, 300, 0, 300, 0, 0],
    [100, 50, 100, 150, 200, 150, 200, 50, 100, 50],
  );
  for (const lat of [0.49, -0.49]) {
    const hit = nearestShore(shore, lat, 1.47);
    assert.ok(Math.abs(hit.ln - 1.47) < 1e-6);
    assert.ok(Math.abs(hit.la) < 1e-6);
    assert.ok(hit.km > 54 && hit.km < 55);
    assert.equal(hit.o, 0);
  }
  assert.ok(nearestShore(shore, -35, -60).km > 6000);
});
test('projects onto islands across the date line and Greenwich', () => {
  for (const center of [18000, 36000]) {
    const shore = shape([
      center - 100,
      0,
      center + 100,
      0,
      center + 100,
      100,
      center - 100,
      100,
      center - 100,
      0,
    ]);
    for (const delta of [-0.1, 0.1]) {
      const lon = ((center / 100 + delta + 180) % 360) - 180;
      const hit = nearestShore(shore, -0.05, lon);
      assert.ok(Math.abs(hit.ln - lon) < 1e-6);
      assert.ok(hit.km < 6);
    }
  }
});
test('detailed coastal picks follow the beach between named spots and across global fixtures', () => {
  const buf = readFileSync(new URL('../../assets/coastline-hires.bin', import.meta.url));
  const coast = decodeShore(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.length));
  const a = nearestShore(coast, 40.55, -73.735);
  const b = nearestShore(coast, 40.55, -73.705);
  assert.ok(Math.abs(a.ln + 73.7321) < 0.001 && Math.abs(b.ln + 73.7022) < 0.001);
  assert.ok(a.o > 335 || a.o < 20);
  for (const { lat, lon, name } of COASTLINE_FIXTURES) {
    const hit = nearestShore(coast, lat, lon);
    assert.ok(hit.km < 5, name);
    assert.ok(hit.o >= 0 && hit.o < 360, name);
  }
});
