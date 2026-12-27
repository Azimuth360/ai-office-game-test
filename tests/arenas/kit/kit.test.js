import test from 'node:test';
import assert from 'node:assert/strict';
import {
  BRIDGE_HEADROOM, MAX_ARENA_ID, bridge, conveyor, crateRow, createBuilder, mirror, pillar, prop,
  ramp, terrace, walkway,
} from '../../../src/arenas/kit.js';
import { groundHeightAt, validate } from '../../../src/contracts/types.js';

const at = (x, y, z) => ({ x, y, z });

const expectThrow = (fn, pattern) => {
  assert.throws(fn, (error) => {
    assert.match(error.message, pattern);
    return true;
  });
};

const stripId = (entity) => ({ ...entity, id: 0 });

test('terrace creates permanent floor solids with unique ids', () => {
  const b = createBuilder();
  const first = terrace(b, { min: at(-2, -1, -2), max: at(2, 0, 2) });
  const second = terrace(b, { min: at(-2, 0, -2), max: at(2, 1.5, 2) });
  assert.equal(first.id, 1);
  assert.equal(second.id, 2);
  assert.equal(first.kind, 'floor');
  assert.equal(first.destructible, false);
  assert.equal(first.coverClass, 'none');
  assert.equal(first.maxHp, 0);
  assert.equal(first.toppleable, false);
  assert.deepEqual(validate('SolidDef', first), []);
  assert.equal(b.solids.length, 2);

  expectThrow(() => terrace(b, { min: at(2, 0, 0), max: at(1, 1, 1) }), /min\.x/);
  expectThrow(() => terrace(b, { min: at(0, 0, 0), max: at(1, 0, 1) }), /min\.y/);
  expectThrow(() => terrace(b, null), /expected/);
});

test('terrace refuses id overflow at 1000', () => {
  const b = createBuilder();
  b.nextId.solids = MAX_ARENA_ID;
  assert.equal(terrace(b, { min: at(0, 0, 0), max: at(1, 1, 1) }).id, MAX_ARENA_ID);
  expectThrow(() => terrace(b, { min: at(0, 0, 0), max: at(1, 1, 1) }), /id overflow/);
});

test('ramp returns valid RampDefs and groundHeightAt walks them correctly', () => {
  const b = createBuilder();
  const cases = [
    ['+x', at(0, 0, -1), at(3, 1.5, 1), [0, 0], [1.5, 0], [3, 0], 0.75],
    ['-x', at(0, 0, -1), at(3, 1.5, 1), [0, 0], [1.5, 0], [3, 0], 0.75],
    ['+z', at(-1, 0, 0), at(1, 1.5, 3), [0, 0], [0, 1.5], [0, 3], 0.75],
    ['-z', at(-1, 0, 0), at(1, 1.5, 3), [0, 0], [0, 1.5], [0, 3], 0.75],
  ];
  for (const [rise, min, max, low, mid, high, midY] of cases) {
    const def = ramp(b, { min, max, rise });
    assert.equal(def.rise, rise);
    assert.deepEqual(validate('RampDef', def), []);
    const arena = { solids: [], ramps: [def] };
    const endLow = rise[0] === '+' ? low : high;
    const endHigh = rise[0] === '+' ? high : low;
    assert.equal(groundHeightAt(arena, null, endLow[0], endLow[1], Infinity), 0);
    assert.equal(groundHeightAt(arena, null, mid[0], mid[1], Infinity), midY);
    assert.equal(groundHeightAt(arena, null, endHigh[0], endHigh[1], Infinity), 1.5);
  }
  assert.equal(b.ramps.length, 4);
  assert.deepEqual(b.ramps.map((r) => r.id), [1, 2, 3, 4]);
});

test('ramp refuses bad boxes, bad rise, steep slopes and id overflow', () => {
  const b = createBuilder();
  expectThrow(() => ramp(b, { min: at(0, 0, 0), max: at(0, 1, 1), rise: '+x' }), /min\.x/);
  expectThrow(() => ramp(b, { min: at(0, 1, 0), max: at(3, 1, 1), rise: '+x' }), /min\.y/);
  expectThrow(() => ramp(b, { min: at(0, 0, 0), max: at(3, 1, 1), rise: 'up' }), /rise/);
  expectThrow(() => ramp(b, { min: at(0, 0, 0), max: at(3, 1, 1), rise: '+y' }), /rise/);
  expectThrow(() => ramp(b, { min: at(0, 0, 0), max: at(2, 1.5, 1), rise: '+x' }), /rise \/ run/);
  expectThrow(() => ramp(b, { min: at(0, 0, 0), max: at(3, 1, 1), rise: '+x', maxSlope: 0.2 }), /rise \/ run/);
  assert.throws(() => ramp(b, null), /expected/);

  const overflow = createBuilder();
  overflow.nextId.ramps = MAX_ARENA_ID;
  ramp(overflow, { min: at(0, 0, 0), max: at(3, 1, 1), rise: '+x' });
  expectThrow(() => ramp(overflow, { min: at(0, 0, 0), max: at(3, 1, 1), rise: '+x' }), /id overflow/);
});

