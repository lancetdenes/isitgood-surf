/** Smoke test a running local demo or the public app. Run with system Chrome. */
const assert = require('node:assert/strict');
const { chromium } = require('playwright-core');

const url = process.argv[2] || 'http://127.0.0.1:3000';
const local = ['localhost', '127.0.0.1'].includes(new URL(url).hostname);

async function verify(browser) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  const grids = new Set();
  page.on('request', req => {
    if (/_f\d{3}\.bin/.test(req.url())) grids.add(req.url());
  });

  // Only intercept local test fixtures. The production check uses live data.
  if (local) {
    await page.route('**/api/latest/gfs', route => route.fulfill({
      json: { model: 'gfs', run: '20260928_06z', path: '/data/gfs/20260928_06z' }
    }));
    await page.clock.setFixedTime(new Date('2026-12-26T14:34:00Z'));
    await page.goto(url);
    await page.waitForFunction(() => window.__app?.dataPath || document.querySelector('#forecast-notice:not([hidden])'));
    assert.equal(await page.evaluate(() => window.__app.dataPath), null, 'expired data must not be loaded');
    assert.match(await page.locator('#forecast-notice').innerText(), /expired/i);
    await page.unroute('**/api/latest/gfs');
    await page.route('**/api/latest/gfs', route => route.fulfill({
      json: { model: 'gfs', run: '20261225_18z', path: '/data/gfs/20261225_18z' }
    }));
    await page.context().route('**/data/gfs/20261225_18z/*', route =>
      route.continue({ url: route.request().url().replace('/data/gfs/20261225_18z/', '/data/demo/') }));
  }

  await page.goto(url);
  await page.waitForFunction(() => window.__app?.windGrid && window.__app.swellGrid, null, { timeout: 60000 });
  const state = await page.evaluate(() => {
    const app = window.__app;
    return {
      run: app.runTime.toISOString(), hour: app.hour, path: app.dataPath,
      firstTick: document.querySelector('.tick-first').textContent,
      valid: document.querySelector('.hour-display').innerText,
      initialLoads: app._store.readyCount() + app._store._pending.size,
      distance: Math.abs(+app.runTime + app.hour * 3600000 - Date.now()) / 3600000,
    };
  });
  console.log(state);
  assert.ok(state.initialLoads <= 8 && grids.size <= 8, 'excess startup requests');
  assert.ok(state.distance <= 1.5, 'nearest forecast time');
  assert.notEqual(state.firstTick, 'Now');
  if (local) {
    assert.equal(state.hour, 21);
    assert.match(await page.locator('#forecast-notice').innerText(), /delay/i);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForFunction(() => window.__app.map.getCanvas().clientWidth === 390);
    const overlap = await page.locator('#timeline-ticks span:visible').evaluateAll(ticks =>
      ticks.some((el, i) => i && ticks[i - 1].getBoundingClientRect().right > el.getBoundingClientRect().left));
    assert.equal(overlap, false, 'phone timeline labels should not overlap');
    await page.locator('#layer-selector [data-layer=swell]').click();
    await page.locator('[data-swellmode=ground]').click();
    await page.waitForFunction(() => window.__app.swellPartGrid);
    await page.evaluate(() => window.__app.setHourAsync(174));
    assert.equal(await page.evaluate(() => window.__app.swellPartGrid), null);
    assert.match(await page.locator('#forecast-notice').innerText(), /delay/i);
  }
  await page.waitForFunction(() => window.__perfLog?.some(e => e.type === 'heatmap-frame'));
  assert.equal(await page.evaluate(() => window.__app.map.getLayer('heatmap-layer') != null), true);
  const result = await page.evaluate(async () => {
    const { computeForecast } = await import('/js/forecast.js');
    const data = await computeForecast(40.5, -73.8, window.__app.dataPath);
    if (data.hours.some(h => !Number.isFinite(h.windSpeedMs) || !Number.isFinite(h.swellHeightM))) {
      throw new Error('Invalid point forecast');
    }
    return [data.hours.length, data.hours[0].hour, data.hours.at(-1).hour];
  });
  assert.deepEqual(result, [85, 0, 336]);
  console.log('Point forecast:', result);
  await page.waitForFunction(() => window.__app.map.loaded(), null, { timeout: 20000 });
  if (process.env.SCREENSHOT) await page.screenshot({ path: process.env.SCREENSHOT });
  const point = await page.evaluate(() => {
    const p = window.__app.map.project([-73.85, 40.56]);
    return [p.x, p.y];
  });
  await page.mouse.click(...point);
  await page.waitForSelector('.rating-panel.open .rp-detail', { timeout: 30000 });
  console.log('Spot rating panel rendered');
  assert.deepEqual(errors, []);
}

(async () => {
  const browser = await chromium.launch({ channel: 'chrome', args: ['--enable-unsafe-swiftshader'] });
  try { await verify(browser); } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
