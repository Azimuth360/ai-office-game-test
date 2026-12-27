// S5 bridges and crumble decks: warning table, exact timers, shortening, planks and restore.
import test from 'node:test';
import assert from 'node:assert/strict';

import { createSim } from '../../../src/sim/index.js';
import {
  createInputFrame, createMatchRules, createSlots, validate,
} from '../../../src/contracts/types.js';
import { validateEvent } from '../../../src/contracts/events.js';
import { BOMB, BOMB_MINI, BRIDGE } from '../../../src/contracts/constants.js';
import { flatArena } from '../shockwave/helpers.js';

const at = (x, y, z) => ({ x, y, z });
const neutral = () => Array.from({ length: 8 }, () => createInputFrame());

function world({ rules = {}, bridge = true, crumble = false, playerAt = null } = {}) {
  const arena = flatArena();
  const base = {
    min: at(0.8, 0, 0.2), max: at(1.8, 1, 0.8),
    destructible: true, coverClass: 'light', maxHp: 5, toppleable: false,
  };
  if (bridge) arena.solids.push({ id: 501, kind: 'bridge', ...base });
  if (crumble) arena.solids.push({ id: 502, kind: 'crumble', ...base });
  const slots = createSlots(['human']);
  const sim = createSim({
    seed: 0x51a7c0de,
    arena,
    slots,
    rules: createMatchRules({ chaos: 0, startHearts: 3, suddenDeath: false, ...rules }),
    boss: null,
  });
  const state = sim.getState();
  state.players[0].pos = playerAt ?? at(-40, 0, -40);
  return { sim, state };
}

function addDueBomb(state, size) {
  const variant = size === 'Mini' ? 'mini' : 'standard';
  const tier = size === 'Mini' ? 1 : Number(size.slice(1));
  const radius = variant === 'mini' ? BOMB_MINI.radius : BOMB.radius[tier - 1];
  const bomb = {
    id: state.nextId++,
    ownerId: 0,
    tier,
    variant,
    phase: 'resting',
    pos: at(0, radius, 0.5),
    vel: at(0, 0, 0),
    fuseTicks: 0,
    blastRadius: variant === 'mini' ? BOMB_MINI.blastRadius : BOMB.blastRadius[tier - 1],
    remote: false,
    carrierId: null,
    hops: 0,
  };
  state.bombs.push(bomb);
  return bomb;
}

function step(sim, state, count = 1) {
  const events = [];
  for (let i = 0; i < count; i++) {
    const now = sim.step(neutral());
    for (const event of now) assert.deepEqual(validateEvent(event), []);
    events.push(...now);
  }
  assert.deepEqual(validate('SimState', state), []);
  return events;
}

test('bridge table: Mini and T1 do nothing, T2 warns 120, T3 warns 30; link 5 raises the tier', () => {
  const cases = [
    ['Mini', 1, 0], ['T1', 1, 0], ['T2', 1, BRIDGE.warnTicks], ['T3', 1, BRIDGE.urgentTicks],
    ['T1', 5, BRIDGE.warnTicks], ['T2', 5, BRIDGE.urgentTicks],
  ];
  for (const [size, linkCount, want] of cases) {
    const { sim, state } = world();
    const bomb = addDueBomb(state, size);
    if (linkCount > 1) {
      const chainId = state.nextId++;
      state.chains.push({
        id: chainId, ownerId: 0, count: linkCount - 1, multiplier: 1, ticksLeft: 45,
      });
      state.aux.chains.pending.push({ id: bomb.id, chainId });
    }
    const events = step(sim, state);
    const solid = state.solids.find((s) => s.id === 501);
    const warned = events.filter((e) => e.type === 'bridge_warned');
    if (want === 0) {
      assert.equal(solid.stage, 'intact', `${size} link ${linkCount}`);
      assert.equal(warned.length, 0);
    } else {
      assert.equal(solid.stage, 'warning', `${size} link ${linkCount}`);
      assert.equal(solid.status, 'warning');
      assert.equal(solid.ticks, want);
      assert.equal(warned.length, 1);
      assert.equal(warned[0].ticks, want);
      assert.equal(events.some((e) => e.type === 'solid_changed' && e.status === 'warning'), true);
    }
  }
});

test('warnings last exactly 120 and 30 ticks, then collapse with 4 planks', () => {
  for (const [size, ticks] of [['T2', BRIDGE.warnTicks], ['T3', BRIDGE.urgentTicks]]) {
    const { sim, state } = world();
    addDueBomb(state, size);
    step(sim, state);
    const solid = state.solids.find((s) => s.id === 501);
    for (let left = ticks; left > 0; left--) {
      assert.equal(solid.stage, 'warning', `${size} left ${left}`);
      assert.equal(solid.ticks, left, `${size} ticks left ${left}`);
      const events = step(sim, state, 1);
      const collapsed = events.filter((e) => e.type === 'bridge_collapsed');
      if (left > 1) assert.equal(collapsed.length, 0, `${size} early collapse at ${left}`);
      else {
        assert.equal(collapsed.length, 1);
        assert.deepEqual(state.debris.map((d) => d.kind).filter((k) => k === 'bridgePlank').length,
          BRIDGE.debrisPerDeck);
      }
    }
    assert.equal(solid.stage, 'gone');
    assert.equal(solid.status, 'gone');
    assert.equal(state.debris.filter((d) => d.kind === 'bridgePlank').length, BRIDGE.debrisPerDeck);
  }
});

