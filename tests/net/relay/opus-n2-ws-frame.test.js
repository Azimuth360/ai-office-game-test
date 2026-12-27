import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { duplexPair } from 'node:stream';
import { NET } from '../../../src/contracts/net.js';
import {
  CLOSE, WS_LIMITS, acceptKey, acceptWebSocket, checkHandshake, createFrameReader, encodeClose, encodeFrame, encodeText,
  refuseUpgrade,
} from '../../../tools/relay/ws-frame.mjs';

// No sockets here: bytes go straight to the parser, or through node:http over an in-memory stream.

const bytes = (...parts) => Buffer.concat(parts.map((p) => (typeof p === 'number' ? Buffer.from([p]) : Buffer.from(p))));

/** A masked frame, as a client sends it. */
function client(opcode, payload = '', { fin = true, mask = [0x37, 0xfa, 0x21, 0x3d], rsv = 0, lengthAs = null } = {}) {
  const data = Buffer.from(payload);
  const kind = lengthAs ?? (data.length < 126 ? 7 : data.length < 65536 ? 16 : 64);
  const length = kind === 7 ? Buffer.from([0x80 | data.length])
    : kind === 16 ? Buffer.from([0xfe, data.length >> 8, data.length & 255])
      : (() => { const b = Buffer.alloc(9); b[0] = 0xff; b.writeBigUInt64BE(BigInt(data.length), 1); return b; })();
  return bytes((fin ? 0x80 : 0) | rsv | opcode, length, mask, data.map((b, i) => b ^ mask[i & 3]));
}

const read = (chunk, options) => createFrameReader(options).push(chunk);
const errorOf = (chunk, options) => {
  const [item, ...rest] = read(chunk, options);
  assert.equal(rest.length, 0, 'an error is the last item');
  assert.equal(item?.type, 'error');
  return item.code;
};
const closePayload = (code, reason = '') => bytes(code >> 8, code & 255, reason);

function random(seed) {
  let s = seed;
  return (n) => { s = (Math.imul(s, 1103515245) + 12345) >>> 0; return (s >>> 8) % n; };
}

test('RFC 6455 examples: accept key, masked text, and unmasked server frames', () => {
  assert.equal(acceptKey('dGhlIHNhbXBsZSBub25jZQ=='), 's3pPLMBiTxaQ9kYGzzhZRbK+xOo=');
  assert.deepEqual(read(bytes(0x81, 0x85, 0x37, 0xfa, 0x21, 0x3d, 0x7f, 0x9f, 0x4d, 0x51, 0x58)), [{ type: 'text', text: 'Hello' }]);
  assert.deepEqual(encodeText('Hello'), bytes(0x81, 0x05, 0x48, 0x65, 0x6c, 0x6c, 0x6f));
  assert.deepEqual(read(bytes(0x8a, 0x85, 0x37, 0xfa, 0x21, 0x3d, 0x7f, 0x9f, 0x4d, 0x51, 0x58)), [{ type: 'pong' }]);
  assert.deepEqual(encodeFrame(0x9, Buffer.from('Hello')), bytes(0x89, 0x05, 'Hello'));
  for (const [length, head] of [[125, [0x81, 125]], [126, [0x81, 126, 0, 126]], [65535, [0x81, 126, 255, 255]]]) {
    const frame = encodeText('x'.repeat(length));
    assert.deepEqual([...frame.subarray(0, head.length)], head);
    assert.equal(frame.length, head.length + length);
  }
  assert.deepEqual(encodeFrame(0x2, Buffer.alloc(256)).subarray(0, 4), bytes(0x82, 0x7e, 0x01, 0x00));
  assert.deepEqual(encodeFrame(0x2, Buffer.alloc(65536)).subarray(0, 10), bytes(0x82, 0x7f, 0, 0, 0, 0, 0, 1, 0, 0));
});

test('every length form is read, however the bytes are cut', () => {
  const next = random(5);
  for (const length of [0, 1, 125, 126, 127, 4096, 65535, 65536, 70000]) {
    const text = Array.from({ length }, (_, i) => String.fromCharCode(97 + (i % 26))).join('');
    const stream = bytes(client(1, text), client(9, 'hi'), client(1, 'after'));
    for (const largest of [stream.length, 1000, 3]) {
      if (largest === 3 && length > 5000) continue;
      const reader = createFrameReader({ maxMessageBytes: 100000 });
      const items = [];
      for (let i = 0; i < stream.length;) {
        const end = i + 1 + next(largest);
        items.push(...reader.push(stream.subarray(i, end)));
        i = end;
      }
      assert.deepEqual(items, [{ type: 'text', text }, { type: 'ping', data: Buffer.from('hi') }, { type: 'text', text: 'after' }]);
      assert.equal(reader.frames, 3);
    }
  }
});

