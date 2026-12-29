import { hourly, hoursAt } from './hourly.js';
import { computeForecast, nearbyWaves } from './forecast.js';
import { decorateDays, localZone, summary } from './day-ratings.js';
import { indexShore, loadShore, nearestShore } from './shore-snap.js';
import { packRings, prepareRings } from './world-geometry.js';
import { nearestSpot } from './spot-snap.js';
import { readRun } from './forecast-run.js';
import { FORECAST_HOURS, hourToIndex, BASE_END } from './hours.js';
import {
  count,
  sample,
  clamp,
  hue,
  bearing,
  waveCeiling,
  waveSize,
  windCeiling,
  fromDirection,
  windBearing,
  calm,
  scales,
  ramp,
  timeline,
  daysFor,
  sameHour,
  validateGrid,
  unpack,
  rescoreShortlist,
} from './outlook-data.js';
import { createField } from './outlook-field.js';
import { createCharts } from './outlook-charts.js';
const root = document.getElementById('ny-coast');
const one = (s) => root.querySelector(s);
const all = (s) => Array.from(root.querySelectorAll(s));
const stations = [
  ['Rockaway Beach', -73.81, 40.58],
  ['Fire Island', -73.16, 40.635],
  ['Montauk', -71.94, 41.04],
  ['Asbury Park', -73.99, 40.22],
];

const isWorld = !/^\/new-york\/?$/.test(location.pathname);
const params = new URLSearchParams(location.search);
one('.notice a').href = location.href;
if (isWorld) {
  one('.coastpage').classList.add('global');
  one('canvas').tabIndex = 0;
  document.title = 'World map — Is It Good?';
} else {
  one('.world').hidden = false;
  one('.zoom').hidden = true;
  document.title = 'New York — Is It Good?';
}
const { DATA_BASE, MANIFEST_URL } = window.SURF_CONFIG;
async function request(url, type = 'json') {
  const res = await fetch(url, {
    cache: url === MANIFEST_URL ? 'no-store' : 'default',
    signal: AbortSignal.timeout?.(20000),
  });
  if (!res.ok) throw Error('Forecast request failed: ' + res.status);
  return res[type]();
}
function notice(message = '') {
  one('.notice span').textContent = message;
  one('.notice a').hidden = !message;
  one('.notice').hidden = !message;
}
function freshness(manifest) {
  const run = readRun(manifest);
  if (run.state === 'expired' || run.hour > BASE_END) {
    one('.views').hidden = true;
    notice('This week’s forecast has expired.');
    return null;
  }
  if (run.state === 'delayed') notice('Forecast update delayed. Showing the last available run.');
  else notice();
  return run;
}
async function start() {
  const [manifest, path, spots, module] = await Promise.all([
    request(MANIFEST_URL),
    isWorld ? request('assets/world-coast.json') : request('assets/bight.path', 'text'),
    request('data/named-spots.json'),
    isWorld ? import('./outlook-world.js') : null,
  ]);
  const run = readRun(manifest);
  if (run.state === 'expired' || run.hour > BASE_END) return freshness(manifest);
  const base = DATA_BASE + manifest.path + '/';
  const grid = validateGrid(await request(base + 'bight.json'));
  const stamp = run.time.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    timeZone: 'UTC',
  });
  one('.cycle').textContent =
    run.state === 'demo'
      ? 'Demo data'
      : 'GFS   ' + stamp + '   ' + run.time.toISOString().slice(11, 13) + ' UTC';
  freshness(manifest);
  one('.views').hidden = false;
  init(run, grid, isWorld ? path : new Path2D(path), base, spots, module);
  if (run.state === 'demo') return;
  let lastChecked = Date.now();
  async function check() {
    if (document.hidden || Date.now() - lastChecked < 10 * 60000) return;
    lastChecked = Date.now();
    const current = freshness(manifest);
    try {
      const next = readRun(await request(MANIFEST_URL));
      if (!current || next.time > current.time) notice('A newer forecast is available.');
    } catch {
      if (current) notice('Couldn’t check for updates. Showing the last loaded forecast.');
    }
  }
  document.addEventListener('visibilitychange', check);
  setInterval(check, 15 * 60000);
}
start().catch((error) => {
  console.error(error);
  one('.views').hidden = true;
  notice('The forecast couldn’t load. Check your connection and try again.');
});

