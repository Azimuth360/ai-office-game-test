# FUSE RIOT — Stacked Building Blocks Plan

Repo: `Azimuth360/ai-office-game-test`. Written 2026-12-27 by Claude Opus 5.6. Status: ready to dispatch once Wave 1 PR #1 merges.

This plan replaces the four large Wave 2 cards and the open-ended Wave 3 in `MASTER-BLUEPRINT.md` sections 7 and 8 with 48 small cards. Every block of cards ends in a build you can open and play.

| § | Contents |
|---|---|
| 1 | Where we start, and what blocks us |
| 2 | Decisions that settle conflicts between the specs |
| 3 | Card list, order and worker schedule |
| — | Delegation judgments (Tech Lead): who builds each card, and why |
| 4 | Rules every card follows |
| 5 | Card CX1, in full |
| 6 | Wave 2 cards: blocks 1–5 |
| 7 | Wave 3 cards: blocks 6–9 |
| 8 | The three campaigns |
| 9 | Requirement coverage |
| 10 | Risks that span cards |
| A | CX1 worker goal, paste-ready |

---

## 1. Starting point

**Wave 1 PR #1 (`wave1-foundation`) is not merged.** The exact-SHA review of `7ddd44d` graded it B, NO-GO, with two Must-Fix items:

- **MF-1:** `tests/contracts/boundaries.test.js:156` asserts that `src/sim` does not exist, so the first sim file turns `verify.sh` red.
- **MF-2:** a graybox player who walks off the centre platform gets stuck.

Nothing below is dispatched until all of these are true:

1. MF-1 and MF-2 are fixed, with a regression test for MF-2. Should-Fix 1–3 are preferably included.
2. `verify.sh` passes on the new SHA, and that SHA is reviewed.
3. Someone has opened the graybox in a real browser: it renders, keys work, the console is clean, and the player can walk off every side of the platform.
4. PR #1 is merged and tagged `contracts-v1`.
5. The operator commits this file as `docs/STACKED-PLAN.md`. `docs/**` stays protected for workers.
6. The office receipt records a real `base_commit`. It was `null` for PR #1, and stacked cards need it.

**Precedence from then on:** this plan > `WAVE2-SCALE-ADDENDUM.md` > `MASTER-BLUEPRINT.md` > specs 07–10. Specs 07–10 remain the detail reference wherever this plan is silent.

---

## 2. Settled decisions

### 2.1 The three alignment items

| Item | Decision |
|---|---|
| **Character stats** | Stat deltas and signature perks are **on by default**. The match rule `classicStats: true` sets every multiplier to 1 and every delta to 0, uses the standard heart cap, and disables perks. It is one switch in the lobby. This overrides "stats are identical" in blueprint §2.1 and in spec 10 §1.2. |
| **Shared state** | Everything that crosses a lane is a validated `contracts-v2` field or event. `state.aux` belongs to `src/sim` alone, and a test enforces that. Every instruction to read `aux` in the addendum and in specs 08 and 09 is void, including `resolveBombVariant` and `aux.arenaId` in the audio spec. |
| **Old test ceilings** | Replaced as listed below. CX1 puts the new limits in code as `ARENA_RULES` and `COVER`. |

| Old rule | New rule |
|---|---|
| Card 2C test 1: arenas at most 24 × 24 m | Shorter playable side **at least 28 m**, longer side at most 36 m |
| Card 2C test 1: two elevations at least 1 m apart | **Three or more** elevations at least 1.2 m apart |
| Card 2C test 2: spawns at least 6 m apart | Party spawns at least **18 m** apart |
| Card 2A test 3: only tier 3 breaks destructible solids | The multi-stage cover table in §2.3 |
| Card 2B test 9: camera framing, no size given | All living humans in frame on a 36 × 28 m arena at 16:9, 4:3 and 9:16 |

### 2.2 Conflicts between specs

| Topic | Conflict | Decision |
|---|---|---|
| Unlockable characters | 07 has `fenn`, `gildy`. 08 has `brim`, `klink` | **`fenn` and `gildy`.** They have stats, perks and AI weights. `klink`'s cog skirt is also too close to `gildy`. `brim` and `klink` stay in reserve |
| Bonus arenas | 07 has `wickwell`, `cogclock`. 08 has `clockloft` | **`wickwell` and `clockloft`.** `cogclock` and `clockloft` are the same idea, and `clockloft` has the finished theme |
| Mini bomb cap | 07 allows 4.5 m, 10 allows 2.4 m | **2.4 m**, applied after fire-ups and chain scale, so a Mini never reaches even a plain Tier 2 |
| Cover classes | 07 has four tiers, 10 has `none`/`light`/`heavy` | **`none`, `light`, `heavy`**, plus crates with their own HP |
| Chain bonus against cover | 07 says radius scale 1.25 is reached at chain count 4 | It is 1.24 there. The rule is now **chain count 5 or more**, the same moment as Overcharge |
| Prop kinds | Three different lists | **`barrel`, `crystal`, `mine`** |
| Bridge warning | 90 and 18 ticks, or 120 and 30 | **120** for Tier 2, **30** for Tier 3 |
| Debris cap | 24, 48 or 64 | **48** in the sim. Cosmetic shards are a separate render pool |
| Knockback speed (T1/T2/T3) | 3.5/5.5/8 or 7.5/11.5/16 m/s | **5/8/12**, Mini 3. A starting point to tune in CX2 |
| Fuse of a launched bomb | 07's formula can *add* fuse to a bomb about to blow | A launch **never changes the fuse** |
| Owner of a launched bomb | 07 keeps the owner, 10 transfers it | **The owner stays**, so bomb limits and remotes keep working. KO credit goes to the launcher |
| Ring start radius | 07: half the longer side plus 1 m | That leaves corner spawns outside on the first tick. It must now **cover every spawn plus 1 m** |
| Cinderkettle floors | 07 counts the lava floor as an elevation | Lava is not walkable. Use **0, 1.5 and 3.0 m** above the pit |
| Tidelock bridges | 08 has them at 0.8 m | **1.5 m**, to meet the 1.2 m rule |
| Battle presets | New mutators, or rule presets? | **Rule presets** in `MatchRules.preset`. The eight timed mutators are unchanged |

### 2.3 Bombs and cover at a glance

| | Mini | Tier 1 Pop | Tier 2 Bang | Tier 3 Mega |
|---|---|---|---|---|
| Mesh radius | 0.21 m | 0.32 m | 0.50 m | 0.75 m |
| Blast radius | 1.4 m | 2.25 m | 3.25 m | 4.75 m |
| Shockwave radius | 1.89 m | 3.26 m | 5.04 m | 7.84 m |
| Throw speed, across / up | 11.5 / 6.8 | 9 / 5.5 | 8 / 5.5 | 7 / 6 m/s |
| Carry speed | 1.05× | 1× | 0.85× | 0.65× |
| Bounce kept | 0.72 | 0.55 | 0.50 | 0.42 |
| Mass | 0.55 | 1.0 | 1.45 | 2.2 |
| Peak knockback | 3 m/s | 5 m/s | 8 m/s | 12 m/s |
| Fuse | 90 ticks | 150 | 150 | 150 |
| Plain crate (1 HP) | breaks | breaks | breaks | breaks |
| Banded crate (2 HP) | cracks | cracks | breaks | breaks |
| Light cover (2 HP) | — | cracks | breaks | breaks |
| **Heavy cover (3 HP)** | — | — | **cracks** | **shatters or topples** |
| Bridge or crumble ledge | — | — | falls after 120 ticks | falls after 30 ticks |
| Barrel, crystal, mine | lights it | lights it | lights it | lights it |

From chain link 5, a blast counts one tier higher against cover and bridges, up to Tier 3.

### 2.4 Two structural decisions

**Eight slots, four humans.** The v1 contract has four player slots in total. A four-person co-op crew would leave no slot for rivals, so the campaigns could not work. Contracts v2 has `MAX_PLAYERS = 4` human seats and `MAX_SLOTS = 8`:

- Slots 0–3 are the party, or all four fighters in Battle.
- Slots 4–7 are campaign rivals. In Battle they are `off`, which the v1 design already supports.
- At most four bots are ever active, so the AI budget does not change.

CX1 is the cheap moment for this, because no lane code exists yet.

**One input path for couch and online.** Every tick's inputs pass through an `InputTransport`, even in local play:

```text
frames = input.sample()                     // 4 seats, button edges only
transport.submit(tick + delay, frames)      // local transport: delay 0
ready  = transport.take(tick)               // null: a remote seat is late, so stall
inputs = pressBuffer.apply(ready)           // the 6-tick press buffer now lives here
events = match.update(inputs)
pressBuffer.consume(events)                 // clears presses the sim used
```

- Frames are always packed to 32 bits and unpacked, so couch play exercises the online format every day.
- The press buffer moves out of the input layer. With network delay, a buffered bit would already be in flight for later ticks and would fire twice. After the transport, every peer applies the same buffer to the same data.
- Online play is **lockstep with input delay**: peers exchange inputs and never state. Every peer simulates everything, including bots.
- Different browsers may round `Math.sin`, `Math.hypot` and `Math.pow` differently. Game logic uses only basic arithmetic, `Math.sqrt` and the `dmath` helpers, and a test scans for the rest.

---

## 3. Cards, order and workers

### 3.1 Dependency order

```text
PR #1 merged → CX1 → Block 1 → J1 → Block 2 → J2 → Block 3 → J3 → Block 4 → J4 → Block 5 → J5 → CX2
                     └──────────────────────────── Wave 2 ───────────────────────────────────────┘
          CX2 → Block 6 → J6 → Block 7 → J7 → Block 8 → J8 → CX3 → Block 9 → J9
                └───────────────────────── Wave 3 ──────────────────────────┘
```

- The four cards in a block run **in parallel, one per Genesis worker**, and never share a path.
- `J` cards join the block and run alone. `CX` cards change contracts and run alone.

### 3.2 Worker schedule

| Block | Genesis 1 | Genesis 2 | Genesis 3 | Genesis 4 | Join: what you can play |
|---|---|---|---|---|---|
| 0 | **CX1** contracts-v2 | — | — | — | Graybox still works on v2 |
| 1 | **S1** sim core | **R1** render core | **W1** arena kit, Mossgear | **L1** couch input, local transport | **J1** 4 people walk and drop bombs on a 32 m Mossgear |
| 2 | **S2** bomb handling | **R2** bomb art, blast VFX | **M1** match flow, lobby logic | **U1** menus, HUD | **J2** couch battle with four bomb sizes |
| 3 | **S3** shockwaves, chains | **S4** pickups, hazards, ring | **W2** Tidelock, Cinderkettle | **B1** bot basics | **J3** bots fill seats, every round ends |
| 4 | **S5** destruction | **R3** destruction visuals | **W3** Nullspire, set pieces | **A1** audio engine, SFX | **J4** four large arenas that break apart |
| 5 | **S6** stats, perks, assists | **R4** six characters | **U2** drop-in lobby, teams, family toggles | **B2** bot tactics | **J5** multiplayer Layer 1 complete |
| 5b | **CX2** balance pass 1 | — | — | — | Tuned from the J5 playtest |
| 6 | **S7** boss runtime | **S8** mutators, presets | **C1** campaign engine, Fuse Gauntlet | **U3** campaign screens | **J6** Fuse Gauntlet stages 1–3, mutators |
| 7 | **B3** boss brains | **R5** boss art, bonus themes | **W4** Wickwell, Clockloft | **A2** music | **J7** Fuse Gauntlet complete with Overwick |
| 8 | **C2** Demolition Rush | **C3** Grandwick's Clockloft | **N1** lockstep core | **N2** room relay | **J8** three campaigns, solo or co-op |
| 8b | **CX3** balance pass 2 | — | — | — | Tuned from the J8 playtest |
| 9 | **N3** online client | **U4** online lobby | **R6** readability, performance | **A3** final mix, stall cues | **J9** online room codes, release gate |

Total: 36 lane cards, 9 joins and 3 contract cards. The worker assignment is a suggestion, since any worker can take any card in the block.

### 3.3 Direct dependencies

| Card | Needs | Card | Needs | Card | Needs |
|---|---|---|---|---|---|
| S1, R1, W1, L1 | CX1 | S5 | S3, S4 | B3 | B2, S7, C1 |
| S2 | S1 | R3 | R2 | R5 | R3, R4 |
| R2 | R1 | W3 | W2 | W4 | W3 |
| M1 | CX1 | A1 | CX1 | A2 | A1 |
| U1 | CX1 | S6 | S5 | C2, C3 | C1, W4 |
| S3, S4 | S2 | R4 | R3 | N1 | L1 |
| W2 | W1 | U2 | U1, M1 | N2 | CX1 |
| B1 | S1, W1 | B2 | B1, S5 | N3 | N1, N2 |
| S7, S8 | S6 | C1 | M1, B1 | U4 | U2, N1 |
| U3 | U2 | R6 | R5 | A3 | A2 |

**Critical path:** CX1 → S1 → S2 → S3 → S5 → S6 → S7 → B3 → J7 → C3 → J8 → J9.

**If a worker is idle,** these can start early because their needs are met and their paths are free: `A1` from Block 1, and `N2` any time after CX1. Do not start other cards early.

---

## Delegation judgments (Tech Lead)

Every card has exactly one owner. The same call sits on the card as its **Delegation** line, so a card can be dispatched without coming back here.

| Owner | Meaning | Cards |
|---|---|---|
| **Genesis Local DeepSeek** | A local worker builds the whole card. Opus only reviews, as §4.3 says | 23 |
| **Opus 5.6 Direct** | Opus writes the whole card. A separate Opus session reviews it | 1 |
| **Hybrid** | Opus writes the core named in the **Opus pack** line first, then Genesis DeepSeek builds the volume and the tests | 24 |

**How the calls were made**

- Opus writes code where a mistake spreads to other cards, or where local tests cannot show that the result is wrong. Genesis gets everything that clear tests can drive to green.
- Local retries cost no Claude usage. Tuning, layouts, soaks and win-rate runs therefore stay on Genesis even when they take many rounds inside one worker run. The one-retry limit in §4.3 still applies once a card fails its gate.
- The end date of the holiday 2x headroom is not recorded in this plan. While it lasts, spend it on CX1 and the Block 1 packs, then on the A1 and N2 packs, the only cards §3.3 lets start early.
- When the headroom ends, no owner changes. If Claude time gets tight, postpone the R5 Blender script first, because the game never needs its output.

**CX1 is confirmed as Hybrid.** Opus writes the eight contract files. Genesis writes the tests and the smallest graybox updates. §5.2 and Appendix A stand as written.

**CX2 is the one changed call.** It moves from an Opus pack with Genesis edits to Opus 5.6 Direct. This overrides its place in the Genesis 1 column of §3.2, its "Genesis builds" line, and the split in §4.1, for that card only.

**Closest calls: S6, S7 and B3.** They stay with Genesis, but all three are on the critical path. Hold them to the §4.3 rule of one local retry, then escalate to Opus.

