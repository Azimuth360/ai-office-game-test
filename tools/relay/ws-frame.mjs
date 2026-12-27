// WebSocket server protocol (RFC 6455) on top of node:http: handshake, frame parsing, frame writing, closing.
// Text messages only, no extensions. It keeps nothing, logs nothing and knows nothing about rooms.
//
// Everything a client sends is untrusted. Its first mistake ends the connection with the close code the RFC names,
// and the size limit is checked against a frame's header, before any of its payload is stored.
import { createHash } from 'node:crypto';
import { NET } from '../../src/contracts/net.js';

/** Close codes used here or useful to the caller. */
export const CLOSE = Object.freeze({
  normal: 1000, goingAway: 1001, protocol: 1002, unsupported: 1003, badText: 1007, policy: 1008, tooBig: 1009,
});

/** Defaults for acceptWebSocket. */
export const WS_LIMITS = Object.freeze({
  maxMessageBytes: NET.maxMessageBytes, // incoming, after joining split frames
  maxBufferedBytes: 262144, // unsent bytes before a client counts as stuck
  framesPerSecond: 1000, // frames of every kind; the room manager's own limit counts whole messages
  frameBurst: 2000,
  closeWithinMs: 2000, // then the socket is cut, whether or not the client answered
});

const OP = Object.freeze({ more: 0, text: 1, binary: 2, close: 8, ping: 9, pong: 10 });
const GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';
const EMPTY = Buffer.alloc(0);

/** The Sec-WebSocket-Accept value for a Sec-WebSocket-Key. */
export const acceptKey = (key) => createHash('sha1').update(key + GUID).digest('base64');

const hasToken = (header, token) => typeof header === 'string'
  && header.split(',').some((part) => part.trim().toLowerCase() === token);

/**
 * Checks an upgrade request. Pure.
 * @param {{ method?: string, httpVersion?: string, headers: Record<string, any> }} req
 * @returns {{ ok: true, accept: string } | { ok: false, status: number }}
 */
export function checkHandshake(req) {
  const { headers } = req;
  if (req.method !== 'GET' || req.httpVersion !== '1.1') return { ok: false, status: 400 };
  if (!hasToken(headers.upgrade, 'websocket') || !hasToken(headers.connection, 'upgrade')) return { ok: false, status: 400 };
  const key = headers['sec-websocket-key'];
  if (typeof key !== 'string' || !/^[A-Za-z0-9+/]{21}[AQgw]==$/.test(key)) return { ok: false, status: 400 };
  if (headers['sec-websocket-version'] !== '13') return { ok: false, status: 426 };
  return { ok: true, accept: acceptKey(key) };
}

/** One unmasked, unsplit frame, as a server must send it. */
export function encodeFrame(opcode, payload = EMPTY) {
  const length = payload.length;
  const head = length < 126 ? 2 : length < 65536 ? 4 : 10;
  const frame = Buffer.allocUnsafe(head + length);
  frame[0] = 0x80 | opcode;
  if (head === 2) frame[1] = length;
  else if (head === 4) { frame[1] = 126; frame.writeUInt16BE(length, 2); }
  else { frame[1] = 127; frame.writeBigUInt64BE(BigInt(length), 2); }
  frame.set(payload, head);
  return frame;
}

export const encodeText = (text) => encodeFrame(OP.text, Buffer.from(text, 'utf8'));

/** Codes that may appear in a close frame. 1004 to 1006 and 1015 are reserved for other uses. */
const isCloseCode = (code) => (code >= 1000 && code <= 1014 && !(code >= 1004 && code <= 1006))
  || (code >= 3000 && code <= 4999);

/** A close frame. The reason is shortened to the 123 bytes that fit, without splitting a character. */
export function encodeClose(code = CLOSE.normal, reason = '') {
  if (!Number.isInteger(code) || !isCloseCode(code)) throw new RangeError(`websocket: close code ${code} may not be sent`);
  let text = Buffer.from(reason, 'utf8');
  if (text.length > 123) {
    let end = 123;
    while ((text[end] & 0xc0) === 0x80) end -= 1;
    text = text.subarray(0, end);
  }
  const payload = Buffer.allocUnsafe(2 + text.length);
  payload.writeUInt16BE(code, 0);
  payload.set(text, 2);
  return encodeFrame(OP.close, payload);
}

/**
 * Incremental parser for the bytes a client sends. Chunks may be cut anywhere.
 *
 * push() returns what was completed, in order:
 *   { type: 'text', text }  { type: 'ping', data }  { type: 'pong' }
 *   { type: 'close', code, reason }   the client is closing; code is null when it gave none
 *   { type: 'error', code, reason }   the client broke the protocol; close with this code
 * After 'close' or 'error' the reader is finished and ignores everything else.
 *
 * @param {{ maxMessageBytes?: number }} [options]
 */
