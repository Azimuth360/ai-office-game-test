# FUSE RIOT

Original spherical-blast 3D arena game. This repository currently contains the frozen
contracts, offline verification and the couch battle: two to four people play complete
rounds on the finished arenas, from the title screen through the lobby, setup, HUD, pause
and results, with menus, bots and all four bomb sizes.

## Run the game

This page uses ES modules and an import map, so it must be served over a local static
server rather than opened directly from disk.

```sh
python3 -m http.server 8080
```

Then open the address printed by the server (port 8080) in a browser that supports
import maps. Only the repository itself is served; there are no external requests.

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
  keyboard half uses the arrow keys and `Enter`; `Escape`, the right stick or the HUD
  Pause button pauses. Pausing freezes the session while the renderer keeps drawing the
  last frame with no events. Resume clears presses held from before the pause.
- Bot seats fill empty seats when bot fill is on, and the match supplies the bot factory
  to `createMatch`. Restart/Rematch plays the same match config with a new seed; Quit
  disposes the match and transport and returns to the lobby or title.
- Results appear automatically at matchEnd and show the winner, player lines, awards and
  medals.

Debug bomb size: add `?bomb=1`, `?bomb=2`, `?bomb=3` or `?bomb=mini` to the page address.
Tiers 1-3 go through `rules.startTier` and mini gives every active slot a complete
`PlayerStats` loadout with a high `mini` count, all through the match config. The sim
state is never edited directly.

Sudden Death now closes the arena when the round clock runs out. `src/app/battle.js` still
applies one temporary named rule function to every match, but it now only pins
`rules.chaos = 0` because mutators do not exist yet; the lobby's `rules.suddenDeath` value
passes through (true by default).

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

Run the long match soaks by hand with
`node --import ./tools/three-loader.mjs --test tests/integration/j3-matches.soak.js` and
`node --import ./tools/three-loader.mjs --test tests/integration/j4-matches.soak.js`.
The J4 soak runs four all-bot matches on every finished arena with replays and post-match
reachability checks; it takes a few minutes.

The tests never write into the repository. Node resolves the bare specifier `three` through
`tools/three-loader.mjs`; browsers resolve it through the import map in `index.html`.

## Layout

- `src/contracts/`: frozen constants, schemas/validators, events and interfaces
- `src/boot/`: fixed loop, graybox simulation, graybox Three.js view and keyboard input
- `src/sim/`, `src/render/`, `src/arenas/`, `src/input/`, `src/net/`, `src/ai/`, `src/modes/`: game lanes
- `src/ui/`: screens, menus, HUD, lobby, setup and results
- `src/app/`: session loop, couch battle app, browser adapters, overlay and error helpers
- `src/app/sound.js`: guarded audio adapter used by the battle app (no-op without audio)
- `src/app/replay.js`: run-length input replay recorder and deterministic player
- `src/main.js`: browser objects, resize, animation frames and the error box
- `src/app/game.js` and `src/app/walkabout.js`: unchanged walkabout helpers from J1, not used by `src/main.js`
- `tools/`: offline verification helper scripts
- `tests/`: Node test suites for contracts, lanes, UI and integration
- `docs/BLUEPRINT.md`: master blueprint (frozen contract and tooling code blocks live here)