| Card | Owner | Complexity | Churn risk | Precision or volume | Claude headroom or local compute |
|---|---|---|---|---|---|
| **CX1** | Hybrid | High: every lane imports these shapes | Very high: a wrong field reaches all 47 later cards | Precision in eight contract files, volume in tests | Best use of Claude headroom in the plan. Test writing stays local |
| **S1** | Hybrid | High: swept collision and tick order | High: every S card builds on it | Precision in two files, volume in modules and stubs | Claude for `collision.js` and `step.js`, local for the rest |
| **R1** | Hybrid | Medium: only the framing solver is hard | Medium: a bad camera is noticed in every later join | Precision in one file, volume in meshes and themes | One small Claude pack, then local |
| **W1** | Hybrid | Medium: layered flood fill, simple layout data | High: the checker judges all six showcase arenas | Precision in one helper, volume in layout | One helper from Claude saves review time on W2, W3 and W4 |
| **L1** | Hybrid | Medium: buffer timing is subtle, devices are not | High: online play reuses this boundary | Precision in two small files, volume in device handling | Very small Claude pack, high return |
| **J1** | Hybrid | Medium: the stall loop is hard, wiring is not | High: every later join runs on this loop | Precision in one file, little volume | One file from Claude, local wiring and test runs |
| **S2** | Hybrid | High in bonk retargeting, medium elsewhere | Medium: S3 and B2 rely on bomb motion | Precision in one file, volume in handling states | Claude for the launch solution only |
| **R2** | Hybrid | High in GLSL, medium in meshes and pools | Medium: shader faults show only on a real GPU | Precision in three shaders, volume in effects | Claude for shaders, because local retries cannot see the result |
| **M1** | Genesis Local DeepSeek | Medium: state machines without physics | Low: pure functions with table tests | Volume, with precise written rules | Local compute is enough. Save Claude for the S lane |
| **U1** | Genesis Local DeepSeek | Low: standard DOM screens | Low: isolated in `src/ui` | Mostly volume | Nothing here justifies Claude headroom |
| **J2** | Genesis Local DeepSeek | Low: wiring finished lanes | Low: lane bugs go back to their cards | Small volume, no new invariant | Local, with the standard Opus review of J cards |
| **S3** | Hybrid | High: falloff, occlusion, mass, caps and credit | High: S5, B2 and game feel depend on it | Precision in one system, volume in chains and tests | One of the best uses of Claude headroom |
| **S4** | Genesis Local DeepSeek | Medium: many small systems | Low: each effect is separate | Volume, with numbers already in the specs | Local. Claude goes to S3 in the same block |
| **W2** | Genesis Local DeepSeek | Low to medium: layout data | Low: linted and reachability tested | Volume | Local retries are free and the checker already exists |
| **B1** | Hybrid | High: layered navigation and danger prediction | High: B2 and B3 build on it | Precision in two files, volume in behaviour | Claude for the search core, local for long seeded runs |
| **J3** | Genesis Local DeepSeek | Low: arena select and bot fill | Medium: the soak will expose lane bugs | Small volume, heavy test runs | The cost is soak time, which is free locally |
| **S5** | Hybrid | High in toppling, medium elsewhere | High: art, bots and bosses read these states | Precision in toppling, volume in four systems | Claude for one hard part on the critical path |
| **R3** | Hybrid | Medium: fracture geometry is the hard part | Medium: bad shards cost frame rate later | Precision in one script, large volume in views | Small Claude pack, large local build |
| **W3** | Genesis Local DeepSeek | Medium: set pieces need tuning on the real sim | Medium: edits three finished arenas | Volume with repeated trials | Many cheap retries beat one costly pass |
| **A1** | Hybrid | High in voice handling, low in recipes | Medium: leaks and clicks appear late | Precision in two files, large volume in recipes | Claude for voices, local for the event tables |
| **J4** | Genesis Local DeepSeek | Low to medium: wiring and a replay recorder | Medium: performance faults surface here | Small volume, heavy test runs | Soaks and replays are free locally |
| **S6** | Genesis Local DeepSeek | Medium: six perks and four assist levels | Medium: on the critical path and edits `effective.js` | Volume, with exact equality tests | Local first. Opus takes over after one failed retry |
| **R4** | Hybrid | Medium: the rig is hard, the builders are not | Medium: all six characters share one rig | Precision in one file, volume in six builders | One Claude file reused six times |
| **U2** | Genesis Local DeepSeek | Medium: many device and seat cases | Low: the lobby reducer is already tested | Volume | Local. No Claude core to extract |
| **B2** | Hybrid | High: predicting launches and collapses | Medium: B3 extends it | Precision in scoring, volume in weights and tests | Claude for the scoring model, local for seeded tuning |
| **J5** | Genesis Local DeepSeek | Low to medium: wiring and a log export | Medium: it closes Layer 1 | Small volume, heavy bot runs | The 200-match report is free locally |
| **CX2** | Opus 5.6 Direct | Medium: little code, much judgment | High: endless tweaking and broken orderings | Precision, almost no volume | Claude, because a handoff costs more than the edit |
| **S7** | Genesis Local DeepSeek | Medium: a phase machine with written rules | Medium: on the critical path, but one file | Volume of cases, shapes already in `BossDef` | Local first. Opus takes over after one failed retry |
| **S8** | Genesis Local DeepSeek | Low each, many combinations | Low: nothing is stored between ticks | Volume | The preset and mutator grid is ideal local work |
| **C1** | Hybrid | Medium: saves are delicate, the engine is broad | High: C2, C3 and all player progress rely on it | Precision in one file, volume in engine and data | Small Claude pack that protects saves |
| **U3** | Genesis Local DeepSeek | Low: screens from fixture data | Low: isolated in the UI | Volume | Local. No reason to spend Claude |
| **J6** | Genesis Local DeepSeek | Low: profile and campaign wiring | Low: save logic is protected in C1 | Small volume, bot runs | Local, with the standard Opus review |
| **B3** | Genesis Local DeepSeek | Medium: three rule sets on an existing AI base | Medium: win-rate bands may need several rounds | Volume of tuning over a precise base | Many seeded fights are free locally. Opus takes over after one failed retry |
| **R5** | Hybrid | Medium: large rigs, one specialist script | Low: the game never needs the script output | Volume in rigs, precision in Blender export | Smallest return of any pack. First to postpone if headroom is short |
| **W4** | Genesis Local DeepSeek | Low to medium: layout data | Low: fourth use of the same kit and suites | Volume | Local retries are free |
| **A2** | Hybrid | High in the clock, low in patterns | Medium: timing faults are hard to reproduce | Precision in one file, volume in patterns | Claude for the scheduler only |
| **J7** | Genesis Local DeepSeek | Low: wiring | Low: the parts are already tested | Small volume, heavy soak | Six-arena soaks are free locally |
| **C2** | Genesis Local DeepSeek | Low: one data file | Low: no engine changes | Volume in balance runs | Local. Opus sets the final values in CX3 |
| **C3** | Genesis Local DeepSeek | Low to medium: data plus heart carry-over cases | Low: the twist logic lives in C1 | Volume in balance runs | Local. Opus sets the final values in CX3 |
| **N1** | Hybrid | Very high: agreement between peers under loss | High: a subtle fault desyncs every online match | Precision in one file, volume in the fake network | A top use of Claude headroom |
| **N2** | Hybrid | High in framing, medium in rooms | Medium: this code faces untrusted input | Precision in one file, volume in room rules | Small Claude pack, and the card may start early |
| **J8** | Genesis Local DeepSeek | Low to medium: wiring and an in-page two-peer mode | Medium: joins many unlock paths | Small volume, heavy campaign runs | Three campaigns by four crew sizes run free locally |
| **CX3** | Hybrid | Medium: judgment across three campaigns | High: many linked numbers | Precision in values, volume in expectations | Claude for the values, local for edits and win-rate runs |
| **N3** | Hybrid | High: WebRTC setup and fallback | High: failures depend on browsers and routers | Precision in one file, volume in socket handling | Claude for WebRTC, which the card can ship without |
| **U4** | Genesis Local DeepSeek | Low: screens for known states | Low: `NetPhase` is a fixed list | Volume | Local. No Claude core to extract |
| **R6** | Hybrid | High in batching, medium in quality levels | High: touches all of render and art late | Precision in one file, volume in fixes | Claude for batching, local for the fix list |
| **A3** | Genesis Local DeepSeek | Low to medium: levels and cues | Low: voices and scheduler already exist | Volume, with measurable limits | Local. A person should judge the sound |
| **J9** | Hybrid | High: whole-repo judgment, simple wiring | High: last gate before release | Precision in the audit, small volume in wiring | Claude for the audit, local for the 100-match soak |

---

## 4. Rules for every card

### 4.1 Who does what

- **Genesis workers (local DeepSeek)** write most of the code and all routine tests: modules, layout data, UI, art builders and wiring.
- **Opus 5.6** writes only what is hard to get right or expensive to get wrong: contracts, collision and determinism maths, shaders, AI search, audio scheduling, protocol code and asset scripts.

Opus delivers an **Opus pack**: a few files, each with its own passing test, committed to the card branch *before* the worker starts.

- The worker's `base_source_dir` is built from that commit.
- Pack files are listed in the worker's `protected_paths`. A worker who finds a bug in one reports it and does not edit it.
- A card marked "none" has no pack, and Opus is used only for its review.

### 4.2 Paths

Protected on every card unless its `Paths` line says otherwise:

```text
vendor/**  docs/**  .github/**  LICENSE  package.json  verify.sh  tools/**
src/contracts/**  tests/contracts/**  src/boot/**  tests/boot/**
src/main.js  src/app/**  index.html  README.md  tests/integration/**
every path owned by another card in the same block
```

- `src/main.js`, `src/app/**`, `index.html`, `README.md` and `tests/integration/**` belong to join cards.
- Shared folders use a **stub-first pattern**. The first card in a folder creates every planned module as a working no-op and fixes the call order. Later cards fill their own files and never touch the index. This is what lets two sim cards run side by side.
- Each card's tests go in their own folder, such as `tests/sim/shockwave/**`.

### 4.3 Review gate

A card merges only when all of these pass, in this order:

1. The diff stays inside `allowed_paths`. Otherwise it is rejected unread.
2. `verify.sh` is green on the exact SHA, rebased on current `main`.
3. A reviewer other than the author approves that SHA. Opus reviews every `CX`, `S`, `N` and `J` card. A fresh local worker may review the others, and Opus samples at least one per block. An Opus pack is reviewed by a separate Opus session.
4. For `J` cards, a person runs the browser check in the card. Nothing else counts as visual or audible evidence.

One local retry with the failing output attached, then escalate to Opus. Merge one card at a time, rebasing the rest. If a block has a red card, its join waits.

### 4.4 Standing technical rules

- Vanilla ES modules, JSDoc, vendored Three.js r170, `node --test`. No bundler, npm install, CDN or remote URL.
- Single-player and couch play must work offline. Online play needs a relay the players run themselves, and the game never contacts anything unless a player enters a relay address.
- The franchise word formed by joining "bomber" and "man" never appears, in any case or spacing, including commit messages and PR text.
- A card goal is at most 8,000 characters. Card goals quote the relevant section here and do not say "see the plan" for rules that matter.
- A lane that needs a contract change stops and says so. It becomes a small serial `CX` card.
- Balance numbers live in contracts, so they change only in CX2 and CX3.

---

## 5. Card CX1 `contracts-v2` (serial, first after Wave 1)

**Delegation:** Hybrid — Confirmed, no change. Opus writes the eight `src/contracts/` files, because one wrong shape or formula reaches every later card. Genesis writes the tests and the smallest graybox updates, which are high-volume, fully specified and free to run locally. It also means the contracts are not tested only by their author.

**Expected outcome:** `CONTRACT_VERSION` is 2. Every shape needed for large reactive arenas, four bomb sizes, eight slots, lobbies, campaigns, bosses, profiles and online input exists, validates and has fixtures. The graybox still plays exactly as before. The merge commit is tagged `contracts-v2`, and the four Block 1 cards start from it.

**CX1 contains no gameplay.** It holds shapes, constants, pure queries and tests.

### 5.1 Paths

| | |
|---|---|
| **allowed_paths** | `src/contracts/**`, `tests/contracts/**`, `src/boot/**`, `tests/boot/**`, `src/main.js` |
| **protected_paths** | `vendor/**`, `docs/**`, `.github/**`, `LICENSE`, `index.html`, `package.json`, `README.md`, `verify.sh`, `tools/**`, and any new directory under `src/` |
| **max_changed_files** | 24 |

`src/boot/**`, `tests/boot/**` and `src/main.js` may change only as far as v2 shapes force them to: new required fields, `boss` in place of `bossHp`, and skipping inactive slots.

### 5.2 Files and who writes them

| File | Change | Author |
|---|---|---|
| `src/contracts/constants.js` | Version 2, merged enums, new tables | Opus |
| `src/contracts/types.js` | v2 schemas, new cross-field rules, updated queries and factories | Opus |
| `src/contracts/events.js` | New and extended events | Opus |
| `src/contracts/interfaces.js` | New methods, `InputTransport`, new factories | Opus |
| `src/contracts/dmath.js` | New: deterministic maths | Opus |
| `src/contracts/net.js` | New: frame packing, message schemas, room codes | Opus |
| `src/contracts/characters.js` | New: six characters with stats, perks and AI weights | Opus, data from spec 07 §1 |
| `src/contracts/battle-rules.js` | New: blast, cover and stat formulas, arena lint | Opus |
| `tests/contracts/contracts.test.js` | Update pinned version, lists and fixtures | Genesis |
| `tests/contracts/{content,net,dmath,battle-rules}.test.js` | New | Genesis |
| `tests/contracts/boundaries.test.js` | New directories, `aux` rule, maths scan | Genesis |
| `src/boot/**`, `tests/boot/**`, `src/main.js` | Smallest changes that keep the graybox green | Genesis |

### 5.3 Enums and tables

Blocks marked `@cx1` are normative for names and shapes. They were checked by reading and hand calculation against contracts v1. **They have not been executed yet**, so the Opus pack must pass §5.12 before the worker starts.

Merge the enum block into `ENUMS`. Same-named entries replace v1.

```js
// @cx1 enums
{
  ArenaId: ['graybox', 'mossgear', 'tidelock', 'cinderkettle', 'nullspire', 'wickwell', 'clockloft'],
  CharId: ['tuggs', 'pipla', 'mox', 'dob', 'fenn', 'gildy'],
  Mode: ['battle', 'campaign'],
  TeamMode: ['ffa', 'teams', 'coop'],
  AssistLevel: ['handicap', 'off', 'light', 'full'],
  PlayerAction: ['idle', 'run', 'place', 'grab', 'pump', 'throw', 'kick', 'launched', 'stunned', 'ko', 'cheer'],
  PickupKind: ['bombUp', 'fireUp', 'speedUp', 'heart', 'kick', 'remote', 'megaCore', 'miniPack', 'hex'],
  BombVariant: ['standard', 'mini'],
  CoverClass: ['none', 'light', 'heavy'],
  DamageStage: ['intact', 'cracked', 'warning', 'toppled', 'gone'],
  Cardinal: ['+x', '-x', '+z', '-z'],
  PropKind: ['barrel', 'crystal', 'mine'],
  PropStatus: ['armed', 'primed', 'spent'],
  DebrisKind: ['crateShard', 'stoneChunk', 'bridgePlank', 'propScrap'],
  PerkId: ['kettleGuard', 'lanternFlare', 'lodestone', 'parasolDrift', 'quickFlick', 'demolitionCharge'],
  BattlePreset: ['none', 'miniMayhem', 'megaOnly', 'lowGravThrows', 'glassBridges', 'chainOverdrive',
    'suddenDeathStart', 'barrelParty', 'popPop'],
  BossId: ['overwick', 'kilnmaw', 'grandwick'],
  ExposeRule: ['blastTier', 'afterSlam'],
  StageAction: ['warnBridges', 'spawnBarrels', 'doubleGusts'],
  ObjectiveKind: ['lastStanding', 'demolish', 'survive', 'boss'],
  CampaignTwist: ['emberCarry', 'demolitionClock', 'oneWick'],
  RoundEndReason: ['lastStanding', 'draw', 'bossDown', 'teamWiped', 'objective', 'timeUp'],
  Screen: ['title', 'modeSelect', 'lobby', 'setup', 'campaign', 'online', 'hud', 'pause', 'results', 'options'],
  UICommandType: ['start', 'resume', 'restart', 'quit', 'option', 'lobby', 'online'],
  OptionKey: ['musicVolume', 'sfxVolume', 'muted', 'reducedMotion', 'nightMode'],
  LobbyActionType: ['join', 'leave', 'setChar', 'setPalette', 'setTeam', 'setAssist', 'setReady', 'setMode',
    'setArena', 'setCampaign', 'setStage', 'setTeamMode', 'setRounds', 'setBotFill', 'setDifficulty',
    'setClassicStats', 'setPreset', 'setChaos'],
  NetPhase: ['local', 'connecting', 'lobby', 'playing', 'stalled', 'desync', 'closed'],
}
```

