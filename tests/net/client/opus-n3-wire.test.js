// WebSocket relay handle and round-trip quality on a virtual clock and fake sockets.
import test from 'node:test';
import assert from 'node:assert/strict';

import { createQuality, pickDelay } from '../../../src/net/client/quality.js';
import { createRelaySocket } from '../../../src/net/client/websocket.js';
import { createFakeClock } from './fake-rtc.js';

class FakeSocket {
  constructor(url) {
    this.url = url;
    this.readyState = 0;
    this.sent = [];
    this.closed = false;
    this.onopen = null;
    this.onmessage = null;
    this.onclose = null;
    this.onerror = null;
  }

  send(text) {
    if (this.readyState !== 1) throw new Error('socket is not open');
    this.sent.push(text);
  }

  close() {
    this.closed = true;
    if (this.readyState !== 3) this.readyState = 3;
  }

  open() {
    this.readyState = 1;
    this.onopen?.({});
  }

  message(data) {
    this.onmessage?.({ data });
  }

  serverClose(reason) {
    this.readyState = 3;
    this.onclose?.({ reason });
  }
}

function openRelay(clock) {
  let socket = null;
  class TrackingSocket extends FakeSocket {
    constructor(url) {
      super(url);
      socket = this;
    }
  }
  const events = { open: 0, texts: [], closed: [] };
  const handle = createRelaySocket({
    url: 'relay.test',
    WebSocket: TrackingSocket,
    setTimeout: clock.setTimeout,
    clearTimeout: clock.clearTimeout,
    onOpen: () => { events.open += 1; },
    onText: (text) => { events.texts.push(text); },
    onClosed: (reason) => { events.closed.push(reason); },
  });
  return { handle, events, socket: () => socket };
}

test('the relay socket sends only once open, reports text, and stays silent after close()', async () => {
  const clock = createFakeClock();
  const rig = openRelay(clock);
  assert.equal(rig.socket().url, 'relay.test');
  assert.equal(rig.events.open, 0);
  assert.equal(rig.events.closed.length, 0);
  rig.handle.send({ type: 'hello' });
  assert.deepEqual(rig.socket().sent, []);
  assert.equal(clock.count(), 1, 'the open timeout is armed');

  rig.socket().open();
  assert.equal(rig.events.open, 1);
  assert.equal(clock.count(), 0, 'open clears the timeout');
  rig.handle.send({ type: 'hello', n: 1 });
  assert.deepEqual(rig.socket().sent, ['{"type":"hello","n":1}']);

  rig.socket().message('{"from":-1,"msg":{"type":"welcome"}}');
  assert.deepEqual(rig.events.texts, ['{"from":-1,"msg":{"type":"welcome"}}']);

  rig.handle.close();
  assert.equal(rig.socket().closed, true);
  assert.equal(rig.socket().onopen, null);
  assert.equal(rig.socket().onmessage, null);
  assert.equal(rig.socket().onclose, null);
  rig.socket().serverClose('version');
  assert.deepEqual(rig.events.closed, []);
  rig.handle.send({ type: 'bye' });
  assert.equal(rig.socket().sent.length, 1);
  assert.equal(clock.count(), 0);
});

test('a close event reports its reason once, or lost when it has none', () => {
  const clock = createFakeClock();
  const rig = openRelay(clock);
  rig.socket().open();
  rig.socket().serverClose('no room');
  assert.deepEqual(rig.events.closed, ['no room']);
  assert.equal(rig.socket().onclose, null);
  rig.socket().serverClose('again');
  assert.deepEqual(rig.events.closed, ['no room']);

  const blank = openRelay(clock);
  blank.socket().open();
  blank.socket().serverClose('');
  assert.deepEqual(blank.events.closed, ['lost']);
});

test('a socket that does not open in 8 s, or a constructor that throws, is lost without a synchronous callback', async () => {
  const clock = createFakeClock();
  const slow = openRelay(clock);
  await clock.advance(7999);
  assert.deepEqual(slow.events.closed, []);
  await clock.advance(1);
  assert.deepEqual(slow.events.closed, ['lost']);
  assert.equal(slow.socket().closed, true);
  assert.equal(clock.count(), 0);

  const badClock = createFakeClock();
  const closed = [];
  class Throwing {
    constructor() { throw new Error('bad address'); }
  }
  const handle = createRelaySocket({
    url: 'bad',
    WebSocket: Throwing,
    setTimeout: badClock.setTimeout,
    clearTimeout: badClock.clearTimeout,
    onClosed: (reason) => { closed.push(reason); },
  });
  assert.deepEqual(closed, [], 'never inside createRelaySocket');
  await badClock.advance(0);
  assert.deepEqual(closed, ['lost']);
  handle.close();
  await badClock.advance(100);
  assert.deepEqual(closed, ['lost']);
  assert.equal(badClock.count(), 0);

  const cancelledClock = createFakeClock();
  const cancelled = [];
  const second = createRelaySocket({
    url: 'bad',
    WebSocket: Throwing,
    setTimeout: cancelledClock.setTimeout,
    clearTimeout: cancelledClock.clearTimeout,
    onClosed: (reason) => { cancelled.push(reason); },
  });
  second.close();
  await cancelledClock.advance(10);
  assert.deepEqual(cancelled, []);
  assert.equal(cancelledClock.count(), 0);
});

