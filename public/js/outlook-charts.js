import { scales } from './outlook-data.js';
export function createCharts(container) {
  const charts = [...container.querySelectorAll('.plot')],
    field = container.querySelector('.probe');
  const fix = (n) => Math.round(n * 100) / 100;
  function curve(nums, x, y) {
    const a = nums.map((v, i) => [x(i), y(v)]);
    const t = a.map((p, i) => {
      if (!i) return a[1][1] - p[1];
      if (i === a.length - 1) return p[1] - a[i - 1][1];
      const u = p[1] - a[i - 1][1],
        v = a[i + 1][1] - p[1];
      return u * v <= 0 ? 0 : (2 * u * v) / (u + v);
    });
    let d = 'M' + fix(a[0][0]) + ' ' + fix(a[0][1]);
    for (let i = 1; i < a.length; i++) {
      const [from, z] = a[i - 1],
        [to, w] = a[i],
        h = (to - from) / 3;
      d += 'C' + [from + h, z + t[i - 1] / 3, to - h, w - t[i] / 3, to, w].map(fix).join(' ');
    }
    return d;
  }
  const plots = [];
  let forecast, days;
  function drawCharts(data, groups, steps, cursor) {
    forecast = data;
    days = groups;
    const w = Math.round(charts[0].getBoundingClientRect().width),
      h = Math.round(charts[0].getBoundingClientRect().height);
    if (!w || !h) return;
    const left = parseFloat(getComputedStyle(container.querySelector('.days')).marginLeft);
    const space = w - left;
    const n = forecast.length;
    const x = (i) => left + ((i + 0.5) * space) / n;
    field.style.left = x(0) + 'px';
    field.style.width = x(n - 1) - x(0) + 'px';
    const edge = h - 33;
    charts.forEach((svg, q) => {
      const id = 'rw-active-' + q;
      const limit = q ? 10 : 2;
      const top = Math.max(
        q ? 20 : 6,
        Math.ceil(Math.max(...forecast.map((r) => r[q ? 3 : 0])) / limit) * limit,
      );
      const y = (v) => edge - ((edge - 13) * v) / top;
      const values = forecast.map((r) => r[q ? 3 : 0]);
      const d = curve(values, x, y);
      const ink = 'rw-hue-' + q;
      const { levels, ink: colors } = scales[q ? 0 : 1];
      let body =
        '<defs><linearGradient id="' +
        ink +
        '" gradientUnits="userSpaceOnUse" x1="0" x2="0" y1="' +
        edge +
        '" y2="' +
        y(levels.at(-1)) +
        '">' +
        levels
          .map((v, i) => '<stop offset="' + v / levels.at(-1) + '" stop-color="' + colors[i] + '"/>')
          .join('') +
        '</linearGradient><clipPath id="' +
        id +
        '"><rect class="sectionclip" width="' +
        space / 7 +
        '" height="' +
        h +
        '"/></clipPath></defs>';
      for (const v of [top, top / 2, 0]) {
        body += '<text x="0" y="' + fix(y(v) + 4) + '" font-size="12" fill="#555">' + v + '</text>';
        body +=
          '<path d="M' +
          left +
          ' ' +
          fix(y(v)) +
          'H' +
          w +
          '" stroke="' +
          (v ? '#ececec' : '#ccc') +
          '" fill="none" stroke-width="1"/>';
      }
      body +=
        '<path d="' +
        d +
        '" stroke="url(#' +
        ink +
        ')" stroke-opacity=".84" stroke-width="2.1" fill="none" stroke-linecap="round"/>';
      body +=
        '<path d="' +
        d +
        '" stroke="black" stroke-width="' +
        3.3 +
        '" fill="none" stroke-linecap="round" clip-path="url(#' +
        id +
        ')"/>';
      const stride = steps / (w < 470 ? 1 : 2);
      body +=
        '<path class="arr" d="M0 6.5V-6.5M-4 -2.5L0 -6.5L4 -2.5" fill="none" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.45"/>'.repeat(
          Math.floor(n / stride),
        );
      body += '<path class="hairline" stroke="#111" stroke-width="1" d="M0 5V' + edge + '"/>';
      body += '<circle class="mark" fill="black" stroke="white" stroke-width="1.8" r="5.3"/>';
      svg.setAttribute('viewBox', '0 0 ' + w + ' ' + h);
      svg.innerHTML = body;
      plots[q] = {
        svg,
        x,
        y,
        q,
        h,
        stride,
        values,
        space,
        left,
        cursor: svg.querySelector('.hairline'),
        dot: svg.querySelector('.mark'),
        clip: svg.querySelector('.sectionclip'),
        arrows: [...svg.querySelectorAll('.arr')],
      };
    });
    movePlots(cursor);
  }
  function movePlots(i) {
    const d = days.find((day) => i >= day.first && i <= day.last);
    for (const p of plots) {
      const xx = fix(p.x(i));
      p.clip.setAttribute('x', p.left + (d.first * p.space) / forecast.length);
      p.clip.setAttribute('width', (p.space * (d.last - d.first + 1)) / forecast.length);
      p.cursor.setAttribute('transform', 'translate(' + xx + ' 0)');
      p.dot.setAttribute('cx', xx);
      p.dot.setAttribute('cy', fix(p.y(p.values[i])));
      p.arrows.forEach((a, k) => {
        const at =
          i >= p.arrows.length * p.stride && k === p.arrows.length - 1 ? i : k * p.stride + (i % p.stride);
        a.style.display = !p.q && !forecast[at][0] ? 'none' : '';
        const rot = forecast[at][p.q ? 4 : 2] + 180;
        a.setAttribute('transform', 'translate(' + fix(p.x(at)) + ' ' + (p.h - 15) + ') rotate(' + rot + ')');
        a.setAttribute('stroke', at === i ? '#000' : '#757575');
        a.setAttribute('stroke-width', at === i ? '2' : '1.35');
      });
    }
  }

  return { drawCharts, movePlots };
}