test('bridge creates destructible light cover with headroom', () => {
  const b = createBuilder();
  terrace(b, { min: at(-10, -1, -10), max: at(10, 0, 10) });
  const deck = bridge(b, { min: at(-2, 2.8, -1), max: at(2, 3, 1) });
  assert.equal(deck.kind, 'bridge');
  assert.equal(deck.destructible, true);
  assert.equal(deck.coverClass, 'light');
  assert.equal(deck.maxHp, 2);
  assert.equal(deck.toppleable, false);
  assert.equal(deck.maxHp > 0, true);
  assert.deepEqual(validate('SolidDef', deck), []);
  assert.equal(BRIDGE_HEADROOM, 1.6);
});

test('bridge refuses low headroom unless closed, bad boxes and id overflow', () => {
  const b = createBuilder();
  terrace(b, { min: at(-10, -1, -10), max: at(10, 0, 10) });
  expectThrow(
    () => bridge(b, { min: at(-2, 1.3, -1), max: at(2, 1.5, 1) }),
    /free height below it; need 1\.6 m/,
  );
  const closed = bridge(b, { min: at(-2, 1.3, -1), max: at(2, 1.5, 1), closed: true });
  assert.equal(closed.kind, 'bridge');
  assert.equal(closed.maxHp, 2);
  expectThrow(() => bridge(b, { min: at(1, 4, 1), max: at(0, 5, 2) }), /min\.x/);
  expectThrow(() => bridge(b, { min: at(0, 5, 0), max: at(1, 4, 1) }), /min\.y/);
  expectThrow(() => bridge(b, { min: at(0, 5, 0), max: at(1, 6, 1), closed: 'yes' }), /closed/);
  expectThrow(() => bridge(b, null), /expected/);
  expectThrow(
    () => bridge(b, { min: at(-2, 2.5, -1), max: at(2, 2.7, 1) }),
    /free height/,
  );

  const overflow = createBuilder();
  overflow.nextId.solids = MAX_ARENA_ID;
  bridge(overflow, { min: at(0, 3, 0), max: at(1, 4, 1) });
  expectThrow(() => bridge(overflow, { min: at(2, 3, 0), max: at(3, 4, 1) }), /id overflow/);
});

test('walkway is a destructible crumble deck and shares the headroom rule', () => {
  const b = createBuilder();
  terrace(b, { min: at(-10, -1, -10), max: at(10, 0, 10) });
  const deck = walkway(b, { min: at(-2, 2.8, -1), max: at(2, 3, 1) });
  assert.equal(deck.kind, 'crumble');
  assert.equal(deck.destructible, true);
  assert.equal(deck.coverClass, 'light');
  assert.equal(deck.maxHp, 2);
  assert.equal(deck.toppleable, false);
  assert.deepEqual(validate('SolidDef', deck), []);
  expectThrow(
    () => walkway(b, { min: at(-2, 1.2, -1), max: at(2, 1.4, 1) }),
    /free height below it/,
  );
  assert.equal(walkway(b, { min: at(-2, 1.2, -1), max: at(2, 1.4, 1), closed: true }).kind, 'crumble');
  expectThrow(() => walkway(b, { min: at(1, 0, 1), max: at(0, 1, 2) }), /min\.x/);

  const overflow = createBuilder();
  overflow.nextId.solids = MAX_ARENA_ID;
  walkway(overflow, { min: at(0, 3, 0), max: at(1, 4, 1) });
  expectThrow(() => walkway(overflow, { min: at(2, 3, 0), max: at(3, 4, 1) }), /id overflow/);
});

