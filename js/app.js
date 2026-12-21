// Arc Lab: app shell, shared state, filters, search and the 3D Shots tab.
import {
  store, loadBase, loadPlayer, searchPlayers, filterShots, stats, defaultFilters, CATS, seasonLabel, fmtDate,
  CURRENT_SEASON, dayToDate, dateToDay, availableSeasons,
} from './data.js';
import { ZONES } from './court.js';
import { esc, pct, num } from './charts.js';
import * as tabs from './tabs.js';
import * as live from './live.js';

export const S = {
  tab: 'shots', pid: 201939, f: defaultFilters(),
  cmp: { mode: 'players', pid2: 2544, sA: null, sB: null },
  team: { season: null, kind: 'rs', sort: 'r3', sel: null },
  league: { season: null },
  dirty: new Set(),
};
const $ = s => document.querySelector(s);
const $$ = s => [...document.querySelectorAll(s)];
let scene = null;
export const teamAbbr = i => store.meta?.teams[i]?.[0] ?? '?';
export const teamName = i => store.meta?.teams[i]?.[1] ?? '?';
export const teamColor = i => store.meta?.teams[i]?.[2] ?? '#888';

// ---------- URL state ----------
const FKEYS = Object.keys(defaultFilters());
function writeHash() {
  const q = new URLSearchParams();
  q.set('p', S.pid);
  const d = defaultFilters();
  for (const k of FKEYS) if (S.f[k] != null && S.f[k] !== d[k]) q.set(k, S.f[k]);
  if (S.cam && S.cam !== 'courtside') q.set('cam', S.cam);
  if (S.tab === 'compare') { q.set('cm', S.cmp.mode); q.set('p2', S.cmp.pid2); if (S.cmp.sA) q.set('sa', S.cmp.sA); if (S.cmp.sB) q.set('sb', S.cmp.sB); }
  history.replaceState(null, '', `#${S.tab}?${q}`);
}
function readHash() {
  const h = location.hash.slice(1); if (!h) return;
  const [tab, qs] = h.split('?');
  if (['shots', 'zones', 'compare', 'career', 'league', 'teams', 'live'].includes(tab)) S.tab = tab;
  const q = new URLSearchParams(qs || '');
  if (q.get('p')) S.pid = +q.get('p');
  for (const k of FKEYS) if (q.has(k)) S.f[k] = ['season', 'from', 'to'].includes(k) ? +q.get(k) : q.get(k);
  if (q.get('cm')) S.cmp.mode = q.get('cm');
  if (q.get('p2')) S.cmp.pid2 = +q.get('p2');
  if (q.get('sa')) S.cmp.sA = +q.get('sa');
  if (q.get('sb')) S.cmp.sB = +q.get('sb');
  if (q.get('cam')) S.cam = q.get('cam');
}

// ---------- hero (shared header) ----------
const TAB_HERO = {
  league: ['League', 'The 3-point revolution', 'How and where the NBA has shot, from 1996-97 to now'],
  teams: ['Teams', 'Shot fingerprints', 'Where every team shoots compared with the league'],
  live: ['Live', 'Tonight', ''],
};
export function setHero({ eyebrow = 'Player', title = '', line = '', team = null, teamNote = '' } = {}) {
  $('#heroEyebrow').textContent = eyebrow;
  $('#pname').textContent = title;
  $('#pline').innerHTML = line;
  const tc = team != null && team >= 0 ? teamColor(team) : '#46c8f5';
  document.documentElement.style.setProperty('--tc', tc);
  $('#heroTeam').innerHTML = team != null && team >= 0 ? `<div class="ab">${teamAbbr(team)}</div><small>${esc(teamNote)}</small>` : '';
}
export function setPlayerHero(P, idx, line) {
  const last = idx.length ? idx[idx.length - 1] : P.n - 1;
  const t = P.n ? P.team[last] : (store.byId.get(P.id)?.team ?? null);
  setHero({ eyebrow: 'Player', title: P.name, line, team: t, teamNote: P.n ? seasonLabel(P.season[last]) : '' });
}

