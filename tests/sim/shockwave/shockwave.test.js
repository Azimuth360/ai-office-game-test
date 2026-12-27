import test from 'node:test';
import assert from 'node:assert/strict';

import { BOMB, BOMB_MINI, PLAYER } from '../../../src/contracts/constants.js';
import { len2 } from '../../../src/contracts/dmath.js';
import { validate } from '../../../src/contracts/types.js';
import { validateEvent } from '../../../src/contracts/events.js';
import { addBomb, flatArena, neutral, placePlayer, waveSim } from './helpers.js';

const SIZES = [
  { name: 'Mini', variant: 'mini', tier: 1, blastRadius: BOMB_MINI.blastRadius, meshRadius: BOMB_MINI.radius },
  { name: 'T1', variant: 'standard', tier: 1, blastRadius: BOMB.blastRadius[0], meshRadius: BOMB.radius[0] },
  { name: 'T2', variant: 'standard', tier: 2, blastRadius: BOMB.blastRadius[1], meshRadius: BOMB.radius[1] },
  { name: 'T3', variant: 'standard', tier: 3, blastRadius: BOMB.blastRadius[2], meshRadius: BOMB.radius[2] },
];

test('blast displacement of one target rises from Mini through T3 at the same relative distance', () => {
  const travel = [];
  for (const size of SIZES) {
    const sim = waveSim({ players: 1, arena: flatArena() });
    const state = sim.getState();
    const target = placePlayer(state.players[0], 0.7 * size.blastRadius, 0, 0);
    const startX = target.pos.x;
    addBomb(state, {
      ownerId: 0, tier: size.tier, variant: size.variant, fuseTicks: 0,
      pos: { x: 0, y: size.meshRadius, z: 0 },
    });
    let maxDistance = 0;
    for (let tick = 1; tick <= 90; tick++) {
      const events = sim.step(neutral());
      for (const event of events) assert.deepEqual(validateEvent(event), []);
      maxDistance = Math.max(maxDistance, Math.abs(target.pos.x - startX));
    }
    travel.push(maxDistance);
    assert.deepEqual(validate('SimState', state), []);
  }
  assert.ok(travel[0] < travel[1] && travel[1] < travel[2] && travel[2] < travel[3],
    `blast travel should rise Mini < T1 < T2 < T3, got ${travel.join(', ')}`);
});

test('a Mini bomb target flies farther than a T3 bomb target at the same relative launch distance', () => {
  const sim = waveSim({ players: 1, arena: flatArena() });
  const state = sim.getState();
  placePlayer(state.players[0], -45, 0, -45);
  const distance = 1.2 * BOMB.blastRadius[2];
  const source = addBomb(state, {
    ownerId: 0, tier: 3, variant: 'standard', fuseTicks: 0,
    pos: { x: 0, y: BOMB.radius[2], z: 0 },
  });
  const miniTarget = addBomb(state, {
    ownerId: 0, tier: 1, variant: 'mini', fuseTicks: 10000,
    pos: { x: distance, y: BOMB_MINI.radius, z: 0 },
  });
  const megaTarget = addBomb(state, {
    ownerId: 0, tier: 3, variant: 'standard', fuseTicks: 10000,
    pos: { x: -distance, y: BOMB.radius[2], z: 0 },
  });
  const miniStart = miniTarget.pos.x;
  const megaStart = megaTarget.pos.x;
  let miniTravel = 0;
  let megaTravel = 0;
  const launched = new Set();
  for (let tick = 1; tick <= 90; tick++) {
    const events = sim.step(neutral());
    for (const event of events) {
      assert.deepEqual(validateEvent(event), []);
      if (event.type === 'bomb_launched') launched.add(event.bombId);
    }
    miniTravel = Math.max(miniTravel, Math.abs(miniTarget.pos.x - miniStart));
    megaTravel = Math.max(megaTravel, Math.abs(megaTarget.pos.x - megaStart));
  }
  assert.ok(source.id < miniTarget.id);
  assert.ok(launched.has(miniTarget.id));
  assert.ok(launched.has(megaTarget.id));
  assert.ok(miniTravel > megaTravel,
    `a Mini target should fly farther than a T3 target, got ${miniTravel} vs ${megaTravel}`);
  assert.deepEqual(validate('SimState', state), []);
});

test('two T3 blasts beside a 0.3 m wall never push anyone through it', () => {
  const sim = waveSim({ players: 2 });
  const state = sim.getState();
  const wallFrontZ = 10;
  const wallBackZ = 10.3;
  const front = placePlayer(state.players[0], 9.5, 0, 9.55);
  const back = placePlayer(state.players[1], 9.5, 0, 10.8);
  addBomb(state, {
    ownerId: 0, tier: 3, variant: 'standard', fuseTicks: 0,
    pos: { x: 9.1, y: BOMB.radius[2], z: 8.9 },
  });
  addBomb(state, {
    ownerId: 0, tier: 3, variant: 'standard', fuseTicks: 0,
    pos: { x: 9.9, y: BOMB.radius[2], z: 8.9 },
  });
  for (let tick = 1; tick <= 120; tick++) {
    const events = sim.step(neutral());
    for (const event of events) assert.deepEqual(validateEvent(event), []);
    assert.ok(front.pos.z <= wallFrontZ - PLAYER.radius + 1e-6,
      `tick ${tick}: front player centre z=${front.pos.z} entered the wall`);
    assert.ok(!(front.pos.z > wallFrontZ && front.pos.z < wallBackZ),
      `tick ${tick}: front player is inside the wall at z=${front.pos.z}`);
    assert.ok(front.pos.z < wallBackZ,
      `tick ${tick}: front player got past the wall at z=${front.pos.z}`);
    assert.ok(back.pos.z >= wallBackZ + PLAYER.radius - 1e-6,
      `tick ${tick}: back player centre z=${back.pos.z} entered the wall`);
    assert.ok(!(back.pos.z > wallFrontZ && back.pos.z < wallBackZ),
      `tick ${tick}: back player is inside the wall at z=${back.pos.z}`);
    assert.ok(back.pos.z > wallFrontZ,
      `tick ${tick}: back player got through to the front at z=${back.pos.z}`);
    if ((tick % 30) === 0) assert.deepEqual(validate('SimState', state), []);
  }
  assert.ok(len2(front.vel.x, front.vel.z) < 18.0001);
  assert.deepEqual(validate('SimState', state), []);
});
