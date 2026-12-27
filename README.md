# FUSE RIOT

Original spherical-blast 3D arena game. This repository currently contains the frozen
contracts, offline verification and the first playable join: up to four people walk
around **Mossgear Terrace**, place bombs and fall off the edges. The full game arrives in
later cards.

## Run the walkabout

This page uses ES modules and an import map, so it must be served over a local static
server rather than opened directly from disk.

```sh
python3 -m http.server 8080
```

Then open the address printed by the server (port 8080) in a browser that supports
import maps. Only the repository itself is served; there are no external requests.

## Controls

- Join a free seat: press `Space` or `Enter` on a keyboard half, or `A` on a gamepad
  (the first confirm from a device with no seat takes the first free seat)
- Move: `W` `A` `S` `D` or the arrow keys for the left keyboard half, or a gamepad stick
- Place a bomb: `Space` (`Enter` for the right keyboard half, `A` on a gamepad)
- Up to four devices can join; a device that already has a seat and a fifth device are ignored
- A new walkabout starts when a seat joins or when every joined player has been out for
  120 ticks

The debug overlay in the bottom-right corner shows the current tick, the median update
step time in milliseconds and the renderer's draw calls. The walkabout runs on the fixed
60-tick session loop (`src/app/session.js`). Inputs are sampled through the local
transport and press buffer, and window blur releases devices without resetting the press
buffer. This card has no grabbing, pumping, throwing, chains, mutators, ring, bots, audio
or menus.

## Verify

Run all offline checks (syntax, banned-name scan, contract/boundary/hygiene tests and
walkabout integration tests; the graybox boot test still covers `src/boot/`):

```sh
bash verify.sh
```

While editing inside an environment where bubblewrap is unavailable, run the test command
directly with the vendored Three.js loader:

```sh
node --import ./tools/three-loader.mjs --test 'tests/**/*.test.js'
```

The tests never write into the repository. Node resolves the bare specifier `three` through
`tools/three-loader.mjs`; browsers resolve it through the import map in `index.html`.

## Layout

- `src/contracts/`: frozen constants, schemas/validators, events and interfaces
- `src/boot/`: fixed loop, graybox simulation, graybox Three.js view and keyboard input
- `src/sim/`, `src/render/`, `src/arenas/`, `src/input/`, `src/net/`: Block 1 lanes
- `src/app/`: session loop, walkabout host, join/restart logic, overlay and error helpers
- `src/main.js`: browser objects, resize, animation frames and the error box
- `tools/`: offline verification helper scripts
- `tests/`: Node test suites for contracts, lanes and integration
- `docs/BLUEPRINT.md`: master blueprint (frozen contract and tooling code blocks live here)