function init(run, grid, shore, base, spots, module) {
  // The local picker and the world map share the same station objects.
  const local = stations.map(([n, ln, la], i) => {
    const spot = spots.find((s) => s.la === la && s.ln === ln);
    if (spot) return spot;
    // Nearest seaward GSHHG samples at Fire Island and Asbury Park.
    const extra = {
      n,
      ln,
      la,
      o: [null, 344, null, 278][i],
      r: i === 3 ? 'New Jersey, US' : 'New York, US',
    };
    spots.push(extra);
    return extra;
  });
  const eastern = timeline(run.time);
  let times,
    visible = run.hour;
  let first,
    end,
    mapTimes,
    mapDays,
    spot = local[0],
    activeRows,
    dayScores,
    waveTop,
    windTop;
  let pointRequest = 0;
  let inspecting = false,
    selectedRank = null,
    rankHour = visible;
  let plotWeek = false,
    plotStart = 0,
    plotted = null;
  let coastPromise;
  function coastPoints() {
    return (coastPromise ??= request('data/coast-points.json').catch(() => {
      coastPromise = null;
      return [];
    }));
  }
  async function bearingFor(s) {
    if (Number.isFinite(s.o)) return;
    const near = nearestSpot(await coastPoints(), s.la, s.ln);
    if (near && near.km < (spots.includes(s) ? 40 : 15)) {
      s.o = near.spot.o;
      s.bearingKm = near.km;
    }
  }
  function daysAt(s) {
    times = hoursAt(run.time, localZone(s));
    const extended = visible > BASE_END;
    const startHour = extended ? BASE_END : 0;
    const dates = daysFor(times.slice(startHour, extended ? times.length : BASE_END + 1));
    // Include a ranked peak even when it falls on a partial boundary date.
    const selected = dates.findIndex((d) => d.last >= visible - startHour);
    const today = dates.findIndex((d) => d.last >= run.hour - startHour);
    const start = clamp(Math.min(today, selected), Math.max(0, selected - 6), Math.max(0, dates.length - 7));
    const shown = dates.slice(start, start + 7);
    first = startHour + shown[0].first;
    end = startHour + shown.at(-1).last + 1;
    mapTimes = times.slice(first, end);
    mapDays = daysFor(mapTimes);
    visible = clamp(visible, first, end - 1);
    setTrack();
  }
  const bySpot = local.map(({ ln, la }) =>
    hourly(grid.hours.map((_, i) => sample(grid, (ln - grid.west) * 4, (grid.north - la) * 4, i))),
  );
  let layer = params.get('layer') === 'waves' ? 1 : 0,
    pumping = false,
    source = 0,
    mode = 0,
    page = 0,
    rankBook = null;
  const field = one('.probe'),
    track = one('.track'),
    canvas = one('canvas');
  let pickID = 0,
    fallbackShore;
  const shoreStatus = one('.shore-status');
  // Start the shared shoreline worker on desktop pointer intent. Avoid
  // preloading the large geometry on metered connections or touch scrolls.
  const connection = navigator.connection;
  if (!connection?.saveData && !['slow-2g', '2g', '3g'].includes(connection?.effectiveType)) {
    let warmup;
    canvas.addEventListener('pointerenter', (event) => {
      if (event.pointerType === 'mouse') warmup = setTimeout(() => loadShore().catch(() => {}), 350);
    });
    canvas.addEventListener('pointerleave', () => clearTimeout(warmup));
  }
  function cancelPick() {
    pickID++;
    shoreStatus.hidden = true;
  }
  async function pickShore(ln, la) {
    const id = ++pickID;
    shoreStatus.textContent = 'Finding shoreline…';
    shoreStatus.hidden = false;
    let geometry,
      approximate = false;
    try {
      try {
        geometry = await loadShore();
      } catch {
        // Use the same simplified coastline as the overview if detail is offline.
        approximate = true;
        const overview = isWorld ? shore : await request('assets/world-coast.json');
        geometry = fallbackShore ??= indexShore(packRings(prepareRings(overview)));
      }
      if (id !== pickID) return;
      const hit = nearestShore(geometry, la, ln);
      if (!hit) throw Error('No shoreline found');
      const n = coordinates(hit.la, hit.ln, 3);
      const near = nearestSpot(spots, hit.la, hit.ln);
      const r = [approximate && 'Approximate', near && near.km < 50 && 'Near ' + near.spot.n]
        .filter(Boolean)
        .join(' · ');
      chooseSpot({ ...hit, n, r, shore: true });
    } catch (error) {
      if (id !== pickID) return;
      shoreStatus.textContent = 'Shoreline unavailable. Try again.';
      console.warn(error);
    }
  }
  const { drawCharts, movePlots } = createCharts(one('.dashboard'));
  const pin = one('.selection-pin');
  function positionPin(project) {
    pin.hidden = !inspecting;
    if (!inspecting) return;
    const [x, y] = project(spot.ln, spot.la);
    pin.style.left = x + 'px';
    pin.style.top = y + 'px';
  }
  initFinder(isWorld ? spots : local, chooseSpot);
  const sea = isWorld
    ? module.createWorld(canvas, base, shore, positionPin, pickShore, cancelPick)
    : createField(canvas, grid, shore, positionPin);
  one('.map-ratings').onpick = (i) => mapHour(first + i);
  if (!isWorld)
    canvas.addEventListener('click', (e) => {
      pickShore(...sea.unproject(e.offsetX, e.offsetY));
    });
  let inView = true;
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)');
  let play = !reduced.matches;
  function colorKey() {
    const { ticks, wash, ink, levels } = scales[layer];
    one('.keyname').textContent = layer ? 'Wave height (ft)' : 'Wind speed (mph)';
    one('.ramp').style.background = ramp(wash, levels);
    one('.ramp').style.setProperty('--ink-ramp', ramp(ink, levels));
    one('.ramp').innerHTML = ticks
      .map(
        (v, i) =>
          '<span style="left:' +
          (v / levels.at(-1)) * 100 +
          '%">' +
          v +
          (i === ticks.length - 1 ? '+' : '') +
          '</span>',
      )
      .join('');
  }

  function printHour(i) {
    one('time').textContent = times[i].label;
    one('time').dateTime = times[i].time.toISOString();
  }
  function when(i) {
    const t = eastern[i];
    return [t.weekday, t.date, t.clock];
  }
  function syncMotion() {
    one('.motion span').textContent = play ? 'Pause' : 'Play';
    one('.motion').setAttribute('aria-label', play ? 'Pause' : 'Play');
    one('.motion path').setAttribute('d', play ? 'M2 1h2.7v10H2zM7.3 1H10v10H7.3z' : 'M2 1L11 6L2 11Z');

    sea.motion(play && inView && !document.hidden);
  }
  let loading = false;
  async function getRankings() {
    if (rankBook || loading) return;
    loading = true;
    const pending = one('.pending');
    const choice = pointRequest;
    pending.textContent = 'Loading rankings…';
    try {
      const data = await request(base + 'rankings.json');
      const book = unpack(data);
      if (!data.ratingVersion) {
        rescoreShortlist(book, 0, spots);
        rescoreShortlist(book, 1, await coastPoints());
      }
      rankBook = book;
      list(choice === pointRequest);
    } catch (error) {
      console.error(error);
      const retry = document.createElement('button');
      retry.type = 'button';
      retry.textContent = 'Try again';
      retry.onclick = getRankings;
      pending.replaceChildren('Rankings couldn’t load. ', retry);
    } finally {
      loading = false;
    }
  }
  const span = (text, cls) => {
    const el = document.createElement('span');
    el.className = cls;
    el.textContent = text;
    return el;
  };
  function coordinates(la, ln, decimals = 2) {
    const coord = (v, pos, neg) => Math.abs(v).toFixed(decimals) + '°' + (v < 0 ? neg : pos);
    return coord(la, 'N', 'S') + ' ' + coord(ln, 'E', 'W');
  }
  function labelOf(id) {
    const [name, region, la, ln] = rankBook.names[id];
    if (source === 0) return [name, region];
    const label = name.replace(/, [^,]+$/, '');
    const area = region === 'United States of America' ? 'US' : region;
    const position = coordinates(la, ln);
    if (/^coast\b/i.test(label)) return [position, area === 'unknown' ? '' : area];
    const repeated = rankBook.rows[1][mode ? count - 1 + mode : hourToIndex(rankHour)].some((ref) => {
      const other = mode ? ref[0] : ref;
      return other !== id && rankBook.names[other][0].replace(/, [^,]+$/, '') === label;
    });
    return [
      label.replace(/^near /, 'Near '),
      area === 'unknown' ? position : repeated ? area + ' · ' + position : area,
    ];
  }
  function rankSpot(id) {
    const [, , la, ln, o] = rankBook.names[id];
    const [n, r] = labelOf(id);
    return spots.find((s) => s.la === la && s.ln === ln && s.n === n) ?? { n, r, la, ln, o };
  }
  // Change selection in place. Rebuilding the table here would lose the
  // scroll position and keyboard focus on every click.
  function markRank() {
    for (const row of all('.ranktable tbody tr')) {
      const selected = Number(row.dataset.id) === selectedRank;
      row.classList.toggle('on-map', selected);
      row.querySelector('.destination').setAttribute('aria-pressed', String(selected));
    }
  }
  function list(selectFirst = true) {
    if (!pumping) return;
    all('[data-source]').forEach((el) =>
      el.setAttribute('aria-pressed', String(+el.dataset.source === source)),
    );
    all('[data-mode]').forEach((el) => el.setAttribute('aria-pressed', String(+el.dataset.mode === mode)));
    one('.peakhead').hidden = !mode;

    if (!rankBook) return;
    const result = rankBook.rows[source][mode ? count - 1 + mode : hourToIndex(rankHour)];
    const tbody = one('.ranktable tbody');
    const limit = 8,
      offset = page * limit;
    tbody.replaceChildren();
    const rows = result.slice(offset, offset + limit);
    one('.rank-scroll').scrollTop = 0;
    rows.forEach((ref, n) => {
      const [id, k] = mode ? ref : [ref, hourToIndex(rankHour)];
      const [name, region] = labelOf(id);
      const [h, period, d, s, b] = rankBook.read(id, k);
      const tr = tbody.insertRow();
      tr.dataset.id = id;
      tr.insertCell().textContent = offset + 1 + n;
      const link = document.createElement('button');
      link.type = 'button';
      link.className = 'destination';
      const small = document.createElement('small');
      small.textContent = region;
      link.append(name, small);
      link.setAttribute('aria-label', 'Forecast for ' + [name, region].filter(Boolean).join(', '));
      tr.insertCell().append(link);
      const waves = tr.insertCell(),
        wind = tr.insertCell();
      waves.append(h.toFixed(1) + ' ft ', span(period + ' s  ' + bearing(d), 'subval'));
      wind.append(s + ' mph ', span(windBearing(s, b), 'subval'));
      if (mode) {
        const [day, date, hour] = when(k);
        tr.insertCell().append(day + ' ' + date.split(' ')[1] + ' ', span(hour, 'subval'));
      }
      tr.addEventListener('click', () => {
        link.focus({ preventScroll: true });
        openRank(id, FORECAST_HOURS[k]);
      });
    });
    one('.rankpages>span').textContent =
      'Global  ·  ' + (offset + 1) + '–' + Math.min(offset + limit, result.length) + ' of ' + result.length;
    one('.prev').disabled = page <= 0;
    one('.next').disabled = offset + limit >= result.length;
    const stamp = mode
      ? eastern[mode === 1 ? 0 : count].date +
        ' – ' +
        eastern[mode === 1 ? count - 1 : eastern.length - 1].date +
        ' ET'
      : eastern[hourToIndex(rankHour)].label;
    one('.ranknote').textContent = [
      stamp,
      source && 'Mysto samples',
      mode === 2 && '6-hour steps · Lower confidence',
    ]
      .filter(Boolean)
      .join(' · ');
    one('.pending').hidden = true;
    one('.rankbody').hidden = false;
    if (selectFirst && rows.length) {
      const [id, k] = mode ? rows[0] : [rows[0], hourToIndex(rankHour)];
      openRank(id, FORECAST_HOURS[k]);
    } else markRank();
  }
  one('.ranktable tbody').addEventListener('keydown', (e) => {
    if (!['ArrowDown', 'ArrowUp'].includes(e.key)) return;
    const row = e.target.closest('tr');
    const next = e.key === 'ArrowDown' ? row?.nextElementSibling : row?.previousElementSibling;
    const button = next?.querySelector('button');
    e.preventDefault();
    if (!button) return;
    const frame = one('.rank-scroll');
    const bounds = frame.getBoundingClientRect();
    const rect = next.getBoundingClientRect();
    const top = bounds.top + one('.ranktable thead').offsetHeight;
    if (rect.top < top) frame.scrollTop += rect.top - top;
    if (rect.bottom > bounds.bottom) frame.scrollTop += rect.bottom - bounds.bottom;
    button.click();
  });
  function readings(r) {
    const [hs, period, dir, speed, from] = r;
    const wv = hs
      ? hs.toFixed(1) + ' ft  ·  ' + Math.round(period) + ' s  ·  ' + fromDirection(dir)
      : 'Unavailable';
    const wd = calm(speed) ? 'Calm' : Math.round(speed) + ' mph  ·  ' + fromDirection(from);
    for (const [key, value, detail, text] of [
      [
        '.waves',
        hs ? hs.toFixed(1) + ' ft' : '—',
        hs ? Math.round(period) + ' s · ' + bearing(dir) : 'Unavailable',
        wv,
      ],
      ['.winds', Math.round(speed) + ' mph', windBearing(speed, from), wd],
    ]) {
      one('.station ' + key).replaceChildren(span(value, 'amount'), span(detail, 'detail'));
      one('.reading ' + key).textContent = text;
    }
    if (hs) {
      const descriptor = span(waveSize(hs), 'wave-size');
      descriptor.title =
        'Offshore wave height · Small under 3 ft · Medium 3 to under 6 ft · Large 6 to under 12 ft · Very large 12 ft and above';
      one('.station .waves .amount').append(descriptor);
    }
    one('.winds').parentElement.style.setProperty('--quantity', hue(speed));
    one('.waves').parentElement.style.setProperty('--quantity', hue(hs, true));
    return one('time').textContent + '. Wind ' + wd + '. Offshore waves ' + wv + '.';
  }

  function drawDays(bar, days, series, onPick) {
    bar.replaceChildren();
    const compact = days.length > 7;
    // Keep very short boundary days tappable.
    bar.style.setProperty(
      '--columns',
      days
        .map((d) => 'minmax(' + (compact ? '11%' : '12%') + ', ' + (d.last - d.first + 1) + 'fr)')
        .join(' '),
    );
    for (const d of days) {
      const button = document.createElement('button');
      button.type = 'button';
      button.setAttribute('aria-label', d.weekday + ', ' + d.date);
      button.append(d.weekday, span(' ' + d.day, 'long'));
      button.onclick = () => {
        const score = dayScores?.[days.indexOf(d)];
        onPick(score?.i ?? sameHour(series, d, visible - first));
        one('.quiet').textContent = track.getAttribute('aria-valuetext');
      };
      bar.append(button);
    }
  }
  function highlight(bar, days, k) {
    all(bar + ' .days button').forEach((el, i) =>
      el.setAttribute('aria-pressed', String(days[i].first <= k && k <= days[i].last)),
    );
  }
  function syncPlots() {
    if (!inspecting || !activeRows) return;
    const day = mapDays.find((d) => d.first <= visible - first && d.last >= visible - first);
    const range = plotWeek ? mapDays : day;
    if (plotted !== range) {
      plotted = range;
      plotStart = plotWeek ? first : first + day.first;
      const stop = plotWeek ? end : first + day.last + 1;
      field.max = stop - plotStart - 1;
      drawCharts(
        activeRows.slice(plotStart, stop),
        times.slice(plotStart, stop),
        plotWeek,
        visible - plotStart,
        waveTop,
        windTop,
      );
    } else movePlots(visible - plotStart);
    field.value = visible - plotStart;
    field.setAttribute('aria-valuetext', track.getAttribute('aria-valuetext'));
  }
  all('[data-span]').forEach(
    (btn) =>
      (btn.onclick = () => {
        plotWeek = btn.dataset.span === 'week';
        all('[data-span]').forEach((el) => el.setAttribute('aria-pressed', String(el === btn)));
        syncPlots();
      }),
  );
  function mapHour(i) {
    visible = clamp(i, first, end - 1);
    track.value = visible - first;
    printHour(visible);
    highlight('.maptime', mapDays, visible - first);
    if (pumping && !mode && visible <= BASE_END && hourToIndex(visible) !== hourToIndex(rankHour)) {
      rankHour = visible;
      page = 0;
      list(false);
    }
    const speech = spot.n + ', ' + (activeRows ? readings(activeRows[visible]) : 'Loading…');
    track.setAttribute('aria-valuetext', speech);
    canvas.setAttribute(
      'aria-label',
      (layer ? 'Wave direction and height' : 'Wind direction and speed') +
        (isWorld ? ' worldwide, north up. ' : ' off New York and New Jersey. ') +
        speech,
    );
    if (activeRows) {
      summary(one('.map-ratings'), mapDays, dayScores, visible - first, spot, one('.grade'));
      syncPlots();
    }
    if (!isWorld) one('.world').href = layer ? '/?layer=waves' : '/';
    const index = visible <= BASE_END ? visible / 3 : count - 1 + (visible - BASE_END) / 6;
    sea.show(index, layer);
  }
  function rateMap() {
    const week = activeRows.slice(first, end);
    waveTop = waveCeiling(week);
    windTop = windCeiling(week);
    dayScores = decorateDays(one('.maptime .days'), week, mapTimes, mapDays, spot, waveTop);
    plotted = null;
    one('.map-ratings').hidden = false;
    one('.trends').hidden = !inspecting;
  }
  async function spotForecast(s) {
    const path = base.slice(0, -1);
    const data = await computeForecast(s.la, s.ln, path);
    if ((s.shore || spots.includes(s)) && data.hours.every((h) => !h.swellHeightM)) {
      const nearby = await nearbyWaves(path, s.la, s.ln).catch(() => null);
      s.waveKm = nearby?.km;
      if (nearby)
        nearby.waves.forEach((wave, k) => {
          if (wave) Object.assign(data.hours[k], wave);
        });
    }
    return hourly(
      data.hours.map((h) => [
        h.swellHeightM / 0.3048,
        h.swellPeriod,
        h.swellDir,
        h.windSpeedMs * 2.23694,
        h.windDir,
      ]),
    );
  }
  async function chooseSpot(s, { focus = 'nearby', inspect = true, rankedRows, rankId } = {}) {
    cancelPick();
    const id = ++pointRequest;
    if (pumping) {
      if (rankId != null || s !== spot) selectedRank = rankId ?? null;
      markRank();
    }
    spot = s;
    inspecting = inspect;
    activeRows = rankedRows || null;
    dayScores = null;
    const localIndex = local.indexOf(s);
    const localRows = bySpot[localIndex];
    one('.station h3').textContent = s.n;
    one('.region').textContent = s.r || '';
    daysAt(s);
    if (localRows && end <= localRows.length) activeRows = localRows;
    layout();
    if (isWorld) sea.highlight(s, inspect ? focus : null);
    else sea.fit();
    one('.station .winds').textContent = '…';
    one('.station .waves').textContent = '…';
    one('.station .grade').textContent = '…';
    one('.station .grade').style.color = '';
    if (activeRows) rateMap();
    mapHour(visible);
    if (inspect && !pumping && one('.toolbar').getBoundingClientRect().top < 0)
      one('.toolbar').scrollIntoView();
    if (activeRows) one('.quiet').textContent = track.getAttribute('aria-valuetext');
    if (localRows && activeRows === localRows) return;
    try {
      // Keep the small ranking series on screen until point data is ready.
      const [data] = await Promise.all([spotForecast(s).catch(() => null), bearingFor(s)]);
      if (id !== pointRequest) return;
      if (data) activeRows = data;
      if (!activeRows) throw Error('Point forecast unavailable');
      rateMap();
      mapHour(visible);
      one('.quiet').textContent = track.getAttribute('aria-valuetext');
    } catch (error) {
      if (id !== pointRequest) return;
      one('.station .winds').textContent = 'Unavailable';
      one('.station .waves').textContent = 'Unavailable';
      one('.station .grade').textContent = '—';
      one('.quiet').textContent = 'Point forecast unavailable';
      console.warn(error);
    }
  }
  function layout() {
    one('.workspace').classList.toggle('inspecting', inspecting || pumping);
    one('.workspace').classList.toggle('ranking', pumping);
    one('.leaders').hidden = !pumping;
    one('.map-ratings').hidden = !activeRows;
    one('.trends').hidden = !inspecting || !activeRows;
    one('.close').hidden = !inspecting || pumping;
    one('.open').hidden = inspecting || pumping;
    one('.window-note').hidden = end <= BASE_END + 1;
    one('.directionnote').hidden = !inspecting;
    one('.directionnote').textContent =
      end > BASE_END + 1
        ? 'Extended forecast · 6-hour model steps · lower confidence'
        : 'Arrows show travel · Bearings show origin';
    all('[data-layer]').forEach((el) => el.setAttribute('aria-pressed', String(+el.dataset.layer === layer)));
    one('.pumping').setAttribute('aria-pressed', String(pumping));
    syncMotion();
  }
  function openRank(id, hour) {
    const destination = rankSpot(id);
    visible = hour;
    chooseSpot(destination, {
      focus: 'region',
      rankId: id,
      rankedRows: hourly(FORECAST_HOURS.map((_, i) => rankBook.read(id, i))),
    });
  }
  function rankings() {
    cancelPick();
    if (!isWorld) {
      const query = new URLSearchParams({ rankings: 1, hour: visible });
      if (layer) query.set('layer', 'waves');
      location.assign('/?' + query);
      return;
    }
    pumping = !pumping;
    if (pumping) {
      rankHour = visible <= BASE_END ? visible : run.hour;
      if (rankBook) list();
      else getRankings();
    }
    layout();
    resize();
  }
  function setTrack() {
    one('.ticks').replaceChildren();
    one('.maptime .days').classList.remove('rated');
    track.max = mapTimes.length - 1;
    track.step = 1;
    track.setAttribute('aria-label', 'Hourly map forecast');
    drawDays(one('.maptime .days'), mapDays, mapTimes, (i) => mapHour(first + i));
    for (const day of mapDays.slice(1)) {
      const mark = document.createElement('i');
      mark.style.left = ((day.first - 0.5) / (mapTimes.length - 1)) * 100 + '%';
      one('.ticks').append(mark);
    }
  }
  track.addEventListener('input', () => mapHour(first + track.valueAsNumber));
  field.addEventListener('input', () => mapHour(plotStart + field.valueAsNumber));
  all('[data-layer]').forEach((b) =>
    b.addEventListener('click', () => {
      layer = +b.dataset.layer;
      colorKey();
      layout();
      mapHour(visible);
    }),
  );
  one('.motion').addEventListener('click', () => {
    play = !play;
    syncMotion();
  });
  one('.this-week').addEventListener('click', () => {
    visible = run.hour;
    chooseSpot(spot, { inspect: inspecting, focus: null });
  });
  one('.open').addEventListener('click', () => {
    chooseSpot(spot);
    one('.close').focus({ preventScroll: true });
  });
  one('.close').addEventListener('click', () => {
    cancelPick();
    inspecting = false;
    layout();
    sea.fit();
    one('.open').focus({ preventScroll: true });
  });
  one('.dismiss-ranks').addEventListener('click', () => {
    rankings();
    one('.pumping').focus({ preventScroll: true });
  });
  one('.pumping').addEventListener('click', rankings);
  all('[data-source]').forEach((b) =>
    b.addEventListener('click', () => {
      source = +b.dataset.source;
      page = 0;
      list();
    }),
  );
  all('[data-mode]').forEach((b) =>
    b.addEventListener('click', () => {
      mode = +b.dataset.mode;
      page = 0;
      list();
    }),
  );
  one('.prev').addEventListener('click', () => {
    page = Math.max(0, page - 1);
    list();
  });
  one('.next').addEventListener('click', () => {
    page++;
    list();
  });
  document.addEventListener('visibilitychange', syncMotion);

  let zoomToSpot = false;
  if (isWorld && params.has('lat') && params.has('lon')) {
    const la = Number(params.get('lat')),
      ln = Number(params.get('lon'));
    if (Math.abs(la) <= 85 && Math.abs(ln) <= 180) {
      spot = spots.find((s) => s.la === la && s.ln === ln) ?? {
        n: la.toFixed(2) + '°, ' + ln.toFixed(2) + '°',
        la,
        ln,
      };
      zoomToSpot = true;
    }
  }
  colorKey();
  if (isWorld && params.has('rankings')) {
    const hour = Number(params.get('hour'));
    if (Number.isInteger(hour) && hour >= 0 && hour <= BASE_END) visible = hour;
    chooseSpot(spot, { inspect: false });
    rankings();
    history.replaceState(null, '', layer ? '/?layer=waves' : '/');
  } else chooseSpot(spot, { inspect: zoomToSpot, focus: 'region' });
  function resize() {
    sea.fit();
    plotted = null;
    syncPlots();
  }
  // Rating text can wrap as hours change. Refit only if the map changes size.
  if (window.ResizeObserver) new ResizeObserver(resize).observe(canvas);
  else window.addEventListener('resize', resize);
  document.fonts?.ready.then(resize);
  if (window.IntersectionObserver)
    new IntersectionObserver(([entry]) => {
      inView = entry.isIntersecting;
      syncMotion();
    }).observe(canvas);
  reduced.addEventListener?.('change', () => {
    if (reduced.matches) {
      play = false;
      syncMotion();
    }
  });
}

