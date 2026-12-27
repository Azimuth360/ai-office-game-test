import test from 'node:test';
import assert from 'node:assert/strict';

import { validate } from '../../../src/contracts/types.js';
import { validateEvent } from '../../../src/contracts/events.js';
import {
  BOMB, BOMB_MINI, BOMB_PHYSICS, BONK, BUTTON, PLAYER,
} from '../../../src/contracts/constants.js';
import { len2 } from '../../../src/contracts/dmath.js';
import {
  addBomb, addBombAtFeet, bombSim, inputFrame, neutralFrames, placePlayer, pressBomb, pressGrab,
  stepOne,
} from './helpers.js';

function wallOverlap(pos, radius) {
  const min = { x: 8, y: 0, z: 10 };
  const max = { x: 11, y: 2, z: 10.3 };
  if (!(pos.y + radius > min.y && pos.y - radius < max.y)) return false;
  const dx = Math.max(min.x - pos.x, pos.x - max.x, 0);
  const dz = Math.max(min.z - pos.z, pos.z - max.z, 0);
  return len2(dx, dz) < radius - 1e-6;
}

test('grab takes the nearest bomb within reach plus radius, ties to the lower id, pauses its fuse and holds it overhead', () => {
  const sim = bombSim({ players: 2 });
  const state = sim.getState();
  const p0 = placePlayer(state.players[0], -10, 0, -15);
  placePlayer(state.players[1], 13, 0, 13);
  const r = BOMB.radius[0];
  const left = addBomb(state, {
    ownerId: p0.id, pos: { x: -10.7, y: r, z: -15 }, fuseTicks: 100,
  });
  const right = addBomb(state, {
    ownerId: p0.id, pos: { x: -9.3, y: r, z: -15 }, fuseTicks: 100,
  });
  const far = addBomb(state, {
    ownerId: p0.id, pos: { x: -12.5, y: r, z: -15 }, fuseTicks: 100,
  });
  assert.ok(left.id < right.id);

  const grabEvents = pressGrab(sim, 0);
  assert.ok(grabEvents.some((event) => event.type === 'bomb_grabbed'
    && event.bombId === left.id && event.playerId === 0));
  assert.equal(p0.carryingId, left.id, 'equal distances go to the lower id');
  assert.equal(left.phase, 'carried');
  assert.equal(left.carrierId, 0);
  assert.equal(p0.action, 'grab');
  assert.equal(right.phase, 'resting');
  assert.equal(far.phase, 'resting');

  const fuseBefore = left.fuseTicks;
  for (let tick = 0; tick < 12; tick++) sim.step(neutralFrames());
  assert.equal(left.fuseTicks, fuseBefore, 'a carried fuse pauses');
  assert.equal(left.pos.x, p0.pos.x);
  assert.equal(left.pos.z, p0.pos.z);
  assert.equal(left.pos.y, p0.pos.y + PLAYER.height + r);

  const walk = inputFrame({ moveX: 1, moveZ: 0 });
  for (let tick = 0; tick < 20; tick++) stepOne(sim, 0, walk);
  assert.equal(left.pos.x, p0.pos.x, 'the carried bomb follows its carrier');
  assert.equal(left.pos.z, p0.pos.z);
  assert.equal(left.pos.y, p0.pos.y + PLAYER.height + r);
  assert.equal(left.fuseTicks, fuseBefore);
  assert.deepEqual(validate('SimState', state), []);
});

