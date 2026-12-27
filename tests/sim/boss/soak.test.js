// S7 long walking checks on real arenas, deterministic boss fights and no-boss compatibility.
import test from 'node:test';
import assert from 'node:assert/strict';

import { createSim } from '../../../src/sim/index.js';
import {
  createInputFrame, createInitialState, createMatchRules, createSlots, hashState, validate,
} from '../../../src/contracts/types.js';
import { validateEvent } from '../../../src/contracts/events.js';
import { boxDistanceXZ, isOccluded } from '../../../src/contracts/types.js';
import { len2 } from '../../../src/contracts/dmath.js';
import { nullspire } from '../../../src/arenas/nullspire.js';
import { cinderkettle } from '../../../src/arenas/cinderkettle.js';
import { createContext, initRound } from '../../../src/sim/step.js';
import * as bossModule from '../../../src/sim/systems/boss.js';
import { makeConfig, scriptedInputs } from '../helpers/arena.js';
import {
  at, bossDef, bossSim, flatArena, neutralFrames, place, step, wakeBoss,
} from './helpers.js';

const DIRECTIONS = [
  { x: 1, z: 0 }, { x: 1, z: 1 }, { x: 0, z: 1 }, { x: -1, z: 1 },
  { x: -1, z: 0 }, { x: -1, z: -1 }, { x: 0, z: -1 }, { x: 1, z: -1 },
];

function permanentGround(arena, x, z) {
  let best = null;
  for (const def of arena.solids) {
    if (def.destructible) continue;
    if (x < def.min.x || x > def.max.x || z < def.min.z || z > def.max.z) continue;
    if (best === null || def.max.y > best) best = def.max.y;
  }
  for (const ramp of arena.ramps) {
    if (x < ramp.min.x || x > ramp.max.x || z < ramp.min.z || z > ramp.max.z) continue;
    const axis = ramp.rise[1];
    const t = axis === 'x' ? (x - ramp.min.x) / (ramp.max.x - ramp.min.x)
      : (z - ramp.min.z) / (ramp.max.z - ramp.min.z);
    const y = ramp.min.y + (ramp.max.y - ramp.min.y) * Math.min(1, Math.max(0, ramp.rise[0] === '+' ? t : 1 - t));
    if (best === null || y > best) best = y;
  }
  return best;
}

function assertFiniteBoss(boss) {
  for (const key of ['x', 'y', 'z']) {
    assert.ok(Number.isFinite(boss.pos[key]), `pos.${key}`);
    assert.ok(Number.isFinite(boss.vel[key]), `vel.${key}`);
  }
  assert.ok(Number.isFinite(boss.facing.x) && Number.isFinite(boss.facing.z));
  assert.ok(Number.isFinite(boss.phaseTicks));
  assert.ok(Number.isFinite(boss.hp) && Number.isFinite(boss.maxHp));
  assert.ok(Number.isFinite(boss.stage));
}

test('eight walking directions for 800 ticks stay on permanent ground and out of walls on three arenas', () => {
  const cases = [
    ['nullspire', nullspire, at(0, 4.5, 0)],
    ['cinderkettle', cinderkettle, at(-15, 0, -11)],
    ['flat', flatArena(), at(0, 0, 0)],
  ];
  for (const [name, arena, start] of cases) {
    const sim = bossSim({ arena, boss: bossDef('overwick'), players: 1 });
    const state = sim.getState();
    const boss = state.boss;
    boss.pos = { ...start };
    boss.vel = at(0, 0, 0);
    boss.phase = 'hunt';
    boss.phaseTicks = 0;
    place(state.players[0], start.x + 20, 0, start.z + 20);
    assert.equal(permanentGround(arena, start.x, start.z), start.y, `${name} start on permanent floor`);

    for (let tick = 0; tick < 800; tick++) {
      const dir = DIRECTIONS[Math.floor(tick / 100) % DIRECTIONS.length];
      const before = { ...boss.pos };
      const events = sim.step(neutralFrames(), {
        moveX: dir.x, moveZ: dir.z, attack: null, targetPos: null,
      });
      for (const event of events) assert.deepEqual(validateEvent(event), []);
      assertFiniteBoss(boss);
      const ground = permanentGround(arena, boss.pos.x, boss.pos.z);
      assert.equal(ground, boss.pos.y, `${name} tick ${tick + 1}: on permanent ground at (${boss.pos.x}, ${boss.pos.z})`);
      if (before.x !== boss.pos.x || before.z !== boss.pos.z) {
        assert.equal(isOccluded(arena, state, at(before.x, before.y + 1, before.z),
          at(boss.pos.x, boss.pos.y + 1, boss.pos.z)), false,
          `${name} tick ${tick + 1}: crossed a wall`);
      }
      for (const def of arena.solids) {
        if (def.max.y <= boss.pos.y + 0.3 || def.min.y >= boss.pos.y + bossDef('overwick').height) continue;
        assert.ok(boxDistanceXZ(def, boss.pos.x, boss.pos.z) >= bossDef('overwick').radius - 1e-3,
          `${name} tick ${tick + 1}: inside wall ${def.id}`);
      }
      if ((tick + 1) % 30 === 0) {
        assert.deepEqual(validate('SimState', sim.snapshot()), [], `${name} snapshot ${tick + 1}`);
      }
    }
  }
});

