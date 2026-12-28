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

## CX3A campaign report

A reproducible balance report over every stage in `campaignRegistry`, played by bot crews
of one to four. It changes no game code and writes no files: stdout depends only on the
code and seeds.

### Run it

```bash
node --import ./tools/three-loader.mjs tests/soak/campaign-report.mjs
node --import ./tools/three-loader.mjs tests/soak/campaign-report.mjs --seeds 10
node --import ./tools/three-loader.mjs tests/soak/campaign-report.mjs --stage fuse-1,demo-4 --crew 1,4
node --import ./tools/three-loader.mjs tests/soak/campaign-report.mjs --json > campaign-report.json
```

Options:

- `--seeds N`: seeds for every stage and crew pair (default 20).
- `--stage id,id`: only these stage ids from the campaign registry (default every stage).
- `--crew 1,2,3,4`: only these crew sizes (default all four).
- `--difficulty D`: `easy`, `normal` (default) or `hard` for the crew bots.
- `--jobs N`: worker threads (default half the CPU threads, at least 1 and at most 4).
- `--shard i/n`: play only shard `i` of `n` matches and print its JSON part on stdout.
- `--merge a.json b.json ...`: put all `n` shard parts together to the full report (tables,
  or JSON with `--json`).
- `--json`: print only the report JSON on stdout instead of Markdown tables.
- `--help`: print the usage.

Progress and wall time go to stderr. A wrong argument, an unknown stage or a crew outside
1 to 4 prints the usage to stderr and exits with 2. The report itself always exits with 0,
even when entries are outside the band. `--shard` prints a JSON part even without `--json`;
merging the parts prints byte for byte the same report as one run with the same options.

### The plan

- Every stage of `campaignRegistry` in menu order, crews 1, 2, 3 and 4, seed numbers 1 to
  `--seeds` for every pair. Stages, rivals and rules come from the registry, so a new stage
  joins the report without editing the program.
- One match per job: `mode: 'campaign'`, `teamMode: 'coop'`, `roundsToWin: 1`, crew seats as
  bots of the chosen difficulty. A stage is played with `createMatch` from its registry
  campaign and stage index.
- The four starter characters rotate with the seed number, so every starter sits on every
  crew seat equally often.
- The seed derives only from stage id, crew size and seed number; splitting work into shards
  or worker threads does not change a single seed or result.
- Every stage starts fresh: no power-up loadout and no carried hearts are copied between
  stages. A crew that carries something from an earlier stage finds it easier (`emberCarry`)
  or harder (`oneWick`); this report deliberately measures the fresh-stage case.
- A match with no result after 72,000 updates counts as a timeout, which is a loss. It is
  listed by stage, crew and seed and does not stop the run.

### What the numbers mean

- **Clear rate**: clears divided by matches, with the 95% Wilson interval (`z = 1.96`).
- **Clear time**: live round ticks divided by 60 for clearing matches only; median and 90th
  percentile (linear-interpolated quantiles, R-7), shown beside the stage par time.
- **Stars**: the game's own `starCount(cleared, result.medals)` on the medals of the result.
  The game itself gives medals only when a human seat has won; the report asks the same
  medal rules for the crew of bots.
  The table shows the share of clears with 1, 2 and 3 stars.
- **Hearts left**: mean crew hearts at match end over all matches.
- **Loss reasons**: counts of timeout and of the round-end reason (`teamWiped`, `timeUp`,
  `draw`, ...) for losses. Timeouts are also listed individually and by name.
- **What hurts the crew**: hearts lost from crew `player_hurt` events per match, split by
  source: own bomb (`byId` is the victim), crewmate (another crew seat), rival (a rival
  seat), boss (`cause: 'boss'`) and arena (ring, hazard, or an unowned blast). Crew KOs are
  `player_ko` events on crew seats grouped by `KoCause`.
