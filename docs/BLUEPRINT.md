# FUSE RIOT — Master Blueprint

*A spherical-blast arena brawler inspired by N64-era 3D arena combat. Four clockwork oddballs, one crumbling diorama, far too many fuses.*

Status: planning baseline, 2026-12-27. Repo: `Azimuth360/ai-office-game-test`. Contract version: 1.

**How to use this file.** Seed it on `main` as `docs/BLUEPRINT.md` next to the vendored Three.js, before Wave 1. Section 5 is the contract source of truth, sections 6–7 are the cards, and section 10 is the paste-ready Wave 1 goal.

| § | Contents |
|---|---|
| 1 | Pillars, naming rules, technical decision |
| 2 | World, characters, arenas, boss, art direction |
| 3 | Core rules and signature chaos |
| 4 | Module boundary map and main-loop order |
| 5 | Frozen contracts (full code) |
| 6 | Wave 1: Card 1A |
| 7 | Wave 2: Cards 2A, 2B, 2C, 2D |
| 8 | Merge train, integration, Wave 3 |
| 9 | Pitfalls and prepared solutions |
| 10 | Wave 1 goal text |

---

## 1. Pillars, naming, stack

1. **Readable mayhem.** Every threat is telegraphed on the floor before it hurts. Chaos comes from interactions, never from hidden information.
2. **Bombs are toys first.** Drop, grab, pump, throw, bounce, kick, chain.
3. **Every round escalates.** Mutators, then chains, then the shrinking ring. No round can stall.
4. **Deterministic heart, theatrical skin.** The sim is exact and headless. Juice lives only in render, audio and UI.

### Naming rules (apply to code, UI, repo text, commits, PRs)

- Title: **FUSE RIOT**. Code prefix where one is needed: `fr`.
- The franchise word formed by joining "bomber" and "man" is banned everywhere, in any case or spacing. `verify.sh` enforces this.
- No character, arena, item or company names from any existing game. Describe HUD style as "console-style" or "rounded pill".
- The title has **not** been trademark- or store-searched. Do that before any public branding. It lives in one constant (`TITLE`) plus `index.html`, `README.md` and this document, so a rename is cheap.

### Stack decision

The verified runtime inventory overrides the earlier TypeScript/bundler proposal.

| Concern | Decision |
|---|---|
| Language | Vanilla ES Modules (`.js`, `.mjs`), ES2024, JSDoc types |
| 3D | Three.js r170 at `vendor/three/three.module.min.js`, bare specifier `three` through an importmap |
| Tests | `node --test` on Node v24.24.0, `node:assert/strict` |
| Build | None. Serve the folder: `python3 -m http.server 8080` |
| Dependencies | Default Version 1 is procedural and zero-binary. `?art=v2` may use optional local `.glb` assets served from this folder. Still no npm install, no CDN or network. |
| Verification | `verify.sh` enters bubblewrap with the Node runtime mounted read-only |

There is no browser in the sandbox. Workers must never claim visual or audible verification; that happens at the wave gates in section 8.

---

## 2. World and art direction

**Setting.** The Fizzwicks are palm-sized clockwork creatures living in a forgotten toymaker's workshop. Each night they settle arguments with fuses, on floating tabletop dioramas.

### 2.1 The Fizzwicks

Silhouettes come from four different primary shapes, so players stay readable at 40 px and with colour removed. **Banned for every character:** spherical helmets, bobble or antenna toppers, a dark rectangular face plate with tall oval eyes, and a tunic-and-buckle outfit.

| `charId` | Name | Silhouette | Construction | Colour | Personality tell |
|---|---|---|---|---|---|
| `tuggs` | Tuggs Kettleby | Squat **barrel** | Lathed kettle body, side spout nose, big handle arc on the back, hinged lid that rattles | Teal `#1FA6A0` | Lid pops off and steams when hurt |
| `pipla` | Pipla Lampwick | Tall **cone** | Three stacked paper-lantern tiers, glowing slit eyes, no visible legs, glides | Violet `#8A5BE0` | Inner glow brightens with pump tier |
| `mox` | Mox Ferrous | Upright **horseshoe** | Open-topped U-shaped magnet head on a short piston body, one eye on each prong | Tangerine `#F2762E` | Sparks arc between prongs on a chain |
| `dob` | Dob Parasol | Wide **umbrella** | Broad scalloped canopy, thin crank-handle body, sleepy eyes under the brim | Mustard `#E8C23A` | Canopy flips inside out when stunned |

Animation is procedural: squash and stretch on pump and throw, forward lean on run, dizzy orbiting cogs on stun. Characters differ visually only. Stats are identical.

### 2.2 Bombs

- **Tier 1 "Pop"**: glossy indigo `#1C2338` sphere with a brass collar, curved fuse and spark `#FFE169` to `#FF6B2B`. The pulse accelerates over the last 0.8 s.
- **Tier 2 "Bang"**: swollen plum `#7A2BB8` with one glowing seam.
- **Tier 3 "Kaboom"**: crimson `#D91E2A` with pulsing molten bands `#FF6A00`, orbiting embers and visible wobble.
- Every bomb shows a floor ring at its **exact** blast radius. The ring brightens as the fuse runs down.

### 2.3 Arenas

Each arena is a floating diorama with a clear edge, at least two walkable elevations at least 1 m apart, and at least one destructible structure.

| `ArenaId` | Name | Layout | Hazards | Palette |
|---|---|---|---|---|
| `mossgear` | **Mossgear Terrace** | Three stepped garden terraces around a gear plaza, two ramps, one crumble bridge | Conveyor ring | Moss `#4FAF5B`/`#449C50`, stone `#8E969E`, crates `#C97A40`, sky `#5BB6FF` |
| `tidelock` | **Tidelock Baths** | Tiled bathhouse islands split by two canals, raised marble gallery | Periodic tide, fountain bounce pads | Aqua `#47B8C8`/`#3CA6B5`, marble `#E7EEF2`, coral `#FF7B6B`, crates `#D6A56C` |
| `cinderkettle` | **Cinderkettle Foundry** | Catwalk loop over a molten core, two crossing crumble bridges | Lava pit, steam gusts | Slate `#4A3E46`/`#3F343C`, iron `#2C252B`, crates `#B8522E`, rim `#FF6B2B` |
| `nullspire` | **Nullspire Citadel** | Two-level central keep with four ramps and a narrow outer rim made for ring-outs | Gusts at the rim, bounce pads | Gunmetal `#2E3347`/`#262A3C`, cyan `#35E8FF`, crates `#D99B26`, moon `#C8DCFF` |

`graybox` is a fifth, contract-owned test arena. It never appears in menus.

### 2.4 Boss: Overwick, the Candle Colossus

A towering wax giant guarding Nullspire. Its only weak point, the burning wick, sits under a brass snuffer cap. A tier 2 or 3 blast knocks the cap off and **exposes** the wick for 240 ticks; only then do blasts deal damage. Three stages at 12, 8 and 4 HP, each visibly melting it shorter and adding an attack: `slam`, then `waxSpit`, then `spin`.

### 2.5 Rendering direction

- Stylised toy diorama: chunky bevels, satin materials, warm bounce light, no photoreal grit.
- Value hierarchy: actors, bombs and pickups first; crates second; floor and pillars calmest, with a 6–8% luminance checker.
- Camera pitch 48–52°, framing all living players, eased zoom, never rotating during play.
- Key light about 35° with soft shadows, hemisphere fill, Fresnel rim on characters and bombs.
- **Contact shadow decal under every airborne object, projected straight down.** This is a gameplay requirement.
- Blast: 2-frame core flash `#FFFBE6`, plasma shell `#FFAE2B` to `#FF4518`, exact-radius floor shockwave, smoke `#FFE8C8` to `#5E5468`, fading scorch.
- HUD: rounded pills, `#141926` borders, bold geometric system font stack, tabular numbers.

---

## 3. Rules and signature chaos

All numbers live in `src/contracts/constants.js` (section 5.2). This section defines behaviour. Units are metres and ticks (60 ticks = 1 s).

### 3.1 Core verbs

| Verb | Input | Rule |
|---|---|---|
| Move | Stick/keys | 360° analog, slides along corners, auto-steps up to 0.3 m |
| Place | `BOMB`, empty-handed | Tier 1 bomb at the feet if under the bomb limit. The owner may walk out of it once, then it is solid |
| Grab | `GRAB` | Nearest resting bomb within 0.9 m in front. Its fuse pauses while carried |
| Pump | Hold `PUMP` while carrying | Swells the bomb through the tiers |
| Throw | `BOMB` while carrying | Parabolic, with 14° aim assist towards a rival |
| Kick | Walk into a resting bomb with the kick power-up | Slides at 8 m/s until it hits something |
| Detonate | `DETONATE` with the remote power-up | Detonates your oldest resting remote bomb |
| Bomb hop | Land on a resting bomb from above | Bounces you upward. The bomb is unaffected |

There is no jump button. Height comes from ramps, bounce pads and bomb hops.

**Blasts** are true spheres. Solids occlude them through `isOccluded`; crates never occlude, they break. A blast costs 1 heart, and a tier 3 blast costs 2 inside the inner 40% of its radius. Each blast can hurt a given player once. Your own blasts hurt you. Falling below `killY` is a **ring-out**: instant KO credited to the last player who hit, bonked or shoved the victim within 180 ticks.

**Power-ups:** `bombUp`, `fireUp`, `speedUp`, `heart`, `kick`, `remote`, `megaCore` (next pump reaches tier 3 instantly), `hex` (a random curse, passed on by touching a rival). Curses last 600 ticks: `slowpoke` (half speed), `butterfingers` (carried bombs self-throw after 45 ticks), `leakyFuse` (your fuses are halved).

### 3.2 Signature 1: Pumped Mega-Bombs (3 tiers)

| Tier | Pump ticks held | Blast radius | Carry speed | Extra |
|---|---|---|---|---|
| 1 Pop | 0 | 2.25 | 100% | — |
| 2 Bang | 30 | 3.25 | 85% | Exposes the boss wick |
| 3 Kaboom | 75 | 4.75 | 65% | Breaks destructible solids, double-damage core |

**Overcook:** holding a tier 3 bomb for 120 more ticks detonates it in your hands. The wobble and rising pitch are the warning. Being stunned drops the bomb at its current tier.

### 3.3 Signature 2: Overcharge Chain Multiplier

1. A bomb touched by a blast detonates 5 ticks later (83 ms) and joins that blast's **chain**.
2. The chain belongs to the owner of its first bomb. An ownerless chain is adopted by the first player-owned bomb to join.
3. Each link raises `count`. The multiplier is `CHAIN.multiplier[min(count, 6)]`: ×1, ×1.25, ×1.5, ×2, ×2.5, ×3 for counts 1 to 6.
4. Link radius scales by `min(1 + 0.08 × (count − 1), 1.4)`.
5. All points the owner earns through the chain are multiplied. The chain closes 45 ticks after its last blast and pays `25 × count × multiplier`.
6. At count 5 the owner becomes **Overcharged** for 240 ticks: +15% speed, and every bomb they place starts at tier 2.

At most 32 blasts are active at once. Further detonations queue in id order and are never dropped.