const priority = [
  'Rockaway Beach',
  'Pipeline',
  'Nazaré',
  'Uluwatu',
  'Jeffreys Bay',
  'Mavericks',
  'Bells Beach',
  'Punta de Lobos',
  'Chiba',
  'Dakar',
  'Chicama',
  'Puerto Escondido',
  'Raglan',
  'Teahupoo',
  'Hossegor',
  'Taghazout',
  'Tofino',
  'Biarritz',
];
const normalize = (s) =>
  s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
function initFinder(spots, select) {
  const search = one('.spot-search');
  const results = one('.matches');
  const candidates = [...spots].sort(
    (a, b) => (priority.indexOf(a.n) + 1 || 100) - (priority.indexOf(b.n) + 1 || 100),
  );
  const matches = () => {
    const key = normalize(search.value.trim());
    const list = key ? candidates.filter((s) => normalize(s.n + ' ' + s.r).includes(key)) : candidates;
    results.replaceChildren();
    for (const s of list.slice(0, 7)) {
      const b = document.createElement('button');
      b.textContent = s.n + ' · ' + s.r;
      b.onclick = () => {
        results.hidden = true;
        search.value = '';
        select(s, { focus: 'region' });
      };
      results.append(b);
    }
    if (!list.length) results.textContent = 'No matching spots';
    results.hidden = false;
  };
  search.onfocus = search.oninput = matches;
  one('.finder').addEventListener('keydown', (e) => {
    const active = document.activeElement;
    if (e.key === 'Escape') {
      search.blur();
      results.hidden = true;
    }
    if (e.key === 'Enter' && active === search) results.querySelector('button')?.click();
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      if (active === search) results.firstElementChild?.focus();
      else
        (e.key === 'ArrowDown'
          ? active.nextElementSibling
          : active.previousElementSibling || search
        )?.focus();
    }
  });
  one('.finder').addEventListener('focusout', (e) => {
    if (!one('.finder').contains(e.relatedTarget)) results.hidden = true;
  });
  document.addEventListener('pointerdown', (e) => {
    if (!one('.finder').contains(e.target)) results.hidden = true;
  });
}
