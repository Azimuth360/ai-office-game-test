import test from 'node:test';
import assert from 'node:assert/strict';

import { createSim } from '../../../src/sim/index.js';
import { validate, hashState } from '../../../src/contracts/types.js';
import { validateEvent } from '../../../src/contracts/events.js';
import { makeConfig, scriptedInputs } from '../helpers/arena.js';

function runSeeded(seed) {
  const sim = createSim(makeConfig({ seed }));
  const hashes = [];
  let events = 0;
  for (let tick = 0; tick < 3600; tick++) {
    const tickEvents = sim.step(scriptedInputs(tick));
    events += tickEvents.length;
    for (const event of tickEvents) {
      assert.deepEqual(validateEvent(event), [], `invalid event at tick ${tick + 1}: ${JSON.stringify(event)}`);
    }
    if ((tick + 1) % 30 === 0) {
      const errors = validate('SimState', sim.getState());
      assert.deepEqual(errors, [], `invalid state at tick ${tick + 1}`);
    }
    if ((tick + 1) % 60 === 0) hashes.push(sim.hash());
  }
  return { hashes, events, sim };
}

test('3,600 seeded ticks with eight bodies run twice give equal hashes every 60 ticks', () => {
  const first = runSeeded(0x51a7c0de);
  const second = runSeeded(0x51a7c0de);
  assert.equal(first.hashes.length, 60);
  assert.deepEqual(first.hashes, second.hashes);
  assert.ok(first.events > 0);
  assert.equal(first.sim.getState().players.length, 8);
});

test('snapshot is an independent copy and is unchanged by later steps', () => {
  const sim = createSim(makeConfig({ seed: 0x2f6e2b1 }));
  for (let tick = 0; tick < 90; tick++) sim.step(scriptedInputs(tick));
  const snap = sim.snapshot();
  const copy = structuredClone(snap);
  const beforeHash = hashState(snap);
  for (let tick = 90; tick < 240; tick++) sim.step(scriptedInputs(tick));
  assert.deepEqual(snap, copy);
  assert.equal(hashState(snap), beforeHash);

  snap.players[0].points = 99999;
  assert.notEqual(sim.getState().players[0].points, 99999);
});