### 3.4 Signature 3: Head-Bounce Ricochet KOs

A thrown bomb that touches the top 0.45 m of a player other than its thrower **bonks**:

1. The bomb springs up at 7 m/s and keeps 85% of its horizontal speed.
2. It retargets the nearest other living rival within 6 m and a 60° cone of its travel direction. With no target, it carries on straight.
3. `hops` increases. The first bonk stuns the victim for 45 ticks.
4. From hop 2 onward, or with any tier 3 bomb, the bonk also deals 1 heart. If that KOs, it is a **Ricochet KO** worth 200 points.
5. The same victim cannot be bonked by the same bomb for 30 ticks. After 5 hops the bomb detonates at the next contact.

A rival may `GRAB` an incoming bomb in the air within reach. It becomes theirs, and `hops` resets to 0.

### 3.5 Signature 4: Chaos Mutator Events

Drawn from a seeded shuffled bag, with no repeats until the bag empties. Each is announced 120 ticks ahead by a banner, a klaxon and a screen-edge tint. Only the mutators enabled in the match rules enter the bag.

| `MutatorId` | Name | Ticks | Exact effect |
|---|---|---|---|
| `moonBoots` | Moon Boots | 720 | Gravity × 0.45 |
| `popcornRain` | Popcorn Rain | 600 | Every 45 ticks an ownerless tier 1 bomb falls from 9 m onto a seeded walkable point, with a 60-tick floor telegraph |
| `magnetMayhem` | Magnet Mayhem | 600 | Resting and airborne bombs accelerate at 3 m/s² towards the nearest living player |
| `greasedFloor` | Greased Floor | 600 | Ground acceleration and deceleration × 0.2; kicked bombs never slow |
| `hotPotato` | Hot Potato | 600 | New fuses × 0.5; carrying no longer pauses the fuse |
| `tiltQuake` | Tilt Quake | 600 | 2.5 m/s² sideways pull on everything loose, turning 90° every 120 ticks |
| `twinFuse` | Twin Fuse | 600 | Placing a bomb also pops a free copy 2 m behind the player |
| `bigNoggin` | Big Noggin Hour | 720 | Bonk zone radius × 1.8; every bonk deals its heart |

| Chaos level | First event | Interval | Slots |
|---|---|---|---|
| 0 Tidy | none | — | 0 |
| 1 Rowdy | 1200 | 2100 | 1 |
| 2 Riot (default) | 1200 | 1500 | 1 |
| 3 Meltdown | 600 | 900 | 2 |

At level 3, whichever mutator starts last before Sudden Death stays on until the round ends.

### 3.6 Signature 5: Sudden Death Shrinking Ring

Starts with 2400 ticks (40 s) left on the round clock.

1. Six steps, each `warn` 120 ticks (next radius drawn on the floor) then `shrink` 180 ticks, moving linearly from `arena.ringStartRadius` to 2.5 m.
2. `final`: holds at 2.5 m until the clock hits zero, then collapses to 0 over 300 ticks.
3. Outside the ring, players get 90 ticks of grace, then lose 1 heart every 60 ticks. Returning resets the grace.
4. Bombs outside the ring detonate as soon as `shrink` begins. Destructible solids centred outside go `warning`, then `gone` 120 ticks later.
5. If the last players fall on the same tick, the higher round points win. If those are equal, it is a draw and nobody scores.

With 3 hearts at most, every round ends within 900 ticks of the clock reaching zero. The soak test asserts this.

### 3.7 Modes

- **Battle:** 1–4 humans plus bots, first to 1–5 round wins, 60–300 s rounds (default 120), chaos 0–3. Awards: **MVP** (points), **Chain Boss** (best chain), **Bonk Artist** (ricochet KOs), **Edge Lord** (ring-outs).
- **Gauntlet:** four stages in arena order. Stages 0–2 are bot battles with a twist: 0, two rivals; 1, three rivals and chaos 2; 2, three hard rivals and chaos 3. Stage 3 is Overwick, with one Popcorn Rain per boss stage. Five medals per stage: `swift` (par time), `untouched` (no hearts lost), `chain` (chain of 5), `bonk` (a Ricochet KO), `wrecker` (80% of crates broken).

---

## 4. Module boundary map

```text
                      src/contracts/**   (frozen; imports nothing outside itself)
        ┌──────────────┬──────┴───────┬────────────────┐
     Lane A         Lane B          Lane C           Lane D
     src/sim     src/render      src/arenas       src/audio
                 src/art         src/ai           src/input
                                 src/modes        src/ui
        └──────────────┴──────┬───────┴────────────────┘
                 src/main.js  (integration only; the one place lanes meet)
```

| Directory | May import | Must not touch |
|---|---|---|
| `src/contracts` | itself | everything else |
| `src/sim` | contracts, sim | DOM, `three`, wall clock, `Math.random` |
| `src/art`, `src/render` | contracts, art, render, `three` | sim mutation, sim internals (`state.aux`) |
| `src/arenas` | contracts, arenas | DOM, `three` |
| `src/ai` | contracts, ai, arenas | sim internals, wall clock, `Math.random` |
| `src/modes` | contracts, modes, ai, arenas | a direct import of `src/sim` (injected instead) |
| `src/audio`, `src/input`, `src/ui` | contracts and their own directory | one another, `three` |
| `src/boot` | contracts, boot, `three` | lane directories |
| `src/main.js` | anything | — |

`tests/contracts/boundaries.test.js` enforces this table.

### Main-loop order (normative)

```text
per animation frame:
  dtMs = min(now - last, 100)
  acc += dtMs * renderer.getTimeScale()            // hitstop slows time, never skips ticks
  up to 5 times, while acc >= one tick:
    inputs = input.sample()                         // exactly once per tick
    ev     = match.update(inputs)
    input.handleEvents(ev)                          // clears consumed buffered presses
    prev = curr; curr = match.snapshot(); frameEvents.push(...ev)
  if 5 ticks ran and acc is still over: acc = 0     // no spiral of death
  renderer.render({prev, curr, alpha, events: frameEvents, dtMs})
  audio.handleEvents(frameEvents, curr); audio.update()
  ui.handleEvents(frameEvents); ui.update(curr, match.getView())
  ui.handleIntents(input.pollMenu())
```

The renderer's hitstop timer counts down in real `dtMs`, so a time scale of 0 always recovers. Hitstop changes when ticks run, never what they compute.

---

## 5. Frozen contracts

### 5.1 Freeze rules

- The four files below are the contract. They freeze when Card 1A merges; tag that commit `contracts-v1`.
- Wave 2 workers may not edit them. A needed change becomes a **serial integration card (CX)**: pause the train, bump `CONTRACT_VERSION`, change the contract and its tests, merge, rebase the open lanes.
- Validators reject **unknown keys**, so a lane cannot quietly extend a shape. Lane A's private data goes in `state.aux`, which must be JSON-safe and which no other lane may read.

### 5.2 Invariants

1. Y is up, right-handed, metres. The arena is centred on the origin in XZ. `boundsMin`/`boundsMax` enclose every solid, ramp and crate, with headroom above.
2. `pos` is the **bottom centre** of players, crates, pickups and the boss, and the **centre** of bombs and blasts.
3. Crates are 1 m cubes.
4. `state.players` always has length 4 and `players[i].id === i`. Slots of kind `off` have `active: false`.
5. Bombs, blasts, pickups and chains take ids from `state.nextId`, which never decreases. Ids are never reused.
6. Tier is 1, 2 or 3. Tier tables are indexed by `tier - 1`.
7. State is plain JSON: no class instances, `undefined`, `NaN` or `Infinity`. Nullable fields hold `null`.
8. `step()` advances exactly one tick. Its events carry the tick just completed, equal to `getState().tick`.
9. `getState()` is a live reference, read-only to callers and valid until the next `step()`. `snapshot()` is an independent deep copy.
10. Same `SimConfig`, same input sequence, same JS engine: identical `hash()` at every tick.
11. `InputFrame.pressed` holds buffered presses. The sim emits `input_consumed` when it acts on one, and the input layer clears that bit before the next sample.
12. Array index 0 of `CHAIN.multiplier` is a placeholder; the index is the chain count.
13. Only `src/modes` emits `match_phase`, `round_end` and `match_end`. Only `src/sim` emits the rest.
14. Mechanics never depend on render, audio or UI being present.

### 5.3 `src/contracts/constants.js`