test('split messages are joined, with control frames in between and characters cut in half', () => {
  const euro = Buffer.from('a€😀b');
  const pieces = bytes(client(1, euro.subarray(0, 2), { fin: false }), client(10), client(0, '', { fin: false }),
    client(0, euro.subarray(2, 6), { fin: false }), client(9, 'x'), client(0, euro.subarray(6)), client(1, 'next'));
  assert.deepEqual(read(pieces), [
    { type: 'pong' }, { type: 'ping', data: Buffer.from('x') }, { type: 'text', text: 'a€😀b' }, { type: 'text', text: 'next' },
  ]);
});

test('ping data is a copy, so a later frame cannot change it', () => {
  const [a, b] = read(bytes(client(9, 'one'), client(9, 'two')));
  assert.equal(a.data.toString(), 'one');
  assert.equal(b.data.toString(), 'two');
});

test('protocol mistakes end with 1002', () => {
  const cases = {
    'not masked': bytes(0x81, 0x05, 'Hello'),
    'first reserved bit': client(1, 'x', { rsv: 0x40 }),
    'last reserved bit': client(1, 'x', { rsv: 0x10 }),
    'unknown data opcode': client(3, 'x'),
    'unknown control opcode': client(11, 'x'),
    'split ping': client(9, 'x', { fin: false }),
    'long ping': client(9, 'x'.repeat(126)),
    'continuation of nothing': client(0, 'x'),
    'new message inside a split one': bytes(client(1, 'x', { fin: false }), client(1, 'y')),
    '16-bit length for a short payload': client(1, 'x'.repeat(125), { lengthAs: 16 }),
    '64-bit length for a short payload': client(1, 'x'.repeat(200), { lengthAs: 64 }),
    'length with the top bit set': bytes(0x81, 0xff, 0x80, 0, 0, 0, 0, 1, 0, 0, 1, 2, 3, 4),
    'one-byte close': client(8, 'x'),
    'reserved close code': client(8, closePayload(1005)),
    'close code 999': client(8, closePayload(999)),
    'close code 1015': client(8, closePayload(1015)),
    'close code 2999': client(8, closePayload(2999)),
    'close code 5000': client(8, closePayload(5000)),
  };
  for (const [name, chunk] of Object.entries(cases)) assert.equal(errorOf(chunk), CLOSE.protocol, name);
});

test('binary is 1003 and broken UTF-8 is 1007', () => {
  assert.equal(errorOf(client(2, 'x')), CLOSE.unsupported);
  for (const bad of [[0xff], [0xc0, 0x80], [0xed, 0xa0, 0x80], [0xf4, 0x90, 0x80, 0x80], [0xe2, 0x82]]) {
    assert.equal(errorOf(client(1, bad)), CLOSE.badText);
  }
  assert.equal(errorOf(client(8, bytes(closePayload(1000), 0xff))), CLOSE.badText);
  assert.deepEqual(read(client(1, '\ufeffx')), [{ type: 'text', text: '\ufeffx' }], 'a byte order mark is kept');
});

test('oversized messages are refused from the header alone, whole or in pieces', () => {
  const max = 1000;
  assert.equal(read(client(1, 'x'.repeat(max)), { maxMessageBytes: max })[0].type, 'text');
  const header = client(1, 'x'.repeat(max + 1)).subarray(0, 8);
  assert.equal(errorOf(header, { maxMessageBytes: max }), CLOSE.tooBig);
  assert.equal(errorOf(bytes(0x81, 0xff, 0x00, 0x1f, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 1, 2, 3, 4)), CLOSE.tooBig);
  assert.equal(errorOf(bytes(0x81, 0xff, 0, 0, 0, 1, 0, 1, 0, 0, 1, 2, 3, 4), { maxMessageBytes: 100000 }), CLOSE.tooBig, '4 GB and a bit');
  assert.equal(errorOf(bytes(client(1, 'x'.repeat(600), { fin: false }), client(0, 'x'.repeat(401)).subarray(0, 8)),
    { maxMessageBytes: max }), CLOSE.tooBig);
  const joined = read(bytes(client(1, 'x'.repeat(600), { fin: false }), client(0, 'x'.repeat(400)), client(1, 'y'.repeat(max))),
    { maxMessageBytes: max });
  assert.deepEqual(joined.map((item) => item.text.length), [max, max], 'the count starts again for each message');
  assert.equal(WS_LIMITS.maxMessageBytes, NET.maxMessageBytes);
});

