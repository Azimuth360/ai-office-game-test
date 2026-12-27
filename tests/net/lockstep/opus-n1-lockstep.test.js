// OPUS PACK (N1). Protected. Peers run the real frame loop over a small seeded bad network with the relay's rules.
import test from 'node:test';
import assert from 'node:assert/strict';

import { createSession } from '../../../src/app/session.js';
import { assertImplements } from '../../../src/contracts/interfaces.js';
import { NET, packFrame, unpackFrame, validateNetMessage } from '../../../src/contracts/net.js';
import { createInputFrame, hashState, rngNext, validate } from '../../../src/contracts/types.js';
import { createLockstep } from '../../../src/net/lockstep.js';
import { createPressBuffer } from '../../../src/net/index.js';
import { createRoomManager } from '../../../tools/relay/rooms.mjs';

const FRAME_MS = 1000 / 60;

/** What a player holds at one tick: different for every seat and tick, and always a valid frame. */
const playedFrame = (seat, tick) => createInputFrame({
  moveX: ((tick * 7 + seat * 31) % 200) / 200 - 0.5, moveZ: ((tick * 13 + seat * 17) % 200) / 200 - 0.5,
  held: (tick + seat) & 31, pressed: (tick * 5 + seat) % 11 === 0 ? 1 : 0,
});
const botFrame = (seat, tick) => ({ moveX: 0, moveZ: 0, held: seat + 1, pressed: tick & 31 });

/**
 * Peers on one virtual clock. `net` may change while it runs: lossOf(from, to, msg) is a chance from 0 to 1.
 * Each peer's match is a hash over every input it was given, so one different input anywhere shows.
 */
function createWorld({ owners, delayTicks = 3, seed = 1, latency = 0, jitter = 0, lossOf = () => 0 }) {
  const rng = { rng: seed };
  const world = { time: 0, net: { latency, jitter, lossOf }, peers: new Map(), sent: [] };
  let flying = [];

  const post = (from, msg) => {
    assert.deepEqual(validateNetMessage(msg), []);
    assert.ok(JSON.stringify(msg).length < 1024);
    if (msg.type === 'input') assert.equal(owners[msg.seat], from, 'the relay closes a peer that writes to another seat');
    if (msg.type === 'drop') assert.equal(from, 0, 'the relay closes a peer that sends drop and is not the host');
    world.sent.push({ at: world.time, from, msg });
    for (const to of world.peers.keys()) {
      if (to === from || (msg.type === 'signal' && msg.to !== to)) continue;
      if (rngNext(rng) < world.net.lossOf(from, to, msg)) continue;
      const at = world.time + world.net.latency + world.net.jitter * rngNext(rng);
      flying.push({ at, from, to, text: JSON.stringify(msg) });
    }
  };

  for (const self of [...new Set(owners)].filter((o) => o !== null)) {
    const peer = {
      self, running: true, deaf: false, fps: 60, nextFrame: rngNext(rng) * FRAME_MS, inputs: [], tamperAt: null, hash: '', tick: 0,
    };
    peer.transport = createLockstep({
      self, owners, delayTicks, send: (msg) => post(self, msg), now: () => world.time, roomCode: 'BCDFG',
    });
    const state = { tick: 0, hash: '' };
    const match = {
      snapshot: () => ({ ...state }),
      update(buffered) {
        const { tick } = state;
        const inputs = buffered.map((frame, seat) => {
          const at = peer.transport.droppedAt(seat);
          return at !== null && tick >= at ? botFrame(seat, tick) : frame;
        });
        state.hash = hashState([state.hash, inputs, tick === peer.tamperAt]);
        state.tick += 1;
        peer.inputs.push(inputs);
        peer.tick = state.tick;
        if (state.tick % NET.hashEvery === 0) peer.transport.reportHash(tick, state.hash);
        return [];
      },
    };
    let sampled = 0;
    const input = {
      sample() {
        const tick = delayTicks + sampled++;
        return owners.map((owner, seat) => (owner === self ? playedFrame(seat, tick) : null));
      },
    };
    peer.session = createSession({ match, input, transport: peer.transport, pressBuffer: createPressBuffer() });
    world.peers.set(self, peer);
  }

  world.run = (ms) => {
    const until = world.time + ms;
    while (world.time < until) {
      world.time += 1;
      const due = flying.filter((m) => m.at <= world.time).sort((a, b) => a.at - b.at);
      flying = flying.filter((m) => m.at > world.time);
      for (const m of due) if (!world.peers.get(m.to).deaf) world.peers.get(m.to).transport.receive(m.from, JSON.parse(m.text));
      for (const peer of world.peers.values()) {
        if (!peer.running || world.time < peer.nextFrame) continue;
        peer.nextFrame += 1000 / peer.fps;
        peer.session.advance(1000 / peer.fps);
        assert.deepEqual(validate('NetStatus', peer.transport.status()), []);
      }
    }
  };
  world.phase = (self) => world.peers.get(self).transport.status().phase;
  return world;
}

