import test from 'node:test';
import assert from 'node:assert/strict';

import { validate } from '../../../src/contracts/types.js';
import { validateEvent } from '../../../src/contracts/events.js';
import { BOMB, ENUMS, PLAYER } from '../../../src/contracts/constants.js';
import {
  addDueBomb, at, lootArena, neutralFrames, place, simWith,
} from './helpers.js';

/**
 * Breaks the single crate at (0, 0, -12), then walks player 0 onto the pickup it drops.
 * @returns {{ sim: object, state: object, player: object, spawnEvents: object[], takeEvents: object[] }}
 */
function spawnAndTake(kind, { loadout = {}, startHearts = 3 } = {}) {
  const sim = simWith({ arena: lootArena(kind), players: 1, startHearts, loadouts: [loadout] });
  const state = sim.getState();
  const player = state.players[0];
  place(player, 0, 0, -8);
  addDueBomb(state, 0, BOMB.radius[0], -12);
  const spawnEvents = sim.step(neutralFrames());
  for (const event of spawnEvents) assert.deepEqual(validateEvent(event), []);
  place(player, 0, 0, -12);
  const takeEvents = sim.step(neutralFrames());
  for (const event of takeEvents) assert.deepEqual(validateEvent(event), []);
  assert.deepEqual(validate('SimState', state), []);
  return { sim, state, player, spawnEvents, takeEvents };
}

test('a broken crate spawns its loot; a crate with no loot spawns nothing', () => {
  const sim = simWith({ arena: lootArena('fireUp'), players: 1 });
  const state = sim.getState();
  place(state.players[0], 0, 0, -8);
  addDueBomb(state, 0, BOMB.radius[0], -12);
  const events = sim.step(neutralFrames());
  const spawned = events.find((event) => event.type === 'pickup_spawned');
  assert.ok(spawned);
  assert.equal(spawned.kind, 'fireUp');
  assert.deepEqual(spawned.pos, { x: 0, y: 0, z: -12 });
  assert.equal(state.pickups.length, 1);
  assert.equal(state.pickups[0].kind, 'fireUp');
  assert.equal(state.pickups[0].pos.x, 0);
  assert.equal(state.pickups[0].pos.y, 0);
  assert.equal(state.pickups[0].pos.z, -12);
  assert.equal(state.pickups[0].age, 1);
  assert.equal(state.pickups[0].id, spawned.pickupId);

  const empty = simWith({ arena: lootArena(null), players: 1 });
  const emptyState = empty.getState();
  place(emptyState.players[0], 0, 0, -8);
  addDueBomb(emptyState, 0, BOMB.radius[0], -12);
  const emptyEvents = empty.step(neutralFrames());
  assert.equal(emptyEvents.some((event) => event.type === 'pickup_spawned'), false);
  assert.equal(emptyState.pickups.length, 0);
});

test('each pickup applies its effect, emits pickup_taken and is used up', () => {
  const cases = [
    ['bombUp', {}, 3, (player) => assert.equal(player.stats.bombs, 2)],
    ['fireUp', {}, 3, (player) => assert.equal(player.stats.fire, 1)],
    ['speedUp', {}, 3, (player) => assert.equal(player.stats.speed, 1)],
    ['heart', {}, 2, (player) => assert.equal(player.hearts, 3)],
    ['kick', {}, 3, (player) => assert.equal(player.stats.kick, true)],
    ['remote', {}, 3, (player) => assert.equal(player.stats.remote, true)],
    ['megaCore', {}, 3, (player) => assert.equal(player.stats.megaCore, true)],
    ['miniPack', {}, 3, (player) => assert.equal(player.stats.mini, 5)],
  ];
  for (const [kind, loadout, startHearts, check] of cases) {
    const { state, player, spawnEvents, takeEvents } = spawnAndTake(kind, { loadout, startHearts });
    const spawned = spawnEvents.find((event) => event.type === 'pickup_spawned');
    assert.ok(spawned, `${kind}: pickup_spawned`);
    assert.equal(spawned.kind, kind);
    const taken = takeEvents.find((event) => event.type === 'pickup_taken');
    assert.ok(taken, `${kind}: pickup_taken`);
    assert.equal(taken.kind, kind);
    assert.equal(taken.playerId, 0);
    assert.equal(taken.pickupId, spawned.pickupId);
    assert.equal(state.pickups.length, 0);
    check(player);
  }
});

test('the hex pickup gives a random curse and emits curse_changed', () => {
  const { state, player, takeEvents } = spawnAndTake('hex');
  assert.ok(player.curse);
  assert.ok(ENUMS.CurseKind.includes(player.curse.kind));
  assert.equal(player.curse.ticksLeft, PLAYER.curseTicks);
  const changed = takeEvents.find((event) => event.type === 'curse_changed');
  assert.ok(changed);
  assert.equal(changed.playerId, 0);
  assert.equal(changed.fromId, null);
  assert.equal(changed.kind, player.curse.kind);
  assert.equal(state.pickups.length, 0);
});

