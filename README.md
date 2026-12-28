# FUSE RIOT

Original spherical-blast 3D arena game for one to four people, with bots for the free seats.
Play Battle on one computer, clear three campaigns alone or together, or play Battle online
with friends in up to four seats. There are six arenas and four bomb sizes.

The title screen shows the version. It is set in `src/ui/version.js` and nowhere else.

## Run the game

This page uses ES modules and an import map, so it must be served over a local static
server rather than opened directly from disk.

```sh
python3 -m http.server 8080
```

Then open the address printed by the server (port 8080) in a browser that supports
import maps. Only the repository itself is served. The game never contacts another address
unless a player opens or joins an online room, and then only the relay address that player
entered and, when the browsers can reach each other, the other players' computers. Battle and
the campaigns keep working when the network goes away after the page has loaded.

Play with a keyboard (two people can share one) or gamepads. On a phone or tablet the menus
work by tapping, and an on-screen stick and buttons appear for the match after the first touch.

## Flow and controls

- Title -> Mode Select -> Battle opens the lobby. Each device joins with confirm/its bomb
  button (`Space` or `Enter` on a keyboard half, `A` on a gamepad); up to four seats fill.
- A seated device moves its own card, readies it, opens Setup or starts the match. Setup
  cycles the shared rules, arena list, rounds, bot fill, difficulty, preset, chaos and
  classic stats. Start is disabled with a visible reason when the lobby cannot form a
  match (for example four humans in co-op battle with no free seat for a bot).
- Every menu press is drained once per frame through `pollDevices`; menu presses never
  reach the match. Starting or resuming the match also drops one sample and clears any
  buffered presses through `pressBuffer.consume`, never by resetting the buffer.
- In play: left keyboard half `W` `A` `S` `D` moves and `Space` places a bomb; right
  keyboard half uses the arrow keys and `Enter`; `Escape`, Start on a gamepad or the
  HUD Pause button pauses. Pausing freezes the session while the renderer keeps drawing the
  last frame with no events. Resume clears presses held from before the pause.

  | Action | Left keyboard half | Right keyboard half | Gamepad |
  |---|---|---|---|
  | Move | `W` `A` `S` `D` | arrow keys | left stick or D-pad |
  | Bomb | `Space` | `Enter` | `A` |
  | Grab and throw | `E` | `.` | `X` |
  | Pump | left `Shift` | `/` | right trigger or bumper |
  | Detonate | `Q` | `,` | `B` |
  | Taunt | `T` | `;` | `Y` |

- Bot seats fill empty seats when bot fill is on, and the match supplies the bot factory
  to `createMatch`. Restart/Rematch plays the same match config with a new seed; Quit
  disposes the match and transport and returns to the lobby or title.
- Results appear automatically at matchEnd and show the winner, player lines, awards and
  medals.

## Campaigns

- Title -> Mode Select -> Campaign opens the campaign list. Choose a campaign, then a
  stage on its path. The game selects that campaign, stage and arena in the lobby; one to
  four devices join and ready up exactly as in Battle, solo or co-op, and Start begins the
  stage. A campaign stage lasts one round (`roundsToWin` is 1).
- Clearing a stage opens the campaign clear screen instead of Results. It shows this
  run's stars (from its medals), the rewards that result unlocked, and the stage time.
  "Next stage", "Play again", "Try again" and "Stage path" keep the flow on the campaign
  screens. Battle matches still show the Results screen.
- Stage rules, rivals, chaos, arena changes and medals come from the stage definitions and
  the campaign run hook in `src/modes/`. Carried progress for the `emberCarry` and
  `oneWick` twists (power-ups or hearts from the previous cleared stage) is kept in memory
  for this page session only. Retrying or replaying a stage uses the newest cleared result
  of the stage before it; a lost result never replaces a cleared one. After a page reload
  nothing is carried over, although saved stars, unlocks and best times remain.
- Campaign music plays Battle during the stage, Boss for a boss objective, then Victory
  if the stage was cleared and Defeat otherwise. Leaving the clear screen for the list,
  the title or the lobby puts the finished match away and returns to menu music.
- Boss stages are open: `fuse-4`, `demo-4`, `wick-1`, `wick-2` and `wick-4` can be
  played. Beating Overwick in `fuse-4` unlocks Gildy and opens Grandwick's Clockloft
  (`campaign:grandwicks-clockloft`). Setting `BOSSES_READY` in `src/app/campaign.js` to
  false shuts the boss stages again: they become disabled in the stage path and on the
  clear screen's "Next stage" row with a "Coming soon" hint, and a start command for one
  is refused.

## The three campaigns

