import test from 'node:test';
import assert from 'node:assert/strict';

import { validate } from '../../../src/contracts/types.js';
import { validateEvent } from '../../../src/contracts/events.js';
import { BOMB, BONK, BUTTON, PLAYER } from '../../../src/contracts/constants.js';
import {
  addBomb, addBombAtFeet, bombSim, inputFrame, neutralFrames, placePlayer, pressBomb, pressGrab,
  stepOne,
} from './helpers.js';

/** Throws a bomb at two rivals positioned dx1 and dx2 metres ahead of the thrower. */
function threePlayerThrow({ variant = 'standard', tier = 1, dx1, dx2, hearts = 3 }) {
  const sim = bombSim({ players: 3, rules: { startHearts: hearts } });
  const state = sim.getState();
  const p0 = placePlayer(state.players[0], -10, 0, -15, { x: 1, z: 0 });
  const p1 = placePlayer(state.players[1], -10 + dx1, 0, -15);
  const p2 = placePlayer(state.players[2], -10 + dx2, 0, -15);
  const bomb = addBombAtFeet(state, p0, { tier, variant, fuseTicks: 10000 });
  pressGrab(sim, 0);
  pressBomb(sim, 0);
  return { sim, state, p0, p1, p2, bomb };
}

test('a real throw bonks a rival for 45 ticks without a heart, springs up at 7, then the next bonk costs a heart', () => {
  const { sim, state, p1, p2, bomb } = threePlayerThrow({ dx1: 4, dx2: 5 });
  let first = null;
  let second = null;
  let firstStun = null;
  let firstHearts = null;
  let firstVelY = null;
  let firstHurts = null;
  let secondHurts = null;
  for (let tick = 0; tick < 200 && second === null; tick++) {
    const events = sim.step(neutralFrames());
    for (const event of events) assert.deepEqual(validateEvent(event), []);
    const bonks = events.filter((event) => event.type === 'head_bonk');
    if (bonks.length > 0 && first === null) {
      first = bonks[0];
      firstStun = p1.stunTicks;
      firstHearts = p1.hearts;
      firstVelY = bomb.vel.y;
      firstHurts = events.filter((event) => event.type === 'player_hurt' && event.cause === 'bonk');
    } else if (bonks.length > 0 && first !== null) {
      second = bonks[0];
      secondHurts = events.filter((event) => event.type === 'player_hurt' && event.cause === 'bonk');
    }
  }
  assert.ok(first, 'the first throw should bonk');
  assert.ok(second, 'the relaunched bomb should bonk a second rival');
  assert.equal(first.playerId, 1);
  assert.equal(first.byId, 0);
  assert.equal(first.hops, 1);
  assert.equal(firstStun, BONK.stunTicks);
  assert.equal(firstHearts, 3, 'the first bonk costs no heart');
  assert.equal(firstVelY, BONK.hopUp, 'the bomb springs up at BONK.hopUp');
  assert.deepEqual(firstHurts, [], 'the first bonk never hurts');

  assert.equal(second.playerId, 2);
  assert.equal(second.hops, 2);
  assert.equal(secondHurts.length, 1, 'the second bonk costs a heart');
  assert.equal(secondHurts[0].playerId, 2);
  assert.equal(secondHurts[0].byId, 0);
  assert.equal(secondHurts[0].cause, 'bonk');
  assert.equal(p2.hearts, 2);
  assert.deepEqual(validate('SimState', state), []);
});

test('a tier 3 bomb costs a heart on the first bonk while a mini never does', () => {
  {
    const sim = bombSim({ players: 2 });
    const state = sim.getState();
    const p0 = placePlayer(state.players[0], -10, 0, -15, { x: 1, z: 0 });
    const p1 = placePlayer(state.players[1], -6, 0, -15);
    addBombAtFeet(state, p0, { tier: 3, variant: 'standard', fuseTicks: 10000 });
    pressGrab(sim, 0);
    pressBomb(sim, 0);
    let bonk = null;
    let hurts = [];
    for (let tick = 0; tick < 100 && bonk === null; tick++) {
      const events = sim.step(neutralFrames());
      bonk = events.find((event) => event.type === 'head_bonk') ?? null;
      if (bonk) hurts = events.filter((event) => event.type === 'player_hurt' && event.cause === 'bonk');
    }
    assert.ok(bonk);
    assert.equal(bonk.hops, 1);
    assert.equal(p1.hearts, 2);
    assert.equal(p1.stunTicks, BONK.stunTicks);
    assert.equal(hurts.length, 1);
    assert.equal(hurts[0].cause, 'bonk');
  }
  {
    const { sim, state, p1, p2 } = threePlayerThrow({ variant: 'mini', dx1: 7, dx2: 8 });
    const bonks = [];
    const hurts = [];
    let firstStun = null;
    for (let tick = 0; tick < 200 && bonks.length < 2; tick++) {
      const events = sim.step(neutralFrames());
      for (const event of events) {
        if (event.type === 'head_bonk') {
          bonks.push(event);
          if (bonks.length === 1) firstStun = p1.stunTicks;
        }
        if (event.type === 'player_hurt' && event.cause === 'bonk') hurts.push(event);
      }
    }
    assert.ok(bonks.length >= 2, 'the mini should bonk twice');
    assert.equal(bonks[0].hops, 1);
    assert.equal(bonks[1].hops, 2);
    assert.equal(bonks[0].playerId, 1);
    assert.equal(firstStun, BONK.stunTicks);
    assert.deepEqual(hurts, [], 'a mini never costs a heart on a bonk');
    assert.equal(p1.hearts, 3);
    assert.equal(p2.hearts, 3);
    assert.deepEqual(validate('SimState', state), []);
  }
});

