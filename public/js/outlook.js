import { readRun } from './forecast-run.js';
import { hourToIndex, BASE_END } from './hours.js';
import {
  count,
  sample,
  clamp,
  hue,
  bearing,
  stops,
  levels,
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
  const [manifest, path] = await Promise.all([request(MANIFEST_URL), request('assets/bight.path', 'text')]);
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
  init(run, grid, new Path2D(path), base);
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

function init(run, grid, shore, base) {
  const times = timeline(run.time);
  let visible = hourToIndex(run.hour);
  // Show seven calendar days from the local forecast day. Rankings keep
  // the complete model windows, including both partial boundary days.
  const dates = daysFor(times.slice(0, count));
  const firstDay = clamp(
    dates.findIndex((d) => d.last >= visible),
    0,
    Math.max(0, dates.length - 7),
  );
  const shown = dates.slice(firstDay, firstDay + 7);
  const first = shown[0].first,
    end = shown.at(-1).last + 1;
  const mapTimes = times.slice(first, end),
    mapDays = daysFor(mapTimes);
  const bySpot = stations.map((s) =>
    grid.hours.map((_, i) => sample(grid, (s[2] - grid.west) * 4, (grid.north - s[3]) * 4, i)),
  );
  let place = 0,
    layer = 0,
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
  const sea = createField(canvas, grid, shore, layoutLabels);
  let inView = true;
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)');
  let play = !reduced.matches;
  function colorKey() {
    const ticks = layer ? [0, 3, 6, 9, 12] : [0, 10, 20, 30, 40];
    one('.keyname').textContent = layer ? 'Wave height (ft)' : 'Wind speed (mph)';
    one('.ramp').style.background =
      'linear-gradient(to right,' +
      levels.map((t, i) => 'rgb(' + stops[i].join(',') + ') ' + t * 100 + '%').join(',') +
      ')';
    one('.ramp').innerHTML = ticks
      .map((v, i) => '<span style="left:' + i * 25 + '%">' + v + (i === 4 ? '+' : '') + '</span>')
      .join('');
  }

  function printHour(i) {
    one('time').textContent = times[i].label;
    one('time').dateTime = times[i].time.toISOString();
  }
  function when(i) {
    const t = times[i];
    return [t.weekday, t.date, t.clock];
  }
  const locations = stations.map((place, i) => {
    const btn = document.createElement('button');
    btn.className = 'port';
    btn.type = 'button';
    btn.textContent = place[1];
    btn.setAttribute('aria-label', place[0]);
    btn.addEventListener('click', () => {
      selectStation(i);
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
    const repeated = rankBook.rows[1][mode ? count - 1 + mode : visible].some((ref) => {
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
      const a = times[mode === 1 ? 0 : count];
      const b = times[mode === 1 ? count - 1 : times.length - 1];
      one('time').textContent = a.date + ' – ' + b.date + '  ·  ET';
      one('time').removeAttribute('datetime');
    } else printHour(visible);
    if (!rankBook) return;
    const result = rankBook.rows[source][mode ? count - 1 + mode : visible];
    const tbody = one('.ranktable tbody');
    const limit = 8,
      offset = page * limit;
    tbody.replaceChildren();
    result.slice(offset, offset + limit).forEach((ref, n) => {
      const [id, k] = mode ? ref : [ref, visible];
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
        openWeek(id, k);
        one('.back').focus({ preventScroll: true });
      });
    });
    one('.rankpages>span').textContent =
      'Global  ·  ' + (offset + 1) + '–' + Math.min(offset + limit, result.length) + ' of ' + result.length;
    one('.prev').disabled = page <= 0;
    one('.next').disabled = offset + limit >= result.length;
    one('.ranknote').textContent =
      (source ? 'Mysto uses coastal sample points. ' : '') +
      (mode === 2 ? 'Extended forecast · 6-hour steps · lower confidence.' : '');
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
        onPick(sameHour(series, d, weekly ? cursor : visible - first));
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
    printHour(cursor + chartStart);
    field.value = cursor;
    field.setAttribute('aria-valuetext', readings(forecast[cursor]));
    highlight('.chart', chartDays, cursor);
    movePlots(cursor);
  }
  function mapHour(i) {
    visible = clamp(i, first, end - 1);
    track.value = visible - first;
    printHour(visible);
    highlight('.maptime', mapDays, visible - first);
    if (pumping) {
      track.setAttribute('aria-valuetext', one('time').textContent);
      list();
      return;
    }
    const speech = stations[place][0] + ', ' + readings(bySpot[place][visible]);
    track.setAttribute('aria-valuetext', speech);
    canvas.setAttribute(
      'aria-label',
      (layer ? 'Wave direction and height' : 'Wind direction and speed') +
        ' off Long Island and New Jersey, north up. ' +
        speech,
    );

    sea.show(visible, layer);
  }
  function selectStation(i) {
    place = i;
    locations.forEach((el, n) => el.setAttribute('aria-pressed', String(n === place)));
    one('.station h3').textContent = stations[place][0];
    mapHour(visible);
    one('.quiet').textContent = track.getAttribute('aria-valuetext');
  }
  function layout() {
    const onMap = !weekly && !pumping;
    one('.atlas').hidden = !onMap;
    one('.station').hidden = !onMap;
    one('.chart').hidden = !weekly;
    one('.leaders').hidden = !pumping || weekly;
    one('.maptime').hidden = weekly || (pumping && mode !== 0);
    one('.motion').hidden = !onMap;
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
      mapHour(visible);
      getRankings();
    } else {
      colorKey();
      selectStation(place);
    }
  }
  function redrawCharts() {
    drawCharts(forecast, chartDays, extended ? 4 : 8, cursor);
  }
  function openWeek(id, k) {
    pumping = id != null;
    weekly = true;
    extended = pumping && mode === 2;
    chartStart = pumping ? (extended ? count - 1 : 0) : first;
    const stop = pumping ? (extended ? times.length : count) : end;
    chartTimes = times.slice(chartStart, stop);
    chartDays = daysFor(chartTimes);
    cursor = k - chartStart;
    forecast = pumping
      ? chartTimes.map((_, i) => rankBook.read(id, i + chartStart))
      : bySpot[place].slice(chartStart, stop);
    drawDays(one('.chart .days'), chartDays, chartTimes, pickChart);
    field.setAttribute(
      'aria-label',
      extended ? 'Forecast time in six-hour steps' : 'Forecast time in three-hour steps',
    );
    field.max = forecast.length - 1;
    one('.back').textContent = pumping ? '← Rankings' : '← Map';
    one('.charthead h3').textContent = pumping
      ? labelOf(id).filter(Boolean).join(', ')
      : stations[place][0];
    one('.directionnote').textContent = extended
      ? 'Extended forecast · 6-hour steps'
      : 'Arrows show direction of travel';

    layout();
    redrawCharts();
    pickChart(cursor);
  }
  track.max = mapTimes.length - 1;
  drawDays(one('.maptime .days'), mapDays, mapTimes, (i) => {
    page = 0;
    mapHour(first + i);
  });
  for (const day of mapDays.slice(1)) {
    const mark = document.createElement('i');
    mark.style.left = ((day.first - 0.5) / (mapTimes.length - 1)) * 100 + '%';
    one('.ticks').append(mark);
  }
  track.addEventListener('input', () => {
    page = 0;
    mapHour(first + track.valueAsNumber);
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

  openHome(false);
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