- **The Fuse Gauntlet** (`fuse-gauntlet`) is open from a new profile. `fuse-1` (Garden Party) rewards none; `fuse-2` (High Tide) rewards character Fenn (`char:fenn`); `fuse-3` (Boiling Point) rewards Cinderkettle colours (`palette:cinderkettle`); `fuse-4` (Snuffed Out) rewards character Gildy (`char:gildy`) and campaign Grandwick's Clockloft (`campaign:grandwicks-clockloft`).
- **Demolition Rush** (`demolition-rush`) is open from a new profile. `demo-1` (Yard Sale) rewards arena Wickwell (`arena:wickwell`); `demo-2` (Pull the Plug) rewards preset Mega Only (`preset:megaOnly`); `demo-3` (Structural Failure) rewards preset Barrel Party (`preset:barrelParty`); `demo-4` (Feed the Furnace) rewards Wickwell colours (`palette:wickwell`) and campaign Grandwick's Clockloft (`campaign:grandwicks-clockloft`).
- **Grandwick's Clockloft** (`grandwicks-clockloft`) requires `campaign:grandwicks-clockloft`, granted by clearing `fuse-4` or `demo-4`. `wick-1` (The Candle Again) and `wick-2` (The Furnace Again) reward none; `wick-3` (The Long Tick) rewards arena Clockloft (`arena:clockloft`); `wick-4` (Midnight) rewards Clockloft colours (`palette:clockloft`).

Run the three-campaign soak (Normal bots on the human seats, up to eight tries per stage and 72,000 updates per try) one crew and campaign at a time so each command finishes within two minutes:

```sh
J8D_CREW=1 J8D_CAMPAIGN=fuse-gauntlet J8D_SEEDS=0x51a7c0de \
  node --import ./tools/three-loader.mjs --test tests/integration/j8d-three-campaigns.soak.js
```

Use `J8D_CREW=1,2,3,4`, `J8D_CAMPAIGN=all` or comma-separated campaign ids, and comma-separated `J8D_SEEDS`. When every try of a stage is lost it prints the stage, marks it cleared in the profile, and goes on to the next stage.

## Online play

Online play is Battle for up to four seats on up to four computers. Campaigns are for one
computer only. The players run their own relay, a small server without dependencies that only
passes messages between the computers in a room:

```sh
node tools/relay/server.mjs
```

It needs Node.js 24 or newer and listens on port 8787. `tools/relay/README.md` explains the
firewall, playing across the internet, and TLS.

1. Everybody opens the same version of the game. The title screen shows it.
2. Everybody chooses Title -> Mode Select -> Online and enters the relay address, for example
   `ws://192.168.1.20:8787`. A game page served over `https://` needs a `wss://` address.
3. One player chooses "Create room" and reads out the five-character code. The others choose
   "Join with a code". Then everybody chooses "Go to lobby".
4. Everybody picks a character and readies up. Only the host changes the setup and starts the
   match. Bots fill the free seats when bot fill is on.

Every computer takes one seat. For more people on one computer, add `?seats=2` (up to
`?seats=4`) to the page address on that computer before going online. The player who opens or
joins the room gets the first seat. Each other player takes theirs with their own confirm button.

- The game connects the browsers directly when it can and otherwise plays through the relay.
- Online matches do not pause. When a player's connection stays silent for ten seconds, a bot
  takes over that seat for the rest of the match.
- Nobody can join after the first match of a room has started, also not between matches. The
  players in the room can play as many matches as they like; for a new player, open a new room.
- When the host leaves, the room closes.
- Every computer runs the same simulation, and the game compares them while it plays. If they ever
  differ, the match stops with a message instead of going on with two different results.

## Art versions

Version 1 is the default and draws the procedural art with no asset files. Add `?art=v2` to
the page address to use Version 2, which draws `.glb` files from `assets/v2/` where they
exist in the manifest and falls back to the procedural picture elsewhere. Art changes only
your own screen, so online players may mix Version 1 and Version 2. New art appears when an
arena loads, not during a match.

## What is saved, and how to start over

- The player profile is saved in browser `localStorage` under `fuse-riot.profile`. It
  holds unlocked rewards (`profile.unlocked`), per-stage stars and best tick times, star
  tokens, and lifetime totals (matches, wins, KOs, ring-outs, bonk KOs, best chain, bosses).
  Battle and campaign matches both add to these totals when a match ends; quitting,
  restarting or playing with the `?bomb` debug option saves nothing. A save that cannot be
  read is copied to `fuse-riot.profile.backup` and a new profile starts. Missing, damaged
  or throwing storage never stops a frame; the game simply cannot save.
- To start over, clear this site's storage or remove the profile key in the browser
  console and reload:

  ```js
  localStorage.removeItem('fuse-riot.profile');
  localStorage.removeItem('fuse-riot.profile.backup');
  ```

  There is no in-game reset button.

