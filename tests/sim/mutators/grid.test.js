import test from 'node:test';
import assert from 'node:assert/strict';

import { ENUMS } from '../../../src/contracts/constants.js';
import { validate } from '../../../src/contracts/types.js';
import { validateEvent } from '../../../src/contracts/events.js';
import {
  allNumbersFinite, buildSim, fourPlayerScript, makeArena, neutralFrames,
} from './helpers.js';

const PRESETS = ENUMS.BattlePreset;
const MUTATORS = ENUMS.MutatorId;
const TICKS = 600;

test('every preset x mutator pair runs 600 scripted ticks on the real sim with valid state and events', () => {
  const started = performance.now();
  const seen = { bomb_placed: 0, bomb_grabbed: 0, bomb_thrown: 0, mutator_warned: 0, mutator_started: 0 };
  let runs = 0;
  for (const preset of PRESETS) {
    for (const mutatorId of MUTATORS) {
      const sim = buildSim({
        arena: makeArena(),
        players: 4,
        seed: 0x5a17c0de,
        classicStats: false,
        loadouts: [
          { bombs: 2 },
          { bombs: 2, mini: 1 },
          { bombs: 2, fire: 1 },
          { bombs: 2, speed: 1 },
        ],
        rules: {
          chaos: 3, mutators: [mutatorId], preset, roundTicks: 7200,
          startHearts: 3, suddenDeath: true,
        },
      });
      const state = sim.getState();
      for (let tick = 1; tick <= TICKS; tick++) {
        const events = sim.step(fourPlayerScript(tick));
        for (const event of events) {
          assert.deepEqual(validateEvent(event), [], `${preset}/${mutatorId} tick ${tick} ${event.type}`);
          if (Object.hasOwn(seen, event.type)) seen[event.type] += 1;
        }
        assert.equal(allNumbersFinite(state), true, `${preset}/${mutatorId} finite at tick ${tick}`);
        if (tick % 60 === 0) {
          assert.deepEqual(validate('SimState', sim.snapshot()), [], `${preset}/${mutatorId} tick ${tick}`);
        }
      }
      assert.deepEqual(validate('SimState', sim.snapshot()), [], `${preset}/${mutatorId} final`);
      assert.equal(allNumbersFinite(sim.snapshot()), true);
      assert.ok(state.mutators.length <= 2);
      runs += 1;
    }
  }
  const elapsed = performance.now() - started;
  assert.equal(runs, PRESETS.length * MUTATORS.length);
  assert.ok(seen.bomb_placed > 0, 'script placed bombs');
  assert.ok(seen.bomb_grabbed > 0, 'script grabbed bombs');
  assert.ok(seen.bomb_thrown > 0, 'script threw bombs');
  assert.ok(seen.mutator_warned > 0 && seen.mutator_started > 0);
  assert.ok(elapsed < 20000, `grid took ${elapsed.toFixed(1)} ms`);
});
