import { FORECAST_HOURS, baseHours } from './hours.js';
import { rateFrame } from './ratings.js';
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
// A zero baseline and one ceiling across every day of the week. Use
// smaller increments for quiet weeks, leaving room for storm peaks.
function ceiling(rows, column, step, threshold) {
  const peak = rows.reduce((max, row) => Math.max(max, row[column] || 0), 0);
  const increment = peak > threshold ? step * 2 : step;
  return Math.max(step, Math.ceil(peak / increment) * increment);
}
export const waveCeiling = (rows) => ceiling(rows, 0, 3, 12);
export const windCeiling = (rows) => ceiling(rows, 3, 5, 20);

export function waveSize(ft) {
  if (!(ft > 0)) return '';
  // Match the precision of the height displayed next to this label.
  const height = Number(ft.toFixed(1));
  if (height < 3) return 'Small';
  if (height < 6) return 'Medium';
  if (height < 12) return 'Large';
  return 'Very large';
}

// Each layer uses the same thresholds for the water, direction marks,
// legend, station readout and weekly chart. Keep the washes lighter than
// the strokes, with extra resolution for small surf at the low end.
export const scales = [
  {
    levels: [0, 10, 20, 25, 30, 40],
    ticks: [0, 10, 20, 30, 40],
    ink: ['#94abbe', '#4b82b2', '#1e8b84', '#b99346', '#c96845', '#85385e'],
    wash: ['#f6fafd', '#c9e2f3', '#a1d8cf', '#f1deaf', '#f0b9a1', '#c17f9a'],
  },
  {
    levels: [0, 3, 6, 10, 14, 20],
    ticks: [0, 3, 6, 10, 15, 20],
    ink: ['#76ada8', '#288b99', '#326ea9', '#4553a0', '#6b4593', '#622b68'],
    wash: ['#f3fcf9', '#b9e5e2', '#a6cce9', '#a3afe0', '#ad97cf', '#a876ae'],
  },
];

// Precompute at 0.1 mph or ft so drawing a frame needs no color parsing.
function palette(colors, levels) {
  const rgb = colors.map((hex) =>
    hex
      .slice(1)
      .match(/../g)
      .map((c) => parseInt(c, 16)),
  );
  return Array.from({ length: levels.at(-1) * 10 + 1 }, (_, n) => {
    const v = n / 10;
    let i = 1;
    while (i < levels.length - 1 && v > levels[i]) i++;
    const f = (v - levels[i - 1]) / (levels[i] - levels[i - 1]);
    return rgb[i].map((c, j) => Math.round(c * f + rgb[i - 1][j] * (1 - f)));
  });
}
const inks = scales.map(({ ink, levels }) => palette(ink, levels).map((rgb) => 'rgb(' + rgb.join(',') + ')'));
const water = scales.map(({ wash, levels }) => palette(wash, levels));
function color(scale, value, wave) {
  const colors = scale[wave ? 1 : 0];
  return colors[clamp(Math.round(value * 10), 0, colors.length - 1)];
}
export const hue = (value, wave = false) => color(inks, value, wave);
export const tint = (value, wave = false) => color(water, value, wave);
export function ramp(colors, levels) {
  return (
    'linear-gradient(to right,' +
    levels.map((t, i) => colors[i] + ' ' + (t / levels.at(-1)) * 100 + '%').join(',') +
    ')'
  );
}
const cardinals = 'N NNE NE ENE E ESE SE SSE S SSW SW WSW W WNW NW NNW'.split(' ');
export const bearing = (x) => cardinals[((Math.round(x / 22.5) % 16) + 16) % 16];
export function fromDirection(degrees) {
  const value = ((Math.round(degrees) % 360) + 360) % 360;
  return 'from ' + bearing(degrees) + ' ' + value + '°';
}
export const calm = (mph) => mph < 0.5;
export const windBearing = (speed, degrees) => (calm(speed) ? 'Calm' : bearing(degrees));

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

// Older immutable cycles contain only the top 100 candidates in each
// window and compact model samples. Re-score that shortlist once. New
// cycles are already ordered from the full grids at publication time.
export function rescoreShortlist(book, source, locations) {
  const byPoint = new Map(locations.map((s) => [s.la + ',' + s.ln, s.o]));
  book.rows[source].forEach((entries, window) => {
    const first = window < count ? window : window === count ? 0 : count;
    const end = window < count ? first + 1 : window === count ? count : FORECAST_HOURS.length;
    const scored = entries.map((ref) => {
      const id = window < count ? ref : ref[0];
      const name = book.names[id];
      const offshore = byPoint.get(name[2] + ',' + name[3]);
      if (!Number.isFinite(offshore)) return { ref, score: -1 };
      name[4] = offshore;
      let score = -1;
      for (let i = first; i < end; i++) {
        const current = rateFrame(book.read(id, i), offshore);
        if (current && current.score > score) {
          score = current.score;
          if (window >= count) ref = [id, i];
        }
      }
      return { ref, score };
    });
    book.rows[source][window] = scored.sort((a, b) => b.score - a.score).map((item) => item.ref);
  });
}
