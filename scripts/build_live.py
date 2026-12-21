"""Build Arc Lab's current-season data (live-data branch) from public APIs.

Sources, in order of preference for each game:
  1. cdn.nba.com play-by-play (exact LOC_X/LOC_Y via xLegacy/yLegacy, NBA player ids), if it answers.
  2. ESPN's public API (site.api.espn.com scoreboard/summary, sports.core.api.espn.com plays).
ESPN's scoreboard always lists the games, so the Live tab and the snapshot use ESPN event ids.

Usage: python3 scripts/build_live.py --out OUTDIR [--cache PREVIOUS_LIVE_DIR] --players data/players.json
Only the Python standard library is used. Everything fetched is parsed as JSON data.
"""
import argparse
import collections
import datetime as dt
import json
import os
import sys
import time
import urllib.error
import urllib.request
from zoneinfo import ZoneInfo

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import arclib as A  # noqa: E402

ET = ZoneInfo("America/New_York")
UA = "ArcLab-data-builder/1.0"
ESPN = "https://site.api.espn.com/apis/site/v2/sports/basketball/nba/"
CORE = "https://sports.core.api.espn.com/v2/sports/basketball/leagues/nba/"
NBA_CDN = "https://cdn.nba.com/static/json/"
NOLOC = -214748340
STATS = collections.Counter()


def fetch(url, tries=3, timeout=25):
    last = None
    for k in range(tries):
        try:
            req = urllib.request.Request(url, headers={"User-Agent": UA, "Accept": "application/json"})
            with urllib.request.urlopen(req, timeout=timeout) as r:
                data = r.read()
            STATS["requests"] += 1
            return json.loads(data.decode("utf-8"))
        except urllib.error.HTTPError as e:
            last = e
            if e.code in (403, 404):
                break
        except Exception as e:  # network hiccup
            last = e
        time.sleep(1.5 * (k + 1))
    raise RuntimeError("fetch failed %s: %s" % (url, last))


def ref_id(ref):
    if not ref:
        return None
    tail = ref.split("?")[0].rstrip("/").split("/")[-1]
    return tail if tail.isdigit() else None


def team_idx(abbr):
    return A.ABBR_TO_IDX.get(abbr, -1)


def ymd(d):
    return d.strftime("%Y%m%d")


def load_json(path):
    try:
        with open(path) as f:
            return json.load(f)
    except (OSError, ValueError):
        return None


def write_json(path, obj):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, "w") as f:
        json.dump(obj, f, separators=(",", ":"), ensure_ascii=False)


# ---------------- ESPN ----------------
def parse_scoreboard(sb):
    games = []
    for ev in sb.get("events", []):
        stype = (ev.get("season") or {}).get("type")
        comp = (ev.get("competitions") or [{}])[0]
        notes = " ".join(n.get("headline", "") for n in comp.get("notes", []) or [])
        side = {}
        for c in comp.get("competitors", []):
            t = c.get("team") or {}
            abbr = t.get("abbreviation", "?")
            side[c.get("homeAway")] = {"abbr": {"WSH": "WAS", "GS": "GSW", "NY": "NYK", "SA": "SAS", "NO": "NOP", "UTAH": "UTA"}.get(abbr, abbr),
                                       "espn": t.get("id"), "score": c.get("score", ""), "idx": team_idx(abbr)}
        st = (ev.get("status") or {}).get("type") or {}
        games.append({
            "id": ev.get("id"), "stype": stype, "notes": notes, "state": st.get("state", "pre"),
            "completed": bool(st.get("completed")), "detail": st.get("shortDetail", ""), "start": ev.get("date"),
            "home": side.get("home", {}), "away": side.get("away", {}),
        })
    return games


def espn_shots(gid, team_by_espn):
    items, page, pages = [], 1, 1
    while page <= pages:
        d = fetch("%sevents/%s/competitions/%s/plays?limit=1000&page=%d" % (CORE, gid, gid, page))
        items += d.get("items", [])
        pages = d.get("pageCount", 1) or 1
        page += 1
    shots = []
    for p in items:
        if not p.get("shootingPlay"):
            continue
        pa = p.get("pointsAttempted")
        if pa not in (2, 3):
            continue
        c = p.get("coordinate") or {}
        x, y = c.get("x"), c.get("y")
        if x is None or y is None or x <= NOLOC + 1 or x < -100:
            STATS["espn_noloc"] += 1
            continue
        team = team_by_espn.get(ref_id((p.get("team") or {}).get("$ref")), -1)
        parts = p.get("participants") or []
        ath = ref_id(((parts[0] if parts else {}).get("athlete") or {}).get("$ref"))
        clock = int(round(float((p.get("clock") or {}).get("value") or 0)))
        shots.append([int(round((x - 25) * 10)), int(round(y * 10)), 1 if p.get("scoringPlay") else 0, 1 if pa == 3 else 0,
                      team, int((p.get("period") or {}).get("number") or 0), clock, ath, (p.get("type") or {}).get("text", "")])
    return shots


