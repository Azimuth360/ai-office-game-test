import test from 'node:test';
import assert from 'node:assert/strict';
import { cinderkettle } from '../../../src/arenas/cinderkettle.js';
import {
  addBomb, assertFairAfterDeckLossAndOneFall, assertPropsClearOfSpawns, at, boxesOverlap, isGone,
  liveBox, makeSim, neutralFrames, pillarAt, runTicks, runUntil,
} from './helpers.js';

const BARREL_BOMB = at(12.5, 0, 0);
const WALL_BOMB = at(9.5, 1.5, -7.0);
const WALL_CRATE = at(11.5, 1.5, -9.2);
const WALL_PILLAR = at(9.5, 1.5, -8.0);

test('cinderkettle set piece 5: Tier 1 chains each barrel pair into the low bridge', () => {
  const deck = cinderkettle.solids.find((solid) => solid.kind === 'bridge' && solid.max.y === 0);
  assert.ok(deck, 'the low bridge exists');
  for (const spot of [BARREL_BOMB, at(-BARREL_BOMB.x, BARREL_BOMB.y, BARREL_BOMB.z)]) {
    const side = spot.x > 0 ? 1 : -1;
    const line = cinderkettle.props.filter((prop) => Math.sign(prop.pos.x) === side);
    const other = cinderkettle.props.filter((prop) => Math.sign(prop.pos.x) !== side);
    assert.equal(line.length, 2, 'two barrels on this side');

    const { sim, state } = makeSim(cinderkettle);
    addBomb(state, spot, 1);
    const result = runUntil(sim, (current) => isGone(current, deck.id), 300);
    assert.equal(result.stopped, true, `the bridge collapses from the ${side > 0 ? 'east' : 'west'} line`);
    const blasts = result.events.filter((event) => event.type === 'blast');
    assert.equal(blasts.length, 3, 'the bomb and the two line barrels blast');
    assert.equal(new Set(blasts.map((blast) => blast.chainId)).size, 1, 'every blast shares one chainId');
    for (const prop of line) {
      assert.ok(
        result.events.some((event) => event.type === 'prop_detonated' && event.propId === prop.id),
        `barrel ${prop.id} detonates`,
      );
      assert.equal(state.props.find((entry) => entry.id === prop.id).status, 'spent');
    }
    for (const prop of other) {
      assert.equal(state.props.find((entry) => entry.id === prop.id).status, 'armed');
    }

    const bareArena = { ...cinderkettle, props: [] };
    const bare = makeSim(bareArena);
    addBomb(bare.state, spot, 1);
    const bareEvents = runTicks(bare.sim, 300);
    assert.equal(isGone(bare.state, deck.id), false, 'the same Tier 1 bomb alone leaves the bridge');
    assert.equal(bareEvents.some((event) => event.type === 'bridge_warned'), false);
  }
});

test('cinderkettle set piece 6: a bulkhead shields the remote crate in all four corners', () => {
  for (const mirrorX of [1, -1]) {
    for (const mirrorZ of [1, -1]) {
      const spot = at(mirrorX * WALL_BOMB.x, WALL_BOMB.y, mirrorZ * WALL_BOMB.z);
      const crateSpot = at(mirrorX * WALL_CRATE.x, WALL_CRATE.y, mirrorZ * WALL_CRATE.z);
      const pillarSpot = at(mirrorX * WALL_PILLAR.x, WALL_PILLAR.y, mirrorZ * WALL_PILLAR.z);
      const pillar = pillarAt(cinderkettle, pillarSpot.x, pillarSpot.z);
      assert.ok(pillar, `bulkhead at ${pillarSpot.x},${pillarSpot.z}`);
      const crate = cinderkettle.crates.find((entry) => Math.abs(entry.pos.x - crateSpot.x) < 1e-9
        && Math.abs(entry.pos.y - crateSpot.y) < 1e-9
        && Math.abs(entry.pos.z - crateSpot.z) < 1e-9);
      assert.ok(crate, `crate at ${crateSpot.x},${crateSpot.z}`);
      if (mirrorX === 1 && mirrorZ === 1) assert.equal(crate.loot, 'remote');
      const crateBox = {
        min: at(crate.pos.x - 0.5, crate.pos.y, crate.pos.z - 0.5),
        max: at(crate.pos.x + 0.5, crate.pos.y + 1, crate.pos.z + 0.5),
      };
      const { sim, state } = makeSim(cinderkettle);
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
      assert.equal(rolled.stopped, true, 'Tier 3 topples the bulkhead');
      assert.equal(state.crates.find((entry) => entry.id === crate.id).alive, true, 'Tier 3 misses the crate');
      const landed = liveBox(cinderkettle, state, pillar.id);
      assert.ok(landed, 'the bulkhead landed');
      assert.equal(boxesOverlap(landed, crateBox), false, 'the bulkhead does not land on the crate');

      addBomb(state, spot, 2);
      sim.step(neutralFrames());
      const after = state.crates.find((entry) => entry.id === crate.id);
      assert.equal(after.alive, false, 'Tier 2 breaks the crate once the bulkhead has fallen');
      assert.equal(after.hp, 0);
    }
  }
});

test('cinderkettle set piece props keep their blasts clear of all eight spawns', () => {
  assertPropsClearOfSpawns(cinderkettle);
});

test('cinderkettle spawns still reach each other with decks gone and any one bulkhead fallen', () => {
  assertFairAfterDeckLossAndOneFall(cinderkettle);
});
