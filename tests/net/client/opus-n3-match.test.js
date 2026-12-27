// OPUS PACK (N3). Protected. Whole matches: the real room, lockstep, frame loop and relay rooms with direct links on
// top. createPeer() below is the smallest client that wires them together correctly, also for a rematch.
import test from 'node:test';
import assert from 'node:assert/strict';

import { createSession } from '../../../src/app/session.js';
import { NET } from '../../../src/contracts/net.js';
import { createInputFrame, rngNext } from '../../../src/contracts/types.js';
import { canStart, reduceLobby, toMatchConfig } from '../../../src/modes/lobby.js';
import { createWebRtcMesh } from '../../../src/net/client/webrtc.js';
import { createPressBuffer } from '../../../src/net/index.js';
import { createRoom } from '../../../src/net/room.js';
import { createRoomManager } from '../../../tools/relay/rooms.mjs';
import { createFakeClock, createRtcWorld } from './fake-rtc.js';

const FRAME_MS = 1000 / 60;
const MATCH_TYPES = new Set(['input', 'hash', 'drop', 'signal']);

const playedFrame = (seat, tick, seed) => createInputFrame({
  moveX: ((tick * 7 + seat * 31 + seed) % 200) / 200 - 0.5, held: (tick + seat) & 31, pressed: (tick + seed) % 11 === 0 ? 1 : 0,
});

/** Peers around one real relay manager. Its messages arrive in order after `relayMs`, like TCP. */
function createTable({ seed = 1, relayMs = 30 } = {}) {
  const clock = createFakeClock();
  const world = createRtcWorld(clock);
  const rng = { rng: seed };
  const table = { clock, world, rng, peers: [], relayed: [], closed: [], code: null, seed: 1000 * seed };
  const manager = createRoomManager({ now: clock.now, randomInt: (n) => Math.floor(rngNext(rng) * n) });
  const act = (actions) => {
    for (const action of actions) {
      if (Object.hasOwn(action, 'close')) table.closed.push(action);
      else clock.setTimeout(() => table.peers[action.to].receiveText(action.text), relayMs);
    }
  };

  table.addPeer = async ({ rtc = true } = {}) => {
    const index = table.peers.length;
    const peer = createPeer(table, {
      self: index,
      rtc,
      toRelay(msg) {
        table.relayed.push({ at: clock.now(), from: index, type: msg.type });
        const text = JSON.stringify(msg);
        clock.setTimeout(() => act(manager.receive(index, text)), relayMs);
      },
    });
    table.peers.push(peer);
    manager.connect(index, 'home');
    peer.toRelay({ type: 'hello', protocol: NET.protocol, contract: 2, rulesHash: 'x', room: table.code, seats: 1 });
    await clock.advance(200);
    table.code ??= peer.room.getLobby().roomCode;
    return peer;
  };
  table.frame = async () => {
    await clock.advance(FRAME_MS);
    for (const peer of table.peers) peer.session?.advance(FRAME_MS);
  };
  table.frames = async (count) => { for (let i = 0; i < count; i++) await table.frame(); };
  /** Host only: everybody is ready, and the match begins. */
  table.start = async () => {
    for (const peer of table.peers) {
      if (!peer.room.getLobby().seats[peer.self].ready) peer.room.dispatch({ type: 'setReady', seat: peer.self, value: true });
    }
    await clock.advance(200);
    table.peers[0].room.start();
  };
  /** Runs until all peers have played `ticks` ticks of the running match. */
  table.play = async (ticks, limit = ticks * 4) => {
    const started = clock.now();
    for (let i = 0; i < limit && !table.peers.every((p) => p.log.length >= ticks); i++) await table.frame();
    const counts = table.peers.map((p) => p.log.length);
    assert.ok(counts.every((n) => n >= ticks), `stuck at ${counts} after ${clock.now() - started} ms`);
  };
  /** Every peer saw exactly what everybody pressed. */
  table.check = (ticks) => {
    const [{ config }] = table.peers;
    for (const peer of table.peers) {
      assert.equal(peer.config.seed, config.seed);
      assert.deepEqual(peer.log.slice(0, ticks), table.peers[0].log.slice(0, ticks));
      table.peers.forEach((_, seat) => assert.equal(peer.transport.droppedAt(seat), null));
      assert.equal(peer.mesh.status().errors, 0);
    }
    for (let tick = 3; tick < ticks; tick++) {
      table.peers.forEach((_, seat) => {
        assert.equal(table.peers[0].log[tick][seat], playedFrame(seat, tick - 3, config.seed).held, `tick ${tick}`);
      });
    }
    assert.deepEqual(table.closed, []);
  };
  table.dispose = () => {
    for (const peer of table.peers) peer.mesh.dispose();
    assert.equal(world.open().length, 0);
  };
  return table;
}

