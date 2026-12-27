import test from 'node:test';
import assert from 'node:assert/strict';

import { BOMB } from '../../../src/contracts/constants.js';
import { validate } from '../../../src/contracts/types.js';
import { validateEvent } from '../../../src/contracts/events.js';
import { scriptedInputs } from '../helpers/arena.js';
import { addBomb, flatArena, waveSim } from './helpers.js';

function chainSetup(sim) {
  const state = sim.getState();
  for (let i = 0; i < 5; i++) {
    addBomb(state, {
      ownerId: 0, tier: 1, variant: 'standard', fuseTicks: i === 0 ? 0 : 10000,
      pos: { x: -10 + i * (BOMB.blastRadius[0] * 0.8), y: BOMB.radius[0], z: 20 },
    });
  }
  return state;
}

function runSeeded(seed, ticks) {
  const sim = waveSim({ players: 8, arena: flatArena(), seed });
  const state = chainSetup(sim);
  const hashes = [];
  const eventLog = [];
  let overcharged = 0;
  let chainEnds = 0;
  for (let tick = 0; tick < ticks; tick++) {
    const events = sim.step(scriptedInputs(tick));
    for (const event of events) {
      assert.deepEqual(validateEvent(event), [], `invalid event at tick ${tick + 1}: ${JSON.stringify(event)}`);
      eventLog.push(`${event.type}:${event.tick}:${event.playerId ?? event.bombId ?? event.chainId ?? ''}`);
      if (event.type === 'overcharged') overcharged += 1;
      if (event.type === 'chain_ended') chainEnds += 1;
    }
    if ((tick + 1) % 30 === 0) {
      assert.deepEqual(validate('SimState', state), [], `invalid state at tick ${tick + 1}`);
      hashes.push(sim.hash());
    }
  }
  return { hashes, eventLog, overcharged, chainEnds, sim };
}

test('same seed twice gives equal hashes, valid states and valid events', () => {
  for (const seed of [0x51a7c0de, 0x1badb002, 0x0c0ffee]) {
    const first = runSeeded(seed, 600);
    const second = runSeeded(seed, 600);
    assert.deepEqual(first.hashes, second.hashes, `seed ${seed}: hashes differ`);
    assert.deepEqual(first.eventLog, second.eventLog, `seed ${seed}: event stream differs`);
    assert.ok(first.hashes.length >= 20);
    assert.ok(first.overcharged >= 1, `seed ${seed}: chain should reach Overcharge`);
    assert.ok(first.chainEnds >= 1, `seed ${seed}: chain should end and pay`);
    assert.deepEqual(validate('SimState', first.sim.getState()), []);
  }
});

test('chain-heavy ticks stay under a 1 ms median after warm-up', () => {
  const sim = waveSim({ players: 8, arena: flatArena(), seed: 0x51a7c0de });
  const state = sim.getState();
  for (let i = 0; i < 5; i++) {
    addBomb(state, {
      ownerId: 0, tier: 1, variant: 'standard', fuseTicks: i === 0 ? 100 : 10000,
      pos: { x: -10 + i * (BOMB.blastRadius[0] * 0.8), y: BOMB.radius[0], z: 20 },
    });
  }
  for (let tick = 0; tick < 60; tick++) sim.step(scriptedInputs(tick));
  const times = [];
  for (let tick = 60; tick < 360; tick++) {
    const start = performance.now();
    sim.step(scriptedInputs(tick));
    times.push(performance.now() - start);
  }
  times.sort((a, b) => a - b);
  const median = (times[149] + times[150]) / 2;
  assert.ok(median < 1, `median chain-heavy step ${median} ms should be under 1 ms`);
  assert.deepEqual(validate('SimState', state), []);
});
