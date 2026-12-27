# FUSE RIOT contract digest

The facts most cards need, so you do not have to open ten files first. Written against `main` at `d37f7fd`.
**If this text and the code disagree, the code in `src/contracts` wins.** Contracts are v2 and frozen: never edit them in a lane card.

Order of authority: `src/contracts` > `docs/STACKED-PLAN.md` > scale addendum > `docs/BLUEPRINT.md` > specs 07-10.
BLUEPRINT section 5 shows contracts v1 and is out of date.
Sources: **C** `src/contracts/constants.js`, **T** `types.js`, **SP** STACKED-PLAN, **BP** BLUEPRINT, **S07-S10** specs in the plan folder (workers cannot open it), **P2** phase 2 improvement notes.

## 1. Rules a test enforces

`tests/contracts/boundaries.test.js`. Each `src` folder may import only:

| Folder | May import |
|---|---|
| contracts, input, audio, ui, net, campaigns, arenas, sim | contracts and itself |
| ai | contracts, ai, arenas |
| modes | contracts, modes, ai, arenas, campaigns |
| art, render | contracts, art, render, three |
| boot | contracts, boot, three |
| app, main.js | anything |

- Pure folders (contracts, sim, ai, arenas, campaigns, modes, net except `net/client`) may not use `Math.random`, `Date.now`, `performance.now`, `setTimeout`, `setInterval`, `document.`, `window.`, `**`, or `Math.` sin, cos, tan, asin, acos, atan, atan2, hypot, pow, exp, log, cbrt. Use `dmath.js`.
- `state.aux` belongs to `src/sim`. Only `src/sim`, `src/contracts` and `tests/sim` may contain that field access, comments included.
- No web addresses in `index.html` or `src`. No dependencies in `package.json`. The banned franchise word may appear nowhere.
- Tests: `bash tools/verify-inner.sh`, only `tests/**/*.test.js`. No network, no browser, no written files, no `/tmp`.

Determinism: 60 ticks/s, all randomness through `rngNext(holder)` (advances `holder.rng`), iterate by ascending id, never read render or wall time. Same seed and inputs give the same `hashState`. `getState()` is live and read-only for callers; use `snapshot()` or `structuredClone` to keep a copy.

Axes: metres, y up, ground in x/z. `facing` and stick vectors have length up to 1. Angles are in **turns** (1 = 360 degrees).

## 2. Factories and interfaces (`interfaces.js`)

| Factory | Module | Returns: methods |
|---|---|---|
| `createSim(SimConfig)` | src/sim | Sim: step(inputs, bossCommand?) → events, getState, snapshot, hash |
| `createMatch(MatchConfig, {createSim, createBot, createBossBrain, getArena})` | src/modes | Match: update(humanInputs) → events, getState, snapshot, getView, getArena, getResult (null until the end), dispose |
| `createBot({playerId, difficulty, seed, arena})` | src/ai | Bot: think(state) → InputFrame |
| `createBossBrain({seed, arena})` | src/ai | BossBrain: think(state) → BossCommand |
| `createRenderer({canvas, reducedMotion, glFactory?})` | src/render | Renderer: loadArena, render({prev, curr, alpha, events, dtMs}), resize(w, h, dpr), getTimeScale, getStats → {geometries, textures, drawCalls, pooledActive}, setReducedMotion, dispose |
| `createAudio({contextFactory, storage})` | src/audio | AudioSystem: unlock, handleEvents, setMusic, update, setVolume, setMuted, setArena, playCue, setNightMode, getStats, dispose |
| `createInput({target, getGamepads, storage})` | src/input | InputSource: sample, pollMenu, pollDevices, listDevices, assign, dispose |
| `createLocalTransport()` | src/net | InputTransport: submit, take (null = stall), status, dispose |
| `createPressBuffer()` | src/net | PressBuffer: apply, consume, reset |
| `createUI({root, onCommand, storage})` | src/ui | UI: showScreen, getScreen, update, handleEvents, handleIntents, setModel, dispose |

Also `getArena(id)`, `listArenas()` (finished arenas only) in `src/arenas`, and `campaignRegistry` in `src/campaigns`. `assertImplements(name, object)` checks the methods.

## 3. Shapes (`types.js`, `?` = may be null)

`validate(name, value)` returns error texts; `assertValid` throws. Unknown and missing fields are errors.

