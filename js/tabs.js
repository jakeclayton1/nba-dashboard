// Hot zones, Compare, Career, League and Teams tabs.
import {
  store, loadPlayer, filterShots, stats, expectedMakes, leagueSeason, teamsSeason, seasonLabel,
  availableSeasons, seasonSummary, CURRENT_SEASON,
} from './data.js';
import { Court2D, heatColor, hexCenter, HEX_S, ZONES } from './court.js';
import { esc, pct, num, signed, lineChart, stackChart } from './charts.js';
import { S, openPlayer, playerLine, bindSearch, teamAbbr, teamName, teamColor, render, markAll, setPlayerHero, setHero } from './app.js';

const $ = s => document.querySelector(s);
const fmtS = s => `'${String(s + 1).slice(2)}`;

function setHead(view, P, idx, st, line) { setPlayerHero(P, idx, line ?? playerLine(P, idx, st)); }

// shot-level expected make rate -> per hex and per zone
async function withExpected(P, idx) {
  const exp = await expectedMakes(P, idx);
  let xe = 0, n = 0;
  idx.forEach((i, j) => { if (!Number.isNaN(exp[j])) { xe += exp[j] * (P.three[i] ? 1.5 : 1); n++; } });
  return { exp, xefg: n ? xe / n : NaN };
}

function dotsCourt(canvas, P, idx, { ymax = 320, size = 1 } = {}) {
  const c = new Court2D(canvas, { ymax });
  c.clear(); c.lines();
  const g = c.ctx, n = idx.length;
  const r = Math.max(1.1, Math.min(2.8, 40 / Math.sqrt(n + 1))) * c.dpr * size;
  g.globalAlpha = Math.max(0.3, Math.min(0.85, 22 / Math.sqrt(n + 1)));
  for (const made of [0, 1]) {
    g.fillStyle = made ? '#46c8f5' : '#ff7a3d';
    g.beginPath();
    for (const i of idx) {
      if (P.made[i] !== made || Number.isNaN(P.dx[i]) || P.dy[i] > ymax) continue;
      const x = c.px(P.dx[i]), y = c.py(P.dy[i]);
      g.moveTo(x + r, y); g.arc(x, y, r, 0, Math.PI * 2);
    }
    g.fill();
  }
  g.globalAlpha = 1;
  return c;
}

function hexMap(canvas, cells, { ymax = 320 } = {}) {
  // cells: [{id, size 0..1, v -1..1}]
  const c = new Court2D(canvas, { ymax });
  c.clear();
  for (const h of cells) {
    const [x, y] = hexCenter(h.id);
    if (y > ymax) continue;
    c.hex(x, y, HEX_S * 0.98 * Math.max(0.18, Math.min(1, h.size)), heatColor(h.v), 0.92);
  }
  c.lines('rgba(237,230,218,0.28)');
  return c;
}
function refOf(values, q = 0.96) { const s = values.filter(v => v > 0).sort((a, b) => a - b); return s.length ? s[Math.min(s.length - 1, Math.floor(q * s.length))] : 1; }

function hexCells(P, idx, exp) {
  const hx = new Map();
  idx.forEach((i, j) => {
    if (P.hex[i] < 0) return;
    let h = hx.get(P.hex[i]); if (!h) hx.set(P.hex[i], h = { a: 0, m: 0, x: 0 });
    h.a++; h.m += P.made[i]; h.x += Number.isNaN(exp[j]) ? P.made[i] : exp[j];
  });
  const ref = refOf([...hx.values()].map(h => h.a));
  return [...hx.entries()].map(([id, h]) => ({ id, size: Math.sqrt(h.a / ref), v: ((h.m - h.x) / h.a) * (h.a / (h.a + 6)) / 0.13 }));
}