test('pump raises tiers at exactly 30 and 75 ticks and overcooks 120 ticks after tier 3', () => {
  const sim = bombSim({ players: 1 });
  const state = sim.getState();
  const p0 = placePlayer(state.players[0], -10, 0, -15);
  const bomb = addBombAtFeet(state, p0, { fuseTicks: 10000 });
  pressGrab(sim, 0);
  assert.equal(p0.pumpTicks, BOMB.pumpTicks[0]);
  assert.equal(bomb.tier, 1);

  let pumpHeld = 0;
  let tier2At = null;
  let tier3At = null;
  let tier3Tick = null;
  let blastTick = null;
  for (let tick = 0; tick < 260 && blastTick === null; tick++) {
    const events = sim.step([inputFrame({ held: BUTTON.PUMP })]);
    pumpHeld += 1;
    for (const event of events) {
      assert.deepEqual(validateEvent(event), []);
      if (event.type === 'bomb_pumped' && event.tier === 2) tier2At = pumpHeld;
      if (event.type === 'bomb_pumped' && event.tier === 3) {
        tier3At = pumpHeld;
        tier3Tick = event.tick;
        assert.equal(bomb.blastRadius, BOMB.blastRadius[2]);
      }
      if (event.type === 'blast') blastTick = event.tick;
    }
    if (pumpHeld === 29) assert.equal(bomb.tier, 1);
    if (pumpHeld === 30) {
      assert.equal(bomb.tier, 2);
      assert.equal(bomb.blastRadius, BOMB.blastRadius[1]);
    }
    if (pumpHeld === 74) assert.equal(bomb.tier, 2);
    if (pumpHeld === 75) assert.equal(bomb.tier, 3);
  }
  assert.equal(tier2At, BOMB.pumpTicks[1]);
  assert.equal(tier3At, BOMB.pumpTicks[2]);
  assert.ok(tier3Tick !== null);
  assert.ok(blastTick !== null);
  assert.equal(blastTick - tier3Tick, BOMB.overcookTicks);
  assert.equal(p0.carryingId, null);
  assert.equal(state.bombs.length, 0);
  assert.deepEqual(validate('SimState', state), []);
});

test('an overcooked tier 3 explodes even when the pump is released', () => {
  const sim = bombSim({ players: 1 });
  const state = sim.getState();
  const p0 = placePlayer(state.players[0], -10, 0, -15);
  const bomb = addBombAtFeet(state, p0, { tier: 3, fuseTicks: 10000 });
  const grabEvents = pressGrab(sim, 0);
  const grabTick = grabEvents.find((event) => event.type === 'bomb_grabbed').tick;
  assert.equal(p0.pumpTicks, BOMB.pumpTicks[2]);
  let blastTick = null;
  for (let tick = 0; tick < 200 && blastTick === null; tick++) {
    const events = sim.step(neutralFrames());
    const blast = events.find((event) => event.type === 'blast' && event.bombId === bomb.id);
    if (blast) blastTick = blast.tick;
  }
  assert.ok(blastTick !== null);
  assert.equal(blastTick - grabTick, BOMB.overcookTicks);
  assert.deepEqual(validate('SimState', state), []);
});

test('mega core reaches tier 3 on the first pump tick and is used up; a mini cannot be pumped', () => {
  {
    const sim = bombSim({ players: 1, loadouts: [{ megaCore: true }] });
    const state = sim.getState();
    const p0 = placePlayer(state.players[0], -10, 0, -15);
    const bomb = addBombAtFeet(state, p0, { fuseTicks: 10000 });
    pressGrab(sim, 0);
    const events = stepOne(sim, 0, inputFrame({ held: BUTTON.PUMP }));
    assert.equal(p0.stats.megaCore, false);
    assert.equal(bomb.tier, 3);
    assert.equal(p0.pumpTicks, BOMB.pumpTicks[2]);
    assert.equal(bomb.blastRadius, BOMB.blastRadius[2]);
    const pumped = events.filter((event) => event.type === 'bomb_pumped');
    assert.equal(pumped.length, 1);
    assert.equal(pumped[0].tier, 3);
  }
  {
    const sim = bombSim({ players: 1 });
    const state = sim.getState();
    const p0 = placePlayer(state.players[0], -10, 0, -15);
    const bomb = addBombAtFeet(state, p0, { variant: 'mini', fuseTicks: 10000 });
    pressGrab(sim, 0);
    let pumped = 0;
    for (let tick = 0; tick < 100; tick++) {
      const events = stepOne(sim, 0, inputFrame({ held: BUTTON.PUMP }));
      pumped += events.filter((event) => event.type === 'bomb_pumped').length;
    }
    assert.equal(bomb.variant, 'mini');
    assert.equal(bomb.tier, 1);
    assert.equal(p0.pumpTicks, 0);
    assert.equal(bomb.blastRadius, BOMB_MINI.blastRadius);
    assert.equal(pumped, 0);
    assert.deepEqual(validate('SimState', state), []);
  }
});

