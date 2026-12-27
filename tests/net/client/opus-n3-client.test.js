// Online client through fake relay sockets around the real room manager, with a virtual clock.
import test from 'node:test';
import assert from 'node:assert/strict';

import * as constants from '../../../src/contracts/constants.js';
import * as characters from '../../../src/contracts/characters.js';
import { NET } from '../../../src/contracts/net.js';
import { createInputFrame, hashState, rngNext } from '../../../src/contracts/types.js';
import { createSession } from '../../../src/app/session.js';
import { canStart, reduceLobby, toMatchConfig } from '../../../src/modes/lobby.js';
import { createOnlineClient, gamepadsBlocked } from '../../../src/net/client/index.js';
import { createLocalTransport, createPressBuffer } from '../../../src/net/index.js';
import { createRoomManager } from '../../../tools/relay/rooms.mjs';
import { createFakeClock, createRtcWorld } from './fake-rtc.js';

const FRAME_MS = 1000 / 60;
const RULES_HASH = (() => {
  const rules = {};
  for (const source of [constants, characters]) {
    for (const [key, value] of Object.entries(source)) {
      if (typeof value !== 'function') rules[key] = value;
    }
  }
  return hashState(rules);
})();

const playedFrame = (seat, tick, seed) => createInputFrame({
  moveX: ((tick * 7 + seat * 31 + seed) % 200) / 200 - 0.5,
  held: (tick + seat) & 31,
  pressed: (tick + seed) % 11 === 0 ? 1 : 0,
});

/**
 * Fake relay table. Each WebSocket opens after 5 ms, the relay answers after 20 ms and actions
 * from the real room manager run on the same virtual clock.
 */
