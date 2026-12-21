// Data loading, decoding and filtering.
import { zoneOf, hexId, ZONE_GROUP } from './court.js';

export const REPO = 'jakeclayton1/nba-dashboard';
export const LIVE_BASE = `https://raw.githubusercontent.com/${REPO}/live-data/live/`;
export const HIST_BASE = './data/';
export const EPOCH = Date.UTC(1996, 0, 1);
export const DAY = 86400000;

export function dayToDate(d) { return new Date(EPOCH + d * DAY); }
export function dateToDay(date) {
  return Math.round((Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) - EPOCH) / DAY);
}
export function seasonOfDay(d) { const dt = dayToDate(d); const y = dt.getUTCFullYear(); return dt.getUTCMonth() >= 7 ? y : y - 1; }
export function seasonLabel(s) { return `${s}-${String((s + 1) % 100).padStart(2, '0')}`; }
export function fmtDate(d) {
  return dayToDate(d).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
}
export function todayDay() { return dateToDay(new Date()); }
export const CURRENT_SEASON = seasonOfDay(todayDay());

// ---- shot type categories ----
export const CATS = [
  ['jumper', 'Jumpers'], ['pullup', 'Pull-ups'], ['stepback', 'Step-backs'], ['floater', 'Floaters'],
  ['layup', 'Layups'], ['dunk', 'Dunks'], ['hook', 'Hooks'], ['tip', 'Tips & putbacks'], ['other', 'Other'],
];
export function catOf(action) {
  const a = action.toLowerCase();
  if (/tip|putback|put back|follow up/.test(a)) return 7;
  if (/dunk/.test(a)) return 5;
  if (/layup|lay up|finger roll/.test(a)) return 4;
  if (/hook/.test(a)) return 6;
  if (/float/.test(a)) return 3;
  if (/step ?back/.test(a)) return 2;
  if (/pull ?-?up/.test(a)) return 1;
  if (/jump|fade|turnaround|bank|shot/.test(a)) return 0;
  return 8;
}

const json = async (url, opts) => {
  const r = await fetch(url, opts);
  if (!r.ok) throw new Error(`${r.status} ${url}`);
  return r.json();
};
const bin = async (url) => {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`${r.status} ${url}`);
  return r.arrayBuffer();
};

// ---- global store ----
export const store = {
  meta: null, live: null, index: [], byId: new Map(), actions: [], actionCat: [],
  leagueCache: new Map(), teamCache: new Map(), playerCache: new Map(),
};

function actionIndex(str) {
  let i = store.actionMap.get(str);
  if (i === undefined) {
    i = store.actions.length; store.actions.push(str); store.actionCat.push(catOf(str)); store.actionMap.set(str, i);
  }
  return i;
}

export async function loadBase() {
  const [meta, index] = await Promise.all([json(HIST_BASE + 'meta.json'), json(HIST_BASE + 'players.json')]);
  store.meta = meta;
  store.actionMap = new Map();
  meta.actions.forEach(actionIndex);
  for (const [id, name, first, last, shots, team] of index) {
    const p = { id, name, first, last, shots, team, hist: true, live: false, key: normKey(name) };
    store.index.push(p); store.byId.set(id, p);
  }
  try {
    const live = await json(LIVE_BASE + 'meta.json', { cache: 'no-cache' });
    store.live = live;
    const lidx = await json(LIVE_BASE + 'players.json', { cache: 'no-cache' });
    for (const [id, name, , , shots, team] of lidx) {
      let p = store.byId.get(id);
      if (!p) { p = { id, name, first: live.season, last: live.season, shots: 0, team, hist: false, key: normKey(name) }; store.index.push(p); store.byId.set(id, p); }
      p.live = true; p.liveShots = shots; p.shots += shots; p.last = live.season; p.team = team;
    }
    store.index.sort((a, b) => b.shots - a.shots);
  } catch (e) {
    console.warn('live data unavailable', e);
  }
  return store;
}