test('a bomb owned by someone else credits the thrower, who is never bonked by it', () => {
  const sim = bombSim({ players: 2 });
  const state = sim.getState();
  const owner = placePlayer(state.players[0], -6, 0, -15);
  const thrower = placePlayer(state.players[1], -10, 0, -15, { x: 1, z: 0 });
  const bomb = addBombAtFeet(state, thrower, { ownerId: owner.id, fuseTicks: 10000 });
  pressGrab(sim, 1);
  pressBomb(sim, 1);
  assert.equal(bomb.ownerId, owner.id, 'a ground grab does not steal ownership');
  const bonks = [];
  for (let tick = 0; tick < 120; tick++) {
    const events = sim.step(neutralFrames());
    for (const event of events) if (event.type === 'head_bonk') bonks.push(event);
  }
  assert.ok(bonks.length >= 1);
  assert.equal(bonks[0].byId, thrower.id, 'byId is the thrower, not the owner');
  assert.equal(bonks[0].playerId, owner.id);
  assert.equal(bonks.some((event) => event.playerId === thrower.id), false, 'the thrower is never bonked');
  assert.equal(thrower.stunTicks, 0);
  assert.deepEqual(validate('SimState', state), []);
});

test('an air catch updates the owner, resets hops and lets the catcher throw it back at the thrower', () => {
  const sim = bombSim({ players: 3 });
  const state = sim.getState();
  const p0 = placePlayer(state.players[0], -4, 0, -15, { x: 1, z: 0 });
  placePlayer(state.players[1], 0, 0, -15);
  const catcher = placePlayer(state.players[2], 1, 0, -14.5, { x: -1, z: 0 });
  const bomb = addBombAtFeet(state, p0, { fuseTicks: 10000 });
  pressGrab(sim, 0);
  pressBomb(sim, 0);

  let caught = null;
  let bonked = null;
  let hopsAtBonk = null;
  for (let tick = 0; tick < 100 && caught === null; tick++) {
    const events = stepOne(sim, 2, inputFrame({ pressed: BUTTON.GRAB }));
    const bonk = events.find((event) => event.type === 'head_bonk');
    if (bonk) {
      bonked = bonk;
      hopsAtBonk = bomb.hops;
    }
    const grab = events.find((event) => event.type === 'bomb_grabbed' && event.playerId === 2);
    if (grab) caught = grab;
  }
  assert.ok(bonked, 'the bomb should have hopped at least once before the catch');
  assert.ok(hopsAtBonk > 0);
  assert.ok(caught, 'the rival should catch the airborne bomb');
  assert.equal(bomb.ownerId, catcher.id, 'an air catch transfers ownership');
  assert.equal(bomb.hops, 0, 'an air catch resets hops');
  assert.equal(bomb.phase, 'carried');
  assert.equal(bomb.carrierId, catcher.id);
  assert.equal(catcher.carryingId, bomb.id);

  pressBomb(sim, 2);
  let bonk = null;
  let targetStun = null;
  for (let tick = 0; tick < 150 && bonk === null; tick++) {
    const events = sim.step(neutralFrames());
    bonk = events.find((event) => event.type === 'head_bonk') ?? null;
    if (bonk) targetStun = p0.stunTicks;
  }
  assert.ok(bonk, 'the returned bomb should bonk the first thrower');
  assert.equal(bonk.byId, catcher.id);
  assert.equal(bonk.playerId, p0.id);
  assert.equal(bonk.hops, 1);
  assert.equal(targetStun, BONK.stunTicks);
  assert.equal(bonk.playerId === catcher.id, false);
  assert.deepEqual(validate('SimState', state), []);
});