// ---------- tabs ----------
function showTab(t) {
  S.tab = t;
  $$('#tabs button').forEach(b => b.classList.toggle('on', b.dataset.tab === t));
  $$('.view').forEach(v => v.classList.toggle('on', v.id === 'v-' + t));
  $('#filterbar').style.display = ['league', 'live', 'teams'].includes(t) ? 'none' : '';
  if (TAB_HERO[t]) { const [, title, line] = TAB_HERO[t]; setHero({ eyebrow: TAB_HERO[t][0], title, line }); }
  else if (t === 'compare') setHero({ eyebrow: 'Compare', title: S.cmp.mode === 'players' ? 'Head to head' : 'Season vs season', line: 'Side by side with your filters' });
  if (t === 'shots') scene?.start(); else scene?.stop();
  if (t !== 'live') live.stop();
  writeHash();
  render(t);
}
export function markAll() { S.dirty = new Set(['shots', 'zones', 'compare', 'career', 'league', 'teams', 'live']); }
export async function render(t = S.tab, force = false) {
  if (!force && !S.dirty.has(t)) return;
  S.dirty.delete(t);
  try {
    if (t === 'shots') await renderShots();
    else if (t === 'zones') await tabs.renderZones(S);
    else if (t === 'compare') await tabs.renderCompare(S);
    else if (t === 'career') await tabs.renderCareer(S);
    else if (t === 'league') await tabs.renderLeague(S);
    else if (t === 'teams') await tabs.renderTeams(S);
    else if (t === 'live') await live.render(S);
  } catch (e) {
    console.error(e);
    const v = $('#v-' + t);
    v.insertAdjacentHTML('beforeend', `<div class="empty">Something went wrong loading this view (${esc(e.message)}).</div>`);
  }
}

