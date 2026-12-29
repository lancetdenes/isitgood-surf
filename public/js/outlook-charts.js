import { scales, daysFor, calm, hue } from './outlook-data.js';

// Wind and waves share an hourly cursor, axis and hit area. Only the marker
// moves when scrubbing within the current date or week.
export function createCharts(container) {
  const charts = [...container.querySelectorAll('.plot')];
  const field = container.querySelector('.probe');
  const round = (n) => Math.round(n * 100) / 100;
  let plots = [];
  function drawCharts(data, times, week, cursor, waveTop, windTop) {
    plots = [];
    const w = charts[0].clientWidth;
    if (!w || !data.length) return;
    const left = 25,
      right = 14,
      end = w - right,
      n = data.length;
    const x = (i) => round(n === 1 ? (left + end) / 2 : left + (i * (end - left)) / (n - 1));
    field.style.left = left + 'px';
    field.style.width = 'calc(100% - ' + (left + right) + 'px)';
    const ticks = [];
    if (week) {
      for (const d of daysFor(times)) ticks.push({ i: Math.round((d.first + d.last) / 2), text: d.weekday });
    } else {
      const interval = w < 370 ? 4 : 3;
      times.forEach((t, i) => {
        if (t.hour24 % interval === 0) ticks.push({ i, text: t.clock.replace(' ', '').replace(/m$/, '') });
      });
      if (!ticks.length) ticks.push({ i: 0, text: times[0].clock });
    }
    const visibleTicks = ticks.filter(
      (t, j) => !j || x(t.i) - x(ticks[j - 1].i) >= (t.text.length > 4 ? 42 : 28),
    );
    charts.forEach((svg, q) => {
      const h = svg.clientHeight;
      const edge = h - 34;
      const values = data.map((r) => r[q ? 3 : 0]);
      const top = q ? windTop : waveTop;
      const levelsY = q
        ? top % 3 === 0
          ? [top, (top * 2) / 3, top / 3, 0]
          : [top, top / 2, 0]
        : top === 12
          ? [12, 9, 6, 3, 0]
          : [top, (top * 2) / 3, top / 3, 0];
      const valid = q ? values : values.filter((v) => v > 0);
      const format = (v) => v.toFixed(q ? 0 : 1);
      const low = format(Math.min(...valid)),
        high = format(Math.max(...valid));
      const range = svg.previousElementSibling.querySelector('.extent');
      range.textContent = valid.length ? (low === high ? low : low + '–' + high) + (q ? ' mph' : ' ft') : '';
      const y = (v) => round(edge - ((edge - 10) * v) / top);
      const id = 'ink-' + q;
      const { levels, ink } = scales[q ? 0 : 1];
      let body = `<defs><linearGradient id="${id}" gradientUnits="userSpaceOnUse" x1="0" x2="0" y1="${edge}" y2="${y(levels.at(-1))}">`;
      levels.forEach((v, i) => {
        body += `<stop offset="${v / levels.at(-1)}" stop-color="${ink[i]}"/>`;
      });
      body += '</linearGradient></defs>';
      for (const v of levelsY) {
        body += `<text x="0" y="${y(v) + 4}" font-size="11" fill="#60676b">${v}</text>
           <path d="M${left} ${y(v)}H${end}" stroke="#e1e6e8"/>`;
      }
      // Gaps in the wave field have no reported height. Leave them blank.
      for (let i = 0; i < n; ) {
        if (!q && !values[i]) {
          i++;
          continue;
        }
        const start = i;
        let path = 'M' + x(i) + ' ' + y(values[i++]);
        while (i < n && (q || values[i])) {
          path += 'L' + x(i) + ' ' + y(values[i++]);
        }
        body += `<path d="${path}V${edge}H${x(start)}Z" fill="url(#${id})" opacity="${q ? 0.25 : 0.32}"/>
          <path d="${path}" stroke="url(#${id})" stroke-width="2.2" stroke-linejoin="round" fill="none"/>`;
      }
      // Direction varies faster than the labels fit, especially over a week.
      // Space arrows independently, and skip a rounded zero wind or missing sea.
      const stride = Math.max(1, Math.ceil((24 * (n - 1)) / (end - left)));
      for (let i = 0; i < n; i += stride) {
        if (q ? calm(values[i]) : !values[i]) continue;
        const rot = data[i][q ? 4 : 2] + 180;
        body += `<path class="direction" transform="translate(${x(i)} ${edge + 11}) rotate(${rot})" d="M0 5V-5M-3.5 -1.5L0 -5L3.5 -1.5" stroke="${hue(values[i], !q)}" stroke-width="1.7" stroke-linecap="round" fill="none"/>`;
      }
      for (const { i, text } of visibleTicks) {
        body += `<text x="${x(i)}" y="${h - 3}" text-anchor="middle" font-size="11" fill="#555">${text}</text>`;
      }
      body += `<path class="hairline" stroke="#253039" d="M0 3V${edge}"/>
        <circle class="mark" fill="#16252c" stroke="white" stroke-width="1.8" r="4.6"/>`;
      svg.setAttribute('viewBox', `0 0 ${w} ${h}`);
      svg.innerHTML = body;
      plots.push({ x, y, q, values, line: svg.querySelector('.hairline'), dot: svg.querySelector('.mark') });
    });
    movePlots(cursor);
  }
  function movePlots(i) {
    for (const p of plots) {
      p.line.setAttribute('transform', 'translate(' + p.x(i) + ' 0)');
      p.dot.style.display = p.q || p.values[i] ? '' : 'none';
      p.dot.setAttribute('cx', p.x(i));
      p.dot.setAttribute('cy', p.y(p.values[i]));
    }
  }
  return { drawCharts, movePlots };
}
