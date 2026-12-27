// Pure room manager for the online relay. No sockets, clocks, random sources, files or logging.
import { NET, validateNetMessage, isRoomCode } from '../../src/contracts/net.js';
import { deepFreeze } from '../../src/contracts/constants.js';

/** Limits for one relay manager. */
export const RELAY_LIMITS = deepFreeze({
  maxRooms: 200,
  maxConnections: 800,
  maxPeers: 4,
  maxSeats: 4,
  failedJoinsPerMinute: 10,
  messagesPerSecond: 240,
  burst: 480,
  helloWithinMs: 10000,
  emptyRoomMs: 300000,
});

const FAILURE_WINDOW_MS = 60000;

/** UTF-8 byte length of a string, counting lone surrogates as three bytes. */
const utf8Bytes = (s) => {
  let n = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c < 0x80) n += 1;
    else if (c < 0x800) n += 2;
    else if (c >= 0xd800 && c <= 0xdbff && i + 1 < s.length) {
      const d = s.charCodeAt(i + 1);
      if (d >= 0xdc00 && d <= 0xdfff) { n += 4; i++; } else n += 3;
    } else n += 3;
  }
  return n;
};

const sendText = (from, msg) => JSON.stringify({ from, msg });

/**
 * Create the pure room manager.
 * @param {{ now: () => number, randomInt: (n: number) => number, limits?: object }} options
 * @returns {{
 *   connect: (connectionId: any, address: any) => object[],
 *   receive: (connectionId: any, text: any) => object[],
 *   disconnect: (connectionId: any) => object[],
 *   sweep: () => object[],
 *   stats: () => { rooms: number, connections: number },
 * }}
 */
