import { eachSeed } from './flow-seeds.js';
import { mixConditions } from './hourly.js';
// Project the GSHHG 2.3.7 coastline in assets/bight.path at 1000 units per
// degree longitude and 1318 per degree latitude from 75°W, 42°N.
import { sample, hue, clamp, tint } from './outlook-data.js';
export function createField(canvas, grid, shore, positionPin, world = null) {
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
    phases = new Map(),
    frameID = 0,
    lastTick = 0;
  const wash = document.createElement('canvas');
  const paint = wash.getContext('2d');
  let moving = false,
    pixels,
    travel;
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
      positionPin((ln, la) => [((ln + 75) * 1000 - left) * scale, ((42 - la) * 1318 - top) * scale]);
    }
    update();
  }
  function update() {
    lines = [];
    moving = !!world?.moving();
    if (!world || world.ready()) {
      // At high zoom each model cell spans many screen pixels.
      const detail = width < 600 ? 1.5 : 2.5;
      const step = moving ? 8 : world ? clamp(world.view().scale / 20, detail, 6) : 5;
      const w = Math.ceil(width / step),
        h = Math.ceil(height / step);
      if (wash.width !== w) wash.width = w;
      if (wash.height !== h) wash.height = h;
      const image = paint.createImageData(w, h);
      pixels = image.data;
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

    const size = world ? world.size() : 1;
    const step = (layer ? 38 : 23) * size * (width < 500 ? 0.83 : 1);
    travel = step * (layer ? 0.95 : 1.35);
    const view = world ? world.view() : { width, height, left: -180, top: 180, scale: width / 360 };
    const previous = phases;
    phases = new Map();
    eachSeed(view, step, (x, y, offset, ink, head, fade, key) => {
      const [dx, dy, value, per] = flow(x, y);
      if (value < 0.08) return;
      const ratio = clamp(value / (layer ? 10 : 38), 0.025, 1.25);
      const length = size * (layer ? 7 + ratio * 16 : 8 + ratio * 32);
      const speed = layer ? 4 + per * 1.03 : 3 + value * 0.72;
      // A short quadratic follows the local wind. Use the same path during
      // the gesture and at rest, without tracing 26 grid samples per mark.
      let bend = 0;
      if (!layer) {
        const [u, v] = flow(x - dx * 12, y - dy * 12);
        bend = clamp(u * dy - v * dx, -0.38, 0.38) / 24;
      }
      // Carry the live phase across zooms and forecast changes. Computing
      // it from elapsed time would amplify small changes in speed forever.
      const phase = previous.get(key)?.phase ?? offset;
      const mark = {
        x,
        y,
        dx,
        dy,
        bend,
        speed,
        length,
        head,
        ink,
        phase,
        ratio,
        per,
        fade,
        color: hue(value, layer),
      };
      phases.set(key, mark);
      lines.push(mark);
    });
  }
  function render(dt = 0) {
    if (!width) return;
    ctx.clearRect(0, 0, width, height);
    if (!world || world.ready()) ctx.drawImage(wash, 0, 0, width, height);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    for (const s of lines) {
      const phase = (s.phase = (s.phase + (dt * s.speed) / travel) % 1);
      const pos = (phase - 0.5) * travel + (layer ? 0 : s.length / 2);
      const curve = s.bend * pos * pos;
      const x = s.x + s.dx * pos - s.dy * curve;
      const y = s.y + s.dy * pos + s.dx * curve;
      if (x < -54 || y < -54 || x > width + 54 || y > height + 54) continue;
      if (layer && x >= 0 && y >= 0 && x < width && y < height) {
        const cell =
          Math.floor((y * wash.height) / height) * wash.width + Math.floor((x * wash.width) / width);
        if (!pixels[cell * 4 + 3]) continue;
      }
      const angle = Math.atan2(s.dy, s.dx) + Math.atan(2 * s.bend * pos);
      const fade = s.fade * Math.min(1, phase * 6, (1 - phase) * 6);
      ctx.strokeStyle = s.color;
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
        let ax = x,
          ay = y;
        for (let j = 1; j <= 3; j++) {
          const p = pos - (s.length * j) / 3;
          const tx = s.x + s.dx * p - s.dy * s.bend * p * p;
          const ty = s.y + s.dy * p + s.dx * s.bend * p * p;
          ctx.globalAlpha = Math.min(0.96, alpha * (1 - (j - 1) * 0.35));
          ctx.beginPath();
          ctx.moveTo(ax, ay);
          ctx.lineTo(tx, ty);
          ctx.stroke();
          ax = tx;
          ay = ty;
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
    if (!moving && !world?.moving() && lines.length && now - lastTick > 32) {
      render(Math.min(60, now - lastTick) / 1000);
      lastTick = now;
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
  function unproject(x, y) {
    return [(left + x / scale) / 1000 - 75, 42 - (top + y / scale) / 1318];
  }
  return { motion, show, fit, unproject };
}
