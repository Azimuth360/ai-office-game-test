// S7 stage triggers: bridge warnings, barrel spawns, double gusts and hazard scaling.
import test from 'node:test';
import assert from 'node:assert/strict';

import {
  createContext, initRound, stepTick,
} from '../../../src/sim/step.js';
import {
  createInitialState, createMatchRules, createSlots,
} from '../../../src/contracts/types.js';
import { BRIDGE, MAX_PROPS, PROPS } from '../../../src/contracts/constants.js';
import { boxDistanceXZ } from '../../../src/contracts/types.js';
import { len2 } from '../../../src/contracts/dmath.js';
import { cinderkettle } from '../../../src/arenas/cinderkettle.js';
import { hazardScale } from '../../../src/sim/systems/boss.js';
import { warnDeck } from '../../../src/sim/systems/bridges.js';
import {
  at, bossDef, bossSim, flatArena, neutralFrames, place, step, wakeBoss,
} from './helpers.js';

function directCtx({ boss = null, arena = flatArena(), rules = {} } = {}) {
  const config = {
    seed: 0x51a7c0de,
    arena,
    slots: createSlots(['human']),
    rules: createMatchRules({ chaos: 0, startHearts: 3, classicStats: true, ...rules }),
    boss,
  };
  const state = createInitialState(config);
  const ctx = createContext(config, state);
  initRound(ctx);
  return { ctx, state };
}

function deck(id, kind, cx, cz, size = 1.5, y = 0) {
  return {
    id, kind, min: at(cx - size / 2, y, cz - size / 2), max: at(cx + size / 2, y + 0.3, cz + size / 2),
    destructible: true, coverClass: 'light', maxHp: 2, toppleable: false,
  };
}

function deckArena() {
  const arena = flatArena();
  arena.solids.push(
    deck(510, 'crumble', -4, 0),
    deck(530, 'bridge', -3, 0),
    deck(520, 'bridge', 3, 0),
  );
  return arena;
}

test('warnBridges warns the nearest intact deck, lowest id on a tie, once per round', () => {
  const sim = bossSim({ boss: bossDef('kilnmaw'), arena: deckArena() });
  const state = sim.getState();
  const boss = wakeBoss(sim, state);
  boss.stage = 2;
  boss.hp = bossDef('kilnmaw').stageHp[1];
  const events = step(sim);
  const warned = events.filter((e) => e.type === 'bridge_warned');
  assert.equal(warned.length, 1);
  assert.equal(warned[0].solidId, 520);
  assert.equal(warned[0].ticks, BRIDGE.warnTicks);
  assert.equal(warned[0].ticks, 120);
  const selected = state.solids.find((solid) => solid.id === 520);
  assert.equal(selected.stage, 'warning');
  assert.equal(selected.status, 'warning');
  assert.equal(selected.ticks, 120);
  for (const id of [510, 530]) {
    assert.equal(state.solids.find((solid) => solid.id === id).stage, 'intact');
  }
  assert.ok(events.some((e) => e.type === 'solid_changed' && e.solidId === 520 && e.status === 'warning'));
  const records = state.aux.bridges.warnings;
  assert.equal(records.length, 1);
  assert.deepEqual(records[0], { solidId: 520, byId: null });

  for (let i = 0; i < 20; i++) {
    const more = step(sim);
    assert.equal(more.filter((e) => e.type === 'bridge_warned').length, 0, 'fires only once');
  }
});

test('warnBridges skips gone or already-warning decks and does nothing with no intact deck', () => {
  const arena = deckArena();
  const sim = bossSim({ boss: bossDef('kilnmaw'), arena });
  const state = sim.getState();
  const boss = wakeBoss(sim, state);
  state.solids.find((solid) => solid.id === 520).stage = 'gone';
  state.solids.find((solid) => solid.id === 520).status = 'gone';
  state.solids.find((solid) => solid.id === 530).stage = 'warning';
  state.solids.find((solid) => solid.id === 530).status = 'warning';
  state.solids.find((solid) => solid.id === 530).ticks = 40;
  boss.stage = 2;
  boss.hp = bossDef('kilnmaw').stageHp[1];
  const events = step(sim);
  const warned = events.filter((e) => e.type === 'bridge_warned');
  assert.equal(warned.length, 1);
  assert.equal(warned[0].solidId, 510);

  const empty = bossSim({ boss: bossDef('kilnmaw'), arena: flatArena() });
  const emptyState = empty.getState();
  const emptyBoss = wakeBoss(empty, emptyState);
  emptyBoss.stage = 2;
  emptyBoss.hp = bossDef('kilnmaw').stageHp[1];
  const emptyEvents = step(empty);
  assert.equal(emptyEvents.some((e) => e.type === 'bridge_warned'), false);
  assert.equal(emptyState.aux.bridges.warnings.length, 0);
});

