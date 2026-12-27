// OPUS PACK (B1). Protected: report a bug here, do not edit.
import test from 'node:test';
import assert from 'node:assert/strict';
import { PLAYER, deepFreeze } from '../../../src/contracts/constants.js';
import { len2 } from '../../../src/contracts/dmath.js';
import { groundHeightAt, hashState, validate } from '../../../src/contracts/types.js';
import { LINK, createNav, walkTicks } from '../../../src/ai/nav.js';
import { createWorld } from '../../../src/sim/collision.js';
import {
  at, bodyAt, cellOn, flatArena, floodCells, layeredArena, propBlockers, seeded, setStage, skewArena, solid, stateOf,
  stepBody,
} from '../helpers/nav-fixtures.js';

const ARENA = deepFreeze(layeredArena());
const SKEW = deepFreeze(skewArena());
const GRID = ['x', 'y', 'z', 'open', 'rim', 'to', 'len', 'cost', 'kind'];
const sameGrid = (a, b) => GRID.every((key) => a[key].length === b[key].length && a[key].every((v, i) => v === b[key][i]));

/** Breaks a bit of everything. */
function damage(state) {
  setStage(state, 6, 'gone');
  setStage(state, 10, 'toppled', '+x');
  setStage(state, 11, 'gone');
  setStage(state, 12, 'toppled', '-z');
  setStage(state, 13, 'toppled', '-x');
  state.crates.forEach((c, i) => { if (i % 2) { c.alive = false; c.hp = 0; } });
  state.props[0].status = 'spent';
  return state;
}

const linkTo = (nav, a, b) => { for (let s = a * 8; s < a * 8 + 8; s++) if (nav.to[s] === b) return s; return -1; };

test('the test arena and its damaged state are valid', () => {
  assert.deepEqual(validate('ArenaDef', ARENA), []);
  assert.deepEqual(validate('ArenaDef', SKEW), []);
  assert.deepEqual(validate('SimState', damage(stateOf(ARENA))), []);
});

test('under and over a bridge are different cells, joined only by the ramps or a drop', () => {
  const nav = createNav(ARENA);
  const under = cellOn(nav, -12, 0, -2);
  const over = cellOn(nav, -12, 3, -2);
  assert.ok(under >= 0 && over >= 0 && under !== over);
  const walkable = floodCells(nav, under, [LINK.WALK]);
  assert.ok(walkable.has(over), 'the ramps lead up');
  for (let slot = under * 8; slot < under * 8 + 8; slot++) assert.ok(nav.to[slot] < 0 || nav.y[nav.to[slot]] === 0);
  for (let slot = over * 8; slot < over * 8 + 8; slot++) assert.ok(nav.to[slot] < 0 || nav.y[nav.to[slot]] === 3);
});

test('all spawns reach each other on foot, whole and damaged', () => {
  for (const state of [stateOf(ARENA), damage(stateOf(ARENA))]) {
    const nav = createNav(ARENA);
    nav.sync(state);
    const spawns = [...ARENA.spawns, ...ARENA.rivalSpawns].map(nav.cellAt);
    for (const a of spawns) {
      const reached = floodCells(nav, a, [LINK.WALK]);
      assert.ok(spawns.every((b) => b >= 0 && reached.has(b)));
    }
  }
});

for (const [label, arena, state, least] of [
  ['whole', ARENA, stateOf(ARENA), 25000], ['damaged', ARENA, damage(stateOf(ARENA)), 25000],
  ['off-lattice', SKEW, stateOf(SKEW), 4000],
]) {
  test(`the sim's own moveBody can follow every link of the ${label} arena`, () => {
    const nav = createNav(arena);
    nav.sync(state);
    const world = createWorld(arena);
    const blockers = propBlockers(state);
    let links = 0;
    for (let slot = 0; slot < nav.to.length; slot++) {
      const b = nav.to[slot];
      if (b < 0) continue;
      const a = slot >> 3;
      links += 1;
      const body = bodyAt({ x: nav.x[a], y: nav.y[a], z: nav.z[a] });
      let arrived = false;
      for (let t = 0; t < 70 && !arrived; t++) {
        const dx = nav.x[b] - body.pos.x;
        const dz = nav.z[b] - body.pos.z;
        const away = len2(dx, dz);
        const ease = away > 1e-6 ? Math.min(1, away / 0.3) / away : 0;
        stepBody(world, state, body, dx * ease, dz * ease, PLAYER.speed, blockers);
        arrived = body.grounded && Math.abs(body.pos.y - nav.y[b]) < 0.1 && len2(nav.x[b] - body.pos.x, nav.z[b] - body.pos.z) < 0.1;
      }
      assert.ok(arrived, `link from ${nav.x[a]}, ${nav.y[a]}, ${nav.z[a]} to ${nav.x[b]}, ${nav.y[b]}, ${nav.z[b]}`);
    }
    assert.ok(links > least, `${links} links`);
  });
}

