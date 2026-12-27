import test from 'node:test';
import assert from 'node:assert/strict';
import { BOT_SOURCES, SAFE, createDanger, mapsFor } from '../../../src/ai/danger.js';
import { createNav } from '../../../src/ai/nav.js';
import {
  addBomb, at, cellOn, flatArena, layeredArena, setStage, stateOf,
} from '../helpers/nav-fixtures.js';

const LAYERED = layeredArena();

function mapOf(arena, state) {
  const { nav, danger } = mapsFor(arena, BOT_SOURCES);
  danger.update(state);
  const on = (x, z, y = 0) => {
    const cell = cellOn(nav, x, y, z);
    assert.ok(cell >= 0, `no open cell at ${x}, ${y}, ${z}`);
    return danger.at(cell);
  };
  return { nav, danger, on };
}

test('props are charges: armed barrels wait, primed ones count down, spent ones are quiet', () => {
  const quiet = stateOf(LAYERED);
  quiet.tick = 10;
  assert.equal(mapOf(LAYERED, quiet).on(-6, -10), SAFE, 'an armed barrel is quiet on its own');

  const lit = stateOf(LAYERED);
  lit.tick = 10;
  addBomb(lit, at(-3, 0.32, -8.5), { fuseTicks: 60 });
  const { danger, on } = mapOf(LAYERED, lit);
  assert.equal(on(-6, -10), 65, 'the blast lights the barrel and it primes for five ticks');
  assert.equal(danger.blasts().find((b) => b.id === 1).tick, lit.tick + 65);

  const primed = stateOf(LAYERED);
  primed.tick = 10;
  Object.assign(primed.props[0], { status: 'primed', ticks: 20 });
  assert.equal(mapOf(LAYERED, primed).on(-6, -10), 20, 'a primed barrel uses its own countdown');
  primed.props[0].ticks = 0;
  assert.equal(mapOf(LAYERED, primed).on(-6, -10), 1, 'a primed barrel at zero goes off next tick');

  const spent = stateOf(LAYERED);
  spent.tick = 10;
  spent.props[0].status = 'spent';
  assert.equal(mapOf(LAYERED, spent).on(-6, -10), SAFE, 'a spent barrel is gone');
});

test('an armed mine is a place to keep off, and a warned deck is deadly from its top at its tick', () => {
  const mine = stateOf(LAYERED);
  mine.tick = 10;
  const mineMap = mapOf(LAYERED, mine);
  assert.equal(mineMap.on(12, 3), 0, 'the mine is deadly now');
  assert.equal(mineMap.on(13, 3), 0, 'and one metre beside it');
  assert.equal(mineMap.on(12, 5), SAFE, 'but not outside its trigger radius');

  const warned = stateOf(LAYERED);
  warned.tick = 10;
  setStage(warned, 6, 'warning');
  warned.solids.find((s) => s.id === 6).ticks = 70;
  const deck = mapOf(LAYERED, warned);
  assert.equal(deck.on(-12, -2, 3), 70, 'the deck top is deadly at its collapse tick');
  assert.equal(deck.on(-12, -2, 0), SAFE, 'the floor below the warned deck stays safe');
  assert.equal(deck.on(-12, -8, 3), SAFE, 'the north bridgehead stays safe');
  assert.equal(deck.on(-12, 4, 3), SAFE, 'the south bridgehead stays safe');

  // A warned pillar is not a deck.
  warned.solids.find((s) => s.id === 10).stage = 'warning';
  warned.solids.find((s) => s.id === 10).ticks = 30;
  assert.equal(mapOf(LAYERED, warned).on(-12, 4, 3), SAFE, 'a pillar warning paints nothing');
});

test('a stationary mine zone repaints nothing when only the state tick advances', () => {
  const arena = flatArena(12, { props: [{ id: 1, kind: 'mine', pos: at(0, 0, 0) }] });
  const state = stateOf(arena);
  const nav = createNav(arena);
  let scans = 0;
  const { forEachNear } = nav;
  nav.forEachNear = (...args) => { scans += 1; forEachNear(...args); };
  const danger = createDanger(nav, BOT_SOURCES).update(state);
  assert.ok(scans > 0);
  assert.equal(danger.at(cellOn(nav, 0, 0, 0)), 0);
  scans = 0;
  state.tick += 1;
  danger.update(state);
  assert.equal(scans, 0, 'the mine zone tick stays at zero');
  assert.equal(danger.at(cellOn(nav, 0, 0, 0)), 0);
});