```js
// FROZEN after Wave 1. Imports nothing. Units: metres and ticks (60 per second).
export const deepFreeze = (o) => {
  for (const v of Object.values(o)) if (v && typeof v === 'object') deepFreeze(v);
  return Object.freeze(o);
};

export const CONTRACT_VERSION = 1;
export const TITLE = 'FUSE RIOT';
export const TICK_RATE = 60;
export const DT = 1 / TICK_RATE;
export const MAX_PLAYERS = 4;
export const INPUT_BUFFER_TICKS = 6; // 100 ms
export const GRAVITY = 22;

export const BUTTON = deepFreeze({ BOMB: 1, GRAB: 2, PUMP: 4, DETONATE: 8, TAUNT: 16 });

export const ENUMS = deepFreeze({
  ArenaId: ['graybox', 'mossgear', 'tidelock', 'cinderkettle', 'nullspire'],
  CharId: ['tuggs', 'pipla', 'mox', 'dob'],
  SlotKind: ['human', 'bot', 'off'],
  Difficulty: ['easy', 'normal', 'hard'],
  Mode: ['battle', 'gauntlet'],
  PlayerAction: ['idle', 'run', 'place', 'grab', 'pump', 'throw', 'kick', 'stunned', 'ko', 'cheer'],
  BombPhase: ['resting', 'carried', 'airborne', 'sliding'],
  PickupKind: ['bombUp', 'fireUp', 'speedUp', 'heart', 'kick', 'remote', 'megaCore', 'hex'],
  CurseKind: ['slowpoke', 'butterfingers', 'leakyFuse'],
  SolidKind: ['floor', 'wall', 'pillar', 'bridge', 'crumble'],
  SolidStatus: ['intact', 'warning', 'gone'],
  RampRise: ['+x', '-x', '+z', '-z'],
  HazardKind: ['conveyor', 'bouncePad', 'lava', 'tide', 'gust'],
  Surface: ['floor', 'wall', 'crate', 'head', 'boss'],
  KoCause: ['blast', 'bonk', 'ringOut', 'hazard', 'ring', 'boss'],
  MutatorId: ['moonBoots', 'popcornRain', 'magnetMayhem', 'greasedFloor',
    'hotPotato', 'tiltQuake', 'twinFuse', 'bigNoggin'],
  RingPhase: ['idle', 'warn', 'shrink', 'final'],
  BossPhase: ['sleep', 'hunt', 'telegraph', 'attack', 'exposed', 'down'],
  BossAttack: ['slam', 'waxSpit', 'spin'],
  MatchPhase: ['intro', 'countdown', 'playing', 'suddenDeath', 'roundEnd', 'matchEnd'],
  RoundEndReason: ['lastStanding', 'draw', 'bossDown', 'teamWiped'],
  Medal: ['swift', 'untouched', 'chain', 'bonk', 'wrecker'],
  Award: ['mvp', 'chainBoss', 'bonkArtist', 'edgeLord'],
  Screen: ['title', 'modeSelect', 'setup', 'hud', 'pause', 'results', 'options'],
  UICommandType: ['start', 'resume', 'restart', 'quit', 'option'],
  OptionKey: ['musicVolume', 'sfxVolume', 'muted', 'reducedMotion'],
  MenuIntent: ['up', 'down', 'left', 'right', 'confirm', 'back', 'pause'],
  MusicState: ['silent', 'menu', 'battle', 'suddenDeath', 'boss', 'victory', 'defeat'],
});

export const PLAYER = deepFreeze({
  radius: 0.35, height: 1.3, speed: 4.6, speedPerUp: 0.45, maxSpeedUps: 5,
  accel: 60, decel: 50, stepHeight: 0.3, headZone: 0.45, grabReach: 0.9,
  startBombs: 1, maxBombs: 6, maxFireUps: 6, maxHearts: 3, invulnTicks: 90,
  creditTicks: 180, curseTicks: 600,
});

// Arrays are indexed by tier - 1.
export const BOMB = deepFreeze({
  radius: [0.32, 0.5, 0.75], blastRadius: [2.25, 3.25, 4.75], radiusPerFireUp: 0.35,
  pumpTicks: [0, 30, 75], overcookTicks: 120, carrySpeed: [1, 0.85, 0.65],
  fuseTicks: 150, minFuseAfterThrow: 45, throwSpeed: [9, 8, 7], throwUp: [5.5, 5.5, 6],
  restitution: 0.55, kickSpeed: 8, aimAssistDeg: 14,
});

export const BLAST = deepFreeze({
  expandTicks: 8, ttlTicks: 24, coreFraction: 0.4, maxActive: 32,
});

export const CHAIN = deepFreeze({
  staggerTicks: 5, windowTicks: 45, multiplier: [1, 1, 1.25, 1.5, 2, 2.5, 3],
  radiusPerLink: 0.08, maxRadiusScale: 1.4,
  overchargeAt: 5, overchargeTicks: 240, overchargeSpeed: 1.15,
});

export const BONK = deepFreeze({
  stunTicks: 45, hopUp: 7, speedKeep: 0.85, retargetRange: 6, retargetConeDeg: 60,
  damageFromHop: 2, damageFromTier: 3, sameVictimCooldown: 30, maxHops: 5,
});

export const SCORE = deepFreeze({
  ko: 100, ringOut: 150, bonkKo: 200, chainLink: 25, crate: 5, bossHit: 50,
});

export const SUDDEN_DEATH = deepFreeze({
  startAtRemaining: 2400, steps: 6, warnTicks: 120, shrinkTicks: 180, finalRadius: 2.5,
  collapseTicks: 300, graceTicks: 90, damageEvery: 60, solidWarnTicks: 120,
});

export const BOSS = deepFreeze({
  maxHp: 12, stageHp: [12, 8, 4], radius: 1.6, height: 3.6, speed: 1.8,
  exposeTier: 2, exposedTicks: 240,
  telegraphTicks: { slam: 60, waxSpit: 45, spin: 50 },
});

export const MUTATOR_WARN_TICKS = 120;
export const MUTATORS = deepFreeze({
  moonBoots: { name: 'Moon Boots', ticks: 720, gravityScale: 0.45 },
  popcornRain: { name: 'Popcorn Rain', ticks: 600, everyTicks: 45, dropHeight: 9, telegraphTicks: 60 },
  magnetMayhem: { name: 'Magnet Mayhem', ticks: 600, accel: 3 },
  greasedFloor: { name: 'Greased Floor', ticks: 600, tractionScale: 0.2 },
  hotPotato: { name: 'Hot Potato', ticks: 600, fuseScale: 0.5 },
  tiltQuake: { name: 'Tilt Quake', ticks: 600, accel: 2.5, turnTicks: 120 },
  twinFuse: { name: 'Twin Fuse', ticks: 600, offset: 2 },
  bigNoggin: { name: 'Big Noggin Hour', ticks: 720, headScale: 1.8 },
});

// Indexed by chaos level 0-3.
export const CHAOS_SCHEDULE = deepFreeze([
  { first: 0, every: 0, slots: 0 },
  { first: 1200, every: 2100, slots: 1 },
  { first: 1200, every: 1500, slots: 1 },
  { first: 600, every: 900, slots: 2 },
]);

export const CHARACTERS = deepFreeze({
  tuggs: { name: 'Tuggs Kettleby', shape: 'barrel', color: '#1FA6A0' },
  pipla: { name: 'Pipla Lampwick', shape: 'cone', color: '#8A5BE0' },
  mox: { name: 'Mox Ferrous', shape: 'horseshoe', color: '#F2762E' },
  dob: { name: 'Dob Parasol', shape: 'umbrella', color: '#E8C23A' },
});

export const ARENA_NAMES = deepFreeze({
  graybox: 'Graybox', mossgear: 'Mossgear Terrace', tidelock: 'Tidelock Baths',
  cinderkettle: 'Cinderkettle Foundry', nullspire: 'Nullspire Citadel',
});

const box = (id, kind, min, max, destructible = false) => ({
  id, kind, min: { x: min[0], y: min[1], z: min[2] }, max: { x: max[0], y: max[1], z: max[2] }, destructible,
});
const at = (x, y, z) => ({ x, y, z });

export const GRAYBOX_ARENA = deepFreeze({
  id: 'graybox', name: 'Graybox',
  boundsMin: at(-6.5, -1, -6.5), boundsMax: at(8.5, 6, 6.5),
  killY: -4, ringStartRadius: 9,
  spawns: [at(-5, 0, -5), at(5, 0, 5), at(5, 0, -5), at(-5, 0, 5)],
  solids: [
    box(1, 'floor', [-6.5, -1, -6.5], [6.5, 0, 6.5]),
    box(2, 'floor', [-1.5, 0, -1.5], [1.5, 1, 1.5]),
    box(3, 'pillar', [-3.5, 0, -3.5], [-2.5, 1.5, -2.5]),
    box(4, 'pillar', [2.5, 0, -3.5], [3.5, 1.5, -2.5]),
    box(5, 'pillar', [-3.5, 0, 2.5], [-2.5, 1.5, 3.5]),
    box(6, 'pillar', [2.5, 0, 2.5], [3.5, 1.5, 3.5]),
    box(7, 'crumble', [6.5, -0.5, -1], [8.5, 0, 1], true),
  ],
  ramps: [{ id: 1, min: at(-3.5, 0, -1), max: at(-1.5, 1, 1), rise: '+x' }],
  crates: [
    { id: 1, pos: at(0, 0, -4), loot: 'fireUp' }, { id: 2, pos: at(0, 0, 4), loot: 'bombUp' },
    { id: 3, pos: at(4, 0, 0), loot: 'speedUp' }, { id: 4, pos: at(-5, 0, 0), loot: null },
  ],
  hazards: [],
});
```

### 5.4 `src/contracts/types.js`

Schema language: a spec is a string base type with an optional trailing `?` for nullable, `[spec]` for an array, `[spec, n]` for an exact length, or an object with exact keys. Base types are `num`, `int`, `uint`, `bool`, `str`, `json`, `pid`, `tier`, `vec3`, `dir2`, any key of `ENUMS`, and any key of `SCHEMAS`.

