// Long deterministic runs for the S3 shockwave/chain work. verify.sh only picks up *.test.js.
import test from 'node:test';
import assert from 'node:assert/strict';

import { BOMB } from '../../../src/contracts/constants.js';
import { validate } from '../../../src/contracts/types.js';
import { validateEvent } from '../../../src/contracts/events.js';
import { scriptedInputs } from '../helpers/arena.js';
import { addBomb, flatArena, waveSim } from './helpers.js';

function runLong(seed) {
  const sim = waveSim({ players: 8, arena: flatArena(), seed });
  const state = sim.getState();
  for (let i = 0; i < 5; i++) {
    addBomb(state, {
      ownerId: 0, tier: 1, variant: 'standard', fuseTicks: i === 0 ? 0 : 10000,
      pos: { x: -10 + i * (BOMB.blastRadius[0] * 0.8), y: BOMB.radius[0], z: 20 },
    });
  }
  let events = 0;
  let overcharged = 0;
  for (let tick = 0; tick < 3600; tick++) {
    const tickEvents = sim.step(scriptedInputs(tick));
    events += tickEvents.length;
    for (const event of tickEvents) {
      assert.deepEqual(validateEvent(event), []);
      if (event.type === 'overcharged') overcharged += 1;
    }
    if ((tick + 1) % 30 === 0) {
      assert.deepEqual(validate('SimState', state), [], `invalid state at tick ${tick + 1}`);
    }
  }
  assert.ok(events > 0);
  assert.ok(overcharged >= 1, `seed ${seed}: expected an Overcharge in the long run`);
  return sim.hash();
}

test('long seeded shockwave/chain runs stay valid and deterministic', () => {
  for (const seed of [0x51a7c0de, 0x1badb002]) {
    assert.equal(runLong(seed), runLong(seed));
  }
});