test('pickDelay follows the contract examples and clamps to 3..12 ticks', () => {
  assert.equal(pickDelay([]), 6);
  assert.equal(pickDelay([2]), 3);
  assert.equal(pickDelay([100]), 5);
  assert.equal(pickDelay([200, 100]), 11);
  assert.equal(pickDelay([500]), 12);
  assert.equal(pickDelay([0, 0]), 3);
  assert.equal(pickDelay([100, 50, 25]), 7);
  assert.equal(pickDelay([Infinity, NaN, -5]), 6);
});

test('quality pings through the relay every 500 ms, answers pings and accepts only open pongs', async () => {
  const clock = createFakeClock();
  const sent = [];
  const q = createQuality({
    send: (msg) => sent.push(msg),
    now: clock.now,
    setTimeout: clock.setTimeout,
    clearTimeout: clock.clearTimeout,
  });
  q.addPeer(1);
  q.addPeer(2);
  await clock.advance(499);
  assert.deepEqual(sent, []);
  await clock.advance(1);
  assert.deepEqual(sent, [
    { type: 'signal', to: 1, data: { ping: 500 } },
    { type: 'signal', to: 2, data: { ping: 500 } },
  ]);

  assert.equal(q.receiveSignal(1, { type: 'signal', to: 0, data: { ping: 123 } }), true);
  assert.deepEqual(sent.at(-1), { type: 'signal', to: 1, data: { pong: 123 } });

  await clock.advance(100);
  assert.equal(q.receiveSignal(1, { type: 'signal', to: 0, data: { pong: 500 } }), true);
  assert.equal(q.rttMs(), 100);
  assert.equal(q.receiveSignal(1, { type: 'signal', to: 0, data: { pong: 500 } }), true, 'stale pong ignored');
  assert.equal(q.receiveSignal(1, { type: 'signal', to: 0, data: { pong: 499 } }), true);
  assert.equal(q.rttMs(), 100);
  assert.equal(q.receiveSignal(3, { type: 'signal', to: 0, data: { pong: 500 } }), true);
  assert.equal(q.rttMs(), 100);
  assert.equal(q.receiveSignal(1, { type: 'signal', to: 0, data: { lockstep: 'hold', seat: 1 } }), false);
  assert.equal(q.receiveSignal(1, { type: 'hash', tick: 1, hash: 'x' }), false);

  q.removePeer(2);
  q.addPeer(2);
  assert.equal(q.rttMs(), 100);
  q.removePeer(1);
  assert.equal(q.rttMs(), 0, 'no pong means no measured peer');
  q.dispose();
  assert.equal(clock.count(), 0);
});

test('quality keeps the median of the last eight round trips and reports the worst median', async () => {
  const clock = createFakeClock();
  const q = createQuality({
    send() {},
    now: clock.now,
    setTimeout: clock.setTimeout,
    clearTimeout: clock.clearTimeout,
  });
  q.addPeer(1);
  q.addPeer(2);
  for (let i = 1; i <= 9; i += 1) {
    const pingAt = i * 500;
    await clock.advance(pingAt - clock.now());
    const rtt = i * 10;
    await clock.advance(rtt);
    q.receiveSignal(1, { type: 'signal', to: 0, data: { pong: pingAt } });
  }
  // Last eight of 10..90 are 20..90: median (50+60)/2 = 55.
  assert.equal(q.rttMs(), 55);
  assert.deepEqual(q.medians(), [55]);

  // A second peer with a slower median becomes the worst one.
  const clock2 = createFakeClock();
  const q2 = createQuality({
    send() {},
    now: clock2.now,
    setTimeout: clock2.setTimeout,
    clearTimeout: clock2.clearTimeout,
  });
  q2.addPeer(1);
  q2.addPeer(2);
  await clock2.advance(500);
  assert.deepEqual(q2.medians(), [], 'no pong yet');
  await clock2.advance(100);
  q2.receiveSignal(1, { type: 'signal', to: 0, data: { pong: 500 } });
  assert.deepEqual(q2.medians(), [100]);
  await clock2.advance(400);
  assert.equal(clock2.now(), 1000);
  await clock2.advance(300);
  q2.receiveSignal(1, { type: 'signal', to: 0, data: { pong: 1000 } });
  q2.receiveSignal(2, { type: 'signal', to: 0, data: { pong: 1000 } });
  assert.deepEqual(q2.medians(), [200, 300], 'peer 2 has the worst median');
  assert.equal(q2.rttMs(), 300);
  q2.addPeer(3);
  q2.dispose();
  q.dispose();
  assert.equal(clock.count(), 0);
  assert.equal(clock2.count(), 0);
});
