import { loadMapWindow } from './forecast.js';
import { nearestSpot } from './spot-snap.js';
import { GridStore } from './grid-store.js';
import { FORECAST_HOURS, BASE_END } from './hours.js';
import { mixFlow } from './hourly.js';
import { clamp } from './outlook-data.js';
import { createField } from './outlook-field.js';
import { normLon180 } from './coastline-shared.js';
import { parseCoastlineBinary } from '../data/scripts/lib/coastline-binary.js';
import { viewport, mercator, latitude, prepareRings, packRings, drawLand, flowAt } from './world-geometry.js';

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
export function createWorld(canvas, base, overview, spots, select) {
  const root = canvas.closest('.atlas');
  const one = (s) => root.querySelector(s);
  const labels = one('.labels');
  const search = one('.spot-search');
  const results = one('.matches');
  const status = one('.world-status');
  const store = new GridStore({
    concurrency: 2,
    maxBytes: 64 * 1024 * 1024,
    maxRawBytes: 32 * 1024 * 1024,
  });
  const coarse = packRings(prepareRings(overview));
  let detail = null,
    requested = false;
  let view,
    zoom = 1,
    lon = 2,
    lat = 16,
    selected;
  let data,
    mode,
    target,
    latestGlobal,
    region,
    regionTimer,
    regionRequest,
    timer,
    redraw,
    finish,
    dragging = false,
    scrubbing = false,
    settle,
    prefetch;
  const candidates = [...spots].sort(
    (a, b) => (priority.indexOf(a.n) + 1 || 100) - (priority.indexOf(b.n) + 1 || 100),
  );
  const field = createField(canvas, null, null, null, {
    draw(pen, width, height) {
      view = viewport(width, height, lon, lat, zoom);
      drawLand(pen, zoom >= 10 && detail ? detail : coarse, view, dragging);
      markSpots();
      if (zoom >= 8 && !requested) loadDetail();
      if (data?.region && !data.region.covers(view)) {
        // Never repeat a regional crop across a wider viewport.
        data = latestGlobal?.layer === mode ? latestGlobal : null;
        status.hidden = false;
        status.textContent = 'Updating map…';
        const previous = target;
        queueMicrotask(() => {
          if (previous === target) show(previous.index, previous.layer, true);
        });
      }
      canvas.dataset.cache = region?.covers(view) ? 'week' : 'frames';
      if (!dragging) prepareWindow();
    },
    view: () => view,
    ready: () => !!data,
    moving: () => dragging || scrubbing,
    size: () => clamp(0.73 + Math.log2(zoom) * 0.055, 0.73, 1),
    flow: (x, y) => {
      // Streamlines start outside the screen. Hold the edge vector there
      // instead of wrapping a cropped grid around its own longitude seam.
      const coord = data.region
        ? view.unproject(clamp(x, 0, view.width), clamp(y, 0, view.height))
        : view.unproject(x, y);
      if (data.region) coord[0] = data.region.unwrap(coord[0]);
      const a = flowAt(data.grids[0], mode, ...coord);
      return data.f ? mixFlow(a, flowAt(data.grids[1], mode, ...coord), data.f, mode) : a;
    },
  });
  function allowsPrefetch() {
    const connection = navigator.connection;
    return !connection?.saveData && !['slow-2g', '2g'].includes(connection?.effectiveType);
  }
  function prepareWindow() {
    clearTimeout(regionTimer);
    if (zoom < 32 || !allowsPrefetch() || region?.covers(view) || regionRequest) return;
    regionTimer = setTimeout(async () => {
      if (document.hidden || !canvas.offsetWidth) return;
      const controller = new AbortController();
      regionRequest = controller;
      try {
        const next = await loadMapWindow(base + 'points.bin', view, controller.signal);
        if (controller.signal.aborted || !next?.covers(view)) return;
        region = next;
        canvas.dataset.cache = 'week';
        clearTimeout(prefetch);
        if (!status.hidden) show(target.index, target.layer, true);
      } catch {
        // A failed or interrupted optional crop leaves global grids usable.
        controller.abort();
      } finally {
        if (regionRequest === controller) regionRequest = null;
      }
    }, 380);
  }
  async function loadDetail() {
    requested = true;
    try {
      const response = await fetch('assets/coastline-hires.bin');
      if (!response.ok) return;
      const bytes = await response.arrayBuffer();
      if (typeof Worker === 'function') {
        const worker = new Worker(new URL('./world-coast-worker.js', import.meta.url), { type: 'module' });
        try {
          detail = await new Promise((resolve, reject) => {
            worker.onmessage = (e) => resolve(e.data);
            worker.onerror = reject;
            worker.postMessage(bytes, [bytes]);
          });
        } finally {
          worker.terminate();
        }
      } else {
        detail = packRings(prepareRings(parseCoastlineBinary(bytes)));
      }
      // A gesture already schedules the full redraw at its end.
      if (zoom >= 10 && !dragging) field.fit();
    } catch {
      /* The overview stays usable on limited connections. */
    }
  }
  function markSpots() {
    const used = [];
    const fragment = document.createDocumentFragment();
    const compact = view.width < 610;
    const limit = zoom < 1.9 ? (compact ? 6 : 14) : compact ? 10 : 22;
    for (const spot of [selected, ...candidates]) {
      if (!spot) continue;
      if (used.length >= limit) break;
      if (zoom < 2 && spot !== selected && !priority.includes(spot.n)) continue;
      const [x, y] = view.project(spot.ln, spot.la);
      if (x < 4 || y < 4 || x > view.width - 4 || y > view.height - 4) continue;
      const title = spot.n === 'Rockaway Beach' ? 'Rockaway' : spot.n;
      const half = Math.min(title.length * (compact ? 3.25 : 3.7) + 8, view.width * 0.36);
      const cx = clamp(x, half + 2, view.width - half - 2);
      const dy = y > view.height - 35 ? -17 : 17;
      const cy = y + dy;
      if (used.some((r) => Math.abs(cx - r.cx) < half + r.half + 7 && Math.abs(cy - r.cy) < 45)) continue;
      used.push({ cx, cy, half });
      const b = document.createElement('button');
      b.className = 'port';
      b.type = 'button';
      b.setAttribute('aria-label', spot.n);
      b.setAttribute('aria-pressed', String(spot === selected));
      b.textContent = title;
      b.style.left = cx + 'px';
      b.style.top = cy + 'px';
      b.style.setProperty('--dx', 'calc(50% + ' + (x - cx) + 'px)');
      b.style.setProperty('--dy', 'calc(50% + ' + -dy + 'px)');
      b.onclick = () => choose(spot);
      fragment.append(b);
    }
    labels.replaceChildren(fragment);
  }
  function go(x, y, z) {
    zoom = clamp(z, 1, 512);
    lon = normLon180(x);
    const max = Math.max(0, 180 - (canvas.offsetHeight * 180) / (canvas.offsetWidth * zoom));
    lat = latitude(clamp(mercator(y), -max, max));
    one('.minus').disabled = zoom <= 1;
    one('.plus').disabled = zoom >= 512;
    clearTimeout(regionTimer);
    regionRequest?.abort();
    regionRequest = null;
    dragging = true;
    if (!redraw)
      redraw = requestAnimationFrame(() => {
        redraw = 0;
        field.fit();
      });
    clearTimeout(finish);
    finish = setTimeout(() => {
      dragging = false;
      field.fit();
    }, 90);
  }
  function choose(spot, searchResult = false, distance = null) {
    results.hidden = true;
    search.value = '';
    select(spot, { focus: searchResult ? 'region' : 'nearby', distance });
  }
  function jump(x, y) {
    const [ln, la] = view.unproject(x, y);
    const nearest = nearestSpot(spots, la, ln);
    if (nearest) choose(nearest.spot, false, nearest.km);
  }
  function url(layer, i) {
    return base + (layer ? 'swell' : 'wind') + '_f' + String(FORECAST_HOURS[i]).padStart(3, '0') + '.bin';
  }
  function warm(index, layer) {
    if (!allowsPrefetch()) return;
    // Keep the two adjacent native times warm. A jump cancels queued work.
    prefetch = setTimeout(() => {
      if (document.hidden || !canvas.offsetWidth || zoom >= 32) return;
      for (const i of [Math.ceil(index) + 1, Math.floor(index) - 1]) {
        if (FORECAST_HOURS[i] <= BASE_END && !store.has(url(layer, i))) store.load(url(layer, i), 1);
      }
    }, 500);
  }
  function show(index, layer, force = false) {
    if (!force && index === target?.index && layer === target.layer) {
      if (canvas.offsetWidth !== view?.width || canvas.offsetHeight !== view?.height) field.fit();
      return;
    }
    const low = Math.floor(index);
    const steps = index === low ? [low] : [low, low + 1];
    const files = steps.map((i) => url(layer, i));
    const sameLayer = data && mode === layer;
    clearTimeout(timer);
    clearTimeout(prefetch);
    clearTimeout(settle);
    store.cancelPrefetch();
    const request = { index, layer };
    target = request;
    scrubbing = false;
    function present(grids, fast, crop = null) {
      data = { grids, f: index - low, layer, region: crop };
      if (!crop) latestGlobal = data;
      mode = layer;
      scrubbing = fast;
      status.hidden = true;
      field.show(index, layer);
      if (fast)
        settle = setTimeout(() => {
          scrubbing = false;
          field.show(index, layer);
        }, 105);
      if (!crop) warm(index, layer);
    }
    if (region?.covers(view)) {
      return present(
        steps.map((i) => region.grid(i, layer)),
        true,
        region,
      );
    }
    if (files.every((file) => store.has(file))) {
      const grids = files.map((file) => store.peek(file));
      if (grids.every(Boolean)) return present(grids, !!sameLayer);
    }
    // Keep the last field visible, explicitly marked, until the next time
    // arrives. Never display wind as waves or a failed fetch as calm water.
    status.hidden = false;
    status.textContent = sameLayer ? 'Updating map…' : layer ? 'Loading waves…' : 'Loading wind…';
    if (!sameLayer) {
      data = null;
      mode = layer;
      field.show(index, layer);
    }
    async function load() {
      const grids = await Promise.all(files.map((file) => store.load(file, -1)));
      if (target !== request) return;
      if (grids.every(Boolean)) return present(grids, false);
      data = null;
      field.show(index, layer);
      status.textContent = 'Map data unavailable. ';
      const retry = document.createElement('button');
      retry.textContent = 'Refresh';
      retry.onclick = () => location.reload();
      status.append(retry);
    }
    if (sameLayer) timer = setTimeout(load, 60);
    else load();
  }
  function zoomAt(x, y, z) {
    // Wheel events may arrive several times before the next frame.
    const [anchorX, anchorY] = viewport(view.width, view.height, lon, lat, zoom).unproject(x, y);
    const scale = (view.width * clamp(z, 1, 512)) / 360;
    go(
      anchorX - (x - view.width / 2) / scale,
      latitude(mercator(anchorY) + (y - view.height / 2) / scale),
      z,
    );
  }
  one('.plus').onclick = () => go(lon, lat, zoom * 2);
  one('.minus').onclick = () => go(lon, lat, zoom / 2);
  one('.reset').onclick = () => go(2, 16, 1);
  one('.seamap').addEventListener(
    'wheel',
    (e) => {
      e.preventDefault();
      const rect = canvas.getBoundingClientRect();
      zoomAt(
        e.clientX - rect.left,
        e.clientY - rect.top,
        zoom * Math.exp(-clamp(e.deltaY * (e.deltaMode ? 16 : 1), -160, 160) * 0.004),
      );
    },
    { passive: false },
  );
  canvas.addEventListener('keydown', (e) => {
    const deltas = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
    if (deltas[e.key]) {
      const [dx, dy] = deltas[e.key];
      go(...view.unproject(view.width / 2 + dx * 80, view.height / 2 + dy * 80), zoom);
    } else if (e.key === '+' || e.key === '=') one('.plus').click();
    else if (e.key === '-') one('.minus').click();
    else if (e.key === 'Home') one('.reset').click();
    else if (e.key === 'Enter') jump(view.width / 2, view.height / 2);
    else return;
    e.preventDefault();
  });
  const pointers = new Map();
  let start, moved;
  function gesture() {
    const [[ax, ay], [bx, by] = [ax, ay]] = [...pointers.values()];
    return { x: (ax + bx) / 2, y: (ay + by) / 2, distance: Math.hypot(bx - ax, by - ay) };
  }
  function begin() {
    start = { ...gesture(), view: viewport(view.width, view.height, lon, lat, zoom) };
  }
  canvas.onpointerdown = (e) => {
    if (e.button !== 0) return;
    canvas.setPointerCapture(e.pointerId);
    pointers.set(e.pointerId, [e.offsetX, e.offsetY]);
    moved = pointers.size > 1;
    begin();
  };
  canvas.onpointermove = (e) => {
    if (!pointers.has(e.pointerId)) return;
    pointers.set(e.pointerId, [e.offsetX, e.offsetY]);
    const { x, y, distance } = gesture();
    if (!moved && Math.hypot(x - start.x, y - start.y) < 4) return;
    moved = true;
    const [ax, ay] = start.view.unproject(start.x, start.y);
    const z = clamp(start.view.zoom * (start.distance ? distance / start.distance : 1), 1, 512);
    const scale = (view.width * z) / 360;
    go(ax - (x - view.width / 2) / scale, latitude(mercator(ay) + (y - view.height / 2) / scale), z);
  };
  canvas.onpointerup =
    canvas.onpointercancel =
    canvas.onlostpointercapture =
      (e) => {
        if (!pointers.delete(e.pointerId)) return;
        if (pointers.size) begin();
        else if (!moved && e.type === 'pointerup') jump(e.offsetX, e.offsetY);
      };
  const matches = () => {
    const key = normalize(search.value.trim());
    const list = key ? candidates.filter((s) => normalize(s.n + ' ' + s.r).includes(key)) : candidates;
    results.replaceChildren();
    for (const s of list.slice(0, 7)) {
      const b = document.createElement('button');
      b.textContent = s.n + ' · ' + s.r;
      b.onclick = () => choose(s, true);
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
  return {
    show,
    fit: field.fit,
    motion: field.motion,
    highlight(spot, focus) {
      selected = spot;
      // A new region needs context even if the previous spot was fully zoomed in.
      if (focus) {
        const level = canvas.offsetHeight > 0.62 * canvas.offsetWidth ? 48 : 32;
        go(spot.ln, spot.la, focus === 'region' ? level : Math.max(level, zoom));
      } else if (view) markSpots();
    },
  };
}