// ---------------- Hot zones ----------------
export async function renderZones() {
  const view = $('#v-zones');
  const P = await loadPlayer(S.pid);
  const idx = filterShots(P, S.f);
  const st = stats(P, idx);
  setHead(view, P, idx, st);
  if (!idx.length) { $('#making').innerHTML = '<div class="empty">No shots match these filters.</div>'; $('#zonetbl').innerHTML = ''; new Court2D($('#hexc')).clear(); return; }
  $('#making').innerHTML = '<div class="spin">Comparing with the league…</div>';
  const { exp, xefg } = await withExpected(P, idx);
  const hx = new Map(), zt = Array.from({ length: 13 }, () => ({ a: 0, m: 0, x: 0, xn: 0 }));
  idx.forEach((i, j) => {
    const z = P.zone[i];
    if (z >= 0) { const t = zt[z]; t.a++; t.m += P.made[i]; if (!Number.isNaN(exp[j])) { t.x += exp[j]; t.xn++; } }
    if (P.hex[i] < 0) return;
    let h = hx.get(P.hex[i]); if (!h) hx.set(P.hex[i], h = { a: 0, m: 0, x: 0 });
    h.a++; h.m += P.made[i]; h.x += Number.isNaN(exp[j]) ? P.made[i] : exp[j];
  });
  const making = st.efg - xefg;
  $('#making').innerHTML = `<div class="v ${making >= 0 ? 'pos' : 'neg'}">${signed(making)}</div>
    <div class="l"><b>Shot making.</b> His eFG% is ${pct(st.efg)}; an average shooter taking the same shots, from the same spots in the same seasons, would make ${pct(xefg)}. Positive means he beats the league from his spots.</div>`;
  const ref = refOf([...hx.values()].map(h => h.a));
  const cells = [...hx.entries()].map(([id, h]) => ({ id, size: Math.sqrt(h.a / ref), v: ((h.m - h.x) / h.a) * (h.a / (h.a + 6)) / 0.13 }));
  hexMap($('#hexc'), cells, { ymax: 330 });
  let rows = '';
  zt.forEach((t, z) => {
    if (!t.a) return;
    const lg = t.xn ? t.x / t.xn : NaN, fg = t.m / t.a, d = fg - lg;
    rows += `<tr class="click" data-z="${z}"><td>${ZONES[z]}</td><td>${t.m}/${t.a}</td><td>${pct(fg)}</td><td>${pct(lg)}</td><td class="${d >= 0 ? 'pos' : 'neg'}">${signed(d)}</td><td>${pct(t.a / idx.length, 0)}</td></tr>`;
  });
  rows += `<tr class="tot"><td>All shots</td><td>${st.fgm}/${st.fga}</td><td>${pct(st.fg)}</td><td></td><td></td><td></td></tr>`;
  $('#zonetbl').innerHTML = `<thead><tr><th>Zone</th><th>FGM/A</th><th>FG%</th><th>Lg</th><th>+/-</th><th>Freq</th></tr></thead><tbody>${rows}</tbody>`
    + (P.noloc3 && idx.some(i => P.zone[i] < 0) ? `<caption class="note" style="caption-side:bottom;text-align:left">${idx.filter(i => P.zone[i] < 0).length} threes with no location are in the totals only.</caption>` : '');
  $('#zonetbl').onclick = e => { const tr = e.target.closest('tr[data-z]'); if (!tr) return; S.f.val = 'z' + tr.dataset.z; markAll(); openPlayer(S.pid, 'shots'); };
}