- **Target goals lost on time**: for non-lastStanding targets, the median share
  `objective progress / target` among losses lost on time (`reason: 'timeUp'`) or as a
  72,000-update timeout.
- **Boss stages**: exposure episodes (`boss_changed` entering `exposed`) per match and the
  share of matches exposed; total `boss_hit` damage per match; median boss HP left in lost
  matches.

### Outside the band

The final block is information only, never a failure:

- clear rate outside 60% to 90% for a boss stage with a crew of four;
- clear rate outside 50% to 95% for every non-boss stage and crew pair; boss stages with
  crews of 1 to 3 are listed as "no band yet";
- median clear time over 1.5 times par or under 0.4 times par;
- a stage where a bigger crew does clearly worse than a smaller one: the bigger crew's
  Wilson interval lies wholly below the smaller crew's interval (they do not touch).

Each line carries the observed numbers and, for rates and crew drops, whether the interval
alone already lies outside. The bands are named constants at the top of `campaign-lib.mjs`.

### Tests

```bash
node --import ./tools/three-loader.mjs --test 'tests/soak/*.test.js'
```

`campaign-report.test.js` covers the registry-driven plan, starter rotation, made-up
statistics (rates, stars, par and par-plus-one-tick times, medians, empty input), every
outside-band line just inside and outside, shard merges, and one real short match of each
goal kind with event counts, unchanged final hash and worker-thread determinism.
`campaign-lib.mjs` holds the pure plan/statistics/sharding functions;
`campaign-report.mjs` runs real campaign matches and the CLI.

## Release soak

The release soak plays the same 100 complete matches with the Version 2 renderer attached and
checks that every line matches Version 1. It proves the new art changes only what players see:
each match's update count and final state hash are identical with no renderer, with V1 art and
with V2 art, while every arena is drawn with its V2 parts and the tracker returns to 0/0/0
after dispose. stdout is only the 100 lines `n case seed updates hash`; progress, wall time and
the highest draw-call count per case (sampled every 30th update, error above 250) go to stderr.
The tool writes no files. A complete run exits 0 only when the SHA-256 of the lines equals
`V1_DIGEST` (`56b2756e5c93cf4fd986abd5aab1e79be591970af8f59ddc9edda528d2a70844`), 1 otherwise.

### Run in six parts and check them

Run parts 1 to 3, then parts 4 to 6, at most three parts at the same time:

```bash
node --import ./tools/three-loader.mjs tests/soak/art-soak.mjs --shard 1/6 > part1.lines &
node --import ./tools/three-loader.mjs tests/soak/art-soak.mjs --shard 2/6 > part2.lines &
node --import ./tools/three-loader.mjs tests/soak/art-soak.mjs --shard 3/6 > part3.lines &
wait
node --import ./tools/three-loader.mjs tests/soak/art-soak.mjs --shard 4/6 > part4.lines &
node --import ./tools/three-loader.mjs tests/soak/art-soak.mjs --shard 5/6 > part5.lines &
node --import ./tools/three-loader.mjs tests/soak/art-soak.mjs --shard 6/6 > part6.lines &
wait
node --import ./tools/three-loader.mjs tests/soak/art-soak.mjs --check \
  part1.lines part2.lines part3.lines part4.lines part5.lines part6.lines
```

Shards interleave by match number. `--check` sorts the saved lines by match number, refuses
missing, duplicate or foreign numbers, prints the digest and exits 0 when it equals
`V1_DIGEST` or 1 otherwise. Options are `--renderer v2` (default), `v1` or `none`, `--shard i/n`,
`--check FILE...` and `--help`; a wrong argument prints usage to stderr and exits with 2.

Each part takes about 60 to 85 s and about 0.4 GB with six running together, so two batches of
three take roughly 2 to 3 minutes. The soak is deliberately not run by `verify.sh`: it is a
manual release check before a tag. `art-soak.test.js` is part of the normal test run and covers
the plan, arguments, merging, real matches 2 and 8 with V2 and the 300-update observer.
