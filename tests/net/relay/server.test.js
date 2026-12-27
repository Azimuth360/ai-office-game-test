import test from 'node:test';
import assert from 'node:assert/strict';
import { duplexPair } from 'node:stream';
import { NET } from '../../../src/contracts/net.js';
import { CLOSE } from '../../../tools/relay/ws-frame.mjs';
import { RELAY_LIMITS } from '../../../tools/relay/rooms.mjs';
import { createRelay } from '../../../tools/relay/server.mjs';

// No sockets here: requests and frames travel through in-memory duplex streams, as in the framing tests.

const bytes = (...parts) => Buffer.concat(parts.map((part) => (Buffer.isBuffer(part) ? part : Buffer.from(part))));

const goodHeaders = {
  host: 'relay.test', upgrade: 'websocket', connection: 'keep-alive, Upgrade',
  'sec-websocket-key': 'dGhlIHNhbXBsZSBub25jZQ==', 'sec-websocket-version': '13',
};

const MASK = [0x37, 0xfa, 0x21, 0x3d];

/** A masked client frame. */
function clientFrame(opcode, payload = '') {
  const data = Buffer.isBuffer(payload) ? payload : Buffer.from(payload, 'utf8');
  const length = data.length;
  const head = length < 126
    ? Buffer.from([0x80 | opcode, 0x80 | length])
    : length < 65536
      ? Buffer.from([0x80 | opcode, 0x80 | 126, length >> 8, length & 255])
      : (() => {
        const h = Buffer.alloc(10);
        h[0] = 0x80 | opcode;
        h[1] = 0x80 | 127;
        h.writeBigUInt64BE(BigInt(length), 2);
        return h;
      })();
  const frame = Buffer.alloc(head.length + 4 + length);
  head.copy(frame, 0);
  Buffer.from(MASK).copy(frame, head.length);
  for (let i = 0; i < length; i++) frame[head.length + 4 + i] = data[i] ^ MASK[i & 3];
  return frame;
}

const closePayload = (code, reason = '') => bytes([code >> 8, code & 255], reason);

/** Splits server-to-client frames, which must be unmasked. */
function serverFrames(buffer) {
  const frames = [];
  let offset = 0;
  while (offset < buffer.length) {
    const first = buffer[offset];
    const second = buffer[offset + 1];
    assert.equal(second & 0x80, 0, 'server frames are unmasked');
    const opcode = first & 0x0f;
    let length = second & 0x7f;
    let header = 2;
    if (length === 126) { length = buffer.readUInt16BE(offset + 2); header = 4; }
    else if (length === 127) { length = Number(buffer.readBigUInt64BE(offset + 2)); header = 10; }
    const payload = buffer.subarray(offset + header, offset + header + length);
    if (opcode === 1) frames.push({ type: 'text', text: payload.toString('utf8') });
    else if (opcode === 8) {
      frames.push({
        type: 'close',
        code: payload.length >= 2 ? payload.readUInt16BE(0) : null,
        reason: payload.subarray(2).toString('utf8'),
      });
    } else if (opcode === 9) frames.push({ type: 'ping' });
    else frames.push({ type: 'other', opcode });
    offset += header + length;
  }
  return frames;
}

const settle = async (rounds = 8) => {
  for (let i = 0; i < rounds; i++) await new Promise((resolve) => setImmediate(resolve));
};

const fakeTimers = () => {
  let nextId = 1;
  const active = new Map();
  const setInterval = (callback, ms) => {
    const id = nextId++;
    active.set(id, { callback, ms });
    return id;
  };
  const clearInterval = (id) => { active.delete(id); };
  return { setInterval, clearInterval, active };
};