test('warnDeck uses the shared warning memory, events, collapse and restore', () => {
  const arena = deckArena();
  const { ctx, state } = directCtx({ arena, rules: { bridgeRestoreTicks: 60 } });
  const solid = state.solids.find((entry) => entry.id === 520);
  assert.equal(warnDeck(ctx, 520, 120, 0), true);
  assert.equal(solid.stage, 'warning');
  assert.equal(solid.ticks, 120);
  assert.deepEqual(state.aux.bridges.warnings, [{ solidId: 520, byId: 0 }]);
  const warned = ctx.events.filter((e) => e.type === 'bridge_warned');
  assert.equal(warned.length, 1);
  assert.equal(warned[0].ticks, 120);
  assert.ok(ctx.events.some((e) => e.type === 'solid_changed' && e.solidId === 520 && e.status === 'warning'));

  ctx.events = [];
  assert.equal(warnDeck(ctx, 520, 30, 1), true);
  assert.equal(solid.ticks, 30);
  assert.equal(state.aux.bridges.warnings[0].byId, 1);
  assert.equal(ctx.events.filter((e) => e.type === 'bridge_warned')[0].ticks, 30);
  assert.equal(warnDeck(ctx, 9999, 30, 1), false);
  assert.equal(warnDeck(ctx, 101, 30, 1), false, 'permanent floor is not a deck');

  let collapsed = false;
  let restored = false;
  for (let i = 0; i < 30; i++) {
    const events = stepTick(ctx, neutralFrames());
    if (events.some((e) => e.type === 'bridge_collapsed' && e.solidId === 520)) collapsed = true;
  }
  assert.equal(collapsed, true);
  assert.equal(solid.stage, 'gone');
  for (let i = 0; i < 60; i++) {
    const events = stepTick(ctx, neutralFrames());
    if (events.some((e) => e.type === 'bridge_restored' && e.solidId === 520)) restored = true;
  }
  assert.equal(restored, true);
  assert.equal(solid.stage, 'intact');
  assert.equal(solid.hp, 2);
});

function onPermanentFlatFloor(arena, pos) {
  if (arena.ramps.some((ramp) => (
    pos.x >= ramp.min.x && pos.x <= ramp.max.x && pos.z >= ramp.min.z && pos.z <= ramp.max.z
  ))) return false;
  return arena.solids.some((solid) => (
    !solid.destructible && solid.kind === 'floor'
    && pos.x >= solid.min.x && pos.x <= solid.max.x
    && pos.z >= solid.min.z && pos.z <= solid.max.z
    && solid.max.y === pos.y
  ));
}

function checkBarrelClearances(arena, state, barrel, bossPos) {
  const pos = barrel.pos;
  assert.ok(pos.x >= arena.boundsMin.x && pos.x <= arena.boundsMax.x);
  assert.ok(pos.z >= arena.boundsMin.z && pos.z <= arena.boundsMax.z);
  assert.equal(onPermanentFlatFloor(arena, pos), true, `barrel ${barrel.id} on permanent flat floor`);
  for (const player of state.players) {
    if (!(player.active && player.alive && player.hearts > 0)) continue;
    assert.ok(len2(player.pos.x - pos.x, player.pos.z - pos.z) >= 4 - 1e-9);
  }
  assert.ok(len2(bossPos.x - pos.x, bossPos.z - pos.z) >= 3 - 1e-9);
  for (const solid of arena.solids) {
    if (!solid.destructible && solid.kind === 'floor' && solid.max.y <= pos.y + 1e-9) continue;
    assert.ok(boxDistanceXZ(solid, pos.x, pos.z) >= 1 - 1e-9,
      `barrel ${barrel.id} clear of solid ${solid.id}`);
  }
  for (const crate of state.crates) {
    const box = {
      min: { x: crate.pos.x - 0.5, z: crate.pos.z - 0.5 },
      max: { x: crate.pos.x + 0.5, z: crate.pos.z + 0.5 },
    };
    assert.ok(boxDistanceXZ(box, pos.x, pos.z) >= 1 - 1e-9);
  }
  for (const prop of state.props) {
    if (prop === barrel) continue;
    assert.ok(len2(prop.pos.x - pos.x, prop.pos.z - pos.z) >= 1 - 1e-9);
  }
  for (const hazard of arena.hazards) {
    assert.ok(boxDistanceXZ(hazard, pos.x, pos.z) >= 1 - 1e-9);
  }
}