test('syncing step by step gives exactly the grid a fresh start gives', () => {
  const rnd = seeded(7);
  const state = stateOf(ARENA);
  const nav = createNav(ARENA);
  const pick = (list) => list[Math.floor(rnd() * list.length)];
  for (let round = 0; round < 10; round++) {
    const crate = pick(state.crates);
    crate.alive = !crate.alive;
    const s = pick(state.solids);
    const canTopple = ARENA.solids.find((d) => d.id === s.id).toppleable;
    const stage = pick(['intact', 'gone', 'warning', canTopple ? 'toppled' : 'cracked']);
    setStage(state, s.id, stage, stage === 'toppled' ? pick(['+x', '-x', '+z', '-z']) : null);
    nav.sync(state);
    const fresh = createNav(ARENA);
    fresh.sync(state);
    assert.ok(sameGrid(nav, fresh), `round ${round}`);
  }
});

test('off the lattice, one change at a time still gives the grid a fresh start gives', () => {
  const state = stateOf(SKEW);
  const nav = createNav(SKEW);
  const check = (label) => {
    nav.sync(state);
    const fresh = createNav(SKEW);
    fresh.sync(state);
    assert.ok(sameGrid(nav, fresh), label);
  };
  for (const crate of state.crates) for (const alive of [false, true]) { crate.alive = alive; check(`crate ${crate.id} ${alive}`); }
  for (const id of [7, 8]) for (const dir of ['+x', '-z']) { setStage(state, id, 'toppled', dir); check(`pillar ${id} ${dir}`); }
  const risky = () => nav.kind.filter((k, slot) => k === LINK.RISKY_DROP && nav.y[slot >> 3] === 1.5).length;
  const before = risky();
  setStage(state, 3, 'gone');
  check('wall gone');
  assert.ok(risky() > before, 'drops off the terrace were stopped by that wall');
});

test('one grid can follow two different matches, and going back to the start restores it', () => {
  const nav = createNav(ARENA);
  const whole = createNav(ARENA);
  const broken = createNav(ARENA);
  broken.sync(damage(stateOf(ARENA)));
  for (let i = 0; i < 2; i++) {
    nav.sync(stateOf(ARENA));
    assert.ok(sameGrid(nav, whole));
    nav.sync(damage(stateOf(ARENA)));
    assert.ok(sameGrid(nav, broken));
  }
  nav.sync(null);
  assert.ok(sameGrid(nav, whole));
});

test('sync reports changes, costs no version when nothing changed, and only reads the state', () => {
  const nav = createNav(ARENA);
  const state = deepFreeze(damage(stateOf(ARENA)));
  const before = hashState(state);
  assert.equal(nav.sync(stateOf(ARENA)), false, 'a new state is the pristine arena');
  const { version } = nav;
  assert.equal(nav.sync(state), true);
  assert.ok(nav.version > version);
  const now = nav.version;
  assert.equal(nav.sync(state), false);
  assert.equal(nav.sync(structuredClone(state)), false, 'equal content is enough');
  const warned = structuredClone(state);
  setStage(warned, 15, 'warning');
  assert.equal(nav.sync(warned), false, 'a warned ledge still stands');
  assert.equal(nav.version, now);
  assert.equal(hashState(state), before);
});

test('cells open and close as things break', () => {
  const nav = createNav(ARENA);
  const state = stateOf(ARENA);
  assert.equal(cellOn(nav, 0, 0, -8), -1, 'inside a crate');
  assert.ok(cellOn(nav, 0, 1, -8) >= 0, 'on top of it');
  state.crates[0].alive = false;
  nav.sync(state);
  assert.ok(cellOn(nav, 0, 0, -8) >= 0);
  assert.equal(cellOn(nav, 0, 1, -8), -1);

  setStage(state, 6, 'gone');
  setStage(state, 10, 'toppled', '+x');
  nav.sync(state);
  assert.equal(cellOn(nav, -12, 3, -2), -1, 'the deck is gone');
  assert.ok(cellOn(nav, -12, 0, -2) >= 0);
  assert.ok(cellOn(nav, -4, 0, -4) >= 0, 'where the pillar stood');
  const lying = cellOn(nav, -2.5, 0.6, -4);
  assert.ok(lying >= 0, 'its top can be stood on');
  assert.equal(cellOn(nav, -2.5, 0, -4), -1);
  assert.ok(!floodCells(nav, cellOn(nav, 0, 0, 0)).has(lying), 'but 0.6 m is too high to step up');

  assert.equal(cellOn(nav, -3, 0, -10), -1, 'a barrel blocks');
  state.props[0].status = 'spent';
  nav.sync(state);
  assert.ok(cellOn(nav, -3, 0, -10) >= 0);
  assert.ok(cellOn(nav, 12, 0, 3) >= 0, 'a mine never does');
});

test('voids and lava have no cells, and their edges are rims that cost extra', () => {
  const nav = createNav(ARENA);
  for (const [x, z] of [[4, 9], [-2.5, 12.5], [-4.2, 12]]) assert.equal(cellOn(nav, x, 0, z), -1);
  for (const [x, z] of [[1.8, 10], [-4.5, 12.5], [-15.8, 0]]) assert.equal(nav.rim[nav.cellAt(at(x, 0, z))], 1, `${x}, ${z}`);
  assert.equal(nav.rim[cellOn(nav, 0, 0, 0)], 0);
  const rim = nav.cellAt(at(1.8, 0, 10));
  assert.ok(nav.x[rim] <= 1.9, 'it keeps off the very edge');
  const into = linkTo(nav, cellOn(nav, 1.5, 0, 10), rim);
  assert.ok(Math.abs(nav.len[into] - (nav.x[rim] - 1.5)) < 1e-9);
  assert.ok(nav.cost[into] > nav.len[into]);
});

