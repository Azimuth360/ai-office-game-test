import test from 'node:test';
import assert from 'node:assert/strict';

import {
  BOMB, BOMB_MINI, BOMB_PHYSICS, COVER, PLAYER,
} from '../../src/contracts/constants.js';
import { CHARACTER_REGISTRY } from '../../src/contracts/characters.js';
import { validate } from '../../src/contracts/types.js';
import {
  blastRadiusFor, coverDamageFor, coverTierFor, knockbackSpeedAt, lintBattleArena, perkFor,
  shockwaveRadiusFor, statsFor,
} from '../../src/contracts/battle-rules.js';

const at = (x, y, z) => ({ x, y, z });

/** A synthetic 32 x 30 m arena that satisfies every showcase rule. */
function makeBattleArena() {
  const solids = [
    {
      id: 1, kind: 'floor', min: at(-16, -1, -15), max: at(16, 0, 15),
      destructible: false, coverClass: 'none', maxHp: 0, toppleable: false,
    },
    {
      id: 2, kind: 'floor', min: at(-10, 0, -8), max: at(-6, 1.5, -4),
      destructible: false, coverClass: 'none', maxHp: 0, toppleable: false,
    },
    {
      id: 3, kind: 'floor', min: at(-6, 1.5, -4), max: at(-2, 3, 0),
      destructible: false, coverClass: 'none', maxHp: 0, toppleable: false,
    },
    {
      id: 10, kind: 'pillar', min: at(8, 0, -10), max: at(9, 2, -9),
      destructible: true, coverClass: 'heavy', maxHp: 3, toppleable: true,
    },
    {
      id: 11, kind: 'bridge', min: at(-2, 1, 4), max: at(2, 1.2, 6),
      destructible: false, coverClass: 'none', maxHp: 0, toppleable: false,
    },
  ];
  const crates = Array.from({ length: 12 }, (_, i) => ({
    id: i + 1, pos: at(-5 + i, 0, 0), loot: null, maxHp: 1,
  }));
  return {
    id: 'mossgear', name: 'Synthetic 32 x 30', boundsMin: at(-16, -1, -15), boundsMax: at(16, 6, 15),
    killY: -4, ringStartRadius: 21,
    spawns: [at(-13, 0, -11), at(13, 0, 11), at(13, 0, -11), at(-13, 0, 11)],
    rivalSpawns: [at(-6, 0, -6), at(6, 0, 6), at(6, 0, -6), at(-6, 0, 6)],
    solids,
    ramps: [],
    crates,
    hazards: [],
    props: [
      { id: 1, kind: 'barrel', pos: at(-3, 0, 10) },
      { id: 2, kind: 'crystal', pos: at(3, 0, 10) },
    ],
  };
}

test('Mini blast radius stays at or below 2.4 m and below every Tier 2', () => {
  const deltas = [...new Set(Object.values(CHARACTER_REGISTRY).map((character) => character.stats.blastDelta))];
  assert.ok(deltas.length >= 3);
  const bareTier2 = blastRadiusFor({ variant: 'standard', tier: 2 });
  for (let fireUps = 0; fireUps <= 6; fireUps++) {
    for (const blastDelta of deltas) {
      for (let chainCount = 1; chainCount <= 8; chainCount++) {
        const mini = blastRadiusFor({ variant: 'mini', tier: 1, fireUps, blastDelta, chainCount });
        const tier2 = blastRadiusFor({ variant: 'standard', tier: 2, fireUps, blastDelta, chainCount });
        assert.ok(mini <= 2.4, `Mini ${mini} exceeds 2.4 m at fire ${fireUps}, delta ${blastDelta}, chain ${chainCount}`);
        assert.ok(mini < tier2, `Mini ${mini} must stay below Tier 2 ${tier2}`);
        assert.ok(mini < bareTier2, `Mini ${mini} must stay below a plain Tier 2`);
      }
    }
  }
});