test('a throw uses facing or the nearest rival inside the aim cone, and the press cannot also place', () => {
  for (const tier of [1, 2, 3]) {
    const sim = bombSim({ players: 2 });
    const state = sim.getState();
    const p0 = placePlayer(state.players[0], -10, 0, -15, { x: 1, z: 0 });
    placePlayer(state.players[1], 13, 0, 13);
    addBombAtFeet(state, p0, { tier, fuseTicks: 10000 });
    pressGrab(sim, 0);
    const events = stepOne(sim, 0, inputFrame({ pressed: BUTTON.BOMB }));
    const thrown = events.find((event) => event.type === 'bomb_thrown');
    assert.ok(thrown);
    assert.equal(thrown.vel.y, BOMB.throwUp[tier - 1]);
    assert.ok(Math.abs(len2(thrown.vel.x, thrown.vel.z) - BOMB.throwSpeed[tier - 1]) < 1e-9);
    assert.ok(thrown.vel.x > 0);
    assert.ok(Math.abs(thrown.vel.z) < 1e-9);
    assert.equal(events.some((event) => event.type === 'bomb_placed'), false);
    assert.equal(state.bombs.length, 1);
    assert.equal(p0.action, 'throw');
  }
  {
    const sim = bombSim({ players: 2 });
    const state = sim.getState();
    const p0 = placePlayer(state.players[0], -10, 0, -15, { x: 1, z: 0 });
    placePlayer(state.players[1], 13, 0, 13);
    addBombAtFeet(state, p0, { variant: 'mini', fuseTicks: 10000 });
    pressGrab(sim, 0);
    const events = stepOne(sim, 0, inputFrame({ pressed: BUTTON.BOMB }));
    const thrown = events.find((event) => event.type === 'bomb_thrown');
    assert.equal(thrown.vel.y, BOMB_MINI.throwUp);
    assert.ok(Math.abs(len2(thrown.vel.x, thrown.vel.z) - BOMB_MINI.throwSpeed) < 1e-9);
  }
  {
    const sim = bombSim({ players: 3 });
    const state = sim.getState();
    const p0 = placePlayer(state.players[0], -10, 0, -15, { x: 1, z: 0 });
    placePlayer(state.players[1], -5, 0, -14.2);
    placePlayer(state.players[2], -2, 0, -14);
    addBombAtFeet(state, p0, { fuseTicks: 10000 });
    pressGrab(sim, 0);
    const events = stepOne(sim, 0, inputFrame({ pressed: BUTTON.BOMB }));
    const thrown = events.find((event) => event.type === 'bomb_thrown');
    const dx = -5 - p0.pos.x;
    const dz = -14.2 - p0.pos.z;
    const length = len2(dx, dz);
    assert.ok(Math.abs(thrown.vel.x - (dx / length) * BOMB.throwSpeed[0]) < 1e-9);
    assert.ok(Math.abs(thrown.vel.z - (dz / length) * BOMB.throwSpeed[0]) < 1e-9);
  }
  {
    const sim = bombSim({ players: 2 });
    const state = sim.getState();
    const p0 = placePlayer(state.players[0], -10, 0, -15, { x: 1, z: 0 });
    placePlayer(state.players[1], -5, 0, -13);
    addBombAtFeet(state, p0, { fuseTicks: 10000 });
    pressGrab(sim, 0);
    const events = stepOne(sim, 0, inputFrame({ pressed: BUTTON.BOMB }));
    const thrown = events.find((event) => event.type === 'bomb_thrown');
    assert.ok(Math.abs(thrown.vel.x - BOMB.throwSpeed[0]) < 1e-9);
    assert.ok(Math.abs(thrown.vel.z) < 1e-9, 'a rival outside the cone is ignored');
  }
});