test('drops are one-way, take time, and are marked risky where a run-up would overshoot into a void', () => {
  const terrace = createNav(flatArena(10, {
    solids: [solid(1, 'floor', [-10, -1, -10], [10, 0, 10]), solid(2, 'floor', [-2, 0, -10], [2, 1.5, 7.5])],
  }));
  const [edge, floor] = [terrace.cellAt(at(1.8, 1.5, 0)), terrace.cellAt(at(2.5, 0, 0))];
  const drop = linkTo(terrace, edge, floor);
  assert.equal(terrace.kind[drop], LINK.DROP);
  assert.equal(linkTo(terrace, floor, edge), -1);
  const ticks = walkTicks(terrace.len[drop]);
  assert.ok(ticks >= 22 + 6 && ticks < 45, `${ticks} ticks for a fall of 1.5 m`);
  const south = linkTo(terrace, terrace.cellAt(at(0, 1.5, 7.3)), terrace.cellAt(at(0, 0, 8)));
  assert.equal(terrace.kind[south], LINK.RISKY_DROP, 'only 2.5 m of floor below');
  assert.ok(terrace.cost[south] > terrace.cost[drop] + 10);

  const fenced = createNav(flatArena(10, {
    solids: [
      solid(1, 'floor', [-10, -1, -10], [10, 0, 10]), solid(2, 'floor', [-2, 0, -10], [2, 1.5, 7.5]),
      solid(3, 'wall', [-10, 0, 9.5], [10, 3, 10]),
    ],
  }));
  assert.equal(fenced.kind[linkTo(fenced, fenced.cellAt(at(0, 1.5, 7.3)), fenced.cellAt(at(0, 0, 8)))], LINK.DROP);
});

test('the side and the high end of a ramp are walls', () => {
  const nav = createNav(ARENA);
  const beside = nav.cellAt(at(-11.5, 0, -11));
  assert.equal(nav.y[beside], 0);
  for (let slot = beside * 8; slot < beside * 8 + 8; slot++) assert.ok(nav.to[slot] < 0 || nav.y[nav.to[slot]] < PLAYER.stepHeight);
  assert.equal(cellOn(nav, -13, 0, -11), -1, 'inside the wedge');
});

test('a straight gap of 0.9 m is found wherever it lies on the lattice', () => {
  for (let k = 0; k < 10; k++) {
    const left = -0.7 + k * 0.05;
    const nav = createNav(flatArena(4, {
      solids: [
        solid(1, 'floor', [-4, -1, -4], [4, 0, 4]), solid(2, 'wall', [-4, 0, -1], [left, 2, 1]),
        solid(3, 'wall', [left + 0.9, 0, -1], [4, 2, 1]),
      ],
    }));
    assert.ok(floodCells(nav, cellOn(nav, 0, 0, -3)).has(cellOn(nav, 0, 0, 3)), `gap from ${left}`);
  }
});

test('cellAt finds the right layer and the right side of a wall', () => {
  const nav = createNav(ARENA);
  const heightAt = (x, y, z) => nav.y[nav.cellAt(at(x, y, z))];
  assert.equal(heightAt(-12.2, 3, -2.1), 3);
  assert.equal(heightAt(-12.2, 0, -2.1), 0);
  assert.equal(heightAt(-12.2, 5, -2.1), 3, 'falling onto the deck');
  assert.equal(heightAt(-12.2, 2, -2.1), 0, 'falling past it');
  assert.equal(heightAt(4, 0.2, 9.3), 0, 'over the void, the nearest ground');
  assert.equal(nav.cellAt(at(60, 0, 60)), -1);
  assert.ok(nav.z[nav.cellAt(at(-2, 0, -12.35))] > -12.7);
  assert.ok(nav.z[nav.cellAt(at(-2, 0, -13.35))] < -13);
  const rnd = seeded(3);
  for (let i = 0; i < 400; i++) {
    const cell = Math.floor(rnd() * nav.count);
    if (!nav.open[cell]) continue;
    assert.equal(nav.cellAt(at(nav.x[cell], nav.y[cell], nav.z[cell])), cell);
  }
});

test('groundAt is the contract query', () => {
  const nav = createNav(ARENA);
  const rnd = seeded(11);
  for (const state of [stateOf(ARENA), damage(stateOf(ARENA))]) {
    nav.sync(state);
    for (let i = 0; i < 1500; i++) {
      const [x, y, z] = [rnd() * 34 - 17, rnd() * 6 - 0.5, rnd() * 34 - 17];
      assert.equal(nav.groundAt(x, z, y), groundHeightAt(ARENA, state, x, z, y));
    }
  }
});
