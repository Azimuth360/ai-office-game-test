import test from 'node:test';
import assert from 'node:assert/strict';
import { MAX_ARENA_ID, createBuilder, hazard, mirror } from '../../../src/arenas/kit.js';
import { validate } from '../../../src/contracts/types.js';

const at = (x, y, z) => ({ x, y, z });

const expectThrow = (fn, pattern) => {
  assert.throws(fn, (error) => {
    assert.match(error.message, pattern);
    return true;
  });
};

test('hazard creates valid bouncePad, lava, tide and gust hazards', () => {
  const b = createBuilder();
  const pad = hazard(b, {
    kind: 'bouncePad',
    min: at(0, 0, 0), max: at(1.2, 0.1, 1.2),
    dir: at(0, 1, 0), power: 9, periodTicks: 0, activeTicks: 0,
  });
  assert.equal(pad.kind, 'bouncePad');
  assert.equal(pad.id, 1);
  assert.deepEqual(pad.dir, at(0, 1, 0));
  assert.equal(pad.power, 9);
  assert.equal(pad.periodTicks, 0);
  assert.equal(pad.activeTicks, 0);
  assert.deepEqual(validate('HazardDef', pad), []);

  const lava = hazard(b, {
    kind: 'lava',
    min: at(-2, -3, -2), max: at(2, -1, 2),
    dir: at(0, 0, 0), power: 1, periodTicks: 0, activeTicks: 0,
  });
  assert.equal(lava.id, 2);
  assert.deepEqual(lava.dir, at(0, 0, 0));
  assert.equal(lava.power, 1);
  assert.deepEqual(validate('HazardDef', lava), []);

  const tide = hazard(b, {
    kind: 'tide',
    min: at(-1, 0, -4), max: at(1, 1, 4),
    dir: at(3, 0, 4), power: 2, periodTicks: 1200, activeTicks: 360,
  });
  assert.equal(tide.id, 3);
  assert.ok(Math.abs(tide.dir.x - 0.6) < 1e-9);
  assert.equal(tide.dir.y, 0);
  assert.ok(Math.abs(tide.dir.z - 0.8) < 1e-9);
  assert.equal(tide.periodTicks, 1200);
  assert.equal(tide.activeTicks, 360);
  assert.deepEqual(validate('HazardDef', tide), []);

  const gust = hazard(b, {
    kind: 'gust',
    min: at(1, 0, 1), max: at(3, 2, 3),
    dir: at(0, 0, -2), power: 4, periodTicks: 480, activeTicks: 90,
  });
  assert.equal(gust.id, 4);
  assert.deepEqual(gust.dir, at(0, 0, -1));
  assert.equal(gust.power, 4);
  assert.equal(gust.periodTicks, 480);
  assert.equal(gust.activeTicks, 90);
  assert.deepEqual(validate('HazardDef', gust), []);

  const defaults = hazard(b, {
    kind: 'gust', min: at(0, 0, 0), max: at(1, 1, 1), dir: at(0, 0, 1),
  });
  assert.equal(defaults.power, 2);
  assert.equal(defaults.periodTicks, 0);
  assert.equal(defaults.activeTicks, 0);
  assert.equal(b.hazards.length, 5);
});

test('hazard refuses bad kinds, boxes, directions, timing and power', () => {
  const b = createBuilder();
  const base = {
    kind: 'gust', min: at(0, 0, 0), max: at(1, 1, 1),
    dir: at(1, 0, 0), power: 2, periodTicks: 10, activeTicks: 5,
  };

  expectThrow(() => hazard(b, null), /expected/);
  expectThrow(() => hazard(b, { ...base, kind: 'conveyor' }), /kind/);
  expectThrow(() => hazard(b, { ...base, kind: 'bomb' }), /kind/);
  expectThrow(() => hazard(b, { ...base, min: at(1, 0, 0), max: at(0, 1, 1) }), /min\.x/);
  expectThrow(() => hazard(b, { ...base, min: at(0, 1, 0), max: at(1, 1, 1) }), /min\.y/);
  expectThrow(() => hazard(b, { ...base, dir: at(0, 'up', 0) }), /finite/);
  expectThrow(() => hazard(b, { ...base, dir: { x: 0, z: 0 } }), /hazard\.dir/);
  expectThrow(() => hazard(b, { ...base, power: 0 }), /power/);
  expectThrow(() => hazard(b, { ...base, power: Infinity }), /power/);
  expectThrow(() => hazard(b, { ...base, periodTicks: -1 }), /periodTicks/);
  expectThrow(() => hazard(b, { ...base, periodTicks: 1.5 }), /periodTicks/);
  expectThrow(() => hazard(b, { ...base, activeTicks: -1 }), /activeTicks/);
  expectThrow(() => hazard(b, { ...base, activeTicks: 11 }), /activeTicks/);
  assert.equal(b.hazards.length, 0);
});

test('hazard refuses id overflow and mirrors like other hazards', () => {
  const b = createBuilder();
  const pad = hazard(b, {
    kind: 'bouncePad',
    min: at(1, 0, 1), max: at(2.2, 0.1, 2.2),
    dir: at(0, 1, 0), power: 9,
  });
  const xMirror = mirror(b, pad, 'x');
  assert.deepEqual(xMirror.dir, at(0, 1, 0));
  assert.deepEqual(xMirror.min, at(-2.2, 0, 1));
  assert.deepEqual(xMirror.max, at(-1, 0.1, 2.2));
  const gust = hazard(b, {
    kind: 'gust',
    min: at(2, 0, 2), max: at(4, 2, 4),
    dir: at(1, 0, 0), power: 4,
  });
  assert.deepEqual(mirror(b, gust, 'point').dir, at(-1, 0, 0));

  const overflow = createBuilder();
  overflow.nextId.hazards = MAX_ARENA_ID;
  hazard(overflow, { kind: 'lava', min: at(0, -1, 0), max: at(1, 0, 1), dir: at(0, 0, 0) });
  expectThrow(
    () => hazard(overflow, { kind: 'lava', min: at(0, -1, 0), max: at(1, 0, 1), dir: at(0, 0, 0) }),
    /id overflow/,
  );
});
