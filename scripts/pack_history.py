"""Pack stats.nba.com shot chart history (shufinskiy/nba_data tar.xz files) into
Arc Lab's per-player binary files, a player index and per-season aggregates.

Usage: python3 -I scripts/pack_history.py <dir with shotdetail_*.tar.xz> <out data dir>

The archives are treated as untrusted data: they are only read as CSV text
through tarfile, never extracted to disk or executed.
"""
import collections
import csv
import io
import json
import os
import sys
import tarfile
import time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import arclib as A  # noqa: E402

EXPECTED_COLS = ["GRID_TYPE", "GAME_ID", "GAME_EVENT_ID", "PLAYER_ID", "PLAYER_NAME", "TEAM_ID",
                 "TEAM_NAME", "PERIOD", "MINUTES_REMAINING", "SECONDS_REMAINING", "EVENT_TYPE",
                 "ACTION_TYPE", "SHOT_TYPE", "SHOT_ZONE_BASIC", "SHOT_ZONE_AREA", "SHOT_ZONE_RANGE",
                 "SHOT_DISTANCE", "LOC_X", "LOC_Y", "SHOT_ATTEMPTED_FLAG", "SHOT_MADE_FLAG",
                 "GAME_DATE", "HTM", "VTM"]


def read_rows(path):
    with tarfile.open(path, "r:xz") as t:
        members = [m for m in t.getmembers() if m.isfile() and m.name.endswith(".csv")]
        if len(members) != 1:
            raise SystemExit("unexpected archive layout in %s" % path)
        fh = io.TextIOWrapper(t.extractfile(members[0]), encoding="utf-8", newline="")
        rd = csv.reader(fh)
        header = next(rd)
        if header != EXPECTED_COLS:
            raise SystemExit("unexpected columns in %s" % path)
        for row in rd:
            if len(row) == len(header):
                yield row