```js
// @cx1 tables
export const MAX_SLOTS = 8; // 0-3: party, or everyone in Battle. 4-7: campaign rivals.

export const BOMB_MINI = deepFreeze({
  radius: 0.21, blastRadius: 1.4, radiusPerFireUp: 0.2, maxBlastRadius: 2.4, fuseTicks: 90,
  throwSpeed: 11.5, throwUp: 6.8, carrySpeed: 1.05, restitution: 0.72, mass: 0.55,
});

// Arrays are indexed by tier - 1.
export const BOMB_PHYSICS = deepFreeze({
  mass: [1, 1.45, 2.2], restitution: [0.55, 0.5, 0.42], maxActiveBombs: 48,
  maxFireScale: 1.4, maxBlastRadius: 8,
});

export const SHOCKWAVE = deepFreeze({
  scale: [1.45, 1.55, 1.65], miniScale: 1.35, speed: [5, 8, 12], miniSpeed: 3,
  minFalloff: 0.2, occludedScale: 0.35, playerUpMin: 3, playerUpScale: 0.35,
  bombUpMin: 4.5, bombUpScale: 0.45, bombMaxSpeed: 16, maxSpeed: 18,
});

export const COVER = deepFreeze({
  crate: { mini: 1, tier: [1, 2, 3] }, light: { mini: 0, tier: [1, 2, 3] }, heavy: { mini: 0, tier: [0, 1, 3] },
  chainTierUpAt: 5, toppleTicks: 30, toppledHeight: 0.6, toppledMaxLength: 3,
});

export const BRIDGE = deepFreeze({
  warnTier: 2, urgentTier: 3, warnTicks: 120, urgentTicks: 30, debrisPerDeck: 4, restoreTicks: 60,
});

export const PROPS = deepFreeze({
  barrel: { radius: 0.4, height: 0.9, blastRadius: 3.25, tier: 2, primeTicks: 5, triggerRadius: 0 },
  crystal: { radius: 0.35, height: 0.8, blastRadius: 2.25, tier: 1, primeTicks: 5, triggerRadius: 0 },
  mine: { radius: 0.35, height: 0.1, blastRadius: 3, tier: 2, primeTicks: 30, triggerRadius: 1.2 },
});
export const MAX_PROPS = 32;

export const DEBRIS = deepFreeze({
  cap: 48, radius: 0.2, ttlTicks: 180, restitution: 0.45, shoveSpeed: 2, crackSpeed: 8, igniteSpeed: 4,
});

export const ASSIST = deepFreeze({
  handicap: { heartsDelta: 0, aimAssistDeg: 0, speed: 0.92, knockback: 1.15, selfDamage: true, ledgeGuard: false },
  off: { heartsDelta: 0, aimAssistDeg: 14, speed: 1, knockback: 1, selfDamage: true, ledgeGuard: false },
  light: { heartsDelta: 1, aimAssistDeg: 24, speed: 1, knockback: 0.8, selfDamage: true, ledgeGuard: false },
  full: { heartsDelta: 2, aimAssistDeg: 35, speed: 1, knockback: 0.6, selfDamage: false, ledgeGuard: true },
});

export const PERKS = deepFreeze({
  kettleGuard: { charges: 1, stunTicks: 20 },
  lanternFlare: { throwScale: 1.25 },
  lodestone: { range: 2.5, accel: 1.5 },
  parasolDrift: { gravityScale: 0.5, maxTicks: 45, cooldownTicks: 360 },
  quickFlick: { releaseWithinTicks: 8, maxMini: 3 },
  demolitionCharge: { fromTier: 2, asTier: 3 },
});

export const ARENA_RULES = deepFreeze({
  minShortSide: 28, maxLongSide: 36, minLevels: 3, minLevelStep: 1.2, minLevelArea: 6,
  minSpawnDist: 18, minRivalDist: 8, spawnClearance: 1.5, minCrates: 12, minHeavy: 1, minBridges: 1,
  minProps: 2, minKillDepth: 3,
});
```

Also in `constants.js`: `CONTRACT_VERSION = 2`, names for the two new arenas and two new characters, and `GRAYBOX_ARENA` with the new required fields. In the graybox, `crumble` box 7 is the one destructible solid, and `props` is empty. `BOSS` stays for shared radius and height defaults. HP and timing now come from `BossDef`.

### 5.4 Schemas

Merge into `SCHEMAS`. Same-named entries replace v1. Anything not listed keeps its v1 shape.

```js
// @cx1 schemas
{
  // Arena
  SolidDef: {
    id: 'uint', kind: 'SolidKind', min: 'vec3', max: 'vec3', destructible: 'bool',
    coverClass: 'CoverClass', maxHp: 'uint', toppleable: 'bool',
  },
  CrateDef: { id: 'uint', pos: 'vec3', loot: 'PickupKind?', maxHp: 'uint' },
  PropDef: { id: 'uint', kind: 'PropKind', pos: 'vec3' },
  ArenaDef: {
    id: 'ArenaId', name: 'str', boundsMin: 'vec3', boundsMax: 'vec3', killY: 'num',
    ringStartRadius: 'num', spawns: ['vec3', 4], rivalSpawns: ['vec3', 4], solids: ['SolidDef'],
    ramps: ['RampDef'], crates: ['CrateDef'], hazards: ['HazardDef'], props: ['PropDef'],
  },

  // Match setup. PlayerStats.mini counts the Mini bombs left from a miniPack.
  PlayerStats: {
    bombs: 'uint', fire: 'uint', speed: 'uint', kick: 'bool', remote: 'bool', megaCore: 'bool', mini: 'uint',
  },
  PlayerSlot: {
    kind: 'SlotKind', charId: 'CharId', palette: 'uint', team: 'uint', difficulty: 'Difficulty',
    assist: 'AssistLevel', startHearts: 'uint?', loadout: 'PlayerStats?',
  },
  MatchRules: {
    roundTicks: 'uint', startHearts: 'uint', chaos: 'uint', mutators: ['MutatorId'],
    suddenDeath: 'bool', friendlyFire: 'bool', classicStats: 'bool', preset: 'BattlePreset',
    startTier: 'tier', bridgeRestoreTicks: 'uint',
  },
  SimConfig: { seed: 'uint', arena: 'ArenaDef', slots: ['PlayerSlot', 8], rules: 'MatchRules', boss: 'BossDef?' },
  MatchConfig: {
    mode: 'Mode', teamMode: 'TeamMode', arenaId: 'ArenaId', seed: 'uint', slots: ['PlayerSlot', 8],
    roundsToWin: 'uint', campaignId: 'str?', stage: 'uint', rules: 'MatchRules',
  },

  // Runtime state
  PlayerState: {
    id: 'pid', active: 'bool', kind: 'SlotKind', charId: 'CharId', palette: 'uint', team: 'uint',
    assist: 'AssistLevel', alive: 'bool', pos: 'vec3', vel: 'vec3', facing: 'dir2', grounded: 'bool',
    action: 'PlayerAction', actionTicks: 'uint',
    hearts: 'uint', invulnTicks: 'uint', stunTicks: 'uint', overchargeTicks: 'uint',
    carryingId: 'uint?', pumpTicks: 'uint', stats: 'PlayerStats', curse: 'CurseState?',
    perkCharges: 'uint', perkCooldown: 'uint',
    points: 'num', kos: 'uint', ringOuts: 'uint', bonkKos: 'uint', bestChain: 'uint',
  },
  BombState: {
    id: 'uint', ownerId: 'pid?', tier: 'tier', variant: 'BombVariant', phase: 'BombPhase', pos: 'vec3', vel: 'vec3',
    fuseTicks: 'uint', blastRadius: 'num', remote: 'bool', carrierId: 'pid?', hops: 'uint',
  },
  BlastState: {
    id: 'uint', ownerId: 'pid?', tier: 'tier', variant: 'BombVariant', pos: 'vec3', radius: 'num',
    shockwaveRadius: 'num', age: 'uint', chainId: 'uint',
  },
  CrateState: { id: 'uint', pos: 'vec3', alive: 'bool', hp: 'uint' },
  SolidState: {
    id: 'uint', status: 'SolidStatus', stage: 'DamageStage', hp: 'uint', ticks: 'uint', toppleDir: 'Cardinal?',
  },
  PropState: { id: 'uint', kind: 'PropKind', pos: 'vec3', status: 'PropStatus', ticks: 'uint' },
  DebrisState: { id: 'uint', kind: 'DebrisKind', pos: 'vec3', vel: 'vec3', ttl: 'uint', grounded: 'bool' },
  BossState: {
    bossId: 'BossId', pos: 'vec3', vel: 'vec3', facing: 'dir2', hp: 'uint', maxHp: 'uint', stage: 'uint',
    phase: 'BossPhase', phaseTicks: 'uint', attack: 'BossAttack?', targetPos: 'vec3?',
  },
  SimState: {
    tick: 'uint', roundTicksLeft: 'uint', rng: 'uint', nextId: 'uint',
    players: ['PlayerState', 8], bombs: ['BombState'], blasts: ['BlastState'],
    crates: ['CrateState'], pickups: ['PickupState'], solids: ['SolidState'],
    props: ['PropState'], debris: ['DebrisState'],
    chains: ['ChainState'], mutators: ['MutatorState'], nextMutator: 'MutatorState?',
    ring: 'RingState', boss: 'BossState?', aux: 'json',
  },

  // Match view and result
  ObjectiveView: { kind: 'ObjectiveKind', progress: 'uint', target: 'uint', ticksLeft: 'uint?' },
  MatchView: {
    mode: 'Mode', teamMode: 'TeamMode', phase: 'MatchPhase', phaseTicksLeft: 'uint',
    round: 'uint', roundsToWin: 'uint', wins: ['uint', 8],
    roundWinnerId: 'pid?', roundWinnerTeam: 'uint?', matchWinnerId: 'pid?', matchWinnerTeam: 'uint?',
    campaignId: 'str?', stage: 'uint', objective: 'ObjectiveView?',
    medals: ['Medal'], awards: [{ award: 'Award', playerId: 'pid' }],
  },
  MatchResult: {
    mode: 'Mode', campaignId: 'str?', stage: 'uint', cleared: 'bool', winnerTeam: 'uint?', ticks: 'uint',
    medals: ['Medal'], assisted: 'bool', classicStats: 'bool',
    players: [{ playerId: 'pid', charId: 'CharId', hearts: 'uint', stats: 'PlayerStats', points: 'num',
      kos: 'uint', ringOuts: 'uint', bonkKos: 'uint', bestChain: 'uint' }],
  },

  // Lobby
  LobbySeat: {
    kind: 'SlotKind', deviceId: 'str?', charId: 'CharId', palette: 'uint', team: 'uint',
    difficulty: 'Difficulty', assist: 'AssistLevel', ready: 'bool',
  },
  LobbyState: {
    seats: ['LobbySeat', 4], mode: 'Mode', teamMode: 'TeamMode', arenaId: 'ArenaId', campaignId: 'str?',
    stage: 'uint', botFill: 'bool', roundsToWin: 'uint', rules: 'MatchRules', roomCode: 'str?',
  },
  LobbyAction: { type: 'LobbyActionType', seat: 'uint?', value: 'json' },
  UICommand: {
    type: 'UICommandType', config: 'MatchConfig?', key: 'OptionKey?', value: 'num?',
    lobby: 'LobbyAction?', relay: 'str?', room: 'str?', // online: a null room creates one
  },

  // Content
  CharacterStats: {
    move: 'num', bombs: 'uint', pump: 'num', throwForce: 'num', blastDelta: 'num', maxHearts: 'uint',
  },
  AiWeights: {
    aggression: 'num', pumping: 'num', throwing: 'num', greed: 'num', caution: 'num', chains: 'num', ringOuts: 'num',
  },
  CharacterDef: {
    id: 'CharId', name: 'str', archetype: 'str', shape: 'str', color: 'str', stats: 'CharacterStats',
    perk: 'PerkId', ai: 'AiWeights', unlock: 'str?',
  },
  BossDef: {
    id: 'BossId', name: 'str', maxHp: 'uint', stageHp: ['uint', 3], coopHpScale: 'num',
    radius: 'num', height: 'num', speed: 'num',
    exposeRule: 'ExposeRule', exposeTier: ['tier', 3], exposedTicks: ['uint', 3], attackGapTicks: 'uint',
    attacks: [{ kind: 'BossAttack', minStage: 'uint', telegraphTicks: 'uint', activeTicks: 'uint',
      radius: 'num', knockback: 'num' }],
    triggers: [{ stage: 'uint', action: 'StageAction' }],
  },
  StageDef: {
    id: 'str', title: 'str', arenaId: 'ArenaId', objective: 'ObjectiveKind', target: 'uint', clockTicks: 'uint',
    rivals: ['uint', 4], difficulty: 'Difficulty', rules: 'MatchRules', bossId: 'BossId?',
    bossSkill: 'uint',        // attacks unlock this many boss stages earlier
    removedSolids: ['uint'],  // already gone when the stage starts
    parTicks: 'uint', rewards: ['str'],
  },
  CampaignDef: {
    id: 'str', name: 'str', tagline: 'str', twist: 'CampaignTwist', requires: ['str'], bossId: 'BossId',
    stages: ['StageDef'],
  },
  ProfileState: {
    version: 'uint', unlocked: ['str'], stars: 'json', bestTicks: 'json', tokens: 'uint',
    totals: { matches: 'uint', wins: 'uint', kos: 'uint', ringOuts: 'uint', bonkKos: 'uint', bestChain: 'uint',
      bosses: 'uint' },
  },

  // Transport
  NetStatus: {
    phase: 'NetPhase', delayTicks: 'uint', rttMs: 'num', stalledTicks: 'uint', waitingFor: ['uint'], roomCode: 'str?',
  },
}
```

`campaignId` is a plain string on purpose. A new campaign is a data file and needs no contract change. `BossId` is an enum because a new boss always needs art and audio.

**Changes to base types, rules and factories**

- `pid` accepts 0–7. Frames and lobbies use seats 0–3.
- `nextId` starts at 1000 and arena entity ids stay below it, so barrels spawned during play never reuse an arena id.
- `createSlots(kinds, difficulty)` pads to eight with `off`. Characters repeat after the sixth.
- `createMatchRules` adds `classicStats: false`, `preset: 'none'`, `startTier: 1`, `bridgeRestoreTicks: 0`.
- `createInitialState` fills the new fields, uses `rivalSpawns` for slots 4–7, applies `startHearts` and `loadout`, and builds `boss` from `config.boss`. It uses `len2` in place of `Math.hypot`.
- New factories: `createLobbyState()` and `createProfile()`.
- New rules, closing the gaps found in the Wave 1 review:
  - Crate, solid, chain, prop and debris ids are unique. Ids in an `ArenaDef` are below 1000.
  - A solid's `status` must match its `stage`: `intact`, `cracked` and `toppled` give `intact`, while `warning` and `gone` give themselves. `toppled` needs a `toppleDir`.
  - A bomb's `carrierId` must match a player whose `carryingId` is that bomb.
  - `roundsToWin` is 1–5. `stage` is below 16.
  - `debris`, `bombs`, `blasts` and `props` respect their caps.
  - A campaign has at least 3 stages with unique ids, `rivals` of at most 4, and exactly one final `boss` stage whose `bossId` matches the campaign.
  - Profile star values are 0–3.

### 5.5 Shared queries

These replace or join the queries in `types.js`. Sim, AI and render all use them, so nobody disagrees about what is solid.

```js
// @cx1 queries
/** Current collision box of a solid: null once gone, lying down once toppled. */
export function solidBoxAt(def, solidState) {
  if (!solidState || (solidState.stage !== 'gone' && solidState.stage !== 'toppled')) return def;
  if (solidState.stage === 'gone' || solidState.toppleDir === null) return null;
  const { min, max } = def;
  const length = Math.min(max.y - min.y, COVER.toppledMaxLength);
  const box = {
    min: { x: min.x, y: min.y, z: min.z },
    max: { x: max.x, y: min.y + COVER.toppledHeight, z: max.z },
  };
  const axis = solidState.toppleDir[1];
  if (solidState.toppleDir[0] === '+') { box.min[axis] = max[axis]; box.max[axis] = max[axis] + length; }
  else { box.max[axis] = min[axis]; box.min[axis] = min[axis] - length; }
  return box;
}

/** Boxes of every solid that still exists. Rebuild only after solid_changed; do not call per cell. */
export function liveSolidBoxes(arena, state) {
  const byId = new Map((state ? state.solids : []).map((s) => [s.id, s]));
  return arena.solids.map((def) => solidBoxAt(def, byId.get(def.id) ?? null)).filter((b) => b !== null);
}

/** Signed XZ distance from a point to a box: negative inside. */
export function boxDistanceXZ(box, x, z) {
  const dx = Math.max(box.min.x - x, x - box.max.x);
  const dz = Math.max(box.min.z - z, z - box.max.z);
  if (dx <= 0 && dz <= 0) return Math.max(dx, dz);
  return len2(Math.max(dx, 0), Math.max(dz, 0));
}

/**
 * The one ledge and wall rule. A box blocks a body only if the move brings it closer, so a body that
 * already overlaps (stepped off a ledge, hit by a falling pillar) can always walk out.
 */
export function blocksBody(box, from, to, radius, feetY, height) {
  if (box.max.y <= feetY + PLAYER.stepHeight || box.min.y >= feetY + height) return false;
  const next = boxDistanceXZ(box, to.x, to.z);
  return next < radius && next < boxDistanceXZ(box, from.x, from.z) - 1e-9;
}
```

`groundHeightAt` and `isOccluded` keep their v1 signatures and now use `solidBoxAt`, so toppled pillars count correctly. `isSolidGone` is unchanged. Hot loops, meaning sim movement and bot navigation, keep one cached `liveSolidBoxes` list instead of calling these per step or per cell.

### 5.6 Deterministic maths, `src/contracts/dmath.js`

```js
// @cx1 dmath
// Same bits on every engine: only + - * /, comparisons, Math.floor and Math.sqrt.
const TAU = 6.283185307179586;

/** Sine of an angle in turns (1 turn = 360 degrees). */
export function sinTurns(turns) {
  let u = turns - Math.floor(turns);
  let sign = 1;
  if (u >= 0.5) { u -= 0.5; sign = -1; }
  if (u > 0.25) u = 0.5 - u;
  const x = u * TAU;
  const q = x * x;
  return sign * x * (1 + q * (-1 / 6 + q * (1 / 120 + q * (-1 / 5040 + q * (1 / 362880
    + q * (-1 / 39916800 + q / 6227020800))))));
}
export const cosTurns = (turns) => sinTurns(turns + 0.25);
export const len2 = (x, z) => Math.sqrt(x * x + z * z);

/** Unit vector, or +x when the input is too short to have a direction. */
export function norm2(x, z) {
  const l = len2(x, z);
  return l < 1e-4 ? { x: 1, z: 0 } : { x: x / l, z: z / l };
}
export function rotate2(v, turns) {
  const s = sinTurns(turns);
  const c = cosTurns(turns);
  return { x: v.x * c - v.z * s, z: v.x * s + v.z * c };
}
```

