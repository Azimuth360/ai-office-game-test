import test from 'node:test';
import assert from 'node:assert/strict';

import {
  BOMB, BOMB_MINI, BONK, BRIDGE, BUTTON, CHAIN, GRAVITY, MAX_PROPS, PLAYER, SUDDEN_DEATH,
} from '../../../src/contracts/constants.js';
import { boxDistanceXZ, createMatchRules, validate } from '../../../src/contracts/types.js';
import { validateEvent } from '../../../src/contracts/events.js';
import * as effective from '../../../src/sim/effective.js';
import { PRESET_VALUES } from '../../../src/sim/systems/presets.js';
import {
  addBomb, buildSim, flatArena, framesFor, makeArena, neutralFrames, place, at,
} from './helpers.js';

const near = (actual, expected, tolerance = 1e-6) => assert.ok(
  Math.abs(actual - expected) <= tolerance,
  `expected ${expected}, got ${actual}`,
);

/** A minimal effective.js context on a real sim state. */
function ctxWith(state, overrides = {}) {
  return {
    state,
    rules: createMatchRules({
      chaos: 0, startHearts: 3, classicStats: true, preset: 'none', roundTicks: 7200, ...overrides,
    }),
  };
}

test('the preset numbers live in one deeply frozen table', () => {
  assert.equal(Object.isFrozen(PRESET_VALUES), true);
  for (const value of Object.values(PRESET_VALUES)) assert.equal(Object.isFrozen(value), true);
  assert.equal(PRESET_VALUES.popPop.fuseScale, 0.6);
  assert.equal(PRESET_VALUES.lowGravThrows.bombGravityScale, 0.45);
  assert.equal(PRESET_VALUES.glassBridges.tier1WarnTicks, 90);
  assert.equal(PRESET_VALUES.chainOverdrive.staggerTicks, 4);
  assert.equal(PRESET_VALUES.chainOverdrive.overchargeAt, 4);
});

test("preset 'none' leaves every base contract value untouched", () => {
  const sim = buildSim({ arena: flatArena(), players: 1, rules: { chaos: 0, preset: 'none' } });
  const state = sim.getState();
  const ctx = ctxWith(state, { preset: 'none' });
  const player = place(state.players[0], 0, 0, 0);
  const bomb = addBomb(state, { pos: { x: 5, y: BOMB.radius[0], z: 5 }, phase: 'airborne' });
  const carried = addBomb(state, { phase: 'carried', carrierId: 0, fuseTicks: 100 });
  player.carryingId = carried.id;
  player.stats.mini = 0;
  assert.equal(state.aux.mutators, undefined);
  assert.equal(effective.acceleration(ctx, player), PLAYER.accel);
  assert.equal(effective.traction(ctx, player), PLAYER.decel);
  assert.equal(effective.traction(ctx, bomb), PLAYER.decel);
  assert.equal(effective.gravity(ctx, player), GRAVITY);
  assert.equal(effective.gravity(ctx, bomb), GRAVITY);
  assert.equal(effective.bombGravity(ctx, bomb), GRAVITY);
  assert.equal(effective.fuseTicks(ctx, player, 'standard'), BOMB.fuseTicks);
  assert.equal(effective.fuseTicks(ctx, player, 'mini'), BOMB_MINI.fuseTicks);
  assert.equal(effective.fuseRuns(ctx, carried), false);
  assert.equal(effective.startTier(ctx, player), 1);
  assert.equal(effective.bombLimit(ctx, player), 1);
  assert.equal(effective.maxHearts(ctx, player), PLAYER.maxHearts);
  assert.equal(effective.bridgeWarnTier(ctx), BRIDGE.warnTier);
  assert.equal(effective.bridgeUrgentTier(ctx), BRIDGE.urgentTier);
  assert.equal(effective.bridgeWarnTicks(ctx, 1), 0);
  assert.equal(effective.bridgeWarnTicks(ctx, 2), BRIDGE.warnTicks);
  assert.equal(effective.bridgeWarnTicks(ctx, 3), BRIDGE.urgentTicks);
  assert.equal(effective.bonkHeadScale(ctx), 1);
  assert.equal(effective.bonkDamageFromHop(ctx), BONK.damageFromHop);
  assert.equal(effective.placedVariant(ctx, player), 'standard');
  assert.equal(effective.chainStagger(ctx), CHAIN.staggerTicks);
  assert.equal(effective.overchargeAt(ctx), CHAIN.overchargeAt);
  assert.equal(effective.ringStartsAt(ctx), SUDDEN_DEATH.startAtRemaining);
  player.curse = { kind: 'leakyFuse', ticksLeft: 100 };
  assert.equal(effective.fuseTicks(ctx, player, 'standard'), Math.floor(BOMB.fuseTicks * 0.5));
  player.stats.mini = 1;
  assert.equal(effective.placedVariant(ctx, player), 'mini');
});