function createTable({ seed = 1, relayMs = 20, openDelay = 5 } = {}) {
  const clock = createFakeClock();
  const world = createRtcWorld(clock);
  const rng = { rng: seed >>> 0 };
  const manager = createRoomManager({
    now: clock.now,
    randomInt: (n) => Math.floor(rngNext(rng) * n),
  });
  const table = {
    clock, world, manager, relayMs, openDelay,
    sockets: [], conns: new Map(), nextConn: 0, attempts: 0, seedValue: seed * 1000,
    clients: [], sent: [], relayed: [], closedActions: [],
    failConnections: false, neverOpen: false, badUrl: null,
  };

  table.applyActions = (actions) => {
    for (const action of actions) {
      table.clock.setTimeout(() => {
        if (Object.hasOwn(action, 'close')) {
          table.closedActions.push(action);
          const sock = table.conns.get(action.close);
          if (sock) sock.serverClose(action.reason);
          return;
        }
        const sock = table.conns.get(action.to);
        if (!sock || sock.readyState !== 1) return;
        try {
          const parsed = JSON.parse(action.text);
          if (parsed && typeof parsed === 'object' && !Object.hasOwn(parsed, 'close')) {
            table.relayed.push({
              at: table.clock.now(), from: parsed.from, type: parsed.msg?.type, msg: parsed.msg,
            });
          }
        } catch {
          // Only relay text passes through here.
        }
        sock.onmessage?.({ data: action.text });
      }, table.relayMs);
    }
  };

  class FakeWebSocket {
    constructor(url) {
      if (table.badUrl !== null && url === table.badUrl) throw new Error('bad relay address');
      if (table.failConnections) {
        table.attempts += 1;
        throw new Error('relay unreachable');
      }
      table.attempts += 1;
      this.url = url;
      this.readyState = 0;
      this.onopen = null;
      this.onmessage = null;
      this.onclose = null;
      this.onerror = null;
      this.connId = table.nextConn;
      table.nextConn += 1;
      this.openTimerId = null;
      this.closedByUser = false;
      table.sockets.push(this);
      table.conns.set(this.connId, this);
      if (table.neverOpen) return;
      this.openTimerId = table.clock.setTimeout(() => {
        this.openTimerId = null;
        if (this.readyState !== 0) return;
        table.applyActions(table.manager.connect(this.connId, `addr-${this.connId}`));
        if (this.readyState !== 0) return;
        this.readyState = 1;
        this.onopen?.({});
      }, table.openDelay);
    }

    send(text) {
      if (this.readyState !== 1) throw new Error('socket is not open');
      table.sent.push({ connId: this.connId, text });
      table.applyActions(table.manager.receive(this.connId, text));
    }

    close() {
      if (this.closedByUser) return;
      this.closedByUser = true;
      if (this.openTimerId !== null) {
        table.clock.clearTimeout(this.openTimerId);
        this.openTimerId = null;
      }
      if (this.readyState === 3) return;
      this.readyState = 3;
      table.applyActions(table.manager.disconnect(this.connId));
    }

    serverClose(reason) {
      if (this.readyState === 3) return;
      if (this.openTimerId !== null) {
        table.clock.clearTimeout(this.openTimerId);
        this.openTimerId = null;
      }
      this.readyState = 3;
      this.onclose?.({ reason, code: 1008 });
    }
  }
  table.FakeWebSocket = FakeWebSocket;
  table.advance = (ms) => clock.advance(ms);

  table.addClient = ({ rtc = true, overrides = {} } = {}) => {
    const index = table.clients.length;
    const peer = {
      index, client: null, sockets: [], starts: [], nextMatches: 0, statuses: [], lobbies: [],
      session: null, log: [], config: null, transport: null,
    };
    class ClientWebSocket extends FakeWebSocket {
      constructor(url) {
        super(url);
        peer.sockets.push(this);
      }
    }
    const client = createOnlineClient({
      reduceLobby,
      canStart,
      toMatchConfig,
      createSeed: () => { table.seedValue += 1; return table.seedValue; },
      WebSocket: ClientWebSocket,
      RTCPeerConnection: rtc ? world.peerConnection(index) : null,
      setTimeout: clock.setTimeout,
      clearTimeout: clock.clearTimeout,
      now: clock.now,
      onLobby: (lobby) => { peer.lobbies.push(lobby); },
      onStart: (info) => {
        peer.starts.push(info);
        peer.config = info.config;
        peer.transport = info.transport;
        const log = [];
        peer.log = log;
        let sampled = 0;
        const self = client.status().peer;
        peer.session = createSession({
          transport: info.transport,
          pressBuffer: createPressBuffer(),
          input: {
            sample: () => {
              const frames = [null, null, null, null];
              frames[self] = playedFrame(self, sampled, info.config.seed);
              sampled += 1;
              return frames;
            },
          },
          match: {
            snapshot: () => ({}),
            update(inputs) {
              log.push(inputs.map((frame) => frame.held));
              if (log.length % NET.hashEvery === 0) {
                info.transport.reportHash(log.length - 1, JSON.stringify(log.at(-1)));
              }
              return [];
            },
          },
        });
      },
      onNextMatch: () => { peer.nextMatches += 1; },
      onStatus: (status) => { peer.statuses.push(status); },
      ...overrides,
    });
    peer.client = client;
    table.clients.push(peer);
    return peer;
  };

  table.dropPeer = (peer, reason = '') => {
    const sock = peer.sockets.at(-1);
    if (!sock || sock.readyState === 3) return;
    sock.readyState = 3;
    if (sock.openTimerId !== null) {
      table.clock.clearTimeout(sock.openTimerId);
      sock.openTimerId = null;
    }
    table.applyActions(table.manager.disconnect(sock.connId));
    sock.onclose?.({ reason, code: 1006 });
  };

  table.ready = async (peer, ms = 250) => {
    const lobby = peer.client.getLobby();
    const self = peer.client.status().peer;
    for (let seat = 0; seat < lobby.seats.length; seat += 1) {
      if (lobby.seats[seat].deviceId === `peer:${self}:${seat}`) {
        peer.client.dispatch({ type: 'setReady', seat, value: true });
      }
    }
    await table.advance(ms);
  };

  table.frame = async () => {
    await table.advance(FRAME_MS);
    for (const peer of table.clients) peer.session?.advance(FRAME_MS);
  };

  table.frames = async (count) => {
    for (let i = 0; i < count; i += 1) await table.frame();
  };

  table.play = async (ticks, limit = ticks * 5) => {
    for (let i = 0; i < limit && !table.clients.every((p) => p.log.length >= ticks); i += 1) {
      await table.frame();
    }
    const counts = table.clients.map((p) => p.log.length);
    assert.ok(counts.every((n) => n >= ticks), `stuck at ${counts} after ${table.clock.now()} ms`);
  };

  table.serve = async (peer, { relay = 'relay.test', room = null, seats = 1 } = {}) => {
    peer.client.connect({ relay, room, seats });
    await table.advance(150);
    return peer;
  };

  table.closeAll = () => {
    for (const peer of table.clients) peer.client.dispose();
    assert.equal(table.world.open().length, 0);
  };

  return table;
}

