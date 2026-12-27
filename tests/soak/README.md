# Q1 match report

A reproducible balance report over four-player free-for-all bot matches. It changes no game
code and writes no files: output on stdout depends only on the code and the match seeds.

## Run it

```bash
node --import ./tools/three-loader.mjs tests/soak/match-report.mjs
node --import ./tools/three-loader.mjs tests/soak/match-report.mjs --matches 60 --classic
node --import ./tools/three-loader.mjs tests/soak/match-report.mjs --json > report.json
```

Options:

- `--matches N`: total matches (default 200).
- `--difficulty D`: `easy`, `normal` (default) or `hard`.
- `--jobs N`: worker threads (default half the CPU threads, at least 1 and at most 4).
- `--shard i/n`: play only shard `i` of `n` matches and print its JSON part on stdout.
- `--merge a.json b.json ...`: put all `n` shard parts together to the full report (tables, or
  JSON with `--json`).
- `--classic`: set `rules.classicStats` so every character has the same stats and no perk.
- `--json`: print only the report JSON on stdout instead of Markdown tables.
- `--help`: print the usage.

Progress and wall time go to stderr. A wrong argument prints the usage to stderr and exits
with 2. The report itself always exits with 0, even when entries are outside the band.

### Shards

One command can be kept short by splitting the plan:

```bash
node --import ./tools/three-loader.mjs tests/soak/match-report.mjs --shard 1/3 > part1.json
node --import ./tools/three-loader.mjs tests/soak/match-report.mjs --shard 2/3 > part2.json
node --import ./tools/three-loader.mjs tests/soak/match-report.mjs --shard 3/3 > part3.json
node --import ./tools/three-loader.mjs tests/soak/match-report.mjs --merge part1.json part2.json part3.json
```

Each shard is interleaved by match number. Merging the parts prints byte for byte the
same report as one run with the same options, as tables or with `--json`.

## The plan

- 200 matches (or `--matches N`), four bots of one difficulty, FFA, `roundsToWin: 1`,
  `chaos: 0`, default rules and stats, on every arena from `listArenas()` (never `graybox`).
- The 15 four-character groups cycle in stable order, so their counts differ by at most 1;
  the order also keeps each character's match count within 1 of the others.
- Seats are chosen deterministically to keep each character's seat counts as even as
  possible; each character sits on each seat at most 2 apart.
- Arenas cycle in `listArenas()` order, so their counts differ by at most 1. In 90 matches every
  character group meets every arena once, so no character is judged on friendlier arenas.
- Match `m` always gets seed `matchSeed(m) = (0x51a7c0de + m * 0x9e3779b1) mod 2^32`.
  The first `N` plan entries are the same for every larger plan.
- A match with no result after 72,000 updates is a timeout. It is listed by arena, seed and
  match number and does not stop the run.

## What the numbers mean

- **Match outcomes**: a win has a winner seat; a draw is a round that ended with
  no winner (the game would play it again, the report stops there);
  a timeout is a match with no result within 72,000 updates. Wins, draws and timeouts always
  sum to the number of matches.
- **Character win rate**: wins divided by the matches that character played. The 95% interval
  is the Wilson score interval with `z = 1.96`; for zero matches it is `[0, 0]` and all rate
  columns are 0, never NaN.
- **Mean place**: 1 plus the number of players who outlasted this character. Survivors share
  first place, and players eliminated on the same tick (a double KO) tie.
- **KOs, ring-outs, bonk KOs**: credited totals from the match result, shown per match played.
- **Self KOs**: total `player_ko` events where the victim's own action caused the KO (the
  event credits nobody and the last hit, at most 3 seconds before, was self-inflicted).
- **Hearts left**: mean hearts at match end.
- **Best chain**: mean `bestChain` at match end.
- **Round length**: live round ticks divided by 60. A timeout uses its 72,000 updates.
- **Reached the shrinking ring**: the share of matches where the ring left `idle`
  (warn, shrink or final) or the match entered sudden death.
- **Blasts per match**: count of `blast` events divided by matches.
- **Median and 90th percentile**: linear-interpolated quantiles (R-7) over match round
  lengths in seconds; empty input is 0.
- **Seat win rates**: wins by that seat divided by matches. A seat far above the others
  points at a spawn advantage.
- **KO causes**: counts of `player_ko` events by cause (`blast`, `bonk`, `ringOut`,
  `hazard`, `ring`, `boss`).

## Outside the band

The final block is information, not a pass/fail gate:

- characters with a win rate under 15% or over 35% of the matches they played;
- seats with a win rate under 15% or over 35%;
- arenas with a median round length under 15 s or over 75 s.

Each row shows the observed numbers and, for win rates, whether the 95% Wilson interval
alone already lies outside the band. Arenas report `n/a` there because a median has no rate
interval in this report.

## Tests

```bash
node --import ./tools/three-loader.mjs --test 'tests/soak/*.test.js'
```

`match-report.test.js` covers the plan balance, hand-checked Wilson intervals, double-KO
places, draws, medians, empty input, shard merges on made-up and real short matches,
thread-count determinism, unchanged match state (final hash), and KO accounting.
`report-lib.mjs` holds the pure plan/statistics/sharding functions; `match-report.mjs` runs
real matches and the CLI.