def espn_game(g):
    s = fetch("%ssummary?event=%s" % (ESPN, g["id"]))
    team_by_espn = {}
    for c in ((s.get("header") or {}).get("competitions") or [{}])[0].get("competitors", []):
        t = c.get("team") or {}
        team_by_espn[str(t.get("id"))] = team_idx(t.get("abbreviation", ""))
    names = {}
    for tb in (s.get("boxscore") or {}).get("players", []) or []:
        for stt in tb.get("statistics", []) or []:
            for a in stt.get("athletes", []) or []:
                ath = a.get("athlete") or {}
                if ath.get("id"):
                    names[str(ath["id"])] = ath.get("displayName", "")
    return espn_shots(g["id"], team_by_espn), names


# ---------------- cdn.nba.com ----------------
def nba_schedule():
    try:
        d = fetch(NBA_CDN + "staticData/scheduleLeagueV2.json", tries=2)
    except Exception as e:
        print("cdn.nba.com schedule unavailable:", e)
        return None
    sched = {}
    for gd in (d.get("leagueSchedule") or {}).get("gameDates", []):
        for gm in gd.get("games", []):
            date = (gm.get("gameDateEst") or "")[:10].replace("-", "")
            key = (date, (gm.get("awayTeam") or {}).get("teamTricode"), (gm.get("homeTeam") or {}).get("teamTricode"))
            sched[key] = gm.get("gameId")
    print("cdn.nba.com schedule: %d games" % len(sched))
    return sched


def parse_iso_clock(c):
    # PT11M43.00S
    try:
        c = c.replace("PT", "")
        m, rest = c.split("M")
        return int(round(int(m) * 60 + float(rest.rstrip("S"))))
    except Exception:
        return 0


def nba_game(nba_id):
    pbp = fetch(NBA_CDN + "liveData/playbyplay/playbyplay_%s.json" % nba_id, tries=2)
    names = {}
    try:
        bx = fetch(NBA_CDN + "liveData/boxscore/boxscore_%s.json" % nba_id, tries=2)
        for side in ("homeTeam", "awayTeam"):
            for p in (bx.get("game") or {}).get(side, {}).get("players", []):
                names[str(p.get("personId"))] = p.get("name", "")
    except Exception:
        pass
    shots = []
    for a in (pbp.get("game") or {}).get("actions", []):
        if a.get("isFieldGoal") != 1:
            continue
        x, y = a.get("xLegacy"), a.get("yLegacy")
        if x is None or y is None:
            continue
        words = []
        for q in (a.get("descriptor") or "").split():
            words.append(q.replace("pullup", "pull-up").replace("stepback", "step back"))
        text = (" ".join(w.title() for w in words) + " " + (a.get("subType") or "")).strip() + " Shot"
        pid = str(a.get("personId"))
        if pid not in names and a.get("playerNameI"):
            names[pid] = a.get("playerNameI")
        shots.append([int(x), int(y), 1 if a.get("shotResult") == "Made" else 0, 1 if a.get("actionType") == "3pt" else 0,
                      team_idx(a.get("teamTricode", "")), int(a.get("period") or 0), parse_iso_clock(a.get("clock", "")), pid, text])
    return shots, names