// ---------------- Compare ----------------
const CMP_ROWS = [
  ['Shots', s => s.fga, num, null], ['FG%', s => s.fg, pct, 1], ['2P%', s => s.fg2, pct, 1], ['3P%', s => s.fg3, pct, 1],
  ['3PA rate', s => s.rate3, v => pct(v, 0), null], ['eFG%', s => s.efg, pct, 1], ['Shot making', s => s.making, signed, 1],
  ['At the rim', s => s.mix[0], v => pct(v, 0), null], ['Mid-range', s => s.mix[2], v => pct(v, 0), null],
  ['Rim FG%', s => s.zfg[0], pct, 1], ['Mid FG%', s => s.zfg[2], pct, 1],
];
async function sideStats(P, idx) {
  const st = stats(P, idx);
  const { xefg, exp } = idx.length ? await withExpected(P, idx) : { xefg: NaN, exp: [] };
  st.making = st.efg - xefg;
  st.cells = hexCells(P, idx, exp);
  const g = [[0, 0], [0, 0], [0, 0]];
  for (const i of idx) { const z = P.zone[i]; const k = z === 0 ? 0 : z === 1 ? 1 : (z >= 2 && z <= 6) ? 2 : -1; if (k >= 0) { g[k][0]++; g[k][1] += P.made[i]; } }
  st.zfg = [g[0][1] / g[0][0], g[1][1] / g[1][0], g[2][1] / g[2][0]];
  return st;
}
export async function renderCompare() {
  const box = $('#cmp');
  document.querySelectorAll('#cmpmode button').forEach(b => b.classList.toggle('on', b.dataset.m === S.cmp.mode));
  $('#cmpmode').onclick = e => { const b = e.target.closest('button'); if (!b) return; S.cmp.mode = b.dataset.m; S.dirty.add('compare'); render('compare'); };
  box.innerHTML = '<div class="spin" style="grid-column:1/-1">Loading…</div>';
  setHero({ eyebrow: 'Compare', title: S.cmp.mode === 'players' ? 'Head to head' : 'Season vs season', line: 'Side by side, with your filters' });
  const A = await loadPlayer(S.pid);
  let sides;
  if (S.cmp.mode === 'players') {
    const B = await loadPlayer(S.cmp.pid2);
    sides = [{ P: A, idx: filterShots(A, S.f), label: A.name }, { P: B, idx: filterShots(B, S.f), label: B.name }];
  } else {
    const ss = A.seasons;
    if (!ss.includes(S.cmp.sA)) S.cmp.sA = ss[Math.max(0, ss.length - 2)];
    if (!ss.includes(S.cmp.sB)) S.cmp.sB = ss[ss.length - 1];
    sides = [S.cmp.sA, S.cmp.sB].map(s => ({ P: A, idx: filterShots(A, S.f, { season: s }), label: seasonLabel(s), season: s }));
  }
  const sts = await Promise.all(sides.map(s => sideStats(s.P, s.idx)));
  const col = (s, k) => `<div class="cmpcol" style="--tc:${teamColor(s.idx.length ? s.P.team[s.idx[s.idx.length - 1]] : (store.byId.get(s.P.id)?.team ?? 0))}">
    <div class="pname">${esc(S.cmp.mode === 'players' ? s.P.name : seasonLabel(s.season))}</div>
    ${S.cmp.mode === 'players'
      ? (k === 1 ? `<div class="search" style="margin:6px 0"><input id="cmpq" type="search" placeholder="Change player" autocomplete="off"><ul id="cmpr" class="results" hidden></ul></div>` : `<div class="pline" style="margin:6px 0 10px">${esc(store.byId.get(s.P.id)?.first ? `${seasonLabel(store.byId.get(s.P.id).first)} on` : '')}</div>`)
      : `<select data-side="${k}" style="margin:6px 0;width:100%">${A.seasons.slice().reverse().map(y => `<option value="${y}" ${y === s.season ? 'selected' : ''}>${seasonLabel(y)}</option>`).join('')}</select>`}
    <canvas class="court" id="cmpc${k}"></canvas>
    <div class="pline">${num(s.idx.length)} shots</div></div>`;
  const rows = CMP_ROWS.map(([l, f, fm, better]) => {
    const a = f(sts[0]), b = f(sts[1]);
    let ca = '', cb = '';
    if (better && !Number.isNaN(a) && !Number.isNaN(b) && a !== b) { ca = a > b ? 'w' : 'l'; cb = a > b ? 'l' : 'w'; }
    return `<tr><td class="${ca}">${fm(a)}</td><td>${l}</td><td class="${cb}">${fm(b)}</td></tr>`;
  }).join('');
  box.innerHTML = col(sides[0], 0) + col(sides[1], 1) + `<div class="card cmpstats"><table class="tbl"><tbody>${rows}</tbody></table>
    <div class="legend"><span>Colder than league</span><i class="grad"></i><span>Hotter</span></div><p class="note">${esc(S.cmp.mode === 'players' ? `Both sides use your filters (${document.querySelector('#chips')?.innerText.replace(/\n/g, ', ') || 'career'}).` : 'Your filters apply to both seasons, except the date range.')} Shot making compares each side with the league from the same spots.</p></div>`;
  sides.forEach((s, k) => hexMap($('#cmpc' + k), sts[k].cells, { ymax: 300 }));
  if (S.cmp.mode === 'players') bindSearch($('#cmpq'), $('#cmpr'), id => { S.cmp.pid2 = id; S.dirty.add('compare'); render('compare'); });
  else box.querySelectorAll('select[data-side]').forEach(sel => sel.addEventListener('change', e => { S.cmp[e.target.dataset.side === '0' ? 'sA' : 'sB'] = +e.target.value; S.dirty.add('compare'); render('compare'); }));
}

