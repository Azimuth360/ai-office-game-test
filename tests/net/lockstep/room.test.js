// Room authority: welcome seats, host lobby, action permissions, rubbish, matches and closing.
import test from 'node:test';
import assert from 'node:assert/strict';

import { NET, isRoomCode } from '../../../src/contracts/net.js';
import { validate } from '../../../src/contracts/types.js';
import { canStart, reduceLobby, toMatchConfig } from '../../../src/modes/lobby.js';
import { createRoom } from '../../../src/net/room.js';
import { createRoomBed, runRoomSessions } from './room-harness.js';
import { assertEqualHashes, createRealPeer } from './real-match.js';

/**
 * Builds a createRoom factory bound to one test bed.
 * @param {object} bed Room bed.
 * @param {object} [hooks] Optional callbacks and seed/delay functions.
 * @returns {(info: object) => object} Factory for bed.join.
 */
function makeMaker(bed, hooks = {}) {
  return (info) => createRoom({
    self: info.self,
    room: info.room,
    seats: info.seats,
    send: info.send,
    now: () => bed.network.now(),
    reduceLobby,
    canStart,
    toMatchConfig,
    createSeed: hooks.createSeed ?? (() => 123456),
    chooseDelay: hooks.chooseDelay ?? (() => 3),
    onLobby: (lobby) => { hooks.onLobby?.(info.self, lobby); },
    onStart: (start) => { hooks.onStart?.(info.self, start); },
    onClosed: (reason) => { hooks.onClosed?.(info.self, reason); },
  });
}

test('the host joins its own seats and gives newcomers the lowest free seats in arrival order', () => {
  const bed = createRoomBed({ seed: 11, delay: 20 });
  const lobbies = [];
  const maker = makeMaker(bed, { onLobby: (self, lobby) => lobbies.push({ self, lobby }) });
  const host = bed.join({ seats: 1, room: null }, maker);
  const code = host.getLobby().roomCode;
  assert.equal(isRoomCode(code), true);
  assert.deepEqual(host.getOwners(), [0, null, null, null]);
  assert.equal(host.getLobby().seats[0].deviceId, 'peer:0:0');
  assert.equal(host.getLobby().seats[0].kind, 'human');

  const p1 = bed.join({ seats: 2, room: code }, maker);
  const p2 = bed.join({ seats: 1, room: code }, maker);
  bed.advance(400);

  assert.deepEqual(host.getOwners(), [0, 1, 1, 2]);
  assert.deepEqual(p1.getOwners(), [0, 1, 1, 2]);
  assert.deepEqual(p2.getOwners(), [0, 1, 1, 2]);
  assert.deepEqual(host.getLobby().seats.map((seat) => seat.deviceId), [
    'peer:0:0', 'peer:1:1', 'peer:1:2', 'peer:2:3',
  ]);
  assert.deepEqual(p1.getLobby(), host.getLobby());
  assert.deepEqual(p2.getLobby(), host.getLobby());
  assert.ok(lobbies.some((entry) => entry.self === 1), 'peer 1 was told about the lobby');
  assert.ok(lobbies.some((entry) => entry.self === 2), 'peer 2 was told about the lobby');
});