test('a placed bomb never bonks', () => {
  const sim = bombSim({ players: 2, rules: { startTier: 3 } });
  const state = sim.getState();
  placePlayer(state.players[0], -10, 0, -15);
  placePlayer(state.players[1], -10, 0, -15);
  pressBomb(sim, 0);
  const bomb = state.bombs[0];
  assert.equal(bomb.phase, 'resting');
  assert.equal(bomb.tier, 3);
  let bonks = 0;
  for (let tick = 0; tick < 80; tick++) {
    const events = sim.step(neutralFrames());
    bonks += events.filter((event) => event.type === 'head_bonk' && event.bombId === bomb.id).length;
  }
  assert.equal(bonks, 0);
  assert.equal(state.players[1].stunTicks, 0);
  assert.equal(state.players[1].hearts, 3);
});

test('a dropped bomb never bonks', () => {
  const sim = bombSim({ players: 3 });
  const state = sim.getState();
  const p0 = placePlayer(state.players[0], -4, 0, -15, { x: 1, z: 0 });
  const carrier = placePlayer(state.players[1], 0, 0, -15);
  placePlayer(state.players[2], -0.5, 0, -15);
  const carried = addBomb(state, {
    ownerId: carrier.id,
    tier: 2,
    phase: 'carried',
    pos: { x: 0, y: PLAYER.height + BOMB.radius[1], z: -15 },
    fuseTicks: 10000,
    carrierId: carrier.id,
  });
  carrier.carryingId = carried.id;
  carrier.pumpTicks = BOMB.pumpTicks[1];
  addBombAtFeet(state, p0, { fuseTicks: 10000 });
  pressGrab(sim, 0);
  pressBomb(sim, 0);

  let carrierStunned = false;
  const droppedBonks = [];
  for (let tick = 0; tick < 150; tick++) {
    const events = sim.step(neutralFrames());
    if (carrier.stunTicks > 0) carrierStunned = true;
    for (const event of events) {
      if (event.type === 'head_bonk' && event.bombId === carried.id) droppedBonks.push(event);
    }
  }
  assert.equal(carrierStunned, true, 'the carrier was bonked and stunned');
  assert.deepEqual(droppedBonks, [], 'the dropped bomb never emits a bonk');
  assert.notEqual(carried.phase, 'carried');
  assert.equal(carried.carrierId, null);
  assert.equal(carrier.carryingId, null);
  assert.equal(carried.tier, 2);
  assert.deepEqual(validate('SimState', state), []);
});

test('a kicked bomb never bonks', () => {
  const sim = bombSim({ players: 2, loadouts: [{ kick: true }] });
  const state = sim.getState();
  const p0 = placePlayer(state.players[0], -10, 0, -15, { x: 1, z: 0 });
  placePlayer(state.players[1], -4, 0, -15);
  const bomb = addBomb(state, {
    ownerId: p0.id,
    tier: 3,
    phase: 'resting',
    pos: { x: -8.5, y: BOMB.radius[2], z: -15 },
    fuseTicks: 10000,
  });
  const walk = inputFrame({ moveX: 1, moveZ: 0 });
  let kicked = false;
  const bonks = [];
  const hurts = [];
  for (let tick = 0; tick < 80; tick++) {
    const frames = neutralFrames();
    frames[0] = walk;
    const events = sim.step(frames);
    if (events.some((event) => event.type === 'bomb_kicked' && event.bombId === bomb.id)) kicked = true;
    for (const event of events) {
      if (event.type === 'head_bonk' && event.bombId === bomb.id) bonks.push(event);
      if (event.type === 'player_hurt' && event.cause === 'bonk' && event.playerId === 1) hurts.push(event);
    }
  }
  assert.equal(kicked, true);
  assert.deepEqual(bonks, []);
  assert.deepEqual(hurts, []);
  assert.equal(state.players[1].stunTicks, 0);
  assert.equal(state.players[1].hearts, 3);
});