test('pillar has structural and heavy forms with the right cover rules', () => {
  const b = createBuilder();
  const structural = pillar(b, { min: at(-1, 0, -1), max: at(0, 2, 0), form: 'structural' });
  assert.equal(structural.kind, 'pillar');
  assert.equal(structural.destructible, false);
  assert.equal(structural.coverClass, 'none');
  assert.equal(structural.maxHp, 0);
  assert.equal(structural.toppleable, false);
  assert.deepEqual(validate('SolidDef', structural), []);

  const heavy = pillar(b, { min: at(1, 0, -1), max: at(2, 2, 0), form: 'heavy' });
  assert.equal(heavy.kind, 'pillar');
  assert.equal(heavy.destructible, true);
  assert.equal(heavy.coverClass, 'heavy');
  assert.equal(heavy.maxHp, 3);
  assert.equal(heavy.toppleable, true);
  assert.equal(heavy.maxHp > 0, true);
  assert.deepEqual(validate('SolidDef', heavy), []);

  expectThrow(() => pillar(b, { min: at(0, 0, 0), max: at(1, 1, 1), form: 'glass' }), /form/);
  expectThrow(() => pillar(b, { min: at(0, 2, 0), max: at(1, 1, 1) }), /min\.y/);
  expectThrow(() => pillar(b, null), /expected/);

  const overflow = createBuilder();
  overflow.nextId.solids = MAX_ARENA_ID;
  pillar(overflow, { min: at(0, 0, 0), max: at(1, 1, 1), form: 'structural' });
  expectThrow(() => pillar(overflow, { min: at(0, 0, 0), max: at(1, 1, 1) }), /id overflow/);
});

test('crateRow lays out crates with ids, spacing, HP and loot', () => {
  const b = createBuilder();
  const row = crateRow(b, {
    start: at(1, 0, 2), count: 3, axis: 'x', spacing: 2.2, maxHp: 2, loot: 'fireUp',
  });
  assert.equal(row.length, 3);
  assert.deepEqual(row.map((c) => c.id), [1, 2, 3]);
  assert.deepEqual(row.map((c) => c.pos.x), [1, 3.2, 5.4]);
  for (const crate of row) {
    assert.equal(crate.pos.y, 0);
    assert.equal(crate.pos.z, 2);
    assert.equal(crate.maxHp, 2);
    assert.equal(crate.loot, 'fireUp');
    assert.deepEqual(validate('CrateDef', crate), []);
  }
  const zRow = crateRow(b, {
    start: at(4, 1.5, -2), count: 2, axis: 'z', spacing: 1.5, loots: [null, 'megaCore'],
  });
  assert.equal(zRow[0].maxHp, 1);
  assert.equal(zRow[0].loot, null);
  assert.equal(zRow[1].loot, 'megaCore');
  assert.equal(zRow[1].pos.z, -0.5);
  assert.equal(zRow[1].pos.y, 1.5);
  assert.equal(b.crates.length, 5);

  expectThrow(() => crateRow(b, { start: at(0, 0, 0), count: 0 }), /count/);
  expectThrow(() => crateRow(b, { start: at(0, 0, 0), count: 1.5 }), /count/);
  expectThrow(() => crateRow(b, { start: at(0, 0, 0), count: 2, axis: 'y' }), /axis/);
  expectThrow(() => crateRow(b, { start: at(0, 0, 0), count: 2, spacing: 0.5 }), /spacing/);
  expectThrow(() => crateRow(b, { start: at(0, 0, 0), count: 1, maxHp: 0 }), /maxHp/);
  expectThrow(() => crateRow(b, { start: at(0, 0, 0), count: 1, loot: 'nope' }), /PickupKind/);
  expectThrow(
    () => crateRow(b, { start: at(0, 0, 0), count: 2, loots: ['bombUp'] }),
    /one entry per crate/,
  );
  expectThrow(
    () => crateRow(b, { start: at(0, 0, 0), count: 1, loot: 'bombUp', loots: ['bombUp'] }),
    /not both/,
  );
  expectThrow(() => crateRow(b, null), /expected/);

  const overflow = createBuilder();
  overflow.nextId.crates = MAX_ARENA_ID;
  expectThrow(() => crateRow(overflow, { start: at(0, 0, 0), count: 2 }), /id overflow/);
});