export function normKey(name) {
  return name.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9 ]/g, ' ')
    .split(/\s+/).filter(w => w && !['jr', 'sr', 'ii', 'iii', 'iv'].includes(w)).join(' ');
}

export function searchPlayers(q, limit = 8) {
  const k = normKey(q);
  if (!k) return [];
  const out = [];
  for (const p of store.index) {
    const i = p.key.indexOf(k);
    if (i === 0 || (i > 0 && p.key[i - 1] === ' ')) { out.push(p); if (out.length >= limit) break; }
  }
  return out;
}

function decode(buf, actionTable) {
  const dv = new DataView(buf);
  if (String.fromCharCode(dv.getUint8(0), dv.getUint8(1), dv.getUint8(2), dv.getUint8(3)) !== 'ARC1') throw new Error('bad file');
  const ng = dv.getUint16(4, true), ns = dv.getUint32(8, true);
  const games = [];
  for (let i = 0; i < ng; i++) {
    const o = 12 + i * 6;
    games.push({ day: dv.getUint16(o, true), team: dv.getUint8(o + 2), opp: dv.getUint8(o + 3), flags: dv.getUint8(o + 4) });
  }
  let off = 12 + ng * 6; off += (4 - off % 4) % 4;
  const w = new Uint32Array(buf, off, ns * 2);
  const remap = actionTable.map(actionIndex);
  return { games, w, remap, n: ns };
}

function hash(i) { let h = (i + 1) * 2654435761 >>> 0; h ^= h >>> 15; h = Math.imul(h, 2246822519) >>> 0; h ^= h >>> 13; return (h >>> 0) / 4294967296; }

// Player: struct-of-arrays
export async function loadPlayer(id) {
  if (store.playerCache.has(id)) return store.playerCache.get(id);
  const info = store.byId.get(id);
  if (!info) throw new Error('unknown player');
  const parts = [];
  if (info.hist) parts.push(decode(await bin(`${HIST_BASE}p/${id}.bin`), store.meta.actions));
  if (info.live) {
    try { parts.push(decode(await bin(`${LIVE_BASE}p/${id}.bin`), store.live.actions)); }
    catch (e) { console.warn('live player file missing', e); }
  }
  const n = parts.reduce((a, p) => a + p.n, 0);
  const P = {
    id, name: info.name, n, games: [],
    x: new Int16Array(n), y: new Int16Array(n), dx: new Float32Array(n), dy: new Float32Array(n),
    day: new Uint16Array(n), game: new Uint16Array(n), period: new Uint8Array(n), clock: new Uint16Array(n),
    made: new Uint8Array(n), three: new Uint8Array(n), act: new Uint16Array(n), cat: new Uint8Array(n),
    zone: new Int8Array(n), hex: new Int32Array(n), season: new Uint16Array(n), flags: new Uint8Array(n),
    opp: new Uint8Array(n), team: new Uint8Array(n), noloc3: 0,
  };
  let k = 0;
  for (const part of parts) {
    const g0 = P.games.length;
    P.games.push(...part.games);
    const w = part.w;
    for (let i = 0; i < part.n; i++, k++) {
      const w0 = w[2 * i], w1 = w[2 * i + 1];
      const x = (w0 & 511) - 256, y = ((w0 >>> 9) & 1023) - 64;
      const gi = g0 + (w1 & 4095);
      const g = P.games[gi];
      P.x[k] = x; P.y[k] = y; P.clock[k] = (w0 >>> 19) & 1023;
      P.made[k] = (w0 >>> 29) & 1; P.three[k] = (w0 >>> 30) & 1;
      P.game[k] = gi; P.period[k] = (w1 >>> 12) & 15;
      const a = part.remap[(w1 >>> 16) & 255] ?? 0;
      P.act[k] = a; P.cat[k] = store.actionCat[a];
      P.day[k] = g.day; P.season[k] = seasonOfDay(g.day); P.flags[k] = g.flags; P.opp[k] = g.opp; P.team[k] = g.team;
      P.zone[k] = zoneOf(x, y, P.three[k]);
      P.hex[k] = (P.zone[k] < 0) ? -1 : hexId(x, y);
      if (x === 0 && y === 0 && (P.three[k] || P.season[k] <= 2009)) {
        if (P.three[k]) { P.noloc3++; P.dx[k] = NaN; P.dy[k] = NaN; }
        else {
          // pre-2010 at-rim shots were all logged at (0,0): spread them over the restricted area for drawing
          const r = 38 * Math.sqrt(hash(k)), a2 = (hash(k + 7919) - 0.5) * 3.6;
          P.dx[k] = r * Math.sin(a2); P.dy[k] = Math.max(-8, r * Math.cos(a2));
        }
      } else { P.dx[k] = x; P.dy[k] = y; }
    }
  }
  P.seasons = [...new Set(P.season)].sort((a, b) => a - b);
  store.playerCache.set(id, P);
  return P;
}

