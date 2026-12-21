"""Shared helpers for Arc Lab data builds (history packer and live builder).

Everything here is plain Python standard library. The hex and zone math must
match js/court.js exactly, because the site recomputes zones for filtering.
"""
import math
import struct
import datetime as dt

EPOCH = dt.date(1996, 1, 1)
MAGIC = b"ARC1"

# NBA TEAM_ID 1610612737 + index. Index is what the binary files store.
TEAMS = [
    ("ATL", "Atlanta Hawks", "#E03A3E"),
    ("BOS", "Boston Celtics", "#2E9A5C"),
    ("CLE", "Cleveland Cavaliers", "#B5354F"),
    ("NOP", "New Orleans Pelicans", "#B4975A"),
    ("CHI", "Chicago Bulls", "#CE1141"),
    ("DAL", "Dallas Mavericks", "#2C7CC4"),
    ("DEN", "Denver Nuggets", "#FEC524"),
    ("GSW", "Golden State Warriors", "#FFC72C"),
    ("HOU", "Houston Rockets", "#CE1141"),
    ("LAC", "LA Clippers", "#E0344A"),
    ("LAL", "Los Angeles Lakers", "#FDB927"),
    ("MIA", "Miami Heat", "#C8344F"),
    ("MIL", "Milwaukee Bucks", "#D9CBA8"),
    ("MIN", "Minnesota Timberwolves", "#78BE20"),
    ("BKN", "Brooklyn Nets", "#B8B8BC"),
    ("NYK", "New York Knicks", "#F58426"),
    ("ORL", "Orlando Magic", "#2B8FD6"),
    ("IND", "Indiana Pacers", "#FDBB30"),
    ("PHI", "Philadelphia 76ers", "#3D8FD8"),
    ("PHX", "Phoenix Suns", "#E56020"),
    ("POR", "Portland Trail Blazers", "#E03A3E"),
    ("SAC", "Sacramento Kings", "#9B79C9"),
    ("SAS", "San Antonio Spurs", "#C4CED4"),
    ("OKC", "Oklahoma City Thunder", "#2E95D6"),
    ("TOR", "Toronto Raptors", "#CE1141"),
    ("UTA", "Utah Jazz", "#8E63D1"),
    ("MEM", "Memphis Grizzlies", "#7D93C4"),
    ("WAS", "Washington Wizards", "#E31837"),
    ("DET", "Detroit Pistons", "#D63A4A"),
    ("CHA", "Charlotte Hornets", "#1FA0B4"),
]
ABBR_TO_IDX = {t[0]: i for i, t in enumerate(TEAMS)}
# Older and ESPN abbreviations
for alias, cur in {
    "NJN": "BKN", "BRK": "BKN", "SEA": "OKC", "VAN": "MEM", "NOH": "NOP", "NOK": "NOP",
    "CHH": "CHA", "CHO": "CHA", "PHO": "PHX", "GS": "GSW", "NY": "NYK", "SA": "SAS",
    "NO": "NOP", "UTAH": "UTA", "WSH": "WAS",
}.items():
    ABBR_TO_IDX[alias] = ABBR_TO_IDX[cur]


def team_index(team_id):
    i = int(team_id) - 1610612737
    if not 0 <= i < 30:
        raise ValueError("unexpected TEAM_ID %r" % team_id)
    return i


def day_number(yyyymmdd):
    s = str(yyyymmdd)
    d = dt.date(int(s[:4]), int(s[4:6]), int(s[6:8]))
    return (d - EPOCH).days


def season_of_day(day):
    d = EPOCH + dt.timedelta(days=day)
    return d.year if d.month >= 8 else d.year - 1


# ---- zones (13) ----
ZONES = [
    "Restricted area", "Paint (non-RA)", "Mid L baseline", "Mid L wing", "Mid center",
    "Mid R wing", "Mid R baseline", "Left corner 3", "Right corner 3", "Left wing 3",
    "Top 3", "Right wing 3", "Backcourt",
]


