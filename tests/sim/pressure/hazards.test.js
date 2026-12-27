import test from 'node:test';
import assert from 'node:assert/strict';

import { validate } from '../../../src/contracts/types.js';
import { validateEvent } from '../../../src/contracts/events.js';
import { BOMB, PLAYER } from '../../../src/contracts/constants.js';
import { len2 } from '../../../src/contracts/dmath.js';
import { tidelock } from '../../../src/arenas/tidelock.js';
import { cinderkettle } from '../../../src/arenas/cinderkettle.js';
import {
  at, beltArena, flatArena, framesForOne, neutralFrames, place, simWith, walkFrame,
} from './helpers.js';

function displacementVelocity(sim, player, frame, settle = 60) {
  for (let i = 0; i < settle; i++) sim.step(frame);
  const before = { ...player.pos };
  sim.step(frame);
  return {
    vx: (player.pos.x - before.x) * 60,
    vz: (player.pos.z - before.z) * 60,
  };
}

test('Mossgear-style belt drifts at power; walking with, against and across it adds or subtracts power', () => {
  const expected = [
    ['drift', 0, 0, 2, 0],
    ['with', 1, 0, PLAYER.speed + 2, 0],
    ['against', -1, 0, -PLAYER.speed + 2, 0],
    ['across', 0, 1, 2, PLAYER.speed],
  ];
  for (const [label, moveX, moveZ, expX, expZ] of expected) {
    const sim = simWith({ arena: beltArena(2), players: 1 });
    const player = sim.getState().players[0];
    place(player, 0, 0, 0);
    const { vx, vz } = displacementVelocity(sim, player, framesForOne(walkFrame(moveX, moveZ)), 60);
    const epsX = Math.max(1e-6, Math.abs(expX) * 0.02);
    const epsZ = Math.max(1e-6, Math.abs(expZ) * 0.02);
    assert.ok(Math.abs(vx - expX) <= epsX, `${label}: vx=${vx} expected ${expX}`);
    assert.ok(Math.abs(vz - expZ) <= epsZ, `${label}: vz=${vz} expected ${expZ}`);
  }
});

test('belt drift speed is the same after 600 ticks as after 60, and stops off the belt', () => {
  const sim = simWith({ arena: beltArena(2), players: 1 });
  const player = sim.getState().players[0];
  place(player, -40, 0, 0);
  const neutral = neutralFrames();
  for (let i = 0; i < 60; i++) sim.step(neutral);
  const before60 = { ...player.pos };
  sim.step(neutral);
  const speed60 = len2(player.pos.x - before60.x, player.pos.z - before60.z) * 60;
  for (let i = 0; i < 540; i++) sim.step(neutral);
  const before600 = { ...player.pos };
  sim.step(neutral);
  const speed600 = len2(player.pos.x - before600.x, player.pos.z - before600.z) * 60;
  assert.ok(Math.abs(speed60 - 2) < 0.04, `speed60=${speed60}`);
  assert.ok(Math.abs(speed600 - speed60) <= Math.max(1e-6, speed60 * 0.02), `speed600=${speed600}`);

  // Leaving the belt returns the body to rest.
  const arena = flatArena();
  arena.hazards = [{
    id: 1, kind: 'conveyor', min: at(-1, 0, -1), max: at(1, 0.1, 1),
    dir: at(1, 0, 0), power: 2, periodTicks: 0, activeTicks: 0,
  }];
  const small = simWith({ arena, players: 1 });
  const p = small.getState().players[0];
  place(p, 0, 0, 0);
  for (let i = 0; i < 120; i++) small.step(neutral);
  assert.ok(p.pos.x > 1, 'drifted off the belt');
  for (let i = 0; i < 60; i++) small.step(neutral);
  assert.ok(len2(p.vel.x, p.vel.z) < 1e-9, 'stopped off the belt');
  assert.deepEqual(validate('SimState', small.getState()), []);
});

test('Tidelock: holding the stick toward the bank from each bounce pad lands on the 1.5 m bank', () => {
  const pads = tidelock.hazards.filter((hazard) => hazard.kind === 'bouncePad');
  assert.equal(pads.length, 4);
  for (const pad of pads) {
    const dirX = pad.min.x > 0 ? -1 : 1;
    const startX = dirX < 0 ? pad.max.x + 0.6 : pad.min.x - 0.6;
    const z = (pad.min.z + pad.max.z) / 2;
    const sim = simWith({ arena: tidelock, players: 1 });
    const player = sim.getState().players[0];
    place(player, startX, 0, z, { x: dirX, z: 0 });
    const frame = framesForOne(walkFrame(dirX, 0));
    let launched = false;
    let landed = null;
    for (let tick = 0; tick < 400; tick++) {
      const events = sim.step(frame);
      for (const event of events) assert.deepEqual(validateEvent(event), []);
      if (!player.grounded) launched = true;
      if (launched && player.grounded) {
        landed = { ...player.pos };
        break;
      }
    }
    assert.equal(launched, true, `pad at x=${pad.min.x}: launched`);
    assert.ok(landed, `pad at x=${pad.min.x}: landed`);
    assert.ok(Math.abs(landed.y - 1.5) < 1e-6, `pad at x=${pad.min.x}: y=${landed.y}`);
    if (dirX < 0) {
      assert.ok(landed.x >= 9 && landed.x <= 12.5, `right bank x=${landed.x}`);
    } else {
      assert.ok(landed.x >= -12.5 && landed.x <= -9, `left bank x=${landed.x}`);
    }
    assert.ok(landed.z >= -7 && landed.z <= 7, `bank z=${landed.z}`);
    assert.deepEqual(validate('SimState', sim.getState()), []);
  }
});

