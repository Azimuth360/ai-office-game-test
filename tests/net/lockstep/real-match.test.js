// Real sim matches on the fake bad network: equal hashes, desync and dropping a peer.
import test from 'node:test';
import assert from 'node:assert/strict';

import { NET } from '../../../src/contracts/net.js';
import { createSlots } from '../../../src/contracts/types.js';
import {
  assertEqualHashes, createRealMatchWorld, makeRealConfig,
} from './real-match.js';

test('four peers with two human seats and two bots, then four humans, keep equal hashes at 0, 100 and 250 ms', () => {
  const cases = [
    ['2h2b 0ms', [0, 1, null, null], 3, 0, 0, 1],
    ['4h 0ms', [0, 1, 2, 3], 3, 0, 0, 2],
    ['2h2b 100ms', [0, 1, null, null], 6, 100, 30, 3],
    ['4h 100ms', [0, 1, 2, 3], 6, 100, 30, 4],
    ['2h2b 250ms', [0, 1, null, null], 12, 250, 60, 5],
    ['4h 250ms', [0, 1, 2, 3], 12, 250, 60, 6],
  ];
  for (const [label, owners, delayTicks, delay, jitter, seed] of cases) {
    const kinds = owners.map((owner) => (owner === null ? 'bot' : 'human'));
    const config = makeRealConfig({
      seed: 0x51a7c0de + seed,
      slots: createSlots(kinds),
    });
    const world = createRealMatchWorld({
      owners, delayTicks, config, seed, delay, jitter, loss: 0.05, reorder: true,
    });
    const peers = [...world.peers.values()];
    world.run(200000, () => {
      if (!peers.every((peer) => peer.match.getResult() !== null)) return false;
      const first = peers[0].updates;
      return peers.every((peer) => peer.updates === first);
    }, () => {}, 200000);
    for (const peer of peers) {
      assert.notEqual(peer.match.getResult(), null, `${label}: peer ${peer.self} did not finish`);
      assert.ok(!['desync', 'closed'].includes(peer.transport.status().phase),
        `${label}: peer ${peer.self} ended ${peer.transport.status().phase}`);
    }
    assert.equal(new Set(peers.map((peer) => peer.updates)).size, 1, `${label}: peers ran different tick counts`);
    assert.ok(peers[0].updates > 300, `${label}: only ${peers[0].updates} ticks`);
    assertEqualHashes(assert, world.peers, peers[0].updates);
  }
});

test('two peers with two seats each stay equal on a bad network', () => {
  const owners = [0, 0, 1, 1];
  const config = makeRealConfig({
    seed: 0x51a7c0de + 31,
    slots: createSlots(['human', 'human', 'human', 'human']),
  });
  const world = createRealMatchWorld({
    owners, delayTicks: 6, config, seed: 31, delay: 100, jitter: 30, loss: 0.05, reorder: true,
  });
  const peers = [...world.peers.values()];
  assert.equal(world.peers.get(0).drivers.filter(Boolean).length, 2);
  assert.equal(world.peers.get(1).drivers.filter(Boolean).length, 2);
  world.run(200000, () => {
    if (!peers.every((peer) => peer.match.getResult() !== null)) return false;
    const first = peers[0].updates;
    return peers.every((peer) => peer.updates === first);
  }, () => {}, 200000);
  for (const peer of peers) {
    assert.notEqual(peer.match.getResult(), null);
    assert.ok(!['desync', 'closed'].includes(peer.transport.status().phase));
  }
  assert.equal(peers[0].updates, peers[1].updates);
  assert.ok(peers[0].updates > 300);
  assertEqualHashes(assert, world.peers, peers[0].updates);
});

test('changing one peer state 30 ticks after a hash tick makes every peer desync within 60 ticks', () => {
  const owners = [0, 1, 2, 3];
  const config = makeRealConfig({
    seed: 0x51a7c0de + 41,
    slots: createSlots(['human', 'human', 'human', 'human']),
  });
  const world = createRealMatchWorld({
    owners, delayTicks: 6, config, seed: 41, delay: 50, jitter: 30, loss: 0.05, reorder: true,
  });
  const tampered = world.peers.get(2);
  const hashTick = 59;
  const tamperTarget = hashTick + 30; // mutate after update 89, the next hash is due at 119
  let tamperedAt = null;
  const desyncAt = new Map();
  world.run(12000, () => {
    if (tamperedAt === null) return false;
    return owners.every((self) => world.phase(self) === 'desync');
  }, (peers) => {
    if (tamperedAt === null && tampered.updates >= tamperTarget + 1) {
      tamperedAt = tampered.updates - 1;
      tampered.match.getState().players[0].points += 1;
    }
    for (const peer of peers.values()) {
      if (peer.transport.status().phase === 'desync' && !desyncAt.has(peer.self)) {
        desyncAt.set(peer.self, peer.updates);
      }
    }
  }, 12000);
  assert.notEqual(tamperedAt, null, 'the tamper tick was reached');
  assert.ok(tamperedAt >= hashTick + 30 && tamperedAt <= hashTick + 35,
    `tampered after update ${tamperedAt}`);
  for (const self of owners) {
    assert.equal(world.phase(self), 'desync', `peer ${self} phase`);
    assert.ok(desyncAt.has(self), `peer ${self} reported desync`);
    assert.ok(desyncAt.get(self) <= tamperedAt + 60,
      `peer ${self} desynced at update ${desyncAt.get(self)}, tamper at ${tamperedAt}`);
    assert.equal(world.peers.get(self).transport.take(world.peers.get(self).updates), null);
  }
});