def zone_of(x, y, three):
    if three:
        if x == 0 and y == 0:
            return -1
        if y > 417:
            return 12
        if y <= 92 and abs(x) >= 210:
            return 7 if x < 0 else 8
        ang = math.degrees(math.atan2(x, y))
        return 9 if ang < -22.5 else (11 if ang > 22.5 else 10)
    if y > 417:
        return 12
    if x * x + y * y <= 1600:
        return 0
    if abs(x) <= 80 and y <= 137:
        return 1
    if y <= 92:
        return 2 if x < 0 else 6
    ang = math.degrees(math.atan2(x, y))
    return 3 if ang < -22.5 else (5 if ang > 22.5 else 4)


# ---- hex grid: pointy-top hexes 1.5 ft (15 units) across the flats ----
HEX_S = 15.0 / math.sqrt(3.0)


def hex_id(x, y):
    """Return integer hex id for a court point, or -1 if outside the half court."""
    if y > 417 or abs(x) > 250 or y < -60:
        return -1
    qf = (math.sqrt(3.0) / 3.0 * x - y / 3.0) / HEX_S
    rf = (2.0 / 3.0 * y) / HEX_S
    sf = -qf - rf
    q, r, s = round(qf), round(rf), round(sf)
    dq, dr, ds = abs(q - qf), abs(r - rf), abs(s - sf)
    if dq > dr and dq > ds:
        q = -r - s
    elif dr > ds:
        r = -q - s
    return (r + 50) * 200 + (q + 100)


# ---- binary player file ----
def pack_player(games, shots):
    """games: list of (day, team_idx, opp_idx, flags). flags bit0 home, bit1 playoffs, bit2 play-in.
    shots: list of (game_idx, period, clock, x, y, made, three, action_idx) sorted in time order."""
    if len(games) > 4095:
        raise ValueError("too many games")
    out = bytearray(MAGIC)
    out += struct.pack("<HHI", len(games), 0, len(shots))
    for day, team, opp, flags in games:
        out += struct.pack("<HBBBB", day, team, opp, flags, 0)
    while len(out) % 4:
        out += b"\0"
    for g, per, clock, x, y, made, three, act in shots:
        xx = max(-256, min(255, x)) + 256
        yy = max(-64, min(959, y)) + 64
        clock = max(0, min(1023, clock))
        per = max(1, min(15, per))
        w0 = xx | (yy << 9) | (clock << 19) | (made << 29) | (three << 30)
        w1 = g | (per << 12) | ((act & 255) << 16)
        out += struct.pack("<II", w0, w1)
    return bytes(out)


class Agg:
    """Per-season aggregates for the league and each team."""

    def __init__(self):
        self.zones = [[0, 0, 0, 0] for _ in ZONES]   # a2 m2 a3 m3
        self.hex = {}                                # id -> [a2 m2 a3 m3]
        self.nolocs3 = [0, 0]                        # 3PA logged at (0,0): counted, not placed

    def add(self, x, y, made, three):
        z = zone_of(x, y, three)
        if z < 0:
            self.nolocs3[0] += 1
            self.nolocs3[1] += made
            return
        k = 2 if three else 0
        self.zones[z][k] += 1
        self.zones[z][k + 1] += made
        h = hex_id(x, y)
        if h >= 0:
            c = self.hex.setdefault(h, [0, 0, 0, 0])
            c[k] += 1
            c[k + 1] += made

    def to_json(self, with_split=True):
        hexes = sorted(self.hex.items())
        if with_split:
            hx = [[h] + v for h, v in hexes]
        else:
            hx = [[h, v[0] + v[2], v[1] + v[3]] for h, v in hexes]
        return {"zones": self.zones, "hex": hx, "nolocs3": self.nolocs3}


def norm_name(name):
    import unicodedata
    s = unicodedata.normalize("NFKD", name)
    s = "".join(c for c in s if not unicodedata.combining(c)).lower()
    s = "".join(c if c.isalnum() or c == " " else " " for c in s)
    parts = [p for p in s.split() if p not in ("jr", "sr", "ii", "iii", "iv", "v")]
    return " ".join(parts)