test('a T3 blast during a 120 warning shortens it, and a weaker blast never lengthens it', () => {
  const { sim, state } = world();
  addDueBomb(state, 'T2');
  step(sim, state); // tick 1: warning 120
  const solid = state.solids.find((s) => s.id === 501);
  assert.equal(solid.ticks, 120);
  step(sim, state, 9); // tick 10: ticks 111
  assert.equal(solid.ticks, 111);
  addDueBomb(state, 'T3');
  const shortened = step(sim, state); // tick 11: ticks 110 -> min 30
  assert.equal(solid.ticks, 30);
  assert.equal(shortened.some((e) => e.type === 'bridge_warned' && e.ticks === 30), true);
  addDueBomb(state, 'T2');
  const weaker = step(sim, state); // tick 12: ticks 29 -> min 120 stays 29
  assert.equal(solid.ticks, 29);
  assert.equal(weaker.some((e) => e.type === 'bridge_collapsed'), false);
  for (let i = 0; i < 28; i++) step(sim, state);
  assert.equal(solid.stage, 'warning');
  assert.equal(solid.ticks, 1);
  step(sim, state);
  assert.equal(solid.stage, 'gone');
});

test('bridges own only their own warnings and drop records that stop warning', () => {
  const { sim, state } = world();
  const solid = state.solids.find((s) => s.id === 501);
  // A warning owned by the ring is not counted down by bridges.
  Object.assign(solid, { stage: 'warning', status: 'warning', ticks: 120 });
  step(sim, state, 3);
  assert.equal(solid.ticks, 120);

  // A blast does not steal the ring's warning either.
  addDueBomb(state, 'T3');
  step(sim, state);
  assert.equal(solid.ticks, 120);
  assert.equal(state.aux.bridges.warnings.some((r) => r.solidId === 501), false);

  // Once a solid we warned is no longer warning, its record is dropped.
  const own = world();
  addDueBomb(own.state, 'T2');
  step(own.sim, own.state);
  const owned = own.state.solids.find((s) => s.id === 501);
  assert.equal(own.state.aux.bridges.warnings.some((r) => r.solidId === 501 && r.byId === 0), true);
  Object.assign(owned, { stage: 'gone', status: 'gone', ticks: 0 });
  const events = step(own.sim, own.state);
  assert.equal(own.state.aux.bridges.warnings.some((r) => r.solidId === 501), false);
  assert.equal(events.some((e) => e.type === 'bridge_collapsed'), false);
});

test('collapsed bridges restore after bridgeRestoreTicks, waiting while a player or bomb is in the box', () => {
  const { sim, state } = world({ rules: { bridgeRestoreTicks: 60 } });
  addDueBomb(state, 'T3');
  step(sim, state); // warning 30 at tick 1
  step(sim, state, 30); // collapse at tick 31
  const solid = state.solids.find((s) => s.id === 501);
  assert.equal(solid.stage, 'gone');
  assert.equal(solid.hp, 0);

  // Block restoration with a standing player inside the deck box.
  const player = state.players[0];
  step(sim, state, 59);
  assert.equal(solid.stage, 'gone');
  player.pos = at(1.3, 0.5, 0.5);
  const blocked = step(sim, state, 1);
  assert.equal(solid.stage, 'gone', 'player inside waits');
  assert.equal(blocked.some((e) => e.type === 'bridge_restored'), false);
  player.pos = at(1.3, 0.5, 0.5);
  step(sim, state, 10);
  assert.equal(solid.stage, 'gone');

  // Move the player away; the restoration happens on the next tick.
  player.pos = at(-40, 0, -40);
  const restored = step(sim, state, 1);
  assert.equal(solid.stage, 'intact');
  assert.equal(solid.status, 'intact');
  assert.equal(solid.hp, 5);
  assert.equal(restored.some((e) => e.type === 'bridge_restored'), true);
  assert.equal(restored.some((e) => e.type === 'solid_changed' && e.status === 'intact'), true);

  // A bomb in the box also delays restoration.
  const second = world({ rules: { bridgeRestoreTicks: 30 } });
  addDueBomb(second.state, 'T3');
  step(second.sim, second.state);
  step(second.sim, second.state, 30);
  const s2 = second.state.solids.find((s) => s.id === 501);
  second.state.bombs.push({
    id: second.state.nextId++, ownerId: null, tier: 1, variant: 'standard', phase: 'resting',
    pos: at(1.3, 0.32, 0.5), vel: at(0, 0, 0), fuseTicks: 10000,
    blastRadius: BOMB.blastRadius[0], remote: false, carrierId: null, hops: 0,
  });
  step(second.sim, second.state, 35);
  assert.equal(s2.stage, 'gone', 'bomb inside waits');
  const bomb = second.state.bombs[0];
  bomb.pos = at(-40, 0.32, -40);
  step(second.sim, second.state, 1);
  assert.equal(s2.stage, 'intact');
});

test('planks leave the deck with their own 2 to 5 m/s seeded speed', () => {
  const { sim, state } = world();
  addDueBomb(state, 'T3');
  step(sim, state);
  step(sim, state, 30);
  const planks = state.debris.filter((d) => d.kind === 'bridgePlank');
  assert.equal(planks.length, BRIDGE.debrisPerDeck);
  for (const plank of planks) {
    const speed = Math.sqrt(
      plank.vel.x * plank.vel.x + plank.vel.y * plank.vel.y + plank.vel.z * plank.vel.z,
    );
    assert.ok(speed >= 2 - 1e-9 && speed <= 5 + 1e-9, `plank speed ${speed}`);
    assert.ok(plank.pos.x >= 0.8 - 0.2 && plank.pos.x <= 1.8 + 0.2);
  }
});
