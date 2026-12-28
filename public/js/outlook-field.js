import { mixConditions } from './hourly.js';
// Project the GSHHG 2.3.7 coastline in assets/bight.path at 1000 units per
// degree longitude and 1318 per degree latitude from 75°W, 42°N.
import { sample, hue, clamp } from './outlook-data.js';
export function createField(canvas, grid, shore, layoutLabels, world = null) {
  const deg = Math.PI / 180;
  let visible = 0,
    layer = 0;
  const ctx = canvas.getContext('2d');
  const paper = document.createElement('canvas'),
    pen = paper.getContext('2d');
  let width = 0,
    height = 0,
    scale,
    left,
    top,
    dpr = 1,
    lines = [],
    time = 0,
    frameID = 0,
    lastTick = 0;
  function fit() {
    if (!canvas.offsetWidth) return;
    width = canvas.offsetWidth;
    height = canvas.offsetHeight;
    dpr = clamp(window.devicePixelRatio || 1, 1.5, 2);
    canvas.width = paper.width = Math.round(width * dpr);
    canvas.height = paper.height = Math.round(height * dpr);
    if (world) {
      pen.setTransform(dpr, 0, 0, dpr, 0, 0);
      world.draw(pen, width, height);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      seed();
      render();
      return;
    }
    scale = Math.max(Math.min(width / 3130, height / 1520), height / 3530);
    left = 1970 - width / (2 * scale);
    top = 1810 - height / (2 * scale);
    pen.setTransform(dpr * scale, 0, 0, dpr * scale, -left * scale * dpr, -top * scale * dpr);
    pen.lineJoin = 'round';
    pen.fillStyle = '#f0f0ee';
    pen.strokeStyle = '#424240';
    pen.lineWidth = (width < 450 ? 0.72 : 0.88) / scale;
    pen.fill(shore, 'evenodd');
    pen.stroke(shore);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    layoutLabels({ left, top, scale, width, height });
    seed();
    render();
  }
  function flow(x, y) {
    if (world) return world.flow(x, y);
    const at = (k) => sample(grid, (left + x / scale) / 250, (top + y / scale) / 329.5, k);
    const i = Math.floor(visible);
    const p = visible === i ? at(i) : mixConditions(at(i), at(i + 1), visible - i);
    const theta = p[layer ? 2 : 4] * deg;
    return [-Math.sin(theta), Math.cos(theta), layer ? p[0] : p[3], p[1]];
  }
  function seed() {
    if (!width || !height) return;
    lines = [];
    if (world && !world.ready()) return;
    let a = 82713;
    function rnd() {
      a = (Math.imul(1664525, a) + 1013904223) >>> 0;
      return a / 4294967296;
    }
    const size = world ? world.size() : 1;
    const step = (layer ? 38 : 23) * size * (width < 500 ? 0.83 : 1);
    for (let y = -80; y < height + 80; y += step) {
      for (let x = -80; x < width + 80; x += step) {
        const x0 = x + step * rnd(),
          y0 = y + step * rnd(),
          offset = rnd(),
          ink = rnd(),
          head = rnd() < 0.26;
        const [dx, dy, value, per] = flow(x0, y0);
        if (value < 0.08) continue;
        const ratio = clamp(value / (layer ? 10 : 38), 0.025, 1.25);
        const length = size * (layer ? 7 + ratio * 16 : 8 + ratio * 37);
        const speed = layer ? 4 + per * 1.03 : 3 + value * 0.72;
        const route = [[x0, y0]],
          strength = [value];
        for (const sign of [-1, 1]) {
          let px = x0,
            py = y0;
          for (let i = 0; i < 13; i++) {
            const q = flow(px, py);
            if (q[2] > 0.08) {
              px += sign * 5 * q[0];
              py += sign * 5 * q[1];
            } else {
              px += sign * 5 * dx;
              py += sign * 5 * dy;
            }
            if (sign < 0) route.unshift([px, py]);
            else route.push([px, py]);
            if (sign < 0) strength.unshift(q[2] || value);
            else strength.push(q[2] || value);
          }
        }
        lines.push({ route, speed, length, head, ink, offset, ratio, per, strength });
      }
    }
  }
  function along(route, p) {
    const i = clamp(p / 5, 0, 25.9999),
      n = Math.floor(i),
      m = i - n;
    return [route[n][0] * (1 - m) + route[n + 1][0] * m, route[n][1] * (1 - m) + route[n + 1][1] * m];
  }
  function render() {
    if (!width) return;
    ctx.clearRect(0, 0, width, height);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    for (const s of lines) {
      const phase = (s.offset + (time * s.speed) / 72) % 1;
      const pos = 48 + phase * 72;
      const [x, y] = along(s.route, pos);
      if (x < -54 || y < -54 || x > width + 54 || y > height + 54) continue;
      const [bx, by] = along(s.route, pos - 2);
      const angle = Math.atan2(y - by, x - bx);
      const fade = Math.min(1, phase * 6, (1 - phase) * 6);
      const cell = Math.floor(pos / 5),
        mix = pos / 5 - cell;
      const mag = s.strength[cell] * (1 - mix) + s.strength[cell + 1] * mix;
      ctx.strokeStyle = hue(mag, layer);
      const alpha = fade * (0.68 + 0.23 * s.ratio) * (0.79 + 0.28 * s.ink);
      if (layer) {
        ctx.save();
        ctx.translate(x, y);
        ctx.rotate(angle);
        const len = s.length * 0.56,
          space = 2.6 + Math.min(s.per, 15) * 0.31;
        for (let j = 0; j < 3; j++) {
          const v = -space * j;
          ctx.lineWidth = 1.02 + s.ratio * 0.78;
          ctx.globalAlpha = Math.min(0.96, alpha * (1 - j * 0.25));
          ctx.beginPath();
          ctx.moveTo(v - 1, -len);
          ctx.quadraticCurveTo(v + 1.8, 0, v - 1, len);
          ctx.stroke();
        }
        ctx.restore();
      } else {
        ctx.lineWidth = 1.15 + s.ratio * 0.84;
        const len = Math.min(47, s.length);
        for (let j = 0; j < 5; j++) {
          const [ax, ay] = along(s.route, pos - (len * j) / 5);
          const [tx, ty] = along(s.route, pos - (len * (j + 1)) / 5);
          ctx.globalAlpha = Math.min(0.96, alpha * (1 - j * 0.19));
          ctx.beginPath();
          ctx.moveTo(ax, ay);
          ctx.lineTo(tx, ty);
          ctx.stroke();
        }
      }
      if (s.head) {
        ctx.save();
        ctx.translate(x, y);
        ctx.rotate(angle);
        ctx.globalAlpha = Math.min(0.95, alpha * 1.45);
        ctx.lineWidth = 1.38;
        ctx.beginPath();
        if (layer) {
          ctx.moveTo(3, 0);
          ctx.lineTo(11, 0);
          ctx.moveTo(7.5, -3);
          ctx.lineTo(11, 0);
          ctx.lineTo(7.5, 3);
        } else {
          ctx.moveTo(-4, -2.6);
          ctx.lineTo(0, 0);
          ctx.lineTo(-4, 2.6);
        }
        ctx.stroke();
        ctx.restore();
      }
    }
    ctx.globalAlpha = 1;
    ctx.drawImage(paper, 0, 0, width, height);
  }
  function loop(now) {
    frameID = 0;
    if (document.hidden) return;
    if (now - lastTick > 32) {
      time += Math.min(60, now - lastTick) / 1000;
      lastTick = now;
      render();
    }
    frameID = requestAnimationFrame(loop);
  }

  function motion(on) {
    if (frameID) cancelAnimationFrame(frameID);
    frameID = on ? requestAnimationFrame(loop) : 0;
  }
  function show(index, mode) {
    visible = index;
    layer = mode;
    if (world || !width || canvas.offsetWidth !== width || canvas.offsetHeight !== height) fit();
    else {
      seed();
      render();
    }
  }
  return { motion, show, fit };
}