test('own-seat actions work, foreign and host-only actions do nothing, and rubbish changes nothing', () => {
  const bed = createRoomBed({ seed: 12, delay: 20 });
  const starts = [];
  const maker = makeMaker(bed, { onStart: (self, info) => starts.push({ self, ...info }) });
  const host = bed.join({ seats: 1, room: null }, maker);
  const p1 = bed.join({ seats: 1, room: host.getLobby().roomCode }, maker);
  const p2 = bed.join({ seats: 1, room: host.getLobby().roomCode }, maker);
  bed.advance(400);
  assert.deepEqual(host.getOwners(), [0, 1, 2, null]);

  p1.dispatch({ type: 'setChar', seat: 1, value: 'mox' });
  bed.advance(200);
  assert.equal(host.getLobby().seats[1].charId, 'mox');
  assert.equal(p1.getLobby().seats[1].charId, 'mox');
  assert.equal(p2.getLobby().seats[1].charId, 'mox');

  const stable = JSON.stringify(host.getLobby());
  const stableP1 = JSON.stringify(p1.getLobby());
  const stableP2 = JSON.stringify(p2.getLobby());

  // Another peer's seat and the host's own seat.
  p1.dispatch({ type: 'setReady', seat: 2, value: true });
  p1.dispatch({ type: 'setChar', seat: 0, value: 'dob' });
  p2.dispatch({ type: 'setReady', seat: 1, value: true });
  // Host-only actions from another peer.
  p1.dispatch({ type: 'setArena', seat: null, value: 'tidelock' });
  p1.dispatch({ type: 'setMode', seat: null, value: 'campaign' });
  // join and leave never come from an action, not even from the host.
  p1.dispatch({ type: 'join', seat: null, value: 'peer:1:3' });
  p1.dispatch({ type: 'leave', seat: 1, value: null });
  host.dispatch({ type: 'join', seat: null, value: 'peer:0:1' });
  host.dispatch({ type: 'leave', seat: 0, value: null });
  host.dispatch({ type: '__proto__', seat: null, value: null });
  p1.dispatch({ type: '__proto__', seat: 1, value: null });

  // Rubbish text, over-size text and forged envelopes.
  const badEnvelopes = [
    'rubbish',
    '{}',
    'null',
    '[]',
    JSON.stringify({ from: 1, msg: null }),
    JSON.stringify({ from: 1, msg: { type: '__proto__' } }),
    JSON.stringify({ from: 0, msg: { type: '__proto__' } }),
    JSON.stringify({ from: 1, msg: { type: 'bye', extra: 1 } }),
    JSON.stringify({
      from: 1, msg: { type: 'action', action: { type: 'setReady', seat: 2, value: true } },
    }),
    JSON.stringify({
      from: 1, msg: { type: 'action', action: { type: 'setArena', seat: null, value: 'tidelock' } },
    }),
    JSON.stringify({
      from: 1, msg: { type: 'action', action: { type: 'join', seat: null, value: 'peer:1:3' } },
    }),
    'x'.repeat(NET.maxMessageBytes + 1),
    'é'.repeat(Math.floor(NET.maxMessageBytes / 2) + 1),
  ];
  for (const text of badEnvelopes) host.receiveText(text);
  bed.advance(300);

  assert.equal(JSON.stringify(host.getLobby()), stable);
  assert.equal(JSON.stringify(p1.getLobby()), stableP1);
  assert.equal(JSON.stringify(p2.getLobby()), stableP2);

  // A nested LobbyState that passes the shape check but fails the cross-field rules.
  const badLobby = structuredClone(host.getLobby());
  badLobby.rules.chaos = 9;
  p1.receiveText(JSON.stringify({ from: 0, msg: { type: 'lobby', state: badLobby } }));
  assert.equal(JSON.stringify(p1.getLobby()), stableP1);

  // Start messages with bad nested configs, bad delays or the wrong sender.
  const goodConfig = toMatchConfig(host.getLobby(), 99);
  const badConfig = structuredClone(goodConfig);
  badConfig.rules.chaos = 9;
  const badStartA = JSON.stringify({
    from: 0, msg: { type: 'start', config: badConfig, delayTicks: 3 },
  });
  p1.receiveText(badStartA);
  p1.receiveText(JSON.stringify({ from: 0, msg: { type: 'start', config: goodConfig, delayTicks: 0 } }));
  p1.receiveText(JSON.stringify({
    from: 0, msg: { type: 'start', config: goodConfig, delayTicks: NET.delayTicks.max + 1 },
  }));
  p1.receiveText(JSON.stringify({ from: 2, msg: { type: 'start', config: goodConfig, delayTicks: 3 } }));
  p1.receiveText(JSON.stringify({ from: 0, msg: { type: 'lobby', state: badLobby } }));

  // False starts: not everyone is ready, and a non-host cannot start.
  host.start();
  p1.start();
  bed.advance(200);
  assert.equal(host.getTransport(), null);
  assert.equal(p1.getTransport(), null);
  assert.deepEqual(starts, []);

  // The host may use every action other than join and leave.
  host.dispatch({ type: 'setArena', seat: null, value: 'tidelock' });
  bed.advance(200);
  assert.equal(host.getLobby().arenaId, 'tidelock');
  assert.deepEqual(p1.getLobby(), host.getLobby());
  assert.deepEqual(p2.getLobby(), host.getLobby());
  assert.equal(validate('LobbyState', host.getLobby()).length, 0);
});

