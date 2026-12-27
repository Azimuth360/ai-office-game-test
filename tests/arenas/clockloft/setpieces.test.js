import test from 'node:test';
import assert from 'node:assert/strict';
import { BOMB, PROPS } from '../../../src/contracts/constants.js';
import { len2 } from '../../../src/contracts/dmath.js';
import { clockloft } from '../../../src/arenas/clockloft.js';
import {
  addBomb, assertFairAfterDeckLossAndOneFall, assertPropsClearOfSpawns, at, boxesOverlap, isGone,
  liveBox, makeSim, neutralFrames, pillarAt, runTicks, runUntil,
} from '../setpieces/helpers.js';

const CRYSTAL_BOMB = at(7, 0, 2.2);
const BRIDGE_BOMB = at(11, 0, 0);
const WALL_BOMB = at(9.3, 0, 12.2);
const WALL_CRATE = at(11.85, 0, 9.8);
const WALL_PILLAR = at(10.65, 0, 11);

test('clockloft set piece 1: Tier 1 beside one crystal chains both crystals on both sides', () => {
  for (const side of [1, -1]) {
    const spot = at(side * CRYSTAL_BOMB.x, CRYSTAL_BOMB.y, CRYSTAL_BOMB.z);
    const crystals = clockloft.props.filter(
      (entry) => entry.kind === 'crystal' && Math.sign(entry.pos.x) === side,
    );
    assert.equal(crystals.length, 2, `two crystals on side ${side}`);

    const distanceTo = (crystal) => {
      const centreY = crystal.pos.y + PROPS.crystal.height / 2;
      const bombY = spot.y + BOMB.radius[0];
      return len2(
        len2(crystal.pos.x - spot.x, crystal.pos.z - spot.z),
        centreY - bombY,
      );
    };
    const ordered = [...crystals].sort((a, b) => distanceTo(a) - distanceTo(b));
    assert.ok(distanceTo(ordered[0]) <= PROPS.crystal.blastRadius + 1e-9, 'bomb reaches the near crystal');
    assert.ok(distanceTo(ordered[1]) > PROPS.crystal.blastRadius + 1e-9, 'bomb misses the far crystal');

    const { sim, state } = makeSim(clockloft);
    addBomb(state, spot, 1);
    const result = runUntil(sim, (current) => crystals.every(
      (crystal) => current.props.find((entry) => entry.id === crystal.id).status === 'spent',
    ), 200);
    assert.equal(result.stopped, true, `both crystals on side ${side} detonate`);
    const blasts = result.events.filter((event) => event.type === 'blast');
    assert.equal(blasts.length, 3, 'the bomb and the two crystal blasts');
    assert.equal(new Set(blasts.map((blast) => blast.chainId)).size, 1, 'all blasts share one chainId');
    for (const crystal of crystals) {
      assert.ok(
        result.events.some((event) => event.type === 'prop_detonated' && event.propId === crystal.id),
        `crystal ${crystal.id} detonates`,
      );
      assert.equal(state.props.find((entry) => entry.id === crystal.id).status, 'spent');
    }
  }
});