There is no arctangent. Compare directions with dot products.

### 5.7 Transport format, `src/contracts/net.js`

```js
// @cx1 net
import { deepFreeze } from './constants.js';
import { check } from './types.js';

export const NET = deepFreeze({
  protocol: 1, delayTicks: { lan: 3, internet: 6, max: 12 }, hashEvery: 60, maxMessageBytes: 16384,
  waitNoticeMs: 1000, dropAfterMs: 10000, roomCodeLength: 5, roomCodeAlphabet: 'BCDFGHJKLMNPQRSTVWXZ23456789',
});

// Truncating (not rounding) keeps the move vector inside length 1. The nudge makes packing repeatable.
const toByte = (v) => Math.trunc(v * 127 + (v < 0 ? -1e-6 : 1e-6)) & 255;
const fromByte = (b) => ((b << 24) >> 24) / 127;

/** InputFrame -> uint32. */
export const packFrame = (f) => ((toByte(f.moveX) << 24) | (toByte(f.moveZ) << 16)
  | ((f.held & 255) << 8) | (f.pressed & 255)) >>> 0;

export const unpackFrame = (n) => ({
  moveX: fromByte((n >>> 24) & 255), moveZ: fromByte((n >>> 16) & 255), held: (n >>> 8) & 255, pressed: n & 255,
});

export const NET_SCHEMAS = deepFreeze({
  hello: { protocol: 'uint', contract: 'uint', rulesHash: 'str', room: 'str?', seats: 'uint' },
  welcome: { peer: 'uint', room: 'str', seats: ['uint'] },
  refused: { reason: 'str' },
  lobby: { state: 'LobbyState' },
  action: { action: 'LobbyAction' },
  start: { config: 'MatchConfig', delayTicks: 'uint' },
  input: { seat: 'uint', firstTick: 'uint', frames: ['uint'] },
  hash: { tick: 'uint', hash: 'str' },
  drop: { seat: 'uint', atTick: 'uint' },
  signal: { to: 'uint', data: 'json' },
  bye: {},
});

/** @returns {string[]} empty when valid */
export function validateNetMessage(msg) {
  if (msg === null || typeof msg !== 'object') return ['net: expected object'];
  if (!Object.hasOwn(NET_SCHEMAS, msg.type)) return [`net: unknown type "${msg.type}"`];
  return check(msg, { type: 'str', ...NET_SCHEMAS[msg.type] }, msg.type, []);
}

export const isRoomCode = (s) => typeof s === 'string' && s.length === NET.roomCodeLength
  && [...s].every((c) => NET.roomCodeAlphabet.includes(c));
```

### 5.8 Formulas and arena lint, `src/contracts/battle-rules.js`

```js
// @cx1 battle-rules
import { ARENA_RULES, BOMB, BOMB_MINI, BOMB_PHYSICS, CHAIN, COVER, PLAYER, SHOCKWAVE } from './constants.js';
import { CHARACTER_REGISTRY } from './characters.js';
import { len2 } from './dmath.js';

const CLASSIC = Object.freeze({ move: 1, bombs: 0, pump: 1, throwForce: 1, blastDelta: 0, maxHearts: PLAYER.maxHearts });

export const statsFor = (charId, classicStats) => (classicStats ? CLASSIC : CHARACTER_REGISTRY[charId].stats);
export const perkFor = (charId, classicStats) => (classicStats ? null : CHARACTER_REGISTRY[charId].perk);

export function blastRadiusFor({ variant, tier, fireUps = 0, blastDelta = 0, chainCount = 1 }) {
  const chain = Math.min(1 + CHAIN.radiusPerLink * (chainCount - 1), CHAIN.maxRadiusScale);
  if (variant === 'mini') {
    const base = BOMB_MINI.blastRadius + fireUps * BOMB_MINI.radiusPerFireUp + blastDelta;
    return Math.min(base * chain, BOMB_MINI.maxBlastRadius);
  }
  const base = BOMB.blastRadius[tier - 1];
  const fired = Math.min(base * BOMB_PHYSICS.maxFireScale, base + fireUps * BOMB.radiusPerFireUp);
  return Math.min((fired + blastDelta) * chain, BOMB_PHYSICS.maxBlastRadius);
}

export const shockwaveRadiusFor = (variant, tier, radius) => radius
  * (variant === 'mini' ? SHOCKWAVE.miniScale : SHOCKWAVE.scale[tier - 1]);

/** Radial speed at `distance` before mass, assists and occlusion. 0 outside the shockwave. */
export function knockbackSpeedAt(variant, tier, radius, distance) {
  const outer = shockwaveRadiusFor(variant, tier, radius);
  if (distance > outer) return 0;
  const core = radius * 0.4;
  const falloff = Math.min(1, Math.max(SHOCKWAVE.minFalloff, 1 - (distance - core) / (outer - core)));
  return (variant === 'mini' ? SHOCKWAVE.miniSpeed : SHOCKWAVE.speed[tier - 1]) * falloff;
}

/** Tier used against cover and bridges. Long chains hit one tier harder. */
export const coverTierFor = (tier, chainCount) => (chainCount >= COVER.chainTierUpAt ? Math.min(3, tier + 1) : tier);

/** @param {'crate'|'light'|'heavy'} cover */
export const coverDamageFor = (cover, variant, tier, chainCount = 1) => (variant === 'mini'
  ? COVER[cover].mini : COVER[cover].tier[coverTierFor(tier, chainCount) - 1]);

const distXZ = (a, b) => len2(a.x - b.x, a.z - b.z);

/** Structural rules for showcase arenas. Never applied to 'graybox'. @returns {string[]} */
export function lintBattleArena(arena) {
  const R = ARENA_RULES;
  const errors = [];
  const need = (ok, text) => { if (!ok) errors.push(`${arena.id}: ${text}`); };
  const floors = arena.solids.filter((s) => s.kind === 'floor');
  const span = (k) => Math.max(...floors.map((s) => s.max[k])) - Math.min(...floors.map((s) => s.min[k]));
  const sides = [span('x'), span('z')].sort((a, b) => a - b);
  need(sides[0] >= R.minShortSide, `shorter side ${sides[0]} m is under ${R.minShortSide}`);
  need(sides[1] <= R.maxLongSide, `longer side ${sides[1]} m is over ${R.maxLongSide}`);

  const tops = floors.filter((s) => (s.max.x - s.min.x) * (s.max.z - s.min.z) >= R.minLevelArea)
    .map((s) => s.max.y).sort((a, b) => a - b);
  let levels = 0;
  let last = -Infinity;
  for (const y of tops) if (y - last >= R.minLevelStep - 1e-9) { levels += 1; last = y; }
  need(levels >= R.minLevels, `${levels} elevations, need ${R.minLevels}`);

  const { spawns, rivalSpawns } = arena;
  spawns.forEach((a, i) => spawns.slice(i + 1).forEach((b, j) => {
    need(distXZ(a, b) >= R.minSpawnDist, `spawns ${i} and ${i + 1 + j} are too close`);
  }));
  rivalSpawns.forEach((r, i) => need(spawns.every((s) => distXZ(r, s) >= R.minRivalDist), `rival spawn ${i} is too close`));
  const loose = [...arena.crates, ...arena.props];
  [...spawns, ...rivalSpawns].forEach((s, i) => {
    need(loose.every((o) => distXZ(o.pos, s) >= R.spawnClearance), `spawn ${i} is blocked by a crate or prop`);
    need(floors.some((f) => !f.destructible && Math.abs(f.max.y - s.y) < 1e-6
      && s.x >= f.min.x && s.x <= f.max.x && s.z >= f.min.z && s.z <= f.max.z), `spawn ${i} is not on a permanent floor`);
    need(len2(s.x, s.z) + 1 <= arena.ringStartRadius, `spawn ${i} starts outside the ring`);
  });

  need(arena.crates.length >= R.minCrates, `needs ${R.minCrates} crates`);
  need(arena.solids.filter((s) => s.coverClass === 'heavy').length >= R.minHeavy, 'needs heavy cover');
  need(arena.solids.filter((s) => s.kind === 'bridge' || s.kind === 'crumble').length >= R.minBridges, 'needs a collapsing route');
  need(arena.props.length >= R.minProps, `needs ${R.minProps} explosive props`);
  need(arena.killY <= Math.min(...tops) - R.minKillDepth, 'killY is too shallow');
  return errors;
}
```

`src/contracts/characters.js` exports `CHARACTER_REGISTRY`, keyed by `CharId`, each entry a valid `CharacterDef`. Stats, perks and weights are spec 07 §1.1–1.3, renamed to the shorter keys above. `CHARACTERS` is removed.

### 5.9 Events

| Change | Events |
|---|---|
| **Extended** | `bomb_placed` gains `variant`. `blast` gains `variant`, `shockwaveRadius` and `propId: 'uint?'`, and its `bombId` becomes `'uint?'`. `round_end` and `match_end` gain `winnerTeam: 'uint?'` |
| **New, bombs and bodies** | `bomb_launched {bombId, blastId, byId: pid?, pos, vel}` · `player_knocked {playerId, blastId, byId: pid?, vel}` |
| **New, cover** | `crate_cracked {crateId, pos}` · `cover_cracked {solidId, pos}` · `cover_shattered {solidId, pos, byId: pid?}` · `pillar_toppled {solidId, dir: Cardinal, pos, byId: pid?}` |
| **New, routes** | `bridge_warned {solidId, pos, ticks}` · `bridge_collapsed {solidId, pos, byId: pid?}` · `bridge_restored {solidId, pos}` |
| **New, props and debris** | `prop_primed {propId, kind, pos, ticks}` · `prop_detonated {propId, kind, pos, blastId, byId: pid?}` · `debris_hit {debrisId, pos, speed}` |
| **New, characters** | `perk_triggered {playerId, perkId, pos}` |
| **New, from `src/modes`** | `objective_progress {kind, progress, target}` · `stage_cleared {campaignId: str, stage, stars}` · `seat_changed {seat: uint, kind: SlotKind}` |

`byId` is the owner of the chain that caused it, which Demolition Rush needs for scoring. A pillar that breaks emits `pillar_toppled` or `cover_shattered`, never both. `solid_changed` still fires for every status change. Spec 09's `bomb_pushed_by_shockwave` is `bomb_launched`, and its `cover_cracked` matches this list.

### 5.10 Interfaces

| Interface | v2 change |
|---|---|
| `InputSource` | `sample()` returns four frames whose `pressed` holds **new presses only**. `handleEvents` is removed. New `pollDevices()` returns `{deviceId, intent}[]`, so a lobby knows *who* pressed a button |
| `InputTransport` (new) | `submit(tick, frames)`, `take(tick)` returning four frames or `null`, `status()` returning `NetStatus`, `dispose()` |
| `PressBuffer` (new) | `apply(frames)`, `consume(events)`, `reset()` |
| `AudioSystem` | New `setArena(arenaId)`, `playCue(name, data)` and `setNightMode(on)` |
| `UI` | New `setModel(partial)` for lobby, profile, campaign list and net status |
| `Match` | New `getResult()`, returning `MatchResult` or `null` |
| `FACTORIES` | New `createLocalTransport` and `createPressBuffer` in `src/net/index.js`. `createMatch` takes `{createSim, createBot, createBossBrain}` |

The graybox keyboard adapts to the new `InputSource` in CX1, using a small press buffer in `src/boot/`. J1 deletes both.

### 5.11 Boundary test additions

| Directory | May import |
|---|---|
| `src/campaigns` (new) | contracts, campaigns. Pure data, no DOM |
| `src/net` (new) | contracts, net. DOM and sockets only in `src/net/client/**` |
| `src/app` (new) | anything, like `src/main.js` |
| `src/modes` | also `src/campaigns` |

- `.aux` may appear only in `src/sim`, `src/contracts` and `tests/sim`.
- In `src/{contracts,sim,ai,arenas,campaigns,modes,net}`, outside `src/net/client`: no `Math.random`, wall clock or timers. No `Math.sin`, `cos`, `tan`, `atan`, `atan2`, `asin`, `acos`, `hypot`, `pow`, `exp`, `log` or `cbrt`, and no `**` operator.
- The import scanner also catches default-plus-named imports and template-literal dynamic imports (Should-Fix 3).
- Missing directories always pass.

### 5.12 Acceptance tests

1. `verify.sh` exits 0. Version is 2. Every spec string in every schema table resolves.
2. **Fixtures:** the graybox arena, an eight-slot `createInitialState`, a lobby, a profile, one campaign and one boss all validate. For each new schema, an unknown key and a missing key are rejected.
3. **Rules:** one failing case for each new rule in §5.4.
4. **Slots:** `createSlots(['human'])` returns eight slots with seven `off`. A state with four humans and four rivals validates.
5. **Ledges:** a body overlapping a box may move away or along it but not deeper. An ordinary wall still blocks. This is the MF-2 case as a contract rule.
6. **Topple:** `solidBoxAt` is correct in all four directions. A toppled pillar no longer hides a standing player from a blast at chest height, and a gone solid blocks nothing.
7. **Bombs:** across all fire-ups, character deltas and chain counts, a Mini stays at or below 2.4 m and below any Tier 2. Mesh, blast, shockwave, knockback and mass all rise from Mini to Tier 3.
8. **Cover:** the full §2.3 table, plus the chain bonus at count 5 and not at 4.
9. **Classic Stats:** `statsFor` is identical for all six characters and `perkFor` is `null`. Without it, all six differ.
10. **Arena lint:** a synthetic 32 × 30 m arena passes, and breaking each rule produces its own message. A 24 × 24 m arena is rejected.
11. **Packing:** `unpack(pack(f))` is a valid frame for 10,000 seeded frames, and packing twice gives the same number.
12. **Maths:** `sinTurns` is within 1e-8 of `Math.sin` over 10,000 angles (test code may use `Math.sin`). A stored hash of 1,000 outputs matches.
13. **Net:** each message type has a valid and an invalid case. A `lobby` message round-trips through JSON.
14. **Boundaries:** self-tests prove the scanner flags `.aux` in `src/render`, `Math.hypot` in `src/sim`, and a cross-lane default-plus-named import.
15. **Graybox:** all Wave 1 graybox tests still pass, with only fixture changes.

### 5.13 Pitfalls and prepared solutions

| Pitfall | Prepared solution |
|---|---|
| CX1 grows into gameplay work | Only shapes, constants, pure queries and tests. A new `src/` directory is an automatic reject |
| `characters.js`, `types.js` and `constants.js` import each other in a circle | `constants.js` and `dmath.js` import nothing. `types.js` imports those two. `characters.js` imports only `constants.js`. `battle-rules.js` and `net.js` sit on top |
| A worker "fixes" an Opus contract file to make a test pass | Contract files are protected for the worker. Mismatches are reported |
| Eight slots slow every hash and snapshot | Inactive slots are small and fixed. S1 measures the step time and hashes only every 60 ticks outside tests |
| Pinned v1 lists make tests fail in many places | `contracts.test.js` is in the allowed paths. Expected lists are updated in one commit |
| Schema review is skipped because "it is only types" | CX1 gets a separate Opus review of the exact SHA, checking §5.3–5.11 line by line |

**Tag:** `contracts-v2`, on the merge commit.

---

## 6. Wave 2 cards

Card format: **Delegation**, **Needs**, **Paths** (allowed), **Outcome**, **Opus pack**, **Genesis builds**, **Pitfalls → solutions**, **Tests**.

### Block 1 — A big place to walk around in

#### S1 `sim-core`
**Delegation:** Hybrid — Opus writes `collision.js` and `step.js`, where a small error means tunnelling or a wrong tick order that every S card inherits. Genesis writes the modules, stubs and tests, which is volume that would waste Claude headroom.