test('with hops at the cap, touching a floor, a wall or a head explodes the bomb that tick', () => {
  {
    const sim = bombSim({ players: 1 });
    const state = sim.getState();
    placePlayer(state.players[0], -13, 0, -13);
    const bomb = addBomb(state, {
      phase: 'airborne',
      pos: { x: -10, y: 2, z: -15 },
      fuseTicks: 1000,
      hops: BONK.maxHops,
    });
    let bounceTick = null;
    let blastTick = null;
    for (let tick = 0; tick < 100 && blastTick === null; tick++) {
      const events = sim.step(neutralFrames());
      for (const event of events) {
        if (event.type === 'bomb_bounced' && event.bombId === bomb.id && event.surface === 'floor') {
          bounceTick = event.tick;
        }
        if (event.type === 'blast' && event.bombId === bomb.id) blastTick = event.tick;
      }
    }
    assert.ok(bounceTick);
    assert.equal(blastTick, bounceTick, 'a spent bomb explodes on the floor contact tick');
    assert.equal(state.bombs.length, 0);
    assert.deepEqual(validate('SimState', state), []);
  }
  {
    const sim = bombSim({ players: 1 });
    const state = sim.getState();
    placePlayer(state.players[0], -13, 0, -13);
    const bomb = addBomb(state, {
      phase: 'airborne',
      pos: { x: 9.5, y: 1.5, z: 9.5 },
      vel: { x: 0, y: 0, z: 8 },
      fuseTicks: 1000,
      hops: BONK.maxHops,
    });
    let bounceTick = null;
    let blastTick = null;
    for (let tick = 0; tick < 20 && blastTick === null; tick++) {
      const events = sim.step(neutralFrames());
      for (const event of events) {
        if (event.type === 'bomb_bounced' && event.bombId === bomb.id && event.surface === 'wall') {
          bounceTick = event.tick;
        }
        if (event.type === 'blast' && event.bombId === bomb.id) blastTick = event.tick;
      }
    }
    assert.ok(bounceTick);
    assert.equal(blastTick, bounceTick, 'a spent bomb explodes on the wall contact tick');
    assert.equal(state.bombs.length, 0);
    assert.deepEqual(validate('SimState', state), []);
  }
  {
    const setup = () => {
      const sim = bombSim({ players: 2 });
      const state = sim.getState();
      const p0 = placePlayer(state.players[0], -10, 0, -15, { x: 1, z: 0 });
      placePlayer(state.players[1], -6, 0, -15);
      addBombAtFeet(state, p0, { fuseTicks: 10000 });
      pressGrab(sim, 0);
      pressBomb(sim, 0);
      return { sim, state };
    };
    const control = setup();
    let contactTick = null;
    for (let tick = 0; tick < 100 && contactTick === null; tick++) {
      const events = control.sim.step(neutralFrames());
      const bonk = events.find((event) => event.type === 'head_bonk');
      if (bonk) contactTick = bonk.tick;
    }
    assert.ok(contactTick, 'the control throw bonks');

    const spent = setup();
    spent.state.bombs[0].hops = BONK.maxHops;
    let blastTick = null;
    let sawBonk = false;
    for (let tick = 0; tick < 100 && blastTick === null; tick++) {
      const events = spent.sim.step(neutralFrames());
      if (events.some((event) => event.type === 'head_bonk')) sawBonk = true;
      const blast = events.find((event) => event.type === 'blast');
      if (blast) blastTick = blast.tick;
    }
    assert.equal(blastTick, contactTick, 'a spent bomb explodes on the head contact tick');
    assert.equal(sawBonk, false);
    assert.equal(spent.state.bombs.length, 0);
  }
});

test('a bonked carrier drops the carried bomb at its current tier', () => {
  const sim = bombSim({ players: 2 });
  const state = sim.getState();
  const p0 = placePlayer(state.players[0], -4, 0, -15, { x: 1, z: 0 });
  const carrier = placePlayer(state.players[1], 0, 0, -15);
  const carried = addBomb(state, {
    ownerId: carrier.id,
    tier: 2,
    phase: 'carried',
    pos: { x: 0, y: PLAYER.height + BOMB.radius[1], z: -15 },
    fuseTicks: 100,
    carrierId: carrier.id,
  });
  carrier.carryingId = carried.id;
  carrier.pumpTicks = BOMB.pumpTicks[1];
  addBombAtFeet(state, p0, { fuseTicks: 10000 });
  pressGrab(sim, 0);
  pressBomb(sim, 0);

  let bonk = null;
  for (let tick = 0; tick < 100 && bonk === null; tick++) {
    const events = sim.step(neutralFrames());
    bonk = events.find((event) => event.type === 'head_bonk') ?? null;
  }
  assert.ok(bonk);
  assert.equal(carrier.stunTicks, BONK.stunTicks);
  assert.equal(carrier.carryingId, null);
  assert.equal(carried.carrierId, null);
  assert.equal(carried.phase, 'airborne');
  assert.equal(carried.tier, 2, 'the dropped bomb keeps its tier');
  assert.ok(state.bombs.includes(carried));
  assert.deepEqual(validate('SimState', state), []);
});