test('kick slides a resting bomb at kick speed without slowing, while other sliding bombs slow to rest', () => {
  {
    const sim = bombSim({ players: 2, loadouts: [{ kick: true }] });
    const state = sim.getState();
    const p0 = placePlayer(state.players[0], -10, 0, -15);
    placePlayer(state.players[1], 13, 0, 13);
    const bomb = addBomb(state, {
      ownerId: p0.id, pos: { x: -8.5, y: BOMB.radius[0], z: -15 }, fuseTicks: 10000,
    });
    const walk = inputFrame({ moveX: 1, moveZ: 0 });
    let kicked = null;
    for (let tick = 0; tick < 40 && kicked === null; tick++) {
      const frames = neutralFrames();
      frames[0] = walk;
      const events = sim.step(frames);
      kicked = events.find((event) => event.type === 'bomb_kicked' && event.bombId === bomb.id) ?? null;
      if (kicked) assert.equal(p0.action, 'kick');
    }
    assert.ok(kicked);
    assert.equal(bomb.phase, 'sliding');
    assert.ok(Math.abs(bomb.vel.x - BOMB.kickSpeed) < 1e-9);
    assert.ok(Math.abs(bomb.vel.z) < 1e-9);
    assert.equal(bomb.vel.y, 0);
    for (let tick = 0; tick < 20; tick++) {
      const frames = neutralFrames();
      frames[0] = walk;
      sim.step(frames);
      assert.equal(bomb.phase, 'sliding');
      assert.ok(Math.abs(len2(bomb.vel.x, bomb.vel.z) - BOMB.kickSpeed) < 1e-9,
        'a kicked bomb keeps its speed until it touches something');
    }
  }
  {
    const sim = bombSim({ players: 2 });
    const state = sim.getState();
    placePlayer(state.players[0], -13, 0, -13);
    placePlayer(state.players[1], 13, 0, 13);
    const sliding = addBomb(state, {
      phase: 'sliding',
      pos: { x: -10, y: BOMB.radius[0], z: -15 },
      vel: { x: BOMB.kickSpeed, y: 0, z: 0 },
      fuseTicks: 10000,
    });
    const speeds = [];
    for (let tick = 0; tick < 30 && !(sliding.vel.x === 0 && sliding.vel.z === 0); tick++) {
      sim.step(neutralFrames());
      speeds.push(len2(sliding.vel.x, sliding.vel.z));
    }
    assert.ok(speeds.length >= 2);
    assert.ok(speeds[0] < BOMB.kickSpeed, 'an un-kicked sliding bomb slows even from kick speed');
    assert.ok(speeds[speeds.length - 1] === 0);
    assert.equal(sliding.phase, 'resting');
  }
  {
    const sim = bombSim({ players: 2 });
    const state = sim.getState();
    const p0 = placePlayer(state.players[0], -10, 0, -15);
    placePlayer(state.players[1], 13, 0, 13);
    const bomb = addBomb(state, {
      ownerId: p0.id, pos: { x: -8.5, y: BOMB.radius[0], z: -15 }, fuseTicks: 10000,
    });
    const walk = inputFrame({ moveX: 1, moveZ: 0 });
    let kicked = false;
    for (let tick = 0; tick < 30; tick++) {
      const frames = neutralFrames();
      frames[0] = walk;
      const events = sim.step(frames);
      if (events.some((event) => event.type === 'bomb_kicked')) kicked = true;
    }
    assert.equal(kicked, false, 'kicking needs the kick stat');
    assert.equal(bomb.phase, 'resting');
  }
});