test('spawnBarrels places two armed barrels on real Cinderkettle with every clearance and once', () => {
  const sim = bossSim({
    boss: bossDef('kilnmaw'),
    arena: cinderkettle,
    players: 2,
  });
  const state = sim.getState();
  const boss = wakeBoss(sim, state);
  boss.stage = 3;
  boss.hp = bossDef('kilnmaw').stageHp[2];
  const beforeIds = state.props.map((prop) => prop.id);
  const beforeNextId = state.nextId;
  const events = step(sim);
  assert.equal(events.some((e) => e.type === 'bridge_warned'), false);
  const barrels = state.props.filter((prop) => !beforeIds.includes(prop.id));
  assert.equal(barrels.length, 2);
  assert.deepEqual(barrels.map((prop) => prop.id), [beforeNextId, beforeNextId + 1]);
  assert.equal(state.nextId, beforeNextId + 2);
  for (const barrel of barrels) {
    assert.equal(barrel.kind, 'barrel');
    assert.equal(barrel.status, 'armed');
    assert.equal(barrel.ticks, 0);
    checkBarrelClearances(cinderkettle, state, barrel, boss.pos);
  }
  const count = state.props.length;
  for (let i = 0; i < 30; i++) step(sim);
  assert.equal(state.props.length, count, 'spawnBarrels fires once per round');
});

test('spawnBarrels gives up after 60 tries per barrel and never exceeds MAX_PROPS', () => {
  const tiny = flatArena();
  tiny.solids = [{
    id: 101, kind: 'floor', min: at(-1, -1, -1), max: at(1, 0, 1), destructible: false,
    coverClass: 'none', maxHp: 0, toppleable: false,
  }];
  const { ctx, state } = directCtx({ boss: bossDef('kilnmaw'), arena: tiny });
  state.boss.stage = 3;
  state.boss.hp = bossDef('kilnmaw').stageHp[2];
  let draws = 0;
  const original = ctx.random;
  ctx.random = () => {
    draws += 1;
    return original();
  };
  stepTick(ctx, neutralFrames());
  assert.equal(draws, 240, 'two barrels times 60 tries times two coordinates');
  assert.equal(state.props.length, 0);
  assert.equal(state.aux.boss.triggers.length, 1);

  const capped = directCtx({ boss: bossDef('kilnmaw'), arena: flatArena() });
  capped.state.boss.stage = 3;
  capped.state.boss.hp = bossDef('kilnmaw').stageHp[2];
  capped.state.props = Array.from({ length: MAX_PROPS }, (_, index) => ({
    id: index + 1, kind: 'crystal', pos: at(55, 0, 55), status: 'armed', ticks: 0,
  }));
  let capDraws = 0;
  capped.ctx.random = () => {
    capDraws += 1;
    return 0.5;
  };
  stepTick(capped.ctx, neutralFrames());
  assert.equal(capped.state.props.length, MAX_PROPS);
  assert.equal(capDraws, 0, 'no sampling when the prop cap is full');

  const oneLeft = directCtx({ boss: bossDef('kilnmaw'), arena: flatArena() });
  oneLeft.state.boss.stage = 3;
  oneLeft.state.boss.hp = bossDef('kilnmaw').stageHp[2];
  oneLeft.state.props = Array.from({ length: MAX_PROPS - 1 }, (_, index) => ({
    id: index + 1, kind: 'crystal', pos: at(55, 0, 55), status: 'armed', ticks: 0,
  }));
  stepTick(oneLeft.ctx, neutralFrames());
  assert.equal(oneLeft.state.props.length, MAX_PROPS);
});