```js
// FROZEN after Wave 1. Shapes, validators, factories and shared pure queries.
import {
  ENUMS, MAX_PLAYERS, PLAYER, SUDDEN_DEATH, BOSS, CHAOS_SCHEDULE, deepFreeze,
} from './constants.js';

export const SCHEMAS = deepFreeze({
  InputFrame: { moveX: 'num', moveZ: 'num', held: 'uint', pressed: 'uint' },
  BossCommand: { moveX: 'num', moveZ: 'num', attack: 'BossAttack?', targetPos: 'vec3?' },

  SolidDef: { id: 'uint', kind: 'SolidKind', min: 'vec3', max: 'vec3', destructible: 'bool' },
  RampDef: { id: 'uint', min: 'vec3', max: 'vec3', rise: 'RampRise' },
  CrateDef: { id: 'uint', pos: 'vec3', loot: 'PickupKind?' },
  // Active while periodTicks is 0, or (tick % periodTicks) < activeTicks.
  HazardDef: {
    id: 'uint', kind: 'HazardKind', min: 'vec3', max: 'vec3', dir: 'vec3', power: 'num',
    periodTicks: 'uint', activeTicks: 'uint',
  },
  ArenaDef: {
    id: 'ArenaId', name: 'str', boundsMin: 'vec3', boundsMax: 'vec3', killY: 'num',
    ringStartRadius: 'num', spawns: ['vec3', 4], solids: ['SolidDef'], ramps: ['RampDef'],
    crates: ['CrateDef'], hazards: ['HazardDef'],
  },

  PlayerSlot: { kind: 'SlotKind', charId: 'CharId', team: 'uint', difficulty: 'Difficulty' },
  MatchRules: {
    roundTicks: 'uint', startHearts: 'uint', chaos: 'uint', mutators: ['MutatorId'],
    suddenDeath: 'bool', friendlyFire: 'bool',
  },
  SimConfig: {
    seed: 'uint', arena: 'ArenaDef', slots: ['PlayerSlot', 4], rules: 'MatchRules', bossHp: 'uint',
  },
  MatchConfig: {
    mode: 'Mode', arenaId: 'ArenaId', seed: 'uint', slots: ['PlayerSlot', 4],
    roundsToWin: 'uint', stage: 'uint', rules: 'MatchRules',
  },

  PlayerStats: { bombs: 'uint', fire: 'uint', speed: 'uint', kick: 'bool', remote: 'bool', megaCore: 'bool' },
  CurseState: { kind: 'CurseKind', ticksLeft: 'uint' },
  PlayerState: {
    id: 'pid', active: 'bool', charId: 'CharId', team: 'uint', alive: 'bool',
    pos: 'vec3', vel: 'vec3', facing: 'dir2', grounded: 'bool',
    action: 'PlayerAction', actionTicks: 'uint',
    hearts: 'uint', invulnTicks: 'uint', stunTicks: 'uint', overchargeTicks: 'uint',
    carryingId: 'uint?', pumpTicks: 'uint', stats: 'PlayerStats', curse: 'CurseState?',
    points: 'num', kos: 'uint', ringOuts: 'uint', bonkKos: 'uint', bestChain: 'uint',
  },
  BombState: {
    id: 'uint', ownerId: 'pid?', tier: 'tier', phase: 'BombPhase', pos: 'vec3', vel: 'vec3',
    fuseTicks: 'uint', blastRadius: 'num', remote: 'bool', carrierId: 'pid?', hops: 'uint',
  },
  BlastState: {
    id: 'uint', ownerId: 'pid?', tier: 'tier', pos: 'vec3', radius: 'num', age: 'uint', chainId: 'uint',
  },
  CrateState: { id: 'uint', pos: 'vec3', alive: 'bool' },
  PickupState: { id: 'uint', kind: 'PickupKind', pos: 'vec3', age: 'uint' },
  SolidState: { id: 'uint', status: 'SolidStatus', ticks: 'uint' },
  ChainState: { id: 'uint', ownerId: 'pid?', count: 'uint', multiplier: 'num', ticksLeft: 'uint' },
  MutatorState: { id: 'MutatorId', ticksLeft: 'uint' },
  RingState: { phase: 'RingPhase', step: 'uint', radius: 'num', nextRadius: 'num', ticksLeft: 'uint' },
  BossState: {
    pos: 'vec3', vel: 'vec3', facing: 'dir2', hp: 'uint', maxHp: 'uint', stage: 'uint',
    phase: 'BossPhase', phaseTicks: 'uint', attack: 'BossAttack?', targetPos: 'vec3?',
  },
  SimState: {
    tick: 'uint', roundTicksLeft: 'uint', rng: 'uint', nextId: 'uint',
    players: ['PlayerState', 4], bombs: ['BombState'], blasts: ['BlastState'],
    crates: ['CrateState'], pickups: ['PickupState'], solids: ['SolidState'],
    chains: ['ChainState'], mutators: ['MutatorState'], nextMutator: 'MutatorState?',
    ring: 'RingState', boss: 'BossState?', aux: 'json',
  },

  MatchView: {
    mode: 'Mode', phase: 'MatchPhase', phaseTicksLeft: 'uint', round: 'uint', roundsToWin: 'uint',
    wins: ['uint', 4], roundWinnerId: 'pid?', matchWinnerId: 'pid?', stage: 'uint',
    medals: ['Medal'], awards: [{ award: 'Award', playerId: 'pid' }],
  },
  UICommand: { type: 'UICommandType', config: 'MatchConfig?', key: 'OptionKey?', value: 'num?' },
});

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const isUint = (v) => Number.isInteger(v) && v >= 0 && v <= 0xffffffff;
const isJson = (v) => v === null || typeof v === 'string' || typeof v === 'boolean' || isNum(v)
  || (Array.isArray(v) ? v.every(isJson) : isObj(v) && Object.values(v).every(isJson));

const BASE = {
  num: isNum, int: Number.isInteger, uint: isUint, json: isJson,
  bool: (v) => typeof v === 'boolean', str: (v) => typeof v === 'string',
  pid: (v) => isUint(v) && v < MAX_PLAYERS, tier: (v) => v === 1 || v === 2 || v === 3,
};
const VEC = { vec3: { x: 'num', y: 'num', z: 'num' }, dir2: { x: 'num', z: 'num' } };

/** Appends problems to `errors`. Unknown and missing keys are both errors. */
export function check(value, spec, path, errors) {
  if (Array.isArray(spec)) {
    if (!Array.isArray(value)) errors.push(`${path}: expected array`);
    else {
      if (spec.length > 1 && value.length !== spec[1]) errors.push(`${path}: expected length ${spec[1]}`);
      value.forEach((v, i) => check(v, spec[0], `${path}[${i}]`, errors));
    }
  } else if (typeof spec === 'object') {
    if (!isObj(value)) { errors.push(`${path}: expected object`); return errors; }
    for (const k of Object.keys(spec)) {
      if (!Object.hasOwn(value, k)) errors.push(`${path}.${k}: missing`);
      else check(value[k], spec[k], `${path}.${k}`, errors);
    }
    for (const k of Object.keys(value)) if (!Object.hasOwn(spec, k)) errors.push(`${path}.${k}: unknown key`);
  } else {
    const nullable = spec.endsWith('?');
    const base = nullable ? spec.slice(0, -1) : spec;
    if (nullable && value === null) return errors;
    if (BASE[base]) { if (!BASE[base](value)) errors.push(`${path}: expected ${spec}`); }
    else if (VEC[base]) check(value, VEC[base], path, errors);
    else if (ENUMS[base]) { if (!ENUMS[base].includes(value)) errors.push(`${path}: not a ${base}`); }
    else if (SCHEMAS[base]) check(value, SCHEMAS[base], path, errors);
    else errors.push(`${path}: unknown spec "${spec}"`);
  }
  return errors;
}

const uniqueIds = (list, label) => (new Set(list.map((e) => e.id)).size === list.length ? [] : [`${label}: duplicate ids`]);
const rulesOk = (r) => (r.chaos < CHAOS_SCHEDULE.length ? [] : ['rules.chaos: expected 0-3']);

/** Cross-field rules, run only once the shape is valid. */
const RULES = {
  InputFrame: (f) => (Math.hypot(f.moveX, f.moveZ) <= 1.0001 ? [] : ['InputFrame: move length > 1']),
  ArenaDef: (a) => {
    const e = [...uniqueIds(a.solids, 'solids'), ...uniqueIds(a.ramps, 'ramps'),
      ...uniqueIds(a.crates, 'crates'), ...uniqueIds(a.hazards, 'hazards')];
    for (const b of [...a.solids, ...a.ramps, ...a.hazards]) {
      if (!(b.min.x < b.max.x && b.min.y < b.max.y && b.min.z < b.max.z)) e.push(`box ${b.id}: min must be < max`);
    }
    if (a.ringStartRadius <= SUDDEN_DEATH.finalRadius) e.push('ringStartRadius: too small');
    if (a.killY >= a.boundsMin.y) e.push('killY: must be below boundsMin.y');
    return e;
  },
  SimConfig: (c) => [...RULES.ArenaDef(c.arena), ...rulesOk(c.rules)],
  MatchConfig: (c) => rulesOk(c.rules),
  SimState: (s) => {
    const e = [...uniqueIds(s.bombs, 'bombs'), ...uniqueIds(s.blasts, 'blasts'), ...uniqueIds(s.pickups, 'pickups')];
    s.players.forEach((p, i) => {
      if (p.id !== i) e.push(`players[${i}]: id mismatch`);
      if (p.carryingId !== null && !s.bombs.some((b) => b.id === p.carryingId && b.carrierId === i)) {
        e.push(`players[${i}]: carryingId has no matching bomb`);
      }
    });
    for (const x of [...s.bombs, ...s.blasts, ...s.pickups]) if (x.id >= s.nextId) e.push(`id ${x.id} >= nextId`);
    return e;
  },
};

/** @returns {string[]} empty when valid */
export function validate(schemaName, value) {
  if (!SCHEMAS[schemaName]) return [`unknown schema "${schemaName}"`];
  const errors = check(value, schemaName, schemaName, []);
  return errors.length || !RULES[schemaName] ? errors : RULES[schemaName](value);
}

export function assertValid(schemaName, value) {
  const errors = validate(schemaName, value);
  if (errors.length) throw new TypeError(errors.slice(0, 8).join('; '));
  return value;
}

export const createInputFrame = (over = {}) => ({ moveX: 0, moveZ: 0, held: 0, pressed: 0, ...over });

export const createMatchRules = (over = {}) => ({
  roundTicks: 7200, startHearts: 1, chaos: 2, mutators: [...ENUMS.MutatorId],
  suddenDeath: true, friendlyFire: true, ...over,
});

/** `kinds` example: ['human', 'bot', 'bot', 'off'] */
export const createSlots = (kinds, difficulty = 'normal') => kinds.map((kind, i) => ({
  kind, charId: ENUMS.CharId[i], team: i, difficulty,
}));

/** Tick-0 state for a config. Every lane can use it as a valid fixture. */
export function createInitialState(config) {
  assertValid('SimConfig', config);
  const { arena, rules, slots } = config;
  const v = (p) => ({ x: p.x, y: p.y, z: p.z });
  return {
    tick: 0, roundTicksLeft: rules.roundTicks, rng: config.seed >>> 0, nextId: 1,
    players: slots.map((slot, i) => {
      const s = arena.spawns[i];
      const len = Math.hypot(s.x, s.z) || 1;
      const active = slot.kind !== 'off';
      return {
        id: i, active, charId: slot.charId, team: slot.team, alive: active,
        pos: v(s), vel: { x: 0, y: 0, z: 0 }, facing: { x: -s.x / len, z: -s.z / len }, grounded: true,
        action: 'idle', actionTicks: 0,
        hearts: active ? rules.startHearts : 0, invulnTicks: 0, stunTicks: 0, overchargeTicks: 0,
        carryingId: null, pumpTicks: 0,
        stats: { bombs: PLAYER.startBombs, fire: 0, speed: 0, kick: false, remote: false, megaCore: false },
        curse: null, points: 0, kos: 0, ringOuts: 0, bonkKos: 0, bestChain: 0,
      };
    }),
    bombs: [], blasts: [],
    crates: arena.crates.map((c) => ({ id: c.id, pos: v(c.pos), alive: true })),
    pickups: [],
    solids: arena.solids.filter((s) => s.destructible).map((s) => ({ id: s.id, status: 'intact', ticks: 0 })),
    chains: [], mutators: [], nextMutator: null,
    ring: { phase: 'idle', step: 0, radius: arena.ringStartRadius, nextRadius: arena.ringStartRadius, ticksLeft: 0 },
    boss: config.bossHp === 0 ? null : {
      pos: { x: 0, y: groundHeightAt(arena, null, 0, 0, Infinity) ?? 0, z: 0 },
      vel: { x: 0, y: 0, z: 0 }, facing: { x: 0, z: 1 },
      hp: config.bossHp, maxHp: config.bossHp || BOSS.maxHp, stage: 1,
      phase: 'sleep', phaseTicks: 0, attack: null, targetPos: null,
    },
    aux: {},
  };
}

/** Seeded PRNG. Mutates holder.rng (a uint) and returns a number in [0, 1). */
export function rngNext(holder) {
  holder.rng = (holder.rng + 0x6d2b79f5) >>> 0;
  let t = holder.rng;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}

const canonical = (v) => {
  if (Array.isArray(v)) return `[${v.map(canonical).join(',')}]`;
  if (isObj(v)) return `{${Object.keys(v).sort().map((k) => `${k}:${canonical(v[k])}`).join(',')}}`;
  return JSON.stringify(v);
};

/** FNV-1a over key-sorted JSON. @returns {string} 8 hex characters */
export function hashState(state) {
  const text = canonical(state);
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193);
  return (h >>> 0).toString(16).padStart(8, '0');
}

const inXZ = (b, x, z) => x >= b.min.x && x <= b.max.x && z >= b.min.z && z <= b.max.z;

/** True once a destructible solid has fallen. `state` may be null for the pristine arena. */
export const isSolidGone = (state, id) => state !== null && state.solids.some((s) => s.id === id && s.status === 'gone');

export function rampHeightAt(ramp, x, z) {
  const { min, max, rise } = ramp;
  const t = rise[1] === 'x' ? (x - min.x) / (max.x - min.x) : (z - min.z) / (max.z - min.z);
  return min.y + (max.y - min.y) * Math.min(1, Math.max(0, rise[0] === '+' ? t : 1 - t));
}

/** Highest standable surface at (x, z) no higher than fromY + stepHeight, or null over a void. */
export function groundHeightAt(arena, state, x, z, fromY) {
  const limit = fromY + PLAYER.stepHeight;
  let best = null;
  const offer = (y) => { if (y <= limit && (best === null || y > best)) best = y; };
  for (const s of arena.solids) if (inXZ(s, x, z) && !isSolidGone(state, s.id)) offer(s.max.y);
  for (const r of arena.ramps) if (inXZ(r, x, z)) offer(rampHeightAt(r, x, z));
  if (state) {
    for (const c of state.crates) {
      if (c.alive && Math.abs(x - c.pos.x) <= 0.5 && Math.abs(z - c.pos.z) <= 0.5) offer(c.pos.y + 1);
    }
  }
  return best;
}

/** Slab test for the segment a-b against an axis-aligned box. Grazing contact does not count. */
export function segmentHitsBox(a, b, min, max) {
  let t0 = 0;
  let t1 = 1;
  for (const k of ['x', 'y', 'z']) {
    const d = b[k] - a[k];
    if (Math.abs(d) < 1e-9) {
      if (a[k] <= min[k] || a[k] >= max[k]) return false;
    } else {
      const u = (min[k] - a[k]) / d;
      const w = (max[k] - a[k]) / d;
      t0 = Math.max(t0, Math.min(u, w));
      t1 = Math.min(t1, Math.max(u, w));
    }
  }
  return t1 - t0 > 1e-9;
}

/** The one occlusion rule, shared by blasts and AI. Solids block; ramps and crates do not. */
export const isOccluded = (arena, state, from, to) => arena.solids.some(
  (s) => !isSolidGone(state, s.id) && segmentHitsBox(from, to, s.min, s.max),
);
```