/** Every tick two peers both ran had equal inputs, and those were what the players really did. */
function assertAgreed(world, selves, owners, delayTicks = 3) {
  const [first, ...rest] = selves.map((self) => world.peers.get(self));
  for (const other of rest) {
    const shared = Math.min(first.inputs.length, other.inputs.length);
    assert.deepEqual(other.inputs.slice(0, shared), first.inputs.slice(0, shared));
  }
  const drops = owners.map((_, seat) => first.transport.droppedAt(seat));
  for (const self of selves) {
    assert.deepEqual(owners.map((_, seat) => world.peers.get(self).transport.droppedAt(seat)), drops);
  }
  first.inputs.forEach((inputs, tick) => inputs.forEach((frame, seat) => {
    if (owners[seat] === null || (drops[seat] !== null && tick >= drops[seat])) return;
    const real = tick < delayTicks ? createInputFrame() : playedFrame(seat, tick);
    assert.deepEqual([frame.moveX, frame.moveZ, frame.held], Object.values(unpackFrame(packFrame(real))).slice(0, 3));
  }));
}

/** One peer with a hand-operated clock and wire. */
function createSolo({ self = 0, owners = [0, 1, null, null], delayTicks = 2 } = {}) {
  const solo = { time: 0, sent: [] };
  solo.transport = createLockstep({ self, owners, delayTicks, send: (m) => solo.sent.push(m), now: () => solo.time });
  solo.frames = (seat, firstTick, count) => ({
    type: 'input', seat, firstTick,
    frames: Array.from({ length: count }, (_, i) => packFrame(playedFrame(seat, firstTick + i))),
  });
  return solo;
}

test('it is an InputTransport, and its options are checked', () => {
  const { transport } = createSolo();
  assertImplements('InputTransport', transport);
  assert.deepEqual(transport.status(), {
    phase: 'playing', delayTicks: 2, rttMs: 0, stalledTicks: 0, waitingFor: [], roomCode: null,
  });
  const good = { self: 0, owners: [0, 1, null, null], delayTicks: 3, send() {}, now: () => 0 };
  for (const bad of [{ self: 2 }, { owners: [0, 1] }, { owners: [1, 1, 2, 2], self: 1 }, { delayTicks: 0 },
    { delayTicks: NET.delayTicks.max + 1 }, { send: null }, { now: null }]) {
    assert.throws(() => createLockstep({ ...good, ...bad }), /createLockstep/);
  }
});

test('ticks run once and in order, own frames are packed, and bot seats are neutral', () => {
  const { transport, frames } = createSolo();
  const mine = [createInputFrame({ moveX: 0.3, pressed: 1 }), createInputFrame({ held: 9 }), null, null];
  transport.submit(0, mine);
  assert.throws(() => transport.submit(0, mine), RangeError);
  assert.throws(() => transport.submit(2, mine), RangeError);
  assert.throws(() => transport.submit(1, [createInputFrame({ moveX: 1, moveZ: 1 })]), TypeError);
  assert.equal(transport.take(0), null, 'seat 1 is late');
  assert.throws(() => transport.take(1), RangeError);
  assert.deepEqual(transport.status().waitingFor, [1]);
  transport.receive(1, frames(1, 0, 1));
  const out = transport.take(0);
  assert.deepEqual(out[0], unpackFrame(packFrame(mine[0])));
  assert.deepEqual(out[1], unpackFrame(packFrame(playedFrame(1, 0))), 'never the local copy of a remote seat');
  assert.deepEqual(out.slice(2), [createInputFrame(), createInputFrame()]);
  assert.throws(() => transport.take(0), RangeError);
  assert.equal(transport.status().phase, 'playing');
});

