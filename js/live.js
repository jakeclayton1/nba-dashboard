// Live tab: tonight's games from ESPN's public API, with the Action's snapshot as a fallback.
import { LIVE_BASE, store, normKey } from './data.js';
import { Court2D } from './court.js';
import { esc } from './charts.js';
import { S, openPlayer, teamAbbr, teamColor, setHero } from './app.js';

const $ = s => document.querySelector(s);
const ESPN = 'https://site.api.espn.com/apis/site/v2/sports/basketball/nba/';
const CORE = 'https://sports.core.api.espn.com/v2/sports/basketball/leagues/nba/';
const ESPN_ABBR = { WSH: 'WAS', GS: 'GSW', NY: 'NYK', SA: 'SAS', NO: 'NOP', UTAH: 'UTA', PHO: 'PHX', BRK: 'BKN' };
const NOLOC = -214748340;

let timer = null;
const L = { date: null, sel: null, side: 'both', source: '', games: [], gameCache: new Map() };

export function stop() { if (timer) { clearTimeout(timer); timer = null; } }

function etDate(d = new Date()) {
  const p = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
  return p.replace(/-/g, '');
}
function shiftDate(ymd, n) {
  const d = new Date(Date.UTC(+ymd.slice(0, 4), +ymd.slice(4, 6) - 1, +ymd.slice(6, 8) + n));
  return d.toISOString().slice(0, 10).replace(/-/g, '');
}
function niceDate(ymd) {
  const d = new Date(Date.UTC(+ymd.slice(0, 4), +ymd.slice(4, 6) - 1, +ymd.slice(6, 8)));
  return d.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' });
}
async function getJSON(url, ms = 9000) {
  const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), ms);
  try { const r = await fetch(url, { signal: ctl.signal, cache: 'no-store' }); if (!r.ok) throw new Error(r.status); return await r.json(); }
  finally { clearTimeout(t); }
}
const tIdx = abbr => {
  const a = ESPN_ABBR[abbr] || abbr;
  const i = store.meta.teams.findIndex(t => t[0] === a);
  return i;
};
const refId = ref => { const m = /\/(\d+)(?:\?|$)/.exec(ref || ''); return m ? m[1] : null; };

function parseScoreboard(sb) {
  return (sb.events || []).map(ev => {
    const c = ev.competitions?.[0] || {};
    const side = h => { const x = (c.competitors || []).find(t => t.homeAway === h) || {}; return { abbr: ESPN_ABBR[x.team?.abbreviation] || x.team?.abbreviation || '?', espn: x.team?.id, score: x.score ?? '', idx: tIdx(x.team?.abbreviation) }; };
    return { id: ev.id, state: ev.status?.type?.state || 'pre', detail: ev.status?.type?.shortDetail || '', start: ev.date, home: side('home'), away: side('away') };
  });
}

// ESPN plays -> [x, y, made, three, teamIdx, period, clock, athleteId, actionText]
export function parsePlays(items, teamByEspn) {
  const out = [];
  for (const p of items) {
    if (!p || !p.shootingPlay) continue;
    const pa = p.pointsAttempted ?? (/three point/i.test(p.text || '') || p.scoreValue === 3 ? 3 : 2);
    if (pa !== 2 && pa !== 3) continue;
    const x = p.coordinate?.x, y = p.coordinate?.y;
    if (x == null || y == null || x <= NOLOC + 1 || x < -100) continue;
    const team = teamByEspn[refId(p.team?.$ref) ?? p.team?.id];
    const ath = refId(p.participants?.[0]?.athlete?.$ref) ?? p.participants?.[0]?.athlete?.id;
    const clock = Math.round(p.clock?.value ?? 0);
    out.push([Math.round((x - 25) * 10), Math.round(y * 10), p.scoringPlay ? 1 : 0, pa === 3 ? 1 : 0, team ?? -1, p.period?.number ?? 0, clock, ath, p.type?.text || '']);
  }
  return out;
}