### 5.5 `src/contracts/events.js`

Every event is a flat object: `{ type, tick, ...payload }`. Names are `snake_case`.

```js
// FROZEN after Wave 1. The only channel from simulation to presentation.
import { deepFreeze } from './constants.js';
import { check } from './types.js';

export const EVENT_SCHEMAS = deepFreeze({
  // Emitted by src/sim
  input_consumed: { playerId: 'pid', button: 'uint' },
  footstep: { playerId: 'pid', pos: 'vec3' },
  taunt: { playerId: 'pid' },
  bomb_placed: { bombId: 'uint', ownerId: 'pid?', pos: 'vec3', tier: 'tier' },
  bomb_grabbed: { bombId: 'uint', playerId: 'pid' },
  bomb_pumped: { bombId: 'uint', playerId: 'pid', tier: 'tier' },
  bomb_thrown: { bombId: 'uint', playerId: 'pid', pos: 'vec3', vel: 'vec3' },
  bomb_kicked: { bombId: 'uint', playerId: 'pid', pos: 'vec3' },
  bomb_bounced: { bombId: 'uint', pos: 'vec3', speed: 'num', surface: 'Surface' },
  head_bonk: { bombId: 'uint', playerId: 'pid', byId: 'pid?', pos: 'vec3', hops: 'uint' },
  blast: {
    blastId: 'uint', bombId: 'uint', ownerId: 'pid?', pos: 'vec3', radius: 'num', tier: 'tier',
    chainId: 'uint', chainIndex: 'uint', multiplier: 'num',
  },
  chain_ended: { chainId: 'uint', ownerId: 'pid?', count: 'uint', multiplier: 'num', points: 'num' },
  overcharged: { playerId: 'pid', ticks: 'uint' },
  crate_broken: { crateId: 'uint', pos: 'vec3', byId: 'pid?' },
  pickup_spawned: { pickupId: 'uint', kind: 'PickupKind', pos: 'vec3' },
  pickup_taken: { pickupId: 'uint', kind: 'PickupKind', playerId: 'pid' },
  curse_changed: { playerId: 'pid', fromId: 'pid?', kind: 'CurseKind?' },
  player_launched: { playerId: 'pid', pos: 'vec3', surface: 'Surface' },
  player_stunned: { playerId: 'pid', byId: 'pid?', ticks: 'uint' },
  player_hurt: { playerId: 'pid', byId: 'pid?', cause: 'KoCause', hearts: 'uint', pos: 'vec3' },
  player_ko: { playerId: 'pid', byId: 'pid?', cause: 'KoCause', pos: 'vec3' },
  solid_changed: { solidId: 'uint', status: 'SolidStatus' },
  mutator_warned: { mutatorId: 'MutatorId', ticks: 'uint' },
  mutator_started: { mutatorId: 'MutatorId', ticks: 'uint' },
  mutator_ended: { mutatorId: 'MutatorId' },
  drop_warned: { pos: 'vec3', ticks: 'uint' },
  ring_changed: { phase: 'RingPhase', radius: 'num', nextRadius: 'num', ticks: 'uint' },
  boss_changed: { phase: 'BossPhase', attack: 'BossAttack?', stage: 'uint', targetPos: 'vec3?' },
  boss_hit: { byId: 'pid?', damage: 'uint', hp: 'uint', pos: 'vec3' },
  // Emitted by src/modes
  match_phase: { phase: 'MatchPhase', round: 'uint' },
  round_end: { winnerId: 'pid?', reason: 'RoundEndReason' },
  match_end: { winnerId: 'pid?' },
});

export const EVENT_TYPES = Object.freeze(Object.keys(EVENT_SCHEMAS));
export const MATCH_EVENT_TYPES = Object.freeze(['match_phase', 'round_end', 'match_end']);
export const SIM_EVENT_TYPES = Object.freeze(EVENT_TYPES.filter((t) => !MATCH_EVENT_TYPES.includes(t)));

/** @returns {string[]} empty when valid */
export function validateEvent(event) {
  if (event === null || typeof event !== 'object') return ['event: expected object'];
  if (!Object.hasOwn(EVENT_SCHEMAS, event.type)) return [`event: unknown type "${event.type}"`];
  return check(event, { type: 'str', tick: 'uint', ...EVENT_SCHEMAS[event.type] }, event.type, []);
}

/** Builds and validates an event. Throws TypeError on any mismatch. */
export function makeEvent(type, tick, payload = {}) {
  const event = { ...payload, type, tick };
  const errors = validateEvent(event);
  if (errors.length) throw new TypeError(errors.join('; '));
  return event;
}
```

### 5.6 `src/contracts/interfaces.js`

```js
// FROZEN after Wave 1. Method lists, module locations and signatures.
import { deepFreeze } from './constants.js';

/**
 * @typedef {object} Sim
 * @property {(inputs: (object|null)[], bossCommand?: object|null) => object[]} step
 *   inputs has length 4; null means neutral. Returns this tick's events in emission order.
 * @property {() => object} getState   live SimState, read-only to callers
 * @property {() => object} snapshot   independent deep copy
 * @property {() => string} hash       hashState(getState())
 *
 * @typedef {object} Renderer
 * @property {(arena: object) => void} loadArena   disposes the previous arena
 * @property {(frame: {prev: object, curr: object, alpha: number, events: object[], dtMs: number}) => void} render
 * @property {(width: number, height: number, dpr: number) => void} resize
 * @property {() => number} getTimeScale   0..1, below 1 only during hitstop
 * @property {() => {geometries: number, textures: number, drawCalls: number, pooledActive: number}} getStats
 * @property {(on: boolean) => void} setReducedMotion
 * @property {() => void} dispose
 *
 * @typedef {object} AudioSystem
 * @property {() => Promise<void>} unlock   call from a user gesture; safe to repeat
 * @property {(events: object[], state: object) => void} handleEvents
 * @property {(state: string) => void} setMusic   a MusicState
 * @property {() => void} update   runs the lookahead scheduler
 * @property {(bus: 'music'|'sfx', value: number) => void} setVolume   0..1
 * @property {(muted: boolean) => void} setMuted
 * @property {() => {voices: number, fuseVoices: number, music: string}} getStats
 * @property {() => void} dispose
 *
 * @typedef {object} InputSource
 * @property {() => (object|null)[]} sample   four InputFrames; call once per sim tick
 * @property {(events: object[]) => void} handleEvents   clears presses named by input_consumed
 * @property {() => string[]} pollMenu   MenuIntents since the last call
 * @property {() => string[]} listDevices
 * @property {(playerId: number, deviceId: string|null) => void} assign
 * @property {() => void} dispose
 *
 * @typedef {object} UI
 * @property {(screen: string, data?: object) => void} showScreen
 * @property {() => string} getScreen
 * @property {(state: object, view: object) => void} update
 * @property {(events: object[]) => void} handleEvents
 * @property {(intents: string[]) => void} handleIntents
 * @property {() => void} dispose
 *
 * @typedef {object} Match
 * @property {(humanInputs: (object|null)[]) => object[]} update   one tick; steps the sim only in live phases
 * @property {() => object} getState
 * @property {() => object} snapshot
 * @property {() => object} getView   a MatchView
 * @property {() => object} getArena  the ArenaDef of the current round
 * @property {() => void} dispose
 *
 * @typedef {object} Bot
 * @property {(state: object) => object} think   returns an InputFrame; never mutates state
 *
 * @typedef {object} BossBrain
 * @property {(state: object) => object} think   returns a BossCommand; never mutates state
 */

export const INTERFACES = deepFreeze({
  Sim: ['step', 'getState', 'snapshot', 'hash'],
  Renderer: ['loadArena', 'render', 'resize', 'getTimeScale', 'getStats', 'setReducedMotion', 'dispose'],
  AudioSystem: ['unlock', 'handleEvents', 'setMusic', 'update', 'setVolume', 'setMuted', 'getStats', 'dispose'],
  InputSource: ['sample', 'handleEvents', 'pollMenu', 'listDevices', 'assign', 'dispose'],
  UI: ['showScreen', 'getScreen', 'update', 'handleEvents', 'handleIntents', 'dispose'],
  Match: ['update', 'getState', 'snapshot', 'getView', 'getArena', 'dispose'],
  Bot: ['think'],
  BossBrain: ['think'],
});

/** Where each lane must export its factories, and the argument each one takes. */
export const FACTORIES = deepFreeze({
  createSim: { module: 'src/sim/index.js', returns: 'Sim', args: 'SimConfig' },
  createRenderer: { module: 'src/render/index.js', returns: 'Renderer', args: '{canvas, reducedMotion, glFactory?}' },
  createBot: { module: 'src/ai/index.js', returns: 'Bot', args: '{playerId, difficulty, seed, arena}' },
  createBossBrain: { module: 'src/ai/index.js', returns: 'BossBrain', args: '{seed, arena}' },
  createMatch: { module: 'src/modes/index.js', returns: 'Match', args: 'MatchConfig, {createSim}' },
  createAudio: { module: 'src/audio/index.js', returns: 'AudioSystem', args: '{contextFactory, storage}' },
  createInput: { module: 'src/input/index.js', returns: 'InputSource', args: '{target, getGamepads, storage}' },
  createUI: { module: 'src/ui/index.js', returns: 'UI', args: '{root, onCommand, storage}' },
});
// src/arenas/index.js additionally exports getArena(id) => ArenaDef and listArenas() => ArenaId[]
// (the four playable arenas in Gauntlet order, without 'graybox').

/** Throws if `object` lacks any method of the named interface. Returns the object. */
export function assertImplements(name, object) {
  if (!INTERFACES[name]) throw new TypeError(`unknown interface "${name}"`);
  const missing = INTERFACES[name].filter((m) => typeof object?.[m] !== 'function');
  if (missing.length) throw new TypeError(`${name} is missing: ${missing.join(', ')}`);
  return object;
}
```

---

## 6. Wave 1 — Card 1A `wave1-foundation`