/** See the head of the file. `receiveText` gets everything that the relay sends to this peer. */
function createPeer(table, { self, rtc, toRelay }) {
  const { clock, world } = table;
  const peer = { self, toRelay, room: null, mesh: null, starts: 0, log: [], session: null, heldStart: null };

  const onStart = ({ config, transport }) => {
    peer.mesh.beginMatch(config.seed); // first of all: it delivers what came too early
    peer.starts += 1;
    peer.config = config;
    peer.transport = transport;
    const log = [];
    peer.log = log;
    let sampled = 0;
    peer.session = createSession({
      transport,
      pressBuffer: createPressBuffer(),
      input: {
        sample: () => {
          const frames = [null, null, null, null];
          frames[self] = playedFrame(self, sampled++, config.seed);
          return frames;
        },
      },
      match: {
        snapshot: () => ({}),
        update(inputs) {
          log.push(inputs.map((frame) => frame.held));
          if (log.length % NET.hashEvery === 0) transport.reportHash(log.length - 1, JSON.stringify(log.at(-1)));
          return [];
        },
      },
    });
  };

  const onWelcome = ({ peer: number, room, seats }) => {
    assert.equal(number, self);
    peer.mesh = createWebRtcMesh({
      self,
      sendRelay: toRelay,
      onMessage: (from, msg) => peer.room.receiveText(JSON.stringify({ from, msg })),
      RTCPeerConnection: rtc ? world.peerConnection(self) : null,
      setTimeout: clock.setTimeout,
      clearTimeout: clock.clearTimeout,
      now: clock.now,
      random: () => rngNext(table.rng),
    });
    peer.room = createRoom({
      self, room, seats, now: clock.now, reduceLobby, canStart, toMatchConfig, onStart,
      send: (msg) => { if (!peer.mesh.send(msg)) toRelay(msg); },
      createSeed: () => { table.seed += 1; return table.seed; },
      chooseDelay: () => 3,
    });
  };

  peer.receiveText = (text) => {
    const { from, msg } = JSON.parse(text);
    if (msg.type === 'welcome') { onWelcome(msg); return; }
    if (msg.type === 'hello') peer.mesh.addPeer(from);
    if (msg.type === 'signal' && peer.mesh.receiveSignal(from, msg)) return;
    if (from === 0 && msg.type === 'start' && peer.room.getTransport() !== null) {
      peer.heldStart = text; // the host is faster. The room would throw this away
      return;
    }
    if (from === 0 && msg.type === 'lobby') peer.heldStart = null; // the host has ended that match too
    if (peer.heldStart !== null && MATCH_TYPES.has(msg.type)) return; // of the next match. The lockstep repairs it
    peer.room.receiveText(text);
    if (msg.type === 'bye') peer.mesh.removePeer(from);
  };

  peer.endMatch = () => {
    peer.session = null;
    peer.room.endMatch();
    peer.mesh.endMatch();
    const text = peer.heldStart;
    peer.heldStart = null;
    if (text !== null) peer.room.receiveText(text);
  };
  return peer;
}

const since = (table, at) => table.relayed.filter((m) => m.at >= at && MATCH_TYPES.has(m.type));

test('with links to everybody, a match runs without the relay', async () => {
  const table = createTable();
  for (let i = 0; i < 4; i++) await table.addPeer();
  await table.start();
  const at = table.clock.now();
  await table.play(300);
  table.check(300);
  assert.equal(since(table, at).length, 0);
  assert.equal(table.peers[0].transport.status().phase, 'playing');
  table.dispose();
});

