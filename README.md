# Arc Lab

Mobile-first NBA shot analytics: every shot a player has taken since 1996-97, drawn as 3D arcs, plus hot zones, comparisons, career trends, the league's 3-point revolution, team shot fingerprints and live games.

Live site: https://jakeclayton1.github.io/nba-dashboard/

## How it's built

- Static site, no build step, ES modules. three.js r170 is vendored in `vendor/three/` from the official npm package `three@0.170.0` (npm integrity `sha512-FQK+LEpYc0fBD+J8g6oSEyyNzjp+Q7Ks1C568WWaoMRLW+TkNNWmenWeGgJjV105Gd+p/2ql1ZcjYvNiPZBhuQ==`, file checksums in `vendor/three/SHA256SUMS`). No other third-party code.
- `data/` holds the 1996-97 to 2025-26 history packed by `scripts/pack_history.py` from the stats.nba.com shot chart files published in [shufinskiy/nba_data](https://github.com/shufinskiy/nba_data): one ~8-bytes-per-shot binary file per player (`data/p/<id>.bin`), a player index, and per-season league and team aggregates on a 1.5 ft hex grid.
- The current season lives on the orphan `live-data` branch. `.github/workflows/live-data.yml` rebuilds it every 15 minutes during game hours (every few hours otherwise) with `scripts/build_live.py`, using cdn.nba.com play-by-play when it answers and ESPN's public API otherwise. The site reads it from raw.githubusercontent.com. The Live tab tries ESPN directly and falls back to that snapshot; ESPN currently refuses cross-site browser requests (no CORS header), so in practice Live shows the snapshot.
- `.github/workflows/ui-check.yml` (manual) takes headless Chrome screenshots of every tab.

Rebuild the history: download `shotdetail_YYYY.tar.xz` and `shotdetail_po_YYYY.tar.xz` (1996 to 2025) into a folder, then run `python3 -I scripts/pack_history.py <folder> data`.

Not affiliated with the NBA, its teams or ESPN.
