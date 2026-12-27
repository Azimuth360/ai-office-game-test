// S9 debris rule: one piece hurts one crate at most once per flight.
import test from 'node:test';
import assert from 'node:assert/strict';

import { createSim } from '../../../src/sim/index.js';
import {
  createInputFrame, createMatchRules, createSlots, validate,
} from '../../../src/contracts/types.js';
import { validateEvent } from '../../../src/contracts/events.js';
import { DEBRIS } from '../../../src/contracts/constants.js';
import { flatArena } from '../shockwave/helpers.js';

const at = (x, y, z) => ({ x, y, z });
const neutral = () => Array.from({ length: 8 }, () => createInputFrame());

function world({ crates = [] } = {}) {
  const arena = flatArena();
  arena.crates = crates.map((crate, index) => ({
    id: 201 + index, pos: crate.pos, loot: null, maxHp: crate.maxHp,
  }));
  arena.props = [];
  const sim = createSim({
    seed: 0x51a7c0de,
    arena,
    slots: createSlots(['human']),
    rules: createMatchRules({ chaos: 0, startHearts: 3, suddenDeath: false }),
    boss: null,
  });
  const state = sim.getState();
  state.players[0].pos = at(-40, 0, -40);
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
  for (let index = 0; index < count; index++) {
    const now = sim.step(neutral());
    for (const event of now) assert.deepEqual(validateEvent(event), []);
    events.push(...now);
  }
  assert.deepEqual(validate('SimState', state), []);
  return events;
}

test('a fast piece that keeps touching a 2 HP crate hits it once per flight', () => {
  // Without the per-flight memory each of these hits on two ticks in a row and breaks the crate.
  for (const [name, pos, vel, grounded] of [
    ['head-on', at(4, DEBRIS.radius, 0), at(20, 0, 0), true],
    ['along its side', at(4.3, DEBRIS.radius, 0.7), at(12, 0, 0), true],
    ['over its top', at(4.2, 1.2, 0), at(10, 0, 0), false],
  ]) {
    const { sim, state } = world({ crates: [{ pos: at(5, 0, 0), maxHp: 2 }] });
    addPiece(state, { pos, vel, grounded });
    const events = step(sim, state, 30);
    assert.equal(events.filter((event) => event.type === 'debris_hit').length, 1, name);
    assert.equal(events.filter((event) => event.type === 'crate_broken').length, 0, name);
    assert.equal(state.crates[0].hp, 1, name);
  }
});

test('a 9 m/s hit cracks a 2 HP crate once, and a resting rethrow hits it again', () => {
  const { sim, state } = world({ crates: [{ pos: at(5, 0, 0), maxHp: 2 }] });
  const piece = addPiece(state, {
    pos: at(4.2, DEBRIS.radius, 0),
    vel: at(9, 0, 0),
    grounded: true,
  });

  const scraping = step(sim, state, 8);
  const hits = scraping.filter((event) => event.type === 'debris_hit');
  assert.equal(hits.length, 1, 'one hit');
  assert.equal(scraping.filter((event) => event.type === 'crate_cracked').length, 1);
  assert.equal(scraping.filter((event) => event.type === 'crate_broken').length, 0);
  const crate = state.crates[0];
  assert.equal(crate.hp, 1);
  assert.equal(crate.alive, true);
  assert.equal(piece.grounded, true);
  assert.equal(piece.vel.x, 0, 'the piece came to rest');
  assert.equal(state.aux.debris.crateHits, undefined, 'resting forgets the hit record');

  // A resting piece thrown again is a new flight and may hurt the same crate again.
  piece.pos = { x: 4.3, y: DEBRIS.radius, z: 0 };
  piece.vel = { x: 9, y: 0, z: 0 };
  piece.grounded = false;
  const rethrow = step(sim, state, 1);
  assert.equal(rethrow.filter((event) => event.type === 'debris_hit').length, 1);
  assert.equal(rethrow.filter((event) => event.type === 'crate_broken').length, 1);
  assert.equal(crate.hp, 0);
  assert.equal(crate.alive, false);
});

test('a direct 9 m/s hit still counts', () => {
  for (const maxHp of [2, 1]) {
    const { sim, state } = world({ crates: [{ pos: at(5, 0, 0), maxHp }] });
    addPiece(state, {
      pos: at(4.2, DEBRIS.radius, 0),
      vel: at(9, 0, 0),
      grounded: true,
    });
    const events = step(sim, state, 1);
    assert.equal(events.filter((event) => event.type === 'debris_hit').length, 1);
    const crate = state.crates[0];
    assert.equal(crate.hp, maxHp - 1);
    assert.equal(crate.alive, maxHp === 2);
    if (maxHp === 1) {
      assert.equal(events.filter((event) => event.type === 'crate_broken').length, 1);
    } else {
      assert.equal(events.filter((event) => event.type === 'crate_cracked').length, 1);
    }
  }
});
