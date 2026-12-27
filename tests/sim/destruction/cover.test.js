// S5 cover damage through the real sim: every cell of the cover table, chains and occlusion.
import test from 'node:test';
import assert from 'node:assert/strict';

import { createSim } from '../../../src/sim/index.js';
import {
  createInputFrame, createMatchRules, createSlots, validate,
} from '../../../src/contracts/types.js';
import { validateEvent } from '../../../src/contracts/events.js';
import { BOMB, BOMB_MINI, DEBRIS } from '../../../src/contracts/constants.js';
import { flatArena } from '../shockwave/helpers.js';

const at = (x, y, z) => ({ x, y, z });
const neutral = () => Array.from({ length: 8 }, () => createInputFrame());

const floorBox = {
  id: 101, kind: 'floor', min: at(-60, -1, -60), max: at(60, 0, 60),
  destructible: false, coverClass: 'none', maxHp: 0, toppleable: false,
};

function world({ solids = [], crates = [] } = {}) {
  const arena = flatArena();
  arena.solids.push(...solids);
  arena.crates = crates.map((c, i) => ({ id: 201 + i, pos: c.pos, loot: null, maxHp: c.maxHp }));
  const slots = createSlots(['human']);
  const sim = createSim({
    seed: 0x51a7c0de,
    arena,
    slots,
    rules: createMatchRules({ chaos: 0, startHearts: 3, suddenDeath: false }),
    boss: null,
  });
  const state = sim.getState();
  state.players[0].pos = at(-40, 0, -40);
  return { sim, state };
}

function detonate(sim, state, size, chainCount = 1) {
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
  if (chainCount > 1) {
    const chainId = state.nextId++;
    state.chains.push({
      id: chainId, ownerId: 0, count: chainCount - 1, multiplier: 1, ticksLeft: 45,
    });
    state.aux.chains.pending.push({ id: bomb.id, chainId });
  }
  const events = sim.step(neutral());
  for (const event of events) assert.deepEqual(validateEvent(event), []);
  assert.deepEqual(validate('SimState', state), []);
  return events;
}

const SIZES = ['Mini', 'T1', 'T2', 'T3'];

test('crate table: 1 HP breaks, 2 HP cracks or breaks, for every bomb size', () => {
  const expected = {
    1: { Mini: 'broken', T1: 'broken', T2: 'broken', T3: 'broken' },
    2: { Mini: 'cracked', T1: 'cracked', T2: 'broken', T3: 'broken' },
  };
  for (const maxHp of [1, 2]) {
    for (const size of SIZES) {
      const { sim, state } = world({ crates: [{ pos: at(1.3, 0, 0.5), maxHp }] });
      const events = detonate(sim, state, size);
      const crate = state.crates[0];
      const want = expected[maxHp][size];
      if (want === 'broken') {
        assert.equal(crate.alive, false, `${maxHp} HP ${size}`);
        assert.equal(crate.hp, 0);
        assert.equal(events.some((e) => e.type === 'crate_broken'), true);
      } else {
        assert.equal(crate.alive, true, `${maxHp} HP ${size}`);
        assert.equal(crate.hp, 1);
        assert.equal(events.some((e) => e.type === 'crate_cracked'), true);
      }
    }
  }
});

function targetSolid(kind, coverClass, maxHp, toppleable = false) {
  return {
    id: 501, kind, min: at(0.8, 0, 0.2), max: at(1.8, 1, 0.8),
    destructible: true, coverClass, maxHp, toppleable,
  };
}

test('light cover table: non-toppleable light cover cracks and breaks by bomb size', () => {
  const expected = {
    Mini: 'intact', T1: 'cracked', T2: 'gone', T3: 'gone',
  };
  for (const size of SIZES) {
    const { sim, state } = world({ solids: [targetSolid('wall', 'light', 2)] });
    const events = detonate(sim, state, size);
    const solid = state.solids[0];
    assert.equal(solid.stage, expected[size], `light ${size}`);
    if (expected[size] === 'cracked') {
      assert.equal(solid.hp, 1);
      assert.equal(solid.status, 'intact');
      assert.equal(events.some((e) => e.type === 'cover_cracked'), true);
    } else if (expected[size] === 'gone') {
      assert.equal(solid.hp, 0);
      assert.equal(solid.status, 'gone');
      assert.equal(events.some((e) => e.type === 'cover_shattered'), true);
      assert.equal(events.some((e) => e.type === 'solid_changed' && e.status === 'gone'), true);
      assert.equal(state.debris.filter((d) => d.kind === 'stoneChunk').length, 2);
    } else {
      assert.equal(solid.hp, 2);
      assert.equal(events.some((e) => e.type === 'cover_cracked' || e.type === 'cover_shattered'), false);
    }
  }
});