function makeRelay(t, { start = 1000000, ...options } = {}) {
  const timers = fakeTimers();
  let time = start;
  const lines = [];
  const relay = createRelay({
    now: options.now ?? (() => time),
    setInterval: timers.setInterval,
    clearInterval: timers.clearInterval,
    sweepIntervalMs: options.sweepIntervalMs ?? 1000,
    heartbeatIntervalMs: options.heartbeatIntervalMs ?? 15000,
    log: options.log ?? ((line) => lines.push(line)),
  });
  t.after(async () => {
    relay.stop();
    await settle(2);
  });
  return { relay, timers, lines, advance: (ms) => { time += ms; } };
}

async function connect(t, relay, { first = [], headers = goodHeaders } = {}) {
  const [near, far] = duplexPair();
  let received = Buffer.alloc(0);
  let ended = false;
  far.on('data', (chunk) => { received = Buffer.concat([received, chunk]); });
  far.on('end', () => { ended = true; });
  far.on('error', () => {});
  near.on('error', () => {});
  t.after(async () => {
    far.destroy();
    near.destroy();
    await settle(2);
  });
  relay.server.emit('connection', near);
  const request = `GET / HTTP/1.1\r\n${Object.entries(headers).map(([k, v]) => `${k}: ${v}\r\n`).join('')}\r\n`;
  far.write(bytes(request, ...first));
  await settle();
  const split = received.indexOf('\r\n\r\n') + 4;
  const reply = received.subarray(0, split).toString('utf8');
  received = received.subarray(split);
  const client = {
    near,
    far,
    reply,
    take: () => { const out = received; received = Buffer.alloc(0); return out; },
    frames: async (rounds = 8) => { await settle(rounds); return serverFrames(client.take()); },
    sendJson: (msg) => { far.write(clientFrame(1, JSON.stringify(msg))); },
    sendRaw: (text) => { far.write(clientFrame(1, text)); },
    ended: () => ended,
  };
  return client;
}

const hello = (over = {}) => ({
  type: 'hello', protocol: NET.protocol, contract: 1, rulesHash: 'rules-a', room: null, seats: 1, ...over,
});
const parsed = (frame) => JSON.parse(frame.text);

/** Opens a room with peer 0 and joins it with peer 1, draining the join traffic. */
async function setupRoom(t, relay, hooks = {}) {
  const a = await connect(t, relay);
  a.sendJson(hello());
  const aWelcome = await a.frames();
  const code = parsed(aWelcome[0]).msg.room;
  const b = await connect(t, relay);
  b.sendJson(hello({ room: code }));
  await settle();
  const bJoin = serverFrames(b.take());
  assert.equal(parsed(bJoin[0]).msg.type, 'welcome');
  assert.equal(parsed(bJoin[0]).msg.peer, 1);
  a.take();
  return { a, b, code };
}

test('create a room, join it, and relay a message to the other peer', async (t) => {
  const { relay } = makeRelay(t);
  assert.equal(relay.server.listening, false, 'importing or creating must not listen');

  const a = await connect(t, relay);
  assert.match(a.reply, /^HTTP\/1\.1 101 /);
  a.sendJson(hello());
  const aWelcome = await a.frames();
  assert.equal(aWelcome.length, 1);
  const welcome = parsed(aWelcome[0]);
  assert.equal(aWelcome[0].type, 'text');
  assert.equal(welcome.from, -1);
  assert.equal(welcome.msg.type, 'welcome');
  assert.equal(welcome.msg.peer, 0);
  assert.deepEqual(welcome.msg.seats, [0]);
  const code = welcome.msg.room;

  const b = await connect(t, relay);
  b.sendJson(hello({ room: code }));
  await settle();
  const bJoin = serverFrames(b.take());
  const aJoin = serverFrames(a.take());
  assert.deepEqual(bJoin.map(parsed), [
    { from: -1, msg: { type: 'welcome', peer: 1, room: code, seats: [1] } },
    { from: 0, msg: { type: 'hello', protocol: NET.protocol, contract: 1, rulesHash: 'rules-a', room: code, seats: 1 } },
  ]);
  assert.deepEqual(aJoin.map(parsed), [
    { from: 1, msg: { type: 'hello', protocol: NET.protocol, contract: 1, rulesHash: 'rules-a', room: code, seats: 1 } },
  ]);

  const hash = { type: 'hash', tick: 60, hash: 'deadbeef' };
  a.sendJson(hash);
  await settle();
  const bMessage = serverFrames(b.take());
  assert.equal(bMessage.length, 1);
  assert.deepEqual(parsed(bMessage[0]), { from: 0, msg: hash });
  assert.deepEqual(a.take(), Buffer.alloc(0), 'the sender does not get its own message back');
});