test('create, join, ready, start with equal config and delay, then leave and host left', async () => {
  const table = createTable({ seed: 7 });
  const host = await table.serve(table.addClient());
  assert.equal(host.client.status().phase, 'lobby');
  assert.equal(host.client.status().peer, 0);
  const code = host.client.status().roomCode;
  assert.match(code, /^[BCDFGHJKLMNPQRSTVWXZ23456789]{5}$/);
  const hello = table.sent.map((entry) => JSON.parse(entry.text)).find((msg) => msg.type === 'hello');
  assert.deepEqual(hello, {
    type: 'hello', protocol: NET.protocol, contract: 2, rulesHash: RULES_HASH, room: null, seats: 1,
  });

  const guest = await table.serve(table.addClient(), { room: code, seats: 1 });
  assert.equal(guest.client.status().phase, 'lobby');
  assert.equal(guest.client.status().peer, 1);
  assert.equal(guest.client.status().roomCode, code);
  assert.equal(guest.client.status().reason, null);
  let hostLobby = host.client.getLobby();
  let guestLobby = guest.client.getLobby();
  assert.ok(guestLobby !== null);
  assert.deepEqual(guestLobby, hostLobby);
  assert.deepEqual(hostLobby.seats.map((seat) => seat.kind), ['human', 'human', 'off', 'off']);
  assert.equal(table.closedActions.length, 0, 'the relay closed no connection');

  await table.ready(host);
  await table.ready(guest);
  assert.equal(canStart(host.client.getLobby()), true);
  host.client.start();
  await table.advance(200);

  assert.equal(host.starts.length, 1);
  assert.equal(guest.starts.length, 1);
  assert.deepEqual(host.config, guest.config);
  assert.equal(host.starts[0].delayTicks, guest.starts[0].delayTicks);
  assert.ok(host.starts[0].delayTicks >= 3 && host.starts[0].delayTicks <= 12);
  assert.equal(host.client.status().phase, 'playing');
  assert.equal(guest.client.status().phase, 'playing');
  assert.equal(host.client.status().delayTicks, host.starts[0].delayTicks);
  assert.equal(host.client.getTransport().status().phase, 'playing');
  assert.equal(table.closedActions.length, 0);

  guest.client.leave();
  assert.equal(guest.client.status().phase, 'closed');
  assert.equal(guest.client.status().reason, 'left');
  assert.equal(guest.client.getLobby(), null);
  assert.equal(guest.client.getTransport(), null);
  await table.advance(100);
  host.client.endMatch();
  await table.advance(100);
  assert.equal(host.client.getLobby().seats[1].kind, 'off');
  assert.equal(table.closedActions.some((action) => action.reason === 'bye'), true);

  host.client.leave();
  assert.equal(host.client.status().phase, 'closed');
  assert.equal(host.client.status().reason, 'left');
  table.closeAll();
  await table.advance(50);
  assert.equal(table.clock.count(), 0);
});

test('host leaving closes the other peers with host left, also in the lobby', async () => {
  const table = createTable({ seed: 8 });
  const host = await table.serve(table.addClient());
  const code = host.client.status().roomCode;
  const guest = await table.serve(table.addClient(), { room: code });
  host.client.leave();
  assert.equal(host.client.status().reason, 'left');
  await table.advance(100);
  assert.equal(guest.client.status().phase, 'closed');
  assert.equal(guest.client.status().reason, 'host left');
  assert.equal(guest.client.getLobby(), null);
  guest.client.dispose();
  table.closeAll();
  await table.advance(50);
  assert.equal(table.clock.count(), 0);
});

