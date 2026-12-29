/**
 * ratings.js — Surf quality rating engine
 *
 * Computes swell, wind, and overall surf ratings from raw weather data
 * and coastal orientation. All scores are 0-10, mapped to labels/colors.
 *
 * Rating labels:
 *   Overall: Flat / Poor / Marginal / Fair / Good / Epic
 *   Swell & Wind: Flat / Poor / Marginal / Fair / Good / Perfect
 *
 * Colors (colorblind-friendly):
 *   Flat=#64748b  Poor=#e08a5e  Marginal=#d4a03a  Fair=#5bb8d4  Good=#3b82f6  Epic=#a855f7
 */

// ── Rating scale ──

const OVERALL_LABELS = [
  { min: 8,   label: 'Epic',     color: '#a855f7' },
  { min: 6.5, label: 'Good',     color: '#3b82f6' },
  { min: 4.5, label: 'Fair',     color: '#5bb8d4' },
  { min: 2.5, label: 'Marginal', color: '#d4a03a' },
  { min: 1,   label: 'Poor',     color: '#e08a5e' },
  { min: 0,   label: 'Flat',     color: '#64748b' },
];

const SUB_LABELS = [
  { min: 8,   label: 'Perfect',  color: '#3b82f6' },
  { min: 6.5, label: 'Good',     color: '#5bb8d4' },
  { min: 4.5, label: 'Fair',     color: '#d4a03a' },
  { min: 2.5, label: 'Marginal', color: '#e08a5e' },
  { min: 1,   label: 'Poor',     color: '#e08a5e' },
  { min: 0,   label: 'Flat',     color: '#64748b' },
];

function lookupRating(score, scale) {
  for (const entry of scale) {
    if (score >= entry.min) return entry;
  }
  return scale[scale.length - 1];
}

export function overallRating(score) { return lookupRating(score, OVERALL_LABELS); }
export function subRating(score) { return lookupRating(score, SUB_LABELS); }

/** Colorblind-safe rgba background tint for a rating color */
export function ratingBgColor(score) {
  const { color } = overallRating(score);
  // Parse hex to rgba at 0.2 opacity
  const r = parseInt(color.slice(1, 3), 16);
  const g = parseInt(color.slice(3, 5), 16);
  const b = parseInt(color.slice(5, 7), 16);
  return `rgba(${r},${g},${b},0.2)`;
}

// ── Angular math ──

/** Shortest angular difference in degrees (-180 to 180) */
function angDiff(a, b) {
  return ((a - b) % 360 + 540) % 360 - 180;
}

/** Compass direction label from degrees */
export function compassDir(deg) {
  const dirs = ['N','NNE','NE','ENE','E','ESE','SE','SSE','S','SSW','SW','WSW','W','WNW','NW','NNW'];
  return dirs[Math.round(((deg % 360) + 360) % 360 / 22.5) % 16];
}

// ── Swell rating ──

/**
 * Rate swell quality (0-10).
 *
 * Estimate open-water power from height and period. The direction
 * factor tapers to zero 100 degrees off axis. It does not model local
 * refraction, sheltering, separate swell trains or breaking height.
 *
 * @param {number} heightFt - significant wave height in feet
 * @param {number} periodS - peak period in seconds
 * @param {number} swellDir - swell direction (degrees, where it comes FROM)
 * @param {number} optimalDir - seaward direction of the coast (ideal swell source)
 * @returns {{ score: number, label: string, color: string }}
 */
export function rateSwell(heightFt, periodS, swellDir, optimalDir) {
  if (heightFt < 0.5 || periodS < 3) return { score: 0, ...subRating(0) };

  // Wave power in kW/m — formula expects meters, we store feet in the UI.
  const heightM = heightFt * 0.3048;
  const power = 0.49 * heightM * heightM * periodS;

  // Log curve tuned so "small fun" lands around 4 and "pumping" around 7-8.
  // `1 + 2*power` keeps low-end flat days near zero; the 4× scales to ~10.
  const powerScore = 4 * Math.log10(1 + 2 * power);

  // Use the shortest arc, including for swell that crosses north.
  const dirDiff = Math.abs(angDiff(swellDir, optimalDir));
  const dirFactor = Math.max(0, 1 - Math.pow(dirDiff / 100, 1.5));

  const score = Math.min(10, powerScore * dirFactor);
  return { score, ...subRating(score) };
}

