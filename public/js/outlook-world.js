import { loadMapWindow } from './forecast.js';
import { loadShore } from './shore-snap.js';
import { GridStore } from './grid-store.js';
import { FORECAST_HOURS, BASE_END } from './hours.js';
import { mixFlow } from './hourly.js';
import { clamp } from './outlook-data.js';
import { createField } from './outlook-field.js';
import { normLon180 } from './coastline-shared.js';
import { viewport, mercator, latitude, prepareRings, packRings, drawLand, flowAt } from './world-geometry.js';

export function createWorld(canvas, base, overview, positionPin, pickShore, cancelPick) {
  const root = canvas.closest('.atlas');
  const one = (s) => root.querySelector(s);
  const frame = one('.seamap');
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
    rendered;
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
  const field = createField(canvas, null, null, null, {
    draw(pen, width, height) {
      canvas.style.transform = '';
      view = viewport(frame.clientWidth, frame.clientHeight, lon, lat, zoom);
      // The canvas has a small gutter on each side. Render that extra area
      // at the same geographic scale, without enlarging point-data requests.
      rendered = viewport(width, height, lon, lat, zoom, view.width);
      drawLand(pen, zoom >= 10 && detail ? detail : coarse, rendered, dragging);
      positionPin(view.project);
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
    view: () => rendered,
    ready: () => !!data,
    moving: () => dragging || scrubbing,
    size: () => clamp(0.73 + Math.log2(zoom) * 0.055, 0.73, 1),
    flow: (x, y) => {
      // Streamlines start outside the screen. Hold the edge vector there
      // instead of wrapping a cropped grid around its own longitude seam.
      const coord = rendered.unproject(x, y);
      if (data.region) {
        const grid = data.grids[0];
        coord[0] = clamp(data.region.unwrap(coord[0]), grid.lo1, grid.lo1 + (grid.nx - 1) * grid.dx);
        coord[1] = clamp(coord[1], grid.la1 - (grid.ny - 1.00001) * grid.dy, grid.la1);
      }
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
      detail = (await loadShore()).rings;
      // A gesture already schedules the full redraw at its end.
      if (zoom >= 10 && !dragging) field.fit();
    } catch {
      /* The overview stays usable on limited connections. */
    }
  }
  function go(x, y, z) {
    cancelPick();
    zoom = clamp(z, 1, 512);
    lon = normLon180(x);
    const max = Math.max(0, 180 - (frame.clientHeight * 180) / (frame.clientWidth * zoom));
    lat = latitude(clamp(mercator(y), -max, max));
    one('.minus').disabled = zoom <= 1;
    one('.plus').disabled = zoom >= 512;
    clearTimeout(regionTimer);
    regionRequest?.abort();
    regionRequest = null;
    dragging = true;
    if (!redraw) redraw = requestAnimationFrame(paintView);
    clearTimeout(finish);
    if (!pointers.size) finish = setTimeout(settleView, 100);
  }
  function paintView() {
    redraw = 0;
    // Move the already painted area until the user reaches the gutter.
    // Re-sample on zoom, when the cached patch ends, and once at rest.
    if (
      rendered &&
      zoom === rendered.zoom &&
      frame.clientWidth === view.width &&
      frame.clientHeight === view.height
    ) {
      const next = viewport(view.width, view.height, lon, lat, zoom);
      const [x, y] = next.project(rendered.lon, rendered.lat);
      const dx = x - next.width / 2,
        dy = y - next.height / 2;
      if (
        Math.abs(dx) <= (rendered.width - next.width) / 2 &&
        Math.abs(dy) <= (rendered.height - next.height) / 2 &&
        (!data?.region || data.region.covers(next))
      ) {
        view = next;
        canvas.style.transform = 'translate3d(' + dx + 'px,' + dy + 'px,0)';
        positionPin(view.project);
        return;
      }
    }
    field.fit();
  }
  function settleView() {
    cancelAnimationFrame(redraw);
    redraw = 0;
    dragging = false;
    field.fit();
  }
  function jump(x, y) {
    pickShore(...view.unproject(x, y));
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
      if (frame.clientWidth !== view?.width || frame.clientHeight !== view?.height) field.fit();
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
  frame.addEventListener(
    'wheel',
    (e) => {
      e.preventDefault();
      const rect = frame.getBoundingClientRect();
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
  // Measure from the fixed frame, even while the canvas moves underneath.
  function pointer(e) {
    const rect = frame.getBoundingClientRect();
    return [e.clientX - rect.left, e.clientY - rect.top];
  }
  canvas.onpointerdown = (e) => {
    if (e.button !== 0) return;
    canvas.setPointerCapture(e.pointerId);
    pointers.set(e.pointerId, pointer(e));
    moved = pointers.size > 1;
    begin();
  };
  canvas.onpointermove = (e) => {
    if (!pointers.has(e.pointerId)) return;
    pointers.set(e.pointerId, pointer(e));
    const { x, y, distance } = gesture();
    if (!moved && Math.hypot(x - start.x, y - start.y) < 4) return;
    if (!moved) canvas.classList.add('panning');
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
        else {
          canvas.classList.remove('panning');
          if (dragging) {
            clearTimeout(finish);
            finish = setTimeout(settleView, 80);
          }
          if (!moved && e.type === 'pointerup') jump(...pointer(e));
        }
      };
  return {
    show,
    fit: field.fit,
    motion: field.motion,
    highlight(spot, focus) {
      // A new region needs context even if the previous spot was fully zoomed in.
      if (focus) {
        const level = frame.clientHeight > 0.62 * frame.clientWidth ? 48 : 32;
        go(spot.ln, spot.la, focus === 'region' ? level : Math.max(level, zoom));
      } else if (view) positionPin(view.project);
    },
  };
}
