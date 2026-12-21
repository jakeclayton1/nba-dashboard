// Small SVG charts: line chart and stacked bars. Quiet styling; values passed in, no external code.

const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export { esc };

export function lineChart({ series, xs, xLabel = x => x, yFmt = v => v, yMin, yMax, marker = null, height = 190 }) {
  const W = 640, H = height, L = 38, R = 12, T = 12, B = 26;
  const all = series.flatMap(s => s.values.filter(v => v != null && !Number.isNaN(v)));
  if (!all.length || !xs.length) return '<div class="empty">Not enough shots for a trend.</div>';
  let lo = yMin ?? Math.min(...all), hi = yMax ?? Math.max(...all);
  if (hi - lo < 1e-6) { lo -= 0.05; hi += 0.05; }
  const pad = (hi - lo) * 0.08; lo = yMin ?? lo - pad; hi = yMax ?? hi + pad;
  const X = i => L + (xs.length === 1 ? (W - L - R) / 2 : i * (W - L - R) / (xs.length - 1));
  const Y = v => T + (1 - (v - lo) / (hi - lo)) * (H - T - B);
  let s = `<svg viewBox="0 0 ${W} ${H}" class="chart" style="width:100%;height:auto;display:block" role="img">`;
  for (let k = 0; k <= 4; k++) {
    const v = lo + (hi - lo) * k / 4, y = Y(v);
    s += `<line x1="${L}" x2="${W - R}" y1="${y}" y2="${y}" stroke="#263049" stroke-width="1"/><text x="${L - 6}" y="${y + 4}" fill="#6c7484" font-size="11" text-anchor="end">${esc(yFmt(v))}</text>`;
  }
  const step = Math.max(1, Math.ceil(xs.length / 8));
  xs.forEach((x, i) => { if (i % step === 0 || i === xs.length - 1) s += `<text x="${X(i)}" y="${H - 8}" fill="#6c7484" font-size="11" text-anchor="middle">${esc(xLabel(x))}</text>`; });
  if (marker != null) { const i = xs.indexOf(marker); if (i >= 0) s += `<line x1="${X(i)}" x2="${X(i)}" y1="${T}" y2="${H - B}" stroke="#ede6da" stroke-opacity=".35" stroke-dasharray="3 3"/>`; }
  for (const se of series) {
    let d = '', pen = false;
    se.values.forEach((v, i) => {
      if (v == null || Number.isNaN(v)) { pen = false; return; }
      d += `${pen ? 'L' : 'M'}${X(i).toFixed(1)},${Y(v).toFixed(1)}`; pen = true;
    });
    s += `<path d="${d}" fill="none" stroke="${se.color}" stroke-width="2.2" stroke-linejoin="round" stroke-linecap="round"/>`;
    se.values.forEach((v, i) => { if (v != null && !Number.isNaN(v) && (xs.length < 25 || marker === xs[i])) s += `<circle cx="${X(i)}" cy="${Y(v)}" r="${marker === xs[i] ? 4 : 2.6}" fill="${se.color}"/>`; });
  }
  s += '</svg>';
  s += `<div class="legend" style="justify-content:flex-start;flex-wrap:wrap">${series.map(se => `<span style="display:inline-flex;align-items:center;gap:5px"><i style="width:12px;height:3px;border-radius:2px;background:${se.color}"></i>${esc(se.name)}</span>`).join('')}</div>`;
  return s;
}

export function stackChart({ xs, parts, xLabel = x => x, marker = null, height = 150 }) {
  // parts: [{name,color,values:[0..1]}]
  const W = 640, H = height, L = 8, R = 8, T = 6, B = 24;
  const bw = (W - L - R) / Math.max(1, xs.length);
  let s = `<svg viewBox="0 0 ${W} ${H}" style="width:100%;height:auto;display:block" role="img">`;
  xs.forEach((x, i) => {
    let y = H - B;
    for (const p of parts) {
      const h = (p.values[i] || 0) * (H - T - B);
      s += `<rect x="${(L + i * bw + 1).toFixed(1)}" y="${(y - h).toFixed(1)}" width="${Math.max(1, bw - 2).toFixed(1)}" height="${h.toFixed(1)}" fill="${p.color}" opacity="${marker == null || marker === x ? 0.9 : 0.45}"/>`;
      y -= h;
    }
  });
  const step = Math.max(1, Math.ceil(xs.length / 8));
  xs.forEach((x, i) => { if (i % step === 0 || i === xs.length - 1) s += `<text x="${L + i * bw + bw / 2}" y="${H - 8}" fill="#6c7484" font-size="11" text-anchor="middle">${esc(xLabel(x))}</text>`; });
  s += '</svg>';
  s += `<div class="legend" style="justify-content:flex-start;flex-wrap:wrap">${parts.map(p => `<span style="display:inline-flex;align-items:center;gap:5px"><i style="width:10px;height:10px;border-radius:2px;background:${p.color}"></i>${esc(p.name)}</span>`).join('')}</div>`;
  return s;
}

export const pct = (v, d = 1) => (v == null || Number.isNaN(v)) ? '–' : (100 * v).toFixed(d) + '%';
export const num = v => (v == null || Number.isNaN(v)) ? '–' : v.toLocaleString('en-US');
export const signed = (v, d = 1) => (v == null || Number.isNaN(v)) ? '–' : (v >= 0 ? '+' : '') + (100 * v).toFixed(d);