- **InputFrame** moveX, moveZ, held, pressed. Buttons are bits in `BUTTON`: BOMB 1, GRAB 2, PUMP 4, DETONATE 8, TAUNT 16
- **MatchConfig** mode, teamMode, arenaId, seed, slots[8], roundsToWin, campaignId?, stage, rules
- **SimConfig** seed, arena, slots[8], rules, boss?
- **PlayerSlot** kind, charId, palette, team, difficulty, assist, startHearts?, loadout?
- **MatchRules** roundTicks 7200, startHearts 1, chaos 2, mutators (all), suddenDeath true, friendlyFire true, classicStats false, preset 'none', startTier 1, bridgeRestoreTicks 0 (these are the `createMatchRules` defaults)
- **SimState** tick, roundTicksLeft, rng, nextId, players[8], bombs, blasts, crates, pickups, solids, props, debris, chains, mutators, nextMutator?, ring, boss?, aux
- **PlayerState** id, active, kind, charId, palette, team, assist, alive, pos, vel, facing, grounded, action, actionTicks, hearts, invulnTicks, stunTicks, overchargeTicks, carryingId?, pumpTicks, stats, curse?, perkCharges, perkCooldown, points, kos, ringOuts, bonkKos, bestChain
- **PlayerStats** bombs, fire, speed, kick, remote, megaCore, mini
- **BombState** id, ownerId?, tier 1-3, variant standard|mini, phase resting|carried|airborne|sliding, pos, vel, fuseTicks, blastRadius, remote, carrierId?, hops
- **BlastState** id, ownerId?, tier, variant, pos, radius, shockwaveRadius, age, chainId
- **SolidState** id, status intact|warning|gone, stage intact|cracked|warning|toppled|gone, hp, ticks, toppleDir?. **CrateState** id, pos, alive, hp
- **PropState** id, kind barrel|crystal|mine, pos, status armed|primed|spent, ticks. **DebrisState** id, kind, pos, vel, ttl, grounded
- **RingState** phase idle|warn|shrink|final, step, radius, nextRadius, ticksLeft
- **ArenaDef** id, name, boundsMin, boundsMax, killY, ringStartRadius, spawns[4], rivalSpawns[4], solids, ramps, crates, hazards, props
- **SolidDef** id, kind floor|wall|pillar|bridge|crumble, min, max, destructible, coverClass none|light|heavy, maxHp, toppleable. **RampDef** id, min, max, rise. **HazardDef** id, kind conveyor|bouncePad|lava|tide|gust, min, max, dir, power, periodTicks, activeTicks (active if period is 0 or `tick % period < activeTicks`)
- **MatchView** mode, teamMode, phase, phaseTicksLeft, round, roundsToWin, wins[8], roundWinnerId?, roundWinnerTeam?, matchWinnerId?, matchWinnerTeam?, campaignId?, stage, objective?, medals, awards
- **LobbyState** seats[4], mode, teamMode, arenaId, campaignId?, stage, botFill, roundsToWin, rules, roomCode?. **LobbySeat** kind, deviceId?, charId, palette, team, difficulty, assist, ready

Ids 0-3 are the party, 4-7 campaign rivals. Arena ids stay below 1000, runtime ids start at 1000. All enum values are in `ENUMS`.

**Events** (`events.js`): `makeEvent(type, tick, payload)` validates; `SIM_EVENT_TYPES` and `MATCH_EVENT_TYPES` list them. Often needed: `blast` {blastId, bombId?, propId?, ownerId?, pos, radius, shockwaveRadius, tier, variant, chainId, chainIndex, multiplier}, `player_knocked` {playerId, blastId, byId?, vel}, `player_ko` {playerId, byId?, cause blast|bonk|ringOut|hazard|ring|boss, pos}, `solid_changed` {solidId, status}, `ring_changed` {phase, radius, nextRadius, ticks}, `match_phase` {phase intro|countdown|playing|suddenDeath|roundEnd|matchEnd, round}. `byId` is null for a fall by one's own bomb too.

## 4. Helpers worth knowing

- **types.js** createInputFrame, createMatchRules, createSlots(kinds, difficulty), createLobbyState, createProfile, createInitialState(SimConfig), rngNext, hashState, isSolidGone, solidBoxAt, liveSolidBoxes, boxDistanceXZ, blocksBody, rampHeightAt, groundHeightAt(arena, state, x, z, fromY), segmentHitsBox, isOccluded
- **battle-rules.js** statsFor, perkFor, blastRadiusFor, shockwaveRadiusFor, knockbackSpeedAt, coverTierFor, coverDamageFor, lintBattleArena(arena) → errors
- **dmath.js** sinTurns, cosTurns, len2, norm2, rotate2. No arctangent: compare directions with dot products
- **net.js** packFrame, unpackFrame, validateNetMessage, isRoomCode
- **characters.js** `CHARACTER_REGISTRY[id]`: archetype, shape, color, stats, perk, ai weights, unlock