// ---------------- Career ----------------
export async function renderCareer() {
  const view = $('#v-career');
  const P = await loadPlayer(S.pid);
  const all = filterShots(P, S.f, { ignoreRange: true });
  const st = stats(P, all);
  setHead(view, P, all, st, `Every season, with your filters except the date range · ${num(st.fga)} shots`);
  const bySeason = new Map();
  for (const i of all) { let a = bySeason.get(P.season[i]); if (!a) bySeason.set(P.season[i], a = []); a.push(i); }
  const xs = [...bySeason.keys()].sort((a, b) => a - b);
  const per = xs.map(s => stats(P, bySeason.get(s)));
  if (!xs.length) { $('#trend').innerHTML = $('#mix').innerHTML = ''; $('#seasons').innerHTML = '<div class="empty">No shots match these filters.</div>'; return; }
  $('#trend').innerHTML = lineChart({
    xs, xLabel: fmtS, yFmt: v => (100 * v).toFixed(0) + '%',
    series: [
      { name: 'FG%', color: '#ede6da', values: per.map(p => p.fga >= 20 ? p.fg : NaN) },
      { name: '3P%', color: '#ff7a3d', values: per.map(p => p.a3 >= 15 ? p.fg3 : NaN) },
      { name: 'eFG%', color: '#46c8f5', values: per.map(p => p.fga >= 20 ? p.efg : NaN) },
    ],
  }) + '<p class="note">Seasons with fewer than 20 shots (15 threes for 3P%) are left off the lines.</p>';
  $('#mix').innerHTML = stackChart({
    xs, xLabel: fmtS, parts: [
      { name: 'Rim', color: '#46c8f5', values: per.map(p => p.mix[0]) },
      { name: 'Paint', color: '#5f7fb8', values: per.map(p => p.mix[1]) },
      { name: 'Mid-range', color: '#80848e', values: per.map(p => p.mix[2]) },
      { name: 'Three', color: '#ff7a3d', values: per.map(p => p.mix[3]) },
    ],
  });
  $('#seasons').innerHTML = xs.map((s, k) => `<button class="mini" data-s="${s}" style="text-align:left"><b>${seasonLabel(s)}</b><small>${num(per[k].fga)} shots · ${pct(per[k].efg)} eFG · ${pct(per[k].rate3, 0)} 3s</small><canvas class="court" id="cs${s}"></canvas></button>`).join('').replace(/<button class="mini"/g, '<button class="mini" title="Open this season"');
  // draw lazily to keep it quick for 20-season careers
  const io = new IntersectionObserver(entries => entries.forEach(en => {
    if (!en.isIntersecting) return; io.unobserve(en.target);
    const s = +en.target.id.slice(2); dotsCourt(en.target, P, bySeason.get(s), { ymax: 300, size: 0.8 });
  }), { rootMargin: '200px' });
  xs.forEach(s => io.observe($('#cs' + s)));
  $('#seasons').onclick = e => { const b = e.target.closest('[data-s]'); if (!b) return; S.f.range = 'year'; S.f.season = +b.dataset.s; openPlayer(S.pid, 'shots'); };
}

