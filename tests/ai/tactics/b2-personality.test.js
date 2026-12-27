import test from 'node:test';
import assert from 'node:assert/strict';
import { CHARACTER_REGISTRY } from '../../../src/contracts/characters.js';
import { BUTTON } from '../../../src/contracts/constants.js';
import { createMatchRules, createSlots } from '../../../src/contracts/types.js';
import { createSim } from '../../../src/sim/index.js';
import { createBot } from '../../../src/ai/index.js';
import { DEFAULT_WEIGHTS, pickupReach, weightFor } from '../../../src/ai/personality.js';
import { at, flatArena } from '../helpers/nav-fixtures.js';

const NEUTRAL = Object.freeze({ moveX: 0, moveZ: 0, held: 0, pressed: 0 });
const FLAT = flatArena(12);

test('weightFor returns the registry weights themselves and pickupReach follows greed', () => {
  for (const id of ['tuggs', 'pipla', 'mox', 'dob', 'fenn', 'gildy']) {
    assert.equal(weightFor(id), CHARACTER_REGISTRY[id].ai, id);
    assert.ok(Object.isFrozen(weightFor(id)), `${id} weights are frozen`);
    assert.ok(Math.abs(pickupReach(weightFor(id)) - (8 + 24 * CHARACTER_REGISTRY[id].ai.greed)) < 1e-9, id);
  }
  assert.equal(weightFor('unknown'), DEFAULT_WEIGHTS);
  assert.equal(weightFor('__proto__'), DEFAULT_WEIGHTS);
  assert.ok(Math.abs(pickupReach(DEFAULT_WEIGHTS) - (8 + 24 * DEFAULT_WEIGHTS.greed)) < 1e-9);
});

function duelPumps(charId, seed) {
  const slots = createSlots(['bot', 'human', 'off', 'off'], 'hard');
  slots[0].charId = charId;
  const sim = createSim({
    // Classic Stats, because this counts held ticks, and with character stats a slow pumper simply holds longer.
    seed, arena: FLAT, slots, rules: createMatchRules({ chaos: 0, startHearts: 3, classicStats: true }), boss: null,
  });
  const state = sim.getState();
  Object.assign(state.players[0], { pos: at(-4, 0, 0), vel: at(0, 0, 0), grounded: true });
  Object.assign(state.players[1], { pos: at(4, 0, 0), vel: at(0, 0, 0), grounded: true });
  state.crates = [];
  const bot = createBot({ playerId: 0, difficulty: 'hard', seed, arena: FLAT });
  let pumps = 0;
  for (let t = 0; t < 1200; t++) {
    const frame = bot.think(state);
    if ((frame.held & BUTTON.PUMP) !== 0) pumps += 1;
    sim.step([frame, NEUTRAL]);
  }
  return pumps;
}

test('Hard characters pump according to their personality, and fenn never pumps', () => {
  const pumps = { tuggs: 0, pipla: 0, gildy: 0, fenn: 0 };
  for (let seed = 1; seed <= 6; seed++) {
    for (const charId of Object.keys(pumps)) pumps[charId] += duelPumps(charId, seed);
  }
  console.log(`[personality] pump ticks: ${JSON.stringify(pumps)}`);
  assert.equal(pumps.fenn, 0, 'fenn below 0.35 never pumps');
  assert.ok(pumps.pipla > pumps.tuggs * 2, `pipla ${pumps.pipla} vs tuggs ${pumps.tuggs}`);
  assert.ok(pumps.gildy > pumps.tuggs * 2, `gildy ${pumps.gildy} vs tuggs ${pumps.tuggs}`);
});