test('every refusal maps to a closed reason, and another contract or rules gives version', async () => {
  const reasons = [
    'version', 'no room', 'full', 'started', 'wait', 'busy', 'seats', 'too fast', 'bad message', 'not allowed',
  ];
  for (const reason of reasons) {
    const clock = createFakeClock();
    const statuses = [];
    let fake = null;
    class RefusingSocket {
      constructor() {
        this.readyState = 0;
        this.onopen = null;
        this.onmessage = null;
        this.onclose = null;
        fake = this;
        clock.setTimeout(() => {
          if (this.readyState !== 0) return;
          this.readyState = 1;
          this.onopen?.({});
        }, 1);
      }

      send() {
        clock.setTimeout(() => {
          if (this.readyState !== 1) return;
          this.onmessage?.({ data: JSON.stringify({ from: -1, msg: { type: 'refused', reason } }) });
        }, 1);
      }

      close() { this.readyState = 3; }
    }
    const client = createOnlineClient({
      reduceLobby, canStart, toMatchConfig, createSeed: () => 1,
      WebSocket: RefusingSocket, setTimeout: clock.setTimeout, clearTimeout: clock.clearTimeout,
      now: clock.now, onStatus: (status) => statuses.push(status),
    });
    client.connect({ relay: 'relay.test', room: null, seats: 1 });
    assert.equal(client.status().phase, 'connecting');
    await clock.advance(10);
    assert.equal(client.status().phase, 'closed', reason);
    assert.equal(client.status().reason, reason);
    assert.equal(fake.readyState, 3);
    assert.equal(clock.count(), 0);
    assert.deepEqual(statuses.map((status) => status.phase), ['connecting', 'closed']);
    client.dispose();
  }

  const unknownClock = createFakeClock();
  class UnknownSocket {
    constructor() {
      this.readyState = 0;
      this.onopen = null;
      this.onmessage = null;
      this.onclose = null;
      unknownClock.setTimeout(() => { this.readyState = 1; this.onopen?.({}); }, 1);
    }

    send() {
      unknownClock.setTimeout(() => {
        this.onmessage?.({ data: JSON.stringify({ from: -1, msg: { type: 'refused', reason: 'odd word' } }) });
      }, 1);
    }

    close() { this.readyState = 3; }
  }
  const unknown = createOnlineClient({
    reduceLobby, canStart, toMatchConfig, createSeed: () => 1,
    WebSocket: UnknownSocket, setTimeout: unknownClock.setTimeout, clearTimeout: unknownClock.clearTimeout,
    now: unknownClock.now,
  });
  unknown.connect({ relay: 'relay.test', room: null, seats: 1 });
  await unknownClock.advance(10);
  assert.equal(unknown.status().reason, 'lost');
  unknown.dispose();

  // Another rules hash or contract is refused by the real relay as version.
  for (const mismatch of [{ contract: NET.protocol + 1 }, { rulesHash: 'other-rules' }]) {
    const table = createTable({ seed: 9 });
    table.manager.connect('foreign', 'addr-foreign');
    const actions = table.manager.receive('foreign', JSON.stringify({
      type: 'hello', protocol: NET.protocol, contract: NET.protocol + 1, rulesHash: 'other-rules',
      room: null, seats: 1, ...mismatch,
    }));
    const welcomeText = actions.find((action) => Object.hasOwn(action, 'text')).text;
    const code = JSON.parse(welcomeText).msg.room;
    const peer = table.addClient();
    peer.client.connect({ relay: 'relay.test', room: code, seats: 1 });
    await table.advance(100);
    assert.equal(peer.client.status().phase, 'closed');
    assert.equal(peer.client.status().reason, 'version');
    table.closeAll();
    await table.advance(50);
    assert.equal(table.clock.count(), 0);
  }
});

