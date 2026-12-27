import test from 'node:test';
import assert from 'node:assert/strict';

import { createSim } from '../../../src/sim/index.js';
import { createInputFrame, createMatchRules, createSlots, validate } from '../../../src/contracts/types.js';
import { len2 } from '../../../src/contracts/dmath.js';
import { BOMB, BOMB_MINI, BUTTON, PLAYER } from '../../../src/contracts/constants.js';
import { makeConfig } from '../helpers/arena.js';

const oneHuman = () => createSlots(['human']);

function singleSim(pos) {
  const sim = createSim(makeConfig({
    slots: oneHuman(),
    rules: createMatchRules({ chaos: 0, startHearts: 3, classicStats: true }),
  }));
  const player = sim.getState().players[0];
  player.pos = { ...pos };
  player.vel = { x: 0, y: 0, z: 0 };
  player.grounded = true;
  return { sim, player };
}

function inputsFor(moveX, moveZ) {
  const frames = Array.from({ length: 8 }, () => createInputFrame());
  frames[0] = createInputFrame({ moveX, moveZ });
  return frames;
}

function stepTicks(sim, moveX, moveZ, ticks) {
  const frames = inputsFor(moveX, moveZ);
  for (let i = 0; i < ticks; i++) sim.step(frames);
}

test('a player climbs a ramp and steps onto the upper platform', () => {
  const { sim, player } = singleSim({ x: -14, y: 0, z: 4 });
  stepTicks(sim, 1, 0, 80);
  assert.ok(player.pos.x > -10, `expected to reach the platform, x=${player.pos.x}`);
  assert.ok(Math.abs(player.pos.y - 1.5) < 1e-6, `expected platform height, y=${player.pos.y}`);
  assert.equal(player.grounded, true);
  assert.equal(player.action, 'run');
  assert.deepEqual(player.facing, { x: 1, z: 0 });
});

test('movement accelerates, decelerates, faces input, sets action, emits footsteps and taunts', () => {
  const { sim, player } = singleSim({ x: -4, y: 0, z: -15 });
  const frames = inputsFor(1, 0);
  const footsteps = [];
  for (let i = 0; i < 30; i++) {
    const events = sim.step(frames);
    for (const event of events) {
      if (event.type === 'footstep') footsteps.push({ event, pos: { ...player.pos } });
    }
  }
  assert.ok(player.pos.x > -4);
  assert.ok(Math.abs(len2(player.vel.x, player.vel.z) - PLAYER.speed) < 1e-6);
  assert.equal(player.action, 'run');
  assert.deepEqual(player.facing, { x: 1, z: 0 });
  assert.ok(footsteps.length >= 1);
  assert.equal(footsteps[0].event.playerId, 0);
  assert.deepEqual(footsteps[0].event.pos, footsteps[0].pos);

  const idle = inputsFor(0, 0);
  for (let i = 0; i < 20; i++) sim.step(idle);
  assert.equal(player.vel.x, 0);
  assert.equal(player.vel.z, 0);
  assert.equal(player.action, 'idle');
  assert.deepEqual(player.facing, { x: 1, z: 0 });

  const taunt = Array.from({ length: 8 }, () => createInputFrame());
  taunt[0] = createInputFrame({ pressed: BUTTON.TAUNT });
  const events = sim.step(taunt);
  assert.ok(events.some((e) => e.type === 'taunt' && e.playerId === 0));
  assert.ok(events.some((e) => e.type === 'input_consumed' && e.playerId === 0 && e.button === BUTTON.TAUNT));
  assert.equal(player.action, 'idle');
});

test('gravity pulls an airborne player down', () => {
  const { sim, player } = singleSim({ x: -4, y: 2, z: -15 });
  player.grounded = false;
  const y0 = player.pos.y;
  sim.step(Array.from({ length: 8 }, () => createInputFrame()));
  assert.ok(player.pos.y < y0);
  assert.equal(player.grounded, false);
});

