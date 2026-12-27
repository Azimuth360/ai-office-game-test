// Longer real-match equality soak: more seeds at the worst delay and bad link.
import test from 'node:test';
import assert from 'node:assert/strict';

import { createSlots } from '../../../src/contracts/types.js';
import {
  assertEqualHashes, createRealMatchWorld, makeRealConfig,
} from './real-match.js';

const SOAK_SEEDS = [101, 202, 303];

for (const seed of SOAK_SEEDS) {
  test(`four humans at 250 ms, delay 12, 5% loss and reordering: soak seed ${seed}`, () => {
    const owners = [0, 1, 2, 3];
    const config = makeRealConfig({
      seed: 0x9e3779b1 + seed,
      slots: createSlots(['human', 'human', 'human', 'human']),
    });
    const world = createRealMatchWorld({
      owners, delayTicks: 12, config, seed, delay: 250, jitter: 60, loss: 0.05, reorder: true,
    });
    const peers = [...world.peers.values()];
    world.run(240000, () => {
      if (!peers.every((peer) => peer.match.getResult() !== null)) return false;
      const first = peers[0].updates;
      return peers.every((peer) => peer.updates === first);
    }, () => {}, 240000);
    for (const peer of peers) {
      assert.notEqual(peer.match.getResult(), null);
      assert.ok(!['desync', 'closed'].includes(peer.transport.status().phase));
    }
    assert.ok(peers[0].updates > 300);
    assertEqualHashes(assert, world.peers, peers[0].updates);
  });
}

test('two peers with two seats each at 250 ms: soak seed 404', () => {
  const owners = [0, 0, 1, 1];
  const config = makeRealConfig({
    seed: 0x9e3779b1 + 404,
    slots: createSlots(['human', 'human', 'human', 'human']),
  });
  const world = createRealMatchWorld({
    owners, delayTicks: 12, config, seed: 404, delay: 250, jitter: 60, loss: 0.05, reorder: true,
  });
  const peers = [...world.peers.values()];
  world.run(240000, () => {
    if (!peers.every((peer) => peer.match.getResult() !== null)) return false;
    const first = peers[0].updates;
    return peers.every((peer) => peer.updates === first);
  }, () => {}, 240000);
  for (const peer of peers) {
    assert.notEqual(peer.match.getResult(), null);
    assert.ok(!['desync', 'closed'].includes(peer.transport.status().phase));
  }
  assert.ok(peers[0].updates > 300);
  assertEqualHashes(assert, world.peers, peers[0].updates);
});