test('miniMayhem makes every placed bomb a Mini, spends no Mini stock, and raises bombLimit by 2', () => {
  const sim = buildSim({
    arena: flatArena(), players: 1,
    loadouts: [{ bombs: 1, mini: 2 }],
    rules: { chaos: 0, preset: 'miniMayhem' },
  });
  const state = sim.getState();
  const ctx = ctxWith(state, { preset: 'miniMayhem' });
  const player = place(state.players[0], 0, 0, 0);
  assert.equal(effective.placedVariant(ctx, player), 'mini');
  assert.equal(effective.bombLimit(ctx, player), 3, '1 base + 2');
  player.stats.bombs = PLAYER.maxBombs;
  assert.equal(effective.bombLimit(ctx, player), PLAYER.maxBombs + 2, 'at most 2 above the usual cap');
  player.stats.bombs = 1;
  player.stats.mini = 0;
  assert.equal(effective.placedVariant(ctx, player), 'mini', 'even with no Mini stock');
  player.stats.mini = 2;

  const placedEvents = [];
  for (let tick = 0; tick < 4; tick++) {
    const events = sim.step(framesFor(0, { pressed: BUTTON.BOMB }));
    for (const event of events) {
      assert.deepEqual(validateEvent(event), []);
      if (event.type === 'bomb_placed') placedEvents.push(event);
    }
  }
  assert.equal(state.bombs.length, 3, 'the fourth placement is refused at the raised limit');
  assert.equal(placedEvents.length, 3);
  for (const bomb of state.bombs) {
    assert.equal(bomb.variant, 'mini');
    assert.equal(bomb.tier, 1);
    near(bomb.pos.y, BOMB_MINI.radius);
  }
  for (const event of placedEvents) assert.equal(event.variant, 'mini');
  assert.equal(player.stats.mini, 2, 'Mini stock is never spent');
  assert.deepEqual(validate('SimState', state), []);
});

test('megaOnly makes every placed bomb standard Tier 3 even with Minis in stock', () => {
  const sim = buildSim({
    arena: flatArena(), players: 1,
    loadouts: [{ bombs: 1, mini: 2 }],
    rules: { chaos: 0, preset: 'megaOnly' },
  });
  const state = sim.getState();
  const ctx = ctxWith(state, { preset: 'megaOnly' });
  const player = place(state.players[0], 0, 0, 0);
  assert.equal(effective.placedVariant(ctx, player), 'standard');
  assert.equal(effective.startTier(ctx, player), 3);
  assert.equal(effective.bombLimit(ctx, player), 1);
  const events = sim.step(framesFor(0, { pressed: BUTTON.BOMB }));
  const placed = events.find((event) => event.type === 'bomb_placed');
  assert.ok(placed);
  assert.equal(placed.variant, 'standard');
  assert.equal(placed.tier, 3);
  assert.equal(state.bombs.length, 1);
  const bomb = state.bombs[0];
  assert.equal(bomb.variant, 'standard');
  assert.equal(bomb.tier, 3);
  assert.equal(bomb.blastRadius, BOMB.blastRadius[2]);
  near(bomb.pos.y, BOMB.radius[2]);
  assert.equal(player.stats.mini, 2, 'Mini stock stays untouched');
  assert.deepEqual(validate('SimState', state), []);
});