export function createFrameReader({ maxMessageBytes = WS_LIMITS.maxMessageBytes } = {}) {
  const utf8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
  const head = Buffer.alloc(14); // 2 bytes, up to 8 of length, 4 of mask
  const control = Buffer.alloc(125);
  let message = null; // made for the first data frame, then reused: many tiny pieces cost no extra copying
  let messageLength = 0;
  let inMessage = false;

  let headLength = 0;
  let headNeeded = 2;
  let opcode = 0;
  let final = false;
  let target = null; // where this frame's payload goes; null while its header is incomplete
  let start = 0;
  let size = 0;
  let filled = 0;

  let frames = 0;
  let finished = false;

  const fail = (code, reason) => { finished = true; return { type: 'error', code, reason }; };

  /** The first two bytes. Returns an error, or null. */
  function readStart() {
    opcode = head[0] & 0x0f;
    final = (head[0] & 0x80) !== 0;
    const short = head[1] & 0x7f;
    if (head[0] & 0x70) return fail(CLOSE.protocol, 'reserved bits');
    if (!(head[1] & 0x80)) return fail(CLOSE.protocol, 'not masked');
    if (opcode >= OP.close) {
      if (opcode > OP.pong) return fail(CLOSE.protocol, 'unknown opcode');
      if (!final || short > 125) return fail(CLOSE.protocol, 'bad control frame');
    } else {
      if (opcode > OP.binary) return fail(CLOSE.protocol, 'unknown opcode');
      if (inMessage !== (opcode === OP.more)) return fail(CLOSE.protocol, 'bad fragment order');
      if (opcode === OP.binary) return fail(CLOSE.unsupported, 'text only');
    }
    headNeeded = 6 + (short === 126 ? 2 : short === 127 ? 8 : 0);
    return null;
  }

  /** The whole header. Returns an error, or null. */
  function readHead() {
    const short = head[1] & 0x7f;
    size = short;
    if (short === 126) {
      size = head.readUInt16BE(2);
      if (size < 126) return fail(CLOSE.protocol, 'length not minimal');
    } else if (short === 127) {
      const high = head.readUInt32BE(2);
      size = high * 4294967296 + head.readUInt32BE(6);
      if (high > 0x7fffffff || size < 65536) return fail(CLOSE.protocol, 'bad length');
    }
    filled = 0;
    if (opcode >= OP.close) { target = control; start = 0; return null; }
    if (messageLength + size > maxMessageBytes) return fail(CLOSE.tooBig, 'too big');
    message ??= Buffer.allocUnsafeSlow(maxMessageBytes);
    target = message;
    start = messageLength;
    return null;
  }

  /** The whole frame. Returns what it completed, or null. */
  function readEnd() {
    frames += 1;
    target = null;
    headLength = 0;
    headNeeded = 2;
    if (opcode === OP.ping) return { type: 'ping', data: Buffer.from(control.subarray(0, size)) };
    if (opcode === OP.pong) return { type: 'pong' };
    if (opcode === OP.close) return readClose();
    messageLength += size;
    inMessage = !final;
    if (!final) return null;
    const bytes = message.subarray(0, messageLength);
    messageLength = 0;
    try { return { type: 'text', text: utf8.decode(bytes) }; } catch { return fail(CLOSE.badText, 'bad text'); }
  }

  function readClose() {
    if (size === 1) return fail(CLOSE.protocol, 'bad close');
    let code = null;
    let reason = '';
    if (size >= 2) {
      code = control.readUInt16BE(0);
      if (!isCloseCode(code)) return fail(CLOSE.protocol, 'bad close code');
      try { reason = utf8.decode(control.subarray(2, size)); } catch { return fail(CLOSE.badText, 'bad text'); }
    }
    finished = true;
    return { type: 'close', code, reason };
  }

  /**
   * @param {Uint8Array} chunk
   * @returns {object[]}
   */
  function push(chunk) {
    const out = [];
    let i = 0;
    while (!finished && i < chunk.length) {
      if (target === null) {
        head[headLength++] = chunk[i++];
        if (headLength < headNeeded) continue;
        const error = headLength === 2 ? readStart() : readHead();
        if (error) { out.push(error); break; }
        if (target === null || size > 0) continue;
      } else {
        const count = Math.min(size - filled, chunk.length - i);
        const mask = headNeeded - 4;
        for (let k = 0; k < count; k++, filled++) target[start + filled] = chunk[i + k] ^ head[mask + (filled & 3)];
        i += count;
        if (filled < size) continue;
      }
      const item = readEnd();
      if (item) out.push(item);
    }
    return out;
  }

  return {
    push,
    /** Whole frames read so far, for rate limits. */
    get frames() { return frames; },
  };
}

const STATUS = Object.freeze({
  400: 'Bad Request', 403: 'Forbidden', 404: 'Not Found', 426: 'Upgrade Required', 503: 'Service Unavailable',
});
const ignore = () => {};

