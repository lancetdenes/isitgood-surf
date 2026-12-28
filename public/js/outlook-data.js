import { FORECAST_HOURS, baseHours } from './hours.js';
export const count = baseHours().length;
const deg = Math.PI / 180;
export const clamp = (v, a, b) => Math.max(a, Math.min(v, b));
export function sample(grid, gx, gy, k) {
  const x = clamp(gx, 0, grid.cols - 1.00001),
    y = clamp(gy, 0, grid.rows - 1.00001);
  const i = Math.floor(x),
    j = Math.floor(y),
    fx = x - i,
    fy = y - j;
  let u = 0,
    v = 0,
    h = 0,
    radx = 0,
    rady = 0,
    t = 0,
    w = 0;
  for (let z = 0; z < 4; z++) {
    const q = (z & 1 ? fx : 1 - fx) * (z & 2 ? fy : 1 - fy);
    const r = grid.cells[(j + (z >> 1)) * grid.cols + i + (z & 1)][k];
    u += q * r[0];
    v += q * r[1];
    if (r[2] >= 5) {
      w += q;
      h += r[2] * q;
      t += r[4] * q;
      radx += q * Math.sin(r[3] * deg);
      rady += q * Math.cos(r[3] * deg);
    }
  }
  const ws = Math.hypot(u, v);
  return [
    w ? h / (30.48 * w) : 0,
    w ? t / (10 * w) : 0,
    (Math.atan2(radx, rady) / deg + 360) % 360,
    ws * 0.0223694,
    (Math.atan2(-u, -v) / deg + 360) % 360,
  ];
}
export const stops = [
  [148, 171, 190],
  [75, 130, 178],
  [30, 139, 132],
  [192, 153, 73],
  [201, 104, 69],
  [133, 56, 94],
];
export const levels = [0, 0.25, 0.5, 0.625, 0.75, 1];
export function hue(value, wave = false) {
  const z = clamp(value / (wave ? 12 : 40), 0, 1);
  let i = 1;
  while (i < levels.length - 1 && z > levels[i]) i++;
  const f = (z - levels[i - 1]) / (levels[i] - levels[i - 1]);
  return 'rgb(' + stops[i].map((v, j) => Math.round(v * f + stops[i - 1][j] * (1 - f))).join(',') + ')';
}
const cardinals = 'N NNE NE ENE E ESE SE SSE S SSW SW WSW W WNW NW NNW'.split(' ');
export const bearing = (x) => cardinals[Math.round(x / 22.5) % 16];

// Keep all spot comparisons and calendar days in the map's time zone,
// even for a visitor elsewhere or a forecast crossing a DST boundary.
export function timeline(start, timeZone = 'America/New_York', hours = FORECAST_HOURS) {
  const formatter = new Intl.DateTimeFormat('en-US', {
    timeZone,
    minute: '2-digit',
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    hour12: true,
    timeZoneName: 'short',
  });
  return hours.map((h) => {
    const time = new Date(+start + h * 3600000);
    const { weekday, month, day, hour, minute, dayPeriod, timeZoneName } = Object.fromEntries(
      formatter.formatToParts(time).map((p) => [p.type, p.value]),
    );
    const date = month + ' ' + day;
    const clock = hour + (minute === '00' ? '' : ':' + minute) + ' ' + dayPeriod.toLowerCase();
    const hour24 = (Number(hour) % 12) + (dayPeriod === 'PM' ? 12 : 0);
    return {
      time,
      modelHour: h,
      estimated: !FORECAST_HOURS.includes(h),
      weekday,
      date,
      day,
      clock,
      hour24,
      zone: timeZoneName,
      label: weekday + ', ' + date + '   ·   ' + clock + ' ' + timeZoneName,
    };
  });
}
export function daysFor(times) {
  const days = [];
  times.forEach(({ date, weekday, day }, i) => {
    if (days.at(-1)?.date !== date) days.push({ date, weekday, day, first: i });
    days.at(-1).last = i;
  });
  return days;
}

// The first and last model days can be partial. Select the closest
// available local hour when moving to a different date.
export function sameHour(times, day, index) {
  let best = day.first;
  const distance = (i) => Math.abs(times[i].hour24 - times[index].hour24);
  for (let i = best + 1; i <= day.last; i++) if (distance(i) < distance(best)) best = i;
  return best;
}
export function validateGrid(data) {
  if (
    data.west !== -75 ||
    data.north !== 42 ||
    data.cols !== 19 ||
    data.rows !== 12 ||
    data.hours?.length !== count ||
    data.hours.some((h, i) => h !== FORECAST_HOURS[i]) ||
    data.cells?.length !== data.cols * data.rows ||
    data.cells.some(
      (row) => row.length !== count || row.some((v) => v.length !== 5 || !v.every(Number.isFinite)),
    )
  )
    throw Error('Incomplete Bight data');
  return data;
}
export function unpack({ names, rows, series, hours }) {
  if (
    hours?.length !== FORECAST_HOURS.length ||
    hours.some((h, i) => h !== FORECAST_HOURS[i]) ||
    !names?.length ||
    series?.length !== names.length ||
    series.some((s) => s.length !== hours.length) ||
    rows?.length !== 2 ||
    rows.some(
      (group) =>
        group.length !== count + 2 ||
        group.some(
          (entries, i) =>
            !entries.length ||
            entries.some((ref) =>
              i < count
                ? !names[ref]
                : !names[ref[0]] ||
                  !Number.isInteger(ref[1]) ||
                  (i === count ? ref[1] < 0 || ref[1] >= count : ref[1] < count || ref[1] >= hours.length),
            ),
        ),
    )
  ) {
    throw Error('Incomplete surf rankings');
  }
  function read(id, k) {
    const [height, period, dir, speed, from] = series[id][k];
    return [height / 10, period, dir * 22.5, speed, from * 22.5];
  }
  return { names, rows, read };
}