test('lowGravThrows scales only airborne bomb gravity and never stacks with moonBoots', () => {
  const sim = buildSim({ arena: flatArena(), players: 1, rules: { chaos: 0, preset: 'lowGravThrows' } });
  const state = sim.getState();
  const ctx = ctxWith(state, { preset: 'lowGravThrows' });
  const player = place(state.players[0], 0, 5, 0);
  player.grounded = false;
  player.vel = { x: 0, y: -1, z: 0 };
  const airborne = addBomb(state, { phase: 'airborne', pos: { x: 1, y: 3, z: 1 } });
  const resting = addBomb(state, { pos: { x: 2, y: BOMB.radius[0], z: 2 } });
  assert.equal(effective.gravity(ctx, player), GRAVITY, 'players unchanged');
  assert.equal(effective.gravity(ctx, airborne), GRAVITY);
  assert.equal(effective.bombGravity(ctx, airborne), GRAVITY * PRESET_VALUES.lowGravThrows.bombGravityScale);
  assert.equal(effective.bombGravity(ctx, resting), GRAVITY);
  state.mutators = [{ id: 'moonBoots', ticksLeft: 720 }];
  assert.equal(effective.bombGravity(ctx, airborne), GRAVITY * 0.45, '0.45, not multiplied');
  assert.equal(effective.bombGravity(ctx, resting), GRAVITY * 0.45);
  assert.equal(effective.gravity(ctx, player), GRAVITY * 0.45);
  state.mutators = [];
});

test('glassBridges warns a Tier 1 standard blast for 90 ticks while Minis still do nothing', () => {
  {
    const sim = buildSim({ arena: makeArena(), players: 1, rules: { chaos: 0, preset: 'glassBridges' } });
    const state = sim.getState();
    const ctx = ctxWith(state, { preset: 'glassBridges' });
    assert.equal(effective.bridgeWarnTicks(ctx, 0), 0);
    assert.equal(effective.bridgeWarnTicks(ctx, 1), 90);
    assert.equal(effective.bridgeWarnTicks(ctx, 2), BRIDGE.warnTicks);
    assert.equal(effective.bridgeWarnTicks(ctx, 3), BRIDGE.urgentTicks);
    place(state.players[0], -13, 0, -13);
    addBomb(state, {
      ownerId: 0, tier: 1, variant: 'standard', fuseTicks: 0,
      pos: { x: 0, y: 3 + BOMB.radius[0], z: -5 },
    });
    const events = sim.step(neutralFrames());
    const warned = events.find((event) => event.type === 'bridge_warned' && event.solidId === 105);
    assert.ok(warned, 'the Tier 1 blast warns the bridge');
    assert.equal(warned.ticks, 90);
    assert.deepEqual(validate('SimState', state), []);
  }
  {
    const sim = buildSim({ arena: makeArena(), players: 1, rules: { chaos: 0, preset: 'glassBridges' } });
    const state = sim.getState();
    place(state.players[0], -13, 0, -13);
    addBomb(state, {
      ownerId: 0, tier: 1, variant: 'mini', fuseTicks: 0,
      pos: { x: 0, y: 3 + BOMB_MINI.radius, z: -5 },
    });
    const events = sim.step(neutralFrames());
    assert.equal(events.some((event) => event.type === 'bridge_warned' && event.solidId === 105), false);
    assert.equal(state.solids.find((solid) => solid.id === 105).status, 'intact');
  }
});

test('chainOverdrive uses a 4-tick stagger and overcharges at 4 links', () => {
  const sim = buildSim({ arena: flatArena(), players: 1, rules: { chaos: 0, preset: 'chainOverdrive' } });
  const state = sim.getState();
  const ctx = ctxWith(state, { preset: 'chainOverdrive' });
  place(state.players[0], -45, 0, -45);
  assert.equal(effective.chainStagger(ctx), 4);
  assert.equal(effective.overchargeAt(ctx), 4);
  const spacing = BOMB.blastRadius[0] * 0.8;
  const bombs = [];
  for (let i = 0; i < 4; i++) {
    bombs.push(addBomb(state, {
      ownerId: 0, tier: 1, variant: 'standard', fuseTicks: i === 0 ? 0 : 10000,
      pos: { x: -10 + i * spacing, y: BOMB.radius[0], z: 20 },
    }));
  }
  const ids = new Set(bombs.map((bomb) => bomb.id));
  const blasts = [];
  const overcharged = [];
  for (let tick = 1; tick <= 40; tick++) {
    const events = sim.step(neutralFrames());
    for (const event of events) {
      assert.deepEqual(validateEvent(event), []);
      if (event.type === 'blast' && event.bombId !== null && ids.has(event.bombId)) blasts.push({ tick, event });
      if (event.type === 'overcharged') overcharged.push({ tick, event });
    }
  }
  assert.deepEqual(blasts.map((entry) => entry.tick), [1, 5, 9, 13]);
  assert.equal(overcharged.length, 1);
  assert.equal(overcharged[0].tick, 13);
  assert.equal(overcharged[0].event.playerId, 0);
  assert.equal(overcharged[0].event.ticks, CHAIN.overchargeTicks);
  assert.equal(state.players[0].overchargeTicks > 0, true);
  assert.deepEqual(validate('SimState', state), []);
});