test('all links break and come back in mid-match: the relay fills the gap and no input is lost or doubled', async () => {
  const table = createTable({ seed: 2 });
  for (let i = 0; i < 3; i++) await table.addPeer();
  await table.start();
  await table.play(200);
  const at = table.clock.now();
  table.world.net.lose = () => true;
  let longest = 0;
  for (let i = 0; i < 240; i++) {
    await table.frame();
    longest = Math.max(longest, ...table.peers.map((p) => p.transport.status().stalledTicks));
  }
  assert.ok(longest > 0 && longest <= 66, `stalled for ${longest} ticks`);
  assert.ok(since(table, at).length > 100);
  assert.ok(table.peers.every((p) => p.mesh.status().peers.every((l) => l.state !== 'direct')));

  table.world.net.lose = () => false;
  await table.frames(60 * 12);
  assert.ok(table.peers.every((p) => p.mesh.status().peers.every((l) => l.state === 'direct')));
  const healed = table.clock.now();
  await table.play(table.peers[0].log.length + 200);
  assert.equal(since(table, healed).length, 0);
  table.check(table.peers[0].log.length - 10);
  table.dispose();
});

test('a peer without WebRTC plays with peers that have it', async () => {
  const table = createTable({ seed: 3 });
  await table.addPeer();
  await table.addPeer();
  await table.addPeer({ rtc: false });
  await table.start();
  await table.play(300);
  table.check(300);
  table.dispose();
});

test('bad links that flap at random never change what is played', async () => {
  for (let seed = 10; seed < 18; seed++) {
    const table = createTable({ seed, relayMs: 5 + seed });
    for (let i = 0; i < 2 + (seed % 3); i++) await table.addPeer();
    await table.start();
    const { net } = table.world;
    const dead = new Set();
    net.lose = (from, to) => dead.has(`${from}${to}`) || rngNext(table.rng) < 0.1;
    for (let i = 0; i < 20; i++) {
      dead.clear();
      net.latency = 40 * rngNext(table.rng);
      for (const a of table.peers) for (const b of table.peers) if (rngNext(table.rng) < 0.3) dead.add(`${a.self}${b.self}`);
      if (rngNext(table.rng) < 0.3) table.world.of(1)?.setState('failed');
      await table.frames(40);
    }
    const least = Math.min(...table.peers.map((p) => p.log.length));
    assert.ok(least > 200, `seed ${seed}: only ${least} ticks`);
    table.check(least);
    table.dispose();
  }
});

test('the host starts the next match while a guest is still in the last one: the guest joins it', async () => {
  for (const rtc of [true, false]) {
    const table = createTable({ seed: 4 });
    for (let i = 0; i < 3; i++) await table.addPeer({ rtc });
    const [host, quick, slow] = table.peers;
    await table.start();
    await table.play(150);
    const { seed } = slow.config;
    const links = table.world.all.length;

    host.endMatch();
    quick.endMatch();
    await table.frames(10);
    await table.start();
    await table.frames(180); // three seconds of results on the slow peer
    assert.equal(quick.starts, 2);
    assert.equal(slow.starts, 1);
    assert.equal(slow.config.seed, seed);
    assert.ok(!['desync', 'closed'].includes(slow.transport.status().phase), 'the last match is not disturbed');
    assert.ok(quick.log.length < 10, 'the others wait');

    slow.endMatch();
    assert.equal(slow.starts, 2);
    await table.play(300);
    table.check(300);
    assert.equal(table.world.all.length, links, 'the links are used again');
    table.dispose();
  }
});

test('a guest that slept through a whole match waits for the one after it', async () => {
  const table = createTable({ seed: 5 });
  for (let i = 0; i < 2; i++) await table.addPeer();
  const [host, guest] = table.peers;
  await table.start();
  await table.play(100);
  host.endMatch();
  await table.frames(5);
  await table.start();
  await table.frames(30);
  assert.notEqual(guest.heldStart, null);
  host.endMatch(); // gives up
  await table.frames(10);
  guest.endMatch();
  assert.equal(guest.starts, 1, 'that match is over');
  await table.start();
  await table.play(200);
  assert.equal(guest.starts, 2);
  assert.equal(host.starts, 3);
  table.check(200);
  table.dispose();
});