**Outcome:** opening `index.html` through a static server shows a playable graybox: one character walks, drops a bomb, and it blasts crates. Contracts, verification and boundary tests are in place. One local DeepSeek card, one PR.

### Pre-flight (operator, before the card)

1. Seed `vendor/three/three.module.min.js` (r170), `vendor/three/LICENSE` and `docs/BLUEPRINT.md` on `main`.
2. Register the manifest: `max_slots: 4`, `max_changed_files: 40`, the protected paths below, verification entry `verify.sh`.
3. Point `base_source_dir` at a crew-readable copy of the base, without `checkout/`, `state.json` or the token.
4. Confirm `:8012` is healthy. Leave its GPU assignment alone.

### Paths

**allowed_paths**

```text
index.html
package.json
README.md
verify.sh
src/main.js
src/contracts/**
src/boot/**
tools/**
tests/contracts/**
tests/boot/**
```

**protected_paths**

```text
vendor/**
docs/**
.github/**
LICENSE
```

### Expected files

| File | Purpose |
|---|---|
| `package.json` | `{"name":"fuse-riot","private":true,"type":"module"}`, no dependencies |
| `index.html` | Importmap, full-window canvas, controls hint, visible error box |
| `README.md` | How to serve, controls, how to verify |
| `verify.sh`, `tools/verify-inner.sh` | Sandboxed verification |
| `tools/three-loader.mjs` | Lets Node resolve the bare specifier `three` |
| `src/contracts/{constants,types,events,interfaces}.js` | Section 5, verbatim |
| `src/boot/loop.js` | `createFixedLoop({step, render, getTimeScale})` returning `{advance(dtMs)}`, no DOM |
| `src/boot/graybox-sim.js` | `createGrayboxSim(config)`, a stub implementing `Sim` |
| `src/boot/graybox-view.js` | `createGrayboxView({canvas})`, a stub implementing `Renderer` |
| `src/boot/keyboard.js` | `createKeyboard({target})`, a stub implementing `InputSource` |
| `src/main.js` | Wires the stubs in the section 4 loop order |
| `tests/contracts/{contracts,boundaries,hygiene}.test.js` | See below |
| `tests/boot/graybox.test.js` | See below |

### Tooling files (copy verbatim)

`verify.sh`

```bash
#!/usr/bin/env bash
# Runs all checks offline inside bubblewrap. The workspace is mounted read-only at /work.
set -euo pipefail
ROOT="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd -P)"
NODE_RT="/wx/programs/crew/dsh-test/runtime"
NODE_BIN="$NODE_RT/node-v24.24.0-linux-x64/bin"

command -v bwrap >/dev/null || { echo "verify: bwrap not found" >&2; exit 2; }
[ -x "$NODE_BIN/node" ] || { echo "verify: node not found at $NODE_BIN" >&2; exit 2; }

exec bwrap \
  --die-with-parent --new-session --unshare-net --unshare-pid \
  --ro-bind /usr /usr --ro-bind /bin /bin --ro-bind /lib /lib --ro-bind /lib64 /lib64 \
  --ro-bind /etc /etc --proc /proc --dev /dev --tmpfs /tmp \
  --ro-bind "$NODE_RT" "$NODE_RT" \
  --ro-bind "$ROOT" /work --chdir /work \
  --clearenv --setenv PATH "$NODE_BIN:/usr/bin:/bin" --setenv HOME /tmp --setenv LANG C.UTF-8 \
  /bin/bash /work/tools/verify-inner.sh
```

`tools/verify-inner.sh`

```bash
#!/usr/bin/env bash
# Runs inside the sandbox. Do not call directly; use verify.sh.
set -euo pipefail

echo "== node $(node --version)"
test -s index.html
test -s vendor/three/three.module.min.js

echo "== syntax"
find src tools tests -type f \( -name '*.js' -o -name '*.mjs' \) -print0 | xargs -0 -n1 node --check

echo "== banned franchise word"
if grep -rIilE --exclude-dir=.git --exclude-dir=vendor 'bomber[ _-]?man' .; then
  echo "verify: banned word found in the files above" >&2
  exit 1
fi

echo "== tests"
node --import ./tools/three-loader.mjs --test 'tests/**/*.test.js'
```

`tools/three-loader.mjs`

```js
// Node has no importmap, so map the bare specifier "three" to the vendored build.
import { registerHooks } from 'node:module';

const url = new URL('../vendor/three/three.module.min.js', import.meta.url).href;
registerHooks({
  resolve(specifier, context, nextResolve) {
    return specifier === 'three' ? { url, format: 'module', shortCircuit: true } : nextResolve(specifier, context);
  },
});
```

`index.html` importmap, placed before any module script:

```html
<script type="importmap">{ "imports": { "three": "./vendor/three/three.module.min.js" } }</script>
<script type="module" src="./src/main.js"></script>
```

### Graybox scope

In: move at `PLAYER.speed`; stay on ground using `groundHeightAt`; block against solids and crates; place one tier 1 bomb; blast after `BOMB.fuseTicks`; break crates in range; hurt an unoccluded player, then respawn at spawn with `invulnTicks`; emit contract events.

Out: grab, pump, throw, chains, mutators, ring, AI, audio, menus, arenas. Those are Wave 2.

### Acceptance tests

1. `verify.sh` exits 0 on the host as `crew`, with no network.
2. **contracts.test.js:** every spec string in `SCHEMAS` and `EVENT_SCHEMAS` resolves; `GRAYBOX_ARENA` and `createInitialState()` validate; validators reject an unknown key, a missing key, `NaN`, a bad enum value, a duplicate id and a move vector longer than 1; `makeEvent` round-trips one event and throws on a bad payload; constants are deeply frozen; tier tables have length 3; `hashState` ignores key order and changes with content; `rngNext` repeats for equal seeds and stays in [0, 1); `groundHeightAt` returns 0 on the floor, 1 on the platform, 0.5 midway up the ramp and `null` off the edge; `isOccluded` is true through a pillar and false in the open; `assertImplements` names missing methods.
3. **boundaries.test.js:** scans every import under `src/` against the section 4 table. Also fails if `src/sim`, `src/ai`, `src/arenas` or `src/modes` contain `Math.random`, `Date.now`, `performance.now`, `setTimeout`, `document.` or `window.`. Missing lane directories pass.
4. **hygiene.test.js:** `index.html` has the importmap before the first module script; `index.html` and `src/` contain no `http://` or `https://`; `package.json` has no dependencies; `import('three')` works and `REVISION === '170'`.
5. **graybox.test.js:** the stub satisfies `Sim`; 600 idle ticks keep the state valid; holding right moves the player and never leaves the arena; a placed bomb emits `bomb_placed`, then `blast` exactly 150 ticks later; a crate in range breaks; two runs with the same inputs give equal hashes; `createFixedLoop` runs 60 ticks for 1000 ms in 10 ms slices, at most 5 ticks for one 1000 ms slice, and none at time scale 0.

**Manual gate at review (needs a browser):** the graybox renders, WASD and Space work, the console is clean.

---

## 7. Wave 2 — four parallel cards

### Common to all four

- Start from the `contracts-v1` commit. Read `docs/BLUEPRINT.md` sections 1–5 and your own card.
- **Protected for every lane:** `vendor/**`, `docs/**`, `src/contracts/**`, `src/boot/**`, `src/main.js`, `index.html`, `package.json`, `README.md`, `verify.sh`, `tools/**`, `tests/contracts/**`, `tests/boot/**`, and every other lane's paths.
- Do not import another lane. Use contract factories and local fakes.
- Do not edit `src/main.js` to show off your work. A lane may add one `demo.html` inside its own source directory with its own relative importmap.
- `verify.sh` must stay green. Each lane's own tests should finish within 30 s.
- Blocked by a contract? Stop, leave the contract alone, and describe the smallest needed change in the PR. That becomes card CX.

| Card | allowed_paths |
|---|---|
| **2A** | `src/sim/**`, `tests/sim/**` |
| **2B** | `src/render/**`, `src/art/**`, `tests/render/**` |
| **2C** | `src/arenas/**`, `src/ai/**`, `src/modes/**`, `tests/arenas/**`, `tests/ai/**` |
| **2D** | `src/audio/**`, `src/input/**`, `src/ui/**`, `tests/audio/**`, `tests/ui/**` |

No path appears twice. Art tests go in `tests/render/`, mode tests in `tests/arenas/modes/`, input tests in `tests/ui/input/`.

### Card 2A — `wave2-sim`

**Build:** `createSim(config)` in `src/sim/index.js`, implementing all of section 3 except bot decisions, match flow and boss decisions. The sim executes `BossCommand`s: movement, telegraphs, attacks, exposure and damage.

**Suggested files:** `index.js`, `step.js`, `movement.js`, `collision.js`, `bombs.js`, `blasts.js`, `chains.js`, `bonk.js`, `pickups.js`, `hazards.js`, `mutators.js`, `ring.js`, `boss.js`.

**Fixed tick order:** 1 timers and mutator schedule → 2 player inputs and actions → 3 player movement → 4 hazards → 5 bomb movement and bonks → 6 fuses → 7 detonation queue in id order → 8 blast damage → 9 pickups and curses → 10 boss → 11 ring → 12 KOs and ring-outs → 13 cleanup. Players are processed by id, everything else by array order.

**Acceptance tests**

1. *Determinism:* 3,600 ticks of seeded random input run twice give equal hashes every 60 ticks. `snapshot()` is not changed by later steps.
2. *Movement:* corner sliding, a 0.3 m step, ramp climb and descent, no tunnelling at the highest reachable speed, walking under a bridge.
3. *Tiers:* tier changes at exactly 30 and 75 pump ticks; overcook detonates 120 ticks after tier 3; carry speeds match the table; only tier 3 breaks destructible solids.
4. *Blast:* a player at 0.99 radius is hurt and at 1.05 is not, measured from the blast centre to the nearest point of the body; a pillar protects; one blast never hurts the same player twice.
5. *Chains:* five bombs in a row detonate 5 ticks apart with one `chainId`, indices 1–5, multipliers 1, 1.25, 1.5, 2, 2.5, and one `overcharged`. Forty bombs respect the cap of 32 active blasts and all still detonate.
6. *Bonk:* the first hop stuns only; the bomb retargets a second player and that hop deals a heart with cause `bonk`; the same-victim cooldown holds; a mid-air grab transfers ownership.
7. *Mutators:* one test per mutator for its exact effect and its clean removal; no repeats within a bag; warnings precede starts by 120 ticks; chaos 0 never fires.
8. *Ring:* radii per step match a linear plan; damage timing follows 90 then 60; the round is decided within 900 ticks of the clock reaching zero.
9. *Boss:* tier 1 cannot expose it, tier 2 can; blasts do no damage unless exposed; stages change at 8 and 4 HP.
10. *Ring-out:* falling KOs, with credit inside 180 ticks and none after.
11. *Soak:* 10 matches with four scripted seeded bots living in `tests/sim/helpers/`, covering every chaos level and all mutators. Zero validation errors (sampled every 30 ticks), zero invalid events, zero non-finite values, no live player outside the bounds plus 3 m, every match ends, average step under 1 ms.

### Card 2B — `wave2-render`

