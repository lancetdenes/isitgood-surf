import { bearing, hue } from './outlook-data.js';
import sun from '../vendor/suncalc/suncalc.js';
import tzlookup from '../vendor/tz-lookup/tz.js';
import { rateSwell, rateWind, rateOverall, overallRating } from './ratings.js';

export function localZone(spot) {
  try {
    const zone = tzlookup(spot.la, spot.ln);
    new Intl.DateTimeFormat('en-US', { timeZone: zone });
    return zone;
  } catch {
    return 'UTC';
  }
}
export const tones = {
  Flat: '#8b9299',
  Poor: '#986548',
  Marginal: '#997027',
  Fair: '#327886',
  Good: '#16634b',
  Epic: '#674898',
};
export function rateFrame(row, offshore) {
  if (!row || !Number.isFinite(offshore) || !row.every(Number.isFinite)) return null;
  const [height, period, swell, speed, wind] = row;
  if (height <= 0 || period <= 0) return null;
  const wave = rateSwell(height, period, swell, (offshore + 180) % 360);
  const air = rateWind(speed, wind, offshore);
  const result = rateOverall(wave, air);
  return { score: result.score, wind: air.desc };
}

// Dates and period boundaries are local to the selected spot. All available
// hours count, even at night. A night peak is explicitly identified.
export const periods = [
  ['Morning', 5, 11],
  ['Midday', 11, 15],
  ['Evening', 15, 21],
];
export function bestDay(rows, times, day, spot) {
  const frames = [];
  for (let i = day.first; i <= day.last; i++) {
    const frame = rateFrame(rows[i], spot.o);
    frames.push({ i, frame, time: times[i], row: rows[i] });
  }
  const peak = (list) =>
    list.reduce((best, h) => (h.frame && (!best || h.frame.score > best.frame.score) ? h : best), null);
  const best = peak(frames);
  const slots = periods.map(([, a, b]) =>
    peak(frames.filter((h) => h.time.hour24 >= a && h.time.hour24 < b)),
  );
  return { frames, best, i: best?.i, slots };
}
function label(score) {
  const text = overallRating(score).label;
  // A low quality score can come from wind or swell direction even in big seas.
  if (text === 'Flat') return 'Bad';
  return text === 'Marginal' ? 'Weak' : text;
}
// Preserve the grade at rounding boundaries (e.g. Fair ends below 6.5).
export function displayScore(score) {
  const rounded = score.toFixed(1);
  return label(Number(rounded)) === label(score) ? rounded : (Math.floor(score * 10) / 10).toFixed(1);
}
const tone = (score) => tones[overallRating(score).label];
function textNode(tag, text, cls) {
  const el = document.createElement(tag);
  el.textContent = text;
  if (cls) el.className = cls;
  return el;
}
function scoreText(h) {
  return h.frame ? label(h.frame.score) + ' ' + displayScore(h.frame.score) + '/10' : 'Unrated';
}
function button(el, h) {
  const b = textNode('button', '');
  b.type = 'button';
  b.title = h.time.clock + ' · ' + scoreText(h) + (h.time.estimated ? ' · Estimated' : '');
  b.setAttribute('aria-label', b.title);
  b.onclick = () => el.onpick(h.i);
  if (h.frame) b.style.setProperty('--tone', tone(h.frame.score));
  return b;
}
export function decorateDays(bar, rows, times, days, spot, waveTop) {
  const daily = days.map((d) => bestDay(rows, times, d, spot));
  bar.classList.add('rated');
  bar.querySelectorAll('button').forEach((b, i) => {
    const date = days[i].weekday + ', ' + days[i].date;
    const best = daily[i].best;
    const score = best?.frame.score;
    const mark = textNode('span', best ? label(score) : '—', 'day-score');
    mark.style.setProperty('--tone', best ? tone(score) : '#aaa');
    mark.style.setProperty('--value', best ? Math.max(5, score * 10) + '%' : '0%');
    if (best) mark.append(textNode('span', ' ' + displayScore(score), 'score-number'));
    // The height and grade describe the same hour, even if bigger waves
    // arrive later under worse wind. Leave an unrated hour blank.
    const height = best?.row[0];
    const wave = textNode('span', height ? height.toFixed(1) + ' ft' : '—', 'day-wave');
    if (height) {
      wave.style.setProperty('--wave-height', (height / waveTop) * 100 + '%');
      wave.style.setProperty('--wave-color', hue(height, true));
    }
    b.querySelector('.day-wave')?.remove();
    b.querySelector('.day-score')?.remove();
    b.append(wave, mark);
    b.title = best
      ? scoreText(best) + ' · Best at ' + best.time.clock + ' · ' + wave.textContent + ' offshore'
      : 'Rating unavailable';
    b.setAttribute('aria-label', date + ', ' + b.title);
  });
  return daily;
}
function buildDay(el, day, spot) {
  el.replaceChildren();
  const heading = textNode('div', '', 'score-head');
  const current = textNode('span', '', 'current-score');
  heading.append(current);
  if (day.best) {
    const best = button(el, day.best);
    const dark = sun.getPosition(new Date(+day.best.time.time + 1800000), spot.la, spot.ln).altitude < 0;
    best.textContent =
      'Best ' +
      day.best.time.clock +
      (day.best.time.estimated ? '*' : '') +
      ' · ' +
      displayScore(day.best.frame.score) +
      '/10' +
      (dark ? ' · Night' : '');
    best.className = 'peak-time';
    heading.append(best);
  }
  el.append(heading);
  if (!day.best) {
    current.textContent = Number.isFinite(spot.o)
      ? 'No wave forecast for this day.'
      : 'Select a coastal spot for surf ratings.';
    return;
  }
  const hours = textNode('div', '', 'hour-bars');
  hours.setAttribute('role', 'group');
  hours.setAttribute('aria-label', 'Hourly ratings');
  day.frames.forEach((h, i) => {
    const b = button(el, h);
    b.className = 'hour';
    b.setAttribute(
      'aria-label',
      h.time.clock + ' ' + h.time.zone + ' · ' + scoreText(h) + (h.time.estimated ? ' · Estimated' : ''),
    );
    b.dataset.index = h.i;
    const bar = textNode('i', '');
    bar.style.height = Math.max(1, Math.round((h.frame?.score || 0) * 3.1)) + 'px';
    b.append(bar);
    if (h.time.hour24 % 3 === 0 && i < day.frames.length - 1)
      b.append(textNode('span', h.time.clock.replace(' ', '').replace(/m$/, '')));
    hours.append(b);
  });
  const rundown = textNode('div', '', 'rundown');
  day.slots.forEach((h, i) => {
    const b = h ? button(el, h) : textNode('div', '');
    const [name, from, to] = periods[i];
    b.append(textNode('span', name, 'period'));
    if (h) {
      const [height, period, dir, speed, wind] = h.row;
      b.title = name + ' (' + from + ':00–' + to + ':00) · ' + b.title;
      b.setAttribute('aria-label', b.title);
      b.append(
        textNode('strong', label(h.frame.score) + ' · ' + displayScore(h.frame.score)),
        textNode('span', h.time.clock + (h.time.estimated ? '*' : ''), 'slot-time'),
        textNode(
          'span',
          height.toFixed(1) + ' ft · ' + Math.round(period) + ' s ' + bearing(dir),
          'slot-sea',
        ),
        textNode('span', Math.round(speed) + ' mph ' + bearing(wind), 'slot-air'),
      );
    } else b.append(textNode('strong', '—'));
    rundown.append(b);
  });
  const step = day.frames.some((h) => h.time.modelHour > 168) ? 6 : 3;
  el.append(
    hours,
    rundown,
    textNode(
      'div',
      (spot.waveKm ? 'Waves sampled ' + Math.round(spot.waveKm) + ' km away. ' : '') +
        (spot.bearingKm ? 'Shoreline direction estimated ' + Math.round(spot.bearingKm) + ' km away. ' : '') +
        'Daily heights and ratings use the best-rated hour. * Estimated between ' +
        step +
        '-hour forecasts.',
      'score-note',
    ),
  );
}
export function summary(el, days, ratings, index, spot, grade) {
  const day = ratings?.[days.findIndex((d) => d.first <= index && d.last >= index)];
  if (!day) return;
  if (el.rendered !== day) {
    buildDay(el, day, spot);
    el.rendered = day;
  }
  const h = day.frames[index - day.frames[0].i];
  const score = h.frame?.score;
  grade.style.color = h.frame ? tone(score) : '';
  grade.replaceChildren(
    textNode('strong', h.frame ? label(score) : '—'),
    textNode('span', h.frame ? displayScore(score) + '/10' : 'Unrated'),
  );
  if (!day.best) return;
  const current = el.querySelector('.current-score');
  current.style.color = '';
  current.replaceChildren(
    textNode('strong', scoreText(h)),
    textNode('span', ' · ', 'divider'),
    textNode('span', h.time.clock + (h.time.estimated ? '*' : '') + ' ' + h.time.zone, 'clock'),
  );
  if (h.frame) {
    current.style.color = tone(h.frame.score);
    current.append(textNode('span', ' · ' + h.frame.wind, 'wind-desc'));
  }
  el.querySelectorAll('.hour').forEach((b) =>
    b.setAttribute('aria-pressed', String(+b.dataset.index === index)),
  );
}