test('bad address, a socket that never opens, and rubbish texts', async () => {
  const badClock = createFakeClock();
  const badStatuses = [];
  class ThrowingSocket {
    constructor() { throw new Error('bad address'); }
  }
  const bad = createOnlineClient({
    reduceLobby, canStart, toMatchConfig, createSeed: () => 1,
    WebSocket: ThrowingSocket, setTimeout: badClock.setTimeout, clearTimeout: badClock.clearTimeout,
    now: badClock.now, onStatus: (status) => badStatuses.push(status),
  });
  bad.connect({ relay: 'not a relay', room: null, seats: 1 });
  assert.equal(bad.status().phase, 'connecting');
  assert.deepEqual(badStatuses.map((status) => status.phase), ['connecting']);
  await badClock.advance(0);
  assert.equal(bad.status().phase, 'closed');
  assert.equal(bad.status().reason, 'lost');
  assert.deepEqual(badStatuses.map((status) => status.phase), ['connecting', 'closed']);
  assert.equal(badClock.count(), 0);
  bad.dispose();

  const slowTable = createTable({ seed: 10 });
  slowTable.neverOpen = true;
  const slow = slowTable.addClient();
  slow.client.connect({ relay: 'relay.test', room: null, seats: 1 });
  await slowTable.advance(7999);
  assert.equal(slow.client.status().phase, 'connecting');
  await slowTable.advance(1);
  assert.equal(slow.client.status().phase, 'closed');
  assert.equal(slow.client.status().reason, 'lost');
  assert.equal(slow.sockets[0].readyState, 3);
  assert.equal(slowTable.clock.count(), 0);

  const table = createTable({ seed: 11 });
  const host = await table.serve(table.addClient());
  const code = host.client.status().roomCode;
  const guest = await table.serve(table.addClient(), { room: code });
  const before = JSON.stringify(host.client.getLobby());
  const sock = guest.sockets.at(-1);
  const rubbish = [
    'not json', '{}', '[]', 'null', '1', 'é'.repeat(NET.maxMessageBytes / 2 + 4),
    'x'.repeat(NET.maxMessageBytes + 1),
    JSON.stringify({ from: 1, msg: null }),
    JSON.stringify({ from: 1, msg: { type: '__proto__' } }),
    JSON.stringify({ from: 1, msg: { type: 'bye', extra: 1 } }),
    JSON.stringify({ from: 0, msg: { type: 'start', config: {}, delayTicks: 3 } }),
    JSON.stringify({ from: 1, msg: { type: 'signal', to: 0, data: { ping: 1 } }, extra: 1 }),
    JSON.stringify({ from: 99, msg: { type: 'bye' } }),
  ];
  for (const text of rubbish) {
    assert.doesNotThrow(() => sock.onmessage?.({ data: text }));
  }
  await table.advance(100);
  assert.equal(JSON.stringify(host.client.getLobby()), before);
  assert.equal(host.client.status().phase, 'lobby');
  assert.equal(guest.client.status().phase, 'lobby');
  table.closeAll();
  await table.advance(50);
  assert.equal(table.clock.count(), 0);
});

test('a guest dropped in the lobby comes back with its seats; a missing host is host left', async () => {
  const table = createTable({ seed: 12 });
  const host = await table.serve(table.addClient(), { seats: 1 });
  const code = host.client.status().roomCode;
  const guest = await table.serve(table.addClient(), { room: code, seats: 2 });
  assert.deepEqual(guest.client.getLobby().seats.map((seat) => seat.deviceId), [
    'peer:0:0', 'peer:1:1', 'peer:1:2', null,
  ]);
  await table.advance(200);

  table.dropPeer(guest);
  assert.equal(guest.client.status().phase, 'connecting');
  assert.equal(guest.client.status().reason, null);
  assert.equal(guest.client.status().peer, null);
  assert.equal(guest.client.status().roomCode, code);
  assert.equal(guest.client.getLobby(), null);
  await table.advance(999);
  assert.equal(guest.client.status().phase, 'connecting');
  await table.advance(1 + 100);
  assert.equal(guest.client.status().phase, 'lobby');
  assert.equal(guest.client.status().peer, 1);
  assert.deepEqual(guest.client.getLobby().seats.map((seat) => seat.deviceId), [
    'peer:0:0', 'peer:1:1', 'peer:1:2', null,
  ]);
  assert.deepEqual(guest.client.getLobby(), host.client.getLobby());
  assert.ok(guest.statuses.some((status) => status.phase === 'connecting' && status.reason === null));

  table.closeAll();
  await table.advance(50);
  assert.equal(table.clock.count(), 0);

  const gone = createTable({ seed: 13 });
  const host2 = await gone.serve(gone.addClient());
  const code2 = host2.client.status().roomCode;
  const guest2 = await gone.serve(gone.addClient(), { room: code2 });
  await gone.advance(200);
  gone.dropPeer(guest2);
  host2.client.leave();
  await gone.advance(1200);
  assert.equal(guest2.client.status().phase, 'closed');
  assert.equal(guest2.client.status().reason, 'host left');
  guest2.client.dispose();
  gone.closeAll();
  await gone.advance(50);
  assert.equal(gone.clock.count(), 0);
});