**Build:** `createRenderer({canvas, reducedMotion, glFactory})` in `src/render/index.js`, plus `src/art` for geometry, canvas textures, themes and characters. `glFactory` lets tests inject a fake WebGL renderer; by default it builds `THREE.WebGLRenderer`.

**Suggested files:** `render/{index,scene,camera,hitstop,interpolate,shadows,arena-mesh}.js`, `render/vfx/{pool,blast,shards,sparks,ring}.js`, `art/{themes,textures,characters,bombs,crates,pickups,boss}.js`.

**Requirements**

- Draws any valid `ArenaDef`. All five `ArenaId`s have a theme, `graybox` a plain one.
- Interpolates `prev` to `curr` by entity id. New entities appear at `curr`. A player moving more than 2 m in one tick snaps.
- Four distinct characters per section 2.1, the boss with three melt stages, and all bomb tiers, pickups, crates, hazards, warnings and ring states.
- All VFX are pooled and preallocated: 32 blasts, 256 shards, 512 sparks. An exhausted pool recycles its oldest entry and never allocates.
- Hitstop lasts 50 ms on a KO, tier 3 blast or Ricochet KO, does not stack, and is followed by 200 ms of immunity. Shake scales with tier and decays within 400 ms. Reduced motion disables shake, hitstop and flashes.
- Budgets at four players mid-chaos: under 250 draw calls, under 300k triangles, DPR capped at 2, one shadow-casting light at 1024².
- The blast shell and floor ring reach exactly `radius` from the event.

**Acceptance tests**

1. `assertImplements('Renderer', …)` passes with a fake GL renderer and no DOM.
2. Every arena theme, character, tier, pickup and boss stage builds with finite positions and non-empty bounds.
3. *Silhouettes:* no two characters share a height-to-width ratio within 10%, and no character's head geometry is a sphere.
4. Interpolation: midpoint at alpha 0.5, the snap rule, entity add and remove.
5. Pools: 200 `blast` events in one frame cause no new geometries or materials after warm-up.
6. Loading each arena twice, then `dispose()`, returns geometry and texture counts to zero using dispose spies.
7. Hitstop: time scale falls below 1 on a tier 3 blast, recovers after 50 ms of `dtMs`, and stays at 1 with reduced motion.
8. Shadows: an airborne bomb's decal sits at `groundHeightAt` below it, and hides over a void.
9. The camera keeps all four players inside the frustum for spread and clustered positions at 16:9, 4:3 and 9:16.
10. Rendering 300 frames never mutates `prev` or `curr` (hash before and after).

Textures drawn with canvas need a guard: with no `document`, fall back to a flat-colour `DataTexture`.

### Card 2C — `wave2-world`

**Build:** `getArena` and `listArenas` in `src/arenas/index.js`; `createBot` and `createBossBrain` in `src/ai/index.js`; `createMatch(config, {createSim})` in `src/modes/index.js`.

**AI:** a 0.5 m danger grid, layered by elevation, storing the earliest tick each cell becomes deadly. It covers bomb fuses, chain reactions, blasts (via `isOccluded`), popcorn telegraphs, hazards, boss telegraphs and the ring. A* runs over walkable cells, then a utility choice: survive > escape ring > grab pickup > attack > break crates > roam.

| | Easy | Normal | Hard |
|---|---|---|---|
| Reaction delay (ticks) | 30 | 15 | 6 |
| Danger look-ahead (ticks) | 60 | 120 | 180 |
| Max pump tier used | 1 | 2 | 3 |
| Aim error | ±25° | ±10° | ±3° |
| Deliberate bonks and chains | No | Bonks | Both |

**Match flow:** `intro` 120 ticks → `countdown` 180 → `playing` → `suddenDeath` once the ring leaves `idle` → `roundEnd` 180 → next `intro` or `matchEnd`. The sim steps only in `playing` and `suddenDeath`. Every round gets a new sim with a seed derived from the match seed and round number. The match combines human inputs with bot inputs, and forwards sim events followed by its own.

**Acceptance tests**

1. All four arenas pass `validate('ArenaDef')`, are at most 24 × 24 m, have at least 12 crates, two elevations at least 1 m apart, one destructible solid and their section 2.3 hazards.
2. *Reachability:* flood fill joins all four spawns and every pickup location, both pristine and with all destructible solids gone. No crate within 1.5 m of a spawn. Spawns are at least 6 m apart.
3. *Fairness:* the walking distance from each spawn to the centre varies by no more than 15%.
4. *Danger map:* cells behind a pillar are safe, chained bombs inherit the earlier time, cells outside the next ring radius become deadly.
5. *Bots:* always return a valid `InputFrame`, never mutate state, repeat exactly with the same seed, and leave a blast zone in time in at least 95% of 200 seeded escapable cases on Normal and Hard.
6. *Speed:* four Hard bots average under 2 ms per tick together.
7. *Match flow* (fake sim in `tests/arenas/modes/`): every transition, the draw rule, best-of-N wins, frozen sim outside live phases, valid `MatchView` on every tick, correct awards.
8. *Gauntlet:* four stages in order, stage 3 sets `bossHp`, and each medal has a passing and a failing case.
9. *Boss brain:* valid commands, attacks limited by stage, no attack while `exposed`, at least 90 ticks between attacks.

Hard-beats-Easy is checked at integration, because this lane has no real sim.

### Card 2D — `wave2-senses`

**Build:** `createAudio` in `src/audio/index.js`, `createInput` in `src/input/index.js`, `createUI` in `src/ui/index.js`.

**Audio**

- SFX and music buses → compressor (−12 dB, 6:1, 3 ms/80 ms) → master. At most 24 SFX voices with priority stealing, at most 4 fuse voices. Pan follows world X.
- SFX cover every event in `SIM_EVENT_TYPES` through one lookup table; intentionally silent events are listed explicitly. The blast has a 95→28 Hz sub, a soft-clipped mid and a noise crack. Chain links rise one semitone each, up to 12, and duck the music by 3 dB.
- Music: a 25 ms lookahead scheduler working 100 ms ahead, with lead, bass, chord/arp and drum voices. `menu` 118 BPM, `battle` 136, `suddenDeath` 160 and up two semitones, `boss` 144 in D minor, plus `victory` and `defeat` stingers. Changes land on bar lines. All melodies are original.
- With no context available, a null backend keeps every method safe.

**Input**

- Keyboard: P1 WASD, Space bomb, E grab, Left Shift pump, Q detonate, T taunt. P2 arrows, Enter bomb, `.` grab, `/` pump, `,` detonate, `;` taunt.
- Gamepad: standard mapping, radial dead zone 0.18, hot-plug. Touch: floating left stick and four pill buttons, shown only after a touch.
- `pressed` stays set for 6 samples or until `input_consumed`. Blur and disconnect release everything.

**UI**

- DOM overlay in rounded-pill console style. Screens: title, mode select, setup, HUD, pause, results, options.
- HUD: four player pills (portrait colour, hearts, wins, power-ups, overcharge), timer, mutator banner with countdown, chain counter that grows with the multiplier, ring warning, boss bar.
- Everything works by keyboard, gamepad and touch. Colour is never the only signal. Text contrast is at least 4.5:1. Live HUD nodes are created once and then updated.

**Acceptance tests**

1. All three factories satisfy their interfaces using fakes, with no browser globals.
2. Audio: 500 events in one tick keep voices at or below 24; fuse voices return to 0 after their bombs end; chain pitch rises then caps; music changes only on a bar line; volume and mute persist; `unlock()` twice is safe; every scheduled time and gain is finite; a node-count fake shows no leak across 60 s.
3. Input: buffering lasts exactly 6 samples; `input_consumed` clears only its own bit; holding never repeats a press; diagonals have length at most 1; the dead zone is radial; blur releases keys; two keyboard players work together.
4. UI: every screen is reachable and escapable by `MenuIntent`s; `start` emits a `UICommand` with a valid `MatchConfig`; 600 HUD updates create no DOM nodes after the first; the results screen shows awards.
5. No text in `src/ui` names another game, and the title comes from `TITLE`.

---

## 8. Merge train and later waves

```text
seed vendor + docs → 1A → tag contracts-v1 → [2A | 2B | 2C | 2D in parallel]
                                               │ merge one at a time
                                               ▼
                              I1 integration → visual gate → Wave 3 polish loops
```

**Rules**

1. First green, first in. If several are ready together, use **2A → 2C → 2B → 2D**: rules first, then what drives them, then presentation.
2. Before each merge, rebase on current `main`, rerun `verify.sh`, and review that exact SHA.
3. Any diff outside `allowed_paths` is rejected without review.
4. One retry by the local worker with the failing output attached. After a second failure, escalate to a wave-boundary reviewer.
5. A CX contract card stops the train. Nothing else merges until it lands and open lanes rebase.

**Card I1 `wave2-integration` (serial)**

- Allowed: `src/main.js`, `index.html`, `README.md`, `tests/integration/**`. It may delete `src/boot/graybox-*.js`, `src/boot/keyboard.js` and `tests/boot/graybox.test.js`, moving the fixed-loop tests to `tests/integration/`. It keeps `src/boot/loop.js`.
- Wires the section 4 loop, UI commands, pause, options and music state.
- Tests: the real `createMatch` with the real `createSim` and real bots for 10 matches over all four arenas; a full Gauntlet reaches the boss; Hard wins at least 65% of 40 seeded duels against Easy; a recorded input log replays to the same final hash.
- Bugs found inside a lane become follow-up cards for that lane, not fixes inside I1.

**Visual gate (operator machine with a real browser):** title, each arena mid-fight, a five-link chain, the ring at step 4, the boss exposed, a phone-sized viewport. Zero console errors, 60 fps on a mid-range laptop.

**Wave 3:** batch findings from the gate into four cards reusing the Wave 2 path sets. Themes, in order: game feel, readability under chaos, AI personality, audio mix, unlockable skins and a bonus arena. Repeat until the gate passes with no major findings.

---

## 9. Pitfalls and prepared solutions

