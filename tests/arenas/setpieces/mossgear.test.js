import test from 'node:test';
import assert from 'node:assert/strict';
import { mossgear } from '../../../src/arenas/mossgear.js';
import {
  addBomb, assertFairAfterDeckLossAndOneFall, assertPropsClearOfSpawns, at, isGone, liveBox,
  makeSim, pillarAt, runTicks, runUntil, walkWaypoints,
} from './helpers.js';

const PILLAR_BOMB = at(7.6, 1.5, 1.2);
const BARREL_BOMB = at(-5.2, 0, 3.5);
const BRIDGE_WALK = [[8.6, 1.6], [8.45, 3.6], [7.6, 3.7], [7.6, 7]];

test('mossgear set piece 1: a Tier 3 blast drops the pillar bridge and both walks hold', () => {
  const standing = makeSim(mossgear);
  const standingPlayer = standing.state.players[0];
  standingPlayer.pos = at(8.6, 1.5, 1.6);
  standingPlayer.vel = at(0, 0, 0);
  standingPlayer.grounded = true;
  const before = walkWaypoints(standing.sim, standingPlayer, BRIDGE_WALK, { maxTicks: 300 });
  assert.equal(before.reachedAll, false, 'the walk cannot cross while the pillar stands');
  assert.ok(before.minY < 0.5, `standing walk should drop to the 0 m floor, min y ${before.minY}`);

  const { sim, state } = makeSim(mossgear);
  addBomb(state, PILLAR_BOMB, 3);
  const pillar = pillarAt(mossgear, 7.6, 2.8);
  assert.ok(pillar, 'north-east bridge pillar exists');
  const result = runUntil(sim, (current) => {
    const solid = current.solids.find((entry) => entry.id === pillar.id);
    return solid !== undefined && solid.stage === 'toppled';
  }, 120);
  assert.equal(result.stopped, true, 'the north-east pillar lands');
  const solid = state.solids.find((entry) => entry.id === pillar.id);
  assert.equal(solid.toppleDir, '+z');
  const landed = liveBox(mossgear, state, pillar.id);
  assert.ok(landed, 'the fallen pillar has a collision box');
  assert.ok(Math.abs(landed.min.y - 1.2) < 1e-9);
  assert.ok(Math.abs(landed.max.y - 1.8) < 1e-9);
  assert.ok(
    Math.abs(landed.min.z - 3.2) < 1e-9 && Math.abs(landed.max.z - 6.2) < 1e-9,
    'the fallen pillar crosses the 2 m gap',
  );

  const player = state.players[0];
  player.pos = at(8.6, 1.5, 1.6);
  player.vel = at(0, 0, 0);
  player.grounded = true;
  player.invulnTicks = 1000000;
  const after = walkWaypoints(sim, player, BRIDGE_WALK, { maxTicks: 300 });
  assert.ok(
    after.pos.z > 6.2,
    `walk should reach the north terrace, stopped at ${after.pos.x}, ${after.pos.y}, ${after.pos.z}`,
  );
  assert.ok(after.pos.y >= 1.5 - 1e-6, `walk ended at y ${after.pos.y}`);
  assert.ok(after.minY >= 1.5 - 1e-6, `walk dipped to ${after.minY} m`);
});

test('mossgear set piece 2: a Tier 1 blast chains the three barrels into the bridge', () => {
  const deck = mossgear.solids.find((solid) => solid.kind === 'bridge');
  const { sim, state } = makeSim(mossgear);
  addBomb(state, BARREL_BOMB, 1);
  const result = runUntil(sim, (current) => isGone(current, deck.id), 300);
  assert.equal(result.stopped, true, 'the bridge collapses after the barrel chain');

  const blasts = result.events.filter((event) => event.type === 'blast');
  assert.equal(blasts.length, 4, 'the bomb and all three barrels blast');
  assert.equal(new Set(blasts.map((blast) => blast.chainId)).size, 1, 'every blast shares one chainId');
  for (const prop of mossgear.props) {
    assert.ok(
      result.events.some((event) => event.type === 'prop_detonated' && event.propId === prop.id),
      `barrel ${prop.id} detonates`,
    );
    assert.equal(state.props.find((entry) => entry.id === prop.id).status, 'spent');
  }

  const bareArena = { ...mossgear, props: [] };
  const bare = makeSim(bareArena);
  addBomb(bare.state, BARREL_BOMB, 1);
  const bareEvents = runTicks(bare.sim, 300);
  assert.equal(isGone(bare.state, deck.id), false, 'the same Tier 1 bomb alone leaves the bridge alone');
  assert.equal(bareEvents.some((event) => event.type === 'bridge_warned'), false);
});

test('mossgear set piece props keep their blasts clear of all eight spawns', () => {
  assertPropsClearOfSpawns(mossgear);
});

test('mossgear spawns still reach each other with decks gone and any one pillar fallen', () => {
  assertFairAfterDeckLossAndOneFall(mossgear);
});