test('nothing is read after a close or an error', () => {
  const reader = createFrameReader();
  assert.deepEqual(reader.push(bytes(client(8, closePayload(3000, 'bye')), client(1, 'late'))), [{ type: 'close', code: 3000, reason: 'bye' }]);
  assert.deepEqual(reader.push(client(1, 'later')), []);
  assert.deepEqual(read(client(8)), [{ type: 'close', code: null, reason: '' }]);
  const broken = createFrameReader();
  assert.equal(broken.push(bytes(client(3), client(1, 'late'))).length, 1);
  assert.deepEqual(broken.push(client(1, 'later')), []);
});

test('random bytes never throw, and cutting them differently never changes the result', () => {
  const next = random(2026);
  for (let round = 0; round < 1500; round++) {
    const parts = [];
    for (let i = 1 + next(5); i > 0; i--) {
      const payload = Buffer.from(Array.from({ length: next(140) }, () => (next(4) ? 97 + next(26) : next(256))));
      parts.push(client([0, 1, 1, 1, 8, 9, 10, next(16)][next(8)], payload, { fin: next(4) > 0, mask: [next(256), next(256), next(256), next(256)] }));
    }
    const stream = bytes(...parts);
    for (let i = next(3); i > 0; i--) stream[next(stream.length)] = next(256);
    const whole = read(stream, { maxMessageBytes: 300 });
    const reader = createFrameReader({ maxMessageBytes: 300 });
    const cut = [];
    for (let i = 0; i < stream.length;) { const end = i + 1 + next(20); cut.push(...reader.push(stream.subarray(i, end))); i = end; }
    assert.deepEqual(cut, whole);
    const last = whole.findIndex((item) => item.type === 'error' || item.type === 'close');
    assert.ok(last === -1 || last === whole.length - 1);
  }
});

test('close frames: codes are checked and long reasons are cut between characters', () => {
  assert.deepEqual(encodeClose(1000, 'bye'), bytes(0x88, 5, 0x03, 0xe8, 'bye'));
  for (const code of [999, 1004, 1005, 1006, 1015, 2000, 5000, 1000.5, NaN]) assert.throws(() => encodeClose(code), RangeError);
  const long = encodeClose(1008, '€'.repeat(60));
  assert.equal(long[1], 2 + 123);
  assert.equal(encodeClose(1008, `ab${'€'.repeat(60)}`).subarray(4).toString(), `ab${'€'.repeat(40)}`);
});

const goodHeaders = {
  host: 'x', upgrade: 'websocket', connection: 'keep-alive, Upgrade', 'sec-websocket-key': 'dGhlIHNhbXBsZSBub25jZQ==',
  'sec-websocket-version': '13',
};

test('the handshake accepts browsers and refuses everything else', () => {
  const request = (over = {}, headers = {}) => ({ method: 'GET', httpVersion: '1.1', headers: { ...goodHeaders, ...headers }, ...over });
  assert.deepEqual(checkHandshake(request()), { ok: true, accept: 's3pPLMBiTxaQ9kYGzzhZRbK+xOo=' });
  assert.equal(checkHandshake(request({}, { upgrade: 'WebSocket' })).ok, true);
  const status = (...args) => checkHandshake(request(...args)).status;
  assert.equal(status({ method: 'POST' }), 400);
  assert.equal(status({ httpVersion: '1.0' }), 400);
  assert.equal(status({}, { upgrade: 'h2c' }), 400);
  assert.equal(status({}, { connection: 'keep-alive' }), 400);
  for (const key of [undefined, '', 'short', 'dGhlIHNhbXBsZSBub25jZQ', 'dGhlIHNhbXBsZSBub25jZR==', 'dGhlIHNhbXBsZSBub25jZQ==, x']) {
    assert.equal(status({}, { 'sec-websocket-key': key }), 400);
  }
  assert.equal(status({}, { 'sec-websocket-version': '8' }), 426);
  assert.equal(status({}, { 'sec-websocket-version': undefined }), 426);
});

