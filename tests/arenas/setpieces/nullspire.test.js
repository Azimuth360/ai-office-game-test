import test from 'node:test';
import assert from 'node:assert/strict';
import { nullspire } from '../../../src/arenas/nullspire.js';
import {
  addBomb, assertFairAfterDeckLossAndOneFall, assertPropsClearOfSpawns, at, boxesOverlap, isGone,
  liveBox, makeSim, neutralFrames, pillarAt, runTicks, runUntil,
} from './helpers.js';

const MINE_BOMB = at(15.5, 3, 2.0);
const WALL_BOMB = at(15.9, 3, 5.7);
const WALL_CRATE = at(13.5, 3, 8.6);
const WALL_PILLAR = at(14.7, 3, 6.8);

test('nullspire set piece 7: Tier 1 lights the rim mine and drops the walkway on both sides', () => {
  for (const spot of [MINE_BOMB, at(-MINE_BOMB.x, MINE_BOMB.y, -MINE_BOMB.z)]) {
    const side = spot.x > 0 ? 1 : -1;
    const deck = nullspire.solids.find((solid) => solid.kind === 'crumble'
      && Math.sign(solid.min.x) === side);
    const mine = nullspire.props.find((prop) => prop.kind === 'mine' && Math.sign(prop.pos.x) === side);
    assert.ok(deck && mine, 'the side walkway and mine exist');

    const { sim, state } = makeSim(nullspire);
    addBomb(state, spot, 1);
    const result = runUntil(sim, (current) => isGone(current, deck.id), 280);
    assert.equal(result.stopped, true, `the ${side > 0 ? 'east' : 'west'} walkway collapses`);
    const blasts = result.events.filter((event) => event.type === 'blast');
    assert.equal(blasts.length, 2, 'the bomb and the one mine blast');
    assert.equal(new Set(blasts.map((blast) => blast.chainId)).size, 1, 'both blasts share a chainId');
    assert.ok(
      result.events.some((event) => event.type === 'prop_detonated' && event.propId === mine.id),
      `mine ${mine.id} detonates`,
    );
    assert.equal(state.props.find((prop) => prop.id === mine.id).status, 'spent');

    const bareArena = { ...nullspire, props: [] };
    const bare = makeSim(bareArena);
    addBomb(bare.state, spot, 1);
    const bareEvents = runTicks(bare.sim, 280);
    assert.equal(isGone(bare.state, deck.id), false, 'the same Tier 1 bomb alone leaves the walkway');
    assert.equal(bareEvents.some((event) => event.type === 'bridge_warned'), false);
  }
});

test('nullspire set piece 8: a rim pillar shields the remote crate on both sides', () => {
  for (const side of [1, -1]) {
    const spot = at(side * WALL_BOMB.x, WALL_BOMB.y, side * WALL_BOMB.z);
    const crateSpot = at(side * WALL_CRATE.x, WALL_CRATE.y, side * WALL_CRATE.z);
    const pillarSpot = at(side * WALL_PILLAR.x, WALL_PILLAR.y, side * WALL_PILLAR.z);
    const pillar = pillarAt(nullspire, pillarSpot.x, pillarSpot.z);
    assert.ok(pillar, `rim pillar at ${pillarSpot.x},${pillarSpot.z}`);
    const crate = nullspire.crates.find((entry) => Math.abs(entry.pos.x - crateSpot.x) < 1e-9
      && Math.abs(entry.pos.y - crateSpot.y) < 1e-9
      && Math.abs(entry.pos.z - crateSpot.z) < 1e-9);
    assert.ok(crate, `crate at ${crateSpot.x},${crateSpot.z}`);
    if (side === 1) assert.equal(crate.loot, 'remote');
    const crateBox = {
      min: at(crate.pos.x - 0.5, crate.pos.y, crate.pos.z - 0.5),
      max: at(crate.pos.x + 0.5, crate.pos.y + 1, crate.pos.z + 0.5),
    };
    const { sim, state } = makeSim(nullspire);
    addBomb(state, spot, 2);
    sim.step(neutralFrames());
    const before = state.crates.find((entry) => entry.id === crate.id);
    assert.equal(before.alive, true, 'Tier 2 misses the crate');
    assert.equal(before.hp, crate.maxHp, 'Tier 2 misses the crate');

    addBomb(state, spot, 3);
    const rolled = runUntil(sim, (current) => {
      const solid = current.solids.find((entry) => entry.id === pillar.id);
      return solid !== undefined && solid.stage === 'toppled';
    }, 80);
    assert.equal(rolled.stopped, true, 'Tier 3 topples the rim pillar');
    assert.equal(state.crates.find((entry) => entry.id === crate.id).alive, true, 'Tier 3 misses the crate');
    const landed = liveBox(nullspire, state, pillar.id);
    assert.ok(landed, 'the rim pillar landed');
    assert.equal(boxesOverlap(landed, crateBox), false, 'the pillar does not land on the crate');

    addBomb(state, spot, 2);
    sim.step(neutralFrames());
    const after = state.crates.find((entry) => entry.id === crate.id);
    assert.equal(after.alive, false, 'Tier 2 breaks the crate once the pillar has fallen');
    assert.equal(after.hp, 0);
  }
});

test('nullspire set piece props keep their blasts clear of all eight spawns', () => {
  assertPropsClearOfSpawns(nullspire);
});

test('nullspire spawns still reach each other with decks gone and any one pillar fallen', () => {
  assertFairAfterDeckLossAndOneFall(nullspire);
});