- **Needs:** CX1
- **Paths:** `src/sim/**`, `tests/sim/core/**`, `tests/sim/helpers/**`
- **Outcome:** `createSim` runs a headless round: up to eight bodies walk, climb, fall and ring out, and Tier 1 bombs explode, break crates and KO players.
- **Opus pack:** `src/sim/collision.js`, a swept move for any body with at most 8 substeps, using `blocksBody` and `groundHeightAt`. `src/sim/step.js`, the fixed tick order from spec 10 §2.1 with every system called in place.
- **Genesis builds:** `index.js`, `movement.js`, `bombs.js`, `blasts.js`, `ko.js`, `effective.js` (the one place that computes every number a perk, curse, assist, mutator or preset can change: speed, gravity, fuse, start tier, bridge warn tier and so on), and hook points for `beforeHurt`, `onThrow` and `onBlast`. Working no-op stubs in `src/sim/systems/` for `hold`, `bonk`, `shockwave`, `chains`, `pickups`, `curses`, `hazards`, `ring`, `cover`, `bridges`, `props`, `debris`, `perks`, `assist`, `mutators`, `presets`, `boss`. A 32 m synthetic arena in the test helpers.
- **Pitfalls → solutions:**
  - *Two later sim cards collide in `step.js`* → the order and all stubs exist from day one, and later cards never edit `step.js`.
  - *A body catches on platform edges* → `blocksBody` only. No other wall test is allowed.
  - *Bodies tunnel at 18 m/s* → the swept move, tested at top speed against a 0.3 m wall.
- **Tests:** 3,600 seeded ticks run twice give equal hashes. Climb and leave every side of a platform. No tunnelling. Blast hits at 0.99 radius and misses at 1.05. A pillar protects. Ring-out credit inside 180 ticks only. Average step under 1 ms with eight bodies.

#### R1 `render-core`
**Delegation:** Hybrid — Opus writes `camera.js`, because framing at three aspect ratios without pumping is real maths. Scene, themes, meshes and stub views are wide but simple, so Genesis builds them at no Claude cost.

- **Needs:** CX1
- **Paths:** `src/render/**`, `src/art/**`, `tests/render/core/**`, `tests/render/helpers/**`
- **Outcome:** any valid `ArenaDef` renders as a lit diorama, with placeholder actors, contact shadows and a camera that frames everyone on a 36 m arena.
- **Opus pack:** `src/render/camera.js`, which solves framing for a set of points at a fixed 50° pitch and any aspect ratio, with eased zoom, a dead band, and a slower zoom-in than zoom-out.
- **Genesis builds:** renderer index, scene, interpolation, arena meshes with 0.22 m edge trim, shadow decals, seven themes in `art/themes.js`, canvas textures with a no-DOM fallback, a fake WebGL renderer for tests. Stub views for `actors`, `bombs`, `blasts`, `destruction`, `hazards`, `pickups`, `ring` and `boss`.
- **Pitfalls → solutions:**
  - *The camera pumps in and out during fights* → dead band and asymmetric easing, tested by total zoom change over a recorded fight.
  - *Eight actors make the camera pull too far back* → it frames living humans, plus rivals and airborne bombs within 8 m of one. If no human is alive, it frames all living actors.
  - *Height steps look flat from above* → edge trim and darker side faces are part of the arena mesh.
- **Tests:** all living humans stay in the frustum when spread and when clustered, at 16:9, 4:3 and 9:16 on 36 × 28 m. New entities, removed entities and the 2 m snap rule. `prev` and `curr` are never mutated. Load and dispose returns GPU counts to zero.

#### W1 `arena-kit-mossgear`
**Delegation:** Hybrid — Opus writes `reach.js`, since a wrong reachability checker would pass broken arenas in W2, W3 and W4 too. The kit and Mossgear are data that Genesis can rework against that checker for free.

- **Needs:** CX1
- **Paths:** `src/arenas/**`, `tests/arenas/kit/**`, `tests/arenas/mossgear/**`, `tests/arenas/helpers/**`
- **Outcome:** a layout toolkit and a finished 32 × 32 m **Mossgear Terrace**: levels at 0, 1.5, 3.0 and 4.5 m, one bridge, one walkway, a conveyor ring, 3 barrels, 24 crates and 4 heavy pillars.
- **Opus pack:** `tests/arenas/helpers/reach.js`, a flood fill over walkable cells that handles ramps, bridges, step height, body radius and removed solids.
- **Genesis builds:** `kit.js` helpers (`terrace`, `ramp`, `bridge`, `pillar`, `crateRow`, `mirror`), `mossgear.js`, and `index.js` with `getArena` and `listArenas`. The other five arena files exist as `null` stubs that `listArenas` skips.
- **Pitfalls → solutions:**
  - *A layout looks fine as data but cannot be walked* → the reachability test runs with destructibles present and with all of them gone.
  - *One spawn is better than the others* → `mirror` builds symmetric layouts, and distance to centre may vary by at most 15%.
  - *Bridges have no headroom beneath* → the kit refuses a deck with less than 1.6 m below it, unless the space is marked closed.
- **Tests:** schema, `lintBattleArena`, both reachability passes, fairness, and no overlapping solids except where declared.

#### L1 `couch-input-local-transport`
**Delegation:** Hybrid — Opus writes the press buffer and local transport, because a mistake there fires actions twice once online delay exists. Keyboard, gamepad, touch and seat code is routine volume for Genesis.

- **Needs:** CX1
- **Paths:** `src/input/**`, `src/net/**`, `tests/input/**`, `tests/net/local/**`
- **Outcome:** two people on one keyboard and up to four gamepads each control their own seat, through the same transport boundary that online play will use.
- **Opus pack:** `src/net/press-buffer.js` and `src/net/local-transport.js`, both with tests.
- **Genesis builds:** keyboard halves as devices `kb:left` and `kb:right`, gamepads as `pad:0` to `pad:3`, radial dead zone 0.18, hot-plug, seat assignment saved to storage, menu polling with and without device id, a touch stick with buttons for one player, and stubs for `lockstep.js`, `room.js` and `src/net/client/`.
- **Pitfalls → solutions:**
  - *One keyboard misses keys when two people press many at once* → key groups are chosen to spread across the keyboard, a numpad layout is offered for the right half, and the README recommends gamepads for three or more. Software cannot fully fix this.
  - *A press between two ticks is lost* → devices collect presses until the next `sample()`.
  - *A gamepad changes index after reconnecting* → match on id plus index and ask the player to press a button if it is ambiguous.
  - *Focus loss leaves a key stuck* → blur and disconnect release everything.
- **Tests:** four fake pads and both keyboard halves drive the right seats together. A press survives exactly 6 ticks, and `consume` clears only its own bit. Local transport output equals pack-then-unpack of its input. The same presses at delays 0, 3 and 6 trigger the same number of actions.

#### J1 `join-walkabout`
**Delegation:** Hybrid — Opus writes `session.js`, the loop that must stall correctly and give equal hashes at 30, 60 and 144 fps. Genesis does the wiring, seats, overlay and integration tests.

- **Needs:** all of Block 1
- **Paths:** `src/main.js`, `src/app/**`, `index.html`, `README.md`, `tests/integration/**`, and deletion of the graybox sim, view and keyboard
- **Outcome:** up to four people walk around Mossgear on one screen, drop bombs and fall off edges.
- **Opus pack:** `src/app/session.js`, the loop from §2.4 with stalling, tested with a fake late transport.
- **Genesis builds:** wiring, press-to-join seats, a debug overlay with tick, step time and draw calls.
- **Pitfalls → solutions:** *lanes work alone but disagree on units or facing* → an integration test walks each seat in all four directions and checks world position. *Hitstop or a slow frame changes results* → the same input log at 30, 60 and 144 fps gives the same hash.
- **Tests:** as above, plus 3,600 ticks with no validation error.
- **Browser check:** four devices at once, every level reachable, camera comfortable, console clean.

### Block 2 — Bombs with weight

#### S2 `bomb-handling`
**Delegation:** Hybrid — Opus writes the `bonk.js` retargeting, where target choice, the cone test and the launch solution must be exact and deterministic. Grab, pump, throw, bounce and kick follow published numbers, so Genesis builds them and their many tests.

- **Needs:** S1
- **Paths:** `src/sim/bombs.js`, `src/sim/systems/{hold,bonk}.js`, `src/sim/effective.js`, `tests/sim/bombs/**`
- **Outcome:** grab, pump, throw, bounce, kick, bomb hop, air catch, remote detonation and head bonks work for Mini and Tiers 1–3, and each size flies and lands differently.
- **Opus pack:** `bonk.js` retargeting: who is chosen, the 60° cone by dot product, and the launch solution.
- **Genesis builds:** everything else.
- **Pitfalls → solutions:** *Mini and Mega feel the same* → tests compare measured distance, bounce height and settle time between sizes. *A grabbed bomb pushes its carrier* → carried bombs skip collision until thrown. *A thrown Mega starts inside a wall* → sweep from the carrier's centre to the release point first.
- **Tests:** tier changes at exactly 30 and 75 ticks, overcook at 120 more. On flat ground, throw distance is Mini > T1 > T2 > T3, first bounce height falls in the same order, and carry speeds match the table. All bonk rules in blueprint §3.4. A Mini bonk never costs a heart.

#### R2 `bomb-art-blast-vfx`
**Delegation:** Hybrid — Opus writes the three shaders, because headless tests cannot show a local worker that GLSL looks wrong. Meshes, pools, rings and hitstop are testable volume for Genesis.

- **Needs:** R1
- **Paths:** `src/art/bombs.js`, `src/art/vfx.js`, `src/art/shaders/**`, `src/render/views/{bombs,blasts}.js`, `src/render/hitstop.js`, `tests/render/bombs/**`
- **Outcome:** four bomb sizes you can tell apart by shape, glow and floor ring, and layered spherical blasts that scale with them.
- **Opus pack:** `src/art/shaders/{plasma,shockring,fresnel}.js`, GLSL for the fireball shell, the floor ring and the rim light.
- **Genesis builds:** meshes and pulse curves from spec 08 §4.1, pools from §4.4, the Tier 3 two-zone ring, chain tethers, scorch marks, shake and hitstop.
- **Pitfalls → solutions:** *A Mini vanishes at full zoom* → render-only minimum of 14 px. Rings are never scaled. *The ring lies about the blast* → rings use `blastRadius` from state and `radius` from the event, and tests check both. *A long chain freezes the page* → fixed pools, no new materials after warm-up. *Shader errors appear only on a real GPU* → listed in the J2 browser check on two machines.
- **Tests:** mesh sizes strictly increase. 200 blasts in one frame allocate nothing. Hitstop recovers after 50 ms. Reduced motion disables shake, hitstop and flashes but keeps every ring.

#### M1 `match-flow-lobby-logic`
**Delegation:** Genesis Local DeepSeek — Match phases, team wins and the lobby reducer are pure logic with table tests. Genesis can iterate until green for free, and an Opus pack would only repeat the specification.

- **Needs:** CX1
- **Paths:** `src/modes/**`, `tests/modes/flow/**`, `tests/modes/lobby/**`, `tests/modes/helpers/**`
- **Outcome:** a full match runs headless for free-for-all and teams, and a pure lobby reducer turns seats into a valid `MatchConfig`.
- **Opus pack:** none.
- **Genesis builds:** `match.js` with the phases from blueprint card 2C, `teams.js` for win rules, `lobby.js` with `reduceLobby(state, action)` and `toMatchConfig(state, seed)`, bot backfill of empty seats, an objective hook with `lastStanding`, and stubs for `campaign-run.js`, `objectives.js` and `profile.js`.
- **Pitfalls → solutions:** *A team wins with nobody alive* → one function, `decideRound`, covers every simultaneous KO case in a table test. *Joining in mid-round breaks replays* → a new seat replaces its bot only at the next round start, announced by `seat_changed`. *Two people pick the same character* → allowed, with a colour variant and seat number to tell them apart.
- **Tests:** every phase change, best of 1–5, 2v2 and 3v1 wins, draws, bots filling 0–3 seats, invalid lobby actions leaving the state unchanged, and a valid `MatchView` on every tick.

#### U1 `menus-hud`
**Delegation:** Genesis Local DeepSeek — Menus and HUD are many simple screens with little hidden risk. A fake DOM and intent-only navigation tests give Genesis clear feedback, and any restyling later is free.

- **Needs:** CX1
- **Paths:** `src/ui/**`, `tests/ui/core/**`, `tests/ui/helpers/**`
- **Outcome:** title, mode select, a simple lobby, HUD, pause, results and options, all usable by keyboard, gamepad or touch.
- **Opus pack:** none.
- **Genesis builds:** screen router, rounded-pill styles, the HUD (hearts, wins, power-ups, timer, carried bomb size), a fake DOM for tests, and stubs for `setup-panel`, `campaign` and `online`.
- **Pitfalls → solutions:** *The HUD is unreadable when the camera pulls back* → sizes use `clamp()` against the viewport and never depend on the camera. *Any player can steal menu focus* → menus accept everyone, but seat panels accept only their own device. *HUD updates create garbage* → nodes are created once and then updated.
- **Tests:** every screen can be reached and left using intents alone. 600 HUD updates add no nodes. `start` emits a valid `MatchConfig`. Text comes from `TITLE` and contracts.

#### J2 `join-couch-battle`
**Delegation:** Genesis Local DeepSeek — This joins finished lanes on the loop that J1 already proved. Opus reviews it as it does every J card, and shader problems are caught by the two-GPU browser check rather than by a costlier author.

- **Needs:** all of Block 2
- **Paths:** same as J1
- **Outcome:** two to four people play complete rounds with all four bomb sizes, from the title screen to the results.
- **Opus pack:** none.
- **Genesis builds:** wiring of menus, match and render, plus a debug key that gives any bomb size.
- **Pitfalls → solutions:** *Rounds stall because the ring does not exist yet* → a temporary time limit ends the round as a draw, removed in J3. *Pausing drops a press* → pause resets the press buffer.
- **Tests:** a scripted two-player match runs from lobby to results with zero invalid events.
- **Browser check:** all sizes distinct at full zoom, shaders work on two different GPUs, 60 fps.

### Block 3 — Shockwaves, pressure and bots

#### S3 `shockwave-chains`
**Delegation:** Hybrid — Opus writes `shockwave.js`, which is the feel of the game, its main tunnelling risk and part of the critical path. Chain joining, scoring, the blast queue and the tests have exact rules, so Genesis builds them.

- **Needs:** S2
- **Paths:** `src/sim/blasts.js`, `src/sim/systems/{shockwave,chains}.js`, `tests/sim/shockwave/**`
- **Outcome:** blasts shove players and throw unexploded bombs, bombs set each other off, and chains build to Overcharge.
- **Opus pack:** `shockwave.js`, covering falloff, occlusion, mass, the speed cap and who gets credit. This is the feel of the game and the main tunnelling risk.
- **Genesis builds:** chain joining, scoring, Overcharge, the 32-blast queue and tests.
- **The rule:** inside the blast radius and in the open, a bomb **joins the chain** 5 ticks later. In the ring outside it, the bomb is **launched** and keeps its fuse. Behind cover it does neither, but still gets 35% of the push. Carried bombs stay put, and the carrier is pushed.
- **Pitfalls → solutions:** *Two blasts push a player through a wall* → swept movement and the 18 m/s cap, tested 0.1 m from a wall. *A launched bomb loops forever between blasts* → fuses keep running, so every bomb still ends on time. *Chains recurse* → a queue in id order, and overflow waits one tick.
- **Tests:** a bomb at 0.8 radius chains, and one at 1.2 launches without exploding. For the same target and relative distance, displacement rises from Mini to T3, and a Mini target flies farther than a T3 target. Five bombs give the exact multipliers. Forty bombs all explode with at most 32 blasts active.

#### S4 `round-pressure`
**Delegation:** Genesis Local DeepSeek — Pickups, curses, hazards and the ring are many small effects with written numbers and one test each. That suits free local iteration, and it leaves Claude for S3, which runs in the same block.

- **Needs:** S2
- **Paths:** `src/sim/systems/{pickups,curses,hazards,ring}.js`, `src/sim/effective.js`, `tests/sim/pressure/**`
- **Outcome:** crates drop power-ups, curses spread by touch, arena hazards work, and the shrinking ring ends every round.
- **Opus pack:** none.
- **Genesis builds:** all of it, from blueprint §3.1 and §3.6 and spec 07 §4.3, plus `miniPack`, which makes the next five bombs Minis.
- **Pitfalls → solutions:** *Hazards and movement fight over velocity* → hazards add to velocity and never set position. *Tide and gust timing drifts* → derived from `tick % periodTicks`, never from counters. *The ring looks unfair on a 36 m arena* → the start radius covers all spawns, and its edge moves slower than any character walks.
- **Tests:** ring radius per step matches the linear plan. Damage timing is 90 then 60 ticks. The round is decided within 900 ticks of the clock reaching zero. One effect test per pickup, curse and hazard, each with a clean removal.

#### W2 `tidelock-cinderkettle`
**Delegation:** Genesis Local DeepSeek — Both arenas are layout data built with the W1 kit. The lint and the Opus-written `reach.js` tell Genesis exactly what is wrong, so layout rework costs no Claude time.