test('doubleGusts scales only gust and conveyor, once fired and until the boss is down', () => {
  const sim = bossSim({ boss: bossDef('grandwick') });
  const state = sim.getState();
  const boss = state.boss;
  const ctx = { state };
  for (const kind of ['gust', 'conveyor', 'tide', 'lava', 'bouncePad']) {
    assert.equal(hazardScale(ctx, { kind }), 1, `before trigger ${kind}`);
  }
  boss.stage = 3;
  boss.hp = bossDef('grandwick').stageHp[2];
  step(sim);
  assert.equal(state.aux.boss.triggers.length, 1);
  assert.equal(hazardScale(ctx, { kind: 'gust' }), 2);
  assert.equal(hazardScale(ctx, { kind: 'conveyor' }), 2);
  assert.equal(hazardScale(ctx, { kind: 'tide' }), 1);
  assert.equal(hazardScale(ctx, { kind: 'lava' }), 1);
  assert.equal(hazardScale(ctx, { kind: 'bouncePad' }), 1);
  boss.phase = 'down';
  assert.equal(hazardScale(ctx, { kind: 'gust' }), 1);
  assert.equal(hazardScale(ctx, { kind: 'conveyor' }), 1);

  const plain = bossSim({ boss: null });
  const plainState = plain.getState();
  assert.equal(hazardScale({ state: plainState }, { kind: 'gust' }), 1);
  assert.equal(Object.hasOwn(plainState.aux, 'boss'), false);
});

function driftSpeed(arena, boss, stage) {
  const sim = bossSim({ boss, arena });
  const state = sim.getState();
  if (stage !== null) {
    state.boss.stage = stage;
    state.boss.hp = boss.stageHp[stage - 1];
    step(sim);
  }
  const player = state.players[0];
  place(player, -20, 0, 20);
  const frames = neutralFrames();
  for (let i = 0; i < 60; i++) sim.step(frames);
  const before = { ...player.pos };
  sim.step(frames);
  return {
    vx: (player.pos.x - before.x) * 60,
    vz: (player.pos.z - before.z) * 60,
  };
}

test('hazards.js doubles conveyor and gust power after doubleGusts, but never tide or lava', () => {
  const conveyorArena = flatArena();
  conveyorArena.hazards = [{
    id: 1, kind: 'conveyor', min: at(-50, 0, -50), max: at(50, 0.1, 50),
    dir: at(1, 0, 0), power: 2, periodTicks: 0, activeTicks: 0,
  }];
  const gustArena = flatArena();
  gustArena.hazards = [{
    id: 1, kind: 'gust', min: at(-50, 0, -50), max: at(50, 4, 50),
    dir: at(0, 0, 1), power: 4, periodTicks: 0, activeTicks: 0,
  }];
  const tideArena = flatArena();
  tideArena.hazards = [{
    id: 1, kind: 'tide', min: at(-50, 0, -50), max: at(50, 4, 50),
    dir: at(1, 0, 0), power: 2, periodTicks: 0, activeTicks: 0,
  }];

  const def = bossDef('grandwick');
  const baseConveyor = driftSpeed(conveyorArena, def, null);
  const doubleConveyor = driftSpeed(conveyorArena, def, 3);
  assert.ok(Math.abs(baseConveyor.vx - 2) < 0.1, `base conveyor ${baseConveyor.vx}`);
  assert.ok(Math.abs(doubleConveyor.vx - 4) < 0.2, `double conveyor ${doubleConveyor.vx}`);

  const baseGust = driftSpeed(gustArena, def, null);
  const doubleGust = driftSpeed(gustArena, def, 3);
  assert.ok(Math.abs(baseGust.vz - 4) < 0.2, `base gust ${baseGust.vz}`);
  assert.ok(Math.abs(doubleGust.vz - 8) < 0.4, `double gust ${doubleGust.vz}`);

  const baseTide = driftSpeed(tideArena, def, null);
  const doubleTide = driftSpeed(tideArena, def, 3);
  assert.ok(Math.abs(baseTide.vx - 2) < 0.1, `base tide ${baseTide.vx}`);
  assert.ok(Math.abs(doubleTide.vx - 2) < 0.1, `tide is not scaled: ${doubleTide.vx}`);

  const lavaArena = flatArena();
  lavaArena.hazards = [{
    id: 1, kind: 'lava', min: at(18, 0, 18), max: at(22, 0.5, 22),
    dir: at(0, 0, 0), power: 1, periodTicks: 0, activeTicks: 0,
  }];
  const lavaSim = bossSim({ boss: def, arena: lavaArena });
  const lavaState = lavaSim.getState();
  lavaState.boss.stage = 3;
  lavaState.boss.hp = def.stageHp[2];
  step(lavaSim);
  place(lavaState.players[0], 20, 0, 20);
  const before = lavaState.players[0].hearts;
  step(lavaSim);
  assert.equal(lavaState.players[0].hearts, before - 1, 'lava keeps its power 1');
});