// ── Wind rating ──

// Anchor the three wind profiles to mph. Interpolating both speed and
// direction avoids a sudden change in quality at e.g. 45° or 10 mph.
// These are model preferences, not calibrated observations of a break.
const windSpeeds = [0, 2, 5, 10, 15, 25, 40, 60];
const offshore = [10, 10, 9.5, 9, 7, 4.5, 1.5, 0.5];
const crossShore = [10, 10, 7.5, 5, 3, 1.5, 0.5, 0.25];
const onshore = [10, 10, 4, 2.5, 1.5, 0.75, 0.3, 0.1];

function windScore(speed, profile) {
  for (let i = 1; i < windSpeeds.length; i++) {
    if (speed <= windSpeeds[i]) {
      const t = (speed - windSpeeds[i - 1]) / (windSpeeds[i] - windSpeeds[i - 1]);
      return profile[i - 1] + t * (profile[i] - profile[i - 1]);
    }
  }
  return profile.at(-1);
}

export function rateWind(speedMph, windDir, offshoreDir) {
  const d = Math.abs(angDiff(windDir, offshoreDir));
  const side = windScore(speedMph, crossShore);
  const along = windScore(speedMph, d < 90 ? offshore : onshore);
  const score = side + (along - side) * Math.min(1, Math.abs(d - 90) / 60);
  let desc;
  if (speedMph < 3) desc = 'Glassy';
  else if (d < 45) desc = speedMph <= 10 ? 'Clean offshore' : speedMph <= 15 ? 'Offshore' : 'Strong offshore';
  else if (d < 135) desc = speedMph <= 6 ? 'Light side' : speedMph <= 12 ? 'Sideshore' : 'Choppy side';
  else desc = speedMph <= 5 ? 'Light onshore' : speedMph <= 10 ? 'Onshore' : speedMph <= 18 ? 'Choppy' : 'Blown out';
  return { score, ...subRating(score), desc };
}

// ── Overall rating ──

/**
 * Weighted geometric mean. Calm wind cannot create surf with no incoming swell.
 * @returns {{ score: number, label: string, color: string, desc: string }}
 */
export function rateOverall(swellResult, windResult) {
  const score = Math.min(10, swellResult.score ** 0.6 * windResult.score ** 0.4);
  const { label, color } = overallRating(score);

  let desc;
  if (label === 'Epic') desc = `${windResult.desc} with solid swell`;
  else if (label === 'Good') desc = `${windResult.desc} with moderate swell`;
  else if (label === 'Fair') desc = `Rideable with ${windResult.desc.toLowerCase()}`;
  else if (label === 'Marginal') desc = `Weak conditions, ${windResult.desc.toLowerCase()}`;
  else if (label === 'Poor') desc = `Poor — ${windResult.desc.toLowerCase()}`;
  else desc = 'Flat';

  return { score, label, color, desc };
}

// Keep the publisher, quick ranking previews and full hourly forecasts in
// the same units with the same incoming-wave and offshore-wind convention.
export function rateFrame(row, offshoreDir) {
  if (!row || !Number.isFinite(offshoreDir) || !row.every(Number.isFinite)) return null;
  const [height, period, swell, speed, wind] = row;
  if (height <= 0 || period <= 0 || speed < 0) return null;
  const wave = rateSwell(height, period, swell, (offshoreDir + 180) % 360);
  const air = rateWind(speed, wind, offshoreDir);
  return { score: rateOverall(wave, air).score, wind: air.desc };
}

// ── Unit conversion helpers ──

export const msToMph = (ms) => ms * 2.237;
export const mToFt = (m) => m * 3.281;

/**
 * Wind direction from u, v components (meteorological convention: where FROM).
 * u = eastward, v = northward.
 */
export function windDirection(u, v) {
  return (Math.atan2(-u, -v) * 180 / Math.PI + 360) % 360;
}

export function windSpeed(u, v) {
  return Math.sqrt(u * u + v * v);
}