test('two to four peers stay equal on good and bad networks, with several seats on one computer', () => {
  const nets = [
    { latency: 0 }, { latency: 40, jitter: 30, lossOf: () => 0.05 }, { latency: 150, jitter: 100, lossOf: () => 0.05 },
    { latency: 250, jitter: 120, lossOf: () => 0.05 }, { latency: 30, jitter: 200, lossOf: () => 0.3 },
  ];
  const tables = [[0, 1, null, null], [0, 0, 1, 1], [1, 0, 2, null], [0, 1, 2, 3]];
  nets.forEach((net, n) => tables.forEach((owners, o) => {
    const delayTicks = n < 2 ? 3 : 12;
    const world = createWorld({ owners, delayTicks, seed: n * 10 + o + 1, ...net });
    world.run(6000);
    const selves = [...world.peers.keys()];
    assertAgreed(world, selves, owners, delayTicks);
    for (const self of selves) {
      assert.ok(world.peers.get(self).tick > 120, `net ${n} owners ${o}: only ${world.peers.get(self).tick} ticks`);
      assert.ok(!['desync', 'closed'].includes(world.phase(self)));
      assert.deepEqual(owners.map((_, seat) => world.peers.get(self).transport.droppedAt(seat)), [null, null, null, null]);
    }
  }));
});

test('a good network never stalls, and a message stays small', () => {
  const owners = [0, 1, 2, 3];
  const world = createWorld({ owners, delayTicks: 3, latency: 15 });
  world.run(1000);
  const before = world.peers.get(0).tick;
  world.run(5000);
  assert.ok(world.peers.get(0).tick - before >= 298);
  const longest = Math.max(...world.sent.filter((s) => s.msg.type === 'input').map((s) => s.msg.frames.length));
  assert.ok(longest <= 2 * 3 + 2, `${longest} frames in one message`);
});

test('an outage stalls everyone, shows who is late, and heals without a drop', () => {
  const owners = [0, 1, 2, null];
  const world = createWorld({ owners, latency: 20, seed: 4 });
  world.run(1000);
  world.net.lossOf = (from, to) => (from === 2 || to === 2 ? 1 : 0);
  world.run(5000);
  const { phase, waitingFor, stalledTicks } = world.peers.get(0).transport.status();
  assert.equal(phase, 'stalled');
  assert.deepEqual(waitingFor, [2]);
  assert.ok(stalledTicks > 280 && stalledTicks <= 300, `${stalledTicks}`);
  const ran = world.peers.get(0).tick;
  world.net.lossOf = () => 0;
  world.run(2000);
  assert.ok(world.peers.get(0).tick > ran + 100);
  assert.equal(world.phase(0), 'playing');
  assertAgreed(world, [0, 1, 2], owners);
  assert.equal(world.peers.get(0).transport.droppedAt(2), null);
});

test('a survivor ran frames of the lost peer that the host never got: all agree on a tick after them', () => {
  const owners = [0, 1, 2, null];
  const world = createWorld({ owners, delayTicks: 6, latency: 30, seed: 9 });
  world.run(1000);
  world.net.lossOf = (from, to) => (from === 2 && to === 0 ? 1 : 0); // the host stops hearing peer 2 first
  world.run(90);
  world.peers.get(2).running = false;
  world.run(1000);
  assert.ok(world.peers.get(1).tick > world.peers.get(0).tick, 'peer 1 is ahead of the host');
  const ahead = world.peers.get(1).tick;
  world.run(10000);
  const at = world.peers.get(0).transport.droppedAt(2);
  assert.ok(at >= ahead, `dropped at ${at}, but peer 1 had already run ${ahead} ticks`);
  assertAgreed(world, [0, 1], owners, 6);
  assert.ok(world.peers.get(0).tick > at + 30);
  assert.deepEqual([world.phase(0), world.phase(1)], ['playing', 'playing']);
});