test('mesh, blast, shockwave, knockback and mass strictly rise Mini to Tier 3', () => {
  const meshes = [BOMB_MINI.radius, ...BOMB.radius];
  const blasts = [BOMB_MINI.blastRadius, ...BOMB.blastRadius];
  const shockwaves = [
    shockwaveRadiusFor('mini', 1, BOMB_MINI.blastRadius),
    ...BOMB.blastRadius.map((radius, i) => shockwaveRadiusFor('standard', i + 1, radius)),
  ];
  const knockbacks = [
    knockbackSpeedAt('mini', 1, BOMB_MINI.blastRadius, 0),
    ...BOMB.blastRadius.map((radius, i) => knockbackSpeedAt('standard', i + 1, radius, 0)),
  ];
  const masses = [BOMB_MINI.mass, ...BOMB_PHYSICS.mass];

  for (const values of [meshes, blasts, shockwaves, knockbacks, masses]) {
    assert.equal(values.length, 4);
    for (let i = 1; i < values.length; i++) {
      assert.ok(values[i] > values[i - 1], `expected strict rise: ${values.join(' < ')}`);
    }
  }
  for (let tier = 2; tier <= 3; tier++) {
    assert.ok(
      blastRadiusFor({ variant: 'standard', tier }) > blastRadiusFor({ variant: 'standard', tier: tier - 1 }),
    );
  }
});

test('after tuning every character still leads in what it is known for', () => {
  const lead = (stat, pick) => {
    const values = Object.entries(CHARACTER_REGISTRY).map(([id, { stats }]) => [id, stats[stat]]);
    const best = pick(...values.map(([, value]) => value));
    return values.filter(([, value]) => value === best).map(([id]) => id);
  };
  assert.deepEqual(lead('move', Math.max), ['fenn']);
  assert.deepEqual(lead('maxHearts', Math.min), ['fenn']);
  assert.deepEqual(lead('pump', Math.max), ['pipla']);
  assert.deepEqual(lead('move', Math.min), ['gildy']);
  assert.deepEqual(lead('pump', Math.min), ['gildy']);
  assert.deepEqual(lead('blastDelta', Math.max), ['gildy']);
  assert.deepEqual(lead('bombs', Math.max), ['mox', 'gildy']);
  assert.deepEqual(lead('throwForce', Math.min), ['dob']);
  assert.deepEqual(lead('throwForce', Math.max), ['gildy']);
});

test('cover damage matches the v2 table and chain count 5 adds one tier', () => {
  const expected = {
    crate: [1, 1, 2, 3],
    light: [0, 1, 2, 3],
    heavy: [0, 0, 1, 3],
  };
  for (const [cover, damages] of Object.entries(expected)) {
    assert.equal(coverDamageFor(cover, 'mini', 1), damages[0], `${cover} Mini`);
    for (let tier = 1; tier <= 3; tier++) {
      assert.equal(coverDamageFor(cover, 'standard', tier), damages[tier], `${cover} T${tier}`);
    }
  }

  assert.equal(COVER.chainTierUpAt, 5);
  assert.equal(coverTierFor(1, 4), 1);
  assert.equal(coverTierFor(1, 5), 2);
  assert.equal(coverTierFor(2, 4), 2);
  assert.equal(coverTierFor(2, 5), 3);
  assert.equal(coverTierFor(3, 4), 3);
  assert.equal(coverTierFor(3, 5), 3);

  for (const cover of Object.keys(expected)) {
    for (let tier = 1; tier <= 3; tier++) {
      assert.equal(
        coverDamageFor(cover, 'standard', tier, 4),
        coverDamageFor(cover, 'standard', tier, 1),
        `${cover} T${tier}: chain 4 must not add a tier`,
      );
      const raised = Math.min(3, tier + 1);
      assert.equal(
        coverDamageFor(cover, 'standard', tier, 5),
        coverDamageFor(cover, 'standard', raised, 1),
        `${cover} T${tier}: chain 5 must add one tier`,
      );
    }
  }
  assert.equal(coverDamageFor('heavy', 'standard', 2, 4), 1);
  assert.equal(coverDamageFor('heavy', 'standard', 2, 5), 3);
  assert.equal(coverDamageFor('light', 'standard', 1, 5), 2);
});