- **Needs:** W1
- **Paths:** `src/arenas/{tidelock,cinderkettle}.js`, `tests/arenas/tidelock/**`, `tests/arenas/cinderkettle/**`
- **Outcome:** two more showcase arenas. **Tidelock** is 34 × 30 m with levels at 0, 1.5 and 3.0 m, three canal bridges, a tide, bounce pads, 3 crystals and 2 mines. **Cinderkettle** is 36 × 28 m with levels at 0, 1.5 and 3.0 m over a lava pit, two crossing bridges, steam gusts, 4 barrels and 8 bulkheads.
- **Opus pack:** none.
- **Genesis builds:** both layouts with the kit, using the crate and cover counts in spec 07 §2.5. Its `standard` pieces are banded crates.
- **Pitfalls → solutions:** *Losing the bridges splits the arena* → a permanent edge route always joins all spawns, slower than the bridges. *Tide covers a spawn* → tide volumes may not overlap spawns or the only route. *Crossing bridges block each other's headroom* → cross at different heights.
- **Tests:** same suite as W1, plus reachability during high tide.

#### B1 `bot-basics`
**Delegation:** Hybrid — Opus writes `nav.js` and `danger.js`, where layers under bridges, speed and determinism all have to hold together. Genesis writes A*, choice order and difficulty, and runs the 200 seeded escape cases locally.

- **Needs:** S1, W1
- **Paths:** `src/ai/**`, `tests/ai/core/**`, `tests/ai/helpers/**`
- **Outcome:** bots that walk a multi-level arena, dodge blasts, break crates and attack, at three difficulties.
- **Opus pack:** `src/ai/nav.js`, a layered 0.5 m walk grid with links for ramps, bridges and drops. `src/ai/danger.js`, the earliest deadly tick for each cell.
- **Genesis builds:** A* over the grid, the choice order (survive, escape ring, grab pickup, attack, break crates, roam), difficulty limits, and stubs for `tactics.js`, `personality.js` and `boss/`.
- **Pitfalls → solutions:** *Danger maps are too slow on a 36 m arena* → `liveSolidBoxes` is cached and rebuilt only after a solid changes. Danger updates only near active threats, and bots think on alternating ticks. *Bots under and over a bridge are confused* → cells are keyed by position and layer. *Bots break lockstep* → same seed and state give the same output, tested across two instances.
- **Tests:** at least 95% escape in 200 seeded escapable cases on Normal and Hard. Four Hard bots average under 2 ms per tick together. State is never mutated. Every frame is a valid `InputFrame`.

#### J3 `join-bots-and-ring`
**Delegation:** Genesis Local DeepSeek — The code is small and the work is mostly soak matches and seeded duels, which local compute runs for free. Bugs go back to B1 or the S cards, so there is no core for Opus to write here.

- **Needs:** all of Block 3
- **Paths:** same as J1
- **Outcome:** one to four people play with bots in every empty seat on three arenas, and every round ends.
- **Opus pack:** none.
- **Genesis builds:** arena select, bot fill and removal of the temporary time limit.
- **Pitfalls → solutions:** *Bots tested on a fake sim fail on the real one* → the soak below is the acceptance test. Bugs go back to B1 or S cards and are not patched here.
- **Tests:** 12 bot-only matches across three arenas with no invalid state, all ending. Hard beats Easy in at least 65% of 40 seeded duels.
- **Browser check:** throw a Mega next to loose bombs and see them fly. Watch a full Sudden Death.

### Block 4 — The arena falls apart

#### S5 `destruction`
**Delegation:** Hybrid — Opus writes the toppling in `cover.js`: direction, landing box and ledge cases, where a mistake traps players or disagrees with the art. Cover damage, bridges, props and debris follow written rules and suit Genesis.

- **Needs:** S3, S4
- **Paths:** `src/sim/systems/{cover,bridges,props,debris}.js`, `tests/sim/destruction/**`
- **Outcome:** cover cracks and shatters by bomb size, pillars topple away from the blast, bridges warn and collapse, props chain with bombs, and debris flies and shoves.
- **Opus pack:** `cover.js` toppling: the direction, the landing box, and what happens at a ledge.
- **Genesis builds:** cover damage, bridge timers, all three props, debris with its cap and recycling, bridge restoring for campaigns.
- **Topple rule:** a pillar falls along the axis pointing away from the blast. For 30 ticks it is `warning` with a direction set. Then it lies as a 0.6 m barrier, or becomes `gone` with three stone chunks if its landing centre is over a void.
- **Pitfalls → solutions:** *A pillar lands on a player* → the landing shoves them out along the short side and stuns for 20 ticks. `blocksBody` guarantees they can move. *Debris starts endless reactions* → debris can light a barrel only above 4 m/s, and each piece only once. *One blast hits the same pillar twice* → a per-blast record in `aux`. *Debris count explodes* → cap 48, oldest removed first.
- **Tests:** every cell of the §2.3 cover table. Topple in four directions, onto floor and over a void. Warnings last exactly 120 and 30 ticks. Barrel → bomb → bridge as one chain with one `chainId`. Twenty blasts in a crowded arena stay within every cap.

#### R3 `destruction-visuals`
**Delegation:** Hybrid — Opus writes `fracture.js`, because seeded, bevelled shards with shared geometry are easy to get subtly wrong. The crack, warning, pickup, hazard and ring visuals are a large volume of state-driven views for Genesis.

- **Needs:** R2
- **Paths:** `src/art/{props,cover,debris}.js`, `src/render/views/{destruction,hazards,pickups,ring}.js`, `tests/render/destruction/**`
- **Outcome:** intact, cracked, warning, toppled and gone each look different at a glance, without relying on colour.
- **Opus pack:** `src/art/fracture.js`, a script that splits a box into 4–8 bevelled shards from a seed, at load time and with shared geometry.
- **Genesis builds:** crack overlays, warning shake and chevrons, the topple animation, falling planks, prop meshes, pickup and hazard visuals, the ring wall.
- **Pitfalls → solutions:** *The animation and the collision disagree* → the topple pose is computed from `toppleDir` and `ticks`, with no separate timer. *A warning is missed in the chaos* → movement, outline and pattern change together. *Late joiners or snaps miss an event* → looks are derived from state, and events add only one-off effects.
- **Tests:** each state builds a distinct mesh or material set. Views rebuilt from state alone match views that saw the events. At most 48 debris meshes after five rounds.

#### W3 `nullspire-setpieces`
**Delegation:** Genesis Local DeepSeek — Set pieces are found by trying positions until a scripted test passes, which is what free local retries are good for. The existing arena suites protect the three finished layouts from regressions.

- **Needs:** W2
- **Paths:** `src/arenas/{nullspire,mossgear,tidelock,cinderkettle}.js`, `tests/arenas/nullspire/**`, `tests/arenas/setpieces/**`
- **Outcome:** **Nullspire** is 32 × 32 m with levels at 0, 1.5, 3.0 and 4.5 m, two rim walkways, rim gusts, 2 mines and 2 crystals. All four arenas get deliberate set pieces: a pillar that can bridge a gap when toppled, a barrel line that leads to a bridge, and a heavy wall guarding good loot.
- **Opus pack:** none.
- **Genesis builds:** the layout and a set-piece pass on the other three.
- **Pitfalls → solutions:** *Set pieces decorate but never trigger* → each has a scripted test: "one Tier 3 here causes that". *A chain wipes a spawn on the first tick* → no prop blast may reach a spawn.
- **Tests:** W1's suite on all four, plus at least two set-piece tests per arena, run on the real sim.

#### A1 `audio-engine-sfx`
**Delegation:** Hybrid — Opus writes `voices.js` and `blast.js`, where voice stealing, clean release and layered timing are hard to debug by test alone. Every recipe and event mapping is table-driven volume from spec 09, so Genesis does it.

- **Needs:** CX1
- **Paths:** `src/audio/**`, `tests/audio/core/**`, `tests/audio/helpers/**`
- **Outcome:** every sim event has a sound that scales with bomb size and distance, within fixed voice limits, and it never crashes without audio.
- **Opus pack:** `src/audio/voices.js` with the 24-voice priority pool, 4-voice fuse pool and clean release. `src/audio/blast.js`, the three-layer blast.
- **Genesis builds:** the mix graph, spatial maths, every recipe table in spec 09 §2 and §3, the event map, the null backend, and stubs for music.
- **Pitfalls → solutions:** *The spec tells audio to read `aux`* → use `BombState.variant`, `blast.variant` and `setArena`. *A long chain turns to mud* → sub decay shortens per link and music ducks. *Voices leak* → a node-count test over 60 simulated seconds. *Sound is blocked until a gesture* → unlock on any key, pointer or gamepad press.
- **Tests:** each `EVENT_TYPES` entry has a sound or is on the silent list. 500 events in a tick stay within 24 voices. Mini to Mega loudness and depth rise in order. Pitch climbs one semitone per link and stops at 12.

#### J4 `join-reactive-battle`
**Delegation:** Genesis Local DeepSeek — Audio wiring, options and the replay recorder are plain code over interfaces that already exist. The final-hash test proves the recorder, and the 16-match soak belongs on free local compute.

- **Needs:** all of Block 4
- **Paths:** same as J1
- **Outcome:** full Battle on four large arenas that visibly break apart, with sound.
- **Opus pack:** none.
- **Genesis builds:** audio wiring, options for volume and reduced motion, and a replay recorder that saves seed, config and input log.
- **Pitfalls → solutions:** *Frame rate drops when a lot breaks at once* → the overlay records the worst frame, and the check uses a scripted "break everything" replay.
- **Tests:** 16 bot matches over four arenas with every cap respected. A saved replay reproduces its final hash. No arena ever leaves a living player with nowhere to stand before the ring closes.
- **Browser check:** topple a pillar, drop a bridge with someone on it, light a barrel line. 60 fps on a mid-range laptop.

### Block 5 — Characters and the family couch

#### S6 `stats-perks-assists`
**Delegation:** Genesis Local DeepSeek — Each perk and assist is a small rule with written numbers, and the hooks exist since S1. The Classic Stats equality test catches leaks precisely, so Genesis builds it, with the §4.3 escalation held strictly because this is on the critical path.

- **Needs:** S5
- **Paths:** `src/sim/systems/{perks,assist,hold}.js`, `src/sim/effective.js`, `tests/sim/characters/**`
- **Outcome:** six characters play differently by default, Classic Stats makes them equal, and four assist levels let mixed-skill families share a match.
- **Opus pack:** none.
- **Genesis builds:** stat application in `effective.js`, six perks from spec 07 §1.2, and the `ASSIST` table.
- **Assist levels:** `handicap` for strong players, `off`, `light`, and `full` for young players: up to three hearts, wide aim help, no damage from their own bombs, and no walking off edges.
- **Pitfalls → solutions:** *Classic Stats misses one perk* → a test runs all six characters through the same input script and demands equal results. *Hearts exceed the cap* → assists add hearts up to `PLAYER.maxHearts`, even for Fenn. *Ledge guard makes someone unbeatable* → it stops walking off, not being blasted off. *Bots treat Lodestone pulls as thrown bombs* → pulled bombs keep phase `sliding`.
- **Tests:** a trigger and a non-trigger case for each perk. Classic equality. Each assist field. A `full` player can still be ringed out by knockback.

#### R4 `six-characters`
**Delegation:** Hybrid — Opus writes `rig.js`, because the pivots and motion curves decide how all six characters move. The builders, tells, rings and palettes are repeated volume for Genesis, and the famous-shape check stays with a person at J5.

- **Needs:** R3
- **Paths:** `src/art/characters/**`, `src/render/views/actors.js`, `tests/render/characters/**`
- **Outcome:** Tuggs, Pipla, Mox, Dob, Fenn and Gildy are recognisable by outline alone at 40 px, with lively procedural animation.
- **Opus pack:** `src/art/characters/rig.js`, the pivot hierarchy from spec 08 §1.3 and the squash, lean and wobble curves.
- **Genesis builds:** six character builders, state tells, perk-ready indicators, seat numbers and ground rings, two palettes each.
- **Pitfalls → solutions:** *A shape drifts towards a famous design* → the ban list in blueprint §2.1, a test, and a human look at J5. *Eight actors look alike* → seat ring and number, with rivals in a plain style. *Fenn is too thin to see* → the ring marks the true body radius.
- **Tests:** no two height-to-width ratios within 10%. No spherical heads. Every action poses without non-finite values. Under 2,200 triangles each.

#### U2 `dropin-lobby-family`
**Delegation:** Genesis Local DeepSeek — M1 already holds the lobby rules, so this is seat cards, prompts and panels over a tested reducer. There are many cases but each is simple, which favours free local work.

- **Needs:** U1, M1
- **Paths:** `src/ui/{lobby,setup-panel,results}/**`, `tests/ui/lobby/**`
- **Outcome:** press a button to join, pick a character, team and assist level, see bots fill the rest, and start. One switch turns on Classic Stats.
- **Opus pack:** none.
- **Genesis builds:** four seat cards showing device and character stats, team colours with patterns, FFA, teams and co-op, bot fill and difficulty, preset and chaos selection, controller-lost and rejoin prompts, awards on the results screen.
- **Pitfalls → solutions:** *A child joins two seats* → one device holds one seat. *Someone leaves with the lobby stuck on "not ready"* → a device missing for 10 seconds frees its seat to a bot. *Assist feels like a label for the weak* → neutral wording, and a small icon on results only.
- **Tests:** join, leave and rejoin with six fake devices. Every lobby action is reachable by gamepad and by keyboard alone. The resulting `MatchConfig` is valid for all combinations of 1–4 humans and three team modes.

#### B2 `bot-tactics`
**Delegation:** Hybrid — Opus writes the `tactics.js` scoring, because predicting a launch or a bridge drop is a modelling problem that trial and error handles badly. Personality weights, team awareness, danger additions and seeded setups are volume for Genesis.

- **Needs:** B1, S5
- **Paths:** `src/ai/{tactics,personality}.js`, `src/ai/danger.js`, `tests/ai/tactics/**`
- **Outcome:** bots use shockwaves, bonks, props and bridges on purpose, and each character has a personality.
- **Opus pack:** `tactics.js` scoring for "launch that bomb at them" and "drop that bridge", using `knockbackSpeedAt` to predict outcomes.
- **Genesis builds:** personality weights, prop and bridge danger, team awareness, route changes after collapses.
- **Pitfalls → solutions:** *Bots blow up teammates* → predicted friendly hits subtract from the score. *Hard bots are no fun* → aim error and reaction delay stay even when the plan is perfect. *Bots stand on a warned bridge* → a warned deck is deadly from its collapse tick.
- **Tests:** seeded setups where the right move is a ring-out, a bonk or a barrel. Bots leave a warned bridge in at least 95% of cases. Still under 2 ms for four Hard bots.

#### J5 `join-layer-1-complete`
**Delegation:** Genesis Local DeepSeek — Wiring, placeholders and the playtest export are simple, and the 200-match report is pure local compute. The real gate is the playtest with people, which neither model can replace.

- **Needs:** all of Block 5
- **Paths:** same as J1
- **Outcome:** **multiplayer Layer 1 is done.** Four people with mixed devices drop in, choose teams or free-for-all, set assists, and play with bots on four arenas.
- **Opus pack:** none.
- **Genesis builds:** wiring, unlock placeholders for Fenn and Gildy, and a playtest log export with KO causes, round length and character win rates.
- **Pitfalls → solutions:** *Balance is judged by opinion* → a 200-match bot report by character goes to CX2 with the playtest notes.
- **Tests:** four seats from four fake devices through a complete 2v2. Classic Stats on and off. Drop-in between rounds.
- **Browser check:** a real session with 3–4 people, one of them on `full` assist. Tag `wave2-complete`.

#### CX2 `balance-pass-1` (serial)
**Delegation:** Opus 5.6 Direct — Changed call: Opus also makes the edits and updates the expected numbers, which overrides the "Genesis builds" line below. The work is a small set of numbers in two contract files plus their expectations, so a handoff costs more than the edit and invites tuning by trial. A separate Opus session still reviews it.

- **Needs:** J5 and its playtest notes
- **Paths:** `src/contracts/{constants,characters}.js`, `tests/contracts/**`, `tests/sim/**`
- **Outcome:** tuned numbers for knockback, bombs, perks and assists. Shapes and `CONTRACT_VERSION` do not change.
- **Opus pack:** the proposed values with reasons, from the 200-match report.
- **Genesis builds:** the edits and updated expectations.
- **Pitfalls → solutions:** *Tuning breaks a rule* → every ordering test stays, and only exact expected numbers may change. *Endless tweaking* → one pass here, one in CX3.
- **Tests:** the full suite. In 200 bot matches at equal difficulty, no character wins under 15% or over 35% of four-way matches it plays.

---

## 7. Wave 3 cards

### Block 6 — Campaign engine

#### S7 `boss-runtime`
**Delegation:** Genesis Local DeepSeek — The phase machine, exposure rules and triggers are already specified, and they live in one sim file. Yes-or-no tests suit Genesis, with the §4.3 escalation held strictly because B3 waits on it.