test('cutting a peer off stalls with its seat named, drops it after 10 s and survivors keep equal hashes', () => {
  const owners = [0, 1, 2, null];
  const config = makeRealConfig({
    seed: 0x51a7c0de + 51,
    slots: createSlots(['human', 'human', 'human', 'bot']),
  });
  const world = createRealMatchWorld({
    owners, delayTicks: 6, config, seed: 51, delay: 60, jitter: 20, loss: 0.05, reorder: true,
  });
  world.run(1500);
  world.network.cutOff(2);
  let elapsed = 0;
  world.run(1000);
  elapsed += 1000;
  for (const self of [0, 1]) {
    const status = world.peers.get(self).transport.status();
    assert.equal(status.phase, 'stalled', `peer ${self} stalled`);
    assert.ok(status.waitingFor.includes(2), `peer ${self} waitingFor ${status.waitingFor}`);
    assert.equal(world.peers.get(self).transport.droppedAt(2), null);
  }
  world.run(8000);
  elapsed += 8000;
  for (const self of [0, 1]) {
    assert.equal(world.peers.get(self).transport.droppedAt(2), null, `peer ${self} dropped too early`);
  }
  let extra = 0;
  const bothDropped = () => [0, 1].every((self) => world.peers.get(self).transport.droppedAt(2) !== null);
  while (extra < 5000 && !bothDropped()) {
    world.run(100);
    extra += 100;
    elapsed += 100;
  }
  assert.ok(bothDropped(), 'the seat was dropped after about 10 s');
  assert.ok(elapsed >= 9000 && elapsed <= 13000, `dropped ${elapsed} ms after the cut`);
  const dropTick = world.peers.get(0).transport.droppedAt(2);
  assert.equal(world.peers.get(1).transport.droppedAt(2), dropTick);
  for (const self of [0, 1]) assert.equal(world.phase(self), 'playing', `peer ${self} plays on`);

  const survivors = new Map([[0, world.peers.get(0)], [1, world.peers.get(1)]]);
  world.run(8000, () => {
    const first = survivors.get(0).updates;
    return first >= dropTick + 30 && survivors.get(1).updates === first;
  }, () => {}, 8000);
  assert.ok(survivors.get(0).updates >= dropTick + 30);
  assert.equal(survivors.get(1).updates, survivors.get(0).updates);
  assertEqualHashes(assert, survivors, survivors.get(0).updates);
});

test('a bye drops the seat at once and survivors keep equal hashes', () => {
  const owners = [0, 1, 2, null];
  const config = makeRealConfig({
    seed: 0x51a7c0de + 61,
    slots: createSlots(['human', 'human', 'human', 'bot']),
  });
  const world = createRealMatchWorld({
    owners, delayTicks: 6, config, seed: 61, delay: 60, jitter: 20, loss: 0.05, reorder: true,
  });
  world.run(1500);
  for (const self of owners.filter((owner) => owner !== null)) {
    assert.equal(world.peers.get(self).transport.droppedAt(2), null);
  }
  world.network.send(2, { type: 'bye' });
  let elapsed = 0;
  const dropped = () => [0, 1].every((self) => world.peers.get(self).transport.droppedAt(2) !== null);
  while (elapsed < 3000 && !dropped()) {
    world.run(50);
    elapsed += 50;
  }
  assert.ok(dropped(), 'bye dropped the seat');
  assert.ok(elapsed < NET.dropAfterMs, 'it did not wait for the 10 s silence timeout');
  assert.ok(elapsed <= 1000, `bye drop took ${elapsed} ms`);
  const dropTick = world.peers.get(0).transport.droppedAt(2);
  assert.equal(world.peers.get(1).transport.droppedAt(2), dropTick);
  for (const self of [0, 1]) assert.equal(world.phase(self), 'playing');

  const survivors = new Map([[0, world.peers.get(0)], [1, world.peers.get(1)]]);
  world.run(4000, () => {
    const first = survivors.get(0).updates;
    return first >= dropTick + 30 && survivors.get(1).updates === first;
  }, () => {}, 4000);
  assert.ok(survivors.get(0).updates >= dropTick + 30);
  assertEqualHashes(assert, survivors, survivors.get(0).updates);
});