test('a guest in a lobby survives 1, 2, 4 and 8 s retries, then closes lost; a match drop closes at once', async () => {
  const table = createTable({ seed: 14 });
  const host = await table.serve(table.addClient());
  const code = host.client.status().roomCode;
  const guest = await table.serve(table.addClient(), { room: code });
  await table.advance(200);
  const attemptsBefore = table.attempts;
  table.dropPeer(guest);
  table.failConnections = true;
  await table.advance(999);
  assert.equal(table.attempts, attemptsBefore);
  await table.advance(1);
  assert.equal(table.attempts, attemptsBefore + 1);
  assert.equal(guest.client.status().phase, 'connecting');
  await table.advance(2000);
  assert.equal(table.attempts, attemptsBefore + 2);
  await table.advance(4000);
  assert.equal(table.attempts, attemptsBefore + 3);
  await table.advance(8000);
  assert.equal(table.attempts, attemptsBefore + 4);
  assert.equal(guest.client.status().phase, 'closed');
  assert.equal(guest.client.status().reason, 'lost');
  host.client.dispose();
  await table.advance(50);
  assert.equal(table.clock.count(), 0);

  const matchTable = createTable({ seed: 15 });
  const hostM = await matchTable.serve(matchTable.addClient());
  const codeM = hostM.client.status().roomCode;
  const guestM = await matchTable.serve(matchTable.addClient(), { room: codeM });
  await matchTable.ready(hostM);
  await matchTable.ready(guestM);
  hostM.client.start();
  await matchTable.advance(100);
  assert.equal(guestM.client.status().phase, 'playing');
  const attemptsM = matchTable.attempts;
  matchTable.dropPeer(guestM);
  assert.equal(guestM.client.status().phase, 'closed');
  assert.equal(guestM.client.status().reason, 'lost');
  await matchTable.advance(2000);
  assert.equal(matchTable.attempts, attemptsM, 'no retry in a match');
  hostM.client.leave();
  matchTable.closeAll();
  await matchTable.advance(50);
  assert.equal(matchTable.clock.count(), 0);
});

test('a full lobby is a failed reconnect try; started after a match is final', async () => {
  const table = createTable({ seed: 22 });
  const host = await table.serve(table.addClient(), { seats: 1 });
  const code = host.client.status().roomCode;
  const guest = await table.serve(table.addClient(), { room: code, seats: 3 });
  await table.advance(200);
  const old = guest.sockets.at(-1);
  const attemptsBefore = table.attempts;
  // The relay has not noticed the lost connection yet, so the old seats are still held.
  old.readyState = 3;
  old.onclose?.({ reason: '', code: 1006 });
  assert.equal(guest.client.status().phase, 'connecting');
  await table.advance(1100);
  assert.equal(table.attempts, attemptsBefore + 1);
  assert.equal(guest.client.status().phase, 'connecting');
  assert.equal(guest.client.status().reason, null);

  table.applyActions(table.manager.disconnect(old.connId));
  await table.advance(2500);
  assert.equal(table.attempts, attemptsBefore + 2);
  assert.equal(guest.client.status().phase, 'lobby');
  assert.equal(guest.client.status().peer, 1);
  assert.deepEqual(guest.client.getLobby().seats.map((seat) => seat.deviceId), [
    'peer:0:0', 'peer:1:1', 'peer:1:2', 'peer:1:3',
  ]);
  table.closeAll();
  await table.advance(100);
  assert.equal(table.clock.count(), 0);

  const after = createTable({ seed: 23 });
  const host2 = await after.serve(after.addClient());
  const code2 = host2.client.status().roomCode;
  const guest2 = await after.serve(after.addClient(), { room: code2 });
  await after.ready(host2);
  await after.ready(guest2);
  host2.client.start();
  await after.advance(200);
  host2.client.endMatch();
  guest2.client.endMatch();
  await after.advance(200);
  assert.equal(guest2.client.status().phase, 'lobby');
  const attemptsAfterMatch = after.attempts;
  after.dropPeer(guest2);
  await after.advance(1200);
  assert.equal(guest2.client.status().phase, 'closed');
  assert.equal(guest2.client.status().reason, 'started');
  assert.equal(after.attempts, attemptsAfterMatch + 1, 'no further tries');
  await after.advance(10000);
  assert.equal(guest2.client.status().reason, 'started');
  assert.equal(after.attempts, attemptsAfterMatch + 1);
  host2.client.dispose();
  guest2.client.dispose();
  await after.advance(100);
  assert.equal(after.clock.count(), 0);
});