export function openPlayer(id, tab = 'shots') {
  S.pid = id;
  if (S.f.range === 'year' && store.byId.get(id) && !(S.f.season >= store.byId.get(id).first && S.f.season <= store.byId.get(id).last)) S.f.range = 'career';
  markAll(); renderChips(); showTab(tab);
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

// ---------- search ----------
const POPULAR = [201939, 2544, 203999, 1628983, 1641705, 1629029, 203507, 977, 1717, 1629027];
export function recentPlayers() {
  try { return JSON.parse(localStorage.getItem('arclab.recent') || '[]').filter(id => store.byId.has(id)); } catch { return []; }
}
function remember(id) {
  try { const r = [id, ...recentPlayers().filter(x => x !== id)].slice(0, 6); localStorage.setItem('arclab.recent', JSON.stringify(r)); } catch { /* private mode */ }
}
export function bindSearch(input, list, onPick) {
  let sel = 0, items = [];
  const li = (p, i) => `<li data-i="${i}" class="it ${i === sel ? 'sel' : ''}"><span><span class="tm" style="color:${teamColor(p.team)}">${teamAbbr(p.team)}</span>${esc(p.name)}</span><small>${p.first === p.last ? seasonLabel(p.first) : `${p.first}–${String(p.last + 1).slice(2)}`} · ${num(p.shots)} shots</small></li>`;
  const draw = () => {
    if (!input.value.trim()) {
      const rec = recentPlayers().map(id => store.byId.get(id));
      const pop = POPULAR.filter(id => store.byId.has(id) && !rec.some(r => r.id === id)).map(id => store.byId.get(id)).slice(0, 8 - Math.min(rec.length, 4));
      items = [...rec.slice(0, 4), ...pop];
      let h = '';
      if (rec.length) h += '<li class="grp">Recent</li>' + rec.slice(0, 4).map((p, i) => li(p, i)).join('');
      h += '<li class="grp">Popular</li>' + pop.map((p, i) => li(p, i + Math.min(rec.length, 4))).join('');
      list.innerHTML = h; list.hidden = false; return;
    }
    items = searchPlayers(input.value, 8);
    if (!items.length) { list.innerHTML = '<li class="grp">No player found</li>'; list.hidden = false; return; }
    list.innerHTML = items.map(li).join('');
    list.hidden = false;
  };
  input.addEventListener('input', () => { sel = 0; draw(); });
  input.addEventListener('focus', () => { sel = 0; draw(); });
  input.addEventListener('keydown', e => {
    if (list.hidden) return;
    if (e.key === 'ArrowDown') { sel = Math.min(items.length - 1, sel + 1); draw(); e.preventDefault(); }
    else if (e.key === 'ArrowUp') { sel = Math.max(0, sel - 1); draw(); e.preventDefault(); }
    else if (e.key === 'Enter' && items[sel]) { pick(items[sel]); }
    else if (e.key === 'Escape') list.hidden = true;
  });
  const pick = p => { list.hidden = true; input.value = ''; input.blur(); remember(p.id); onPick(p.id); };
  list.addEventListener('pointerdown', e => { const el = e.target.closest('li[data-i]'); if (el) { e.preventDefault(); pick(items[+el.dataset.i]); } });
  input.addEventListener('blur', () => setTimeout(() => list.hidden = true, 150));
}

// ---------- filters ----------
const RANGE_LABEL = { season: 'This season', last10: 'Last 10 games', last25: 'Last 25 games', last30: 'Last 30 days', career: 'Career' };
export function rangeLabel(f = S.f) {
  if (f.range === 'year') return seasonLabel(f.season);
  if (f.range === 'custom') return `${f.from != null ? fmtDate(f.from) : '…'} – ${f.to != null ? fmtDate(f.to) : '…'}`;
  return RANGE_LABEL[f.range] || 'Career';
}
const PER_LABEL = { 1: 'Q1', 2: 'Q2', 3: 'Q3', 4: 'Q4', ot: 'OT', crunch: 'Last 5:00 of 4th/OT' };
function renderChips() {
  const f = S.f, c = [];
  const chip = (k, label) => c.push(`<button class="chip" data-clear="${k}" aria-label="Remove ${esc(label)}">${esc(label)}<span class="x">×</span></button>`);
  c.push(`<button class="chip range" data-open="1">${esc(rangeLabel())}</button>`);
  if (f.stype !== 'all') chip('stype', f.stype === 'rs' ? 'Regular season' : 'Playoffs');
  if (f.val !== 'all') chip('val', f.val === '2' ? '2-pointers' : f.val === '3' ? '3-pointers' : ZONES[+f.val.slice(1)]);
  if (f.cat !== 'all') chip('cat', CATS[+f.cat][1]);
  if (f.res !== 'all') chip('res', f.res === 'made' ? 'Makes' : 'Misses');
  if (f.per !== 'all') chip('per', PER_LABEL[f.per]);
  if (f.opp !== 'all') chip('opp', 'vs ' + teamAbbr(+f.opp));
  if (f.loc !== 'all') chip('loc', f.loc === 'home' ? 'Home' : 'Away');
  $('#chips').innerHTML = c.join('');
  const n = c.length - 1 + (f.range !== 'career' ? 1 : 0);
  $('#fcount').hidden = !n; $('#fcount').textContent = n;
}
function opts(key, list) {
  return `<div class="opts" data-k="${key}">${list.map(([v, l]) => `<button data-v="${v}" class="${String(S.f[key]) === String(v) ? 'on' : ''}">${esc(l)}</button>`).join('')}</div>`;
}
function renderFilterForm() {
  const f = S.f;
  const p = store.playerCache.get(S.pid);
  const seasons = p ? p.seasons : availableSeasons();
  const iso = d => d == null ? '' : dayToDate(d).toISOString().slice(0, 10);
  $('#fform').innerHTML = `
  <div class="fgroup"><label>Date range</label>${opts('range', [['season', 'This season'], ['last10', 'Last 10 games'], ['last25', 'Last 25 games'], ['last30', 'Last 30 days'], ['career', 'Career'], ['year', 'One season'], ['custom', 'Custom dates']])}
    <div ${f.range === 'year' ? '' : 'hidden'} style="margin-top:6px"><select id="fseason">${seasons.slice().reverse().map(s => `<option value="${s}" ${s === f.season ? 'selected' : ''}>${seasonLabel(s)}</option>`).join('')}</select></div>
    <div class="dates" ${f.range === 'custom' ? '' : 'hidden'}><input type="date" id="ffrom" value="${iso(f.from)}" min="1996-10-01"><input type="date" id="fto" value="${iso(f.to)}"></div></div>
  <div class="fgroup"><label>Games</label>${opts('stype', [['all', 'All'], ['rs', 'Regular season'], ['po', 'Playoffs']])}</div>
  <div class="fgroup"><label>Shot value</label>${opts('val', [['all', 'All'], ['2', '2s'], ['3', '3s']])}
    <div style="margin-top:6px"><select id="fzone"><option value="">Any zone</option>${ZONES.map((z, i) => `<option value="z${i}" ${f.val === 'z' + i ? 'selected' : ''}>${z}</option>`).join('')}</select></div></div>
  <div class="fgroup"><label>Shot type</label>${opts('cat', [['all', 'All'], ...CATS.slice(0, 8).map(([, l], i) => [i, l])])}</div>
  <div class="fgroup"><label>Result</label>${opts('res', [['all', 'All'], ['made', 'Makes'], ['miss', 'Misses']])}</div>
  <div class="fgroup"><label>Quarter</label>${opts('per', [['all', 'All'], ['1', 'Q1'], ['2', 'Q2'], ['3', 'Q3'], ['4', 'Q4'], ['ot', 'OT'], ['crunch', 'Crunch time']])}
    <p class="note">Crunch time here means the last 5:00 of the 4th quarter or overtime (the shot files don't carry the score).</p></div>
  <div class="fgroup"><label>Opponent</label><select id="fopp"><option value="all">Any team</option>${store.meta.teams.map((t, i) => [t, i]).sort((a, b) => a[0][1].localeCompare(b[0][1])).map(([t, i]) => `<option value="${i}" ${String(f.opp) === String(i) ? 'selected' : ''}>${esc(t[1])}</option>`).join('')}</select></div>
  <div class="fgroup"><label>Location</label>${opts('loc', [['all', 'All'], ['home', 'Home'], ['away', 'Away']])}</div>`;
  $$('#fform .opts').forEach(g => g.addEventListener('click', e => {
    const b = e.target.closest('button'); if (!b) return;
    const k = g.dataset.k; let v = b.dataset.v;
    S.f[k] = v;
    if (k === 'range' && v === 'year' && !S.f.season) S.f.season = seasons[seasons.length - 1];
    if (k === 'range' && v === 'custom' && S.f.from == null) { S.f.from = dateToDay(new Date()) - 60; S.f.to = dateToDay(new Date()); }
    changed(); renderFilterForm();
  }));
  $('#fseason')?.addEventListener('change', e => { S.f.season = +e.target.value; changed(); });
  $('#fzone').addEventListener('change', e => { S.f.val = e.target.value || 'all'; changed(); renderFilterForm(); });
  $('#fopp').addEventListener('change', e => { S.f.opp = e.target.value; changed(); });
  const dt = v => { if (!v) return null; const [y, m, d] = v.split('-').map(Number); return dateToDay(new Date(y, m - 1, d)); };
  $('#ffrom')?.addEventListener('change', e => { S.f.from = dt(e.target.value); changed(); });
  $('#fto')?.addEventListener('change', e => { S.f.to = dt(e.target.value); changed(); });
}
function changed() { markAll(); S.dirty.delete('league'); S.dirty.delete('teams'); S.dirty.delete('live'); renderChips(); writeHash(); render(); }

// ---------- Shots tab ----------
export function playerLine(P, idx, st) {
  const ss = [...new Set(idx.map(i => P.season[i]))].sort((a, b) => a - b);
  const span = ss.length ? (ss.length === 1 ? seasonLabel(ss[0]) : `${seasonLabel(ss[0])} to ${seasonLabel(ss[ss.length - 1])}`) : 'no shots';
  const lead = ['year', 'season'].includes(S.f.range) && ss.length === 1 ? (S.f.range === 'season' ? `This season (${span})` : span) : `${esc(rangeLabel())} · ${span}`;
  return `${lead} · ${num(st.fga)} shots in ${num(st.games)} games`;
}
function kpi(v, l, s = '') { return `<div class="kpi"><div class="v">${v}</div><div class="l">${l}</div>${s ? `<div class="s">${s}</div>` : ''}</div>`; }

async function renderShots() {
  const P = await loadPlayer(S.pid);
  const idx = filterShots(P, S.f);
  const st = stats(P, idx);
  setPlayerHero(P, idx, playerLine(P, idx, st));
  $('#kpis').innerHTML = kpi(num(st.fga), 'Shots') + kpi(pct(st.fg), 'FG%', `${num(st.fgm)} made`) + kpi(pct(st.fg3), '3P%', `${num(st.m3)}/${num(st.a3)}`)
    + kpi(pct(st.efg), 'eFG%') + kpi(pct(st.rate3, 0), '3PA rate') + kpi(num(st.games), 'Games');
  const nolocs = idx.filter(i => Number.isNaN(P.dx[i])).length;
  const zeroRim = idx.filter(i => P.x[i] === 0 && P.y[i] === 0 && !P.three[i] && P.season[i] <= 2009).length;
  const notes = [];
  if (zeroRim) notes.push(`${num(zeroRim)} at-rim shots from before 2010-11 were logged at the exact center of the hoop, so they're spread around the restricted area for drawing.`);
  if (nolocs) notes.push(`${num(nolocs)} three-pointers had no location and are counted but not drawn.`);
  if (idx.length > 0) notes.push('Tap a spot on the floor to see that shot.');
  $('#shotsnote').textContent = notes.join(' ');
  if (!scene) {
    try {
      const { ArcScene } = await import('./arc3d.js');
      scene = new ArcScene($('#stage'), { onPick: showShot });
      scene.onReplay = k => { $('#replayfill').style.width = k == null ? '0' : (k * 100).toFixed(1) + '%'; $('#replay').textContent = k == null ? '▶ Replay' : '■ Stop'; };
      if (S.cam) { scene.setView(S.cam, false); $$('#cams button').forEach(x => x.classList.toggle('on', x.dataset.cam === S.cam)); }
      if (S.tab === 'shots') scene.start();
    } catch (e) {
      console.error(e);
      $('#glmsg').hidden = false;
      const gl = (() => { try { return !!document.createElement('canvas').getContext('webgl2'); } catch { return false; } })();
      $('#glmsg').textContent = gl ? `The 3D view hit an error (${e.message}). The other tabs still work.` : 'This browser could not start 3D graphics (WebGL). The other tabs still work.';
      return;
    }
  }
  scene.setShots(P, idx);
  $('#shotcard').hidden = true;
  $('#glmsg').hidden = idx.length > 0;
  if (!idx.length) $('#glmsg').textContent = 'No shots match these filters.';
}
function fmtClock(c) { return `${Math.floor(c / 60)}:${String(c % 60).padStart(2, '0')}`; }
function showShot(i) {
  const card = $('#shotcard');
  if (i == null) { card.hidden = true; return; }
  const P = store.playerCache.get(S.pid);
  const g = P.games[P.game[i]];
  const per = P.period[i] <= 4 ? `Q${P.period[i]}` : (P.period[i] === 5 ? 'OT' : `${P.period[i] - 4}OT`);
  const dist = Math.round(Math.hypot(P.x[i], P.y[i]) / 10);
  const kind = (g.flags & 2) ? 'Playoffs' : (g.flags & 4) ? 'Play-in' : '';
  card.innerHTML = `<div class="r ${P.made[i] ? 'made' : 'miss'}">${P.made[i] ? 'MADE' : 'MISSED'} ${P.three[i] ? '3' : '2'}</div>
    <div>${esc(store.actions[P.act[i]])}${P.x[i] === 0 && P.y[i] === 0 ? '' : ` · ${dist} ft`}</div>
    <div class="d">${fmtDate(g.day)} · ${(g.flags & 1) ? 'vs' : '@'} ${teamAbbr(g.opp)} · ${per} ${fmtClock(P.clock[i])}${kind ? ' · ' + kind : ''}</div>`;
  card.hidden = false;
}

// ---------- boot ----------
async function boot() {
  readHash();
  try { await loadBase(); }
  catch (e) { $('#pname').textContent = 'Could not load data'; console.error(e); return; }
  if (!store.byId.has(S.pid)) S.pid = recentPlayers()[0] || 201939;
  if (!store.byId.has(S.cmp.pid2)) S.cmp.pid2 = 2544;
  const lu = [];
  lu.push(`History built ${new Date(store.meta.built).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })}`);
  if (store.live) lu.push(`current season updated ${new Date(store.live.generated).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}`);
  else lu.push('current-season data not available right now');
  $('#updated').textContent = lu.join(' · ');
  if (store.live) $('#fresh').innerHTML = `<i></i>Updated ${new Date(store.live.generated).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}`;
  $('#chips').addEventListener('click', e => {
    const b = e.target.closest('button'); if (!b) return;
    if (b.dataset.open) { renderFilterForm(); $('#sheet').hidden = false; return; }
    S.f[b.dataset.clear] = defaultFilters()[b.dataset.clear]; changed();
  });
  $('#doneF').addEventListener('click', () => $('#sheet').hidden = true);
  bindSearch($('#search'), $('#results'), id => openPlayer(id, ['league', 'teams', 'live', 'compare'].includes(S.tab) ? 'shots' : S.tab));
  document.querySelector('.brand').addEventListener('click', e => { e.preventDefault(); showTab('shots'); });
  $('#tabs').addEventListener('click', e => { const b = e.target.closest('button'); if (b) showTab(b.dataset.tab); });
  $('#openFilters').addEventListener('click', () => { renderFilterForm(); $('#sheet').hidden = false; });
  $('#closeF').addEventListener('click', () => $('#sheet').hidden = true);
  $('#sheet').addEventListener('click', e => { if (e.target.id === 'sheet') $('#sheet').hidden = true; });
  $('#resetF').addEventListener('click', () => { S.f = defaultFilters(); renderFilterForm(); changed(); });
  $('#cams').addEventListener('click', e => {
    const b = e.target.closest('button'); if (!b || !scene) return;
    $$('#cams button').forEach(x => x.classList.toggle('on', x === b)); S.cam = b.dataset.cam; scene.setView(b.dataset.cam); writeHash();
  });
  $('#replay').addEventListener('click', () => { if (!scene) return; scene.replaying ? scene.stopReplay() : scene.replay(); });
  document.addEventListener('visibilitychange', () => { if (document.hidden) { scene?.stop(); live.stop(); } else if (S.tab === 'shots') scene?.start(); else if (S.tab === 'live') render('live', true); });
  markAll(); renderChips(); showTab(S.tab);
}
boot();
export { CURRENT_SEASON };