test('landing on a resting bomb from above hops the player at BONK.hopUp and leaves the bomb unchanged', () => {
  const sim = bombSim({ players: 2 });
  const state = sim.getState();
  const p0 = placePlayer(state.players[0], -10, 1.2, -15);
  placePlayer(state.players[1], 13, 0, 13);
  p0.grounded = false;
  p0.vel = { x: 0, y: -2, z: 0 };
  const bomb = addBomb(state, {
    ownerId: 7, pos: { x: -10, y: BOMB.radius[0], z: -15 }, fuseTicks: 10000,
  });
  const before = {
    pos: { ...bomb.pos }, vel: { ...bomb.vel }, phase: bomb.phase, tier: bomb.tier, hops: bomb.hops,
  };
  let hopped = false;
  for (let tick = 0; tick < 20; tick++) {
    sim.step(neutralFrames());
    if (p0.vel.y === BONK.hopUp) {
      hopped = true;
      assert.equal(p0.grounded, false);
      break;
    }
  }
  assert.equal(hopped, true);
  assert.deepEqual({ pos: bomb.pos, vel: bomb.vel, phase: bomb.phase, tier: bomb.tier, hops: bomb.hops }, before);
  assert.deepEqual(validate('SimState', state), []);
});

test('remote detonation sets off the oldest resting remote bomb; remote bombs still burn their fuse', () => {
  {
    const sim = bombSim({ players: 1, loadouts: [{ remote: true }] });
    const state = sim.getState();
    const p0 = placePlayer(state.players[0], -13, 0, -13);
    const olderPlain = addBomb(state, {
      ownerId: p0.id, pos: { x: -5, y: BOMB.radius[0], z: -15 }, fuseTicks: 1000,
    });
    const oldestRemote = addBomb(state, {
      ownerId: p0.id, remote: true, pos: { x: 0, y: BOMB.radius[0], z: -15 }, fuseTicks: 1000,
    });
    const newerRemote = addBomb(state, {
      ownerId: p0.id, remote: true, pos: { x: 5, y: BOMB.radius[0], z: -15 }, fuseTicks: 1000,
    });
    const events = stepOne(sim, 0, inputFrame({ pressed: BUTTON.DETONATE }));
    const blasts = events.filter((event) => event.type === 'blast');
    assert.equal(blasts.length, 1);
    assert.equal(blasts[0].bombId, oldestRemote.id);
    assert.ok(state.bombs.includes(olderPlain));
    assert.ok(state.bombs.includes(newerRemote));
    assert.equal(state.bombs.includes(oldestRemote), false);
    assert.ok(events.some((event) => event.type === 'input_consumed' && event.button === BUTTON.DETONATE));
  }
  {
    const sim = bombSim({ players: 1, loadouts: [{ remote: true }] });
    const state = sim.getState();
    placePlayer(state.players[0], -13, 0, -13);
    const remote = addBomb(state, {
      ownerId: 0, remote: true, pos: { x: 0, y: BOMB.radius[0], z: -15 }, fuseTicks: 3,
    });
    let blastTick = null;
    for (let tick = 0; tick < 10 && blastTick === null; tick++) {
      const frames = neutralFrames();
      const events = sim.step(frames);
      const blast = events.find((event) => event.type === 'blast' && event.bombId === remote.id);
      if (blast) blastTick = blast.tick;
    }
    assert.ok(blastTick !== null, 'a remote bomb still detonates when its normal fuse runs out');
    assert.equal(state.bombs.length, 0);
  }
});

test('placement is refused at the active bomb cap without consuming the press', () => {
  const sim = bombSim({ players: 1 });
  const state = sim.getState();
  placePlayer(state.players[0], -13, 0, -13);
  for (let i = 0; i < BOMB_PHYSICS.maxActiveBombs; i++) {
    addBomb(state, {
      ownerId: null,
      pos: { x: 20 + (i % 8) * 0.5, y: BOMB.radius[0], z: -15 },
      fuseTicks: 10000,
    });
  }
  assert.equal(state.bombs.length, BOMB_PHYSICS.maxActiveBombs);
  const events = pressBomb(sim, 0);
  assert.equal(events.some((event) => event.type === 'bomb_placed'), false);
  assert.equal(events.some((event) => event.type === 'input_consumed' && event.button === BUTTON.BOMB), false);
  assert.equal(state.bombs.length, BOMB_PHYSICS.maxActiveBombs);
  assert.deepEqual(validate('SimState', state), []);
});

