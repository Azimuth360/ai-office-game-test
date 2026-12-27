import test from 'node:test';
import assert from 'node:assert/strict';

import { createSim } from '../../../src/sim/index.js';
import {
  createInputFrame, createMatchRules, createSlots, validate,
} from '../../../src/contracts/types.js';
import { validateEvent } from '../../../src/contracts/events.js';
import { BLAST, BOMB, BUTTON, CHAIN } from '../../../src/contracts/constants.js';
import { makeConfig } from '../helpers/arena.js';

const neutral = () => Array.from({ length: 8 }, () => createInputFrame());

function onePlayer(rulesOver = {}, loadout = null) {
  const slots = createSlots(['human']);
  if (loadout) slots[0].loadout = { ...loadout };
  return createSim(makeConfig({
    slots,
    rules: createMatchRules({ chaos: 0, startHearts: 3, classicStats: true, ...rulesOver }),
  }));
}

test('a bomb blasts exactly 150 ticks after placement', () => {
  const sim = onePlayer();
  let placed = null;
  let blasted = null;
  for (let tick = 0; tick < 200; tick++) {
    const frames = neutral();
    if (tick === 0) frames[0] = createInputFrame({ pressed: BUTTON.BOMB });
    const events = sim.step(frames);
    for (const event of events) {
      assert.deepEqual(validateEvent(event), []);
      if (event.type === 'bomb_placed') placed = event;
      if (event.type === 'blast') blasted = event;
    }
  }
  assert.ok(placed);
  assert.ok(blasted);
  assert.equal(blasted.tick - placed.tick, BOMB.fuseTicks);
  assert.equal(blasted.bombId, placed.bombId);
  assert.equal(blasted.radius, BOMB.blastRadius[0]);
  assert.equal(blasted.tier, 1);
  assert.equal(sim.getState().bombs.length, 0);
  assert.deepEqual(validate('SimState', sim.getState()), []);
});

test('the bomb limit holds and frees up after detonation', () => {
  const sim = onePlayer();
  let placed = 0;
  let consumed = 0;
  let blockedByLimit = false;
  for (let tick = 0; tick < 5; tick++) {
    const frames = neutral();
    frames[0] = createInputFrame({ pressed: BUTTON.BOMB });
    for (const event of sim.step(frames)) {
      if (event.type === 'bomb_placed') placed += 1;
      if (event.type === 'input_consumed' && event.button === BUTTON.BOMB) consumed += 1;
      if (tick >= 2 && event.type === 'bomb_placed') blockedByLimit = true;
    }
  }
  assert.equal(sim.getState().bombs.length, 1, 'the starting limit is one bomb');
  assert.equal(placed, 1);
  assert.equal(consumed, 1, 'presses over the limit stay buffered, not consumed');
  assert.equal(blockedByLimit, false);

  // Let both bombs explode, then place again.
  for (let tick = 5; tick < 220; tick++) sim.step(neutral());
  assert.equal(sim.getState().bombs.length, 0);
  const returnFrames = neutral();
  returnFrames[0] = createInputFrame({ pressed: BUTTON.BOMB });
  const placedAgain = sim.step(returnFrames).filter((e) => e.type === 'bomb_placed').length;
  assert.equal(placedAgain, 1);
  assert.equal(sim.getState().bombs.length, 1);
  assert.equal(sim.getState().players[0].alive, true);
});

test('forty due bombs respect the 32 active blast cap and all still explode', () => {
  const sim = createSim(makeConfig({
    slots: createSlots([]),
    rules: createMatchRules({ chaos: 0, classicStats: true }),
  }));
  const state = sim.getState();
  for (let i = 0; i < 40; i++) {
    const id = state.nextId++;
    state.bombs.push({
      id, ownerId: null, tier: 1, variant: 'standard', phase: 'resting',
      pos: { x: (i % 8) * 0.5, y: BOMB.radius[0], z: Math.floor(i / 8) * 0.5 },
      vel: { x: 0, y: 0, z: 0 }, fuseTicks: 0, blastRadius: BOMB.blastRadius[0],
      remote: false, carrierId: null, hops: 0,
    });
  }
  const blasted = new Set();
  let maxActive = 0;
  let sawOverflow = false;
  for (let tick = 0; tick < 80; tick++) {
    const events = sim.step(neutral());
    for (const event of events) {
      assert.deepEqual(validateEvent(event), []);
      if (event.type === 'blast') blasted.add(event.bombId);
    }
    maxActive = Math.max(maxActive, state.blasts.length);
    if (state.blasts.length === BLAST.maxActive && state.bombs.length > 0) sawOverflow = true;
    if (tick % 10 === 0) assert.deepEqual(validate('SimState', state), []);
    if (state.bombs.length === 0 && blasted.size === 40) break;
  }
  assert.ok(maxActive <= BLAST.maxActive);
  assert.equal(maxActive, BLAST.maxActive);
  assert.equal(sawOverflow, true, 'overflow bombs should wait with fuse 0');
  assert.equal(blasted.size, 40);
  assert.equal(state.bombs.length, 0);
});

test('stats, rules.startTier and overcharge shape bomb tier, radius and limit', () => {
  const slots = createSlots(['human']);
  slots[0].loadout = {
    bombs: 2, fire: 1, speed: 2, kick: false, remote: false, megaCore: false, mini: 0,
  };
  const sim = createSim(makeConfig({
    slots,
    rules: createMatchRules({ chaos: 0, startHearts: 3, startTier: 2, classicStats: true }),
  }));
  const press = neutral();
  press[0] = createInputFrame({ pressed: BUTTON.BOMB });
  sim.step(press);
  const first = sim.getState().bombs[0];
  assert.equal(first.tier, 2);
  assert.ok(Math.abs(first.blastRadius - (BOMB.blastRadius[1] + BOMB.radiusPerFireUp)) < 1e-9);
  sim.step(press);
  assert.equal(sim.getState().bombs.length, 2, 'stats.bombs sets the limit');
  sim.step(press);
  assert.equal(sim.getState().bombs.length, 2);

  const over = createSim(makeConfig({
    slots: createSlots(['human']),
    rules: createMatchRules({ chaos: 0, startHearts: 3, startTier: 1, classicStats: true }),
  }));
  over.getState().players[0].overchargeTicks = CHAIN.overchargeTicks;
  over.step(press);
  const charged = over.getState().bombs[0];
  assert.equal(charged.tier, 2);
  assert.equal(charged.blastRadius, BOMB.blastRadius[1]);
});