| # | Pitfall | Prepared solution |
|---|---|---|
| 1 | Node cannot resolve bare `three`; importmaps are browser-only | `tools/three-loader.mjs`, preloaded with `--import` |
| 2 | Node is missing from the sandbox, so verification fails at once | `verify.sh` mounts the runtime read-only and sets PATH; exits 2 with a clear message if it is absent |
| 3 | `verify.sh` loses its executable bit in transit | Commit mode `100755` (`git update-index --chmod=+x verify.sh`); the dispatcher can also run `bash verify.sh` |
| 4 | Tests try to write into the workspace, which is read-only | Write only under `os.tmpdir()`; no snapshot files |
| 5 | dsh cannot run bubblewrap, so a worker thinks verification is broken | While editing, run `node --import ./tools/three-loader.mjs --test 'tests/**/*.test.js'`; the office runs `verify.sh` |
| 6 | `crew` cannot read the base under a private home directory | Crew-readable base copy, a pre-flight step |
| 7 | A worker regenerates or edits Three.js | Vendored first and protected; hygiene test checks `REVISION` |
| 8 | A lane needs a field the contract lacks | Unknown keys fail validation; Lane A uses `aux`; others request CX |
| 9 | Lane A's soak needs Lane C's AI, or the reverse | A uses scripted bots, C uses a fake sim, real pairing happens in I1 |
| 10 | Buffered input fires one press several times | Sim emits `input_consumed` for each press used; the loop relays it before the next sample; both sides are tested |
| 11 | Hidden nondeterminism | `rngNext` only, stable iteration order, banned-API scan, hash tests. No promise across different JS engines |
| 12 | Hitstop breaks determinism or freezes forever | It scales the accumulator only and counts down in real time |
| 13 | A slow frame causes a catch-up spiral | 100 ms clamp, 5 ticks per frame, then drop the backlog |
| 14 | Fast bombs tunnel through thin walls | Split movement so no substep exceeds half the bomb radius |
| 15 | Chain reactions freeze the frame or recurse | A queue with stagger and a cap of 32; no recursion |
| 16 | AI and sim disagree about what is safe | Both use `isOccluded` and `groundHeightAt` from contracts |
| 17 | Rounds never end | The ring collapses to zero; the soak asserts the 900-tick limit |
| 18 | Mutators leave modified values behind | Never edit constants or stats; compute effective values each tick from `state.mutators` |
| 19 | Destroyed bridges strand players or bots | Reachability is tested with all destructibles gone; bots rebuild navigation on `solid_changed` |
| 20 | GPU memory grows between rounds | Pools, dispose spies, `getStats()` checks |
| 21 | The visible blast does not match the hit area | Render uses the event's `radius`; both sides test it |
| 22 | Airborne bombs are hard to judge from a high camera | Mandatory contact shadows and landing rings |
| 23 | Browsers block audio before a gesture | `unlock()` on the first key, pointer or gamepad press; null backend until then |
| 24 | Background tabs stall the music scheduler | Skip missed notes on resume instead of playing them all at once |
| 25 | Page scrolls on Space or arrows | `preventDefault` for bound keys, except while a form control has focus |
| 26 | Opening `index.html` from disk fails on module rules | README gives the server command; the error box explains it |
| 27 | Banned or borrowed names creep in | Grep in `verify.sh`, plus a human check for names a regex cannot catch |
| 28 | A character drifts back towards a famous silhouette | Section 2.1 ban list and the silhouette test; reviewed at the visual gate |
| 29 | Flashing effects harm sensitive players | Reduced-motion option, on by default when the system asks; no more than 3 full-screen flashes per second |
| 30 | A worker claims to have seen it running | No browser in the sandbox; only the visual gate counts as visual evidence |

---

## 10. Wave 1 card goal (paste-ready)

Card id `wave1-foundation`. The text between the markers is under 7,500 characters. It stands alone; when `docs/BLUEPRINT.md` is on `main`, its code blocks are the exact form of the same contracts.

<!-- GOAL:START -->
```text
Build the foundation of FUSE RIOT, an original spherical-blast 3D arena game: frozen contracts, offline verification and a tiny playable graybox. Not the full game.

HARD RULES
- Vanilla ES Modules, JSDoc, ES2024. No TypeScript, bundler, npm install, CDN or network. The default is Version 1, procedural and zero-binary; ?art=v2 may use optional local .glb assets served from this folder.
- vendor/three/three.module.min.js (Three.js r170) is already on main. Never edit vendor/** or docs/**.
- The franchise word made by joining "bomber" and "man" must never appear in code, text, names or commits, in any case or spacing. Use no names from existing games.
- Edit only: index.html package.json README.md verify.sh src/main.js src/contracts/** src/boot/** tools/** tests/contracts/** tests/boot/**
- If docs/BLUEPRINT.md exists, copy its section 5 (contracts) and section 6 (tooling) code blocks VERBATIM; they win over this summary.

1) CONTRACTS in src/contracts/ (plain data, deep-frozen, unknown keys rejected)
constants.js (no imports) exports deepFreeze, CONTRACT_VERSION=1, TITLE, TICK_RATE=60, DT, MAX_PLAYERS=4, INPUT_BUFFER_TICKS=6, GRAVITY=22, BUTTON{BOMB:1,GRAB:2,PUMP:4,DETONATE:8,TAUNT:16}, ENUMS, PLAYER{radius .35,height 1.3,speed 4.6,stepHeight .3,invulnTicks 90,startBombs 1,maxHearts 3,...}, BOMB{radius[.32,.5,.75],blastRadius[2.25,3.25,4.75],pumpTicks[0,30,75],overcookTicks 120,carrySpeed[1,.85,.65],fuseTicks 150,throwSpeed[9,8,7],...} (arrays indexed by tier-1), BLAST{expandTicks 8,ttlTicks 24,coreFraction .4,maxActive 32}, CHAIN{staggerTicks 5,windowTicks 45,multiplier[1,1,1.25,1.5,2,2.5,3],overchargeAt 5,overchargeTicks 240,...}, BONK{stunTicks 45,damageFromHop 2,maxHops 5,...}, SCORE, SUDDEN_DEATH{startAtRemaining 2400,steps 6,warnTicks 120,shrinkTicks 180,finalRadius 2.5,collapseTicks 300,...}, BOSS, MUTATOR_WARN_TICKS=120, MUTATORS (moonBoots popcornRain magnetMayhem greasedFloor hotPotato tiltQuake twinFuse bigNoggin), CHAOS_SCHEDULE (levels 0-3), CHARACTERS (tuggs pipla mox dob), ARENA_NAMES (graybox mossgear tidelock cinderkettle nullspire), GRAYBOX_ARENA (13x13 m floor with top y=0, 3x3 m platform 1 m high at centre, a +x ramp up to it, 4 pillars, 4 crates, 1 destructible ledge, 4 spawns).
types.js exports SCHEMAS, check, validate(name,value)->string[], assertValid, createInputFrame, createMatchRules, createSlots(kinds), createInitialState(simConfig), rngNext(holder), hashState(state)->8 hex, isSolidGone, rampHeightAt, groundHeightAt(arena,state,x,z,fromY)->number|null, segmentHitsBox, isOccluded(arena,state,from,to). Schemas:
 InputFrame{moveX,moveZ,held,pressed}, move length<=1
 ArenaDef{id,name,boundsMin,boundsMax,killY,ringStartRadius,spawns[4],solids[{id,kind,min,max,destructible}],ramps[{id,min,max,rise}],crates[{id,pos,loot}],hazards[]}
 SimConfig{seed,arena,slots[4]{kind,charId,team,difficulty},rules{roundTicks,startHearts,chaos,mutators,suddenDeath,friendlyFire},bossHp}
 SimState{tick,roundTicksLeft,rng,nextId,players[4],bombs,blasts,crates,pickups,solids,chains,mutators,nextMutator,ring,boss,aux}
 also MatchConfig, MatchView, BossCommand, UICommand.
events.js exports EVENT_SCHEMAS, EVENT_TYPES, SIM_EVENT_TYPES, MATCH_EVENT_TYPES, validateEvent, makeEvent(type,tick,payload). Events are flat {type,tick,...}: input_consumed footstep taunt bomb_placed bomb_grabbed bomb_pumped bomb_thrown bomb_kicked bomb_bounced head_bonk blast chain_ended overcharged crate_broken pickup_spawned pickup_taken curse_changed player_launched player_stunned player_hurt player_ko solid_changed mutator_warned mutator_started mutator_ended drop_warned ring_changed boss_changed boss_hit; from modes: match_phase round_end match_end.
interfaces.js exports INTERFACES (method lists), FACTORIES, assertImplements(name,obj): Sim[step getState snapshot hash] Renderer[loadArena render resize getTimeScale getStats setReducedMotion dispose] AudioSystem[unlock handleEvents setMusic update setVolume setMuted getStats dispose] InputSource[sample handleEvents pollMenu listDevices assign dispose] UI[showScreen getScreen update handleEvents handleIntents dispose] Match[update getState snapshot getView getArena dispose] Bot[think] BossBrain[think].
Conventions: Y up, metres. pos = bottom centre of players/crates/pickups, centre of bombs/blasts. players[i].id===i. State is JSON only, no NaN.

2) TOOLING
- package.json: name fuse-riot, private, type module, no dependencies.
- tools/three-loader.mjs: node:module registerHooks resolving "three" to the vendored file.
- verify.sh: exec bwrap with --unshare-net; read-only mounts of /usr /bin /lib /lib64 /etc, of /wx/programs/crew/dsh-test/runtime at the same path, and of the repo at /work; tmpfs /tmp; PATH starting with /wx/programs/crew/dsh-test/runtime/node-v24.24.0-linux-x64/bin; then runs tools/verify-inner.sh.
- tools/verify-inner.sh: node --check on all js/mjs in src tools tests; fail if grep -rIilE 'bomber[ _-]?man' matches outside vendor and .git; then node --import ./tools/three-loader.mjs --test 'tests/**/*.test.js'.
You cannot run bwrap while editing. Run that last node command yourself.

3) GRAYBOX in src/boot/
- loop.js: createFixedLoop({step,render,getTimeScale})->{advance(dtMs)}. No DOM. Clamp dt to 100 ms, at most 5 ticks per advance, then drop the backlog.
- graybox-sim.js: createGrayboxSim(config) implements Sim. One player: move, follow ground height, block on solids and crates, stay inside the arena; BOMB places one tier 1 bomb and emits input_consumed + bomb_placed; blast exactly 150 ticks later; crates in range break; an unoccluded player is hurt, then respawns with invulnTicks. No other mechanics.
- graybox-view.js: createGrayboxView({canvas}) implements Renderer: lit boxes, player capsule, bomb sphere, blast sphere, floor ring at the exact blast radius, camera pitched 50 degrees.
- keyboard.js: createKeyboard({target}) implements InputSource: WASD/arrows, Space=BOMB, 6-sample press buffer cleared by input_consumed, release all on blur.
- index.html: importmap "three" -> ./vendor/three/three.module.min.js before the module script; full-window canvas; controls hint; visible error box. src/main.js wires it all. README.md: python3 -m http.server 8080, controls, verify.

4) TESTS (node:test, node:assert/strict; never write into the repo)
- tests/contracts/contracts.test.js: all schema specs resolve; graybox arena and initial state validate; unknown key, missing key, NaN, bad enum, duplicate id and long move vector are rejected; makeEvent throws on bad payload; constants frozen; hash ignores key order; rng repeats; ground is 0 floor, 1 platform, .5 mid-ramp, null off the edge; a pillar occludes.
- tests/contracts/boundaries.test.js: src/contracts imports only itself; src/{sim,ai,arenas,modes,audio,input,ui} never import three, boot or src/main.js; sim, ai, arenas, modes never use Math.random, Date.now, performance.now, setTimeout, document. or window. Missing directories pass. If the blueprint is present, enforce its full section 4 table.
- tests/contracts/hygiene.test.js: importmap order; no http(s) URLs in index.html or src; no dependencies; import('three') has REVISION '170'.
- tests/boot/graybox.test.js: 600 idle ticks stay valid; movement stays in bounds; bomb blasts after exactly 150 ticks; crate breaks; equal inputs give equal hashes; loop runs 60 ticks for 100x10 ms, max 5 for one 1000 ms call, 0 at time scale 0.

DONE when every test passes. Do not claim visual testing; there is no browser here. List anything unfinished in your summary.
```
<!-- GOAL:END -->