test('a mini pack supplies mini bombs and is spent one per placement', () => {
  const sim = bombSim({ players: 1, loadouts: [{ bombs: 3, mini: 1 }] });
  const state = sim.getState();
  placePlayer(state.players[0], -13, 0, -13);
  const first = pressBomb(sim, 0);
  const placedMini = first.find((event) => event.type === 'bomb_placed');
  assert.ok(placedMini);
  assert.equal(placedMini.variant, 'mini');
  assert.equal(state.players[0].stats.mini, 0);
  assert.equal(state.bombs[0].fuseTicks, BOMB_MINI.fuseTicks);
  assert.equal(state.bombs[0].blastRadius, BOMB_MINI.blastRadius);
  const second = pressBomb(sim, 0);
  const placedStandard = second.find((event) => event.type === 'bomb_placed');
  assert.ok(placedStandard);
  assert.equal(placedStandard.variant, 'standard');
  assert.equal(state.bombs[1].variant, 'standard');
});

test('stun and KO drop a carried bomb at its tier, never inside a wall', () => {
  {
    const sim = bombSim({ players: 2 });
    const state = sim.getState();
    const p0 = placePlayer(state.players[0], 5.5, 0, 9.65, { x: 1, z: 0 });
    const carrier = placePlayer(state.players[1], 9.5, 0, 9.65, { x: 1, z: 0 });
    const carried = addBomb(state, {
      ownerId: carrier.id,
      tier: 3,
      phase: 'carried',
      pos: { x: 9.5, y: PLAYER.height + BOMB.radius[2], z: 9.65 },
      fuseTicks: 100,
      carrierId: carrier.id,
    });
    carrier.carryingId = carried.id;
    carrier.pumpTicks = BOMB.pumpTicks[2];
    addBombAtFeet(state, p0, { fuseTicks: 10000 });
    pressGrab(sim, 0);
    pressBomb(sim, 0);

    let bonk = null;
    for (let tick = 0; tick < 100 && bonk === null; tick++) {
      const events = sim.step(neutralFrames());
      bonk = events.find((event) => event.type === 'head_bonk' && event.playerId === 1) ?? null;
      if (bonk) assert.equal(carrier.stunTicks, BONK.stunTicks);
    }
    assert.ok(bonk);
    assert.equal(carried.tier, 3);
    assert.equal(carried.carrierId, null);
    assert.equal(carrier.carryingId, null);
    assert.notEqual(carried.phase, 'carried');
    assert.equal(wallOverlap(carried.pos, BOMB.radius[2]), false, 'the stun drop clears the wall');
    assert.deepEqual(validate('SimState', state), []);
  }
  {
    const sim = bombSim({ players: 2, rules: { startHearts: 1 } });
    const state = sim.getState();
    placePlayer(state.players[0], -13, 0, -13);
    const carrier = placePlayer(state.players[1], 9.5, 0, 9.65, { x: 1, z: 0 });
    const carried = addBomb(state, {
      ownerId: carrier.id,
      tier: 3,
      phase: 'carried',
      pos: { x: 9.5, y: PLAYER.height + BOMB.radius[2], z: 9.65 },
      fuseTicks: 100,
      carrierId: carrier.id,
    });
    carrier.carryingId = carried.id;
    carrier.pumpTicks = BOMB.pumpTicks[2];
    addBomb(state, {
      ownerId: 0, pos: { x: 9.5, y: BOMB.radius[0], z: 9.65 }, fuseTicks: 0,
    });
    const events = sim.step(neutralFrames());
    assert.ok(events.some((event) => event.type === 'player_ko' && event.playerId === 1));
    assert.equal(carrier.alive, false);
    assert.equal(carrier.carryingId, null);
    assert.equal(carried.carrierId, null);
    assert.equal(carried.tier, 3);
    assert.notEqual(carried.phase, 'carried');
    assert.equal(wallOverlap(carried.pos, BOMB.radius[2]), false, 'the KO drop clears the wall');
    assert.deepEqual(validate('SimState', state), []);
  }
});