test('next match: the guest ends the old match 3 s late and plays the same seed, with and without WebRTC', async () => {
  for (const rtc of [true, false]) {
    const table = createTable({ seed: rtc ? 16 : 17 });
    const host = await table.serve(table.addClient({ rtc }));
    const code = host.client.status().roomCode;
    const quick = await table.serve(table.addClient({ rtc }), { room: code });
    const slow = await table.serve(table.addClient({ rtc }), { room: code });
    await table.ready(host);
    await table.ready(quick);
    await table.ready(slow);
    host.client.start();
    await table.advance(150);
    await table.play(120);
    const oldSeed = slow.config.seed;

    quick.client.endMatch();
    host.client.endMatch();
    await table.frames(10);
    host.client.start();
    await table.frames(180);
    assert.equal(host.starts.length, 2, `rtc ${rtc}`);
    assert.equal(quick.starts.length, 2, `rtc ${rtc}`);
    assert.equal(slow.starts.length, 1, `rtc ${rtc}`);
    assert.equal(slow.config.seed, oldSeed);
    assert.equal(slow.nextMatches, 1);
    assert.ok(!['desync', 'closed'].includes(slow.client.status().phase));
    assert.ok(quick.log.length < 10, 'the others wait for the slow guest');

    slow.client.endMatch();
    assert.equal(slow.starts.length, 2);
    assert.equal(slow.starts[1].config.seed, host.starts[1].config.seed);
    await table.play(200);
    for (const peer of [host, quick, slow]) {
      assert.equal(peer.config.seed, host.config.seed);
      assert.equal(peer.log.length >= 200, true);
      assert.deepEqual(peer.log.slice(0, 200), host.log.slice(0, 200));
    }
    table.closeAll();
    await table.advance(100);
    assert.equal(table.clock.count(), 0);
  }
});

test('next match: a start the host has given up does not start on the guest', async () => {
  for (const rtc of [true, false]) {
    const table = createTable({ seed: rtc ? 18 : 19 });
    const host = await table.serve(table.addClient({ rtc }));
    const code = host.client.status().roomCode;
    const guest = await table.serve(table.addClient({ rtc }), { room: code });
    await table.ready(host);
    await table.ready(guest);
    host.client.start();
    await table.advance(150);
    await table.play(100);

    host.client.endMatch();
    await table.frames(5);
    host.client.start();
    await table.frames(30);
    assert.equal(guest.nextMatches, 1);
    host.client.endMatch();
    await table.frames(10);
    guest.client.endMatch();
    assert.equal(guest.starts.length, 1, 'that match was given up');
    assert.equal(guest.client.status().phase, 'lobby');
    await table.advance(100);
    host.client.start();
    await table.play(200);
    assert.equal(guest.starts.length, 2);
    assert.equal(host.starts.length, 3);
    assert.equal(guest.config.seed, host.config.seed);
    assert.deepEqual(guest.log.slice(0, 200), host.log.slice(0, 200));
    table.closeAll();
    await table.advance(100);
    assert.equal(table.clock.count(), 0);
  }
});

test('with direct links no input passes the relay; when they break the match continues over it', async () => {
  const table = createTable({ seed: 20, relayMs: 20 });
  const host = await table.serve(table.addClient({ rtc: true }));
  const code = host.client.status().roomCode;
  const guest = await table.serve(table.addClient({ rtc: true }), { room: code });
  await table.ready(host);
  await table.ready(guest);
  await table.advance(1000);
  const openLinks = table.world.world?.open?.().length ?? table.world.open().length;
  assert.ok(openLinks > 0, 'direct connections were set up');
  host.client.start();
  await table.advance(150);
  const startedAt = table.clock.now();
  await table.play(120);
  const directMatch = (entry) => entry.at >= startedAt
    && (['input', 'hash', 'drop'].includes(entry.type)
      || (entry.type === 'signal' && entry.msg?.data && Object.hasOwn(entry.msg.data, 'lockstep')));
  assert.equal(table.relayed.filter(directMatch).length, 0);
  assert.ok(table.world.sent.length > 0, 'inputs went directly');

  table.world.net.lose = () => true;
  await table.frames(300);
  assert.ok(table.relayed.filter(directMatch).length > 0, 'the relay filled the gap');
  table.world.net.lose = () => false;
  await table.frames(120);
  const ticks = Math.min(...table.clients.map((peer) => peer.log.length));
  assert.ok(ticks > 200, `only ${ticks} ticks`);
  for (const peer of table.clients) {
    assert.deepEqual(peer.log.slice(0, ticks), host.log.slice(0, ticks));
    assert.ok(!['desync', 'closed'].includes(peer.client.status().phase));
  }
  table.closeAll();
  await table.advance(100);
  assert.equal(table.clock.count(), 0);
});