test('Classic Stats equalizes all six characters and disables perks', () => {
  const ids = Object.keys(CHARACTER_REGISTRY);
  assert.equal(ids.length, 6);

  const classic = ids.map((id) => statsFor(id, true));
  for (const stats of classic) assert.deepEqual(stats, classic[0]);
  assert.equal(classic[0].move, 1);
  assert.equal(classic[0].bombs, 0);
  assert.equal(classic[0].pump, 1);
  assert.equal(classic[0].throwForce, 1);
  assert.equal(classic[0].blastDelta, 0);
  assert.equal(classic[0].maxHearts, PLAYER.maxHearts);
  for (const id of ids) assert.equal(perkFor(id, true), null);

  const distinctStats = new Set(ids.map((id) => JSON.stringify(statsFor(id, false))));
  assert.equal(distinctStats.size, 6, 'all six characters differ without Classic Stats');
  const distinctPerks = new Set(ids.map((id) => perkFor(id, false)));
  assert.equal(distinctPerks.size, 6);
  for (const id of ids) assert.ok(perkFor(id, false));
});

test('lintBattleArena accepts a synthetic 32 x 30 m arena', () => {
  const arena = makeBattleArena();
  assert.deepEqual(validate('ArenaDef', arena), []);
  assert.deepEqual(lintBattleArena(arena), []);
});

test('lintBattleArena reports a specific message for each broken rule', () => {
  const valid = makeBattleArena();
  const expectMessage = (arena, message) => {
    const errors = lintBattleArena(arena);
    assert.ok(errors.includes(message), `expected "${message}", got ${JSON.stringify(errors)}`);
  };

  let arena = structuredClone(valid);
  arena.solids.find((solid) => solid.id === 1).max.z = 11;
  expectMessage(arena, 'mossgear: shorter side 26 m is under 28');

  arena = structuredClone(valid);
  arena.solids.find((solid) => solid.id === 1).max.x = 21;
  expectMessage(arena, 'mossgear: longer side 37 m is over 36');

  arena = structuredClone(valid);
  arena.solids = arena.solids.filter((solid) => solid.id !== 2 && solid.id !== 3);
  expectMessage(arena, 'mossgear: 1 elevations, need 3');

  arena = structuredClone(valid);
  arena.spawns[1] = { ...arena.spawns[0] };
  expectMessage(arena, 'mossgear: spawns 0 and 1 are too close');

  arena = structuredClone(valid);
  arena.rivalSpawns[0] = { x: arena.spawns[0].x + 1, y: 0, z: arena.spawns[0].z };
  expectMessage(arena, 'mossgear: rival spawn 0 is too close');

  arena = structuredClone(valid);
  arena.crates[0].pos = { ...arena.spawns[0] };
  expectMessage(arena, 'mossgear: spawn 0 is blocked by a crate or prop');

  arena = structuredClone(valid);
  arena.spawns[0] = { x: arena.spawns[0].x, y: 5, z: arena.spawns[0].z };
  expectMessage(arena, 'mossgear: spawn 0 is not on a permanent floor');

  arena = structuredClone(valid);
  arena.ringStartRadius = 10;
  expectMessage(arena, 'mossgear: spawn 0 starts outside the ring');

  arena = structuredClone(valid);
  arena.crates = [];
  expectMessage(arena, 'mossgear: needs 12 crates');

  arena = structuredClone(valid);
  arena.solids.find((solid) => solid.id === 10).coverClass = 'light';
  expectMessage(arena, 'mossgear: needs heavy cover');

  arena = structuredClone(valid);
  arena.solids.find((solid) => solid.id === 11).kind = 'wall';
  expectMessage(arena, 'mossgear: needs a collapsing route');

  arena = structuredClone(valid);
  arena.props = [];
  expectMessage(arena, 'mossgear: needs 2 explosive props');

  arena = structuredClone(valid);
  arena.killY = -2;
  expectMessage(arena, 'mossgear: killY is too shallow');
});

test('lintBattleArena rejects a 24 x 24 m arena', () => {
  const arena = structuredClone(makeBattleArena());
  const base = arena.solids.find((solid) => solid.id === 1);
  base.min = at(-12, -1, -12);
  base.max = at(12, 0, 12);
  arena.spawns = [at(-10, 0, -10), at(10, 0, 10), at(10, 0, -10), at(-10, 0, 10)];
  arena.rivalSpawns = [at(-4, 0, -4), at(4, 0, 4), at(4, 0, -4), at(-4, 0, 4)];
  arena.ringStartRadius = 16;

  assert.deepEqual(validate('ArenaDef', arena), []);
  const errors = lintBattleArena(arena);
  assert.ok(errors.length > 0);
  assert.ok(errors.includes('mossgear: shorter side 24 m is under 28'));
});