async function espnGame(g) {
  const sum = await getJSON(`${ESPN}summary?event=${g.id}`);
  const comp = sum.header?.competitions?.[0];
  const teamByEspn = {};
  for (const t of comp?.competitors || []) teamByEspn[t.team?.id ?? t.id] = tIdx(t.team?.abbreviation);
  const names = {};
  for (const tb of sum.boxscore?.players || []) for (const st of tb.statistics || []) for (const a of st.athletes || []) if (a.athlete) names[a.athlete.id] = a.athlete.displayName;
  let items = [];
  try {
    const first = await getJSON(`${CORE}events/${g.id}/competitions/${g.id}/plays?limit=1000`);
    items = first.items || [];
    for (let pg = 2; pg <= (first.pageCount || 1); pg++) items = items.concat((await getJSON(`${CORE}events/${g.id}/competitions/${g.id}/plays?limit=1000&page=${pg}`)).items || []);
  } catch (e) {
    items = sum.plays || [];
  }
  return { shots: parsePlays(items, teamByEspn), names };
}

export async function render() {
  stop();
  if (!L.date) L.date = etDate();
  $('#lvdate').textContent = niceDate(L.date) + (L.date === etDate() ? ' · Today' : '');
  $('#lvprev').onclick = () => { L.date = shiftDate(L.date, -1); L.sel = null; render(); };
  $('#lvnext').onclick = () => { L.date = shiftDate(L.date, 1); L.sel = null; render(); };
  if (!L.games.length || L.gamesDate !== L.date) $('#lvgames').innerHTML = '<div class="spin">Loading games…</div>';
  let games, source;
  try { games = parseScoreboard(await getJSON(`${ESPN}scoreboard?dates=${L.date}`)); source = 'espn'; }
  catch (e) {
    try { const snap = await getJSON(`${LIVE_BASE}days/${L.date}.json`); games = snap.games; source = 'snapshot'; L.snapTime = snap.generated; }
    catch (e2) { games = []; source = 'none'; }
  }
  L.games = games; L.gamesDate = L.date; L.source = source;
  const sub = source === 'espn' ? 'Scores and shots straight from ESPN, refreshing about every 20 seconds while games are on.'
    : source === 'snapshot' ? `Scores and shots as of ${new Date(L.snapTime).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}. They update about every 15 minutes during games.`
      : 'No games found for this date, or the score service is unreachable right now.';
  if (S.tab === 'live') setHero({ eyebrow: 'Live', title: L.date === etDate() ? 'Tonight' : niceDate(L.date), line: esc(sub) });
  if (!games.length) { $('#lvgames').innerHTML = '<div class="empty">No NBA games on this date.</div>'; $('#lvgame').innerHTML = ''; return; }
  if (!L.sel || !games.some(g => g.id === L.sel)) L.sel = (games.find(g => g.state === 'in') || games.find(g => g.state === 'post') || games[0]).id;
  $('#lvgames').innerHTML = games.map(g => `<button class="game ${g.id === L.sel ? 'on' : ''}" data-g="${g.id}">
    <div class="t"><span style="color:${g.away.idx >= 0 ? teamColor(g.away.idx) : 'inherit'}">${esc(g.away.abbr)}</span><b>${esc(g.away.score)}</b></div>
    <div class="t"><span style="color:${g.home.idx >= 0 ? teamColor(g.home.idx) : 'inherit'}">${esc(g.home.abbr)}</span><b>${esc(g.home.score)}</b></div>
    <small>${g.state === 'in' ? '<i class="live-dot"></i>' : ''}${esc(g.state === 'pre' ? new Date(g.start).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }) : g.detail)}</small></button>`).join('');
  $('#lvgames').onclick = e => { const b = e.target.closest('[data-g]'); if (!b) return; L.sel = b.dataset.g; L.side = 'both'; render(); };
  await renderGame(games.find(g => g.id === L.sel));
  if (S.tab === 'live' && !document.hidden && games.some(g => g.state === 'in')) timer = setTimeout(() => { if (S.tab === 'live') render(); }, source === 'espn' ? 20000 : 60000);
}