test('clockloft set piece 2: Tier 1 leaves each bridge, Tier 2 drops it and the player lands alive', () => {
  const bridges = clockloft.solids.filter((solid) => solid.kind === 'bridge');
  for (const side of [1, -1]) {
    const deck = bridges.find((solid) => Math.sign((solid.min.x + solid.max.x) / 2) === side);
    assert.ok(deck, `bridge on side ${side}`);
    const spot = at(side * BRIDGE_BOMB.x, BRIDGE_BOMB.y, BRIDGE_BOMB.z);

    const alone = makeSim(clockloft);
    addBomb(alone.state, spot, 1);
    const aloneEvents = runTicks(alone.sim, 250);
    assert.equal(isGone(alone.state, deck.id), false, 'Tier 1 leaves the bridge standing');
    assert.equal(
      aloneEvents.some((event) => event.type === 'bridge_warned'), false,
      'Tier 1 does not warn the bridge',
    );

    const { sim, state } = makeSim(clockloft);
    const player = state.players[0];
    player.pos = at(spot.x, 3, 0);
    player.vel = at(0, 0, 0);
    player.grounded = true;
    player.invulnTicks = 1000000;
    addBomb(state, spot, 2);
    const collapsed = runUntil(sim, (current) => isGone(current, deck.id), 350);
    assert.equal(collapsed.stopped, true, `Tier 2 brings the bridge on side ${side} down`);
    assert.equal(player.alive, true, 'the player is alive when the bridge goes');
    assert.ok(player.pos.y > 2.5, `the player is still on the deck level when it goes (y ${player.pos.y})`);
    assert.ok(
      player.pos.x >= deck.min.x - 1e-9 && player.pos.x <= deck.max.x + 1e-9
      && player.pos.z >= deck.min.z - 1e-9 && player.pos.z <= deck.max.z + 1e-9,
      'the player stands over the collapsing deck',
    );

    const landed = runUntil(sim, () => player.pos.y <= 0.05, 300);
    assert.equal(landed.stopped, true, 'the player falls to the nave floor');
    assert.equal(player.alive, true, 'the player lands alive');
    assert.ok(Math.abs(player.pos.y) <= 0.05, `landed on the nave floor at y ${player.pos.y}`);
    assert.ok(player.pos.x >= -16 && player.pos.x <= 16 && player.pos.z >= -16 && player.pos.z <= 16);
  }
});

test('clockloft set piece 3: a heavy pillar shields a looted crate in all four corners', () => {
  for (const mirrorX of [1, -1]) {
    for (const mirrorZ of [1, -1]) {
      const spot = at(
        mirrorX * WALL_BOMB.x, WALL_BOMB.y, mirrorZ * WALL_BOMB.z,
      );
      const crateSpot = at(
        mirrorX * WALL_CRATE.x, WALL_CRATE.y, mirrorZ * WALL_CRATE.z,
      );
      const pillarSpot = at(
        mirrorX * WALL_PILLAR.x, WALL_PILLAR.y, mirrorZ * WALL_PILLAR.z,
      );
      const pillar = pillarAt(clockloft, pillarSpot.x, pillarSpot.z);
      assert.ok(pillar, `pole at ${pillarSpot.x},${pillarSpot.z}`);
      const crate = clockloft.crates.find((entry) => Math.abs(entry.pos.x - crateSpot.x) < 1e-9
        && Math.abs(entry.pos.y - crateSpot.y) < 1e-9
        && Math.abs(entry.pos.z - crateSpot.z) < 1e-9);
      assert.ok(crate, `crate at ${crateSpot.x},${crateSpot.z}`);
      assert.notEqual(crate.loot, null, 'the shielded crate carries loot');
      const crateBox = {
        min: at(crate.pos.x - 0.5, crate.pos.y, crate.pos.z - 0.5),
        max: at(crate.pos.x + 0.5, crate.pos.y + 1, crate.pos.z + 0.5),
      };

      const { sim, state } = makeSim(clockloft);
      addBomb(state, spot, 2);
      sim.step(neutralFrames());
      assert.equal(
        state.crates.find((entry) => entry.id === crate.id).hp, crate.maxHp,
        'Tier 2 misses the crate',
      );
      assert.equal(state.crates.find((entry) => entry.id === crate.id).alive, true, 'Tier 2 misses the crate');

      addBomb(state, spot, 3);
      const rolled = runUntil(sim, (current) => {
        const solid = current.solids.find((entry) => entry.id === pillar.id);
        return solid !== undefined && solid.stage === 'toppled';
      }, 80);
      assert.equal(rolled.stopped, true, 'Tier 3 topples the pillar');
      assert.equal(state.crates.find((entry) => entry.id === crate.id).alive, true, 'Tier 3 misses the crate');
      const landed = liveBox(clockloft, state, pillar.id);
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

test('clockloft set piece props keep their blasts clear of all eight spawns', () => {
  assertPropsClearOfSpawns(clockloft);
});

test('clockloft spawns still reach each other with decks gone and any one pillar fallen', () => {
  assertFairAfterDeckLossAndOneFall(clockloft);
});
