/** Smoke test a running local demo or the public app. Run with system Chrome. */
const assert = require('node:assert/strict');
const { chromium } = require('playwright-core');

const url = process.argv[2] || 'http://127.0.0.1:3000';
const classic = new URL('/classic.html', url).href;
const local = ['localhost', '127.0.0.1'].includes(new URL(url).hostname);

async function verifyOutlook(browser) {
  const page = await browser.newPage({viewport: {width: 1280, height: 820}});
  page.setDefaultTimeout(15000);
  const errors = [];
  page.on('pageerror', err => {console.error(err.message); errors.push(err.message);});
  page.on('response', response => {
    if (response.status() >= 400) console.warn(response.status(), response.url());
  });
  async function checkLayout(name) {
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth > innerWidth);
    assert.equal(overflow, false, name + ' has horizontal scrolling');
    if (process.env.OUTLOOK_SHOTS) {
      await page.screenshot({path: process.env.OUTLOOK_SHOTS + '/' + name + '.png', fullPage: true});
    }
  }
  if (local) {
    await page.route('**/api/latest/gfs', route => route.fulfill({
      json: {model:'gfs',run:'20260928_06z',path:'/data/gfs/20260928_06z'}
    }));
    await page.clock.setFixedTime(new Date('2026-12-28T19:44:00Z'));
    await page.goto(url);
    await page.getByText(/forecast has expired/i).waitFor();
    await page.unroute('**/api/latest/gfs');
    await page.route('**/api/latest/gfs', route => route.fulfill({
      json: {model:'gfs',run:'20261228_12z',path:'/data/gfs/20261228_12z'}
    }));
    await page.route('**/data/gfs/20261228_12z/*', route =>
      route.continue({url:route.request().url().replace('/data/gfs/20261228_12z/', '/data/demo/')}));
  }
  await page.goto(url);
  await page.locator('.station .winds').waitFor();
  const time = page.locator('time');
  async function centeredMarker() {
    const marker=page.locator('.selection-pin');
    await marker.waitFor();
    await page.waitForFunction(() => {
      const el=document.querySelector('.selection-pin');
      if(!el || el.hidden) return false;
      const parent=el.parentElement.getBoundingClientRect();
      const rect=el.getBoundingClientRect();
      return Math.abs(rect.left+rect.width/2-parent.left-parent.width/2)<4 &&
        Math.abs(rect.top+rect.height/2-parent.top-parent.height/2)<2;
    });
  }
  assert.ok(await page.evaluate(() => Math.abs(Date.now() - Date.parse(document.querySelector('time').dateTime)) <= 5400000));
  const station = page.locator('.station h3');
  assert.equal(await station.textContent(), 'Rockaway Beach');
  assert.equal(await page.locator('.maptime .days button').count(), 7);
  console.log('Homepage', await time.innerText(), await page.locator('.readout').innerText());
  if (!local) assert.match(await page.locator('.station .waves').innerText(), /ft/);
  await page.locator('.global .seamap').waitFor();
  await page.locator('.world-status').waitFor({state:'hidden'});
  const pin = page.locator('.selection-pin');
  assert.equal(await page.getByRole('link',{name:'New York'}).count(), 0);
  assert.equal(await page.locator('.seamap button').count(), 0);
  assert.equal(await pin.isVisible(), false);
  const frame = page.locator('.seamap');
  const map = page.locator('.seamap canvas');
  const box = await frame.boundingBox();
  await page.mouse.move(box.x + 230, box.y + 170);
  await page.mouse.down();
  await page.mouse.move(box.x + 260, box.y + 172, {steps: 3});
  await page.waitForFunction(() => document.querySelector('.seamap canvas').style.transform.includes('translate'));
  assert.equal(await map.evaluate(el => getComputedStyle(el).cursor), 'grabbing');
  await page.mouse.move(box.x + 400, box.y + 174, {steps: 9});
  await page.mouse.up();
  await page.waitForFunction(() => !document.querySelector('.seamap canvas').style.transform);
  assert.equal(await map.evaluate(el => getComputedStyle(el).cursor), 'grab');
  assert.equal(await pin.isVisible(), false);
  assert.equal(await page.locator('.workspace.inspecting').count(), 0);
  await page.goto(new URL('/new-york',url).href);
  await page.locator('.station .winds').waitFor();
  assert.equal(new URL(page.url()).pathname,'/new-york');
  await page.locator('.motion').click();
  await checkLayout('wind');
  await page.getByRole('button',{name:'Waves',exact:true}).click();
  assert.match(await page.locator('.keyname').innerText(), /height/);
  assert.equal(await pin.isVisible(), false);
  await page.locator('.spot-search').fill('Montauk');
  await page.locator('.matches button').first().click();
  assert.ok(await pin.isVisible());
  assert.equal(await station.textContent(), 'Montauk');
  assert.match(await page.locator('.bearing-note').innerText(), /Rating uncertain/);
  const axis = page.locator('.plot').first().locator('text').first();
  const weekMax = Number(await axis.textContent());
  assert.ok(weekMax >= 3);
  const windAxis = page.locator('.plot').last().locator('text').first();
  const windMax = await windAxis.textContent();
  assert.match(await page.locator('.reading .waves').innerText(), /from [NSEW]+ [0-9]+°/);
  assert.match(await page.locator('.reading .winds').innerText(), /from [NSEW]+ [0-9]+°|Calm/);
  assert.ok(await page.locator('.days .score-number').first().isVisible());
  assert.ok(await page.locator('.plot .direction').count());
  assert.match(await page.locator('.extent').last().innerText(), /mph/);
  const original = await time.innerText();
  await page.locator('.maptime .days button').nth(3).click();
  assert.notEqual(await time.innerText(),original);
  assert.equal(Number(await axis.textContent()),weekMax,'daily height axis changed');
  const dayHeight = await page.locator('.days [aria-pressed=true] .day-wave').innerText();
  assert.equal(dayHeight,await page.locator('.station .waves .amount').evaluate(el=>el.firstChild.textContent));
  assert.ok(await page.locator('.station .wave-size').isVisible());
  assert.equal(await page.locator('.map-ratings button.hour').count(),24);
  assert.equal(await page.locator('.map-ratings .rundown button').count(),3);
  await page.locator('.map-ratings .rundown button').nth(1).click();
  const periodTime = await time.innerText();
  await page.locator('.map-ratings button.hour').nth(7).click();
  assert.notEqual(await time.innerText(),periodTime);
  await page.locator('.map-ratings .peak-time').click();
  assert.ok((await page.locator('.map-ratings .peak-time').innerText()).includes(
    (await page.locator('.map-ratings .current-score strong').innerText()).split(' ').at(-1)));
  assert.ok(await page.locator('.seamap').isVisible());
  assert.equal(await page.locator('.trends .mark').count(),2);
  await page.locator('[data-span="week"]').click();
  assert.equal(Number(await axis.textContent()),weekMax,'weekly height axis changed');
  assert.equal(await windAxis.textContent(), windMax, 'weekly wind axis changed');
  await page.locator('.probe').press('ArrowRight');
  const selected = await time.innerText();
  await checkLayout('charts');
  await page.locator('.close').click();
  assert.equal(await time.innerText(), selected);
  // Off the South Shore, between named stations. Use the regional projection.
  const point=await page.locator('canvas').evaluate(el=>{
    const scale=Math.max(Math.min(el.clientWidth/3130,el.clientHeight/1520),el.clientHeight/3530);
    return {x:el.clientWidth/2+((75-73.735)*1000-1970)*scale,
            y:el.clientHeight/2+((42-40.46)*1318-1810)*scale};
  });
  await page.locator('canvas').click({position:point});
  await page.locator('.selection-pin:visible').waitFor();
  await page.locator('.trends:visible').waitFor();
  assert.match(await station.textContent(),/40\.5\d+°N 73\.7\d+°W/);
  assert.equal(await page.locator('.selection-pin:visible').textContent(), '');
  await page.setViewportSize({width:390,height:844});
  await page.waitForFunction(() => [...document.querySelectorAll('.plot')].every(
    svg => svg.viewBox.baseVal.width === svg.clientWidth && svg.viewBox.baseVal.height === svg.clientHeight));
  const markers=await page.locator('.plot .mark').evaluateAll(els=>els.map(el=>el.getBoundingClientRect().left));
  assert.ok(Math.abs(markers[0] - markers[1]) < 1, 'wave and wind cursors should align on mobile');
  await checkLayout('waves-phone');
  await page.locator('.pumping').click();
  const results = page.locator('.destination');
  const list = page.locator('.rank-scroll');
  const options = page.locator('.rankoptions');
  await results.first().waitFor();
  await centeredMarker();
  const currentHour = await time.getAttribute('datetime');
  const firstResult = await results.first().elementHandle();
  assert.equal(await results.first().getAttribute('aria-pressed'), 'true');
  const scrollTop = await list.evaluate(el => {
    el.scrollTop = el.scrollHeight;
    return el.scrollTop;
  });
  assert.ok(scrollTop > 0);
  await page.locator('.ranktable tbody tr').last().locator('td').last().click();
  assert.ok(await firstResult.evaluate(el => el.isConnected));
  assert.equal(await list.evaluate(el => el.scrollTop), scrollTop);
  assert.equal(await station.innerText(), await results.last().evaluate(el => el.firstChild.textContent));
  assert.equal(await time.getAttribute('datetime'),currentHour);
  await page.keyboard.press('ArrowUp');
  assert.equal(await results.nth(6).getAttribute('aria-pressed'), 'true');
  assert.equal(await station.innerText(), await results.nth(6).evaluate(el => el.firstChild.textContent));
  await centeredMarker();
  await page.locator('.trends:visible .mark').first().waitFor({state:'attached'});
  for (const group of ['Known','Mysto']) {
    await options.getByRole('button',{name:group,exact:true}).click();
    for (const mode of ['Selected time','This week','Next week']) {
      await options.getByRole('button',{name:mode,exact:true}).click();
      assert.equal(await page.locator('.destination').count(),8);
    }
    await checkLayout(group+'-phone');
    await page.locator('.next').click();
    assert.match(await page.locator('.rankpages span').first().innerText(), /9–16/);
    const row = page.locator('.destination').nth(1);
    const name = await row.evaluate(el => el.firstChild.textContent);
    const peak = (await page.locator('.ranktable tbody tr').nth(1).locator('td').last().textContent()).trim();
    await row.click();
    await page.locator('.global .seamap').waitFor();
    assert.equal(await station.innerText(),name);
    assert.ok(await list.isVisible());
    assert.equal(await row.getAttribute('aria-pressed'), 'true');
    assert.match(await page.locator('.rankpages span').first().innerText(), /9–16/);
    assert.equal(await options.locator('[data-source][aria-pressed=true]').innerText(),group);
    assert.equal(await options.locator('[data-mode][aria-pressed=true]').innerText(),'Next week');
    if (group === 'Mysto') {
      assert.doesNotMatch(name, /^Coast$/i);
      assert.equal(await page.locator('.selection-pin').textContent(), '');
    }
    await centeredMarker();
    const shownInNY = await time.evaluate(el => {
      const fmt = new Intl.DateTimeFormat('en-US',{timeZone:'America/New_York',weekday:'short',day:'numeric',hour:'numeric',hour12:true});
      const parts=Object.fromEntries(fmt.formatToParts(new Date(el.dateTime)).map(p=>[p.type,p.value]));
      return parts.weekday+' '+parts.day+' '+parts.hour+' '+parts.dayPeriod.toLowerCase();
    });
    assert.equal(shownInNY,peak,'dashboard opens at the ranked peak, translated to spot time');
    await page.locator('.world-status').waitFor({state:'hidden'});
    assert.equal(await page.locator('.minus').isDisabled(),false);
    await page.locator('.trends:visible .mark').first().waitFor({state:'attached'});
    await checkLayout('ranked-'+group);
    await page.locator('.probe').press('End');
    assert.match(await page.locator('.directionnote').innerText(), /6-hour/);
    await checkLayout('peak-phone');
    await page.locator('.this-week').click();
    assert.equal(await page.locator('.window-note').isVisible(),false);
    assert.ok(await list.isVisible());
    await page.locator('.prev').click();
  }
  await page.setViewportSize({width:320,height:680});
  await checkLayout('small-ranking');
  await page.locator('[data-layer="0"]').click();
  assert.ok(await list.isVisible());
  await page.setViewportSize({width:1366,height:900});
  await centeredMarker();
  await checkLayout('rankings-desktop');
  const chosen = await station.innerText();
  await page.locator('.dismiss-ranks').click();
  assert.equal(await list.isVisible(),false);
  assert.equal(await station.innerText(), chosen);
  assert.ok(await page.locator('.trends').isVisible());
  await page.setViewportSize({width:320,height:680});
  await checkLayout('small-wind');
  assert.equal(await page.locator('.maptime .day-score').count(),7);
  await page.goto(url);
  await page.locator('.global .seamap').waitFor();
  assert.equal(new URL(page.url()).pathname,'/');
  await page.locator('.world-status').waitFor({state:'hidden'});
  await checkLayout('world-small');
  await page.setViewportSize({width:1280,height:900});
  await page.locator('.motion').click();
  await checkLayout('world-desktop');
  const ramp = page.locator('.ramp');
  const windColor = await ramp.evaluate(el => el.style.background);
  await page.getByRole('button',{name:'Waves',exact:true}).click();
  await page.locator('.world-status').waitFor({state:'hidden'});
  assert.notEqual(await ramp.evaluate(el => el.style.background), windColor);
  assert.match(await ramp.innerText(), /20\+/);
  await checkLayout('world-waves');
  assert.equal(await pin.isVisible(), false);
  await page.locator('.spot-search').fill('Pipeline');
  await page.locator('.spot-search').press('Enter');
  await centeredMarker();
  assert.equal(await pin.textContent(),'');
  await page.locator('.trends:visible .mark').first().waitFor({state:'attached'});
  assert.equal(await station.textContent(),'Pipeline');
  assert.equal(await page.locator('.maptime .day-score').count(),7);
  console.log('World spot', await station.innerText(),await time.innerText(),await page.locator('.map-ratings .score-head').innerText());
  await page.locator('.spot-search').fill('mavericks');
  await page.locator('.matches button').first().click();
  await page.locator('.trends:visible .mark').first().waitFor({state:'attached'});
  assert.equal(await station.textContent(),'Mavericks');
  await page.locator('.plus').click();
  await page.locator('.minus').click();
  // At spot zoom the visible area should have both layers for the full week.
  await page.locator('canvas[data-cache="week"]').waitFor();
  const scrub = await page.evaluate(async () => {
    const slider = document.querySelector('.track');
    const status = document.querySelector('.world-status');
    const marker = document.querySelector('.selection-pin');
    let loads = 0;
    const timings = [];
    for (const layer of [0, 1]) {
      document.querySelector('[data-layer="' + layer + '"]').click();
      for (const hour of [11, 43, 69, 85, 117, 140, 3, 1]) {
        const start = performance.now();
        slider.value = hour;
        slider.dispatchEvent(new Event('input'));
        if (!status.hidden) loads++;
        await new Promise(requestAnimationFrame);
        timings.push(Math.round(performance.now() - start));
      }
    }
    return {loads, stableMarker: marker === document.querySelector('.selection-pin'),
            median: timings.sort((a,b) => a-b)[Math.floor(timings.length / 2)]};
  });
  assert.equal(scrub.loads, 0, 'zoomed scrubbing requested another forecast');
  assert.ok(scrub.stableMarker, 'changing hours rebuilt the map');
  console.log('Zoomed scrubbing', scrub);
  await page.locator('.maptime .days button').nth(2).click();
  await page.locator('.world-status').waitFor({state:'hidden'});
  await checkLayout('world-zoom');
  await page.locator('[data-span="week"]').click();
  assert.equal(await page.locator('.dashboard .day-score').count(),7);
  assert.ok(await page.locator('.seamap').isVisible());
  await checkLayout('world-week');
  await page.locator('.close').click();
  await page.locator('.reset').click();
  await page.locator('.minus:disabled').waitFor();
  assert.equal(await pin.isVisible(), false);
  assert.equal(await page.locator('.seamap button').count(), 0);
  await page.locator('.world-status').waitFor({state:'hidden'});
  await frame.click({position:{x:366,y:355}});
  await page.locator('.trends:visible .mark').first().waitFor({state:'attached'});
  assert.match(await station.innerText(),/°[NS] .*°[EW]/);
  assert.equal(await page.locator('.selection-pin').textContent(), '');
  await page.locator('.world-status').waitFor({state:'hidden'});
  await centeredMarker();
  await checkLayout('snap');
  await page.locator('.tools').click();
  await page.locator('#buoys-btn').waitFor();
  assert.deepEqual(errors, []);
  await page.close();
  console.log('Checked both forecast layers, time controls, rankings, charts and world map link.');
}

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
    await page.goto(classic);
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

  await page.goto(classic);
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
  // A demo photo marker sits over the exact Rockaway test coordinate.
  const photos = page.locator('#photos-toggle.active');
  if (await photos.isVisible()) await photos.click();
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
  try { await verifyOutlook(browser); await verify(browser); } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