async function renderGame(g) {
  const box = $('#lvgame');
  if (g.state === 'pre') { box.innerHTML = '<div class="empty">This game hasn\'t started yet.</div>'; return; }
  if (!L.gameCache.has(g.id)) box.innerHTML = '<div class="spin">Loading shots…</div>';
  let data = null, src = '';
  if (L.source === 'espn') { try { data = await espnGame(g); src = 'espn'; } catch (e) { console.warn(e); } }
  if (!data) {
    try { const c = await getJSON(`${LIVE_BASE}games/${g.id}.json`); data = { shots: c.shots, names: c.athletes }; src = 'snapshot'; }
    catch (e) { data = L.gameCache.get(g.id) || null; }
  }
  if (!data) { box.innerHTML = '<div class="empty">Shot data for this game isn\'t available yet.</div>'; return; }
  L.gameCache.set(g.id, data);
  const shots = data.shots.filter(s => L.side === 'both' || (L.side === 'home' ? s[4] === g.home.idx : s[4] === g.away.idx));
  const per = new Map();
  for (const s of shots) { const k = s[7]; let r = per.get(k); if (!r) per.set(k, r = { id: k, team: s[4], a: 0, m: 0, a3: 0, m3: 0 }); r.a++; r.m += s[2]; r.a3 += s[3]; r.m3 += s[2] & s[3]; }
  const rows = [...per.values()].sort((a, b) => b.a - a.a).slice(0, 14);
  const name = id => data.names?.[id] || 'Unknown';
  box.innerHTML = `<div class="card">
    <div class="seg" id="lvside"><button data-s="both" class="${L.side === 'both' ? 'on' : ''}">Both</button><button data-s="away" class="${L.side === 'away' ? 'on' : ''}">${esc(g.away.abbr)}</button><button data-s="home" class="${L.side === 'home' ? 'on' : ''}">${esc(g.home.abbr)}</button></div>
    <canvas class="court" id="lvc"></canvas>
    <div class="legend"><span>● made</span><span>○ missed</span><span>${shots.length} shots${src === 'snapshot' ? ' · from snapshot' : ''}</span></div>
    <table class="tbl" id="lvtbl" style="margin-top:10px"><thead><tr><th>Player</th><th>FG</th><th>3P</th></tr></thead><tbody>
    ${rows.map(r => `<tr class="click" data-n="${esc(name(r.id))}"><td><span style="color:${r.team >= 0 ? teamColor(r.team) : 'inherit'}">${r.team >= 0 ? teamAbbr(r.team) : ''}</span> ${esc(name(r.id))}</td><td>${r.m}/${r.a}</td><td>${r.m3}/${r.a3}</td></tr>`).join('')}
    </tbody></table><p class="note">Locations from ESPN are rounded to the nearest foot. Tap a player to open his shots.</p></div>`;
  const c = new Court2D($('#lvc'), { ymax: 330 });
  c.clear(); c.lines();
  const ctx = c.ctx, r = 3.2 * c.dpr;
  for (const s of shots) {
    if (s[1] > 330) continue;
    const col = s[4] >= 0 ? teamColor(s[4]) : '#ede6da';
    ctx.beginPath(); ctx.arc(c.px(s[0]), c.py(s[1]), r, 0, Math.PI * 2);
    if (s[2]) { ctx.fillStyle = col; ctx.globalAlpha = 0.9; ctx.fill(); }
    else { ctx.strokeStyle = col; ctx.lineWidth = 1.4 * c.dpr; ctx.globalAlpha = 0.75; ctx.stroke(); }
  }
  ctx.globalAlpha = 1;
  $('#lvside').onclick = e => { const b = e.target.closest('[data-s]'); if (!b) return; L.side = b.dataset.s; renderGame(g); };
  $('#lvtbl').onclick = e => {
    const tr = e.target.closest('[data-n]'); if (!tr) return;
    const k = normKey(tr.dataset.n);
    const p = store.index.find(x => x.key === k);
    if (p) { S.f.range = 'season'; openPlayer(p.id, 'shots'); }
  };
}
