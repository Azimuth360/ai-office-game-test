import test from 'node:test';
import assert from 'node:assert/strict';

import { ENUMS, MUTATORS } from '../../../src/contracts/constants.js';
import { createMatchRules, validate } from '../../../src/contracts/types.js';
import * as effective from '../../../src/sim/effective.js';
import { buildSim, flatArena } from './helpers.js';

/** Builds a rich, valid fixture for calling every effective.js function. */
function fixture({ mutators = [], preset = 'none' } = {}) {
  const rules = createMatchRules({
    chaos: 3, startHearts: 3, classicStats: true, preset, mutators, roundTicks: 7200,
  });
  const sim = buildSim({
    arena: flatArena(),
    players: 2,
    rules: { chaos: 3, startHearts: 3, classicStats: true, preset, mutators, roundTicks: 7200 },
  });
  const state = sim.getState();
  const ctx = { state, rules };
  const player = state.players[0];
  player.grounded = false;
  player.vel = { x: 0, y: -1, z: 0 };
  player.stats.mini = 1;
  state.aux.perks.drift = [{ playerId: player.id, untilTick: state.tick + 100 }];
  state.aux.perks.pulled = [];
  state.mutators = [];

  const resting = {
    id: state.nextId++, ownerId: 0, tier: 1, variant: 'standard', phase: 'resting',
    pos: { x: 10, y: 0.32, z: 10 }, vel: { x: 0, y: 0, z: 0 }, fuseTicks: 100,
    blastRadius: 2.25, remote: false, carrierId: null, hops: 0,
  };
  const airborne = {
    ...resting, id: state.nextId++, phase: 'airborne', pos: { x: 20, y: 5, z: 20 },
  };
  const carried = {
    ...resting, id: state.nextId++, phase: 'carried', carrierId: player.id,
  };
  player.carryingId = carried.id;
  state.bombs.push(resting, airborne, carried);
  const debris = {
    id: state.nextId++, kind: 'crateShard', pos: { x: 1, y: 2, z: 1 },
    vel: { x: 0, y: 1, z: 0 }, ttl: 100, grounded: false,
  };
  state.debris.push(debris);
  assert.deepEqual(validate('SimState', state), []);
  return { state, rules, ctx, player, resting, airborne, carried, debris };
}

/** Every effective.js function evaluated on the fixture. */
function snapshot(f) {
  const { ctx, player, resting, airborne, carried, debris } = f;
  return {
    speed: effective.speed(ctx, player),
    accelerationPlayer: effective.acceleration(ctx, player),
    accelerationBomb: effective.acceleration(ctx, resting),
    accelerationDebris: effective.acceleration(ctx, debris),
    tractionPlayer: effective.traction(ctx, player),
    tractionBomb: effective.traction(ctx, resting),
    tractionDebris: effective.traction(ctx, debris),
    gravityPlayer: effective.gravity(ctx, player),
    gravityBomb: effective.gravity(ctx, resting),
    gravityDebris: effective.gravity(ctx, debris),
    bombGravityRest: effective.bombGravity(ctx, resting),
    bombGravityAir: effective.bombGravity(ctx, airborne),
    fuseTicksStd: effective.fuseTicks(ctx, player, 'standard'),
    fuseTicksMini: effective.fuseTicks(ctx, player, 'mini'),
    fuseTicksBomb: effective.fuseTicks(ctx, resting),
    fuseRunsCarried: effective.fuseRuns(ctx, carried),
    fuseRunsRest: effective.fuseRuns(ctx, resting),
    startTier: effective.startTier(ctx, player),
    bombLimit: effective.bombLimit(ctx, player),
    maxHearts: effective.maxHearts(ctx, player),
    ledgeGuard: effective.ledgeGuard(ctx, player),
    blastRadiusBomb: effective.blastRadius(ctx, resting),
    blastRadiusPlayer: effective.blastRadius(ctx, player, 1, 'standard'),
    coverTier: effective.coverTier(ctx, { variant: 'standard', tier: 1, ownerId: 0 }),
    bridgeWarnTier: effective.bridgeWarnTier(ctx),
    bridgeUrgentTier: effective.bridgeUrgentTier(ctx),
    bridgeWarnTicks0: effective.bridgeWarnTicks(ctx, 0),
    bridgeWarnTicks1: effective.bridgeWarnTicks(ctx, 1),
    bridgeWarnTicks2: effective.bridgeWarnTicks(ctx, 2),
    bridgeWarnTicks3: effective.bridgeWarnTicks(ctx, 3),
    knockbackScale: effective.knockbackScale(ctx, player),
    bonkHeadScale: effective.bonkHeadScale(ctx),
    bonkDamageFromHop: effective.bonkDamageFromHop(ctx),
    placedVariant: effective.placedVariant(ctx, player),
    chainStagger: effective.chainStagger(ctx),
    overchargeAt: effective.overchargeAt(ctx),
    ringStartsAt: effective.ringStartsAt(ctx),
  };
}

for (const id of ENUMS.MutatorId) {
  test(`${id}: every effective.js answer returns to its pre-mutator value on removal`, () => {
    const f = fixture({ mutators: [id] });
    const before = snapshot(f);
    f.state.mutators = [{ id, ticksLeft: MUTATORS[id].ticks }];
    if (id === 'magnetMayhem') f.state.aux.mutators.magnetPulled = [f.resting.id];
    if (id === 'twinFuse') {
      const copyId = f.state.nextId++;
      f.state.bombs.push({
        ...f.resting, id: copyId, ownerId: 0, fuseTicks: f.resting.fuseTicks,
        pos: { x: 8, y: 0.32, z: 8 },
      });
      f.state.aux.mutators.copies.push({ bombId: copyId, playerId: 0 });
    }
    const during = snapshot(f);
    if (id !== 'popcornRain') {
      assert.notDeepEqual(during, before, `${id} changes at least one effective answer while active`);
    }
    f.state.mutators = [];
    const after = snapshot(f);
    assert.deepEqual(after, before, `${id} leaves no effective value behind`);
  });
}