test('two peers build the same config and owners, end a match and start a second in the same room', () => {
  const bed = createRoomBed({ seed: 13, delay: 25 });
  const seeds = [101, 202];
  const delays = [3, 6];
  let seedIndex = 0;
  let delayIndex = 0;
  const starts = [];
  const maker = makeMaker(bed, {
    createSeed: () => seeds[seedIndex++],
    chooseDelay: () => delays[delayIndex++],
    onStart: (self, info) => starts.push({ self, ...info }),
  });
  const host = bed.join({ seats: 1, room: null }, maker);
  const code = host.getLobby().roomCode;
  const p1 = bed.join({ seats: 1, room: code }, maker);
  bed.advance(400);

  host.dispatch({ type: 'setReady', seat: 0, value: true });
  p1.dispatch({ type: 'setReady', seat: 1, value: true });
  bed.advance(250);
  assert.equal(canStart(host.getLobby()), true);

  host.start();
  bed.advance(500);
  assert.equal(starts.length, 2);
  const firstHost = starts.find((entry) => entry.self === 0);
  const firstPeer = starts.find((entry) => entry.self === 1);
  assert.ok(firstHost && firstPeer);
  assert.deepEqual(firstHost.config, firstPeer.config);
  assert.deepEqual(firstHost.config, toMatchConfig(host.getLobby(), 101));
  assert.equal(validate('MatchConfig', firstHost.config).length, 0);
  assert.deepEqual(firstHost.owners, [0, 1, null, null]);
  assert.deepEqual(firstPeer.owners, [0, 1, null, null]);
  assert.equal(firstHost.delayTicks, 3);
  assert.equal(firstPeer.delayTicks, 3);
  assert.equal(firstHost.config.seed, 101);
  assert.notEqual(firstHost.transport, firstPeer.transport);
  for (const room of [host, p1]) {
    const status = room.getTransport().status();
    assert.equal(status.phase, 'playing');
    assert.equal(status.delayTicks, 3);
    assert.equal(status.roomCode, code);
    assert.deepEqual(room.getOwners(), [0, 1, null, null]);
  }

  host.start(); // already running: no third start
  bed.advance(150);
  assert.equal(starts.length, 2);
  assert.equal(seedIndex, 1);
  assert.equal(delayIndex, 1);

  host.endMatch();
  p1.endMatch();
  bed.advance(200);
  assert.equal(host.getTransport(), null);
  assert.equal(p1.getTransport(), null);
  assert.deepEqual(p1.getLobby(), host.getLobby());

  host.start();
  bed.advance(500);
  assert.equal(starts.length, 4);
  const secondHost = starts.filter((entry) => entry.self === 0)[1];
  const secondPeer = starts.filter((entry) => entry.self === 1)[1];
  assert.ok(secondHost && secondPeer);
  assert.deepEqual(secondHost.config, secondPeer.config);
  assert.equal(secondHost.config.seed, 202);
  assert.equal(secondHost.delayTicks, 6);
  assert.deepEqual(secondHost.owners, [0, 1, null, null]);
  assert.notEqual(secondHost.transport, firstHost.transport);
  assert.notEqual(secondPeer.transport, firstPeer.transport);
  assert.equal(host.getTransport().status().phase, 'playing');
  assert.equal(p1.getTransport().status().phase, 'playing');
  assert.equal(host.getTransport().status().delayTicks, 6);
  assert.deepEqual(host.getOwners(), [0, 1, null, null]);
  assert.equal(seedIndex, 2);
  assert.equal(delayIndex, 2);
});