test('heavy cover table: T2 cracks, T3 shatters a non-toppleable solid, smaller blasts do nothing', () => {
  const expected = {
    Mini: 'intact', T1: 'intact', T2: 'cracked', T3: 'gone',
  };
  for (const [size, stage] of Object.entries(expected)) {
    const { sim, state } = world({ solids: [targetSolid('wall', 'heavy', 3)] });
    const events = detonate(sim, state, size);
    const solid = state.solids[0];
    assert.equal(solid.stage, stage, `heavy ${size}`);
    if (stage === 'cracked') {
      assert.equal(solid.hp, 2);
      assert.equal(events.some((e) => e.type === 'cover_cracked'), true);
    } else if (stage === 'gone') {
      assert.equal(solid.hp, 0);
      assert.equal(events.some((e) => e.type === 'cover_shattered'), true);
      assert.equal(events.some((e) => e.type === 'pillar_toppled'), false);
      assert.equal(state.debris.filter((d) => d.kind === 'stoneChunk').length, 2);
    } else {
      assert.equal(solid.hp, 3);
      assert.equal(events.some((e) => e.type === 'cover_cracked'), false);
    }
  }
});

test('chain link 5 counts one tier higher against light and heavy cover', () => {
  // T1 with five links acts as T2: breaks light cover and cracks heavy cover.
  const light = world({ solids: [targetSolid('wall', 'light', 2)] });
  detonate(light.sim, light.state, 'T1', 5);
  assert.equal(light.state.solids[0].stage, 'gone');

  const heavy = world({ solids: [targetSolid('wall', 'heavy', 3)] });
  detonate(heavy.sim, heavy.state, 'T1', 5);
  assert.equal(heavy.state.solids[0].stage, 'cracked');
  assert.equal(heavy.state.solids[0].hp, 2);

  // T2 with five links acts as T3: shatters heavy cover.
  const heavy2 = world({ solids: [targetSolid('wall', 'heavy', 3)] });
  detonate(heavy2.sim, heavy2.state, 'T2', 5);
  assert.equal(heavy2.state.solids[0].stage, 'gone');
});

test('only the front of two solids in a row is damaged by one blast', () => {
  const front = {
    id: 501, kind: 'wall', min: at(0.8, 0, 0.2), max: at(1.8, 1, 0.8),
    destructible: true, coverClass: 'light', maxHp: 2, toppleable: false,
  };
  const back = {
    id: 502, kind: 'wall', min: at(2.2, 0, 0.2), max: at(3.2, 1, 0.8),
    destructible: true, coverClass: 'light', maxHp: 2, toppleable: false,
  };
  const { sim, state } = world({ solids: [front, back] });
  detonate(sim, state, 'T3');
  assert.equal(state.solids.find((s) => s.id === 501).stage, 'gone');
  assert.equal(state.solids.find((s) => s.id === 502).stage, 'intact');
  assert.equal(state.solids.find((s) => s.id === 502).hp, 2);
});

test('shatter chunks start with 2 to 5 m/s of their own seeded speed', () => {
  const { sim, state } = world({ solids: [targetSolid('wall', 'heavy', 3)] });
  detonate(sim, state, 'T3');
  const chunks = state.debris.filter((d) => d.kind === 'stoneChunk');
  assert.equal(chunks.length, 2);
  for (const chunk of chunks) {
    const speed = Math.sqrt(
      chunk.vel.x * chunk.vel.x + chunk.vel.y * chunk.vel.y + chunk.vel.z * chunk.vel.z,
    );
    assert.ok(speed >= 2 - 1e-9 && speed <= 5 + 1e-9, `chunk speed ${speed}`);
  }
  assert.equal(DEBRIS.cap >= chunks.length, true);
});

test('a T3 blast topples a heavy pillar in each direction and never also shatters it', () => {
  const pillar = {
    id: 501, kind: 'pillar', min: at(-0.4, 0, -0.4), max: at(0.4, 1.5, 0.4),
    destructible: true, coverClass: 'heavy', maxHp: 3, toppleable: true,
  };
  const cases = [
    [at(-2, 0.75, 0), '+x'], [at(2, 0.75, 0), '-x'],
    [at(0, 0.75, -2), '+z'], [at(0, 0.75, 2), '-z'],
  ];
  for (const [from, dir] of cases) {
    const arena = flatArena();
    arena.solids.push(pillar);
    const sim = createSim({
      seed: 0x51a7c0de,
      arena,
      slots: createSlots(['human']),
      rules: createMatchRules({ chaos: 0, startHearts: 3, suddenDeath: false }),
      boss: null,
    });
    const state = sim.getState();
    state.players[0].pos = at(-40, 0, -40);
    state.bombs.push({
      id: state.nextId++, ownerId: 0, tier: 3, variant: 'standard', phase: 'resting',
      pos: { x: from.x, y: 0.75, z: from.z }, vel: at(0, 0, 0), fuseTicks: 0,
      blastRadius: BOMB.blastRadius[2], remote: false, carrierId: null, hops: 0,
    });
    const events = sim.step(neutral());
    for (const event of events) assert.deepEqual(validateEvent(event), []);
    const solid = state.solids.find((s) => s.id === 501);
    assert.equal(solid.stage, 'warning', dir);
    assert.equal(solid.toppleDir, dir);
    const toppled = events.filter((e) => e.type === 'pillar_toppled');
    assert.equal(toppled.length, 1);
    assert.equal(toppled[0].dir, dir);
    assert.equal(toppled[0].byId, 0);
    assert.equal(events.some((e) => e.type === 'cover_shattered'), false, 'never both');
    assert.equal(state.debris.length, 0, 'chunks only over a void');
    assert.deepEqual(validate('SimState', state), []);
  }
});