// ---------------- League ----------------
let lgTimer = null;
function zsum(zones, list) { let a = 0, m = 0; for (const z of list) { a += zones[z][0] + zones[z][2]; m += zones[z][1] + zones[z][3]; } return [a, m]; }
function seasonKpis(sm) {
  const z = sm.zones; let a2 = 0, m2 = 0, a3 = sm.nolocs3?.[0] || 0, m3 = sm.nolocs3?.[1] || 0;
  z.forEach(r => { a2 += r[0]; m2 += r[1]; a3 += r[2]; m3 += r[3]; });
  const fga = a2 + a3;
  return { fga, r3: a3 / fga, fg3: m3 / a3, efg: (m2 + m3 * 1.5) / fga, pps: (2 * m2 + 3 * m3) / fga, rim: zsum(z, [0])[0] / fga, mid: zsum(z, [2, 3, 4, 5, 6])[0] / fga, paint: zsum(z, [1])[0] / fga };
}
export async function renderLeague() {
  const seasons = availableSeasons().filter(s => seasonSummary(s));
  const sl = $('#lgslider');
  sl.min = seasons[0]; sl.max = seasons[seasons.length - 1];
  if (S.league.season == null || !seasons.includes(S.league.season)) S.league.season = seasons[seasons.length - 1];
  sl.value = S.league.season;
  const K = seasons.map(s => seasonKpis(seasonSummary(s).rs));
  const draw = async () => {
    const s = S.league.season, k = K[seasons.indexOf(s)];
    $('#lgseason').textContent = seasonLabel(s);
    const k0 = K[0];
    $('#lgkpis').innerHTML = [
      [pct(k.r3), 'of shots are 3s', `${pct(k0.r3)} in ${seasonLabel(seasons[0])}`],
      [pct(k.fg3), '3P%', ''], [pct(k.efg), 'eFG%', ''], [k.pps.toFixed(2), 'Points per shot', ''],
      [pct(k.rim, 0), 'At the rim', ''], [pct(k.mid, 0), 'Mid-range', `${pct(k0.mid, 0)} in ${seasonLabel(seasons[0])}`],
    ].map(([v, l, s2]) => `<div class="kpi"><div class="v">${v}</div><div class="l">${l}</div>${s2 ? `<div class="s">${s2}</div>` : ''}</div>`).join('');
    const charts = lineChart({
      xs: seasons, xLabel: fmtS, marker: s, yFmt: v => (100 * v).toFixed(0) + '%', yMin: 0,
      series: [{ name: '3-point share', color: '#ff7a3d', values: K.map(x => x.r3) }, { name: 'Mid-range share', color: '#80848e', values: K.map(x => x.mid) }, { name: 'Rim share', color: '#46c8f5', values: K.map(x => x.rim) }],
    });
    $('#lgtrend').innerHTML = charts;
    try {
      const L = await leagueSeason(s);
      if (S.league.season !== s) return;
      const part = L.rs, tot = part.hex.reduce((t, h) => t + h[1] + h[3], 0);
      const ref = refOf(part.hex.map(h => h[1] + h[3]), 0.985);
      const cells = part.hex.filter(h => h[1] + h[3] >= 3).map(h => {
        const a = h[1] + h[3], pps = (2 * h[2] + 3 * h[4]) / a;
        return { id: h[0], size: Math.sqrt(a / ref), v: (pps - 1.0) / 0.3 };
      });
      hexMap($('#lgc'), cells, { ymax: 330 });
      if (S.tab === 'league') setHero({ eyebrow: 'League', title: `The league in ${seasonLabel(s)}`, line: `${pct(k.r3)} of shots were threes, against ${pct(K[0].r3)} in ${seasonLabel(seasons[0])}` });
      void tot;
    } catch (e) { console.warn(e); }
  };
  sl.oninput = () => { S.league.season = +sl.value; draw(); };
  $('#lgplay').onclick = () => {
    if (lgTimer) { clearInterval(lgTimer); lgTimer = null; $('#lgplay').textContent = '▶'; return; }
    $('#lgplay').textContent = '■';
    if (S.league.season === seasons[seasons.length - 1]) S.league.season = seasons[0];
    seasons.forEach(s => leagueSeason(s).catch(() => {}));
    draw();
    lgTimer = setInterval(() => {
      const i = seasons.indexOf(S.league.season);
      if (i >= seasons.length - 1 || S.tab !== 'league') { clearInterval(lgTimer); lgTimer = null; $('#lgplay').textContent = '▶'; return; }
      S.league.season = seasons[i + 1]; sl.value = S.league.season; draw();
    }, 900);
  };
  await draw();
}