/** Answers an upgrade request with a plain HTTP error and ends it. */
export function refuseUpgrade(socket, status = 400) {
  socket.on('error', ignore);
  socket.resume();
  const version = status === 426 ? 'Sec-WebSocket-Version: 13\r\n' : '';
  socket.end(`HTTP/1.1 ${status} ${STATUS[status] ?? 'Error'}\r\n${version}Connection: close\r\nContent-Length: 0\r\n\r\n`,
    () => socket.destroy());
}

/**
 * @typedef {object} WebSocketConnection
 * @property {(text: string) => boolean} send       false once closing, or when the client is stuck and gets cut off
 * @property {(code?: number, reason?: string) => void} close   orderly close; safe to repeat
 * @property {() => void} heartbeat   call on a timer: cuts a client that sent nothing since the last call, else pings it
 * @property {() => void} terminate   cuts the connection without a close frame
 * @property {() => boolean} isOpen
 */

/**
 * Takes over a socket from an http server's 'upgrade' event.
 *
 * onMessage(text) runs once per complete text message, never after the connection started closing.
 * onClose(code, reason) runs exactly once, however the connection ends. Neither ever runs inside a call to
 * acceptWebSocket, send, close, heartbeat or terminate, so the caller may use them in the middle of a loop.
 *
 * @param {import('node:http').IncomingMessage} req
 * @param {import('node:stream').Duplex} socket
 * @param {Buffer} head   bytes that arrived with the request
 * @param {{ onMessage: (text: string) => void, onClose: (code: number, reason: string) => void }} handlers
 * @param {Partial<typeof WS_LIMITS> & { now?: () => number }} [options]   now: milliseconds
 * @returns {WebSocketConnection|null} null when the request was refused; the refusal has been sent
 */
export function acceptWebSocket(req, socket, head, { onMessage, onClose }, options = {}) {
  const check = checkHandshake(req);
  if (!check.ok) { refuseUpgrade(socket, check.status); return null; }
  const { now = () => performance.now(), ...limits } = { ...WS_LIMITS, ...options };
  const reader = createFrameReader(limits);
  let open = true;
  let heard = true;
  let timer = null;
  let budget = limits.frameBurst;
  let counted = 0;
  let checkedAt = now();

  const leave = (code, reason) => {
    open = false;
    queueMicrotask(() => onClose(code, reason));
  };

  const close = (code = CLOSE.normal, reason = '') => {
    if (!open) return;
    const frame = encodeClose(code, reason); // may throw on a bad code, so it comes first
    leave(code, reason);
    // Keep reading, or unread bytes would reset the connection and the client might never see the close frame.
    socket.end(frame);
    timer = setTimeout(() => socket.destroy(), limits.closeWithinMs);
    timer.unref?.();
  };

  const terminate = (reason = 'cut off') => {
    if (open) leave(1006, reason);
    socket.destroy();
  };

  const write = (frame) => {
    if (!open) return false;
    if (socket.writableLength + frame.length > limits.maxBufferedBytes) { terminate('too slow'); return false; }
    socket.write(frame);
    return true;
  };

  /** Pings and tiny pieces of messages cost work too, and the room manager never sees them. */
  const withinRate = () => {
    const t = now();
    budget = Math.min(limits.frameBurst, budget + (Math.max(0, t - checkedAt) * limits.framesPerSecond) / 1000);
    checkedAt = t;
    budget -= reader.frames - counted;
    counted = reader.frames;
    return budget >= 0;
  };

  // Before the listener: on a flowing stream, unshift would call it at once, inside acceptWebSocket.
  if (head.length > 0) socket.unshift(head);
  socket.on('data', (chunk) => {
    if (!open) return;
    heard = true;
    const items = reader.push(chunk);
    if (!withinRate()) { close(CLOSE.policy, 'too fast'); return; }
    for (const item of items) {
      if (!open) return;
      if (item.type === 'text') onMessage(item.text);
      else if (item.type === 'ping') write(encodeFrame(OP.pong, item.data));
      else if (item.type === 'close') close(item.code ?? CLOSE.normal, item.reason);
      else if (item.type === 'error') close(item.code, item.reason);
    }
  });
  socket.on('error', () => terminate('socket error'));
  socket.on('end', () => { if (open) terminate('disconnected'); });
  socket.on('close', () => {
    clearTimeout(timer);
    if (open) leave(1006, 'disconnected');
  });

  socket.setTimeout?.(0);
  socket.setNoDelay?.(true);
  socket.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n'
    + `Sec-WebSocket-Accept: ${check.accept}\r\n\r\n`);

  return {
    send: (text) => write(encodeText(text)),
    close,
    heartbeat: () => {
      if (!open) return;
      if (!heard) { terminate('no answer'); return; }
      heard = false;
      write(encodeFrame(OP.ping));
    },
    terminate: () => terminate(),
    isOpen: () => open,
  };
}