test('host leaving closes every other room as host left', () => {
  const bed = createRoomBed({ seed: 14, delay: 20 });
  const closed = [];
  const starts = [];
  const maker = makeMaker(bed, {
    onClosed: (self, reason) => closed.push({ self, reason }),
    onStart: (self, info) => starts.push({ self, ...info }),
  });
  const host = bed.join({ seats: 1, room: null }, maker);
  const p1 = bed.join({ seats: 1, room: host.getLobby().roomCode }, maker);
  const p2 = bed.join({ seats: 1, room: host.getLobby().roomCode }, maker);
  bed.advance(400);
  host.dispatch({ type: 'setReady', seat: 0, value: true });
  p1.dispatch({ type: 'setReady', seat: 1, value: true });
  p2.dispatch({ type: 'setReady', seat: 2, value: true });
  bed.advance(250);
  host.start();
  bed.advance(400);
  assert.equal(p1.getTransport().status().phase, 'playing');
  assert.equal(p2.getTransport().status().phase, 'playing');

  host.leave();
  bed.advance(400);
  assert.equal(closed.filter((entry) => entry.self === 1 && entry.reason === 'host left').length, 1);
  assert.equal(closed.filter((entry) => entry.self === 2 && entry.reason === 'host left').length, 1);
  assert.equal(p1.getTransport().status().phase, 'closed');
  assert.equal(p2.getTransport().status().phase, 'closed');

  const p1Lobby = JSON.stringify(p1.getLobby());
  const closedCount = closed.length;
  p1.receiveText('rubbish');
  p1.receiveText(JSON.stringify({ from: 0, msg: { type: 'start', config: {}, delayTicks: 3 } }));
  p1.dispatch({ type: 'setReady', seat: 1, value: false });
  p1.start();
  p1.endMatch();
  p1.leave();
  host.leave();
  bed.advance(300);
  assert.equal(JSON.stringify(p1.getLobby()), p1Lobby);
  assert.equal(closed.length, closedCount);
  assert.equal(p1.getTransport().status().phase, 'closed');
});

test('a bye during a match reaches the lockstep now and the lobby only after endMatch', () => {
  const bed = createRoomBed({ seed: 15, delay: 20 });
  const starts = [];
  const closed = [];
  const sessions = new Map();
  const maker = makeMaker(bed, {
    onClosed: (self, reason) => closed.push({ self, reason }),
    onStart: (self, info) => {
      starts.push({ self, ...info });
      sessions.set(self, createRealPeer({
        self, config: info.config, owners: info.owners, transport: info.transport,
      }));
    },
  });
  const host = bed.join({ seats: 1, room: null }, maker);
  const p1 = bed.join({ seats: 1, room: host.getLobby().roomCode }, maker);
  const p2 = bed.join({ seats: 1, room: host.getLobby().roomCode }, maker);
  bed.advance(400);
  host.dispatch({ type: 'setReady', seat: 0, value: true });
  p1.dispatch({ type: 'setReady', seat: 1, value: true });
  p2.dispatch({ type: 'setReady', seat: 2, value: true });
  bed.advance(250);
  host.start();
  runRoomSessions({
    bed,
    sessions,
    maxMs: 4000,
    until: () => sessions.size === 3 && [...sessions.values()].every((peer) => peer.updates >= 50),
  });
  assert.equal(sessions.size, 3);
  assert.ok([...sessions.values()].every((peer) => peer.updates >= 50));

  p2.leave();
  assert.equal(closed.find((entry) => entry.self === 2)?.reason, 'left');
  runRoomSessions({
    bed,
    sessions,
    maxMs: 3000,
    until: () => {
      const hostTransport = sessions.get(0).transport;
      const p1Transport = sessions.get(1).transport;
      return hostTransport.droppedAt(2) !== null && p1Transport.droppedAt(2) !== null
        && hostTransport.status().phase === 'playing' && p1Transport.status().phase === 'playing';
    },
  });
  const hostTransport = sessions.get(0).transport;
  const p1Transport = sessions.get(1).transport;
  const droppedAt = hostTransport.droppedAt(2);
  assert.notEqual(droppedAt, null);
  assert.equal(p1Transport.droppedAt(2), droppedAt);
  assert.equal(host.getLobby().seats[2].kind, 'human');
  assert.equal(host.getLobby().seats[2].deviceId, 'peer:2:2');
  assert.equal(p1.getLobby().seats[2].kind, 'human');
  assertEqualHashes(assert, new Map([[0, sessions.get(0)], [1, sessions.get(1)]]));

  host.endMatch();
  p1.endMatch();
  bed.advance(300);
  assert.equal(host.getLobby().seats[2].kind, 'off');
  assert.equal(host.getLobby().seats[2].deviceId, null);
  assert.deepEqual(p1.getLobby(), host.getLobby());
  assert.deepEqual(host.getOwners(), [0, 1, null, null]);
  assert.deepEqual(p1.getOwners(), [0, 1, null, null]);
  assert.equal(host.getTransport(), null);
  assert.equal(p1.getTransport(), null);
});