test('ordinary HTTP requests get 404, nothing listens on import, and startup logs only counts', async (t) => {
  const { relay, lines } = makeRelay(t);
  assert.equal(relay.server.listening, false, 'createRelay must not listen');

  const [near, far] = duplexPair();
  let text = '';
  far.on('data', (chunk) => { text += chunk; });
  near.on('error', () => {});
  far.on('error', () => {});
  t.after(async () => {
    far.destroy();
    near.destroy();
    await settle(2);
  });
  relay.server.emit('connection', near);
  far.write('GET / HTTP/1.1\r\nHost: relay.test\r\nConnection: close\r\n\r\n');
  await settle();
  assert.match(text, /^HTTP\/1\.1 404 Not Found\r\n/);
  assert.equal(relay.server.listening, false);

  relay.server.emit('listening');
  assert.equal(lines.length, 1);
  assert.match(lines[0], /port 8787/);
  assert.match(lines[0], /rooms 0, connections 0/);
  assert.doesNotMatch(lines[0], /relay\.test|127\.0\.0\.1|\b[BCDFGHJKLMNPQRSTVWXZ23456789]{5}\b/);
});

test('saying bye tells the room and closes the sender with the normal code', async (t) => {
  const { relay } = makeRelay(t);
  const { a, b } = await setupRoom(t, relay);
  a.sendJson({ type: 'bye' });
  await settle();
  assert.deepEqual(serverFrames(b.take()).map(parsed), [{ from: 0, msg: { type: 'bye' } }]);
  assert.deepEqual(serverFrames(a.take()), [{ type: 'close', code: CLOSE.normal, reason: 'bye' }]);
  assert.equal(b.near.destroyed, false);
});

test('a refusal text arrives before its close frame', async (t) => {
  const { relay } = makeRelay(t);
  const c = await connect(t, relay);
  c.sendJson(hello({ room: 'ZZZZZ' }));
  await settle();
  const frames = serverFrames(c.take());
  assert.equal(frames.length, 2);
  assert.equal(frames[0].type, 'text');
  assert.deepEqual(parsed(frames[0]), { from: -1, msg: { type: 'refused', reason: 'no room' } });
  assert.deepEqual(frames[1], { type: 'close', code: CLOSE.policy, reason: 'no room' });
  assert.equal(frames[1].code, 1008);
});

test('a client vanishing without a close frame sends bye to the room', async (t) => {
  const { relay } = makeRelay(t);
  const { a, b } = await setupRoom(t, relay);
  b.far.end();
  await settle();
  assert.deepEqual(serverFrames(a.take()).map(parsed), [{ from: 1, msg: { type: 'bye' } }]);
  assert.equal(a.near.destroyed, false);
});

test("'bad message' closes with 1008 and tells the room", async (t) => {
  const { relay } = makeRelay(t);
  const { a, b } = await setupRoom(t, relay);
  b.sendRaw('{');
  await settle();
  assert.deepEqual(serverFrames(b.take()), [{ type: 'close', code: CLOSE.policy, reason: 'bad message' }]);
  assert.equal(serverFrames(b.take()).length, 0);
  assert.deepEqual(serverFrames(a.take()).map(parsed), [{ from: 1, msg: { type: 'bye' } }]);
});