test('conveyor creates a normalised unit-direction hazard', () => {
  const b = createBuilder();
  const belt = conveyor(b, {
    min: at(-1, 0, -1), max: at(1, 0.1, 1), dir: at(3, 0, 4), power: 2, periodTicks: 0,
  });
  assert.equal(belt.kind, 'conveyor');
  assert.equal(belt.power, 2);
  assert.equal(belt.periodTicks, 0);
  assert.equal(belt.activeTicks, 0);
  assert.ok(Math.abs(belt.dir.x - 0.6) < 1e-9);
  assert.ok(Math.abs(belt.dir.z - 0.8) < 1e-9);
  assert.ok(Math.abs(Math.sqrt(belt.dir.x * belt.dir.x + belt.dir.z * belt.dir.z) - 1) < 1e-9);
  assert.deepEqual(validate('HazardDef', belt), []);

  expectThrow(
    () => conveyor(b, { min: at(-1, 0, -1), max: at(1, 0.1, 1), dir: at(0, 0, 0) }),
    /non-zero/,
  );
  expectThrow(() => conveyor(b, { min: at(1, 0, -1), max: at(0, 0.1, 1), dir: at(1, 0, 0) }), /min\.x/);
  expectThrow(
    () => conveyor(b, { min: at(-1, 0, -1), max: at(1, 0.1, 1), dir: at(1, 0, 0), power: 0 }),
    /power/,
  );
  expectThrow(
    () => conveyor(b, { min: at(-1, 0, -1), max: at(1, 0.1, 1), dir: at(1, 0, 0), periodTicks: -1 }),
    /periodTicks/,
  );
  expectThrow(
    () => conveyor(b, {
      min: at(-1, 0, -1), max: at(1, 0.1, 1), dir: at(1, 0, 0), periodTicks: 10, activeTicks: 11,
    }),
    /activeTicks/,
  );

  const overflow = createBuilder();
  overflow.nextId.hazards = MAX_ARENA_ID;
  conveyor(overflow, { min: at(-1, 0, -1), max: at(1, 0.1, 1), dir: at(1, 0, 0) });
  expectThrow(
    () => conveyor(overflow, { min: at(-1, 0, -1), max: at(1, 0.1, 1), dir: at(1, 0, 0) }),
    /id overflow/,
  );
});

test('prop creates valid PropDefs and refuses bad kinds', () => {
  const b = createBuilder();
  const barrel = prop(b, { kind: 'barrel', pos: at(1, 0, 2) });
  assert.deepEqual(barrel, { id: 1, kind: 'barrel', pos: at(1, 0, 2) });
  assert.deepEqual(validate('PropDef', barrel), []);
  const defaultKind = prop(b, { pos: at(2, 0, 3) });
  assert.equal(defaultKind.kind, 'barrel');
  assert.equal(defaultKind.id, 2);
  assert.deepEqual(validate('PropDef', prop(b, { kind: 'crystal', pos: at(3, 0, 4) })), []);

  expectThrow(() => prop(b, { kind: 'bomb', pos: at(0, 0, 0) }), /kind/);
  expectThrow(() => prop(b, { kind: 'barrel', pos: at(0, 'x', 0) }), /finite/);
  expectThrow(() => prop(b, null), /expected/);

  const overflow = createBuilder();
  overflow.nextId.props = MAX_ARENA_ID;
  prop(overflow, { kind: 'barrel', pos: at(0, 0, 0) });
  expectThrow(() => prop(overflow, { kind: 'barrel', pos: at(0, 0, 0) }), /id overflow/);
});

test('mirror handles solids, ramps, hazards, crates and props in every mode', () => {
  const b = createBuilder();
  const floor = terrace(b, { min: at(-3, 0, -4), max: at(-1, 2, 5) });
  const slope = ramp(b, { min: at(0, 0, 0), max: at(3, 1, 1), rise: '+x' });
  const zSlope = ramp(b, { min: at(-1, 0, 0), max: at(1, 1, 3), rise: '+z' });
  const belt = conveyor(b, { min: at(1, 0, 1), max: at(2, 0.1, 2), dir: at(1, 0, 0) });
  const zBelt = conveyor(b, { min: at(-2, 0, 1), max: at(-1, 0.1, 2), dir: at(0, 0, 1) });
  const [crate] = crateRow(b, { start: at(2, 1, 3), count: 1, loot: 'speedUp', maxHp: 2 });
  const barrel = prop(b, { kind: 'barrel', pos: at(4, 0, -5) });

  const floorX = mirror(b, floor, 'x');
  assert.equal(floorX.id, floor.id + 1);
  assert.deepEqual(floorX.min, at(1, 0, -4));
  assert.deepEqual(floorX.max, at(3, 2, 5));
  assert.equal(floorX.kind, 'floor');

  const floorZ = mirror(b, floor, 'z');
  assert.deepEqual(floorZ.min, at(-3, 0, -5));
  assert.deepEqual(floorZ.max, at(-1, 2, 4));
  const floorP = mirror(b, floor, 'point');
  assert.deepEqual(floorP.min, at(1, 0, -5));
  assert.deepEqual(floorP.max, at(3, 2, 4));

  const slopeX = mirror(b, slope, 'x');
  assert.equal(slopeX.rise, '-x');
  assert.deepEqual(slopeX.min, at(-3, 0, 0));
  assert.deepEqual(slopeX.max, at(0, 1, 1));
  const slopeZKeep = mirror(b, slope, 'z');
  assert.equal(slopeZKeep.rise, '+x');
  const zSlopeZ = mirror(b, zSlope, 'z');
  assert.equal(zSlopeZ.rise, '-z');
  const zSlopeP = mirror(b, zSlope, 'point');
  assert.equal(zSlopeP.rise, '-z');
  assert.equal(mirror(b, zSlope, 'x').rise, '+z');

  const beltX = mirror(b, belt, 'x');
  assert.deepEqual(beltX.dir, at(-1, 0, 0));
  assert.deepEqual(mirror(b, belt, 'z').dir, at(1, 0, 0));
  assert.deepEqual(mirror(b, belt, 'point').dir, at(-1, 0, 0));
  assert.deepEqual(mirror(b, zBelt, 'x').dir, at(0, 0, 1));
  assert.deepEqual(mirror(b, zBelt, 'z').dir, at(0, 0, -1));
  assert.deepEqual(mirror(b, zBelt, 'point').dir, at(0, 0, -1));
  assert.deepEqual(beltX.min, at(-2, 0, 1));
  assert.deepEqual(beltX.max, at(-1, 0.1, 2));

  const crateX = mirror(b, crate, 'x');
  assert.notEqual(crateX.id, crate.id);
  assert.deepEqual(crateX.pos, at(-2, 1, 3));
  assert.equal(crateX.loot, 'speedUp');
  assert.equal(crateX.maxHp, 2);
  assert.deepEqual(mirror(b, crate, 'z').pos, at(2, 1, -3));
  assert.deepEqual(mirror(b, crate, 'point').pos, at(-2, 1, -3));

  const barrelZ = mirror(b, barrel, 'z');
  assert.notEqual(barrelZ.id, barrel.id);
  assert.deepEqual(barrelZ.pos, at(4, 0, 5));
  assert.equal(barrelZ.kind, 'barrel');

  expectThrow(() => mirror(b, floor, 'y'), /mode/);
  expectThrow(() => mirror(b, { id: 1 }, 'x'), /unknown arena entity/);
  expectThrow(() => mirror(null, floor, 'x'), /builder/);
});

