// S5 props through the real sim: ignition, mines, chains, detonation, scrap and blockers.
import test from 'node:test';
import assert from 'node:assert/strict';

import { createSim } from '../../../src/sim/index.js';
import {
  createInputFrame, createMatchRules, createSlots, validate,
} from '../../../src/contracts/types.js';
import { validateEvent } from '../../../src/contracts/events.js';
import { BOMB, BOMB_MINI, PROPS } from '../../../src/contracts/constants.js';
import { blockerAt } from '../../../src/sim/collision.js';
import * as propsSystem from '../../../src/sim/systems/props.js';
import { flatArena } from '../shockwave/helpers.js';

const at = (x, y, z) => ({ x, y, z });
const neutral = () => Array.from({ length: 8 }, () => createInputFrame());

function world({ props = [], solids = [], rules = {}, players = 1, playerAt = null } = {}) {
  const arena = flatArena();
  arena.props = props;
  arena.solids.push(...solids);
  const slots = createSlots(Array.from({ length: players }, () => 'human'));
  slots.forEach((slot, id) => { slot.team = id; });
  const sim = createSim({
    seed: 0x51a7c0de,
    arena,
    slots,
    rules: createMatchRules({ chaos: 0, startHearts: 3, suddenDeath: false, ...rules }),
    boss: null,
  });
  const state = sim.getState();
  state.players.forEach((player, i) => {
    player.pos = playerAt?.[i] ?? at(-40 + i * 2, 0, -40);
  });
  return { sim, state };
}