- **Needs:** S6
- **Paths:** `src/sim/systems/boss.js`, `tests/sim/boss/**`
- **Outcome:** the sim runs any `BossDef`: movement, telegraphed attacks, exposure rules, three stages and arena triggers.
- **Opus pack:** none.
- **Genesis builds:** the phase machine from blueprint §2.4 and spec 07 §4.5, both exposure rules, and the three `StageAction`s.
- **Pitfalls → solutions:** *One big blast skips a stage* → damage stops at each stage threshold. *Nothing left on the arena can expose the boss* → pumping always works, so Tier 2 and 3 are always available. *A boss stands on a collapsed bridge* → bosses move only on permanent floors.
- **Tests:** Tier 1 cannot expose Overwick, and Tier 2 can. Grandwick's last stage needs Tier 3. Kilnmaw opens only after its own slam. Each stage fires its trigger once.

#### S8 `mutators-presets`
**Delegation:** Genesis Local DeepSeek — Sixteen small rules plus every preset and mutator pair is pure volume. `effective.js` already makes clean removal the default, so free local runs matter more than Claude precision.

- **Needs:** S6
- **Paths:** `src/sim/systems/{mutators,presets}.js`, `src/sim/effective.js`, `tests/sim/mutators/**`
- **Outcome:** eight timed chaos events and eight match presets, all removable without trace.
- **Opus pack:** none.
- **Genesis builds:** the shuffled bag and warnings from blueprint §3.5, and presets from spec 07 §4.4.
- **Pitfalls → solutions:** *A mutator leaves something changed* → values are computed fresh each tick in `effective.js`, and nothing is stored. *Combinations explode* → every preset × mutator pair runs a 600-tick smoke test. *Magnet Mayhem and Lodestone add up* → acceleration on a bomb is capped.
- **Tests:** exact effect and clean removal for each. Warnings come 120 ticks ahead. No repeats within a bag. Chaos 0 never fires.

#### C1 `campaign-engine-fuse-gauntlet`
**Delegation:** Hybrid — Opus writes `profile.js`, because a migration mistake destroys player progress and is hard to undo after release. The registry, objectives, twists, boss data and crew-size tests are broad, specified work for Genesis.

- **Needs:** M1, B1
- **Paths:** `src/campaigns/**`, `src/modes/{campaign-run,objectives,profile}.js`, `tests/campaigns/engine/**`, `tests/modes/campaign/**`
- **Outcome:** a campaign is a data file. The engine runs stages, objectives, twists, medals, stars, unlocks and saves for a crew of 1–4. **The Fuse Gauntlet** is the first file.
- **Opus pack:** `profile.js`, covering safe loading, versioned migration and a pure `applyResult`.
- **Genesis builds:** `campaignRegistry` in `src/campaigns/index.js`, `bosses.js` with all three `BossDef`s, `fuse-gauntlet.js`, stubs for the other two campaigns, all four objectives, and the three twists.
- **Pitfalls → solutions:** *Adding a campaign means changing code* → a test registers a made-up campaign and plays it through with bots. *A corrupt save crashes the game* → fall back to defaults and keep the bad text under a backup key. *Four friends steamroll stage 1* → `rivals` is set per crew size, and boss HP grows by `coopHpScale` per extra player. *A KO'd friend sits out too long* → co-op players return at the next stage, and stages target 2–4 minutes.
- **Tests:** every campaign passes the schema and refers only to real arenas, bosses and unlock keys. Each medal has a passing and a failing case. `applyResult` never mutates. Each twist carries over exactly what §8 says. Runs for crews of 1, 2, 3 and 4.

#### U3 `campaign-screens`
**Delegation:** Genesis Local DeepSeek — These are data-driven screens that receive everything through `setModel` and are tested with fixture campaigns. It is the same kind of work as U1 and U2, so it stays local.

- **Needs:** U2
- **Paths:** `src/ui/campaign/**`, `src/ui/hud/objective.js`, `tests/ui/campaign/**`
- **Outcome:** choose a campaign, see its stage path, stars and rewards, and follow objectives and boss health on the HUD.
- **Opus pack:** none.
- **Genesis builds:** campaign select with locked and unlocked states, the stage path, objective pills, boss bar, stage-clear and unlock screens.
- **Pitfalls → solutions:** *The UI imports campaign files* → the list arrives through `setModel`. *A long run is lost by quitting* → progress saves after each stage, and the screen offers "continue".
- **Tests:** screens render from fixture campaigns with 3, 4 and 8 stages. Locked entries cannot start. Unlocks show once.

#### J6 `join-campaign-start`
**Delegation:** Genesis Local DeepSeek — The risky save code is already an Opus file from C1, so this is wiring plus bot-played stages. Local compute runs the crews for free, and Opus reviews the join.

- **Needs:** all of Block 6
- **Paths:** same as J1
- **Outcome:** stages 1–3 of The Fuse Gauntlet, solo or co-op, with saved stars. Mutators and presets work in Battle.
- **Opus pack:** none.
- **Genesis builds:** profile loading, campaign wiring, Fenn's real unlock.
- **Pitfalls → solutions:** *The boss stage is reachable but has no brain yet* → stage 4 shows "coming soon" until J7.
- **Tests:** bot-played stages 1–3 for crews of 1 and 4. Save, reload and continue.
- **Browser check:** finish stage 1 with two people. Reload and see the stars.

### Block 7 — Bosses, bonus arenas, music

#### B3 `boss-brains`
**Delegation:** Genesis Local DeepSeek — The hard parts of navigation, danger and tactics are already Opus-written, so the brains are rules over `BossDef` data. Reaching the 60–90% win band takes many seeded fights, which favours free local compute, with the §4.3 escalation held strictly on the critical path.

- **Needs:** B2, S7, C1
- **Paths:** `src/ai/boss/**`, `src/ai/tactics.js`, `tests/ai/boss/**`
- **Outcome:** Overwick, Kilnmaw and Grandwick each fight in their own way, and co-op bots know how to beat them.
- **Opus pack:** none.
- **Genesis builds:** three brains that choose targets, spacing and attacks from `BossDef`, plus the "expose, then hit" goal for bots.
- **Pitfalls → solutions:** *The boss hunts one child* → target choice rotates and never picks the same player three times running. *Attacks are unavoidable* → a test proves a walking player can leave every telegraph at base speed.
- **Tests:** valid commands only, attacks limited by stage, no attack while exposed, the gap respected. A crew of four Normal bots beats each boss in 60–90% of 40 seeded tries.

#### R5 `boss-art-bonus-themes`
**Delegation:** Hybrid — Opus writes the Blender export script, a specialist job that the game's own tests do not check. Genesis builds the boss rigs, decals and backdrops, which carry the real outcome and do not depend on the script.

- **Needs:** R3, R4
- **Paths:** `src/art/bosses/**`, `src/art/themes.js`, `src/art/backdrops/**`, `src/render/views/boss.js`, `tests/render/boss/**`
- **Outcome:** three bosses with clear weak points and melt or damage stages, and finished looks for Wickwell and Clockloft.
- **Opus pack:** `tools/blender/export_fr_assets.py`, an optional script that builds `.glb` files with the spec 08 pivot names. The game never needs its output.
- **Genesis builds:** procedural boss rigs, telegraph decals, backdrops.
- **Paths note:** `tools/blender/**` is allowed on this card for the pack only.
- **Pitfalls → solutions:** *The weak point is hidden from the fixed camera* → Kilnmaw's grate also lights a beam visible from any side. *Kilnmaw blends into its foundry* → a cool rim light and floor outline. *`.glb` loading adds a dependency* → meshes stay procedural in this plan.
- **Tests:** three stages per boss build with distinct outlines. The exposed look differs in shape as well as colour. Telegraph decals match the attack radius in `BossDef`.

#### W4 `wickwell-clockloft`
**Delegation:** Genesis Local DeepSeek — This repeats the W2 and W3 pattern with the same kit, lint and set-piece tests. Tight spawn spacing on 30 m is a matter of retries, which cost nothing locally.

- **Needs:** W3
- **Paths:** `src/arenas/{wickwell,clockloft}.js`, `tests/arenas/wickwell/**`, `tests/arenas/clockloft/**`
- **Outcome:** **Wickwell Yard**, 30 × 30 m at 0, 1.5 and 3.0 m with four rope bridges, barrels and mines. **Clockloft Belfry**, 32 × 32 m at 0, 1.5 and 3.0 m with conveyor gear decks, two collapsing bridges and 4 crystals.
- **Opus pack:** none.
- **Genesis builds:** both layouts with set pieces.
- **Pitfalls → solutions:** *Rotating bridges need new physics* → gear decks are fixed floors with conveyor hazards, and only the art turns. *Eighteen-metre spawns are tight on 30 m* → corners first, then build inwards. *Rival spawns crowd the crew* → the lint requires 8 m.
- **Tests:** the W1 and W3 suites.

#### A2 `music`
**Delegation:** Hybrid — Opus writes `scheduler.js`, because look-ahead timing and recovery after a sleeping tab fail in ways that are hard to reproduce. Patterns, instruments, layers and stings are volume for Genesis, and a person judges the tunes at J7.

- **Needs:** A1
- **Paths:** `src/audio/music/**`, `src/audio/bosses.js`, `tests/audio/music/**`
- **Outcome:** original music for the menu, each arena, Sudden Death and each boss, building with the action.
- **Opus pack:** `src/audio/music/scheduler.js`, the look-ahead clock, bar-line changes and catch-up after a sleeping tab.
- **Genesis builds:** patterns and instruments from spec 09 §1, new themes for Wickwell, Clockloft, Kilnmaw and Grandwick, layer changes, stings.
- **Pitfalls → solutions:** *All missed notes play at once after a tab switch* → skip to the current bar. *Layers flicker* → hold times from spec 09 §1.3. *A tune echoes a famous one* → all motifs are listed in one file for a human listen at J7.
- **Tests:** changes land only on bar lines. Every state and arena has a pattern. Ten simulated minutes leave no extra nodes.

#### J7 `join-fuse-gauntlet`
**Delegation:** Genesis Local DeepSeek — The hard parts arrive finished from Block 7, leaving wiring, one unlock and music states. The effort is bot campaigns and soaks, which run locally at no cost.

- **Needs:** all of Block 7
- **Paths:** same as J1
- **Outcome:** **The Fuse Gauntlet is complete**, from Mossgear to Overwick, solo or with up to four people. Six arenas in Battle.
- **Opus pack:** none.
- **Genesis builds:** wiring, Gildy's real unlock, music states.
- **Pitfalls → solutions:** *A win on the last tick is lost* → the result is read once, after `matchEnd`.
- **Tests:** a bot crew finishes the campaign for sizes 1–4. All six arenas soak clean.
- **Browser check:** beat Overwick with two people. Listen to each theme.

### Block 8 — Two more campaigns, and the online core

#### C2 `demolition-rush`
**Delegation:** Genesis Local DeepSeek — The campaign is one data file on the C1 engine, checked by schema and by repeated bot runs. Genesis can search for the clear-rate bands for free, and CX3 gives Opus the final say on balance.

- **Needs:** C1, W4
- **Paths:** `src/campaigns/demolition-rush.js`, `tests/campaigns/demolition-rush/**`
- **Outcome:** the second campaign, about breaking things against the clock, ending with Kilnmaw. Data in §8.
- **Opus pack:** none.
- **Genesis builds:** the file and its tests.
- **Pitfalls → solutions:** *The target needs more rubble than exists* → targets stay at or below 70% of the arena's structure points. *A crew hides until the clock runs out* → rivals start breaking cover too, which takes points away.
- **Tests:** targets reachable. A Normal bot crew clears stage 1 in at least 70% of 40 tries and stage 3 in at least 30%.

#### C3 `grandwicks-clockloft`
**Delegation:** Genesis Local DeepSeek — This is also one data file, since C1 already implements One Wick. The carry-over cases can be listed and the 20–60% band needs many bot runs, so free local compute fits.

- **Needs:** C1, W4
- **Paths:** `src/campaigns/grandwicks-clockloft.js`, `tests/campaigns/grandwicks-clockloft/**`
- **Outcome:** the third campaign, a boss rush where hearts do not refill, ending with Grandwick. Data in §8.
- **Opus pack:** none.
- **Genesis builds:** the file and its tests.
- **Pitfalls → solutions:** *A crew arrives at Grandwick with no chance* → everyone starts a stage with at least 1 heart, and each boss stage broken drops one heart. *Solo is far harder than co-op* → `coopHpScale` and a bot partner option for solo players.
- **Tests:** heart carry-over in every case, including KO'd partners. A Hard bot crew finishes in 20–60% of 40 tries.

#### N1 `lockstep-core`
**Delegation:** Hybrid — Opus writes `lockstep.js`, because stalls, resends and agreed drop ticks are protocol work where nearly correct still desyncs. The room authority, fake bad network and long hash-equality runs are volume for Genesis.

- **Needs:** L1
- **Paths:** `src/net/lockstep.js`, `src/net/room.js`, `tests/net/lockstep/**`
- **Outcome:** two to four simulated peers play the same match over a fake bad network and never differ by one bit. No sockets yet.
- **Opus pack:** `lockstep.js`: input queues per seat, delay, stalls, resending, hash comparison and dropping a seat at an agreed tick.
- **Genesis builds:** `room.js`, the host's lobby authority and message handling, plus a fake network with delay, jitter, loss and reordering.
- **Pitfalls → solutions:** *Peers disagree about when someone left* → the host names the exact tick, and from that tick every peer runs the same bot. *Two people on one computer join online* → a peer may own several seats. *Hitstop makes one peer lag* → online play ignores the renderer's time scale. *A bad peer sends rubbish* → every message is validated and size-limited, and a peer may write only to its own seats.
- **Tests:** full bot-and-human matches on four peers at 0–250 ms, 5% loss and reordering, with equal hashes throughout. Changing one peer's state on purpose is reported as `desync` within 60 ticks. **No file in `src/sim` changes.**

#### N2 `room-relay`
**Delegation:** Hybrid — Opus writes `ws-frame.mjs`, because byte-level framing that parses untrusted input must be exact. The room manager, limits, expiry and instructions are pure logic with clear cases, so Genesis builds them.

- **Needs:** CX1
- **Paths:** `tools/relay/**`, `tests/net/relay/**`
- **Outcome:** `node tools/relay/server.mjs` starts a small room server with no dependencies. It can run on one player's computer or any host.
- **Opus pack:** `tools/relay/ws-frame.mjs`, the WebSocket handshake and framing on top of `node:http`. Node 24 includes a WebSocket client but no server.
- **Genesis builds:** `rooms.mjs`, a pure room manager with codes, limits and expiry, `server.mjs`, and instructions.
- **Pitfalls → solutions:** *Codes are guessed* → about 17 million codes, 10 failed joins per minute per address, and rooms that close when full. *Memory grows* → limits on rooms, message size and rate, and empty rooms expire after 5 minutes. *Tests need a network the sandbox lacks* → room logic is tested without sockets, and framing on byte arrays. *The relay leaks data* → it stores nothing on disk and logs no names or addresses.
- **Tests:** RFC 6455 example frames, masked and split frames, oversized and malformed input. Create, join, full, expire and rate-limit cases.

#### J8 `join-three-campaigns`
**Delegation:** Genesis Local DeepSeek — The two-peer mode reuses the N1 core, so no new protocol is written. The rest is unlock wiring and bot campaign runs for every crew size, which suit local compute, with the standard Opus review.

- **Needs:** all of Block 8
- **Paths:** same as J1
- **Outcome:** **three campaigns**, each with its own arc, twist, ladder and boss, playable solo or co-op.
- **Opus pack:** none.
- **Genesis builds:** wiring, all unlocks, a hidden two-peer test mode inside one page.
- **Pitfalls → solutions:** *Unlock keys do not match between files* → a test follows every reward to something real.
- **Tests:** all three campaigns finish with bot crews of 1–4. Everything in the game can be unlocked. The in-page two-peer match keeps equal hashes.
- **Browser check:** play one full stage of each campaign with 2 or more people.

#### CX3 `balance-pass-2` (serial)
**Delegation:** Hybrid — Opus sets the values with reasons. Unlike CX2, this pass also covers every campaign file and most test folders, so Genesis applies the edits, updates expectations and runs the win-rate bands locally.

- **Needs:** J8 and its playtest notes
- **Paths:** `src/contracts/{constants,characters}.js`, `src/campaigns/**`, `tests/**` except `tests/integration/**`
- **Outcome:** campaign difficulty, par times, bosses and assists tuned. No shape changes.
- **Opus pack:** proposed values with reasons.
- **Genesis builds:** the edits and updated expectations.
- **Pitfalls → solutions:** *Changing numbers breaks old replays* → replays store a hash of the constants and are refused politely if it differs. Online peers compare the same hash in the lobby.
- **Tests:** full suite, plus the win-rate bands from C2, C3 and B3.

### Block 9 — Online and release

#### N3 `online-client`
**Delegation:** Hybrid — Opus writes `webrtc.js`, because connection setup and fallback have many states that fake sockets only partly cover. Genesis builds the WebSocket path, which comes first in the card, so a working online path never waits on WebRTC.

