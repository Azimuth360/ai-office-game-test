# FUSE RIOT

Original spherical-blast 3D arena game. This repository currently contains the frozen
contracts, offline verification and a tiny playable graybox (one player, one bomb tier,
crates to break). The full game arrives in later cards.

## Run the graybox

This page uses ES modules and an import map, so it must be served over a local static
server rather than opened directly from disk.

```sh
python3 -m http.server 8080
```

Then open the address printed by the server (port 8080) in a browser that supports
import maps. Only the repository itself is served; there are no external requests.

## Controls

- Move: `W` `A` `S` `D` or the arrow keys
- Place a tier 1 bomb: `Space`

The bomb has a 150-tick (2.5 s) fuse. Its blast breaks any crate in range and hurts an
unoccluded player; a hurt player respawns at their spawn point with brief invulnerability.
The graybox has no grabbing, pumping, throwing, chains, mutators, ring, bots, audio or menus.

## Verify

Run all offline checks (syntax, banned-name scan, contract/boundary/hygiene tests and
graybox tests):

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
- `src/main.js`: wires the boot stubs together
- `tools/`: offline verification helper scripts
- `tests/`: Node test suites for contracts and the graybox
- `docs/BLUEPRINT.md`: master blueprint (frozen contract and tooling code blocks live here)