test('silence drops a seat after 10 s, also with loss, and every seat of that peer goes', () => {
  const owners = [0, 2, 1, 2];
  const world = createWorld({ owners, latency: 60, jitter: 60, lossOf: () => 0.1, seed: 5, delayTicks: 6 });
  world.run(1500);
  world.peers.get(2).running = false;
  world.run(9000);
  assert.equal(world.peers.get(0).transport.droppedAt(1), null);
  world.run(3000);
  for (const seat of [1, 3]) assert.notEqual(world.peers.get(1).transport.droppedAt(seat), null);
  assertAgreed(world, [0, 1], owners, 6);
  assert.deepEqual([world.phase(0), world.phase(1)], ['playing', 'playing']);
});

test('bye drops a seat at once; between two peers the host plays on alone', () => {
  const owners = [0, 1, null, null];
  const world = createWorld({ owners, latency: 20 });
  world.run(1000);
  world.peers.get(1).running = false;
  world.peers.get(0).transport.receive(1, { type: 'bye' });
  assert.notEqual(world.peers.get(0).transport.droppedAt(1), null);
  const ran = world.peers.get(0).tick;
  world.run(1000);
  assert.ok(world.peers.get(0).tick >= ran + 58);
  assertAgreed(world, [0], owners);
});

test('two peers lost together, and a peer lost while it owes a report, do not block the others', () => {
  const owners = [0, 1, 2, 3];
  const both = createWorld({ owners, latency: 30, seed: 2 });
  both.run(1000);
  both.peers.get(2).running = false;
  both.run(40);
  both.peers.get(3).running = false;
  both.run(12000);
  assertAgreed(both, [0, 1], owners);
  assert.ok(both.peers.get(1).tick > both.peers.get(0).transport.droppedAt(3) + 30);

  const later = createWorld({ owners, latency: 30, seed: 3 });
  later.run(1000);
  later.peers.get(3).running = false;
  later.net.lossOf = (from, to, msg) => (msg.type === 'signal' && from === 2 ? 1 : 0); // its report never arrives
  later.run(25000);
  assertAgreed(later, [0, 1], owners);
  assert.notEqual(later.peers.get(0).transport.droppedAt(2), null);
  assert.equal(later.phase(1), 'playing');
});

test('the host drops the silent peer, not the one that is stuck waiting for it', () => {
  const owners = [0, 1, 2, null];
  const world = createWorld({ owners, delayTicks: 6, latency: 20, seed: 6 });
  world.run(1000);
  world.net.lossOf = (from, to) => (from === 2 && to === 1 ? 1 : 0); // peer 1 stops hearing peer 2 first
  world.run(200);
  world.peers.get(2).running = false;
  world.run(5000);
  assert.deepEqual(world.peers.get(0).transport.status().waitingFor, [1], 'the host lacks only the innocent one');
  world.run(7000);
  assert.equal(world.peers.get(0).transport.droppedAt(1), null);
  assert.notEqual(world.peers.get(0).transport.droppedAt(2), null);
  assertAgreed(world, [0, 1], owners, 6);
  assert.equal(world.phase(1), 'playing');
});

test('a peer that comes back after it was dropped is told, and closes', () => {
  const owners = [0, 1, 2, null];
  const world = createWorld({ owners, latency: 20, seed: 8 });
  world.run(1000);
  const asleep = world.peers.get(2);
  asleep.running = false;
  asleep.deaf = true;
  world.run(12000);
  asleep.running = true;
  asleep.deaf = false;
  assert.notEqual(world.phase(2), 'closed');
  world.run(1000);
  assert.equal(world.phase(2), 'closed');
  assert.deepEqual([world.phase(0), world.phase(1)], ['playing', 'playing']);
  assertAgreed(world, [0, 1], owners);
});

test('a hidden tab that still answers messages is dropped as fast as a dead one', () => {
  const owners = [0, 1, 2, null];
  const world = createWorld({ owners, latency: 20, seed: 7 });
  world.run(1000);
  world.peers.get(1).running = false; // both keep receiving, and peer 2 answers for peer 1's seat
  world.run(50);
  world.peers.get(2).running = false;
  world.run(11000);
  for (const seat of [1, 2]) assert.notEqual(world.peers.get(0).transport.droppedAt(seat), null);
  assert.equal(world.phase(0), 'playing');
});

