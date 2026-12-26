import { FORECAST_HOURS, MAX_HOUR, hourToIndex, indexToHour } from './hours.js';

const HOUR = 3600000;

// Normally the newest available cycle is 5–11 hours old. Allow one missed
// cycle and scheduler jitter before declaring a delay.
export function readRun({ model, run, path }, now = Date.now()) {
  if (model === 'demo' && run === 'demo' && path === '/data/demo') {
    return { time: new Date(now), hour: 0, state: 'demo' };
  }
  const match = /^(\d{4})(\d{2})(\d{2})_(00|06|12|18)z$/.exec(run);
  if (!match || !['gfs', 'ecmwf'].includes(model) || path !== `/data/${model}/${run}`) {
    throw new Error('Invalid forecast manifest');
  }
  const iso = `${match[1]}-${match[2]}-${match[3]}T${match[4]}:00:00.000Z`;
  const time = new Date(iso);
  if (!Number.isFinite(+time) || time.toISOString() !== iso || time > now) {
    throw new Error('Invalid forecast cycle');
  }
  const age = (now - time) / HOUR;
  const state = age > MAX_HOUR ? 'expired' : age >= 18 ? 'delayed' : 'fresh';
  return { time, hour: indexToHour(hourToIndex(age)), state };
}

// The exact hour is always requested first. Favor forward playback, and
// never preload the full 14-day run on page load.
export function nearbyHours(hour, connection) {
  if (connection?.saveData || ['slow-2g', '2g'].includes(connection?.effectiveType)) return [];
  const index = hourToIndex(hour);
  return [index + 1, index - 1, index + 2]
    .filter(i => i >= 0 && i < FORECAST_HOURS.length)
    .map(indexToHour);
}