function runBossFight(seed) {
  const sim = bossSim({
    boss: bossDef('overwick'),
    arena: flatArena(),
    players: 1,
    seed,
  });
  const state = sim.getState();
  place(state.players[0], 3, 0, 0);
  const hashes = [];
  let eventCount = 0;
  for (let tick = 0; tick < 400; tick++) {
    const dir = DIRECTIONS[Math.floor(tick / 25) % DIRECTIONS.length];
    const frames = neutralFrames();
    frames[0] = createInputFrame({ moveX: dir.x, moveZ: dir.z });
    let command = { moveX: dir.x, moveZ: dir.z, attack: null, targetPos: null };
    if (tick % 50 === 20) command = { moveX: 0, moveZ: 0, attack: 'slam', targetPos: null };
    else if (tick % 50 === 35) command = { moveX: 0, moveZ: 0, attack: 'waxSpit', targetPos: at(4, 0, 0) };
    const events = sim.step(frames, command);
    eventCount += events.length;
    for (const event of events) {
      assert.deepEqual(validateEvent(event), [], `event at tick ${tick + 1}`);
    }
    if ((tick + 1) % 30 === 0) {
      assert.deepEqual(validate('SimState', sim.snapshot()), [], `snapshot at tick ${tick + 1}`);
    }
    if ((tick + 1) % 20 === 0) hashes.push(sim.hash());
  }
  return { hashes, hash: sim.hash(), eventCount, state };
}

test('same seed and inputs give the same boss hash, with valid events and snapshots', () => {
  const first = runBossFight(0x51a7c0de);
  const second = runBossFight(0x51a7c0de);
  assert.deepEqual(first.hashes, second.hashes);
  assert.equal(first.hash, second.hash);
  assert.equal(first.eventCount, second.eventCount);
  assert.ok(first.eventCount > 0);
  assert.deepEqual(validate('SimState', first.state), []);
  assert.equal(len2(first.state.boss.pos.x, first.state.boss.pos.z) >= 0, true);
});

test('a sim without a boss keeps its hash and adds no boss aux key', () => {
  const runPlain = (seed) => {
    const sim = createSim(makeConfig({ seed }));
    const hashes = [];
    for (let tick = 0; tick < 300; tick++) {
      const events = sim.step(scriptedInputs(tick));
      for (const event of events) assert.deepEqual(validateEvent(event), []);
      if ((tick + 1) % 30 === 0) {
        assert.equal(Object.hasOwn(sim.getState().aux, 'boss'), false);
        assert.deepEqual(validate('SimState', sim.snapshot()), []);
        hashes.push(sim.hash());
      }
    }
    return { hashes, hash: sim.hash(), state: sim.getState() };
  };
  const first = runPlain(0x1234abcd);
  const second = runPlain(0x1234abcd);
  assert.deepEqual(first.hashes, second.hashes);
  assert.equal(first.hash, second.hash);
  assert.equal(Object.hasOwn(first.state.aux, 'boss'), false);

  const config = makeConfig({ seed: 0x1234abcd, boss: null });
  const state = createInitialState(config);
  const ctx = createContext(config, state);
  initRound(ctx);
  const before = hashState(state);
  assert.equal(Object.hasOwn(state.aux, 'boss'), false);
  bossModule.init(ctx);
  bossModule.hit(ctx, { id: 1, variant: 'standard', tier: 3, pos: at(0, 0, 0), radius: 5 });
  bossModule.tick(ctx, { moveX: 1, moveZ: 1, attack: 'slam', targetPos: null });
  assert.deepEqual(bossModule.blockers(ctx, state.players[0]), []);
  assert.equal(bossModule.hazardScale({ state }, { kind: 'gust' }), 1);
  assert.equal(hashState(state), before);
  assert.equal(Object.hasOwn(state.aux, 'boss'), false);
});