test('pickup stats cap out cleanly and a heart never lowers a player above max', () => {
  const maxCases = [
    ['bombUp', { bombs: PLAYER.maxBombs - 1 }, PLAYER.maxBombs, 'bombs'],
    ['fireUp', { fire: PLAYER.maxFireUps - 1 }, PLAYER.maxFireUps, 'fire'],
    ['speedUp', { speed: PLAYER.maxSpeedUps - 1 }, PLAYER.maxSpeedUps, 'speed'],
  ];
  for (const [kind, loadout, cap, field] of maxCases) {
    const { sim, state, player } = spawnAndTake(kind, { loadout });
    assert.equal(player.stats[field], cap);
    // A second pickup at the cap is still taken and consumed.
    state.pickups.push({
      id: state.nextId++, kind, pos: at(player.pos.x, player.pos.y, player.pos.z), age: 0,
    });
    const events = sim.step(neutralFrames());
    assert.ok(events.some((event) => event.type === 'pickup_taken'));
    assert.equal(player.stats[field], cap);
    assert.equal(state.pickups.length, 0);
  }

  // Direct second pickup at the cap through the real tick.
  {
    const sim = simWith({ arena: lootArena('bombUp'), players: 1, loadouts: [{ bombs: PLAYER.maxBombs }] });
    const state = sim.getState();
    const player = state.players[0];
    place(player, 0, 0, 0);
    state.pickups.push({ id: state.nextId++, kind: 'bombUp', pos: at(0, 0, 0), age: 0 });
    const events = sim.step(neutralFrames());
    assert.ok(events.some((event) => event.type === 'pickup_taken'));
    assert.equal(player.stats.bombs, PLAYER.maxBombs);
    assert.equal(state.pickups.length, 0);
  }

  // A heart at max is consumed without changing hearts, and above max it never lowers them.
  {
    const sim = simWith({ arena: lootArena('heart'), players: 1, startHearts: PLAYER.maxHearts });
    const state = sim.getState();
    const player = state.players[0];
    place(player, 0, 0, 0);
    state.pickups.push({ id: state.nextId++, kind: 'heart', pos: at(0, 0, 0), age: 0 });
    const events = sim.step(neutralFrames());
    assert.ok(events.some((event) => event.type === 'pickup_taken'));
    assert.equal(player.hearts, PLAYER.maxHearts);
    assert.equal(state.pickups.length, 0);
  }
  {
    const sim = simWith({ arena: lootArena('heart'), players: 1, startHearts: 3 });
    const state = sim.getState();
    const player = state.players[0];
    place(player, 0, 0, 0);
    player.hearts = PLAYER.maxHearts + 2;
    state.pickups.push({ id: state.nextId++, kind: 'heart', pos: at(0, 0, 0), age: 0 });
    const events = sim.step(neutralFrames());
    assert.ok(events.some((event) => event.type === 'pickup_taken'));
    assert.equal(player.hearts, PLAYER.maxHearts + 2);
  }
});

test('the nearest touching player takes a pickup and a tie goes to the lower id', () => {
  const sim = simWith({ arena: lootArena(null), players: 3 });
  const state = sim.getState();
  place(state.players[0], -0.2, 0, 0);
  place(state.players[1], 0, 0, 8);
  place(state.players[2], 0.2, 0, 0);
  state.pickups.push({ id: state.nextId++, kind: 'fireUp', pos: at(0, 0, 0), age: 0 });
  const tieEvents = sim.step(neutralFrames());
  const tieTaken = tieEvents.find((event) => event.type === 'pickup_taken');
  assert.equal(tieTaken.playerId, 0);
  assert.equal(state.players[0].stats.fire, 1);

  // A nearer higher id beats a farther lower id.
  place(state.players[0], 0.7, 0, 0);
  place(state.players[2], 0.1, 0, 0);
  state.pickups.push({ id: state.nextId++, kind: 'speedUp', pos: at(0, 0, 0), age: 0 });
  const nearEvents = sim.step(neutralFrames());
  const nearTaken = nearEvents.find((event) => event.type === 'pickup_taken');
  assert.equal(nearTaken.playerId, 2);
  assert.equal(state.players[2].stats.speed, 1);
});

test('pickups keep aging and are not taken by a non-touching or non-standing player', () => {
  const sim = simWith({ arena: lootArena(null), players: 2 });
  const state = sim.getState();
  place(state.players[0], 0, 0, -8);
  const far = state.players[1];
  place(far, 5, 0, 5);
  far.alive = false;
  far.hearts = 0;
  state.pickups.push({ id: state.nextId++, kind: 'kick', pos: at(0, 0, -12), age: 0 });
  const events = sim.step(neutralFrames());
  assert.equal(events.some((event) => event.type === 'pickup_taken'), false);
  assert.equal(state.pickups.length, 1);
  assert.equal(state.pickups[0].age, 1);
  assert.deepEqual(validate('SimState', state), []);
});
