import test from 'node:test';
import assert from 'node:assert/strict';

import { validate } from '../../../src/contracts/types.js';
import { validateEvent } from '../../../src/contracts/events.js';
import { BOMB, BUTTON, PLAYER } from '../../../src/contracts/constants.js';
import { len2 } from '../../../src/contracts/dmath.js';
import {
  addLongBomb, at, flatArena, framesForOne, neutralFrames, place, simWith, walkFrame,
} from './helpers.js';

test('slowpoke halves walking speed and times out with a curse_changed loss', () => {
  const sim = simWith({ arena: flatArena(), players: 1 });
  const state = sim.getState();
  const player = state.players[0];
  place(player, 0, 0, 0);
  player.curse = { kind: 'slowpoke', ticksLeft: PLAYER.curseTicks };
  const move = framesForOne(walkFrame(1, 0));

  for (let i = 0; i < 30; i++) {
    const events = sim.step(move);
    for (const event of events) assert.deepEqual(validateEvent(event), []);
  }
  assert.ok(Math.abs(len2(player.vel.x, player.vel.z) - PLAYER.speed * 0.5) < 1e-6);

  let clearedAt = null;
  let lossEvent = null;
  for (let tick = 30; tick < PLAYER.curseTicks + 40; tick++) {
    const events = sim.step(move);
    for (const event of events) assert.deepEqual(validateEvent(event), []);
    if (player.curse === null) {
      clearedAt = tick + 1;
      lossEvent = events.find((event) => event.type === 'curse_changed' && event.kind === null);
      break;
    }
  }
  assert.ok(clearedAt !== null, 'slowpoke expired');
  assert.ok(clearedAt <= PLAYER.curseTicks + 2);
  assert.ok(lossEvent);
  assert.equal(lossEvent.playerId, 0);
  assert.equal(lossEvent.fromId, null);
  assert.equal(player.curse, null);
  // Speed recovers once the curse is gone.
  for (let i = 0; i < 30; i++) sim.step(move);
  assert.ok(Math.abs(len2(player.vel.x, player.vel.z) - PLAYER.speed) < 1e-6);
  assert.deepEqual(validate('SimState', state), []);
});

test('leakyFuse halves the fuse of placed bombs and times out cleanly', () => {
  const sim = simWith({ arena: flatArena(), players: 1 });
  const state = sim.getState();
  const player = state.players[0];
  place(player, 0, 0, 0);
  player.curse = { kind: 'leakyFuse', ticksLeft: 50 };
  const events = sim.step(framesForOne(walkFrame(0, 0, { pressed: BUTTON.BOMB })));
  for (const event of events) assert.deepEqual(validateEvent(event), []);
  assert.equal(state.bombs.length, 1);
  assert.equal(state.bombs[0].fuseTicks, Math.floor(BOMB.fuseTicks / 2));
  assert.equal(state.bombs[0].variant, 'standard');

  let cleared = false;
  let loss = null;
  for (let i = 0; i < 60; i++) {
    const tickEvents = sim.step(neutralFrames());
    const changed = tickEvents.find((event) => event.type === 'curse_changed' && event.kind === null);
    if (changed) {
      loss = changed;
      cleared = true;
      break;
    }
  }
  assert.equal(cleared, true);
  assert.equal(player.curse, null);
  assert.equal(loss.playerId, 0);
  assert.equal(loss.fromId, null);
  assert.deepEqual(validate('SimState', state), []);
});

test('butterfingers force-throws a carried bomb after 45 ticks, then the curse ends', () => {
  const sim = simWith({ arena: flatArena(), players: 1 });
  const state = sim.getState();
  const player = state.players[0];
  place(player, 0, 0, 0);
  player.curse = { kind: 'butterfingers', ticksLeft: PLAYER.curseTicks };
  const bomb = addLongBomb(state, 0, BOMB.radius[0], 0, 10000);
  const grab = sim.step(framesForOne(walkFrame(0, 0, { pressed: BUTTON.GRAB })));
  for (const event of grab) assert.deepEqual(validateEvent(event), []);
  assert.equal(bomb.phase, 'carried');
  assert.equal(player.carryingId, bomb.id);
  assert.equal(bomb.carrierId, 0);

  for (let i = 0; i < 44; i++) {
    const events = sim.step(neutralFrames());
    assert.equal(bomb.phase, 'carried', `still carried after ${i + 1} extra ticks`);
    for (const event of events) assert.deepEqual(validateEvent(event), []);
  }
  const throwEvents = sim.step(neutralFrames());
  assert.ok(throwEvents.some((event) => event.type === 'bomb_thrown'));
  assert.equal(bomb.phase, 'airborne');
  assert.equal(player.carryingId, null);
  assert.equal(bomb.carrierId, null);

  let loss = null;
  for (let i = 0; i < PLAYER.curseTicks + 20; i++) {
    const events = sim.step(neutralFrames());
    const changed = events.find((event) => event.type === 'curse_changed' && event.kind === null);
    if (changed) {
      loss = changed;
      break;
    }
  }
  assert.ok(loss);
  assert.equal(player.curse, null);
  assert.equal(loss.playerId, 0);
  assert.deepEqual(validate('SimState', state), []);
});