Test helpers, all under `tests/`:

| File | Exports |
|---|---|
| sim/helpers/arena.js | makeArena, makeConfig, neutralFrames, walkFrame, pressFrame, scriptedInputs |
| ai/helpers/nav-fixtures.js | flatArena, layeredArena, stateOf, addBomb, seeded |
| arenas/helpers/suite.js, reach.js | runArenaSuite (use it for every arena), checkArenaReach, spawnFairness, drawMap |
| modes/helpers/fake.js | makeMatchConfig, makeSlots, fake sim, bot and boss factories, koPlayer, runUntilPhaseChanges |
| render/helpers/ | fake-gl.js createFakeGlFactory; fixtures.js makeArena, makeRichState, makeViewContext; draw-calls.js countTotalCalls |
| ui/helpers/ | fake-dom.js createFakeRoot; fixtures.js makeLobby, makeView, makeState, itemByLabel, validateCommands |
| audio/helpers/ | FakeContext, createMemoryStorage |
| integration/j2-helpers.js | createBattleHarness, createFakeInput, createFakeRenderer |
| net/lockstep/ | createFakeNetwork, createRealMatchWorld, createRoomBed |

Checks that need more than Node: `tools/snap-arena.mjs`, `tools/snap-ui.mjs` (browser numbers) and `tools/soak-bots.mjs` (192 bot matches). Each has `--help`.

## 5. Numbers

**Render**
- Under 250 draw calls and 300,000 triangles with four players mid-chaos (BP card 2B, SP R6). Repo tests are stricter: 60 for an arena mesh, 200 in total (`draw-calls.js`). Shadow pass counts.
- DPR capped at 2. One shadow light, 1024 x 1024 map (BP 2B). Under 2,200 triangles per character (SP R4; S08 says 1,200-2,200).
- Camera pitch 48-52 degrees (S08 2.1), 50 in code. Frame all living humans on 36 x 28 m at 16:9, 4:3 and 9:16 (SP 2.1).
- Smallest bomb on screen: Mini 14, T1 18, T2 26, T3 36 px (S08 4.1). Characters readable at 40 px.
- Every drop of 1.2 m or more: 0.22 m trim lip, side face 22% darker. Floor checker luminance differs by only 6-8% (S08 2.1).
- Pools: 32 blasts, 48 rings, 160 smoke, 200 embers, 64 debris, 24 scorch marks (S08 4.4). BP says 32 blasts, 256 shards, 512 sparks; S08 is newer. Sim debris cap is 48 (C, SP 2.2).
- Hitstop 50 ms, then 200 ms immunity. Shake gone within 400 ms. Reduced motion turns off shake, hitstop and flashes (BP 2B).

**UI** text contrast at least 4.5:1, colour never the only signal (BP 2D). Check at 1280 x 720. Touch targets 44 px (`src/ui/styles.js`).

**Speed** sim step under 1 ms average with 8 bodies (SP S1); four Hard bots under 2 ms per tick together (SP B1). A lane's tests stay under 30 s (BP 7).

**Player** (C) radius 0.35, height 1.3, speed 4.6 (+0.45 per speed-up, at most 5), step 0.3, grab reach 0.9, 1-6 bombs, at most 3 hearts, 90 ticks invulnerable. Gravity 22.

**Bombs** (C, SP 2.3)

| | Mini | T1 | T2 | T3 |
|---|---|---|---|---|
| Body radius (m) | 0.21 | 0.32 | 0.5 | 0.75 |
| Blast radius (m) | 1.4, cap 2.4 | 2.25 | 3.25 | 4.75 |
| Pump ticks | - | 0 | 30 | 75, overcooks 120 later |
| Fuse ticks | 90 | 150 | 150 | 150 |
| Shockwave scale / speed (m/s) | 1.35 / 3 | 1.45 / 5 | 1.55 / 8 | 1.65 / 12 |
| Damage to crate / light / heavy | 1 / 0 / 0 | 1 / 1 / 0 | 2 / 2 / 1 | 3 / 3 / 3 |