Debug bomb size: add `?bomb=1`, `?bomb=2`, `?bomb=3` or `?bomb=mini` to the page address.
Tiers 1-3 go through `rules.startTier` and mini gives every active slot a complete
`PlayerStats` loadout with a high `mini` count, all through the match config. The sim
state is never edited directly.

Sudden Death now closes the arena when the round clock runs out. The lobby's rules go into
the match as they are: `rules.chaos` (0 to 3, default 2), mutators, preset and
`rules.suddenDeath` (true by default). In a campaign the stage sets its own rules.

Sound starts after the first key press, click/tap or gamepad press: browsers only allow audio
after a user gesture, so the page unlocks the audio context on `keydown`, `pointerdown`,
`touchend` and gamepad button presses. If the browser has no audio support the game runs
silently. Options (music and SFX volume, mute, night mode, reduced motion) apply immediately
from the options screen, including values restored from saved storage.

With `?debug=1` the bottom-right overlay shows `tick T | step S ms | worst W ms | draw D`:
the current tick, the median update step time, the longest real frame time of the last 300
match frames, and the renderer's draw calls. The worst reading is reset by a new match.

With `?debug=1` the page also defines `window.fuseRiotReplay()`. Calling it in the browser
console returns the current or last match's replay as a JSON string:
`JSON.stringify` the replay object, save that text, and play it back with `playReplay` from
`src/app/replay.js`, for example from Node with the same factories:
`playReplay(JSON.parse(text), { createSim, createBot, createBossBrain, getArena })`.
The replay records the exact human inputs passed to the match after the transport and press
buffer, so playing it back reproduces the match hash, tick count and result.

With `?debug=1` the page also defines `window.fuseRiotArt()`. Calling it returns a JSON
string with the active art mode and the Version 2 asset cache status; in Version 1 it returns
`{"mode":"v1"}`.

## Verify

Run all offline checks (syntax, banned-name scan, contract/boundary/hygiene tests and
integration tests):

```sh
bash verify.sh
```

While editing inside an environment where bubblewrap is unavailable, run the test command
directly with the vendored Three.js loader:

```sh
node --import ./tools/three-loader.mjs --test 'tests/**/*.test.js'
```

The match, preset, campaign and balance soaks below and in `tests/soak/README.md` are not part of
`verify.sh`. Run the long match soaks by hand with
`node --import ./tools/three-loader.mjs --test tests/integration/j3-matches.soak.js` and
`node --import ./tools/three-loader.mjs --test tests/integration/j4-matches.soak.js`.
The J4 soak runs four all-bot matches on every finished arena with replays and post-match
reachability checks; it takes a few minutes.

The J6 campaign soak runs Fuse Gauntlet stages `fuse-1` to `fuse-3` through `createBattle`
with Normal bots on the human seats, up to three tries per stage, and prints clears, tries,
stars and time per stage. Pick crew sizes and seeds through the environment to keep each
command under two minutes:

```sh
J6_CREW=1 J6_SEEDS=0x51a7c0de,0x0badf00d node --import ./tools/three-loader.mjs --test tests/integration/j6-campaign.soak.js
```

The tests never write into the repository. Node resolves the bare specifier `three` through
`tools/three-loader.mjs`; browsers resolve it through the import map in `index.html`.

## Layout

- `src/contracts/`: frozen constants, schemas/validators, events and interfaces
- `src/boot/`: fixed loop, graybox simulation, graybox Three.js view and keyboard input
- `src/sim/`, `src/render/`, `src/arenas/`, `src/input/`, `src/ai/`, `src/modes/`: game lanes
- `src/art/`, `src/audio/`, `src/campaigns/`: art, sound and the three campaign definitions
- `src/net/`: input transport, lockstep and rooms; `src/net/client/`: relay and direct browser links
- `src/ui/`: screens, menus, HUD, lobby, setup, online screens and results; `src/ui/version.js`: the version
- `src/app/`: session loop, couch battle app, browser adapters, overlay and error helpers
- `src/app/play.js` and `src/app/online.js`: choose between couch and online play, and the online session
- `src/app/campaign.js`: coming-soon stages, carried slots and the profile store
- `src/app/sound.js`: guarded audio adapter used by the battle app (no-op without audio)
- `src/app/replay.js`: run-length input replay recorder and deterministic player
- `src/main.js`: browser objects, resize, animation frames and the error box
- `src/app/game.js` and `src/app/walkabout.js`: unchanged walkabout helpers from J1, not used by `src/main.js`
- `tools/`: offline verification helper scripts
- `tools/relay/`: the relay server for online play and its guide
- `tests/`: Node test suites for contracts, lanes, UI and integration
- `docs/BLUEPRINT.md`: master blueprint (frozen contract and tooling code blocks live here)