// ---------------- Teams ----------------
function teamKpis(e) {
  const z = e.zones; let a2 = 0, m2 = 0, a3 = 0, m3 = 0;
  z.forEach(r => { a2 += r[0]; m2 += r[1]; a3 += r[2]; m3 += r[3]; });
  const fga = a2 + a3;
  return { fga, r3: a3 / fga, fg3: m3 / a3, efg: (m2 + 1.5 * m3) / fga, rim: zsum(z, [0])[0] / fga, mid: zsum(z, [2, 3, 4, 5, 6])[0] / fga };
}
function fingerprint(canvas, e, Lpart, ymax) {
  const tTot = e.hex.reduce((t, h) => t + h[1], 0);
  const lTot = Lpart.hex.reduce((t, h) => t + h[1] + h[3], 0);
  const ref = refOf(e.hex.map(h => h[1]), 0.97);
  const cells = e.hex.filter(h => h[1] >= 2).map(h => {
    const lh = Lpart.hexMap.get(h[0]);
    const ls = lh ? (lh[1] + lh[3]) / lTot : 1e-5, ts = h[1] / tTot;
    return { id: h[0], size: Math.sqrt(h[1] / ref), v: Math.log2(ts / ls) / 1.6 };
  });
  hexMap(canvas, cells, { ymax });
}
export async function renderTeams() {
  const seasons = availableSeasons();
  if (S.team.season == null) S.team.season = seasons[seasons.length - 1];
  const sel = $('#tmseason');
  sel.innerHTML = seasons.slice().reverse().map(s => `<option value="${s}" ${s === S.team.season ? 'selected' : ''}>${seasonLabel(s)}</option>`).join('');
  $('#tmkind').value = S.team.kind; $('#tmsort').value = S.team.sort;
  sel.onchange = () => { S.team.season = +sel.value; S.dirty.add('teams'); render('teams'); };
  $('#tmkind').onchange = e => { S.team.kind = e.target.value; S.dirty.add('teams'); render('teams'); };
  $('#tmsort').onchange = e => { S.team.sort = e.target.value; S.dirty.add('teams'); render('teams'); };
  $('#tmgrid').innerHTML = '<div class="spin">Loading teams…</div>';
  let T, L;
  try { [T, L] = await Promise.all([teamsSeason(S.team.season), leagueSeason(S.team.season)]); }
  catch (e) { $('#tmgrid').innerHTML = '<div class="empty">Team data for this season is not available yet.</div>'; $('#tmdetail').innerHTML = ''; return; }
  const kind = S.team.kind;
  const Lpart = L[kind];
  const list = Object.entries(T.teams).filter(([, v]) => v[kind]).map(([k, v]) => ({ t: +k, e: v[kind], k: teamKpis(v[kind]) }));
  if (!list.length || !Lpart) { $('#tmgrid').innerHTML = '<div class="empty">No games of this type yet this season.</div>'; $('#tmdetail').innerHTML = ''; return; }
  const sorter = { r3: (a, b) => b.k.r3 - a.k.r3, efg: (a, b) => b.k.efg - a.k.efg, rim: (a, b) => b.k.rim - a.k.rim, name: (a, b) => teamName(a.t).localeCompare(teamName(b.t)) }[S.team.sort];
  list.sort(sorter);
  const lk = seasonKpis({ zones: Lpart.zones, nolocs3: Lpart.nolocs3 });
  $('#tmgrid').innerHTML = list.map(x => `<button class="team ${S.team.sel === x.t ? 'on' : ''}" data-t="${x.t}" style="--tc:${teamColor(x.t)}">
    <div class="tn">${teamAbbr(x.t)}</div><small>${esc(teamName(x.t))}</small>
    <canvas class="court" id="tf${x.t}"></canvas>
    <small>${pct(x.k.r3, 0)} 3s · ${pct(x.k.efg)} eFG · ${pct(x.k.rim, 0)} rim</small></button>`).join('');
  const io = new IntersectionObserver(en => en.forEach(n => { if (!n.isIntersecting) return; io.unobserve(n.target); const x = list.find(l => l.t === +n.target.id.slice(2)); fingerprint(n.target, x.e, Lpart, 300); }), { rootMargin: '200px' });
  list.forEach(x => io.observe($('#tf' + x.t)));
  $('#tmgrid').onclick = e => { const b = e.target.closest('[data-t]'); if (!b) return; S.team.sel = +b.dataset.t; S.dirty.add('teams'); render('teams').then(() => $('#tmdetail').scrollIntoView({ behavior: 'smooth', block: 'start' })); };
  // detail
  const d = list.find(x => x.t === S.team.sel);
  if (!d) { $('#tmdetail').innerHTML = `<p class="note">League this season: ${pct(lk.r3, 0)} of shots are 3s, ${pct(lk.efg)} eFG. Red hexes are spots a team uses more than the league does; blue, less. Tap a team for details.</p>`; return; }
  const zr = d.e.zones.map((r, z) => {
    const a = r[0] + r[2], m = r[1] + r[3], lr = Lpart.zones[z], la = lr[0] + lr[2], lm = lr[1] + lr[3];
    return a ? `<tr><td>${ZONES[z]}</td><td>${pct(a / d.k.fga, 0)}</td><td>${pct(la / lk.fga, 0)}</td><td>${pct(m / a)}</td><td>${pct(lm / la)}</td></tr>` : '';
  }).join('');
  const top = d.e.top.map(([pid, name, a, m, a3, m3]) => `<tr class="click" data-p="${pid}"><td>${esc(name)}</td><td>${a}</td><td>${pct(m / a)}</td><td>${a3 ? pct(m3 / a3) : '–'}</td><td>${pct((m + 0.5 * m3) / a)}</td></tr>`).join('');
  $('#tmdetail').innerHTML = `<div class="card tdetail" style="--tc:${teamColor(d.t)}"><div class="pname">${esc(teamName(d.t))}</div>
    <div class="pline">${seasonLabel(S.team.season)} ${kind === 'po' ? 'playoffs' : 'regular season'} · ${num(d.k.fga)} shots · ${pct(d.k.r3, 0)} 3s (league ${pct(lk.r3, 0)}) · ${pct(d.k.efg)} eFG (league ${pct(lk.efg)})</div>
    <div class="zwrap"><div><canvas class="court" id="tfbig"></canvas><div class="legend"><span>Less than league</span><i class="grad"></i><span>More</span></div></div>
    <div><table class="tbl"><thead><tr><th>Zone</th><th>Freq</th><th>Lg</th><th>FG%</th><th>Lg</th></tr></thead><tbody>${zr}</tbody></table></div></div>
    <h3 style="margin-top:14px">Top shooters</h3><table class="tbl" id="tmtop"><thead><tr><th>Player</th><th>FGA</th><th>FG%</th><th>3P%</th><th>eFG%</th></tr></thead><tbody>${top}</tbody></table></div>`;
  fingerprint($('#tfbig'), d.e, Lpart, 330);
  $('#tmtop').onclick = e => { const tr = e.target.closest('[data-p]'); if (!tr) return; const id = +tr.dataset.p; if (!store.byId.has(id)) return; S.f.range = 'year'; S.f.season = S.team.season; S.f.stype = kind; openPlayer(id, 'shots'); };
}
export { CURRENT_SEASON };
