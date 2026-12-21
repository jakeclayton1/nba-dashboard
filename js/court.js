// Court geometry, zones, hex grid and 2D court drawing.
// Units: tenths of a foot, hoop at (0,0), +x = shooter's right, +y = away from the baseline.
// Zone and hex math must match scripts/arclib.py.

export const ZONES = [
  'Restricted area', 'Paint (non-RA)', 'Mid L baseline', 'Mid L wing', 'Mid center',
  'Mid R wing', 'Mid R baseline', 'Left corner 3', 'Right corner 3', 'Left wing 3',
  'Top 3', 'Right wing 3', 'Backcourt',
];
export const ZONE_GROUP = [0, 1, 2, 2, 2, 2, 2, 3, 3, 3, 3, 3, 4]; // rim, paint, mid, three, heave

export function zoneOf(x, y, three) {
  if (three) {
    if (x === 0 && y === 0) return -1;
    if (y > 417) return 12;
    if (y <= 92 && Math.abs(x) >= 210) return x < 0 ? 7 : 8;
    const ang = Math.atan2(x, y) * 180 / Math.PI;
    return ang < -22.5 ? 9 : (ang > 22.5 ? 11 : 10);
  }
  if (y > 417) return 12;
  if (x * x + y * y <= 1600) return 0;
  if (Math.abs(x) <= 80 && y <= 137) return 1;
  if (y <= 92) return x < 0 ? 2 : 6;
  const ang = Math.atan2(x, y) * 180 / Math.PI;
  return ang < -22.5 ? 3 : (ang > 22.5 ? 5 : 4);
}

// Python's round() is round-half-even; match it so hex ids agree with the build.
function pyRound(v) {
  const f = Math.floor(v), d = v - f;
  if (d > 0.5) return f + 1;
  if (d < 0.5) return f;
  return f % 2 === 0 ? f : f + 1;
}

export const HEX_S = 15 / Math.sqrt(3);
export function hexId(x, y) {
  if (y > 417 || Math.abs(x) > 250 || y < -60) return -1;
  const qf = (Math.sqrt(3) / 3 * x - y / 3) / HEX_S;
  const rf = (2 / 3 * y) / HEX_S;
  const sf = -qf - rf;
  let q = pyRound(qf), r = pyRound(rf); const s = pyRound(sf);
  const dq = Math.abs(q - qf), dr = Math.abs(r - rf), ds = Math.abs(s - sf);
  if (dq > dr && dq > ds) q = -r - s; else if (dr > ds) r = -q - s;
  return (r + 50) * 200 + (q + 100);
}
export function hexCenter(id) {
  const r = Math.floor(id / 200) - 50, q = (id % 200) - 100;
  return [HEX_S * (Math.sqrt(3) * q + Math.sqrt(3) / 2 * r), HEX_S * 1.5 * r];
}

// ---- 2D court canvas (basket at the top) ----
export class Court2D {
  constructor(canvas, opts = {}) {
    this.c = canvas;
    this.ctx = canvas.getContext('2d');
    this.ymax = opts.ymax ?? 370; // how far from the hoop to show (tenths of a foot)
    this.pad = opts.pad ?? 6;
    this.resize();
  }
  resize() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2.5);
    const w = this.c.clientWidth || 300;
    const h = w * (this.ymax + 52.5 + 10) / 500;
    this.c.style.height = h + 'px';
    this.c.width = Math.round(w * dpr); this.c.height = Math.round(h * dpr);
    this.scale = (w * dpr - 2 * this.pad * dpr) / 500;
    this.ox = this.c.width / 2;
    this.oy = this.pad * dpr + 52.5 * this.scale;
    this.dpr = dpr;
  }
  px(x) { return this.ox + x * this.scale; }
  py(y) { return this.oy + y * this.scale; }
  toCourt(clientX, clientY) {
    const r = this.c.getBoundingClientRect();
    const X = (clientX - r.left) * this.dpr, Y = (clientY - r.top) * this.dpr;
    return [(X - this.ox) / this.scale, (Y - this.oy) / this.scale];
  }
  clear() {
    const g = this.ctx;
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.clearRect(0, 0, this.c.width, this.c.height);
  }
  lines(color = 'rgba(237,230,218,0.22)') {
    const g = this.ctx, s = this.scale;
    g.save();
    g.strokeStyle = color; g.lineWidth = Math.max(1, 1.2 * this.dpr);
    g.beginPath();
    // baseline + sidelines
    g.moveTo(this.px(-250), this.py(-52.5)); g.lineTo(this.px(250), this.py(-52.5));
    g.moveTo(this.px(-250), this.py(-52.5)); g.lineTo(this.px(-250), this.py(this.ymax));
    g.moveTo(this.px(250), this.py(-52.5)); g.lineTo(this.px(250), this.py(this.ymax));
    // paint
    g.rect(this.px(-80), this.py(-52.5), 160 * s, 190 * s);
    // free-throw circle
    g.moveTo(this.px(60), this.py(137.5));
    g.arc(this.px(0), this.py(137.5), 60 * s, 0, Math.PI);
    // restricted area
    g.moveTo(this.px(40), this.py(0));
    g.arc(this.px(0), this.py(0), 40 * s, 0, Math.PI);
    // three-point line
    const yc = Math.sqrt(237.5 * 237.5 - 220 * 220);
    g.moveTo(this.px(-220), this.py(-52.5)); g.lineTo(this.px(-220), this.py(yc));
    g.moveTo(this.px(220), this.py(-52.5)); g.lineTo(this.px(220), this.py(yc));
    const a = Math.atan2(yc, 220);
    g.moveTo(this.px(220), this.py(yc));
    g.arc(this.px(0), this.py(0), 237.5 * s, a, Math.PI - a);
    if (this.ymax >= 417) { g.moveTo(this.px(-250), this.py(417.5)); g.lineTo(this.px(250), this.py(417.5)); }
    g.stroke();
    // hoop + backboard
    g.strokeStyle = 'rgba(255,122,61,0.8)';
    g.beginPath(); g.arc(this.px(0), this.py(0), 7.5 * s, 0, Math.PI * 2); g.stroke();
    g.strokeStyle = 'rgba(237,230,218,0.5)';
    g.beginPath(); g.moveTo(this.px(-30), this.py(-12.5)); g.lineTo(this.px(30), this.py(-12.5)); g.stroke();
    g.restore();
  }
  hex(cx, cy, radius, fill, alpha = 1) {
    const g = this.ctx, R = radius * this.scale;
    const X = this.px(cx), Y = this.py(cy);
    g.globalAlpha = alpha;
    g.fillStyle = fill;
    g.beginPath();
    for (let i = 0; i < 6; i++) {
      const ang = Math.PI / 180 * (60 * i - 30);
      const px = X + R * Math.cos(ang), py = Y + R * Math.sin(ang);
      i ? g.lineTo(px, py) : g.moveTo(px, py);
    }
    g.closePath(); g.fill();
    g.globalAlpha = 1;
  }
}

// blue (cold) - grey - red (hot); v in [-1, 1]
export function heatColor(v) {
  v = Math.max(-1, Math.min(1, v));
  const grey = [128, 132, 142], hot = [240, 84, 66], cold = [60, 132, 230];
  const t = Math.abs(v), to = v >= 0 ? hot : cold;
  const c = grey.map((g, i) => Math.round(g + (to[i] - g) * t));
  return `rgb(${c[0]},${c[1]},${c[2]})`;
}
