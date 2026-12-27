import test from 'node:test';
import assert from 'node:assert/strict';
import { quarterTurns, wickwell } from '../../../src/arenas/wickwell.js';
import {
  addBomb, assertFairAfterDeckLossAndOneFall, assertPropsClearOfSpawns, at, boxesOverlap, isGone,
  liveBox, makeSim, neutralFrames, pillarAt, runTicks, runUntil,
} from '../setpieces/helpers.js';

const EPS = 1e-9;

const MINE_BOMB = at(8.2, 0, -5.6);
const MINE_POS = at(6.25, 0, -1.4);
const BARREL_POS = at(8, 0, -3.6);
const BRIDGE_BOX = { min: at(4, 2.85, -1), max: at(8.5, 3, 1) };

const WALL_BOMB = at(-4.65, 0, -7.45);
const WALL_CRATE = at(-2.1, 0, -5.05);
const WALL_PILLAR = at(-3.3, 0, -6.25);

/** Turns a point one quarter turn about the origin without producing -0. */
const turnPoint = (point) => ({ x: 0 - point.z, y: point.y, z: point.x });

/** The four quarter turns of a point, in turning order. */
function quarterPoints(point) {
  const out = [{ ...point }];
  for (let i = 1; i < 4; i++) out.push(turnPoint(out[i - 1]));
  return out;
}

/** True when two boxes share the same coordinates. */
function sameBox(a, b) {
  return Math.abs(a.min.x - b.min.x) < EPS && Math.abs(a.min.y - b.min.y) < EPS
    && Math.abs(a.min.z - b.min.z) < EPS && Math.abs(a.max.x - b.max.x) < EPS
    && Math.abs(a.max.y - b.max.y) < EPS && Math.abs(a.max.z - b.max.z) < EPS;
}

/** Finds a prop of a kind at a floor spot. */
function propAt(kind, spot) {
  return wickwell.props.find((item) => item.kind === kind
    && Math.abs(item.pos.x - spot.x) < EPS && Math.abs(item.pos.y - spot.y) < EPS
    && Math.abs(item.pos.z - spot.z) < EPS);
}

test('wickwell set piece 1: Tier 1 chains barrel and mine into the bridge on all four sides', () => {
  const decks = quarterTurns(BRIDGE_BOX).map((box) => wickwell.solids.find(
    (solid) => solid.kind === 'bridge' && sameBox(solid, box),
  ));
  const mineSpots = quarterPoints(MINE_POS);
  const barrelSpots = quarterPoints(BARREL_POS);
  for (let side = 0; side < 4; side++) {
    const spot = quarterPoints(MINE_BOMB)[side];
    const deck = decks[side];
    const mine = propAt('mine', mineSpots[side]);
    const barrel = propAt('barrel', barrelSpots[side]);
    assert.ok(deck, `bridge for side ${side}`);
    assert.ok(mine, `mine for side ${side}`);
    assert.ok(barrel, `barrel for side ${side}`);

    const { sim, state } = makeSim(wickwell);
    addBomb(state, spot, 1);
    const result = runUntil(sim, (current) => isGone(current, deck.id), 350);
    assert.equal(result.stopped, true, `the bridge on side ${side} collapses`);
    const blasts = result.events.filter((event) => event.type === 'blast');
    assert.equal(blasts.length, 3, 'the bomb, barrel and mine blast');
    assert.equal(new Set(blasts.map((blast) => blast.chainId)).size, 1, 'all blasts share one chainId');
    for (const prop of [barrel, mine]) {
      assert.ok(
        result.events.some((event) => event.type === 'prop_detonated' && event.propId === prop.id),
        `${prop.kind} ${prop.id} detonates on side ${side}`,
      );
      assert.equal(state.props.find((entry) => entry.id === prop.id).status, 'spent');
    }

    const bare = makeSim({ ...wickwell, props: [] });
    addBomb(bare.state, spot, 1);
    const bareEvents = runTicks(bare.sim, 350);
    assert.equal(isGone(bare.state, deck.id), false, 'the same Tier 1 bomb alone leaves the bridge');
    assert.equal(bareEvents.some((event) => event.type === 'bridge_warned'), false);
  }
});

test('wickwell set piece 2: a heavy pillar shields the kick crate on all four sides', () => {
  const bombSpots = quarterPoints(WALL_BOMB);
  const crateSpots = quarterPoints(WALL_CRATE);
  const pillarSpots = quarterPoints(WALL_PILLAR);
  for (let side = 0; side < 4; side++) {
    const spot = bombSpots[side];
    const crateSpot = crateSpots[side];
    const pillarSpot = pillarSpots[side];
    const pillar = pillarAt(wickwell, pillarSpot.x, pillarSpot.z);
    assert.ok(pillar, `pillar at ${pillarSpot.x},${pillarSpot.z}`);
    const crate = wickwell.crates.find((entry) => Math.abs(entry.pos.x - crateSpot.x) < EPS
      && Math.abs(entry.pos.y - crateSpot.y) < EPS
      && Math.abs(entry.pos.z - crateSpot.z) < EPS);
    assert.ok(crate, `crate at ${crateSpot.x},${crateSpot.z}`);
    assert.ok(['remote', 'megaCore', 'kick'].includes(crate.loot), 'shielded crate holds a best or fallback pickup');
    const crateBox = {
      min: at(crate.pos.x - 0.5, crate.pos.y, crate.pos.z - 0.5),
      max: at(crate.pos.x + 0.5, crate.pos.y + 1, crate.pos.z + 0.5),
    };

    const { sim, state } = makeSim(wickwell);
    addBomb(state, spot, 2);
    sim.step(neutralFrames());
    let current = state.crates.find((entry) => entry.id === crate.id);
    assert.equal(current.hp, crate.maxHp, 'Tier 2 misses the crate');
    assert.equal(current.alive, true, 'Tier 2 misses the crate');

    addBomb(state, spot, 3);
    const rolled = runUntil(sim, (snapshot) => {
      const solid = snapshot.solids.find((entry) => entry.id === pillar.id);
      return solid !== undefined && solid.stage === 'toppled';
    }, 80);
    assert.equal(rolled.stopped, true, 'Tier 3 topples the pillar');
    current = state.crates.find((entry) => entry.id === crate.id);
    assert.equal(current.alive, true, 'Tier 3 misses the crate');
    const landed = liveBox(wickwell, state, pillar.id);
    assert.ok(landed, 'the pillar landed');
    assert.equal(boxesOverlap(landed, crateBox), false, 'the pillar does not land on the crate');

    addBomb(state, spot, 2);
    sim.step(neutralFrames());
    current = state.crates.find((entry) => entry.id === crate.id);
    assert.equal(current.alive, false, 'Tier 2 breaks the crate once the pillar has fallen');
    assert.equal(current.hp, 0);
  }
});

test('wickwell set piece props keep their blasts clear of all eight spawns', () => {
  assertPropsClearOfSpawns(wickwell);
});

test('wickwell spawns still reach each other with decks gone and any one pillar fallen', () => {
  assertFairAfterDeckLossAndOneFall(wickwell);
});
