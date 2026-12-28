import { FORECAST_HOURS } from './hours.js';
import { timeline } from './outlook-data.js';

const rad = Math.PI / 180;
const lerp = (a, b, f) => a + (b - a) * f;
const angle = (a, b, f) => (a + (((b - a + 540) % 360) - 180) * f + 360) % 360;

// Wind is interpolated as a velocity vector. Swell direction follows the
// shorter arc. Opposing wave trains must not cancel out the wave height.
export function mixConditions(a, b, f) {
  const u = lerp(a[3] * Math.sin(a[4] * rad), b[3] * Math.sin(b[4] * rad), f);
  const v = lerp(a[3] * Math.cos(a[4] * rad), b[3] * Math.cos(b[4] * rad), f);
  const sea = a[0] > 0 && b[0] > 0;
  return [
    sea ? lerp(a[0], b[0], f) : 0,
    sea ? lerp(a[1], b[1], f) : 0,
    angle(a[2], b[2], f),
    Math.hypot(u, v),
    (Math.atan2(u, v) / rad + 360) % 360,
  ];
}
export function mixFlow(a, b, f, wave) {
  if (wave) {
    if (!a[2] || !b[2]) return [0, 0, 0, 0];
    const theta = angle(Math.atan2(a[0], a[1]) / rad, Math.atan2(b[0], b[1]) / rad, f) * rad;
    return [Math.sin(theta), Math.cos(theta), lerp(a[2], b[2], f), lerp(a[3], b[3], f)];
  }
  const x = lerp(a[0] * a[2], b[0] * b[2], f),
    y = lerp(a[1] * a[2], b[1] * b[2], f);
  const speed = Math.hypot(x, y);
  return speed ? [x / speed, y / speed, speed, 0] : [0, 0, 0, 0];
}
export function hourly(rows) {
  const out = [];
  for (let k = 0; k < rows.length - 1; k++) {
    out.push(rows[k]);
    const stride = FORECAST_HOURS[k + 1] - FORECAST_HOURS[k];
    for (let j = 1; j < stride; j++) out.push(mixConditions(rows[k], rows[k + 1], j / stride));
  }
  out.push(rows.at(-1));
  return out;
}
const hours = Array.from({ length: FORECAST_HOURS.at(-1) + 1 }, (_, i) => i);
export function hoursAt(start, zone) {
  return timeline(start, zone, hours);
}
