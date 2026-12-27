import test from 'node:test';
import assert from 'node:assert/strict';

import { ENUMS } from '../../../src/contracts/constants.js';
import { validate } from '../../../src/contracts/types.js';
import { validateEvent } from '../../../src/contracts/events.js';
import { buildSim, fourPlayerScript, makeArena } from './helpers.js';

const SEED = 0x51a7c0de;
const TICKS = 1800;

/** Runs one chaos-3 round and returns its sampled hashes and events. */
function runChaos(seed) {
  const sim = buildSim({
    arena: makeArena(),
    players: 4,
    seed,
    classicStats: false,
    loadouts: [{ bombs: 2 }, { bombs: 2, mini: 1 }, { bombs: 2 }, { bombs: 2 }],
    rules: {
      chaos: 3, mutators: [...ENUMS.MutatorId], preset: 'none',
      roundTicks: 7200, startHearts: 3, suddenDeath: true,
    },
  });
  const hashes = [];
  const types = [];
  for (let tick = 1; tick <= TICKS; tick++) {
    const events = sim.step(fourPlayerScript(tick));
    for (const event of events) {
      assert.deepEqual(validateEvent(event), []);
      types.push(`${event.tick}:${event.type}`);
    }
    if (tick % 60 === 0) hashes.push(sim.hash());
  }
  hashes.push(sim.hash());
  assert.deepEqual(validate('SimState', sim.snapshot()), []);
  return { hashes, types };
}

test('the same seed gives the same hashes twice with chaos 3 and a full mutator bag', () => {
  const first = runChaos(SEED);
  const second = runChaos(SEED);
  assert.deepEqual(first.hashes, second.hashes);
  assert.deepEqual(first.types, second.types);
  assert.ok(first.types.some((entry) => entry.endsWith('mutator_warned')));
  assert.ok(first.types.some((entry) => entry.endsWith('mutator_started')));
});