test('without the host the match closes, at once on bye and after 10 s of silence', () => {
  const world = createWorld({ owners: [0, 1, null, null], latency: 20 });
  world.run(500);
  world.peers.get(0).running = false;
  world.run(9500);
  assert.equal(world.phase(1), 'stalled');
  world.run(800);
  assert.equal(world.phase(1), 'closed');

  const { transport } = createSolo({ self: 1 });
  transport.receive(0, { type: 'bye' });
  assert.equal(transport.status().phase, 'closed');
  assert.equal(transport.take(0), null);
});

test('a changed state is reported as desync by every peer within 60 ticks, also when hashes get lost', () => {
  const owners = [0, 1, 2, 3];
  for (let seed = 1; seed <= 5; seed++) {
    const world = createWorld({ owners, delayTicks: 6, latency: 50, jitter: 30, lossOf: () => 0.05, seed });
    world.peers.get(2).tamperAt = 150; // hashed after tick 179
    world.run(8000);
    for (const [self, peer] of world.peers) {
      assert.equal(world.phase(self), 'desync');
      assert.ok(peer.tick >= 180 && peer.tick <= 210, `peer ${self} ran ${peer.tick} ticks`);
      assert.equal(peer.transport.take(peer.tick), null);
    }
  }
});

test('waiting is measured in time, not in calls, and a hidden tab or a sleeping computer drops nobody', () => {
  const solo = createSolo();
  const { transport, frames } = solo;
  for (let t = 0; t <= 2; t++) transport.submit(t, []);
  const wait = (ms, step) => { for (let t = 0; t < ms; t += step) { solo.time += step; transport.take(0); } };
  transport.take(0);
  wait(2000, 5);
  assert.equal(transport.status().stalledTicks, 120);
  solo.time += 3600000;
  assert.equal(transport.take(0), null);
  assert.equal(transport.droppedAt(1), null);
  transport.receive(1, frames(1, 0, 3));
  assert.notEqual(transport.take(0), null);
  assert.equal(transport.status().stalledTicks, 0);
});

test('while it waits it repeats its frames about ten times a second, whatever the frame rate', () => {
  for (const step of [4, 33]) {
    const solo = createSolo();
    for (let t = 0; t <= 2; t++) solo.transport.submit(t, []);
    solo.transport.take(0);
    solo.sent.length = 0;
    for (let t = 0; t < 2000; t += step) { solo.time += step; solo.transport.take(0); }
    const inputs = solo.sent.filter((m) => m.type === 'input');
    assert.ok(inputs.length >= 14 && inputs.length <= 20, `${inputs.length}`);
    assert.equal(inputs[0].firstTick, 0);
    assert.equal(inputs[0].frames.length, 3);
  }
});