// ---- filters ----
export const defaultFilters = () => ({
  range: 'career', season: null, from: null, to: null, stype: 'all', val: 'all', cat: 'all',
  res: 'all', per: 'all', opp: 'all', loc: 'all',
});

export function gameKindOk(flags, stype) {
  if (stype === 'rs') return (flags & 6) === 0;
  if (stype === 'po') return (flags & 2) !== 0;
  return true;
}

// opts.ignoreRange: Career tab; opts.season: force one season
export function filterShots(P, f, opts = {}) {
  const out = [];
  let dayMin = -1, dayMax = 1e9, gameMin = -1, season = null;
  if (opts.season != null) season = opts.season;
  else if (!opts.ignoreRange) {
    if (f.range === 'season') season = CURRENT_SEASON;
    else if (f.range === 'year') season = f.season;
    else if (f.range === 'last30') dayMin = todayDay() - 30;
    else if (f.range === 'custom') { if (f.from != null) dayMin = f.from; if (f.to != null) dayMax = f.to; }
    else if (f.range === 'last10' || f.range === 'last25') {
      const N = f.range === 'last10' ? 10 : 25;
      const ok = []; P.games.forEach((g, i) => { if (gameKindOk(g.flags, f.stype)) ok.push(i); });
      ok.sort((a, b) => P.games[a].day - P.games[b].day || a - b);
      const keep = new Set(ok.slice(-N));
      gameMin = keep;
    }
  }
  const valZone = f.val.startsWith && f.val.startsWith('z') ? +f.val.slice(1) : null;
  for (let i = 0; i < P.n; i++) {
    if (season != null && P.season[i] !== season) continue;
    if (P.day[i] < dayMin || P.day[i] > dayMax) continue;
    if (gameMin !== -1 && !gameMin.has(P.game[i])) continue;
    if (!gameKindOk(P.flags[i], f.stype)) continue;
    if (f.val === '2' && P.three[i]) continue;
    if (f.val === '3' && !P.three[i]) continue;
    if (valZone != null && P.zone[i] !== valZone) continue;
    if (f.cat !== 'all' && P.cat[i] !== +f.cat) continue;
    if (f.res === 'made' && !P.made[i]) continue;
    if (f.res === 'miss' && P.made[i]) continue;
    if (f.per !== 'all') {
      const p = P.period[i];
      if (f.per === 'ot' ? p < 5 : f.per === 'crunch' ? !(p >= 4 && P.clock[i] <= 300) : p !== +f.per) continue;
    }
    if (f.opp !== 'all' && P.opp[i] !== +f.opp) continue;
    if (f.loc !== 'all' && ((P.flags[i] & 1) === 1) !== (f.loc === 'home')) continue;
    out.push(i);
  }
  return out;
}