Blast cap 8 m. Fire-up +0.35 m (Mini +0.2). At most 48 bombs, 32 blasts, 32 props. Blast lives 24 ticks. A launch never changes the fuse. Behind cover the push is 35%.
Chain: next link after 5 ticks, window 45, +8% radius per link up to 1.4, from 5 links on one cover tier harder and Overcharge for 240 ticks. Bonk stun 45 ticks.
Bridges: T2 warns 120 ticks, T3 30. Pillars topple in 30. Props: barrel 3.25 m, crystal 2.25 m, mine 3 m (triggers at 1.2 m).

**Match** (C, `src/modes`) intro 120 ticks, countdown 180, round 7200 (2 min), round end 180. Sudden Death starts with 2400 left: 6 steps, warn 120, shrink 180, final radius 2.5 m. Mutator warning 120. Score: KO 100, ring-out 150, bonk KO 200, chain link 25, crate 5, boss hit 50.

**Characters** (`characters.js`)

| Id | Type | Move | Bombs | Pump | Throw | Blast | Hearts | Perk |
|---|---|---|---|---|---|---|---|---|
| tuggs | bruiser | 0.95 | +1 | 0.95 | 1.15 | 0 | 3 | kettleGuard |
| pipla | fastPumper | 1.08 | 0 | 1.2 | 0.95 | 0 | 3 | lanternFlare |
| mox | chainTactician | 1 | 0 | 1 | 1 | +0.15 | 3 | lodestone |
| dob | defender | 0.94 | 0 | 1.05 | 0.9 | 0 | 3 | parasolDrift |
| fenn (locked) | speedster | 1.12 | 0 | 1.1 | 1.05 | -0.15 | 2 | quickFlick |
| gildy (locked) | heavyDemolition | 0.9 | +1 | 0.85 | 1.2 | +0.25 | 3 | demolitionCharge |

S08 also names `brim` and `klink`; they are not in the game (SP 2.2). Two palettes each. `classicStats` makes everyone equal. Balance goal: over 200 bot matches nobody wins under 15% or over 35% of four-way matches (SP CX2).

**Arenas** (`ARENA_RULES`, `lintBattleArena`) short side ≥ 28 m, long side ≤ 36 m (BP's 24 x 24 m maximum is void, SP 2.1), ≥ 3 levels 1.2 m apart, spawns ≥ 18 m apart, rivals ≥ 8 m from spawns, 1.5 m clear around spawns, ≥ 12 crates, ≥ 1 heavy cover, ≥ 1 bridge or crumble, ≥ 2 props, kill depth ≥ 3 m. Walking distance from spawn to centre varies ≤ 15% (BP 2C). Headroom under decks ≥ 1.6 m (`suite.js`).

| Id | Size (m) | Hazards |
|---|---|---|
| mossgear | 32 x 32 | conveyor |
| tidelock | 34 x 30 | tide, bouncePad |
| cinderkettle | 36 x 28 | lava, gust |
| nullspire | 32 x 32 | gust, bouncePad |
| clockloft, wickwell | 32 x 32 planned for clockloft (S08 2.2) | not built at this commit |

`listArenas()` is the live list. `graybox` is only for tests and never in it.

**Bots** (`src/ai/difficulty.js`) reaction 30 / 15 / 6 ticks and look-ahead 60 / 120 / 180 for easy / normal / hard. Escape an escapable blast in ≥ 95% of 200 cases on Normal and Hard; leave a warned bridge in ≥ 95% (SP B1, B2).
Hard against Easy: at least 65%. BP 8 and SP J3 measure 40 duels; P2 P1-2 replaces that with 192 matches, 125 wins, because 40 is too noisy. Aim for 70%. Bots must never walk off an edge by themselves.

**Audio** 24 effect voices, 4 fuse voices; schedule every 25 ms, 100 ms ahead (S09 0.3, 1.4). Tempo in code: menu 118, battle 136, Sudden Death 160 (+2 semitones), boss 144, victory 136, defeat 104. S09 1.1 also gives battle tempos per arena (tidelock 132, cinderkettle 142, nullspire 138) and boss stages 144 / 150 / 158; the code does not. Chain pitch +1 semitone per link, at most 12. Warnings sit at 1.4-3.4 kHz and duck music by 2.5 dB (S09 3.3). An AudioContext starts suspended until a click or key: nothing may throw before `unlock()`.

**Input and net** stick dead zone 0.18, press buffer 6 ticks. `NET`: protocol 1, delay 3 LAN / 6 internet / 12 maximum, hash every 60 ticks, messages ≤ 16,384 bytes, wait notice 1 s, drop after 10 s, 5-letter room codes.

**Campaigns** SP section 8 has the stage tables. Stars: 1 for a clear, 2 with 2 medals, 3 with 4 medals.