// ---- Whole connections, through node:http, without a network ----

const settle = async (rounds = 6) => { for (let i = 0; i < rounds; i++) await new Promise((r) => setImmediate(r)); };

/** Starts one client on a fresh http server. `log` records what the server side saw. */
async function connect({ options = {}, first = [], headers = goodHeaders, handlers = {} } = {}) {
  const [near, far] = duplexPair();
  const log = [];
  let conn;
  const server = http.createServer();
  server.on('upgrade', (req, socket, head) => {
    let inside = true;
    conn = acceptWebSocket(req, socket, head, {
      onMessage: (text) => { assert.equal(inside, false); log.push(text); handlers.onMessage?.(text, conn); },
      onClose: (code, reason) => { assert.equal(inside, false); log.push([code, reason]); },
    }, options);
    inside = false;
  });
  let received = Buffer.alloc(0);
  let ended = false;
  far.on('data', (chunk) => { received = Buffer.concat([received, chunk]); });
  far.on('end', () => { ended = true; });
  far.on('error', () => {});
  server.emit('connection', near);
  const request = `GET / HTTP/1.1\r\n${Object.entries(headers).map(([k, v]) => `${k}: ${v}\r\n`).join('')}\r\n`;
  far.write(bytes(request, ...first));
  await settle();
  const split = received.indexOf('\r\n\r\n') + 4;
  const reply = received.subarray(0, split).toString();
  received = received.subarray(split);
  return {
    conn, log, far, near, reply,
    /** Bytes the server sent since the last call. */
    take: () => { const out = received; received = Buffer.alloc(0); return out; },
    ended: () => ended,
  };
}

test('a full connection: handshake, first bytes with the request, messages both ways, ping, orderly close', async () => {
  const c = await connect({ first: [client(1, 'early')] });
  assert.match(c.reply, /^HTTP\/1\.1 101 /);
  assert.match(c.reply, /\r\nSec-WebSocket-Accept: s3pPLMBiTxaQ9kYGzzhZRbK\+xOo=\r\n/);
  assert.doesNotMatch(c.reply, /extensions|protocol:/i);
  assert.deepEqual(c.log, ['early']);
  assert.equal(c.conn.send('héllo'), true);
  c.far.write(bytes(client(1, 'one'), client(9, 'p'), client(1, 'two')));
  await settle();
  assert.deepEqual(c.log, ['early', 'one', 'two']);
  assert.deepEqual(c.take(), bytes(encodeText('héllo'), 0x8a, 1, 'p'));
  c.far.write(bytes(client(8, closePayload(1001, 'tab')), client(1, 'late')));
  await settle();
  assert.deepEqual(c.log.slice(3), [[1001, 'tab']]);
  assert.deepEqual(c.take(), encodeClose(1001, 'tab'));
  assert.equal(c.ended(), true);
  assert.equal(c.conn.isOpen(), false);
  assert.equal(c.conn.send('x'), false);
  c.conn.close();
  c.conn.heartbeat();
  c.conn.terminate();
  c.far.end();
  await settle();
  assert.equal(c.near.destroyed, true);
  assert.equal(c.log.length, 4, 'onClose runs once');
});

test('closing from inside a message stops the messages behind it', async () => {
  const c = await connect({ handlers: { onMessage: (text, conn) => conn.close(CLOSE.policy, 'bad message') } });
  c.far.write(bytes(client(1, 'a'), client(1, 'b'), client(9, 'x')));
  await settle();
  assert.deepEqual(c.log, ['a', [1008, 'bad message']]);
  assert.deepEqual(c.take(), encodeClose(1008, 'bad message'));
  c.far.end();
});

test('a protocol mistake sends the close code; earlier messages in the same chunk still count', async () => {
  const c = await connect();
  c.far.write(bytes(client(1, 'ok'), client(2, 'binary')));
  await settle();
  assert.deepEqual(c.log, ['ok', [1003, 'text only']]);
  assert.deepEqual(c.take(), encodeClose(1003, 'text only'));
  c.far.end();
});