test('mirror copies a list and mirroring twice restores the original geometry', () => {
  const b = createBuilder();
  const floor = terrace(b, { min: at(-4, 0, -3), max: at(-1, 1.5, 2) });
  const slope = ramp(b, { min: at(-3, 0, 0), max: at(0, 1.5, 1), rise: '+x' });
  const belt = conveyor(b, { min: at(1, 0, 1), max: at(2, 0.1, 3), dir: at(0, 0, 1), power: 2 });
  const [crate] = crateRow(b, { start: at(2, 0, 3), count: 1, loot: 'kick', maxHp: 2 });
  const barrel = prop(b, { kind: 'barrel', pos: at(3, 0, -2) });
  const originals = [floor, slope, belt, crate, barrel];
  const originalIds = originals.map((item) => item.id);
  const idsByList = { solids: [], ramps: [], hazards: [], crates: [], props: [] };
  const listOf = (item) => {
    if (item.rise) return 'ramps';
    if (item.dir) return 'hazards';
    if (item.pos) return Object.hasOwn(item, 'maxHp') ? 'crates' : 'props';
    return 'solids';
  };

  for (const mode of ['x', 'z', 'point']) {
    const copies = mirror(b, originals, mode);
    assert.equal(copies.length, originals.length);
    for (let i = 0; i < copies.length; i++) {
      assert.notEqual(copies[i].id, originalIds[i]);
      assert.ok(copies[i].id >= 1 && copies[i].id <= MAX_ARENA_ID);
    }
    const back = mirror(b, copies, mode);
    assert.deepEqual(back.map(stripId), originals.map(stripId));
    for (const item of [...copies, ...back]) idsByList[listOf(item)].push(item.id);
  }
  for (const ids of Object.values(idsByList)) {
    assert.equal(ids.length, 2 * 3);
    assert.equal(new Set(ids).size, ids.length);
  }
  assert.equal(b.solids.length, 1 + 2 * 3);
  assert.equal(b.ramps.length, 1 + 2 * 3);
  assert.equal(b.hazards.length, 1 + 2 * 3);
  assert.equal(b.crates.length, 1 + 2 * 3);
  assert.equal(b.props.length, 1 + 2 * 3);
});

test('mirror refuses id overflow on the target list', () => {
  const b = createBuilder();
  const floor = terrace(b, { min: at(0, 0, 0), max: at(1, 1, 1) });
  b.nextId.solids = MAX_ARENA_ID;
  const copy = mirror(b, floor, 'x');
  assert.equal(copy.id, MAX_ARENA_ID);
  expectThrow(() => mirror(b, floor, 'x'), /id overflow/);
});