function velAfterTick(arena, x, z, targetTick, over = {}) {
  const sim = simWith({ arena, players: 1 });
  const state = sim.getState();
  const player = state.players[0];
  place(player, x, over.y ?? 0, z);
  if (over.airborne) player.grounded = false;
  state.tick = targetTick - 1;
  sim.step(neutralFrames());
  return { player, state, vel: { ...player.vel } };
}

test('Tidelock tide and Cinderkettle gust switch at their exact tick modulo period', () => {
  // Tidelock first canal: dir +z, power 2, period 1200, active 360.
  const tideActive = velAfterTick(tidelock, -7, 0, 359);
  assert.ok(tideActive.vel.z > 0, 'tide active at tick 359');
  assert.ok(Math.abs(tideActive.vel.z - 2.8333333333333335) < 1e-6);
  const tideOff = velAfterTick(tidelock, -7, 0, 360);
  assert.ok(Math.abs(tideOff.vel.z) < 1e-9, 'tide inactive at tick 360');
  const tideOff2 = velAfterTick(tidelock, -7, 0, 1199);
  assert.ok(Math.abs(tideOff2.vel.z) < 1e-9, 'tide inactive at tick 1199');
  const tideOn = velAfterTick(tidelock, -7, 0, 1200);
  assert.ok(Math.abs(tideOn.vel.z - 2.8333333333333335) < 1e-6, 'tide active at tick 1200');

  // Cinderkettle first gust: dir +x, power 4, period 480, active 90.
  const gustOn = velAfterTick(cinderkettle, 8, -2, 89);
  assert.ok(gustOn.vel.x > 0, 'gust active at tick 89');
  assert.ok(Math.abs(gustOn.vel.x - 4.833333333333333) < 1e-6);
  const gustOff = velAfterTick(cinderkettle, 8, -2, 90);
  assert.ok(Math.abs(gustOff.vel.x) < 1e-9, 'gust inactive at tick 90');
  const gustOff2 = velAfterTick(cinderkettle, 8, -2, 479);
  assert.ok(Math.abs(gustOff2.vel.x) < 1e-9, 'gust inactive at tick 479');
  const gustOn2 = velAfterTick(cinderkettle, 8, -2, 480);
  assert.ok(Math.abs(gustOn2.vel.x - 4.833333333333333) < 1e-6, 'gust active at tick 480');
});

test('an airborne body in a gust gains at most 0.5 m/s per tick', () => {
  const arena = flatArena();
  arena.hazards = [{
    id: 1, kind: 'gust', min: at(-10, 0, -10), max: at(10, 4, 10),
    dir: at(1, 0, 0), power: 4, periodTicks: 0, activeTicks: 0,
  }];
  const sim = simWith({ arena, players: 1 });
  const state = sim.getState();
  const player = state.players[0];
  place(player, 0, 1, 0);
  player.grounded = false;
  sim.step(neutralFrames());
  assert.ok(Math.abs(player.vel.x - 0.5) < 1e-9, `air gust add ${player.vel.x}`);
});

test('walking into the Cinderkettle pit hurts with cause hazard and byId null', () => {
  const sim = simWith({ arena: cinderkettle, players: 1 });
  const state = sim.getState();
  const player = state.players[0];
  place(player, 2, 0, 5, { x: 0, z: -1 });
  const frame = framesForOne(walkFrame(0, -1));
  let hurt = null;
  for (let tick = 0; tick < 120; tick++) {
    const events = sim.step(frame);
    for (const event of events) assert.deepEqual(validateEvent(event), []);
    hurt = events.find((event) => event.type === 'player_hurt');
    if (hurt) break;
  }
  assert.ok(hurt, 'pit hurt the player');
  assert.equal(hurt.cause, 'hazard');
  assert.equal(hurt.byId, null);
  assert.equal(hurt.playerId, 0);
  assert.equal(player.hearts, 2);
  assert.deepEqual(validate('SimState', state), []);
});

test('a bomb in lava gets fuse 0 and detonates', () => {
  const sim = simWith({ arena: cinderkettle, players: 1 });
  const state = sim.getState();
  const player = state.players[0];
  place(player, -15, 0, -11);
  state.bombs.push({
    id: state.nextId++, ownerId: null, tier: 1, variant: 'standard', phase: 'resting',
    pos: at(2, -2, 2), vel: at(0, 0, 0), fuseTicks: 100, blastRadius: BOMB.blastRadius[0],
    remote: false, carrierId: null, hops: 0,
  });
  const events = sim.step(neutralFrames());
  for (const event of events) assert.deepEqual(validateEvent(event), []);
  assert.ok(events.some((event) => event.type === 'blast'));
  assert.deepEqual(validate('SimState', state), []);
});
