// S5 debris through the real sim: aging, movement, shoves, crates, barrels and memory cleanup.
import test from 'node:test';
import assert from 'node:assert/strict';

import { createSim } from '../../../src/sim/index.js';
import {
  createInputFrame, createMatchRules, createSlots, validate,
} from '../../../src/contracts/types.js';
import { validateEvent } from '../../../src/contracts/events.js';
import { DEBRIS, PLAYER, PROPS } from '../../../src/contracts/constants.js';
import { len2 } from '../../../src/contracts/dmath.js';
import { flatArena } from '../shockwave/helpers.js';

const at = (x, y, z) => ({ x, y, z });
const neutral = () => Array.from({ length: 8 }, () => createInputFrame());

function world({ crates = [], props = [], playerAt = null } = {}) {
  const arena = flatArena();
  arena.crates = crates.map((c, i) => ({ id: 201 + i, pos: c.pos, loot: null, maxHp: c.maxHp }));
  arena.props = props;
  const slots = createSlots(['human']);
  const sim = createSim({
    seed: 0x51a7c0de,
    arena,
    slots,
    rules: createMatchRules({ chaos: 0, startHearts: 3, suddenDeath: false }),
    boss: null,
  });
  const state = sim.getState();
  state.players[0].pos = playerAt?.[0] ?? at(-40, 0, -40);
  return { sim, state };
}

