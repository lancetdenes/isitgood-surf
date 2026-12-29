import { clamp } from './outlook-data.js';
import { normLon180 } from './coastline-shared.js';

const rad = Math.PI / 180;
export const mercator = (lat) => Math.asinh(Math.tan(clamp(lat, -85.05, 85.05) * rad)) / rad;
export const latitude = (y) => Math.atan(Math.sinh(y * rad)) / rad;
export function viewport(width, height, lon, lat, zoom, visibleWidth = width) {
  const scale = (visibleWidth * zoom) / 360;
  const centerY = mercator(lat);
  return {
    width,
    height,
    lon,
    lat,
    zoom,
    scale,
    left: lon - width / (2 * scale),
    top: centerY + height / (2 * scale),
    project(x, y) {
      return [width / 2 + normLon180(x - lon) * scale, height / 2 + (centerY - mercator(y)) * scale];
    },
    unproject(x, y) {
      return [normLon180(lon + (x - width / 2) / scale), latitude(centerY - (y - height / 2) / scale)];
    },
  };
}
// Unwrap each ring once. Never join Russia to Alaska across the entire map.
export function prepareRings(input) {
  const { offsets, lons, lats } = input;
  const rings = [];
  const n = offsets ? offsets.length - 1 : input.length;
  for (let k = 0; k < n; k++) {
    const start = offsets ? offsets[k] : 0;
    const length = offsets ? offsets[k + 1] - start : input[k].length / 2;
    if (length < 3) continue;
    let left = Infinity,
      right = -Infinity,
      top = -Infinity,
      bottom = Infinity,
      previous = 0;
    const xy = new Float32Array(length * 2);
    for (let i = 0; i < length; i++) {
      const lon = offsets ? lons[start + i] : input[k][i * 2] / 100;
      const lat = offsets ? lats[start + i] : input[k][i * 2 + 1] / 100;
      const x = previous + normLon180(lon - previous),
        y = mercator(lat);
      previous = x;
      xy[2 * i] = x;
      xy[2 * i + 1] = y;
      left = Math.min(left, x);
      right = Math.max(right, x);
      top = Math.max(top, y);
      bottom = Math.min(bottom, y);
    }
    rings.push({ left, right, top, bottom, xy, span: Math.max(right - left, top - bottom) });
  }
  return rings.sort((a, b) => b.span - a.span);
}

// Store each ring's length and bounds immediately before the projected xy
// pairs. A single pass can skip islands outside the current viewport.
export function packRings(rings) {
  const packed = new Float32Array(rings.reduce((n, r) => n + 6 + r.xy.length, 0));
  let k = 0;
  for (const { xy, left, right, top, bottom, span } of rings) {
    packed.set([xy.length, left, right, top, bottom, span], k);
    packed.set(xy, k + 6);
    k += 6 + xy.length;
  }
  return packed;
}

export function drawLand(pen, rings, view, moving = false) {
  const { width, height, left, top, scale } = view;
  const right = left + width / scale,
    bottom = top - height / scale;
  const path = new Path2D();
  const tolerance = moving ? 1.6 : 0.35;
  for (let k = 0; k < rings.length; ) {
    const start = k + 6;
    const west = rings[k + 1],
      east = rings[k + 2];
    if (rings[k + 5] * scale < (moving ? 3 : 0.85)) break;
    const outsideView = rings[k + 4] > top || rings[k + 3] < bottom;
    k = start + rings[k];
    if (outsideView) continue;
    for (let shift = 360 * Math.ceil((left - east) / 360); west + shift <= right; shift += 360) {
      let px,
        py,
        side = 0;
      for (let i = start; i < k; i += 2) {
        const x = (rings[i] + shift - left) * scale,
          y = (top - rings[i + 1]) * scale;
        // Skip stretches entirely beyond one edge. Keep the last vertex
        // before re-entry so clipping doesn't move a visible coastline.
        const outside = (x < -2 ? 1 : x > width + 2 ? 2 : 0) | (y < -2 ? 4 : y > height + 2 ? 8 : 0);
        if (!outside && !side && Math.abs(x - px) < tolerance && Math.abs(y - py) < tolerance) continue;
        if (i === start) path.moveTo(x, y);
        else if (!outside || side !== outside) {
          if (side) path.lineTo(px, py);
          path.lineTo(x, y);
        }
        side = outside;
        px = x;
        py = y;
      }
      if (side) path.lineTo(px, py);
      path.closePath();
    }
  }
  pen.fillStyle = '#f6f6f3';
  pen.strokeStyle = '#515653';
  pen.lineJoin = 'round';
  pen.lineWidth = view.zoom < 5 ? 0.63 : 0.84;
  pen.fill(path, 'evenodd');
  pen.stroke(path);
}

export function flowAt(grid, layer, lon, lat) {
  if (!layer) {
    const uv = grid.interpolate(lon, lat);
    if (!uv) return [0, 0, 0, 0];
    const [u, v] = uv;
    const speed = Math.hypot(u, v);
    return speed > 0 ? [u / speed, -v / speed, speed * 2.23694, 0] : [0, 0, 0, 0];
  }
  const s = grid.interpolateSwellCoastal(lon, lat);
  return s
    ? [-Math.sin(s.direction * rad), Math.cos(s.direction * rad), s.height / 0.3048, s.period]
    : [0, 0, 0, 0];
}
