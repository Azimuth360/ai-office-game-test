// One whole real match routed through tools/relay/rooms.mjs: no connection is ever closed.
import test from 'node:test';
import assert from 'node:assert/strict';

import { validate } from '../../../src/contracts/types.js';
import { canStart, reduceLobby, toMatchConfig } from '../../../src/modes/lobby.js';
import { createRoom } from '../../../src/net/room.js';
import { createRoomBed, runRoomSessions } from './room-harness.js';
import { assertEqualHashes, createRealPeer } from './real-match.js';

test('a real match through the real relay manager never closes a connection', () => {
  const bed = createRoomBed({
    seed: 71, delay: 50, jitter: 20, loss: 0.05, reorder: true,
  });
  const sessions = new Map();
  const starts = [];
  const closedReasons = [];
  const seed = 0x51a7c0de + 71;
  const maker = (info) => createRoom({
    self: info.self,
    room: info.room,
    seats: info.seats,
    send: info.send,
    now: () => bed.network.now(),
    reduceLobby,
    canStart,
    toMatchConfig,
    createSeed: () => seed,
    chooseDelay: () => 6,
    onLobby: (lobby) => { bed.network.setOwners(roomOwners(lobby)); },
    onStart: (start) => {
      starts.push({ self: info.self, ...start });
      sessions.set(info.self, createRealPeer({
        self: info.self,
        config: start.config,
        owners: start.owners,
        transport: start.transport,
      }));
    },
    onClosed: (reason) => closedReasons.push({ self: info.self, reason }),
  });

  /**
   * Reads seat owners from a lobby message, keeping the fake network's permission table current.
   * @param {object} lobby A LobbyState.
   * @returns {(number|null)[]} Owners by seat.
   */
  function roomOwners(lobby) {
    return Array.from({ length: 4 }, (_, seat) => {
      const entry = lobby?.seats?.[seat];
      if (!entry || entry.kind !== 'human' || typeof entry.deviceId !== 'string') return null;
      const match = /^peer:([0-9]+):([0-9]+)$/.exec(entry.deviceId);
      if (!match || Number(match[2]) !== seat) return null;
      return Number(match[1]);
    });
  }

  const host = bed.join({ seats: 2, room: null }, maker);
  const code = host.getLobby().roomCode;
  const p1 = bed.join({ seats: 2, room: code }, maker);
  bed.advance(600);
  assert.deepEqual(host.getOwners(), [0, 0, 1, 1]);
  assert.deepEqual(p1.getOwners(), [0, 0, 1, 1]);

  // One round: how long bots play is not what this test is about.
  host.dispatch({ type: 'setRounds', seat: null, value: 1 });
  host.dispatch({ type: 'setReady', seat: 0, value: true });
  host.dispatch({ type: 'setReady', seat: 1, value: true });
  p1.dispatch({ type: 'setReady', seat: 2, value: true });
  p1.dispatch({ type: 'setReady', seat: 3, value: true });
  bed.advance(400);
  assert.equal(canStart(host.getLobby()), true);

  host.start();
  runRoomSessions({
    bed,
    sessions,
    maxMs: 240000,
    until: () => {
      if (sessions.size !== 2) return false;
      const peers = [...sessions.values()];
      if (!peers.every((peer) => peer.match.getResult() !== null)) return false;
      return peers[0].updates === peers[1].updates;
    },
  });

  assert.deepEqual(bed.closed, [], 'the real relay closed no connection');
  assert.deepEqual(closedReasons, []);
  assert.equal(sessions.size, 2);
  assert.equal(starts.length, 2);
  assert.deepEqual(starts[0].config, starts[1].config);
  assert.deepEqual(starts[0].owners, [0, 0, 1, 1]);
  assert.equal(starts[0].delayTicks, 6);
  assert.equal(starts[0].config.seed, seed);
  assert.equal(validate('MatchConfig', starts[0].config).length, 0);
  for (const peer of sessions.values()) {
    assert.notEqual(peer.match.getResult(), null, `peer ${peer.self} finished`);
    assert.ok(!['desync', 'closed'].includes(peer.transport.status().phase));
    assert.ok(peer.updates > 300);
  }
  assert.equal(sessions.get(0).updates, sessions.get(1).updates);
  assertEqualHashes(assert, sessions, sessions.get(0).updates);
  assert.deepEqual(bed.relay.stats(), { rooms: 1, connections: 2 });
});