test('suddenDeathStart warns from the first tick and stays off when suddenDeath is false', () => {
  {
    const sim = buildSim({
      arena: flatArena(), players: 1,
      rules: { chaos: 0, preset: 'suddenDeathStart', roundTicks: 7200, suddenDeath: true },
    });
    const state = sim.getState();
    const ctx = ctxWith(state, { preset: 'suddenDeathStart', roundTicks: 7200 });
    assert.equal(effective.ringStartsAt(ctx), 7200);
    const first = sim.step(neutralFrames());
    const changed = first.find((event) => event.type === 'ring_changed');
    assert.ok(changed);
    assert.equal(changed.tick, 1);
    assert.equal(changed.phase, 'warn');
    assert.equal(state.ring.phase, 'warn');
    assert.equal(state.ring.step, 1);
  }
  {
    const sim = buildSim({
      arena: flatArena(), players: 1,
      rules: { chaos: 0, preset: 'suddenDeathStart', roundTicks: 7200, suddenDeath: false },
    });
    const state = sim.getState();
    for (let tick = 1; tick <= 20; tick++) {
      const events = sim.step(neutralFrames());
      assert.equal(events.some((event) => event.type === 'ring_changed'), false);
    }
    assert.equal(state.ring.phase, 'idle');
  }
  {
    const sim = buildSim({ arena: flatArena(), players: 1, rules: { chaos: 0, preset: 'none', roundTicks: 7200 } });
    const ctx = ctxWith(sim.getState(), { preset: 'none', roundTicks: 7200 });
    assert.equal(effective.ringStartsAt(ctx), SUDDEN_DEATH.startAtRemaining);
    sim.step(neutralFrames());
    assert.equal(sim.getState().ring.phase, 'idle');
  }
});

/** Checks every Barrel Party placement rule against the arena fixture. */
function assertValidBarrels(arena, state, newProps) {
  const floor = arena.solids.find((solid) => solid.kind === 'floor' && solid.destructible !== true);
  for (const prop of newProps) {
    assert.equal(prop.kind, 'barrel');
    assert.equal(prop.status, 'armed');
    assert.equal(prop.ticks, 0);
    assert.ok(prop.id >= 1000);
    assert.ok(prop.pos.x >= arena.boundsMin.x && prop.pos.x <= arena.boundsMax.x);
    assert.ok(prop.pos.z >= arena.boundsMin.z && prop.pos.z <= arena.boundsMax.z);
    assert.equal(prop.pos.y, floor.max.y);
    assert.ok(prop.pos.x >= floor.min.x && prop.pos.x <= floor.max.x);
    assert.ok(prop.pos.z >= floor.min.z && prop.pos.z <= floor.max.z);
    for (const spawn of [...arena.spawns, ...arena.rivalSpawns]) {
      assert.ok(Math.hypot(prop.pos.x - spawn.x, prop.pos.z - spawn.z) >= 3, '3 m from every spawn');
    }
    for (const other of state.props) {
      if (other.id === prop.id || other.status === 'spent') continue;
      assert.ok(boxDistanceXZ({
        min: { x: other.pos.x - 0.5, y: other.pos.y, z: other.pos.z - 0.5 },
        max: { x: other.pos.x + 0.5, y: other.pos.y, z: other.pos.z + 0.5 },
      }, prop.pos.x, prop.pos.z) >= 1, 'at least 1 m from another prop');
    }
    const hitSolid = arena.solids.some((def) => {
      if (def === floor || def.kind === 'floor') return false;
      return boxDistanceXZ(def, prop.pos.x, prop.pos.z) < 1;
    });
    assert.equal(hitSolid, false, '1 m from solids walls');
  }
}

