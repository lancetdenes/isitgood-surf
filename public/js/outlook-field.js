import { mixConditions } from './hourly.js';
// Project the GSHHG 2.3.7 coastline in assets/bight.path at 1000 units per
// degree longitude and 1318 per degree latitude from 75°W, 42°N.
import { sample, hue, clamp, tint } from './outlook-data.js';
export function createField(canvas, grid, shore, layoutLabels, world = null) {
  const deg = Math.PI / 180;
  let visible = 0,
    layer = 0;
  const ctx = canvas.getContext('2d');
  const paper = document.createElement('canvas'),
    pen = paper.getContext('2d', { willReadFrequently: true });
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
  const wash = document.createElement('canvas');
  const paint = wash.getContext('2d');
  let moving = false;
  // The coastline is independent of hour and layer. Keep it at display
  // resolution while sampling the smoothly varying field on a smaller grid.
  function fit() {
    if (!canvas.offsetWidth) return;
    width = canvas.offsetWidth;
    height = canvas.offsetHeight;
    dpr = clamp(window.devicePixelRatio || 1, 1.5, 2);
    const w = Math.round(width * dpr),
      h = Math.round(height * dpr);
    if (canvas.width !== w || canvas.height !== h || paper.width !== w) {
      canvas.width = paper.width = w;
      canvas.height = paper.height = h;
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    pen.setTransform(dpr, 0, 0, dpr, 0, 0);
    pen.clearRect(0, 0, width, height);
    if (world) {
      world.draw(pen, width, height);
    } else {
      scale = Math.max(Math.min(width / 3130, height / 1520), height / 3530);
      left = 1970 - width / (2 * scale);
      top = 1810 - height / (2 * scale);
      pen.setTransform(dpr * scale, 0, 0, dpr * scale, -left * scale * dpr, -top * scale * dpr);
      pen.lineJoin = 'round';
      pen.fillStyle = '#f6f6f3';
      pen.strokeStyle = '#424240';
      pen.lineWidth = (width < 450 ? 0.72 : 0.88) / scale;
      pen.fill(shore, 'evenodd');
      pen.stroke(shore);
      layoutLabels({ left, top, scale, width, height });
    }
    update();
  }
  function update() {
    lines = [];
    moving = !!world?.moving();
    if (!world || world.ready()) {
      const step = moving ? 7 : world ? (width < 600 ? 1.5 : 2.5) : 5;
      const w = Math.ceil(width / step),
        h = Math.ceil(height / step);
      if (wash.width !== w) wash.width = w;
      if (wash.height !== h) wash.height = h;
      const image = paint.createImageData(w, h);
      const pixels = image.data;
      for (let y = 0, k = 0; y < h; y++) {
        for (let x = 0; x < w; x++, k += 4) {
          const value = flow(((x + 0.5) * width) / w, ((y + 0.5) * height) / h)[2];
          if (layer && !value) continue;
          const rgb = tint(value, layer);
          pixels[k] = rgb[0];
          pixels[k + 1] = rgb[1];
          pixels[k + 2] = rgb[2];
          pixels[k + 3] = 255;
        }
      }
      paint.putImageData(image, 0, 0);
      seed();
    }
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
        // A tangent is enough during a gesture. Trace the full curved
        // streamline once the viewport or selected hour settles.
        if (moving) {
          const route = [
            [x0 - 65 * dx, y0 - 65 * dy],
            [x0 + 65 * dx, y0 + 65 * dy],
          ];
          lines.push({ route, speed, length, head, ink, offset, ratio, per, value });
          continue;
        }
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
    const i = moving ? clamp(p / 130, 0, 0.9999) : clamp(p / 5, 0, 25.9999),
      n = Math.floor(i),
      m = i - n;
    return [route[n][0] * (1 - m) + route[n + 1][0] * m, route[n][1] * (1 - m) + route[n + 1][1] * m];
  }
  function render() {
    if (!width) return;
    ctx.clearRect(0, 0, width, height);
    if (!world || world.ready()) ctx.drawImage(wash, 0, 0, width, height);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    for (const s of lines) {
      const phase = (s.offset + (time * s.speed) / 72) % 1;
      const pos = 48 + phase * 72;
      const [x, y] = along(s.route, pos);
      if (x < -54 || y < -54 || x > width + 54 || y > height + 54) continue;
      if (layer && !flow(x, y)[2]) continue;
      const [bx, by] = along(s.route, pos - 2);
      const angle = Math.atan2(y - by, x - bx);
      const fade = Math.min(1, phase * 6, (1 - phase) * 6);
      const cell = Math.floor(pos / 5),
        mix = pos / 5 - cell;
      const mag = moving ? s.value : s.strength[cell] * (1 - mix) + s.strength[cell + 1] * mix;
      ctx.strokeStyle = hue(mag, layer);
      const alpha = fade * (0.79 + 0.19 * s.ratio) * (0.79 + 0.28 * s.ink);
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
    if (!moving && lines.length && now - lastTick > 32) {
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
    if (!width || canvas.offsetWidth !== width || canvas.offsetHeight !== height) fit();
    else update();
  }
  return { motion, show, fit };
}
