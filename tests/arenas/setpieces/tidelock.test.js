import test from 'node:test';
import assert from 'node:assert/strict';
import { tidelock } from '../../../src/arenas/tidelock.js';
import {
  addBomb, assertFairAfterDeckLossAndOneFall, assertPropsClearOfSpawns, at, boxesOverlap, isGone,
  liveBox, makeSim, neutralFrames, pillarAt, runTicks, runUntil,
} from './helpers.js';

const MINE_BOMB = at(-8.5, 0, -1.5);
const WALL_BOMB = at(12.1, 1.5, -1.0);
const WALL_CRATE = at(9.55, 1.5, -3.4);
const WALL_PILLAR = at(10.75, 1.5, -2.2);

/**
 * Builds a fresh sim for one side of the mine chain.
 * @param {{x: number, y: number, z: number}} spot bomb floor spot
 * @param {object} [arena] ArenaDef to use
 * @returns {{sim: object, state: object, deck: object, mine: object}}
 */
function mineRun(spot, arena = tidelock) {
  const { sim, state } = makeSim(arena);
  const side = spot.x < 0 ? -1 : 1;
  const deck = arena.solids.find((solid) => solid.kind === 'bridge'
    && solid.min.x === (side < 0 ? -9 : 5));
  const mine = arena.props.find((prop) => prop.kind === 'mine' && Math.sign(prop.pos.x) === side);
  addBomb(state, spot, 1);
  return { sim, state, deck, mine };
}

test('tidelock set piece 3: Tier 1 lights the mine and drops the bridge on both sides', () => {
  for (const spot of [MINE_BOMB, at(-MINE_BOMB.x, MINE_BOMB.y, MINE_BOMB.z)]) {
    const { sim, state, deck, mine } = mineRun(spot);
    const result = runUntil(sim, (current) => isGone(current, deck.id), 350);
    assert.equal(result.stopped, true, `bridge on the ${spot.x < 0 ? 'left' : 'right'} collapses`);
    const blasts = result.events.filter((event) => event.type === 'blast');
    assert.equal(blasts.length, 2, 'the bomb and the one line mine blast');
    assert.equal(new Set(blasts.map((blast) => blast.chainId)).size, 1, 'both blasts share a chainId');
    assert.ok(
      result.events.some((event) => event.type === 'prop_detonated' && event.propId === mine.id),
      `mine ${mine.id} detonates`,
    );
    assert.equal(state.props.find((prop) => prop.id === mine.id).status, 'spent');

    const bare = mineRun(spot, { ...tidelock, props: [] });
    const bareEvents = runTicks(bare.sim, 350);
    assert.equal(isGone(bare.state, bare.deck.id), false, 'the same Tier 1 bomb alone leaves the bridge');
    assert.equal(bareEvents.some((event) => event.type === 'bridge_warned'), false);
  }
});

test('tidelock set piece 4: a heavy pillar shields the remote crate in all four corners', () => {
  for (const mirrorX of [1, -1]) {
    for (const mirrorZ of [1, -1]) {
      const spot = at(mirrorX * WALL_BOMB.x, WALL_BOMB.y, mirrorZ * WALL_BOMB.z);
      const crateSpot = at(mirrorX * WALL_CRATE.x, WALL_CRATE.y, mirrorZ * WALL_CRATE.z);
      const pillarSpot = at(mirrorX * WALL_PILLAR.x, WALL_PILLAR.y, mirrorZ * WALL_PILLAR.z);
      const pillar = pillarAt(tidelock, pillarSpot.x, pillarSpot.z);
      assert.ok(pillar, `pillar at ${pillarSpot.x},${pillarSpot.z}`);
      const crate = tidelock.crates.find((entry) => Math.abs(entry.pos.x - crateSpot.x) < 1e-9
        && Math.abs(entry.pos.y - crateSpot.y) < 1e-9
        && Math.abs(entry.pos.z - crateSpot.z) < 1e-9);
      assert.ok(crate, `crate at ${crateSpot.x},${crateSpot.z}`);
      if (mirrorX === 1 && mirrorZ === 1) assert.equal(crate.loot, 'remote');
      const crateBox = {
        min: at(crate.pos.x - 0.5, crate.pos.y, crate.pos.z - 0.5),
        max: at(crate.pos.x + 0.5, crate.pos.y + 1, crate.pos.z + 0.5),
      };
      const { sim, state } = makeSim(tidelock);
      addBomb(state, spot, 2);
      sim.step(neutralFrames());
      assert.equal(state.crates.find((entry) => entry.id === crate.id).hp, crate.maxHp, 'Tier 2 misses the crate');
      assert.equal(state.crates.find((entry) => entry.id === crate.id).alive, true, 'Tier 2 misses the crate');

      addBomb(state, spot, 3);
      const rolled = runUntil(sim, (current) => {
        const solid = current.solids.find((entry) => entry.id === pillar.id);
        return solid !== undefined && solid.stage === 'toppled';
      }, 80);
      assert.equal(rolled.stopped, true, 'Tier 3 topples the pillar');
      assert.equal(state.crates.find((entry) => entry.id === crate.id).alive, true, 'Tier 3 misses the crate');
      const landed = liveBox(tidelock, state, pillar.id);
      assert.ok(landed, 'the pillar landed');
      assert.equal(boxesOverlap(landed, crateBox), false, 'the pillar does not land on the crate');

      addBomb(state, spot, 2);
      sim.step(neutralFrames());
      const after = state.crates.find((entry) => entry.id === crate.id);
      assert.equal(after.alive, false, 'Tier 2 breaks the crate once the pillar has fallen');
      assert.equal(after.hp, 0);
    }
  }
});

test('tidelock set piece props keep their blasts clear of all eight spawns', () => {
  assertPropsClearOfSpawns(tidelock);
});

test('tidelock spawns still reach each other with decks gone and any one pillar fallen', () => {
  assertFairAfterDeckLossAndOneFall(tidelock);
});