function addBomb(state, { x = 0, z = 0.5, tier = 1, variant = 'standard', ownerId = 0, fuseTicks = 0 } = {}) {
  const radius = variant === 'mini' ? BOMB_MINI.radius : BOMB.radius[tier - 1];
  const bomb = {
    id: state.nextId++,
    ownerId,
    tier,
    variant,
    phase: 'resting',
    pos: at(x, radius, z),
    vel: at(0, 0, 0),
    fuseTicks,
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

test('any blast, Mini included, lights every prop kind at its centre and primes it', () => {
  for (const kind of ['barrel', 'crystal', 'mine']) {
    const { sim, state } = world({ props: [{ id: 301, kind, pos: at(0.8, 0, 0.5) }] });
    addBomb(state, { x: 0, z: 0.5, variant: 'mini' });
    const events = step(sim, state);
    const prop = state.props[0];
    assert.equal(prop.status, 'primed', kind);
    assert.equal(prop.ticks, PROPS[kind].primeTicks, kind);
    const primed = events.filter((e) => e.type === 'prop_primed');
    assert.equal(primed.length, 1, kind);
    assert.equal(primed[0].propId, 301);
    assert.equal(primed[0].kind, kind);
    assert.equal(primed[0].ticks, PROPS[kind].primeTicks);
    assert.equal(primed[0].pos.y, PROPS[kind].height / 2);
  }
});

test('a spent prop is never lit, and a solid between the blast and a prop blocks ignition', () => {
  const spent = world({ props: [{ id: 301, kind: 'barrel', pos: at(0.8, 0, 0.5) }] });
  spent.state.props[0].status = 'spent';
  addBomb(spent.state, { x: 0, z: 0.5, tier: 3 });
  const spentEvents = step(spent.sim, spent.state);
  assert.equal(spent.state.props[0].status, 'spent');
  assert.equal(spentEvents.some((e) => e.type === 'prop_primed'), false);

  const wall = {
    id: 501, kind: 'wall', min: at(0.2, 0, 0.2), max: at(0.5, 1.5, 0.8),
    destructible: false, coverClass: 'none', maxHp: 0, toppleable: false,
  };
  const blocked = world({ props: [{ id: 301, kind: 'barrel', pos: at(0.8, 0, 0.5) }], solids: [wall] });
  addBomb(blocked.state, { x: 0, z: 0.5, tier: 3 });
  const blockedEvents = step(blocked.sim, blocked.state);
  assert.equal(blocked.state.props[0].status, 'armed');
  assert.equal(blockedEvents.some((e) => e.type === 'prop_primed'), false);
});

test('armed mines prime on a standing player or a moving bomb, not on a resting bomb', () => {
  const byPlayer = world({
    props: [{ id: 303, kind: 'mine', pos: at(0, 0, 0) }],
    playerAt: [at(0.8, 0, 0)],
  });
  const events = step(byPlayer.sim, byPlayer.state);
  assert.equal(byPlayer.state.props[0].status, 'primed');
  assert.equal(byPlayer.state.props[0].ticks, PROPS.mine.primeTicks);
  assert.equal(events.some((e) => e.type === 'prop_primed' && e.propId === 303), true);

  const resting = world({ props: [{ id: 303, kind: 'mine', pos: at(0, 0, 0) }] });
  resting.state.bombs.push({
    id: resting.state.nextId++, ownerId: 0, tier: 1, variant: 'standard', phase: 'resting',
    pos: at(0.8, 0.32, 0), vel: at(0, 0, 0), fuseTicks: 10000,
    blastRadius: BOMB.blastRadius[0], remote: false, carrierId: null, hops: 0,
  });
  step(resting.sim, resting.state);
  assert.equal(resting.state.props[0].status, 'armed');

  const moving = world({ props: [{ id: 303, kind: 'mine', pos: at(0, 0, 0) }] });
  moving.state.bombs.push({
    id: moving.state.nextId++, ownerId: 0, tier: 1, variant: 'standard', phase: 'sliding',
    pos: at(0.8, 0.32, 0), vel: at(1, 0, 0), fuseTicks: 10000,
    blastRadius: BOMB.blastRadius[0], remote: false, carrierId: null, hops: 0,
  });
  step(moving.sim, moving.state);
  assert.equal(moving.state.props[0].status, 'primed');
});

test('a primed mine detonates after its countdown, stays spent and leaves two scrap', () => {
  const { sim, state } = world({
    props: [{ id: 303, kind: 'mine', pos: at(0, 0, 0) }],
    playerAt: [at(0.8, 0, 0)],
  });
  step(sim, state); // tick 1: primed with 30 ticks
  const mine = state.props[0];
  assert.equal(mine.status, 'primed');
  assert.equal(mine.ticks, PROPS.mine.primeTicks);
  state.players[0].pos = at(-40, 0, -40);
  let detonated = null;
  for (let tick = 2; tick <= PROPS.mine.primeTicks + 2; tick++) {
    const events = sim.step(neutral());
    for (const event of events) assert.deepEqual(validateEvent(event), []);
    const found = events.find((e) => e.type === 'prop_detonated');
    if (found) {
      detonated = { event: found, tick };
      break;
    }
  }
  assert.ok(detonated, 'mine detonated');
  assert.equal(detonated.tick, PROPS.mine.primeTicks + 1);
  assert.equal(mine.status, 'spent');
  assert.equal(state.props.length, 1, 'spent prop stays in the list');
  assert.equal(detonated.event.propId, 303);
  assert.equal(detonated.event.kind, 'mine');
  assert.equal(detonated.event.byId, null);
  assert.equal(state.debris.filter((d) => d.kind === 'propScrap').length, 2);
  assert.deepEqual(validate('SimState', state), []);
});

test('barrel lights a bomb which lights a bridge: one chainId and the first owner gets credit', () => {
  const bridge = {
    id: 501, kind: 'bridge', min: at(5, 0, -0.5), max: at(6, 1, 0.5),
    destructible: true, coverClass: 'light', maxHp: 5, toppleable: false,
  };
  const { sim, state } = world({
    props: [{ id: 301, kind: 'barrel', pos: at(1.2, 0, 0) }],
    solids: [bridge],
    players: 2,
  });
  const trigger = addBomb(state, { x: 0, z: 0, tier: 1, ownerId: 0 });
  addBomb(state, { x: 2.8, z: 0, tier: 2, ownerId: 1, fuseTicks: 10000 });
  const blasts = [];
  const warned = [];
  let collapsed = null;
  for (let tick = 1; tick <= 220; tick++) {
    const events = sim.step(neutral());
    for (const event of events) {
      assert.deepEqual(validateEvent(event), []);
      if (event.type === 'blast') blasts.push(event);
      if (event.type === 'bridge_warned') warned.push(event);
      if (event.type === 'bridge_collapsed') collapsed = event;
    }
    if (collapsed) break;
  }
  assert.ok(blasts.length >= 3, `three chained blasts, got ${blasts.length}`);
  assert.equal(new Set(blasts.map((b) => b.chainId)).size, 1, 'one chainId');
  assert.equal(blasts.some((b) => b.propId === 301), true, 'barrel blast is in the chain');
  assert.equal(blasts.some((b) => b.bombId !== null && b.tier === 2), true, 'lit bomb joined the chain');
  assert.equal(warned.length >= 1, true, 'bridge warned');
  assert.ok(collapsed, 'bridge collapsed');
  assert.equal(collapsed.byId, 0, 'first chain owner gets the bridge credit');
  assert.ok(state.chains.every((chain) => chain.ownerId === 0));
  assert.equal(trigger.id !== 0, true);
  assert.deepEqual(validate('SimState', state), []);
});

test('blockers cover every prop that is not spent, using the prop box', () => {
  const { state } = world({
    props: [
      { id: 301, kind: 'barrel', pos: at(1, 0, 1) },
      { id: 302, kind: 'crystal', pos: at(2, 0, 2) },
      { id: 303, kind: 'mine', pos: at(3, 0, 3) },
    ],
  });
  state.props[2].status = 'spent';
  const boxes = propsSystem.blockers({ state }, {});
  assert.equal(boxes.length, 2);
  assert.deepEqual(boxes[0], blockerAt(301, 'wall', at(1, 0, 1), PROPS.barrel.radius, PROPS.barrel.height));
  assert.deepEqual(boxes[1], blockerAt(302, 'wall', at(2, 0, 2), PROPS.crystal.radius, PROPS.crystal.height));
});