- **Needs:** N1, N2
- **Paths:** `src/net/client/**`, `tests/net/client/**`
- **Outcome:** browsers on different computers join a room by code and play. **Sim and physics are untouched.**
- **Opus pack:** `src/net/client/webrtc.js`, direct peer connections that use the relay for setup and fall back to it if they fail.
- **Genesis builds:** `websocket.js`, round-trip measurement that picks a delay of 3 to 12 ticks before the match, reconnection in the lobby.
- **Build order inside the card:** WebSocket through the relay first. WebRTC only once that works. The card may ship without WebRTC, noted in the PR.
- **Pitfalls → solutions:** *A page on `https` cannot open `ws://`* → the README covers both setups: everything on plain `http` in the home network, or a relay behind TLS. *Some browsers allow gamepads only on secure pages or localhost* → detect it and say so in the lobby. *WebRTC fails behind strict routers* → relay fallback, no third-party servers. *A hidden tab stops everyone* → others see "waiting for …" after 1 s, and a bot takes over after 10 s.
- **Tests:** fake sockets for connect, drop, retry and fallback. Different contract versions or constants are refused with a clear message. No network call is made in couch play.

#### U4 `online-lobby`
**Delegation:** Genesis Local DeepSeek — Every screen maps to a `NetPhase` value that CX1 already fixed. Code entry, status and exit paths are ordinary UI volume with clear tests for Genesis.

- **Needs:** U2, N1
- **Paths:** `src/ui/online/**`, `tests/ui/online/**`
- **Outcome:** create a room, read out a five-character code, join from another computer, and see who is connected and how well.
- **Opus pack:** none.
- **Genesis builds:** code entry by keyboard and gamepad, relay address field, connection quality, and waiting, desync and disconnected screens.
- **Pitfalls → solutions:** *Names are used for abuse* → no chat and no free text. Players are shown by character and seat. *Pausing online freezes others* → the menu opens over the running game. *Codes are misread* → no vowels, 0, 1 or Y.
- **Tests:** every `NetPhase` has a screen and a way out. Code entry works with a D-pad alone.

#### R6 `readability-performance`
**Delegation:** Hybrid — Opus writes `batching.js`, because merging geometry late can break destruction visuals or leak GPU memory. Quality levels, colour-blind checks and the fixes from the J4–J8 notes are volume for Genesis.

- **Needs:** R5
- **Paths:** `src/render/**`, `src/art/**`, `tests/render/perf/**`
- **Outcome:** the busiest moment in the game is still readable and runs at 60 fps on a mid-range laptop.
- **Opus pack:** `src/art/batching.js`, which merges static arena geometry and instances crates and debris.
- **Genesis builds:** three quality levels chosen from measured frame time, colour-blind checks, and fixes from J4–J8 notes.
- **Pitfalls → solutions:** *Merged geometry cannot break* → only permanent solids are merged. *Quality changes flicker* → step down after 2 s of slow frames, and step up only between rounds.
- **Tests:** under 250 draw calls and 300k triangles in the "break everything" replay, by `getStats()`. Every ring and warning stays visible at the lowest quality.

#### A3 `final-mix`
**Delegation:** Genesis Local DeepSeek — This is level tables, ducking and a few cues on top of the Opus voice pool. The limits are measurable, so Genesis can tune against tests for free, and a person should make the final call by ear.

- **Needs:** A2
- **Paths:** `src/audio/**`, `tests/audio/mix/**`
- **Outcome:** warnings are always audible over chains and music, and online stalls sound intentional.
- **Opus pack:** none.
- **Genesis builds:** level balancing by priority, cues for waiting, reconnecting and joining, a "night mode" that narrows loudness.
- **Pitfalls → solutions:** *Loops drone on while the game is stalled* → fuses fade while tick time stands still. *Everything is loud* → a level table with one loudest class.
- **Tests:** during a ten-link chain, warnings keep their level and others duck. A stall silences fuses within 200 ms, and they resume in place.

#### J9 `release-gate`
**Delegation:** Hybrid — Opus does the full-repo review of determinism, message handling, licences and names, which needs one view across the whole codebase. Genesis does the online wiring, README and 100-match soak, and people run the two-computer check.

- **Needs:** all of Block 9
- **Paths:** same as J1
- **Outcome:** **multiplayer Layer 2 is done**, and FUSE RIOT passes its release checks.
- **Opus pack:** a full-repo review: determinism, message handling, licences, names.
- **Genesis builds:** online wiring, README for couch, campaign and online play, version label.
- **Pitfalls → solutions:** *It works only on the developer's computer* → the check uses two computers, two browsers and two networks. *The title is taken* → the name search from blueprint §1 happens before any public release. `TITLE` makes a rename cheap.
- **Tests:** everything, plus a 100-match soak over all arenas, presets and campaigns.
- **Browser check:** Chrome against Firefox with equal hashes for a full match. A four-player online match, two per computer. A phone-sized screen. A complete offline session with the network off.

If the gate finds major problems, batch them into another block of four cards using the same path sets, then rerun J9.

---

## 8. The three campaigns

All three live in `campaignRegistry`. Any crew of 1–4 can play them. `rivals` lists bots by crew size, for 1, 2, 3 and 4 people. The numbers are starting points for CX3.

**Shared rules:** five medals per stage from blueprint §3.7. One star for clearing, two with 2 medals, three with 4 medals. The next stage only ever needs a clear, never stars.

### 8.1 The Fuse Gauntlet (`fuse-gauntlet`)

*The classic climb.* Open from the start.

- **Biome arc:** garden → baths → foundry → citadel, day into night.
- **Twist, Ember Carry (`emberCarry`):** power-ups you hold when you clear a stage come with you to the next. Chaos also rises each stage. `megaCore` is not carried.
- **Boss:** Overwick, the Candle Colossus.

| Stage | Arena | Goal | Rivals | Level | Chaos | Par | Reward |
|---|---|---|---|---|---|---|---|
| 1 Garden Party | `mossgear` | Last standing | 2, 3, 4, 4 | normal | 0 | 90 s | — |
| 2 High Tide | `tidelock` | Last standing | 3, 3, 4, 4 | normal | 2 | 120 s | Fenn |
| 3 Boiling Point | `cinderkettle` | Last standing | 3, 4, 4, 4 | hard | 3 | 120 s | Cinderkettle palette set |
| 4 Snuffed Out | `nullspire` | Overwick, 12 HP | 0 | — | 0, one Popcorn Rain per boss stage | 180 s | Gildy |

### 8.2 Demolition Rush (`demolition-rush`)

*Break everything before the clock breaks you.* Open from the start.

- **Biome arc:** scrapyard → drained baths → foundry floor → the furnace itself.
- **Twist, Demolition Clock (`demolitionClock`):** every crew bomb starts at Tier 2. The stage clock is short, and destruction adds time: 5 s for heavy cover or a bridge, 2 s for an explosive prop. There is no shrinking ring.
- **Structure points:** plain crate 1, banded crate or light cover 2, prop 2, heavy cover 5, bridge 5. Rival demolition scores nothing for you and uses up targets.
- **Boss:** Kilnmaw, the Furnace Maw. Bait its slam, then hit the open grate.

| Stage | Arena | Goal | Clock | Rivals | Level | Chaos | Reward |
|---|---|---|---|---|---|---|---|
| 1 Yard Sale | `wickwell` | 40 points | 75 s | 1, 2, 3, 4 | easy | 0 | Wickwell in Battle |
| 2 Pull the Plug | `tidelock` | 40 points | 75 s | 2, 2, 3, 4 | normal | 1 | Mega Only preset |
| 3 Structural Failure | `cinderkettle` | 55 points | 90 s | 2, 3, 4, 4 | normal | 2 | Barrel Party preset |
| 4 Feed the Furnace | `cinderkettle` | Kilnmaw, 16 HP | 210 s | 0 | — | 2 | Kilnmaw palette set |

### 8.3 Grandwick's Clockloft (`grandwicks-clockloft`)

*A boss rush on one wick.* Opens after beating either other campaign.

- **Biome arc:** citadel at midnight → foundry at full heat → up into the clock tower.
- **Twist, One Wick (`oneWick`):** hearts carry over between stages and never refill. Each boss stage you break drops one heart for the crew to fight over. A KO'd partner returns with 1 heart. Arenas hold no heart pickups.
- **Boss:** Grandwick, the Unsnuffed. In its last stage only a Mega can expose it.

| Stage | Arena | Goal | Rivals | Notes | Reward |
|---|---|---|---|---|---|
| 1 The Candle Again | `nullspire` | Overwick, 12 HP | 0 | Starts with `slam` and `waxSpit` (`bossSkill` 1) | — |
| 2 The Furnace Again | `cinderkettle` | Kilnmaw, 16 HP | 0 | One bridge is already gone (`removedSolids`) | — |
| 3 The Long Tick | `clockloft` | Survive 90 s | 2, 3, 4, 4, hard | Chaos 3 | Clockloft in Battle |
| 4 Midnight | `clockloft` | Grandwick, 18 HP | 0 | Tier 3 only in the last stage, double gusts | Gold palettes |

### 8.4 Adding a fourth

1. Add one file in `src/campaigns/` and one line in its index.
2. Reuse the existing arenas, bosses, objectives and twists, or raise a CX card for a new twist or boss.
3. The registry tests check it automatically.

---

## 9. Requirement coverage

| Requirement | Where it is met | Proven by |
|---|---|---|
| Arenas 28–36 m, 3+ elevations | W1, W2, W3, W4 | `lintBattleArena` on every arena |
| Dynamic camera framing and zoom | R1 | Frustum tests on 36 × 28 m, J1 browser check |
| Collapsing bridges, multi-stage cover, toppling pillars, props, pushed debris | S5, R3, W3 | Cover table and set-piece tests, J4 |
| Mini and Tiers 1–3 with visible scaling of mesh, throw, bounce, blast, knockback, destruction | CX1, S2, S3, S5, R2 | Ordering tests, J2 |
| Bomb launches bomb, chain reactions, Mega shatters what small bombs crack or leave | S3, S5 | 0.8 and 1.2 radius tests, chain tests |
| Layer 1: four players, shared keyboard, four gamepads, FFA or teams, bots, drop-in, family assists | L1, M1, U2, S6, B1 | J5 |
| Layer 2: room codes over a deterministic 60 Hz input boundary | CX1, L1, N1, N2, N3, U4 | J9, with no `src/sim` change in N1 or N3 |
| Three campaigns, data-driven, solo or co-op | C1, C2, C3 | Made-up campaign test, J8 |
| Stats and perks on by default, Classic Stats toggle | CX1, S6, U2 | Classic equality test |
| Clean contracts-v2, `aux` private | CX1 | Boundary scan |
| Old test ceilings replaced | §2.1, CX1 | `ARENA_RULES`, `COVER` |
| Small review-gated cards | §4.3 | — |
| Naming, vanilla modules, Three.js r170, offline | §4.4 | `verify.sh`, hygiene tests |

---

## 10. Risks that span cards

| Risk | Prepared solution |
|---|---|
| Browsers compute different results, breaking online play much later | The maths scan starts at CX1. J4 replays run in every browser available. Chrome against Firefox is in the J9 check |
| The sim lane is the longest chain | Stub-first files let S3 with S4, and S7 with S8, run side by side. Reviews of S cards go first in the queue |
| Join cards turn into bug-fixing | A lane bug goes back as a small card on that lane's paths. Joins only wire |
| Contract changes pile up | Unknown needs become one CX card between blocks, never during one |
| Local workers struggle with a large card | If the goal does not fit in 8,000 characters, split the card. R3, A1 and C1 are the most likely |
| Automated tests pass but it is not fun | Playtests at J2, J4, J5, J7 and J8 are part of the gate. CX2 and CX3 exist to act on them |
| Debris, chains and eight actors together are too slow | Budgets are tested from S1 (step), B1 (bots) and R1 (draws), and the "break everything" replay is kept from J4 |
| Flashing effects | Reduced motion from R2, on by default when the system asks. No more than three full-screen flashes per second |

---

## Appendix A. CX1 worker goal

The Opus pack is committed first. This is the text for the Genesis worker.

<!-- CX1-GOAL:START -->
```text
Card CX1 contracts-v2 for FUSE RIOT. The eight files in src/contracts/ are ALREADY updated to version 2 on this branch and are PROTECTED. Your job is to prove them with tests, extend the boundary scan, and keep the graybox working. No gameplay.

HARD RULES
- Vanilla ES modules, JSDoc, node:test, node:assert/strict. No npm install, bundler, network or new dependency.
- Edit only: tests/contracts/** src/boot/** tests/boot/** src/main.js
- Never edit src/contracts/**. If a contract file looks wrong, stop and describe it in your summary.
- Do not create any new directory under src/.
- The franchise word made by joining "bomber" and "man" must never appear, in any case or spacing.
- docs/STACKED-PLAN.md section 5 is the specification. Read it first.

1) KEEP THE GRAYBOX GREEN (smallest possible edits)
- SimConfig uses boss: null instead of bossHp. Slots come from createSlots(), which returns 8. Skip players whose active is false.
- New required fields: BombState.variant 'standard'; BlastState.variant and shockwaveRadius (use shockwaveRadiusFor); CrateState.hp; SolidState.stage, hp, toppleDir; blast event variant, shockwaveRadius, propId null; bomb_placed variant. CHARACTERS is gone; use CHARACTER_REGISTRY from characters.js. nextId now starts at 1000.
- InputSource: sample() returns only NEW presses and handleEvents is gone. Put a small 6-tick press buffer in src/boot/press-buffer.js with apply(frames), consume(events), reset(), and use it in src/main.js between input and sim. Add pollDevices() returning [].
- Behaviour must not change: bombs still blast exactly 150 ticks after placement.

2) UPDATE tests/contracts/contracts.test.js
- CONTRACT_VERSION is 2. Update the pinned enum, event and interface lists. Keep every other v1 assertion.

3) ADD TESTS
- content.test.js: an 8-slot initial state, lobby, profile, one campaign and one boss validate. For every new schema an unknown key and a missing key fail. One failing case per rule: duplicate crate, solid, chain, prop and debris ids; an arena id of 1000; solid status not matching stage; toppled without toppleDir; carrierId with no matching player; roundsToWin 0 and 6; stage 16; each entity cap; campaign with 2 stages, duplicate stage ids, 5 rivals, no final boss stage, wrong bossId; a star value of 4. createSlots(['human']) gives 8 slots, 7 of them off.
- battle-rules.test.js: Mini blast radius <= 2.4 and below any Tier 2 for all fireUps 0-6, all character deltas and chain counts 1-8. Mesh, blast, shockwave, knockback and mass strictly rise Mini, T1, T2, T3. Cover damage: crate 1/1/2/3, light 0/1/2/3, heavy 0/0/1/3 for Mini/T1/T2/T3; chain count 5 adds one tier, 4 does not. Classic stats equal for all six characters with no perk; without it all six differ. lintBattleArena accepts a synthetic 32 x 30 m arena you build in the test, reports a specific message for each rule you break, and rejects a 24 x 24 m arena.
- queries (in contracts.test.js): blocksBody lets an overlapping body move away or sideways but not deeper, and blocks a normal wall. solidBoxAt is right for +x, -x, +z, -z, and null when gone. A toppled pillar does not occlude a segment at y = 0.8; an intact one does.
- net.test.js: for 10,000 seeded frames unpackFrame(packFrame(f)) validates as InputFrame and packs to the same number again. A valid and an invalid case per message type. A lobby message survives JSON. isRoomCode accepts 'BCD23' and rejects lower case, vowels, wrong length.
- dmath.test.js: sinTurns and cosTurns within 1e-8 of Math.sin/Math.cos for 10,000 angles including negatives; norm2(0,0) is {x:1,z:0}; rotate2 by 0.25 turns takes (1,0) to (0,1) within 1e-8; the hash of 1,000 outputs equals a stored value.

4) EXTEND tests/contracts/boundaries.test.js
- New directories: src/campaigns (contracts, itself), src/net (contracts, itself), src/app (anything). src/modes may also import src/campaigns. Missing directories ALWAYS pass; never assert that a directory is absent.
- ".aux" may appear only in src/sim, src/contracts, tests/sim.
- In src/{contracts,sim,ai,arenas,campaigns,modes,net}, except src/net/client: forbid Math.random, Date.now, performance.now, setTimeout, setInterval, Math.sin cos tan asin acos atan atan2 hypot pow exp log cbrt, and the ** operator (ignore comments and strings).
- The import scanner must catch: import a, { b } from 'x'; import a, * as c from 'x'; import(`x`).
- Test the scanner on in-memory source strings for each of these.

RUN: node --import ./tools/three-loader.mjs --test 'tests/**/*.test.js'
You cannot run verify.sh here; the office does. Never write into the repo from a test.
DONE when every test passes. Do not claim any visual testing. List anything unfinished.
```
<!-- CX1-GOAL:END -->