test('a player leaves every side of a raised platform', () => {
  const sides = [
    { name: '+x', x: 1, z: 0 }, { name: '-x', x: -1, z: 0 },
    { name: '+z', x: 0, z: 1 }, { name: '-z', x: 0, z: -1 },
  ];
  for (const side of sides) {
    const { sim, player } = singleSim({ x: -6, y: 1.5, z: 4 });
    stepTicks(sim, side.x, side.z, 120);
    assert.ok(player.pos.y < 1.4, `side ${side.name}: stayed on platform y=${player.pos.y}`);
    assert.equal(player.grounded, true, `side ${side.name}: expected to land on the base floor`);
    assert.equal(player.alive, true, `side ${side.name}: should not ring out`);
  }
});

test('a player walks under the elevated bridge without being blocked', () => {
  const { sim, player } = singleSim({ x: -4, y: 0, z: -5 });
  stepTicks(sim, 1, 0, 120);
  assert.ok(player.pos.x > 2.5, `expected to pass under the bridge, x=${player.pos.x}`);
  assert.ok(Math.abs(player.pos.y) < 1e-6, `expected base floor height, y=${player.pos.y}`);
  assert.equal(player.grounded, true);
});

test('corner slide keeps moving around a pillar corner', () => {
  const { sim, player } = singleSim({ x: 4, y: 0, z: -10 });
  const start = { ...player.pos };
  stepTicks(sim, 0.95, 0.31, 80);
  const moved = len2(player.pos.x - start.x, player.pos.z - start.z);
  assert.ok(moved > 2, `expected sliding movement, moved ${moved}`);
  assert.ok(player.pos.x > 6.5, `expected to slide past the pillar, x=${player.pos.x}`);
});

test('no tunnelling through a 0.3 m wall at 18 m/s for the player and every bomb size', () => {
  const wallFrontZ = 10;
  const neutral = Array.from({ length: 8 }, () => createInputFrame());

  // Player.
  {
    const sim = createSim(makeConfig({
      slots: oneHuman(),
      rules: createMatchRules({ chaos: 0, startHearts: 3, classicStats: true }),
    }));
    const state = sim.getState();
    const player = state.players[0];
    player.pos = { x: 9.5, y: 0, z: 8.5 };
    player.vel = { x: 0, y: 0, z: 18 };
    player.grounded = true;
    for (let i = 0; i < 20; i++) {
      player.vel.z = 18;
      sim.step(neutral);
      assert.ok(player.pos.z <= wallFrontZ - PLAYER.radius + 1e-6,
        `player tunnelled to z=${player.pos.z}`);
    }
  }

  // All bomb sizes: Mini and Tiers 1-3.
  const bombs = [
    { variant: 'mini', tier: 1, radius: BOMB_MINI.radius },
    { variant: 'standard', tier: 1, radius: BOMB.radius[0] },
    { variant: 'standard', tier: 2, radius: BOMB.radius[1] },
    { variant: 'standard', tier: 3, radius: BOMB.radius[2] },
  ];
  for (const bombDef of bombs) {
    const sim = createSim(makeConfig({
      slots: createSlots([]),
      rules: createMatchRules({ chaos: 0, classicStats: true }),
    }));
    const state = sim.getState();
    const bomb = {
      id: state.nextId++, ownerId: null, tier: bombDef.tier, variant: bombDef.variant,
      phase: 'sliding', pos: { x: 9.5, y: bombDef.radius, z: 8 },
      vel: { x: 0, y: 0, z: 18 }, fuseTicks: 10000, blastRadius: BOMB.blastRadius[bombDef.tier - 1],
      remote: false, carrierId: null, hops: 0,
    };
    state.bombs.push(bomb);
    for (let i = 0; i < 20; i++) {
      bomb.vel.z = 18;
      sim.step(neutral);
      assert.ok(bomb.pos.z <= wallFrontZ - bombDef.radius + 1e-6,
        `${bombDef.variant} tier ${bombDef.tier} tunnelled to z=${bomb.pos.z}`);
    }
    assert.deepEqual(validate('SimState', state), []);
  }
});
