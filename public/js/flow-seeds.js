// A nested lattice in projected coordinates. Zooming in adds the odd rows
// and columns between existing points. Each point's phase, jitter and
// arrowhead depend only on its wrapped coordinates, never the row length.
function hash(x, y) {
  let h = Math.imul(x, 0x1f123bb5) ^ Math.imul(y, 0x5f356495);
  h = Math.imul(h ^ (h >>> 16), 0x7feb352d);
  h = Math.imul(h ^ (h >>> 15), 0x846ca68b);
  return (h ^ (h >>> 16)) >>> 0;
}

export function eachSeed(view, step, visit) {
  const { width, height, left, top, scale } = view;
  const world = scale * 360;
  const count = 2 ** Math.ceil(Math.log2(world / step));
  const pitch = world / count;
  const stride = 2 ** 20 / count;
  const startX = (left + 180) * scale;
  const startY = (180 - top) * scale;
  // Target constant density as each old cell subdivides into four. Stagger
  // the fade to avoid an entire second field appearing at half opacity.
  const fraction = (4 * (pitch / step) ** 2 - 1) / 3;
  const pad = 54;
  for (let j = Math.floor((startY - pad) / pitch); j * pitch <= startY + height + pad; j++) {
    for (let i = Math.floor((startX - pad) / pitch); i * pitch <= startX + width + pad; i++) {
      const key = hash((i & (count - 1)) * stride, j * stride);
      const fade = (i | j) & 1 ? Math.min(1, 5 * fraction - (4 * (key >>> 24)) / 255) : 1;
      if (fade <= 0) continue;
      const x = i * pitch - startX + ((key & 255) / 255 - 0.5) * step * 0.72;
      const y = j * pitch - startY + (((key >>> 8) & 255) / 255 - 0.5) * step * 0.72;
      const phase = ((key >>> 16) & 255) / 256;
      const style = hash(key, 17);
      visit(x, y, phase, (style & 255) / 255, style >>> 24 < 68, fade, key);
    }
  }
}
