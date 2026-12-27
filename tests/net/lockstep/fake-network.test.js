// Fake network contract: relay rules, JSON text envelopes, reliable versus lossy traffic and cut off.
import test from 'node:test';
import assert from 'node:assert/strict';

import { NET } from '../../../src/contracts/net.js';
import {
  createLobbyState, createMatchRules, createSlots,
} from '../../../src/contracts/types.js';
import { createFakeNetwork } from './fake-network.js';

const makeConfig = () => ({
  mode: 'battle',
  teamMode: 'ffa',
  arenaId: 'graybox',
  seed: 123,
  slots: createSlots(['human', 'human']),
  roundsToWin: 1,
  campaignId: null,
  stage: 0,
  rules: createMatchRules(),
});

/** Receiver that records parsed envelopes and raw text. */
function recorder() {
  const seen = [];
  return {
    seen,
    receiveText(text) {
      assert.equal(typeof text, 'string');
      seen.push({ text, ...JSON.parse(text) });
    },
  };
}

test('messages travel as JSON text and signal reaches only its target', () => {
  const network = createFakeNetwork({ seed: 3, owners: [0, 1, 2, null] });
  const a = recorder();
  const b = recorder();
  const c = recorder();
  network.connect(0, a);
  network.connect(1, b);
  network.connect(2, c);

  network.send(0, { type: 'signal', to: 1, data: { lockstep: 'hold', seat: 2 } });
  network.advance(20);
  assert.equal(a.seen.length, 0, 'a signal does not echo to the sender');
  assert.equal(b.seen.length, 1);
  assert.equal(c.seen.length, 0, 'a signal goes only to its to field');
  assert.deepEqual(b.seen[0].from, 0);
  assert.deepEqual(b.seen[0].msg, { type: 'signal', to: 1, data: { lockstep: 'hold', seat: 2 } });
  assert.equal(b.seen[0].text, JSON.stringify({ from: 0, msg: b.seen[0].msg }));

  network.send(0, { type: 'hash', tick: 59, hash: 'deadbeef' });
  network.advance(20);
  assert.equal(b.seen.length, 2);
  assert.equal(c.seen.length, 1);
  assert.deepEqual(c.seen[0], {
    text: JSON.stringify({ from: 0, msg: { type: 'hash', tick: 59, hash: 'deadbeef' } }),
    from: 0,
    msg: { type: 'hash', tick: 59, hash: 'deadbeef' },
  });
});

test('it fails the test for what the relay closes a connection for', () => {
  const network = createFakeNetwork({ seed: 1, owners: [0, 1, null, null], host: 0 });
  network.connect(0, recorder());
  network.connect(1, recorder());
  network.connect(2, recorder());
  const start = { type: 'start', config: makeConfig(), delayTicks: 3 };
  const large = { type: 'signal', to: 1, data: { pad: 'x'.repeat(NET.maxMessageBytes + 1) } };
  const bad = [
    [0, { type: '__proto__' }],
    [0, { type: 'hash', tick: 1, hash: 5 }],
    [0, large],
    [0, { type: 'hello', protocol: NET.protocol, contract: 2, rulesHash: 'r', room: null, seats: 1 }],
    [0, { type: 'welcome', peer: 0, room: 'BCDFG', seats: [0] }],
    [0, { type: 'refused', reason: 'x' }],
    [1, { type: 'lobby', state: createLobbyState() }],
    [1, start],
    [1, { type: 'drop', seat: 0, atTick: 1 }],
    [1, { type: 'input', seat: 0, firstTick: 0, frames: [0] }],
  ];
  for (const [from, msg] of bad) {
    assert.throws(() => network.send(from, msg), /fake network/,
      `${from}: ${JSON.stringify(msg).slice(0, 80)} should be rejected`);
  }
  assert.equal(network.pending(), 0, 'a rejected message is never queued');
});

test('loss and reordering hit only input, hash, drop and signal', () => {
  const network = createFakeNetwork({
    seed: 5, owners: [0, 1, null, null], loss: 1, reorder: true,
  });
  const b = recorder();
  network.connect(0, recorder());
  network.connect(1, b);
  network.connect(2, recorder());

  for (const stage of [0, 1, 2]) {
    network.send(0, { type: 'lobby', state: createLobbyState({ stage }) });
  }
  network.send(0, { type: 'action', action: { type: 'setReady', seat: 0, value: true } });
  network.send(1, { type: 'action', action: { type: 'setReady', seat: 1, value: true } });
  network.send(0, { type: 'input', seat: 0, firstTick: 0, frames: [0] });
  network.send(0, { type: 'hash', tick: 59, hash: 'x' });
  network.send(0, { type: 'drop', seat: 1, atTick: 10 });
  network.send(0, { type: 'signal', to: 1, data: { lockstep: 'hold', seat: 1 } });
  network.send(0, { type: 'bye' });
  network.advance(500);

  assert.deepEqual(b.seen.map((entry) => entry.from), [0, 0, 0, 0, 0]);
  assert.deepEqual(b.seen.map((entry) => entry.msg.type), ['lobby', 'lobby', 'lobby', 'action', 'bye']);
  assert.deepEqual(b.seen.slice(0, 3).map((entry) => entry.msg.state.stage), [0, 1, 2]);
});

test('lossy messages can be delivered out of order', () => {
  const network = createFakeNetwork({
    seed: 2, owners: [0, 1, null, null], delay: 0, jitter: 0, reorder: 1, reorderDelay: 30,
  });
  const b = recorder();
  network.connect(0, recorder());
  network.connect(1, b);
  for (let tick = 0; tick < 6; tick += 1) {
    network.send(0, { type: 'hash', tick, hash: `h${tick}` });
  }
  network.advance(100);
  const ticks = b.seen.map((entry) => entry.msg.tick).sort((x, y) => x - y);
  assert.deepEqual(ticks, [0, 1, 2, 3, 4, 5], 'every message arrives once');
  assert.notDeepEqual(b.seen.map((entry) => entry.msg.tick), [0, 1, 2, 3, 4, 5],
    'some messages arrive after a later one');
});

test('cutting a peer off silences both directions and keeps per-link settings', () => {
  const network = createFakeNetwork({ seed: 9, owners: [0, 1, null, null], delay: 30 });
  const a = recorder();
  const b = recorder();
  network.connect(0, a);
  network.connect(1, b);
  network.setLink(0, 1, { delay: 60, loss: 0 });
  network.send(0, { type: 'hash', tick: 0, hash: 'h' });
  network.cutOff(1);
  network.send(0, { type: 'hash', tick: 1, hash: 'h' });
  network.send(1, { type: 'hash', tick: 2, hash: 'h' });
  network.advance(200);
  assert.equal(b.seen.length, 0, 'nothing reaches the cut peer');
  assert.equal(a.seen.length, 0, 'the cut peer cannot send');
  assert.equal(network.profileOf(0, 1).delay, 60);
});