test('barrelParty adds four barrels on an empty arena, matches existing barrels, and respects clearances', () => {
  {
    const arena = flatArena();
    const sim = buildSim({ arena, players: 1, rules: { chaos: 0, preset: 'barrelParty' } });
    const state = sim.getState();
    const newProps = state.props.filter((prop) => prop.id >= 1000);
    assert.equal(newProps.length, 4, 'none in the arena means four');
    assert.equal(state.props.length, 4);
    assert.equal(new Set(newProps.map((prop) => prop.id)).size, 4);
    assertValidBarrels(arena, state, newProps);
    assert.deepEqual(validate('SimState', state), []);
  }
  {
    const arena = makeArena();
    const sim = buildSim({ arena, players: 1, rules: { chaos: 0, preset: 'barrelParty' } });
    const state = sim.getState();
    const newProps = state.props.filter((prop) => prop.id >= 1000);
    assert.equal(arena.props.filter((prop) => prop.kind === 'barrel').length, 1);
    assert.equal(newProps.length, 1, 'one existing barrel adds one');
    assert.equal(state.props.filter((prop) => prop.kind === 'barrel').length, 2);
    assert.deepEqual(validate('SimState', state), []);
  }
  {
    const arena = makeArena();
    arena.props.push({ id: 304, kind: 'barrel', pos: at(-10, 0, 0) });
    const sim = buildSim({ arena, players: 1, rules: { chaos: 0, preset: 'barrelParty' } });
    const state = sim.getState();
    const newProps = state.props.filter((prop) => prop.id >= 1000);
    assert.equal(newProps.length, 2, 'two existing barrels add two');
    assert.equal(state.props.filter((prop) => prop.kind === 'barrel').length, 4);
    assert.deepEqual(validate('SimState', state), []);
  }
});

test('barrelParty never goes above MAX_PROPS', () => {
  const arena = flatArena();
  arena.props = Array.from({ length: MAX_PROPS }, (_, i) => ({
    id: 200 + i, kind: 'crystal', pos: at(-50 + (i % 8) * 12, 0, -50 + Math.floor(i / 8) * 12),
  }));
  const sim = buildSim({ arena, players: 1, rules: { chaos: 0, preset: 'barrelParty' } });
  const state = sim.getState();
  assert.equal(state.props.length, MAX_PROPS);
  assert.equal(state.props.some((prop) => prop.id >= 1000), false);
  assert.deepEqual(validate('SimState', state), []);
});

test('popPop multiplies fuses by 0.6 with hotPotato and the leaky curse before one rounding', () => {
  const sim = buildSim({ arena: flatArena(), players: 1, rules: { chaos: 0, preset: 'popPop' } });
  const state = sim.getState();
  const ctx = ctxWith(state, { preset: 'popPop' });
  const player = place(state.players[0], 0, 0, 0);
  assert.equal(effective.fuseTicks(ctx, player, 'standard'), Math.floor(BOMB.fuseTicks * 0.6));
  assert.equal(effective.fuseTicks(ctx, player, 'mini'), Math.floor(BOMB_MINI.fuseTicks * 0.6));
  player.curse = { kind: 'leakyFuse', ticksLeft: 100 };
  assert.equal(effective.fuseTicks(ctx, player, 'standard'), Math.floor(BOMB.fuseTicks * 0.6 * 0.5));
  state.mutators = [{ id: 'hotPotato', ticksLeft: 600 }];
  assert.equal(
    effective.fuseTicks(ctx, player, 'standard'),
    Math.floor(BOMB.fuseTicks * 0.6 * 0.5 * 0.5),
  );
  assert.equal(
    effective.fuseTicks(ctx, player, 'mini'),
    Math.floor(BOMB_MINI.fuseTicks * 0.6 * 0.5 * 0.5),
  );
  state.mutators = [];
  player.curse = null;

  const fresh = buildSim({ arena: flatArena(), players: 1, rules: { chaos: 0, preset: 'popPop' } });
  const freshState = fresh.getState();
  place(freshState.players[0], 0, 0, 0);
  fresh.step(framesFor(0, { pressed: BUTTON.BOMB }));
  assert.equal(freshState.bombs[0].fuseTicks, Math.floor(BOMB.fuseTicks * 0.6));
});
