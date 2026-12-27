import test from 'node:test';
import assert from 'node:assert/strict';

import { validate } from '../../../src/contracts/types.js';
import { BOMB, BOMB_MINI, BONK, PLAYER } from '../../../src/contracts/constants.js';
import { len2 } from '../../../src/contracts/dmath.js';
import {
  addBomb, addBombAtFeet, bombSim, flatArena, neutralFrames, placePlayer, pressBomb, pressGrab,
} from './helpers.js';

const SIZES = [
  { name: 'Mini', variant: 'mini', tier: 1 },
  { name: 'T1', variant: 'standard', tier: 1 },
  { name: 'T2', variant: 'standard', tier: 2 },
  { name: 'T3', variant: 'standard', tier: 3 },
];

test('carrying multiplies walking speed by the carry speed of each bomb size', () => {
  for (const size of SIZES) {
    const sim = bombSim({ players: 1, arena: flatArena() });
    const state = sim.getState();
    const p0 = placePlayer(state.players[0], -30, 0, -15, { x: 1, z: 0 });
    addBombAtFeet(state, p0, { tier: size.tier, variant: size.variant, fuseTicks: 10000 });
    pressGrab(sim, 0);
    assert.equal(p0.carryingId, state.bombs[0].id);
    const frames = neutralFrames();
    frames[0] = { moveX: 1, moveZ: 0, held: 0, pressed: 0 };
    for (let tick = 0; tick < 40; tick++) sim.step(frames);
    const carry = size.variant === 'mini' ? BOMB_MINI.carrySpeed : BOMB.carrySpeed[size.tier - 1];
    const expected = PLAYER.speed * carry;
    assert.ok(Math.abs(len2(p0.vel.x, p0.vel.z) - expected) < 1e-9,
      `${size.name}: expected ${expected}, got ${len2(p0.vel.x, p0.vel.z)}`);
  }
});

test('on flat ground throw distance and first bounce height both fall from Mini to T3', () => {
  const distances = [];
  const bounceHeights = [];
  for (const size of SIZES) {
    const sim = bombSim({ players: 1, arena: flatArena() });
    const state = sim.getState();
    const p0 = placePlayer(state.players[0], -30, 0, -15, { x: 1, z: 0 });
    const radius = size.variant === 'mini' ? BOMB_MINI.radius : BOMB.radius[size.tier - 1];
    const bomb = addBombAtFeet(state, p0, {
      tier: size.tier, variant: size.variant, fuseTicks: 10000,
    });
    pressGrab(sim, 0);
    pressBomb(sim, 0);
    const startX = p0.pos.x;
    const throwSpeed = size.variant === 'mini' ? BOMB_MINI.throwSpeed : BOMB.throwSpeed[size.tier - 1];
    let firstFloor = false;
    let secondFloor = false;
    let peakRise = 0;
    let restDistance = null;
    for (let tick = 0; tick < 1200; tick++) {
      const events = sim.step(neutralFrames());
      if (!state.bombs.includes(bomb)) break;
      for (const event of events) {
        if (event.type !== 'bomb_bounced' || event.surface !== 'floor' || event.bombId !== bomb.id) continue;
        if (!firstFloor) firstFloor = true;
        else secondFloor = true;
      }
      if (!firstFloor) {
        assert.ok(Math.abs(len2(bomb.vel.x, bomb.vel.z) - throwSpeed) < 1e-9,
          `${size.name}: no air drag before the first floor hit`);
      }
      if (firstFloor && !secondFloor) {
        peakRise = Math.max(peakRise, bomb.pos.y - radius);
      }
      if (bomb.phase === 'resting') {
        restDistance = bomb.pos.x - startX;
        break;
      }
    }
    assert.ok(firstFloor, `${size.name}: should hit the floor`);
    assert.ok(restDistance !== null, `${size.name}: should come to rest`);
    assert.ok(peakRise > 0, `${size.name}: should bounce`);
    distances.push(restDistance);
    bounceHeights.push(peakRise);
    assert.deepEqual(validate('SimState', state), []);
  }
  assert.ok(distances[0] > distances[1] && distances[1] > distances[2] && distances[2] > distances[3],
    `throw distances should fall Mini > T1 > T2 > T3, got ${distances.join(', ')}`);
  assert.ok(bounceHeights[0] > bounceHeights[1] && bounceHeights[1] > bounceHeights[2]
    && bounceHeights[2] > bounceHeights[3],
  `first bounce heights should fall Mini > T1 > T2 > T3, got ${bounceHeights.join(', ')}`);
});

test('a tier 3 thrown with the carrier face against a 0.3 m wall never gets through it', () => {
  const sim = bombSim({ players: 1 });
  const state = sim.getState();
  const p0 = placePlayer(state.players[0], 9.5, 0, 9.65, { x: 0, z: 1 });
  addBomb(state, {
    ownerId: p0.id,
    tier: 3,
    variant: 'standard',
    pos: { x: 9.5, y: BOMB.radius[2], z: 8.5 },
    fuseTicks: 10000,
  });
  pressGrab(sim, 0);
  assert.equal(p0.carryingId, state.bombs[0].id);
  pressBomb(sim, 0);
  const bomb = state.bombs[0];
  assert.equal(bomb.phase, 'airborne');
  const wallFrontZ = 10;
  const wallBackZ = 10.3;
  for (let tick = 0; tick < 180; tick++) {
    if (!state.bombs.includes(bomb)) break;
    bomb.fuseTicks = 10000;
    sim.step(neutralFrames());
    assert.ok(bomb.pos.z <= wallFrontZ + 1e-9,
      `tick ${tick}: bomb reached z=${bomb.pos.z}, at or past the wall face`);
    assert.equal(bomb.pos.z > wallFrontZ && bomb.pos.z < wallBackZ, false,
      `tick ${tick}: bomb entered the wall interior at z=${bomb.pos.z}`);
  }
  assert.ok(state.bombs.includes(bomb), 'the bomb stays in the arena');
  assert.deepEqual(validate('SimState', state), []);
});
