import test from 'node:test';
import assert from 'node:assert/strict';

import { SNAP_DISTANCE } from '../../../src/render/camera.js';
import {
  interpolate, interpolateEntity, interpolateList, lerpPosition,
} from '../../../src/render/interpolate.js';
import { hashState } from '../../../src/contracts/types.js';
import { cloneState, makeConfig, makeRichState, makeState } from '../helpers/fixtures.js';

test('midpoint at alpha 0.5 and endpoints at 0 and 1', () => {
  const prev = makeRichState();
  const curr = cloneState(prev);
  curr.tick = 101;
  curr.players[0].pos = {
    x: prev.players[0].pos.x + 1,
    y: prev.players[0].pos.y,
    z: prev.players[0].pos.z - 1,
  };
  curr.bombs[0].pos = { x: 12.6, y: 4.8, z: -10 };

  const mid = interpolate(prev, curr, 0.5);
  assert.equal(mid.players[0].pos.x, (prev.players[0].pos.x + curr.players[0].pos.x) / 2);
  assert.equal(mid.players[0].pos.z, (prev.players[0].pos.z + curr.players[0].pos.z) / 2);
  assert.ok(Math.abs(mid.bombs[0].pos.x - 12.3) < 1e-9);
  assert.ok(Math.abs(mid.bombs[0].pos.y - 4.4) < 1e-9);
  assert.ok(Math.abs(mid.bombs[0].pos.z - -10) < 1e-9);

  const start = interpolate(prev, curr, 0);
  assert.deepEqual(start.players[0].pos, prev.players[0].pos);
  assert.deepEqual(start.bombs[0].pos, prev.bombs[0].pos);
  const end = interpolate(prev, curr, 1);
  assert.deepEqual(end.players[0].pos, curr.players[0].pos);
  assert.deepEqual(end.bombs[0].pos, curr.bombs[0].pos);

  // Non-finite alpha is treated as curr.
  assert.deepEqual(interpolate(prev, curr, Number.NaN).bombs[0].pos, curr.bombs[0].pos);
  // prev null means every entity appears at curr.
  const fresh = interpolate(null, curr, 0.25);
  assert.deepEqual(fresh.bombs[0].pos, curr.bombs[0].pos);
  assert.deepEqual(fresh.players[0].pos, curr.players[0].pos);
});

test('the snap rule uses SNAP_DISTANCE from camera.js', () => {
  assert.equal(SNAP_DISTANCE, 2);
  const before = { x: 0, y: 0, z: 0 };
  const atLimit = { x: SNAP_DISTANCE, y: 0, z: 0 };
  const overLimit = { x: SNAP_DISTANCE + 0.01, y: 0, z: 0 };

  const midpoint = lerpPosition(before, atLimit, 0.5);
  assert.equal(midpoint.x, 1, 'a move of exactly SNAP_DISTANCE interpolates');
  const snapped = lerpPosition(before, overLimit, 0.5);
  assert.equal(snapped.x, SNAP_DISTANCE + 0.01, 'a longer move snaps to curr');
  assert.deepEqual(lerpPosition(null, overLimit, 0.5), overLimit);
});

test('new entities appear at curr and removed entities are omitted', () => {
  const prev = makeRichState();
  const curr = cloneState(prev);
  curr.tick = 101;
  // Remove bomb 1000 and add a fresh bomb 1090.
  curr.bombs = curr.bombs.filter((bomb) => bomb.id !== 1000);
  curr.bombs.push({
    id: 1090, ownerId: 2, tier: 3, variant: 'standard', phase: 'airborne',
    pos: { x: -7, y: 3, z: 4 }, vel: { x: 0, y: 0, z: 0 },
    fuseTicks: 60, blastRadius: 4.75, remote: false, carrierId: null, hops: 0,
  });

  const out = interpolate(prev, curr, 0.5);
  assert.equal(out.bombs.some((bomb) => bomb.id === 1000), false, 'removed entity is absent');
  const added = out.bombs.find((bomb) => bomb.id === 1090);
  assert.ok(added);
  assert.deepEqual(added.pos, { x: -7, y: 3, z: 4 }, 'new entity appears at curr');
});

test('a new round snaps by tick and prev/curr are never mutated', () => {
  const config = makeConfig();
  const prev = makeRichState(config);
  const curr = cloneState(prev);
  curr.tick = 1; // lower tick means a new round: positions must not smear from prev
  curr.players[0].pos = { x: 1, y: 0, z: 2 };
  const before = hashState(prev);
  const beforeCurr = hashState(curr);
  const out = interpolate(prev, curr, 0.5);
  assert.deepEqual(out.players[0].pos, { x: 1, y: 0, z: 2 });
  assert.ok(interpolateList(prev.bombs, curr.bombs, 0.5).length === curr.bombs.length);
  assert.deepEqual(interpolateEntity(prev.bombs[0], curr.bombs[0], 0.5).pos,
    { x: (prev.bombs[0].pos.x + curr.bombs[0].pos.x) / 2,
      y: (prev.bombs[0].pos.y + curr.bombs[0].pos.y) / 2,
      z: (prev.bombs[0].pos.z + curr.bombs[0].pos.z) / 2 });
  // Mutating the interpolated result must not touch either input.
  out.players[0].pos.x = 999;
  out.bombs[0].pos.y = 999;
  assert.equal(hashState(prev), before);
  assert.equal(hashState(curr), beforeCurr);
});

test('interpolate handles a plain state without entities', () => {
  const state = makeState();
  const copy = cloneState(state);
  const out = interpolate(null, copy, 0.5);
  assert.ok(out);
  assert.equal(out.tick, state.tick);
  assert.notEqual(out, copy);
});
