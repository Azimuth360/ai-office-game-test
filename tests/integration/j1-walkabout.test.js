import test from 'node:test';
import assert from 'node:assert/strict';

import { DT, MAX_PLAYERS, PLAYER, TICK_RATE } from '../../src/contracts/constants.js';
import { createInputFrame } from '../../src/contracts/types.js';
import { getArena } from '../../src/arenas/index.js';
import { startWalkabout } from '../../src/app/walkabout.js';

const TICK_MS = 1000 / TICK_RATE;
const ARENA = getArena('mossgear');
const KINDS = Array.from({ length: MAX_PLAYERS }, () => 'human');
const DIRECTIONS = [
  { name: '+x', moveX: 1, moveZ: 0, axis: 'x', sign: 1 },
  { name: '-x', moveX: -1, moveZ: 0, axis: 'x', sign: -1 },
  { name: '+z', moveX: 0, moveZ: 1, axis: 'z', sign: 1 },
  { name: '-z', moveX: 0, moveZ: -1, axis: 'z', sign: -1 },
];

test('each seat walks in all four directions while the other seats stay put', () => {
  const ticks = 24;
  const minimumTravel = PLAYER.speed * DT * ticks * 0.25;
  for (let seat = 0; seat < MAX_PLAYERS; seat++) {
    for (const direction of DIRECTIONS) {
      const frames = Array.from({ length: MAX_PLAYERS }, (_, id) => (
        id === seat
          ? createInputFrame({ moveX: direction.moveX, moveZ: direction.moveZ })
          : createInputFrame()
      ));
      const input = { sample: () => frames };
      const walkabout = startWalkabout({ arena: ARENA, kinds: KINDS, seed: 7, input, now: () => 0 });
      const before = walkabout.sim.snapshot();
      for (let i = 0; i < ticks; i++) walkabout.advance(TICK_MS);
      const after = walkabout.sim.snapshot();

      const from = before.players[seat].pos;
      const to = after.players[seat].pos;
      const otherAxis = direction.axis === 'x' ? 'z' : 'x';
      const travel = (to[direction.axis] - from[direction.axis]) * direction.sign;
      assert.ok(
        travel > minimumTravel,
        `seat ${seat} should move ${direction.name} (moved ${travel})`,
      );
      assert.ok(
        Math.abs(to[otherAxis] - from[otherAxis]) < 1e-6,
        `seat ${seat} should not drift on ${otherAxis} while moving ${direction.name}`,
      );
      for (let other = 0; other < MAX_PLAYERS; other++) {
        if (other === seat) continue;
        assert.deepEqual(
          after.players[other].pos,
          before.players[other].pos,
          `seat ${other} should stay put while seat ${seat} moves ${direction.name}`,
        );
      }
      walkabout.dispose();
    }
  }
});
