import test from 'node:test';
import assert from 'node:assert/strict';

import { createSim } from '../../../src/sim/index.js';
import { createInputFrame, createMatchRules } from '../../../src/contracts/types.js';
import { makeConfig } from '../helpers/arena.js';

function movementFrames(tick) {
  const flip = Math.floor(tick / 20) % 2 === 0;
  return Array.from({ length: 8 }, (_, i) => {
    const playerFlip = i % 2 === 0 ? flip : !flip;
    return createInputFrame({ moveX: playerFlip ? 1 : -1, moveZ: 0 });
  });
}

test('median step time with eight active bodies is under 1 ms', () => {
  const sim = createSim(makeConfig({
    seed: 99,
    rules: createMatchRules({ chaos: 0, startHearts: 3 }),
  }));
  const state = sim.getState();
  const xs = [-12, -10, -8, -5, -2, 1, 9, 11];
  for (let i = 0; i < 8; i++) {
    const player = state.players[i];
    player.pos = { x: xs[i], y: 0, z: 12 };
    player.vel = { x: 0, y: 0, z: 0 };
    player.grounded = true;
  }
  for (let tick = 0; tick < 180; tick++) sim.step(movementFrames(tick));

  const times = [];
  for (let tick = 0; tick < 600; tick++) {
    const frames = movementFrames(180 + tick);
    const start = performance.now();
    sim.step(frames);
    times.push(performance.now() - start);
  }
  times.sort((a, b) => a - b);
  const median = (times[299] + times[300]) / 2;
  console.log(`median step time with eight bodies: ${median.toFixed(4)} ms`);
  assert.equal(state.players.filter((p) => p.active && p.alive && p.hearts > 0).length, 8);
  assert.ok(median < 1, `median step ${median} ms should be under 1 ms`);
});