# ---------------- main build ----------------
def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", required=True)
    ap.add_argument("--cache", default="")
    ap.add_argument("--players", required=True)
    ap.add_argument("--season", type=int, default=0)
    ap.add_argument("--max-games", type=int, default=0, help="debug: stop after this many new games")
    args = ap.parse_args()

    now_et = dt.datetime.now(ET)
    today = now_et.date()
    season = args.season or (today.year if today.month >= 8 else today.year - 1)
    out, cache = args.out, args.cache
    os.makedirs(out, exist_ok=True)

    hist = json.load(open(args.players))
    by_name = {}
    for pid, name, first, last, shots, team in hist:
        k = A.norm_name(name)
        if k not in by_name or last > by_name[k][1]:
            by_name[k] = (pid, last)

    sched = nba_schedule()
    start = dt.date(season, 10, 1)
    end = min(today + dt.timedelta(days=1), dt.date(season + 1, 6, 30))
    day = start
    all_games = []
    new_games = 0
    while day <= end:
        key = ymd(day)
        cached_day = load_json(os.path.join(cache, "days", key + ".json")) if cache else None
        final_and_old = cached_day and day < today - dt.timedelta(days=1) and all(g.get("state") == "post" for g in cached_day.get("games", []))
        if final_and_old:
            games = cached_day["games"]
        else:
            try:
                games = [g for g in parse_scoreboard(fetch("%sscoreboard?dates=%s" % (ESPN, key))) if g["stype"] in (2, 3, 5)
                         and g["home"].get("idx", -1) >= 0 and g["away"].get("idx", -1) >= 0
                         and not ("cup" in g["notes"].lower() and "championship" in g["notes"].lower())]
            except Exception as e:
                print("scoreboard failed", key, e)
                games = cached_day["games"] if cached_day else []
        if games:
            write_json(os.path.join(out, "days", key + ".json"), {"generated": now_et.isoformat(), "date": key, "games": games})
        for g in games:
            g["date"] = key
            all_games.append(g)
        day += dt.timedelta(days=1)
    print("games on the schedule: %d" % len(all_games))

    # fetch or reuse each game's shots
    games_out = []
    for g in all_games:
        if g["state"] == "pre":
            continue
        path_c = os.path.join(cache, "games", g["id"] + ".json") if cache else ""
        cg = load_json(path_c) if cache else None
        if cg and cg.get("final") and g["state"] == "post":
            data = cg
            STATS["games_cached"] += 1
        else:
            if args.max_games and new_games >= args.max_games:
                continue
            data = None
            if sched:
                nid = sched.get((g["date"], g["away"]["abbr"], g["home"]["abbr"]))
                if nid:
                    try:
                        shots, names = nba_game(nid)
                        if shots:
                            data = {"src": "nba", "nbaId": nid, "shots": shots, "athletes": names}
                            STATS["games_nba"] += 1
                    except Exception as e:
                        STATS["nba_failed"] += 1
                        if STATS["nba_failed"] <= 3:
                            print("cdn.nba.com pbp failed for", nid, e)
            if data is None:
                try:
                    shots, names = espn_game(g)
                    data = {"src": "espn", "shots": shots, "athletes": names}
                    STATS["games_espn"] += 1
                except Exception as e:
                    print("ESPN game failed", g["id"], e)
                    if cg:
                        data = cg
                    else:
                        continue
            new_games += 1
            data.update({"id": g["id"], "date": g["date"], "stype": g["stype"], "home": g["home"], "away": g["away"],
                         "final": g["state"] == "post" and g.get("completed", True)})
            time.sleep(0.15)
        write_json(os.path.join(out, "games", g["id"] + ".json"), data)
        games_out.append(data)

    # if cdn.nba.com supplied names with NBA ids, let ESPN-only games use them too
    for gm in games_out:
        if gm.get("src") == "nba":
            for pid, nm in gm["athletes"].items():
                k = A.norm_name(nm)
                if k and k not in by_name and len(nm.split()) > 1:
                    by_name[k] = (int(pid), season)

    def nba_id(gm, ath):
        if gm.get("src") == "nba":
            return int(ath)
        nm = gm["athletes"].get(str(ath), "")
        hit = by_name.get(A.norm_name(nm)) if nm else None
        if hit:
            return hit[0]
        STATS["unmatched_shots"] += 1
        return 900000000 + int(ath) if ath and str(ath).isdigit() else 0

    actions = collections.Counter()
    for gm in games_out:
        for s in gm["shots"]:
            actions[s[8]] += 1
    action_list = [a for a, _ in actions.most_common()][:255]
    aidx = {a: i for i, a in enumerate(action_list)}

    players = {}
    league = {"rs": A.Agg(), "po": A.Agg()}
    teams = {}
    tplayers = {}
    checks = collections.defaultdict(list)
    games_out.sort(key=lambda gm: (gm["date"], gm["id"]))
    for gm in games_out:
        dayn = A.day_number(gm["date"])
        kind = "po" if gm["stype"] == 3 else "rs"
        flags_po = 2 if gm["stype"] == 3 else (4 if gm["stype"] == 5 else 0)
        h, a = gm["home"]["idx"], gm["away"]["idx"]
        shots = sorted(gm["shots"], key=lambda s: (s[5], -s[6]))
        for x, y, made, three, team, per, clock, ath, text in shots:
            if team not in (h, a):
                STATS["bad_team"] += 1
                continue
            pid = nba_id(gm, ath)
            if not pid:
                continue
            opp = a if team == h else h
            nm = gm["athletes"].get(str(ath)) or "Unknown"
            pl = players.setdefault(pid, {"name": nm, "games": {}, "shots": [], "team": team})
            if pl["name"] == "Unknown" and nm != "Unknown":
                pl["name"] = nm
            pl["team"] = team
            gk = gm["id"]
            if gk not in pl["games"]:
                pl["games"][gk] = (dayn, team, opp, (1 if team == h else 0) | flags_po)
            pl["shots"].append((gk, per, clock, x, y, made, three, aidx.get(text, 0)))
            if kind == "po" and gm["stype"] != 3:
                pass
            if gm["stype"] in (2, 3):
                league[kind].add(x, y, made, three)
                teams.setdefault((kind, team), A.Agg()).add(x, y, made, three)
                tp = tplayers.setdefault((kind, team), {}).setdefault(pid, [0, 0, 0, 0])
                tp[0] += 1
                tp[1] += made
                tp[2] += three
                tp[3] += made & three
            dist = (x * x + y * y) ** 0.5 / 10
            checks["3pt_dist" if three else "2pt_dist"].append(dist)
            if "dunk" in text.lower():
                checks["dunk_dist"].append(dist)
            checks["y_over_half"].append(1 if y > 417 else 0)
            STATS["shots"] += 1

    os.makedirs(os.path.join(out, "p"), exist_ok=True)
    index = []
    hist_names = {pid: name for pid, name, *_ in hist}
    for pid, pl in players.items():
        gl = sorted(pl["games"].items(), key=lambda kv: (kv[1][0], kv[0]))
        gi = {k: i for i, (k, _) in enumerate(gl)}
        packed = [(gi[s[0]],) + s[1:] for s in pl["shots"]]
        with open(os.path.join(out, "p", "%d.bin" % pid), "wb") as f:
            f.write(A.pack_player([v for _, v in gl], packed))
        index.append([pid, hist_names.get(pid, pl["name"]), season, season, len(packed), pl["team"]])
    index.sort(key=lambda r: -r[4])
    write_json(os.path.join(out, "players.json"), index)

    names = {r[0]: r[1] for r in index}
    lj = {"season": season}
    for k in ("rs", "po"):
        if sum(sum(z) for z in league[k].zones):
            lj[k] = league[k].to_json()
    write_json(os.path.join(out, "league.json"), lj)
    tj = {"season": season, "teams": {}}
    for (k, t), ag in teams.items():
        e = ag.to_json(with_split=False)
        top = sorted(tplayers[(k, t)].items(), key=lambda kv: -kv[1][0])[:12]
        e["top"] = [[pid, names.get(pid, "?")] + v for pid, v in top]
        tj["teams"].setdefault(str(t), {})[k] = e
    write_json(os.path.join(out, "teams.json"), tj)

    def med(v):
        v = sorted(v)
        return round(v[len(v) // 2], 1) if v else None
    check = {
        "min_3pt_dist_p1": round(sorted(checks["3pt_dist"])[len(checks["3pt_dist"]) // 100], 1) if checks["3pt_dist"] else None,
        "median_3pt_dist": med(checks["3pt_dist"]), "median_2pt_dist": med(checks["2pt_dist"]),
        "median_dunk_dist": med(checks["dunk_dist"]),
        "share_beyond_half": round(sum(checks["y_over_half"]) / max(1, len(checks["y_over_half"])), 4),
    }
    meta = {
        "season": season, "generated": dt.datetime.now(dt.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "actions": action_list, "games": len(games_out), "players": len(index),
        "summary": {k: {"zones": lj[k]["zones"], "nolocs3": lj[k]["nolocs3"]} for k in ("rs", "po") if k in lj},
        "stats": dict(STATS), "checks": check,
    }
    if "rs" not in meta["summary"]:
        meta["summary"]["rs"] = {"zones": [[0, 0, 0, 0] for _ in A.ZONES], "nolocs3": [0, 0]}
    write_json(os.path.join(out, "meta.json"), meta)
    print(json.dumps({k: meta[k] for k in ("season", "games", "players", "stats", "checks")}, indent=1))


if __name__ == "__main__":
    main()