test('rubbish and foreign messages change nothing', () => {
  const setup = () => {
    const solo = createSolo({ self: 1, owners: [0, 1, 2, null] });
    for (let t = 0; t <= 2; t++) solo.transport.submit(t, []);
    solo.sent.length = 0;
    return solo;
  };
  const ok = packFrame(playedFrame(0, 0));
  const input = (over) => ({ type: 'input', seat: 0, firstTick: 0, frames: [ok], ...over });
  const cases = [
    [0, null], [0, 'x'], [0, {}], [0, { type: 'nope' }], [0, { ...input(), extra: 1 }],
    [2, input()], [0, input({ seat: 1 })], [0, input({ seat: 3 })], [0, input({ seat: 9 })], [7, input()], [1, input()],
    [0, input({ frames: [-1] })], [0, input({ frames: [1.5] })], [0, input({ frames: ['1'] })],
    [0, input({ frames: [0x7f7f0000] })], // moveX 1 and moveZ 1: faster than a stick can go
    [0, input({ frames: [0x80000000] })], // moveX -128 / 127
    [0, input({ frames: new Array(65).fill(0) })], [0, input({ firstTick: 2 })], [0, input({ firstTick: 6 })], [0, input({ firstTick: 4000000000 })],
    [2, { type: 'drop', seat: 0, atTick: 5 }], [0, { type: 'drop', seat: 0, atTick: 5 }], [0, { type: 'drop', seat: 3, atTick: 5 }],
    [0, { type: 'drop', seat: 2, atTick: 5000 }], [0, { type: 'hash', tick: 58, hash: 'x' }], [0, { type: 'hash', tick: 5999, hash: 'x' }],
    [2, { type: 'signal', to: 1, data: { lockstep: 'hold', seat: 2 } }], [0, { type: 'signal', to: 2, data: { lockstep: 'hold', seat: 2 } }],
    [0, { type: 'signal', to: 1, data: null }], [0, { type: 'signal', to: 1, data: { lockstep: 'hold', seat: 0 } }],
    [0, { type: 'signal', to: 1, data: { lockstep: 'hold', seat: 1 } }], [0, { type: 'signal', to: 1, data: { sdp: 'for the client' } }],
    [0, { type: 'signal', to: 1, data: { lockstep: 'fill', seat: 2, firstTick: 0, frames: [ok] } }],
    [2, { type: 'signal', to: 1, data: { lockstep: 'held', seat: 0, firstTick: 0, frames: [ok] } }],
    [2, { type: 'drop', seat: 2, atTick: 5 }], [2, { type: 'bye' }], [0, { type: 'start', config: {}, delayTicks: 3 }],
  ];
  for (const [from, msg] of cases) {
    const label = `${from}: ${JSON.stringify(msg)}`.slice(0, 120);
    const { transport, sent, frames } = setup();
    transport.receive(from, msg);
    assert.equal(transport.take(0), null, label);
    assert.deepEqual(transport.status().waitingFor, [0, 2], label);
    assert.equal(transport.status().phase, 'stalled', label);
    assert.deepEqual([0, 1, 2, 3].map(transport.droppedAt), [null, null, null, null], label);
    assert.deepEqual(sent.filter((m) => m.type === 'signal'), [], label);
    transport.receive(0, frames(0, 0, 1));
    transport.receive(2, frames(2, 0, 1));
    assert.deepEqual(transport.take(0)[0], unpackFrame(ok), label);
  }
});

test('a frame cannot be changed once it was sent', () => {
  const { transport, frames } = createSolo();
  for (let t = 0; t <= 2; t++) transport.submit(t, []);
  transport.receive(1, frames(1, 0, 2));
  transport.receive(1, { type: 'input', seat: 1, firstTick: 0, frames: [0, 0, 0] });
  assert.deepEqual(transport.take(0)[1], unpackFrame(packFrame(playedFrame(1, 0))));
  assert.deepEqual(transport.take(1)[1], unpackFrame(packFrame(playedFrame(1, 1))));
});

test('a peer cannot fill the memory with frames of the far future', () => {
  const { transport, frames } = createSolo();
  for (let t = 0; t <= 2; t++) transport.submit(t, []);
  transport.receive(1, frames(1, 0, 60)); // submitted 2, delay 2: nothing after tick 5 can be real
  for (let t = 3; t <= 8; t++) transport.submit(t, []);
  for (let t = 0; t <= 5; t++) assert.notEqual(transport.take(t), null);
  assert.equal(transport.take(6), null);
});

test('after reporting on a seat a peer takes no more frames from its owner, and plays up to the drop tick', () => {
  const { transport, frames, sent } = createSolo({ self: 1, owners: [0, 1, 2, null] });
  for (let t = 0; t <= 4; t++) transport.submit(t, []);
  transport.receive(0, frames(0, 0, 7));
  transport.receive(2, frames(2, 0, 2));
  sent.length = 0;
  transport.receive(0, { type: 'signal', to: 1, data: { lockstep: 'hold', seat: 2 } });
  assert.deepEqual(sent, [{ type: 'signal', to: 0, data: { lockstep: 'held', seat: 2, firstTick: 0, frames: frames(2, 0, 2).frames } }]);
  transport.receive(2, frames(2, 0, 5));
  assert.notEqual(transport.take(0), null);
  assert.notEqual(transport.take(1), null);
  assert.equal(transport.take(2), null, 'the late frame does not count');
  transport.receive(0, { type: 'drop', seat: 2, atTick: 3 });
  assert.equal(transport.take(2), null, 'one real frame is still missing');
  transport.receive(0, { type: 'signal', to: 1, data: { lockstep: 'fill', seat: 2, firstTick: 1, frames: frames(2, 1, 4).frames } });
  assert.deepEqual(transport.take(2)[2], unpackFrame(packFrame(playedFrame(2, 2))));
  assert.deepEqual(transport.take(3)[2], createInputFrame());
  assert.equal(transport.droppedAt(2), 3);
});