export function stats(P, idx) {
  let fga = idx.length, fgm = 0, a3 = 0, m3 = 0;
  const z = Array.from({ length: 13 }, () => [0, 0]);
  const grp = [0, 0, 0, 0, 0];
  for (const i of idx) {
    fgm += P.made[i]; if (P.three[i]) { a3++; m3 += P.made[i]; }
    const zz = P.zone[i];
    if (zz >= 0) { z[zz][0]++; z[zz][1] += P.made[i]; grp[ZONE_GROUP[zz]]++; }
    else grp[3]++;
  }
  const games = new Set(); for (const i of idx) games.add(P.game[i]);
  return {
    fga, fgm, a3, m3, a2: fga - a3, m2: fgm - m3, games: games.size,
    fg: fga ? fgm / fga : NaN, fg3: a3 ? m3 / a3 : NaN, fg2: (fga - a3) ? (fgm - m3) / (fga - a3) : NaN,
    efg: fga ? (fgm + 0.5 * m3) / fga : NaN, rate3: fga ? a3 / fga : NaN,
    zones: z, mix: grp.map(g => fga ? g / fga : 0),
  };
}

// ---- league / team aggregates ----
export async function leagueSeason(season) {
  if (store.leagueCache.has(season)) return store.leagueCache.get(season);
  const p = (async () => {
    const isLive = store.live && season === store.live.season;
    const L = await json(isLive ? `${LIVE_BASE}league.json` : `${HIST_BASE}league/${season}.json`, isLive ? { cache: 'no-cache' } : undefined);
    for (const k of ['rs', 'po']) {
      const part = L[k]; if (!part) continue;
      part.hexMap = new Map(part.hex.map(h => [h[0], h]));
    }
    return L;
  })();
  store.leagueCache.set(season, p);
  p.catch(() => store.leagueCache.delete(season));
  return p;
}
export async function teamsSeason(season) {
  if (store.teamCache.has(season)) return store.teamCache.get(season);
  const isLive = store.live && season === store.live.season;
  const p = json(isLive ? `${LIVE_BASE}teams.json` : `${HIST_BASE}teams/${season}.json`, isLive ? { cache: 'no-cache' } : undefined);
  store.teamCache.set(season, p);
  p.catch(() => store.teamCache.delete(season));
  return p;
}
export function availableSeasons() {
  const s = []; for (let y = store.meta.seasons[0]; y <= store.meta.seasons[1]; y++) s.push(y);
  if (store.live && !s.includes(store.live.season)) s.push(store.live.season);
  return s;
}
export function seasonSummary(season) {
  if (store.live && season === store.live.season) return store.live.summary;
  return store.meta.summary[season];
}

// League make rate at a hex (with shrinkage toward the zone rate)
const K = 25;
function zoneRate(part, zone, three) {
  const z = part.zones[zone]; const a = three ? z[2] : z[0], m = three ? z[3] : z[1];
  return a ? m / a : (three ? 0.35 : 0.45);
}
export function leagueRate(L, kind, hex, zone, three) {
  const part = L[kind] || L.rs;
  const zr = zoneRate(part, zone < 0 ? 10 : zone, three);
  const h = hex >= 0 ? part.hexMap.get(hex) : null;
  if (!h) return zr;
  const a = three ? h[3] : h[1], m = three ? h[4] : h[2];
  return (m + K * zr) / (a + K);
}

// Expected makes for each shot, using the league in the shot's own season
export async function expectedMakes(P, idx) {
  const seasons = [...new Set(idx.map(i => P.season[i]))];
  const Ls = new Map();
  await Promise.all(seasons.map(async s => { try { Ls.set(s, await leagueSeason(s)); } catch (e) { /* missing */ } }));
  const exp = new Float32Array(idx.length);
  idx.forEach((i, j) => {
    const L = Ls.get(P.season[i]);
    if (!L) { exp[j] = NaN; return; }
    const kind = (P.flags[i] & 2) ? 'po' : 'rs';
    exp[j] = leagueRate(L, kind, P.hex[i], P.zone[i], P.three[i]);
  });
  return exp;
}
