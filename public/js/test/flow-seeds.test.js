import { test } from 'node:test';
import assert from 'node:assert/strict';
import { eachSeed } from '../flow-seeds.js';
import { viewport, prepareRings, packRings, drawLand } from '../world-geometry.js';

function marks(v, step) {
  const result = new Map();
  eachSeed(v, step, (x, y, phase, ink, head, fade, key) => {
    if (x < 10 || y < 10 || x > v.width - 10 || y > v.height - 10) return;
    assert.ok(fade > 0 && fade <= 1);
    result.set(key, { x, y, phase, ink, head, fade });
  });
  return result;
}

test('wind and swell retain position, phase and arrowheads across a density change', () => {
  for (const step of [17, 29]) {
    const zoom = (128 * step) / 1024;
    const from = marks(viewport(1024, 520, 15, 27, zoom * 0.999), step);
    const to = marks(viewport(1024, 520, 15, 27, zoom * 1.001), step);
    let checked = 0;
    for (const [key, m] of from) {
      if (m.x < 15 || m.y < 15 || m.x > 1009 || m.y > 505) continue;
      const p = to.get(key);
      assert.ok(p);
      assert.equal(m.phase, p.phase);
      assert.equal(m.head, p.head);
      assert.equal(m.ink, p.ink);
      assert.ok(Math.hypot(p.x - m.x, p.y - m.y) < 1.3);
      checked++;
    }
    assert.ok(checked > 400);
  }
});

test('near the dateline a pan moves the field with the map', () => {
  const a = viewport(900, 500, 179.9, -15, 16);
  const b = viewport(900, 500, -179.9, -15, 16);
  const after = marks(b, 20);
  for (const [key, p] of marks(a, 20)) {
    if (p.x < 21) continue;
    assert.ok(Math.abs(p.x - after.get(key).x - a.scale * 0.2) < 1e-7);
    assert.equal(p.y, after.get(key).y);
  }
});

test('transferable shoreline keeps visible rings and skips out-of-view islands', (t) => {
  const rings = prepareRings([
    [-50, -50, 50, -50, 50, 50, -50, 50],
    [10200, 0, 10300, 0, 10300, 100],
    [0, 6000, 100, 6000, 100, 6100],
  ]);
  const packed = packRings(rings);
  const data = structuredClone(packed, { transfer: [packed.buffer] });
  let count = 0;
  globalThis.Path2D = class {
    moveTo() {
      count++;
    }
    lineTo() {}
    closePath() {}
  };
  t.after(() => {
    delete globalThis.Path2D;
  });
  drawLand({ fill() {}, stroke() {} }, data, viewport(900, 500, 0, 0, 16));
  assert.equal(count, 1);
});