test('touching a rival passes the curse with its remaining ticks, and not back for 60 ticks', () => {
  const sim = simWith({ arena: flatArena(), players: 2 });
  const state = sim.getState();
  const giver = state.players[0];
  const receiver = state.players[1];
  place(giver, 0, 0, 0);
  place(receiver, 2 * PLAYER.radius + 0.05, 0, 0);
  giver.curse = { kind: 'slowpoke', ticksLeft: 100 };

  const first = sim.step(neutralFrames());
  for (const event of first) assert.deepEqual(validateEvent(event), []);
  const gained = first.find((event) => event.type === 'curse_changed' && event.kind !== null);
  const lost = first.find((event) => event.type === 'curse_changed' && event.kind === null);
  assert.ok(gained);
  assert.equal(gained.playerId, receiver.id);
  assert.equal(gained.fromId, giver.id);
  assert.equal(gained.kind, 'slowpoke');
  assert.ok(lost);
  assert.equal(lost.playerId, giver.id);
  assert.equal(lost.fromId, null);
  assert.equal(giver.curse, null);
  assert.equal(receiver.curse.kind, 'slowpoke');
  assert.equal(receiver.curse.ticksLeft, 99);

  // Still touching: the same curse cannot go back for 60 ticks.
  for (let tick = 2; tick <= 60; tick++) {
    const events = sim.step(neutralFrames());
    for (const event of events) assert.deepEqual(validateEvent(event), []);
    assert.equal(giver.curse, null, `no return at tick ${tick}`);
    assert.equal(receiver.curse.kind, 'slowpoke');
  }
  const back = sim.step(neutralFrames());
  const regained = back.find((event) => event.type === 'curse_changed' && event.kind !== null);
  assert.ok(regained);
  assert.equal(regained.playerId, giver.id);
  assert.equal(regained.fromId, receiver.id);
  assert.equal(regained.kind, 'slowpoke');
  assert.equal(giver.curse.kind, 'slowpoke');
  assert.equal(receiver.curse, null);
  assert.ok(giver.curse.ticksLeft < 99);
  assert.deepEqual(validate('SimState', state), []);
});

test('a rival who already has a curse or is out of touch does not take one', () => {
  // Already cursed: no transfer.
  const sim = simWith({ arena: flatArena(), players: 2 });
  const state = sim.getState();
  const [a, b] = state.players;
  place(a, 0, 0, 0);
  place(b, 2 * PLAYER.radius + 0.05, 0, 0);
  a.curse = { kind: 'slowpoke', ticksLeft: 100 };
  b.curse = { kind: 'leakyFuse', ticksLeft: 100 };
  sim.step(neutralFrames());
  assert.equal(a.curse.kind, 'slowpoke');
  assert.equal(b.curse.kind, 'leakyFuse');

  // Same team: no transfer.
  const teammates = simWith({ arena: flatArena(), players: 2 });
  const teamState = teammates.getState();
  const [c, d] = teamState.players;
  c.team = 0;
  d.team = 0;
  place(c, 0, 0, 0);
  place(d, 2 * PLAYER.radius + 0.05, 0, 0);
  c.curse = { kind: 'slowpoke', ticksLeft: 100 };
  teammates.step(neutralFrames());
  assert.equal(c.curse.kind, 'slowpoke');
  assert.equal(d.curse, null);

  // Too far: no transfer.
  const apart = simWith({ arena: flatArena(), players: 2 });
  const apartState = apart.getState();
  const [e, f] = apartState.players;
  place(e, 0, 0, 0);
  place(f, 2 * PLAYER.radius + 0.2, 0, 0);
  e.curse = { kind: 'slowpoke', ticksLeft: 100 };
  apart.step(neutralFrames());
  assert.equal(e.curse.kind, 'slowpoke');
  assert.equal(f.curse, null);
});

test('a KO clears the curse and emits a loss', () => {
  const sim = simWith({ arena: flatArena(), players: 1 });
  const state = sim.getState();
  const player = state.players[0];
  player.curse = { kind: 'butterfingers', ticksLeft: 200 };
  place(player, 0, -10, 0);
  const events = sim.step(neutralFrames());
  for (const event of events) assert.deepEqual(validateEvent(event), []);
  assert.equal(player.alive, false);
  assert.equal(player.curse, null);
  const loss = events.find((event) => event.type === 'curse_changed' && event.kind === null);
  assert.ok(loss);
  assert.equal(loss.playerId, 0);
  assert.equal(loss.fromId, null);
  assert.ok(events.some((event) => event.type === 'player_ko'));
  assert.deepEqual(validate('SimState', state), []);
});
