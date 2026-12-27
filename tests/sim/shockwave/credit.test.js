import test from 'node:test';
import assert from 'node:assert/strict';

import { BOMB, BUTTON, CHAIN, SCORE } from '../../../src/contracts/constants.js';
import { createInputFrame, validate } from '../../../src/contracts/types.js';
import { validateEvent } from '../../../src/contracts/events.js';
import { addBomb, flatArena, neutral, placePlayer, stepOne, waveSim } from './helpers.js';

test('a bomb of B lit by A chain KOs C for A', () => {
  const sim = waveSim({ players: 3, arena: flatArena(), rules: { startHearts: 1 } });
  const state = sim.getState();
  placePlayer(state.players[0], -40, 0, -40);
  placePlayer(state.players[1], 40, 0, -40);
  placePlayer(state.players[2], 3.8, 0, 0);
  const bombA = addBomb(state, {
    ownerId: 0, tier: 1, variant: 'standard', fuseTicks: 0,
    pos: { x: 0, y: BOMB.radius[0], z: 0 },
  });
  const bombB = addBomb(state, {
    ownerId: 1, tier: 1, variant: 'standard', fuseTicks: 10000,
    pos: { x: 1.8, y: BOMB.radius[0], z: 0 },
  });
  let ko = null;
  let blastA = null;
  let blastB = null;
  for (let tick = 1; tick <= 20 && ko === null; tick++) {
    const events = sim.step(neutral());
    for (const event of events) {
      assert.deepEqual(validateEvent(event), []);
      if (event.type === 'blast' && event.bombId === bombA.id) blastA = event;
      if (event.type === 'blast' && event.bombId === bombB.id) blastB = event;
      if (event.type === 'player_ko' && event.playerId === 2) ko = { tick, event };
    }
  }
  assert.ok(blastA && blastB);
  assert.equal(blastA.chainId, blastB.chainId);
  assert.equal(blastB.chainIndex, 2);
  assert.equal(blastB.ownerId, 1, 'the blast event keeps the bomb owner');
  assert.ok(ko);
  assert.equal(ko.tick, 1 + CHAIN.staggerTicks);
  assert.equal(ko.event.cause, 'blast');
  assert.equal(ko.event.byId, 0, 'the chain owner A gets the KO');
  assert.equal(state.players[2].alive, false);
  assert.equal(state.players[0].kos, 1);
  assert.equal(state.players[0].points, SCORE.ko * CHAIN.multiplier[2]);
  assert.equal(state.players[1].kos, 0);
  assert.equal(state.players[1].points, 0);
  assert.deepEqual(validate('SimState', state), []);
});

test('a launched bomb credits its launcher A with the KO', () => {
  const sim = waveSim({ players: 3, arena: flatArena(), rules: { startHearts: 1 } });
  const state = sim.getState();
  placePlayer(state.players[0], -40, 0, -40);
  placePlayer(state.players[1], 40, 0, -40);
  placePlayer(state.players[2], 4.5, 0, 0);
  const bombA = addBomb(state, {
    ownerId: 0, tier: 1, variant: 'standard', fuseTicks: 0,
    pos: { x: 0, y: BOMB.radius[0], z: 0 },
  });
  const bombB = addBomb(state, {
    ownerId: 1, tier: 1, variant: 'standard', fuseTicks: 10,
    pos: { x: 2.7, y: BOMB.radius[0], z: 0 },
  });
  let launch = null;
  let blastB = null;
  let ko = null;
  for (let tick = 1; tick <= 20 && ko === null; tick++) {
    const events = sim.step(neutral());
    for (const event of events) {
      assert.deepEqual(validateEvent(event), []);
      if (event.type === 'bomb_launched' && event.bombId === bombB.id) launch = { tick, event };
      if (event.type === 'blast' && event.bombId === bombB.id) blastB = event;
      if (event.type === 'player_ko' && event.playerId === 2) ko = { tick, event };
    }
  }
  assert.ok(launch);
  assert.equal(launch.tick, 1);
  assert.equal(launch.event.byId, 0);
  assert.ok(blastB);
  assert.notEqual(blastB.chainId, undefined);
  assert.equal(blastB.ownerId, 1, 'the blast event owner stays B');
  assert.ok(ko);
  assert.equal(ko.event.cause, 'blast');
  assert.equal(ko.event.byId, 0, 'A launched it, so A gets the KO');
  assert.equal(state.players[0].kos, 1);
  assert.equal(state.players[1].kos, 0);
  assert.equal(state.players[0].points, SCORE.ko * CHAIN.multiplier[1]);
  assert.ok(bombA.id < bombB.id);
  assert.deepEqual(validate('SimState', state), []);
});

test('if B grabs the launched bomb first, B gets the KO instead', () => {
  const sim = waveSim({ players: 3, arena: flatArena(), rules: { startHearts: 1 } });
  const state = sim.getState();
  placePlayer(state.players[0], -40, 0, -40);
  placePlayer(state.players[1], 2.7, 0, 0);
  placePlayer(state.players[2], 4.5, 0, 0);
  addBomb(state, {
    ownerId: 0, tier: 1, variant: 'standard', fuseTicks: 0,
    pos: { x: 0, y: BOMB.radius[0], z: 0 },
  });
  const bombB = addBomb(state, {
    ownerId: 1, tier: 1, variant: 'standard', fuseTicks: 10,
    pos: { x: 2.7, y: BOMB.radius[0], z: 0 },
  });
  const first = sim.step(neutral());
  assert.ok(first.some((e) => e.type === 'bomb_launched' && e.bombId === bombB.id && e.byId === 0));

  const grabbed = stepOne(sim, 1, createInputFrame({ pressed: BUTTON.GRAB }));
  assert.ok(grabbed.some((e) => e.type === 'bomb_grabbed' && e.bombId === bombB.id && e.playerId === 1));
  assert.equal(bombB.ownerId, 1);
  assert.equal(bombB.phase, 'carried');
  assert.equal(state.players[1].carryingId, bombB.id);

  // Set the held fuse off so the real sim settles the detonation and KO next tick.
  bombB.fuseTicks = 0;
  let ko = null;
  let blastB = null;
  for (let tick = 1; tick <= 5 && ko === null; tick++) {
    const events = sim.step(neutral());
    for (const event of events) {
      assert.deepEqual(validateEvent(event), []);
      if (event.type === 'blast' && event.bombId === bombB.id) blastB = event;
      if (event.type === 'player_ko' && event.playerId === 2) ko = { tick, event };
    }
  }
  assert.ok(blastB);
  assert.equal(blastB.ownerId, 1);
  assert.ok(ko);
  assert.equal(ko.event.cause, 'blast');
  assert.equal(ko.event.byId, 1, 'the grabber B gets the KO');
  assert.equal(state.players[1].kos, 1);
  assert.equal(state.players[0].kos, 0);
  assert.equal(state.players[1].points, SCORE.ko * CHAIN.multiplier[1]);
  assert.deepEqual(validate('SimState', state), []);
});