test('a receive that throws closes only that client and the relay keeps serving', async (t) => {
  const timers = fakeTimers();
  let time = 1000000;
  let explode = false;
  const relay = createRelay({
    now: () => {
      if (explode) throw new Error('clock failed');
      return time;
    },
    setInterval: timers.setInterval,
    clearInterval: timers.clearInterval,
    log: () => {},
  });
  t.after(async () => {
    relay.stop();
    await settle(2);
  });
  const { a, b, code } = await setupRoom(t, relay);

  explode = true;
  b.sendJson({ type: 'hash', tick: 1, hash: 'abc' });
  await settle();
  assert.deepEqual(serverFrames(b.take()), [{ type: 'close', code: CLOSE.policy, reason: 'bad message' }]);
  assert.deepEqual(serverFrames(a.take()).map(parsed), [{ from: 1, msg: { type: 'bye' } }]);
  explode = false;

  const c = await connect(t, relay);
  c.sendJson(hello({ room: code }));
  await settle();
  const cJoin = serverFrames(c.take());
  assert.equal(parsed(cJoin[0]).msg.type, 'welcome');
  assert.equal(parsed(cJoin[0]).msg.peer, 1);
  assert.deepEqual(serverFrames(a.take()).map(parsed), [
    { from: 1, msg: { type: 'hello', protocol: NET.protocol, contract: 1, rulesHash: 'rules-a', room: code, seats: 1 } },
  ]);
  assert.equal(a.near.destroyed, false);
});

test('the sweep timer runs every second and drops a connection that never said hello', async (t) => {
  const { relay, timers, advance } = makeRelay(t);
  const sweep = [...timers.active.values()].find((timer) => timer.ms === 1000);
  assert.ok(sweep, 'a 1 second sweep timer is registered');
  assert.equal(timers.active.size, 2);
  const silent = await connect(t, relay);
  advance(RELAY_LIMITS.helloWithinMs - 1);
  sweep.callback();
  await settle();
  assert.deepEqual(serverFrames(silent.take()), []);
  advance(1);
  sweep.callback();
  await settle();
  assert.deepEqual(serverFrames(silent.take()), [{ type: 'close', code: CLOSE.policy, reason: 'timeout' }]);
});

test('the heartbeat timer pings every connection and drops one that stays silent', async (t) => {
  const { relay, timers } = makeRelay(t);
  const heartbeat = [...timers.active.values()].find((timer) => timer.ms === 15000);
  assert.ok(heartbeat, 'a 15 second heartbeat timer is registered');
  const a = await connect(t, relay);
  const b = await connect(t, relay);

  heartbeat.callback();
  await settle();
  assert.deepEqual(serverFrames(a.take()), [{ type: 'ping' }]);
  assert.deepEqual(serverFrames(b.take()), [{ type: 'ping' }]);

  b.far.write(clientFrame(10));
  await settle();
  heartbeat.callback();
  await settle();
  assert.equal(a.near.destroyed, true);
  assert.equal(b.near.destroyed, false);
  assert.deepEqual(serverFrames(a.take()), []);
  assert.deepEqual(serverFrames(b.take()), [{ type: 'ping' }]);
});

test('stop clears the timers, closes every connection with goingAway, and closes the server', async (t) => {
  const { relay, timers } = makeRelay(t);
  const { a, b } = await setupRoom(t, relay);
  assert.equal(timers.active.size, 2);
  let closeCalls = 0;
  const originalClose = relay.server.close;
  relay.server.close = () => {
    closeCalls += 1;
    return originalClose.call(relay.server);
  };

  relay.stop();
  assert.equal(timers.active.size, 0);
  assert.equal(closeCalls, 1);
  await settle();
  assert.deepEqual(serverFrames(a.take()), [{ type: 'close', code: CLOSE.goingAway, reason: 'shutdown' }]);
  assert.deepEqual(serverFrames(b.take()), [{ type: 'close', code: CLOSE.goingAway, reason: 'shutdown' }]);

  relay.stop();
  assert.equal(closeCalls, 1, 'stop is safe to call twice');
  assert.equal(timers.active.size, 0);
});