function addPiece(state, { pos, vel, ttl = DEBRIS.ttlTicks, grounded = false } = {}) {
  const piece = {
    id: state.nextId++,
    kind: 'crateShard',
    pos: { ...pos },
    vel: { ...vel },
    ttl,
    grounded,
  };
  state.debris.push(piece);
  return piece;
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

test('debris counts ttl down, falls under gravity, settles and is removed at ttl 0 or below killY', () => {
  const { sim, state } = world();
  const piece = addPiece(state, { pos: at(0, 2, 0), vel: at(0, 0, 0) });
  step(sim, state);
  assert.equal(piece.ttl, DEBRIS.ttlTicks - 1);
  assert.ok(piece.pos.y < 2, 'gravity pulled it down');
  for (let i = 0; i < 200; i++) step(sim, state);
  assert.equal(state.debris.length, 0, 'ttl removed it');

  const ttlPiece = addPiece(state, { pos: at(0, 1, 0), vel: at(0, 0, 0), ttl: 3 });
  step(sim, state);
  assert.equal(ttlPiece.ttl, 2);
  assert.equal(state.debris.length, 1);
  step(sim, state);
  assert.equal(ttlPiece.ttl, 1);
  step(sim, state);
  assert.equal(state.debris.length, 0);

  const falling = addPiece(state, { pos: at(0, state.arena ? 1 : 1, 0), vel: at(0, 0, 0) });
  falling.pos.y = -10;
  step(sim, state);
  assert.equal(state.debris.length, 0, 'below killY');
});

test('ground traction slows debris while a free piece keeps falling', () => {
  const { sim, state } = world();
  const ground = addPiece(state, {
    pos: at(0, DEBRIS.radius, 0), vel: at(5, 0, 0), grounded: true,
  });
  step(sim, state);
  const slowed = len2(ground.vel.x, ground.vel.z);
  assert.ok(slowed < 5 && slowed > 4, `traction speed ${slowed}`);

  const air = addPiece(state, { pos: at(10, 3, 0), vel: at(0, 0, 0) });
  step(sim, state);
  assert.ok(air.vel.y < 0, 'gravity acts in the air');
});

test('fast debris shoves a player once per piece and player, never taking hearts', () => {
  const { sim, state } = world({ playerAt: [at(0, 0, 0)] });
  const piece = addPiece(state, { pos: at(0, 0.5, 0), vel: at(3, 0, 0) });
  const player = state.players[0];
  const events = step(sim, state);
  assert.equal(player.hearts, 3);
  assert.equal(events.some((e) => e.type === 'player_hurt'), false);
  assert.ok(Math.abs(player.vel.x - DEBRIS.shoveSpeed) < 1e-9, `shove x ${player.vel.x}`);
  assert.equal(events.filter((e) => e.type === 'debris_hit').length, 1);
  assert.equal(events.find((e) => e.type === 'debris_hit').debrisId, piece.id);
  assert.equal(state.aux.debris.shoved.length, 1);

  // Still touching on later ticks: no second shove for the same piece and player.
  step(sim, state);
  assert.equal(state.aux.debris.shoved.length, 1);
  assert.ok(player.vel.x < DEBRIS.shoveSpeed, 'no repeated shove');
  assert.deepEqual(validate('SimState', state), []);
});

test('debris at crackSpeed or more does 1 damage to a crate it touches, with byId null', () => {
  for (const maxHp of [2, 1]) {
    const { sim, state } = world({ crates: [{ pos: at(5, 0, 0), maxHp }] });
    addPiece(state, { pos: at(4.2, DEBRIS.radius, 0), vel: at(9, 0, 0), grounded: true });
    const events = step(sim, state);
    const crate = state.crates[0];
    assert.equal(crate.hp, maxHp - 1, `${maxHp} hp`);
    assert.equal(state.players[0].points, 0);
    const hit = events.find((e) => e.type === 'debris_hit');
    assert.ok(hit, 'debris_hit emitted');
    assert.ok(hit.speed >= DEBRIS.crackSpeed);
    if (maxHp === 1) {
      assert.equal(crate.alive, false);
      const broken = events.find((e) => e.type === 'crate_broken');
      assert.ok(broken);
      assert.equal(broken.byId, null);
    } else {
      assert.equal(crate.alive, true);
      assert.equal(events.some((e) => e.type === 'crate_cracked'), true);
    }
  }
});

test('debris below or at igniteSpeed lights nothing; above it primes only one barrel per piece', () => {
  for (const speed of [3, DEBRIS.igniteSpeed]) {
    const { sim, state } = world({ props: [{ id: 301, kind: 'barrel', pos: at(5, 0, 0) }] });
    addPiece(state, { pos: at(5, 0.5, 0), vel: at(speed, 0, 0) });
    const events = step(sim, state);
    assert.equal(state.props[0].status, 'armed', `speed ${speed}`);
    assert.equal(events.some((e) => e.type === 'prop_primed'), false);
  }

  const { sim, state } = world({
    props: [
      { id: 301, kind: 'barrel', pos: at(5, 0, 0) },
      { id: 302, kind: 'barrel', pos: at(5, 0, 0.5) },
    ],
  });
  addPiece(state, { pos: at(5, 0.5, 0.2), vel: at(5, 0, 0) });
  const events = step(sim, state);
  const primed = events.filter((e) => e.type === 'prop_primed');
  assert.equal(primed.length, 1);
  assert.equal(primed[0].propId, 301);
  assert.equal(primed[0].ticks, PROPS.barrel.primeTicks);
  const spentOnHit = events.filter((e) => e.type === 'debris_hit');
  assert.equal(spentOnHit.length, 1);
  assert.equal(state.props.filter((p) => p.status === 'primed').length, 1);
  assert.equal(state.props.filter((p) => p.status === 'armed').length, 1);

  // The same piece cannot prime the second barrel on a later tick.
  step(sim, state, 2);
  assert.equal(state.props.filter((p) => p.status === 'primed').length, 1);
});

test('aux.debris forgets removed pieces', () => {
  const { sim, state } = world({ playerAt: [at(0, 0, 0)] });
  const piece = addPiece(state, { pos: at(0, 0.5, 0), vel: at(3, 0, 0) });
  step(sim, state);
  assert.equal(state.aux.debris.shoved.length, 1);
  piece.ttl = 1;
  step(sim, state);
  assert.equal(state.debris.length, 0);
  assert.equal(state.aux.debris.shoved.length, 0);
  assert.equal(state.aux.debris.primed.length, 0);
});