test('a drop tick that was already played, and a hash that came first, are both a desync', () => {
  const late = createSolo({ self: 1, owners: [0, 1, 2, null] });
  for (let t = 0; t <= 2; t++) late.transport.submit(t, []);
  for (const seat of [0, 2]) late.transport.receive(seat, late.frames(seat, 0, 3));
  for (let t = 0; t <= 2; t++) late.transport.take(t);
  late.transport.receive(0, { type: 'drop', seat: 2, atTick: 1 });
  assert.equal(late.transport.status().phase, 'desync');

  const { transport, frames } = createSolo();
  for (let t = 0; t < 60; t++) {
    transport.submit(t, []);
    transport.receive(1, frames(1, t, 1));
    if (t === 59) transport.receive(1, { type: 'hash', tick: 59, hash: 'theirs' });
    transport.take(t);
  }
  assert.throws(() => transport.reportHash(58, 'mine'), RangeError);
  assert.equal(transport.status().phase, 'playing');
  transport.reportHash(59, 'mine');
  assert.equal(transport.status().phase, 'desync');
});

test('dispose closes quietly', () => {
  const { transport, sent } = createSolo();
  transport.submit(0, []);
  sent.length = 0;
  transport.dispose();
  transport.dispose();
  transport.submit(1, []);
  assert.equal(transport.take(0), null);
  assert.equal(transport.status().phase, 'closed');
  assert.deepEqual(sent, []);
});

test('the real relay carries a whole match with a lost peer and closes no connection of the others', () => {
  let time = 0;
  const relay = createRoomManager({ now: () => time, randomInt: () => 0 });
  const owners = [0, 1, 1, 2];
  const peers = [];
  const inbox = [];
  const closed = [];
  const perform = (actions) => {
    for (const action of actions) if (action.close === undefined) inbox.push(action); else closed.push(action);
  };
  const hello = { type: 'hello', protocol: NET.protocol, contract: 2, rulesHash: 'r', room: null };
  [1, 2, 1].forEach((seats, id) => {
    perform(relay.connect(id, `address ${id}`));
    perform(relay.receive(id, JSON.stringify({ ...hello, seats, room: id === 0 ? null : 'BBBBB' })));
  });
  inbox.length = 0;
  for (const self of [0, 1, 2]) {
    const transport = createLockstep({
      self, owners, delayTicks: 3, now: () => time, send: (msg) => perform(relay.receive(self, JSON.stringify(msg))),
    });
    const peer = { transport, tick: 0, seen: [], running: true };
    for (let t = 0; t < 3; t++) transport.submit(t, []);
    peers.push(peer);
  }
  const step = () => {
    time += FRAME_MS;
    for (const { to, text } of inbox.splice(0)) { const { from, msg } = JSON.parse(text); peers[to].transport.receive(from, msg); }
    peers.forEach((peer) => {
      if (!peer.running) return;
      if (!peer.waiting) peer.transport.submit(peer.tick + 3, owners.map((_, seat) => playedFrame(seat, peer.tick + 3)));
      const out = peer.transport.take(peer.tick);
      peer.waiting = out === null;
      if (out) { peer.seen.push(out); peer.tick += 1; if (peer.tick % 60 === 0) peer.transport.reportHash(peer.tick - 1, hashState(peer.seen)); }
    });
  };
  for (let i = 0; i < 200; i++) step();
  peers[2].running = false;
  perform(relay.disconnect(2)); // the relay tells the others with a bye
  for (let i = 0; i < 200; i++) step();
  assert.deepEqual(closed, []);
  assert.ok(peers[1].tick > 390, `${peers[1].tick}`);
  assert.notEqual(peers[1].transport.droppedAt(3), null);
  assert.equal(peers[1].transport.droppedAt(3), peers[0].transport.droppedAt(3));
  const shared = Math.min(peers[0].tick, peers[1].tick);
  assert.deepEqual(peers[1].seen.slice(0, shared), peers[0].seen.slice(0, shared));
});