export function createRoomManager({ now, randomInt, limits = RELAY_LIMITS } = {}) {
  const lim = { ...RELAY_LIMITS, ...(limits ?? {}) };
  /** @type {Map<any, any>} */
  const connections = new Map();
  /** @type {Map<string, any>} */
  const rooms = new Map();
  /** @type {Map<any, number[]>} */
  const failures = new Map();

  const freshFailures = (address, t) => {
    const list = failures.get(address);
    if (!list) return [];
    const kept = list.filter((ts) => t - ts < FAILURE_WINDOW_MS);
    if (kept.length === 0) failures.delete(address);
    else failures.set(address, kept);
    return kept;
  };

  const recordFailure = (address, t) => {
    const kept = freshFailures(address, t);
    kept.push(t);
    failures.set(address, kept);
  };

  const generateCode = () => {
    for (let attempt = 0; attempt < 20; attempt++) {
      let code = '';
      for (let i = 0; i < NET.roomCodeLength; i++) {
        const index = randomInt(NET.roomCodeAlphabet.length);
        code += NET.roomCodeAlphabet[index];
      }
      if (!rooms.has(code)) return code;
    }
    return null;
  };

  /** Remove a connection's peer from its room, optionally telling the others. */
  const leaveRoom = (conn, actions, notify) => {
    if (conn.roomCode === null || conn.peer === null) return;
    const code = conn.roomCode;
    const peerNumber = conn.peer;
    conn.roomCode = null;
    conn.peer = null;
    conn.seats = null;
    const room = rooms.get(code);
    if (!room || !room.peers.has(peerNumber)) return;
    room.peers.delete(peerNumber);
    if (notify) {
      const text = sendText(peerNumber, { type: 'bye' });
      for (const peer of room.peers.values()) actions.push({ to: peer.connId, text });
    }
    if (room.peers.size === 0) {
      room.emptySince = now();
      room.started = false;
    }
  };

  const closeConnection = (connectionId, reason, actions, emitClose = true) => {
    const conn = connections.get(connectionId);
    if (!conn) return;
    connections.delete(connectionId);
    leaveRoom(conn, actions, true);
    if (emitClose) actions.push({ close: connectionId, reason });
  };

  const refuse = (conn, reason, actions) => {
    actions.push({ to: conn.id, text: sendText(-1, { type: 'refused', reason }) });
    closeConnection(conn.id, reason, actions);
  };

  const handleHello = (conn, hello, actions) => {
    if (hello.protocol !== NET.protocol) { refuse(conn, 'version', actions); return; }
    if (!Number.isInteger(hello.seats) || hello.seats < 1 || hello.seats > lim.maxSeats) {
      refuse(conn, 'seats', actions);
      return;
    }

    let room;
    let code;
    let created = false;
    if (hello.room === null) {
      if (rooms.size >= lim.maxRooms) { refuse(conn, 'busy', actions); return; }
      code = generateCode();
      if (code === null) { refuse(conn, 'busy', actions); return; }
      room = {
        code,
        contract: hello.contract,
        rulesHash: hello.rulesHash,
        peers: new Map(),
        started: false,
        emptySince: null,
      };
      rooms.set(code, room);
      created = true;
    } else {
      const t = now();
      if (freshFailures(conn.address, t).length >= lim.failedJoinsPerMinute) {
        refuse(conn, 'wait', actions);
        return;
      }
      if (!isRoomCode(hello.room) || !rooms.has(hello.room)) {
        recordFailure(conn.address, t);
        refuse(conn, 'no room', actions);
        return;
      }
      room = rooms.get(hello.room);
      code = hello.room;
      if (hello.contract !== room.contract || hello.rulesHash !== room.rulesHash) {
        refuse(conn, 'version', actions);
        return;
      }
      if (room.started && room.peers.size > 0) { refuse(conn, 'started', actions); return; }
    }

    let peerNumber = -1;
    for (let i = 0; i < lim.maxPeers; i++) {
      if (!room.peers.has(i)) { peerNumber = i; break; }
    }
    const usedSeats = new Set();
    for (const peer of room.peers.values()) for (const seat of peer.seats) usedSeats.add(seat);
    const freeSeats = [];
    for (let seat = 0; seat < lim.maxSeats; seat++) if (!usedSeats.has(seat)) freeSeats.push(seat);
    if (peerNumber === -1 || freeSeats.length < hello.seats) {
      if (created) rooms.delete(code);
      refuse(conn, 'full', actions);
      return;
    }
    const seats = freeSeats.slice(0, hello.seats);

    const storedHello = {
      type: 'hello',
      protocol: hello.protocol,
      contract: hello.contract,
      rulesHash: hello.rulesHash,
      room: code,
      seats: hello.seats,
    };
    const peer = { connId: conn.id, seats, hello: storedHello };
    room.peers.set(peerNumber, peer);
    room.emptySince = null;
    room.started = false;

    conn.joined = true;
    conn.roomCode = code;
    conn.peer = peerNumber;
    conn.seats = seats;

    actions.push({
      to: conn.id,
      text: sendText(-1, { type: 'welcome', peer: peerNumber, room: code, seats }),
    });
    const newHelloText = sendText(peerNumber, storedHello);
    for (const existing of room.peers.values()) {
      if (existing !== peer) actions.push({ to: existing.connId, text: newHelloText });
    }
    for (const [existingNumber, existing] of room.peers) {
      if (existing !== peer) actions.push({ to: conn.id, text: sendText(existingNumber, existing.hello) });
    }
  };

  /**
   * Register a new connection.
   * @param {any} connectionId
   * @param {any} address
   * @returns {object[]} actions
   */
  const connect = (connectionId, address) => {
    if (connections.has(connectionId)) return [];
    if (connections.size >= lim.maxConnections) {
      return [{ close: connectionId, reason: 'busy' }];
    }
    const t = now();
    connections.set(connectionId, {
      id: connectionId,
      address,
      connectedAt: t,
      lastRefill: t,
      tokens: lim.burst,
      joined: false,
      roomCode: null,
      peer: null,
      seats: null,
    });
    return [];
  };

  /**
   * Handle one text message from a connection.
   * @param {any} connectionId
   * @param {any} text
   * @returns {object[]} actions
   */
  const receive = (connectionId, text) => {
    const actions = [];
    const conn = connections.get(connectionId);
    if (!conn) return actions;

    const t = now();
    const elapsed = Math.max(0, t - conn.lastRefill);
    conn.tokens = Math.min(lim.burst, conn.tokens + (elapsed * lim.messagesPerSecond) / 1000);
    conn.lastRefill = t;
    if (conn.tokens < 1) {
      closeConnection(connectionId, 'too fast', actions);
      return actions;
    }
    conn.tokens -= 1;

    let msg = null;
    if (typeof text === 'string' && text.length <= NET.maxMessageBytes && utf8Bytes(text) <= NET.maxMessageBytes) {
      try {
        const parsed = JSON.parse(text);
        if (parsed !== null && typeof parsed === 'object' && validateNetMessage(parsed).length === 0) msg = parsed;
      } catch {
        msg = null;
      }
    }
    if (msg === null) {
      closeConnection(connectionId, 'bad message', actions);
      return actions;
    }

    if (!conn.joined) {
      if (msg.type !== 'hello') { closeConnection(connectionId, 'not allowed', actions); return actions; }
      handleHello(conn, msg, actions);
      return actions;
    }

    if (msg.type === 'hello' || msg.type === 'welcome' || msg.type === 'refused') {
      closeConnection(connectionId, 'not allowed', actions);
      return actions;
    }
    if ((msg.type === 'lobby' || msg.type === 'start' || msg.type === 'drop') && conn.peer !== 0) {
      closeConnection(connectionId, 'not allowed', actions);
      return actions;
    }
    if (msg.type === 'input' && !conn.seats.includes(msg.seat)) {
      closeConnection(connectionId, 'not allowed', actions);
      return actions;
    }

    const room = rooms.get(conn.roomCode);
    if (!room) { closeConnection(connectionId, 'not allowed', actions); return actions; }

    if (msg.type === 'bye') {
      closeConnection(connectionId, 'bye', actions);
      return actions;
    }

    if (msg.type === 'signal') {
      const target = room.peers.get(msg.to);
      if (target && target.connId !== connectionId) {
        actions.push({ to: target.connId, text: sendText(conn.peer, msg) });
      }
      return actions;
    }

    if (msg.type === 'start') room.started = true;
    const textOut = sendText(conn.peer, msg);
    for (const peer of room.peers.values()) {
      if (peer.connId !== connectionId) actions.push({ to: peer.connId, text: textOut });
    }
    return actions;
  };

  /**
   * Forget a connection whose transport ended. Safe for unknown ids and safe twice.
   * @param {any} connectionId
   * @returns {object[]} actions
   */
  const disconnect = (connectionId) => {
    const actions = [];
    if (!connections.has(connectionId)) return actions;
    closeConnection(connectionId, 'disconnect', actions, false);
    return actions;
  };

  /**
   * Expire silent connections, empty rooms and old failed-join records.
   * @returns {object[]} actions
   */
  const sweep = () => {
    const actions = [];
    const t = now();
    for (const conn of [...connections.values()]) {
      if (!conn.joined && t - conn.connectedAt >= lim.helloWithinMs) {
        closeConnection(conn.id, 'timeout', actions);
      }
    }
    for (const [code, room] of [...rooms]) {
      if (room.peers.size === 0 && room.emptySince !== null && t - room.emptySince >= lim.emptyRoomMs) {
        rooms.delete(code);
      }
    }
    for (const address of [...failures.keys()]) freshFailures(address, t);
    return actions;
  };

  /**
   * Counts only; never exposes codes or addresses.
   * @returns {{ rooms: number, connections: number }}
   */
  const stats = () => ({ rooms: rooms.size, connections: connections.size });

  return { connect, receive, disconnect, sweep, stats };
}