test('couch play never touches WebSocket, RTCPeerConnection or fetch', () => {
  const names = ['WebSocket', 'RTCPeerConnection', 'fetch'];
  const saved = new Map(names.map((name) => [name, {
    had: Object.hasOwn(globalThis, name), value: globalThis[name],
  }]));
  let calls = 0;
  const trap = () => { calls += 1; throw new Error('network is forbidden in couch play'); };
  try {
    for (const name of names) globalThis[name] = trap;
    const client = createOnlineClient({
      reduceLobby, canStart, toMatchConfig, createSeed: () => 1,
    });
    assert.equal(client.status().phase, 'local');
    const transport = createLocalTransport();
    for (let tick = 0; tick < 120; tick += 1) {
      transport.submit(tick, [createInputFrame({ held: tick & 7 })]);
      assert.ok(transport.take(tick) !== null);
    }
    assert.equal(transport.status().phase, 'local');
    client.dispose();
  } finally {
    for (const name of names) {
      const entry = saved.get(name);
      if (entry.had) globalThis[name] = entry.value;
      else delete globalThis[name];
    }
  }
  assert.equal(calls, 0);
});

test('gamepadsBlocked only warns outside a secure context without getGamepads', () => {
  assert.equal(gamepadsBlocked({ isSecureContext: false, navigator: {} }), true);
  assert.equal(gamepadsBlocked({ isSecureContext: false, navigator: { getGamepads: 'no' } }), true);
  assert.equal(gamepadsBlocked({ isSecureContext: false, navigator: { getGamepads() {} } }), false);
  assert.equal(gamepadsBlocked({ isSecureContext: true, navigator: {} }), false);
  assert.equal(gamepadsBlocked({ navigator: {} }), false);
  assert.equal(gamepadsBlocked(null), false);
});

test('dispose at any moment leaves no timer, socket or connection and calls nothing back', async () => {
  const moments = ['before connect', 'connecting', 'lobby', 'match'];
  for (const moment of moments) {
    const table = createTable({ seed: 21 });
    let peer = null;
    let other = null;
    if (moment !== 'before connect') {
      table.addClient({ rtc: false });
      peer = table.clients[0];
      peer.client.connect({ relay: 'relay.test', room: null, seats: 1 });
    }
    if (moment === 'connecting') {
      peer.statusesBefore = peer.statuses.length;
      peer.client.dispose();
    } else if (moment === 'lobby') {
      await table.advance(150);
      peer.statusesBefore = peer.statuses.length;
      peer.client.dispose();
    } else if (moment === 'match') {
      await table.advance(150);
      const code = peer.client.status().roomCode;
      other = table.addClient({ rtc: false });
      other.client.connect({ relay: 'relay.test', room: code, seats: 1 });
      await table.advance(200);
      await table.ready(peer);
      await table.ready(other);
      peer.client.start();
      await table.advance(100);
      peer.statusesBefore = peer.statuses.length;
      peer.client.dispose();
      other.client.dispose();
    } else {
      table.addClient().client.dispose();
    }
    for (const sock of table.sockets) assert.equal(sock.readyState, 3, `${moment}: socket closed`);
    assert.equal(table.world.open().length, 0);
    await table.advance(50);
    assert.equal(table.clock.count(), 0, `${moment}: no timers remain`);
    assert.equal(table.world.open().length, 0);
    if (peer) assert.equal(peer.statuses.length, peer.statusesBefore, `${moment}: silent`);
  }
});