test('a client that ignores the close frame is cut off in time', async () => {
  const c = await connect({ options: { closeWithinMs: 5 } });
  c.conn.close(1000, 'done');
  await new Promise((r) => { c.near.once('close', r); });
  assert.equal(c.near.destroyed, true);
  assert.deepEqual(c.log, [[1000, 'done']]);
});

test('onClose never runs inside send, close, heartbeat or terminate', async () => {
  for (const act of [(c) => c.close(), (c) => c.terminate(), (c) => { c.heartbeat(); c.heartbeat(); }, (c) => c.send('x'.repeat(2000))]) {
    const c = await connect({ options: { maxBufferedBytes: 1000 } });
    act(c.conn);
    assert.deepEqual(c.log, []);
    assert.equal(c.conn.isOpen(), false);
    await settle();
    assert.equal(c.log.length, 1);
    c.far.destroy();
  }
});

test('a client that vanishes without a close frame is reported once', async () => {
  for (const vanish of [(c) => c.far.end(), (c) => c.near.destroy(new Error('reset'))]) {
    const c = await connect();
    vanish(c);
    await settle();
    assert.equal(c.log.length, 1);
    assert.equal(c.log[0][0], 1006);
    assert.equal(c.near.destroyed, true);
  }
});

test('a client that stops reading is cut off instead of filling memory', async () => {
  const c = await connect({ options: { maxBufferedBytes: 50000 } });
  c.far.pause();
  let sent = 0;
  while (c.conn.send('x'.repeat(1000)) && sent < 1000) sent += 1;
  assert.ok(sent >= 40 && sent <= 50 + 70, `${sent} messages were accepted`);
  await settle();
  assert.deepEqual(c.log, [[1006, 'too slow']]);
});

test('heartbeat pings a quiet client once, and any reply keeps it alive', async () => {
  const c = await connect();
  c.conn.heartbeat();
  await settle();
  assert.deepEqual(c.take(), bytes(0x89, 0));
  c.far.write(client(10));
  await settle();
  c.conn.heartbeat();
  assert.equal(c.conn.isOpen(), true);
  c.conn.heartbeat();
  assert.equal(c.conn.isOpen(), false);
  await settle();
  assert.deepEqual(c.log, [[1006, 'no answer']]);
});

test('a flood of tiny frames is stopped, and a steady stream is not', async () => {
  let t = 0;
  const options = { now: () => t, framesPerSecond: 100, frameBurst: 50 };
  const flood = await connect({ options });
  flood.far.write(bytes(...Array.from({ length: 51 }, () => client(9))));
  await settle();
  assert.deepEqual(flood.log, [[1008, 'too fast']]);
  assert.deepEqual(flood.take(), encodeClose(1008, 'too fast'));
  flood.far.end();
  const steady = await connect({ options });
  for (let i = 0; i < 40; i++) {
    t += 100;
    steady.far.write(bytes(...Array.from({ length: 10 }, () => client(1, 'x'))));
    await settle(3);
  }
  assert.equal(steady.log.length, 400);
  assert.equal(steady.conn.isOpen(), true);
  steady.far.destroy();
  const tooMuch = await connect({ options });
  for (let i = 0; i < 20; i++) {
    t += 100;
    tooMuch.far.write(bytes(...Array.from({ length: 20 }, () => client(1, 'x'))));
    await settle(3);
  }
  assert.deepEqual(tooMuch.log.at(-1), [1008, 'too fast'], 'twice the rate uses up the burst');
  tooMuch.far.end();
});

test('refused handshakes get a plain HTTP answer and no connection', async () => {
  const c = await connect({ headers: { ...goodHeaders, 'sec-websocket-version': '8' } });
  assert.equal(c.conn, null);
  assert.match(c.reply, /^HTTP\/1\.1 426 Upgrade Required\r\nSec-WebSocket-Version: 13\r\n/);
  assert.equal(c.near.destroyed, true);
  const bad = await connect({ headers: { ...goodHeaders, 'sec-websocket-key': 'nope' } });
  assert.match(bad.reply, /^HTTP\/1\.1 400 /);
  assert.deepEqual(bad.log, []);
  const [near, far] = duplexPair();
  let text = '';
  far.on('data', (chunk) => { text += chunk; });
  refuseUpgrade(near, 503);
  await settle();
  assert.match(text, /^HTTP\/1\.1 503 Service Unavailable\r\n/);
});
