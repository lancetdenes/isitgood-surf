import { hourly, hoursAt } from './hourly.js';
import { computeForecast, nearbyWaves } from './forecast.js';
import { decorateDays, localZone, summary } from './day-ratings.js';
import { nearestSpot } from './spot-snap.js';
import { readRun } from './forecast-run.js';
import { FORECAST_HOURS, hourToIndex, BASE_END } from './hours.js';
import {
  count,
  sample,
  clamp,
  hue,
  bearing,
  scales,
  ramp,
  timeline,
  daysFor,
  sameHour,
  validateGrid,
  unpack,
} from './outlook-data.js';
import { createField } from './outlook-field.js';
import { createCharts } from './outlook-charts.js';
const root = document.getElementById('ny-coast');
const one = (s) => root.querySelector(s);
const all = (s) => Array.from(root.querySelectorAll(s));
const stations = [
  ['Rockaway Beach', 'Rockaway', -73.81, 40.58],
  ['Fire Island', 'Fire Island', -73.16, 40.635],
  ['Montauk', 'Montauk', -71.94, 41.04],
  ['Asbury Park', 'Asbury Park', -73.99, 40.22],
];

const isWorld = !/^\/new-york\/?$/.test(location.pathname);
const params = new URLSearchParams(location.search);
one('.notice a').href = location.href;
if (isWorld) {
  one('.world-nav').hidden = false;
  one('.coastpage').classList.add('global');
  one('canvas').tabIndex = 0;
  document.title = 'World map — Is It Good?';
} else {
  one('.world').textContent = 'World map';
  one('.world').href = '/';
  document.title = 'New York — Is It Good?';
}
function pointURL(spot, layer) {
  const url = new URL('/world', location.href);
  url.searchParams.set('lat', spot.la);
  url.searchParams.set('lon', spot.ln);
  if (layer) url.searchParams.set('layer', 'waves');
  return url;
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
  const local = stations.map(([n, label, ln, la], i) => {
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
    dayScores;
  let chartSpot,
    chartScores,
    pointRequest = 0;
  let coastPromise;
  async function bearingFor(s) {
    if (Number.isFinite(s.o)) return;
    coastPromise ??= request('data/coast-points.json').catch(() => {
      coastPromise = null;
      return [];
    });
    const near = nearestSpot(await coastPromise, s.la, s.ln);
    if (near && near.km < (spots.includes(s)?40:15)) {
      s.o = near.spot.o;
      s.bearingKm=near.km
    }
  }
  function daysAt(s) {
    times = hoursAt(run.time, localZone(s));
    const dates = daysFor(times.slice(0, BASE_END + 1));
    const start = clamp(
      dates.findIndex((d) => d.last >= run.hour),
      0,
      Math.max(0, dates.length - 7),
    );
    const shown = dates.slice(start, start + 7);
    first = shown[0].first;
    end = shown.at(-1).last + 1;
    mapTimes = times.slice(first, end);
    mapDays = daysFor(mapTimes);
    visible = clamp(visible, first, end - 1);
    setTrack();
  }
  const bySpot = stations.map((s) =>
    hourly(grid.hours.map((_, i) => sample(grid, (s[2] - grid.west) * 4, (grid.north - s[3]) * 4, i))),
  );
  let layer = params.get('layer') === 'waves' ? 1 : 0,
    weekly = false,
    pumping = false,
    source = 0,
    mode = 0,
    page = 0,
    rankBook = null;
  let chartStart,
    chartTimes,
    chartDays,
    forecast,
    cursor,
    extended = false;
  const field = one('.probe'),
    track = one('.track'),
    canvas = one('canvas');
  const { drawCharts, movePlots } = createCharts(one('.chart'));
  const sea = isWorld
    ? module.createWorld(canvas, base, shore, spots, chooseSpot)
    : createField(canvas, grid, shore, layoutLabels);
  one('.map-ratings').onpick = (i) => mapHour(first + i);
  one('.chart .rating-line').onpick = pickChart;
  let inView = true;
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)');
  let play = !reduced.matches;
  function colorKey() {
    const { ticks, wash, ink, levels } = scales[layer];
    one('.keyname').textContent = layer ? 'Wave height (ft)' : 'Wind speed (mph)';
    one('.ramp').style.background = ramp(wash, levels);
    one('.ramp').style.setProperty('--ink-ramp', ramp(ink, levels));
    one('.ramp').innerHTML = ticks
      .map((v, i) => '<span style="left:' + v / levels.at(-1) * 100 + '%">' + v + (i === ticks.length - 1 ? '+' : '') + '</span>')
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
  const locations = (isWorld ? [] : stations).map((place, i) => {
    const btn = document.createElement('button');
    btn.className = 'port';
    btn.type = 'button';
    btn.textContent = place[1];
    btn.setAttribute('aria-label', place[0]);
    btn.addEventListener('click', () => {
      chooseSpot(local[i]);
    });
    one('.labels').appendChild(btn);
    return btn;
  });
  function layoutLabels({ left, top, scale, width, height }) {
    locations.forEach((btn, i) => {
      const p = stations[i];
      const x = ((p[2] + 75) * 1000 - left) * scale;
      const y = ((42 - p[3]) * 1318 - top) * scale;
      const narrow = width < 450;
      const ox = narrow ? [0, 4, 0, 4][i] : [0, 0, 0, 0][i];
      const oy = narrow ? [-24, 21, 21, 21][i] : [-30, -34, 21, 22][i];
      const cx = clamp(x + ox, btn.offsetWidth / 2 + 5, width - btn.offsetWidth / 2 - 5);
      const cy = clamp(y + oy, 18, height - 18);
      btn.style.left = cx + 'px';
      btn.style.top = cy + 'px';
      btn.style.setProperty('--dx', 'calc(50% + ' + (x - cx) + 'px)');
      btn.style.setProperty('--dy', 'calc(50% + ' + (y - cy) + 'px)');
    });
  }

  function syncMotion() {
    one('.motion span').textContent = play ? 'Pause' : 'Play';
    one('.motion').setAttribute('aria-label', play ? 'Pause' : 'Play');
    one('.motion path').setAttribute('d', play ? 'M2 1h2.7v10H2zM7.3 1H10v10H7.3z' : 'M2 1L11 6L2 11Z');

    sea.motion(play && !weekly && !pumping && inView && !document.hidden);
  }
  let loading = false;
  async function getRankings() {
    if (rankBook || loading) return;
    loading = true;
    const pending = one('.pending');
    pending.textContent = 'Loading rankings…';
    try {
      rankBook = unpack(await request(base + 'rankings.json'));
      list();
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
  const dot = (n, wave) => {
    const el = span('', 'ink');
    el.style.background = hue(n, wave);
    return el;
  };
  function labelOf(id) {
    const [name, region, la, ln] = rankBook.names[id];
    if (source === 0) return [name, region];
    const label = name.replace(/, [^,]+$/, '');
    const area = region === 'United States of America' ? 'US' : region;
    const coordinates =
      Math.abs(la).toFixed(2) +
      '°' +
      (la < 0 ? 'S' : 'N') +
      ' ' +
      Math.abs(ln).toFixed(2) +
      '°' +
      (ln < 0 ? 'W' : 'E');
    const repeated = rankBook.rows[1][mode ? count - 1 + mode : hourToIndex(visible)].some((ref) => {
      const other = mode ? ref[0] : ref;
      return other !== id && rankBook.names[other][0].replace(/, [^,]+$/, '') === label;
    });
    return [
      label.startsWith('coast ') ? 'Coast' : label.replace(/^near /, 'Near '),
      area === 'unknown' ? coordinates : repeated ? area + ' · ' + coordinates : area,
    ];
  }
  function list() {
    if (!pumping || weekly) return;
    one('.maptime').hidden = mode !== 0;
    all('[data-source]').forEach((el) =>
      el.setAttribute('aria-pressed', String(+el.dataset.source === source)),
    );
    all('[data-mode]').forEach((el) => el.setAttribute('aria-pressed', String(+el.dataset.mode === mode)));
    one('.peakhead').hidden = !mode;

    if (mode) {
      const a = eastern[mode === 1 ? 0 : count];
      const b = eastern[mode === 1 ? count - 1 : eastern.length - 1];
      one('time').textContent = a.date + ' – ' + b.date + '  ·  ET';
      one('time').removeAttribute('datetime');
    } else printHour(visible);
    if (!rankBook) return;
    const result = rankBook.rows[source][mode ? count - 1 + mode : hourToIndex(visible)];
    const tbody = one('.ranktable tbody');
    const limit = 8,
      offset = page * limit;
    tbody.replaceChildren();
    result.slice(offset, offset + limit).forEach((ref, n) => {
      const [id, k] = mode ? ref : [ref, hourToIndex(visible)];
      const [name, region] = labelOf(id);
      const [h, period, d, s, b] = rankBook.read(id, k);
      const tr = tbody.insertRow();
      tr.insertCell().textContent = offset + 1 + n;
      const link = document.createElement('button');
      link.type = 'button';
      link.className = 'destination';
      const small = document.createElement('small');
      small.textContent = region;
      link.append(name, small);
      link.setAttribute('aria-label', 'Forecast for ' + name + ', ' + region);
      tr.insertCell().append(link);
      const waves = tr.insertCell(),
        wind = tr.insertCell();
      waves.append(dot(h, true), h.toFixed(1) + ' ft ', span(period + ' s  ' + bearing(d), 'subval'));
      wind.append(dot(s, false), s + ' mph ', span(bearing(b), 'subval'));
      if (mode) {
        const [day, date, hour] = when(k);
        tr.insertCell().append(day + ' ' + date.split(' ')[1] + ' ', span(hour, 'subval'));
      }
      tr.addEventListener('click', () => {
        openWeek(id, FORECAST_HOURS[k]);
        one('.back').focus({ preventScroll: true });
      });
    });
    one('.rankpages>span').textContent =
      'Global  ·  ' + (offset + 1) + '–' + Math.min(offset + limit, result.length) + ' of ' + result.length;
    one('.prev').disabled = page <= 0;
    one('.next').disabled = offset + limit >= result.length;
    one('.ranknote').textContent =
      (source ? 'Mysto uses coastal sample points. ' : '') +
      (mode === 2 ? 'Extended forecast · 6-hour model steps · lower confidence.' : '');
    one('.ranknote').hidden = !one('.ranknote').textContent;
    one('.pending').hidden = true;
    one('.rankbody').hidden = false;
  }
  function readings(r) {
    const [hs, period, dir, speed, from] = r;
    const wv = hs
      ? hs.toFixed(1) + ' ft  ·  ' + Math.round(period) + ' s  ·  ' + bearing(dir)
      : 'Unavailable';
    const wd = Math.round(speed) + ' mph  ·  ' + bearing(from);
    all('.waves').forEach((el) => (el.textContent = wv));
    all('.winds').forEach((el) => (el.textContent = wd));
    one('.readout>span:first-child').style.setProperty('--quantity', hue(speed));
    one('.readout>span:last-child').style.setProperty('--quantity', hue(hs, true));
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
        const score = weekly
          ? chartScores?.[days.indexOf(d)]
          : pumping
            ? null
            : dayScores?.[days.indexOf(d)];
        onPick(score?.i ?? sameHour(series, d, weekly ? cursor : visible - first));
        one('.quiet').textContent = (weekly ? field : track).getAttribute('aria-valuetext');
      };
      bar.append(button);
    }
  }
  function highlight(bar, days, k) {
    all(bar + ' .days button').forEach((el, i) =>
      el.setAttribute('aria-pressed', String(days[i].first <= k && k <= days[i].last)),
    );
  }
  function pickChart(i) {
    cursor = clamp(i, 0, forecast.length - 1);
    if (!pumping) visible = cursor + chartStart;
    one('time').textContent = chartTimes[cursor].label;
    one('time').dateTime = chartTimes[cursor].time.toISOString();
    summary(one('.chart .rating-line'), chartDays, chartScores, cursor, chartSpot);
    field.value = cursor;
    field.setAttribute('aria-valuetext', readings(forecast[cursor]));
    highlight('.chart', chartDays, cursor);
    movePlots(cursor);
  }
  function mapHour(i) {
    visible = clamp(i, first, end - 1);
    if (pumping)
      visible = clamp(Math.round(visible / 3) * 3, Math.ceil(first / 3) * 3, Math.floor((end - 1) / 3) * 3);
    track.value = pumping ? visible - Math.ceil(first / 3) * 3 : visible - first;
    printHour(visible);
    highlight('.maptime', mapDays, visible - first);
    if (pumping) {
      track.setAttribute('aria-valuetext', one('time').textContent);
      list();
      return;
    }
    const speech = spot.n + ', ' + (activeRows ? readings(activeRows[visible]) : 'Loading…');
    track.setAttribute('aria-valuetext', speech);
    canvas.setAttribute(
      'aria-label',
      (layer ? 'Wave direction and height' : 'Wind direction and speed') +
        (isWorld ? ' worldwide, north up. ' : ' off New York and New Jersey. ') +
        speech,
    );
    if (activeRows) summary(one('.map-ratings'), mapDays, dayScores, visible - first, spot);
    one('.world').href = (isWorld ? '/new-york' : '/') + (layer ? '?layer=waves' : '');
    sea.show(visible / 3, layer);
  }
  function rateMap() {
    dayScores = decorateDays(one('.maptime .days'), activeRows.slice(first, end), mapTimes, mapDays, spot);
    one('.map-ratings').hidden = pumping || weekly;
  }
  async function spotForecast(s) {
    const index = local.indexOf(s);
    if (index !== -1) return bySpot[index];
    const path=base.slice(0,-1)
    const data = await computeForecast(s.la, s.ln, path);
    if(spots.includes(s)&&data.hours.every(h=>!h.swellHeightM)){
      const nearby=await nearbyWaves(path,s.la,s.ln).catch(()=>null)
      s.waveKm=nearby?.km
      if(nearby)nearby.waves.forEach((wave,k)=>{
        if(wave)Object.assign(data.hours[k],wave)
      })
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
  async function chooseSpot(s, center = false) {
    const id = ++pointRequest;
    spot = s;
    activeRows = null;
    dayScores = null;
    const localIndex = local.indexOf(s);
    if (isWorld) sea.highlight(s, center);
    else locations.forEach((el, n) => el.setAttribute('aria-pressed', String(n === localIndex)));
    one('.station h3').textContent = s.n;
    daysAt(s);
    one('.map-ratings').hidden = true;
    one('.open').disabled = true;
    one('.station .winds').textContent = '…';
    one('.station .waves').textContent = '…';
    mapHour(visible);
    try {
      if (localIndex !== -1) activeRows = bySpot[localIndex];
      else {
        const [data] = await Promise.all([spotForecast(s), bearingFor(s)]);
        if (id !== pointRequest) return;
        activeRows = data;
      }
      one('.open').disabled = false;
      if (!pumping && !weekly) {
        rateMap();
        mapHour(visible);
        one('.quiet').textContent = track.getAttribute('aria-valuetext');
      }
    } catch (error) {
      if (id !== pointRequest) return;
      one('.station .winds').textContent = 'Unavailable';
      one('.station .waves').textContent = 'Unavailable';
      one('.quiet').textContent = 'Point forecast unavailable';
      console.warn(error);
    }
  }
  function layout() {
    const onMap = !weekly && !pumping;
    one('.atlas').hidden = !onMap;
    one('.station').hidden = !onMap;
    one('.chart').hidden = !weekly;
    one('.leaders').hidden = !pumping || weekly;
    one('.maptime').hidden = weekly || (pumping && mode !== 0);
    one('.motion').hidden = !onMap;
    one('.map-ratings').hidden = !onMap || !activeRows;
    one('.directionnote').hidden = !weekly;
    one('.credit').hidden = !onMap;
    all('[data-layer]').forEach((el) =>
      el.setAttribute('aria-pressed', String(onMap && +el.dataset.layer === layer)),
    );
    one('.pumping').setAttribute('aria-pressed', String(pumping));
    syncMotion();
  }
  function openHome(isList) {
    pumping = isList;
    weekly = false;
    extended = false;
    layout();
    if (pumping) {
      setTrack();
      mapHour(visible);
      getRankings();
    } else {
      colorKey();
      if (!activeRows) chooseSpot(spot);
      else {
        setTrack();
        rateMap();
        mapHour(visible);
      }
    }
  }
  function redrawCharts() {
    drawCharts(forecast, chartDays, 24, cursor);
  }
  function openWeek(id, k) {
    pumping = id != null;
    weekly = true;
    extended = pumping && mode === 2;
    chartStart = pumping ? (extended ? BASE_END : 0) : first;
    const stop = pumping ? (extended ? times.length : BASE_END + 1) : end;
    if (pumping) {
      const [n, r, la, ln] = rankBook.names[id];
      chartSpot = spots.find((s) => s.la === la && s.ln === ln) ?? { n, r, la, ln };
    } else chartSpot = spot;
    chartTimes = hoursAt(run.time, localZone(chartSpot)).slice(chartStart, stop);
    one('.see-world').hidden = !pumping;
    one('.see-world').href = pointURL(chartSpot, layer);
    chartDays = daysFor(chartTimes);
    cursor = k - chartStart;
    forecast = pumping
      ? hourly(FORECAST_HOURS.map((_, i) => rankBook.read(id, i))).slice(chartStart, stop)
      : activeRows.slice(chartStart, stop);
    drawDays(one('.chart .days'), chartDays, chartTimes, pickChart);
    const here = chartSpot;
    function rateChart() {
      chartScores = decorateDays(one('.chart .days'), forecast, chartTimes, chartDays, here);
      summary(one('.chart .rating-line'), chartDays, chartScores, cursor, here);
    }
    rateChart();
    // Rankings ship compact curves. Refine the open spot with the same
    // full-precision point data used by the map, ignoring late responses.
    const opened = chartTimes;
    if (pumping)
      Promise.all([spotForecast(here).catch(() => null), bearingFor(here)]).then(([rows]) => {
        if (!weekly || opened !== chartTimes) return;
        if (rows) forecast = rows.slice(chartStart, stop);
        rateChart();
        redrawCharts();
        pickChart(cursor);
      });
    field.setAttribute('aria-label', 'Hourly surf forecast');
    field.max = forecast.length - 1;
    one('.back').textContent = pumping ? '← Rankings' : '← Map';
    one('.charthead h3').textContent = pumping ? labelOf(id).filter(Boolean).join(', ') : spot.n;
    one('.directionnote').textContent = extended
      ? 'Extended forecast · 6-hour model steps'
      : 'Arrows show direction of travel';

    layout();
    redrawCharts();
    pickChart(cursor);
  }
  function setTrack() {
    one('.ticks').replaceChildren();
    one('.maptime .days').classList.remove('rated');
    track.max = pumping ? Math.floor((end - 1) / 3) * 3 - Math.ceil(first / 3) * 3 : mapTimes.length - 1;
    track.step = pumping ? 3 : 1;
    track.setAttribute('aria-label', pumping ? 'Ranking time in three-hour steps' : 'Hourly map forecast');
    drawDays(one('.maptime .days'), mapDays, mapTimes, (i) => {
      page = 0;
      mapHour(first + i);
    });
    for (const day of mapDays.slice(1)) {
      const mark = document.createElement('i');
      mark.style.left = ((day.first - 0.5) / (mapTimes.length - 1)) * 100 + '%';
      one('.ticks').append(mark);
    }
  }
  track.addEventListener('input', () => {
    page = 0;
    mapHour((pumping ? Math.ceil(first / 3) * 3 : first) + track.valueAsNumber);
  });
  field.addEventListener('input', () => pickChart(field.valueAsNumber));
  all('[data-layer]').forEach((b) =>
    b.addEventListener('click', () => {
      layer = +b.dataset.layer;
      openHome(false);
    }),
  );
  one('.motion').addEventListener('click', () => {
    play = !play;
    syncMotion();
  });
  one('.open').addEventListener('click', () => {
    openWeek(null, visible);
    one('.back').focus({ preventScroll: true });
  });
  one('.back').addEventListener('click', () => {
    openHome(pumping);
    one(pumping ? '.pumping' : '.open').focus({ preventScroll: true });
  });
  one('.pumping').addEventListener('click', () => {
    openHome(true);
  });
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
  openHome(false);
  if (zoomToSpot) sea.highlight(spot, true);
  function resize() {
    if (weekly) redrawCharts();
    else if (!pumping) sea.fit();
  }
  if (window.ResizeObserver) new ResizeObserver(resize).observe(one('.measure'));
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