def main(src, out):
    os.makedirs(os.path.join(out, "p"), exist_ok=True)
    actions = collections.Counter()
    players = {}        # pid -> dict(name, games{gid:(...)} , shots[])
    league = {}         # (season, kind) -> Agg
    teams = {}          # (season, kind, tidx) -> Agg
    team_players = {}   # (season, kind, tidx) -> {pid: [fga fgm 3pa 3pm]}
    counts = collections.Counter()
    action_ids = {}

    for season in range(1996, 2026):
        for kind, fname in (("rs", "shotdetail_%d.tar.xz" % season), ("po", "shotdetail_po_%d.tar.xz" % season)):
            path = os.path.join(src, fname)
            rows = list(read_rows(path))
            # team ids per game, and own-abbreviation per team via set intersection
            game_teams = collections.defaultdict(set)
            abbr_sets = {}
            for r in rows:
                gid, tid = r[1], r[5]
                game_teams[gid].add(tid)
                s = {r[22], r[23]}
                abbr_sets[tid] = abbr_sets[tid] & s if tid in abbr_sets else s
            own_abbr = {tid: next(iter(s)) for tid, s in abbr_sets.items() if len(s) == 1}
            # a team that only met one opponent (short playoff run) is ambiguous:
            # remove the opponent's known abbreviation
            for _ in range(3):
                for gid, tids in game_teams.items():
                    if len(tids) != 2:
                        continue
                    a, b = sorted(tids)
                    for me, other in ((a, b), (b, a)):
                        if me not in own_abbr and other in own_abbr:
                            rest = abbr_sets[me] - {own_abbr[other]}
                            if len(rest) == 1:
                                own_abbr[me] = next(iter(rest))
            missing = set(abbr_sets) - set(own_abbr)
            if missing:
                raise SystemExit("cannot resolve abbreviation for %s in %s" % (missing, fname))
            lg = league.setdefault((season, kind), A.Agg())
            for r in rows:
                if r[19] != "1":
                    continue
                gid, eid, pid, pname, tid = r[1], int(r[2]), int(r[3]), r[4], r[5]
                others = game_teams[gid] - {tid}
                if len(others) != 1:
                    counts["skip_opp"] += 1
                    continue
                opp = next(iter(others))
                tidx, oidx = A.team_index(tid), A.team_index(opp)
                home = 1 if own_abbr[tid] == r[22] else 0
                flags = home | (2 if kind == "po" and gid.startswith("4") else 0) | (4 if gid.startswith("5") else 0)
                if kind == "po" and not (gid.startswith("4") or gid.startswith("5")):
                    counts["po_odd_prefix"] += 1
                period = int(r[7])
                clock = int(r[8]) * 60 + int(r[9])
                x, y = int(r[17]), int(r[18])
                made = 1 if r[20] == "1" else 0
                three = 1 if r[12].startswith("3PT") else 0
                act = r[11].strip()
                actions[act] += 1
                if act not in action_ids:
                    action_ids[act] = len(action_ids)
                day = A.day_number(r[21])
                pl = players.get(pid)
                if pl is None:
                    pl = players[pid] = {"name": pname, "games": {}, "shots": [], "seasons": set(), "last_team": tidx, "last_day": -1}
                pl["name"] = pname
                if gid not in pl["games"]:
                    pl["games"][gid] = (day, tidx, oidx, flags)
                pl["shots"].append((day, gid, period, -clock, eid, clock, x, y, made, three, action_ids[act]))
                pl["seasons"].add(season)
                if day >= pl["last_day"]:
                    pl["last_day"], pl["last_team"] = day, tidx
                lg.add(x, y, made, three)
                ta = teams.setdefault((season, kind, tidx), A.Agg())
                ta.add(x, y, made, three)
                tp = team_players.setdefault((season, kind, tidx), {}).setdefault(pid, [0, 0, 0, 0])
                tp[0] += 1
                tp[1] += made
                tp[2] += three
                tp[3] += made & three
                counts["shots"] += 1
                counts["shots_" + kind] += 1
                if x == 0 and y == 0:
                    counts["zero_loc_3" if three else "zero_loc_2"] += 1
            print("%s %d rows, total %d" % (fname, len(rows), counts["shots"]), flush=True)
            del rows

    # stable action table: renumber by frequency
    order = [a for a, _ in actions.most_common()]
    remap = {action_ids[a]: i for i, a in enumerate(order)}
    if len(order) > 255:
        raise SystemExit("too many action types")

    index = []
    max_games = 0
    for pid, pl in players.items():
        games_sorted = sorted(pl["games"].items(), key=lambda kv: (kv[1][0], kv[0]))
        gidx = {gid: i for i, (gid, _) in enumerate(games_sorted)}
        max_games = max(max_games, len(games_sorted))
        shots = sorted(pl["shots"])
        packed = [(gidx[s[1]], s[2], s[5], s[6], s[7], s[8], s[9], remap[s[10]]) for s in shots]
        blob = A.pack_player([g for _, g in games_sorted], packed)
        with open(os.path.join(out, "p", "%d.bin" % pid), "wb") as f:
            f.write(blob)
        index.append([pid, pl["name"], min(pl["seasons"]), max(pl["seasons"]), len(shots), pl["last_team"]])
    index.sort(key=lambda r: -r[4])
    with open(os.path.join(out, "players.json"), "w") as f:
        json.dump(index, f, separators=(",", ":"), ensure_ascii=False)

    names = {pid: pl["name"] for pid, pl in players.items()}
    summary = {}
    os.makedirs(os.path.join(out, "league"), exist_ok=True)
    os.makedirs(os.path.join(out, "teams"), exist_ok=True)
    for season in range(1996, 2026):
        lj = {k: league[(season, k)].to_json() for k in ("rs", "po")}
        lj["season"] = season
        with open(os.path.join(out, "league", "%d.json" % season), "w") as f:
            json.dump(lj, f, separators=(",", ":"))
        summary[season] = {k: {"zones": lj[k]["zones"], "nolocs3": lj[k]["nolocs3"]} for k in ("rs", "po")}
        tj = {"season": season, "teams": {}}
        for tidx in range(30):
            entry = {}
            for k in ("rs", "po"):
                ag = teams.get((season, k, tidx))
                if ag is None:
                    continue
                e = ag.to_json(with_split=False)
                tps = team_players[(season, k, tidx)]
                top = sorted(tps.items(), key=lambda kv: -kv[1][0])[:12]
                e["top"] = [[pid, names[pid]] + v for pid, v in top]
                entry[k] = e
            if entry:
                tj["teams"][str(tidx)] = entry
        with open(os.path.join(out, "teams", "%d.json" % season), "w") as f:
            json.dump(tj, f, separators=(",", ":"), ensure_ascii=False)

    meta = {
        "built": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
        "actions": order,
        "seasons": [1996, 2025],
        "counts": dict(counts),
        "players": len(players),
        "maxGames": max_games,
        "zones": A.ZONES,
        "teams": A.TEAMS,
        "summary": summary,
    }
    with open(os.path.join(out, "meta.json"), "w") as f:
        json.dump(meta, f, separators=(",", ":"))
    print(json.dumps({k: meta[k] for k in ("counts", "players", "maxGames")}))


if __name__ == "__main__":
    main(sys.argv[1], sys.argv[2])
