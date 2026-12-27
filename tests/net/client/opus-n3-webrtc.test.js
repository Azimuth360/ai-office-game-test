// OPUS PACK (N3). Protected. The direct links alone, on fake connections and a virtual clock.
import test from 'node:test';
import assert from 'node:assert/strict';

import { NET, validateNetMessage } from '../../../src/contracts/net.js';
import { RTC, createWebRtcMesh } from '../../../src/net/client/webrtc.js';
import { createFakeClock, createRtcWorld } from './fake-rtc.js';

const RELAY_MS = 10;
const input = (seat, firstTick = 0, frames = [7]) => ({ type: 'input', seat, firstTick, frames });
const hold = (to, seat = 1) => ({ type: 'signal', to, data: { lockstep: 'hold', seat } });

/**
 * Meshes that know each other, with a relay that passes signals on in order. `relay.edit(entry)` may return another
 * list of entries to deliver. `legacy` peers have no RTCPeerConnection, and `edit` may change it for the others.
 */
function createRig(numbers, { legacy = [], join = true, edit = (Base) => Base, options = {} } = {}) {
  const clock = createFakeClock();
  const world = createRtcWorld(clock);
  const rig = { clock, world, peers: new Map(), signals: [], relay: { edit: (entry) => [entry] }, timers: new Set() };
  const unchecked = [];
  const advance = clock.advance;
  clock.advance = async (ms) => { // checks here, because the mesh would swallow what sendRelay throws
    await advance(ms);
    for (const msg of unchecked.splice(0)) {
      assert.deepEqual(validateNetMessage(msg), []);
      assert.ok(JSON.stringify(msg).length <= NET.maxMessageBytes);
      assert.equal(Object.hasOwn(msg.data, 'lockstep'), false, 'the room would take it for the lockstep');
    }
  };
  let ids = 0;
  const deliver = ({ from, msg, ms = RELAY_MS }) => clock.setTimeout(() => {
    rig.peers.get(msg.to)?.mesh.receiveSignal(from, msg);
  }, ms);
  rig.signal = (from, to, data, ms) => deliver({ from, msg: { type: 'signal', to, data }, ms });

  rig.create = (self) => {
    const peer = { self, got: [], states: [] };
    peer.mesh = createWebRtcMesh({
      self,
      sendRelay(msg) {
        unchecked.push(msg);
        const entry = { from: self, msg: JSON.parse(JSON.stringify(msg)) };
        rig.signals.push(entry);
        rig.relay.edit(entry).forEach(deliver);
      },
      onMessage: (from, msg) => peer.got.push({ from, msg }),
      onState: (other, state) => peer.states.push(`${other} ${state}`),
      RTCPeerConnection: legacy.includes(self) ? null : edit(world.peerConnection(self), self),
      setTimeout(run, ms) {
        const id = clock.setTimeout(() => { rig.timers.delete(id); run(); }, ms);
        rig.timers.add(id);
        return id;
      },
      clearTimeout(id) { rig.timers.delete(id); clock.clearTimeout(id); },
      now: clock.now,
      random: () => { ids += 0.001; return ids; },
      ...options,
    });
    rig.peers.set(self, peer);
    return peer;
  };
  rig.mesh = (self) => rig.peers.get(self).mesh;
  rig.got = (self) => rig.peers.get(self).got;
  rig.state = (self, other) => rig.mesh(self).status().peers.find((p) => p.peer === other)?.state;
  rig.kinds = () => rig.signals.map(({ from, msg }) => `${from}>${msg.to} ${msg.data.rtc}`);
  rig.each = (run) => { for (const { mesh, self } of rig.peers.values()) run(mesh, self); };
  rig.disposeAll = () => {
    rig.each((mesh) => mesh.dispose());
    assert.equal(world.open().length, 0, 'every connection is closed');
    assert.equal(rig.timers.size, 0, 'every timer is stopped');
    for (const pc of world.all) {
      for (const name of ['onicecandidate', 'onconnectionstatechange', 'oniceconnectionstatechange']) assert.equal(pc[name], null);
      if (!pc.channel) continue;
      assert.equal(pc.channel.readyState, 'closed');
      for (const name of ['onopen', 'onclose', 'onmessage']) assert.equal(pc.channel[name], null);
    }
  };
  for (const self of numbers) rig.create(self);
  if (join) rig.each((mesh, self) => numbers.forEach((other) => { if (other !== self) mesh.addPeer(other); }));
  return rig;
}

/** A rig whose links all work, with match 100 running. */
async function openRig(numbers, options) {
  const rig = createRig(numbers, options);
  await rig.clock.advance(500);
  for (const a of numbers) for (const b of numbers) if (a !== b) assert.equal(rig.state(a, b), 'direct');
  rig.each((mesh) => mesh.beginMatch(100));
  return rig;
}

test('the times and limits are the ones that the notes and the other tests rely on', () => {
  assert.deepEqual(RTC, {
    connectMs: 8000, pingMs: 400, quietPings: 2, deadPings: 5, retryMs: [2000, 5000, 15000], stableMs: 30000,
    maxBuffered: 65536, maxEarly: 32, maxCandidates: 32,
  });
  assert.ok(Object.isFrozen(RTC) && Object.isFrozen(RTC.retryMs));
});

// --- Setting up

test('the lower number makes the offer, once per pair, and both ends become direct', async () => {
  const rig = createRig([0, 1, 2, 3]);
  await rig.clock.advance(500);
  const made = rig.kinds().filter((k) => k.endsWith('offer')).sort();
  assert.deepEqual(made, ['0>1 offer', '0>2 offer', '0>3 offer', '1>2 offer', '1>3 offer', '2>3 offer']);
  assert.equal(rig.kinds().filter((k) => k.endsWith('answer')).length, 6);
  assert.equal(rig.kinds().filter((k) => k.endsWith('close')).length, 0);
  assert.equal(rig.world.open().length, 12);
  rig.each((mesh) => mesh.status().peers.forEach((p) => assert.equal(p.state, 'direct')));
  assert.deepEqual(rig.peers.get(3).states.filter((s) => s.startsWith('0')), ['0 connecting', '0 direct']);
  rig.disposeAll();
});

test('no third party: no ICE server unless one is given, and a lossy channel that both ends agree on', async () => {
  const rig = await openRig([0, 1]);
  for (const pc of rig.world.all) {
    assert.deepEqual(pc.config, { iceServers: [] });
    assert.deepEqual({ ...pc.channel.options }, { negotiated: true, id: 0, ordered: false, maxRetransmits: 0 });
  }
  const own = createRig([0, 1], { options: { iceServers: [{ urls: 'stun:my.host' }] } });
  assert.deepEqual(own.world.all[0].config, { iceServers: [{ urls: 'stun:my.host' }] });
});

test('a link counts as direct only after an answered ping, and measures the way there and back', async () => {
  const rig = createRig([0, 1]);
  rig.world.net.lose = (from) => from === 1; // nobody hears peer 1
  await rig.clock.advance(1000);
  assert.equal(rig.world.of(0).channel.readyState, 'open');
  assert.equal(rig.state(0, 1), 'connecting');
  rig.mesh(0).beginMatch(100);
  assert.equal(rig.mesh(0).send(input(0)), false);
  rig.world.net.lose = () => false;
  rig.world.net.latency = 40;
  await rig.clock.advance(500);
  assert.equal(rig.state(0, 1), 'direct');
  assert.equal(rig.mesh(0).status().peers[0].rttMs, 80);
});

test('a candidate keeps the two fields without which a browser refuses it', async () => {
  const rig = await openRig([0, 1]);
  const sent = rig.signals.filter(({ msg }) => msg.data.rtc === 'ice').map(({ msg }) => msg.data.candidate);
  assert.equal(sent.length, 4);
  for (const { candidate, ...rest } of sent) {
    assert.match(candidate, /^candidate [12] of [01]$/);
    assert.deepEqual(rest, { sdpMid: '0', sdpMLineIndex: 0 });
  }
});

test('candidates that overtake their offer or answer wait for it; useless ones do no harm', async () => {
  const rig = createRig([0, 1], { join: false });
  // Descriptions take 200 ms, candidates 10. An overtaking candidate would make a fake or real browser throw.
  rig.relay.edit = (entry) => [{ ...entry, ms: entry.msg.data.rtc === 'ice' ? 10 : 200 }];
  rig.mesh(1).addPeer(0);
  rig.mesh(0).addPeer(1);
  await rig.clock.advance(50);
  const { id } = rig.signals[0].msg.data;
  for (const candidate of ['rubbish', 7]) rig.signal(0, 1, { rtc: 'ice', id, candidate: { candidate } });
  await rig.clock.advance(1000);
  assert.equal(rig.state(0, 1), 'direct');
  assert.equal(rig.state(1, 0), 'direct');
  assert.equal(rig.world.all.length, 2);
  assert.equal(rig.world.all[0].candidates.length, 2);
  assert.equal(rig.world.all[1].candidates.length, 2);
});

test('waiting candidates are limited to the newest', async () => {
  const rig = createRig([0, 1], { join: false });
  rig.mesh(1).addPeer(0);
  rig.relay.edit = (entry) => (entry.msg.data.rtc === 'answer' ? [entry] : []);
  rig.mesh(0).addPeer(1);
  await rig.clock.advance(50);
  const [offer, ...candidates] = rig.signals.splice(0).map(({ msg }) => msg);
  const { id } = offer.data;
  for (let i = 0; i < 500; i++) rig.mesh(1).receiveSignal(0, { type: 'signal', to: 1, data: { rtc: 'ice', id: id + (i % 3), candidate: { candidate: 'x' } } });
  for (let i = 0; i < 40; i++) rig.mesh(1).receiveSignal(0, { type: 'signal', to: 1, data: { rtc: 'ice', id, candidate: { candidate: 'x' } } });
  for (const msg of [...candidates, offer]) rig.mesh(1).receiveSignal(0, msg);
  await rig.clock.advance(50);
  const pc = rig.world.of(1);
  assert.equal(pc.tried, RTC.maxCandidates);
  assert.equal(pc.candidates.length, 2, 'the real ones were the newest');
});

test('a newer offer takes over at any moment, and its candidates may come before it', async () => {
  for (const together of [true, false]) {
    const rig = createRig([0, 1], { join: false });
    const held = [];
    rig.relay.edit = (entry) => { if (entry.msg.data.rtc !== 'offer') return [entry]; held.push(entry.msg); return []; };
    rig.each((mesh, self) => mesh.addPeer(1 - self));
    await rig.clock.advance(100);
    rig.world.of(0).setState('failed');
    await rig.clock.advance(RTC.retryMs[0] + 100);
    assert.equal(held.length, 2);
    for (const msg of held) {
      rig.mesh(1).receiveSignal(0, msg);
      if (!together) await rig.clock.advance(5);
    }
    await rig.clock.advance(100);
    assert.equal(rig.state(0, 1), 'direct');
    assert.equal(rig.state(1, 0), 'direct');
    assert.equal(rig.world.all.length, 4);
    assert.equal(rig.world.open().length, 2);
    for (const pc of rig.world.all) assert.equal(pc.tried, pc.candidates.length, 'no candidate of another try');
  }
});

test('doubled signals change nothing', async () => {
  const rig = createRig([0, 1], { join: false });
  rig.relay.edit = (entry) => [entry, entry, { ...entry, ms: 60 }];
  rig.each((mesh, self) => mesh.addPeer(1 - self));
  await rig.clock.advance(2000);
  assert.equal(rig.world.all.length, 2);
  assert.equal(rig.state(0, 1), 'direct');
  assert.equal(rig.state(1, 0), 'direct');
  assert.deepEqual(rig.peers.get(1).states, ['0 connecting', '0 direct']);
});

test('signals of an older try change nothing', async () => {
  const rig = createRig([0, 1]);
  await rig.clock.advance(500);
  const first = rig.signals.splice(0);
  rig.world.of(0).setState('failed');
  await rig.clock.advance(RTC.retryMs[0] + 500);
  assert.equal(rig.state(0, 1), 'direct');
  const second = rig.signals.splice(0);
  assert.ok(second.find((e) => e.msg.data.rtc === 'offer').msg.data.id > first[0].msg.data.id);

  for (const { from, msg } of first) rig.signal(from, msg.to, msg.data);
  rig.signal(0, 1, { rtc: 'close', id: first[0].msg.data.id });
  rig.signal(1, 0, { rtc: 'close', id: first[0].msg.data.id });
  await rig.clock.advance(500);
  assert.equal(rig.world.all.length, 4, 'no new try');
  assert.equal(rig.state(0, 1), 'direct');
  assert.equal(rig.state(1, 0), 'direct');
  assert.deepEqual(rig.signals, []);
});

test('rubbish and unexpected signals are swallowed without a throw', async () => {
  const rig = await openRig([0, 1]);
  const { id } = rig.signals[0].msg.data;
  const bad = [
    { rtc: 'offer' }, { rtc: 'offer', id: -1, sdp: 'x' }, { rtc: 'offer', id: 1.5, sdp: 'x' }, { rtc: 'offer', id: id + 5 },
    { rtc: 'answer', id, sdp: 'answer 1 to 0' }, { rtc: 'answer', id }, { rtc: 'ice', id }, { rtc: 'ice', id, candidate: 'x' },
    { rtc: 'ice', id, candidate: null }, { rtc: 'close' }, { rtc: 'close', id: id + 1 }, { rtc: 'what', id }, { rtc: null, id },
  ];
  for (const data of bad) for (const self of [0, 1]) assert.equal(rig.mesh(self).receiveSignal(1 - self, { type: 'signal', to: self, data }), true);
  // The higher number never offers, and a signal for somebody else or from a stranger is nobody's.
  rig.mesh(0).receiveSignal(1, { type: 'signal', to: 0, data: { rtc: 'offer', id: id + 9, sdp: 'offer 1' } });
  rig.mesh(1).receiveSignal(0, { type: 'signal', to: 2, data: { rtc: 'close', id } });
  rig.mesh(1).receiveSignal(3, { type: 'signal', to: 1, data: { rtc: 'close', id } });
  for (const msg of [null, undefined, {}, { data: null }, { data: 'rtc' }, { data: ['rtc'] }, hold(1), { type: 'signal', to: 1, data: {} }]) {
    assert.equal(rig.mesh(1).receiveSignal(0, msg), false, 'not for the mesh');
  }
  await rig.clock.advance(500);
  assert.equal(rig.world.all.length, 2);
  assert.equal(rig.state(0, 1), 'direct');
  assert.equal(rig.state(1, 0), 'direct');
});

// --- Falling back

test('a browser without WebRTC says so and everybody stays on the relay for good', async () => {
  for (const legacy of [[1], [0], [0, 1]]) {
    const rig = createRig([0, 1], { legacy });
    rig.each((mesh) => mesh.beginMatch(100));
    await rig.clock.advance(60000);
    assert.ok(rig.world.all.length <= 1);
    assert.equal(rig.kinds().filter((k) => k.endsWith('offer')).length, legacy.includes(0) ? 0 : 1);
    rig.each((mesh, self) => {
      assert.equal(mesh.status().supported, !legacy.includes(self));
      assert.equal(rig.state(self, 1 - self), 'relay');
      assert.equal(mesh.send(input(self)), false);
      if (legacy.includes(self)) assert.deepEqual(rig.peers.get(self).states, []);
    });
    assert.equal(rig.clock.count(), 0);
    rig.disposeAll();
  }
});

test('a client that ships without a mesh is offered four tries, then left alone', async () => {
  const rig = createRig([0], { join: false });
  rig.mesh(0).addPeer(1);
  const total = 4 * RTC.connectMs + RTC.retryMs.reduce((a, b) => a + b, 0);
  await rig.clock.advance(total + 100);
  assert.equal(rig.world.all.length, 4);
  assert.equal(rig.kinds().filter((k) => k === '0>1 offer').length, 4);
  await rig.clock.advance(600000);
  assert.equal(rig.world.all.length, 4);
  assert.equal(rig.state(0, 1), 'relay');
  assert.equal(rig.world.open().length, 0);
  assert.equal(rig.clock.count(), 0);
});

test('a strict router: every try runs out of time, both ends clean up and the relay stays', async () => {
  const rig = createRig([0, 1], { join: false });
  rig.world.net.blocked = true;
  rig.each((mesh, self) => mesh.addPeer(1 - self));
  await rig.clock.advance(RTC.connectMs - 100);
  assert.equal(rig.state(0, 1), 'connecting');
  await rig.clock.advance(150);
  assert.equal(rig.state(0, 1), 'relay');
  assert.equal(rig.state(1, 0), 'relay');
  assert.equal(rig.world.open().length, 0);
  await rig.clock.advance(120000);
  assert.equal(rig.world.all.length, 8);
  assert.equal(rig.clock.count(), 0);
});

test('a constructor, an offer or a description that fails is a failed try, never a throw', async () => {
  const broken = (method) => (Base) => (method === 'constructor'
    ? class { constructor() { throw new Error('forbidden'); } }
    : class extends Base { [method]() { throw new Error(`${method} failed`); } });
  const needed = { createOffer: 0, createAnswer: 1 }; // the end that uses it. Both use the others
  for (const method of ['constructor', 'createDataChannel', 'createOffer', 'createAnswer', 'setLocalDescription', 'setRemoteDescription']) {
    for (const ends of [[0], [1], [0, 1]]) {
      if (Object.hasOwn(needed, method) && !ends.includes(needed[method])) continue;
      const rig = createRig([0, 1], { edit: (Base, self) => (ends.includes(self) ? broken(method)(Base) : Base) });
      await rig.clock.advance(100);
      assert.equal(rig.state(0, 1), 'relay', `${method} at ${ends}: noticed at once`);
      assert.equal(rig.state(1, 0), 'relay', `${method} at ${ends}`);
      assert.equal(rig.world.open().length, 0, method);
      await rig.clock.advance(120000);
      assert.equal(rig.state(0, 1), 'relay', method);
      assert.equal(rig.kinds().filter((k) => k === '0>1 offer').length <= 4, true);
      rig.each((mesh) => assert.equal(mesh.status().errors, 0));
      rig.disposeAll();
    }
  }
});

test('a description too long for the relay is never sent', async () => {
  const edit = (Base, self) => class extends Base {
    async setLocalDescription(description) {
      await super.setLocalDescription(description);
      if (self === 0) this.localDescription.sdp += 'é'.repeat(NET.maxMessageBytes / 2);
    }
  };
  const rig = createRig([0, 1], { edit });
  await rig.clock.advance(100);
  assert.deepEqual(rig.kinds(), ['0>1 close']);
  assert.equal(rig.state(0, 1), 'relay');
});

test('a try that ends while it waits for the browser sends nothing more', async () => {
  let rig = null;
  const edit = (Base) => class extends Base {
    async setLocalDescription(description) {
      await super.setLocalDescription(description);
      rig.mesh(0).removePeer(1);
    }
  };
  rig = createRig([0, 1], { join: false, edit });
  rig.mesh(0).addPeer(1);
  await rig.clock.advance(1000);
  assert.deepEqual(rig.signals, []);
  assert.equal(rig.world.open().length, 0);
});

test('a link that goes silent is left for the relay within 0.8 s and given up within 2.4 s, then tried again', async () => {
  const rig = await openRig([0, 1]);
  assert.equal(rig.mesh(0).send(input(0)), true);
  rig.world.net.lose = () => true;
  await rig.clock.advance(RTC.quietPings * RTC.pingMs);
  assert.equal(rig.state(0, 1), 'direct', 'it may come back');
  assert.equal(rig.mesh(0).send(input(0)), false);
  assert.equal(rig.mesh(1).send(input(1)), false);

  await rig.clock.advance((RTC.deadPings - RTC.quietPings) * RTC.pingMs);
  assert.equal(rig.state(0, 1), 'direct');
  await rig.clock.advance(RTC.pingMs);
  assert.equal(rig.state(0, 1), 'relay');
  assert.equal(rig.state(1, 0), 'relay');
  assert.equal(rig.world.open().length, 0);
  rig.world.net.lose = () => false;
  await rig.clock.advance(RTC.retryMs[0] + 500);
  assert.equal(rig.mesh(0).send(input(0)), true);
  assert.equal(rig.mesh(1).send(input(1)), true);
});

test('a short silence only pauses the link', async () => {
  const rig = await openRig([0, 1]);
  rig.world.net.lose = () => true;
  await rig.clock.advance(1000);
  assert.equal(rig.mesh(0).send(input(0)), false);
  rig.world.net.lose = () => false;
  await rig.clock.advance(500);
  assert.equal(rig.mesh(0).send(input(0)), true);
  assert.equal(rig.world.all.length, 2);
});

test('incoming game messages alone keep a link alive', async () => {
  const rig = await openRig([0, 1]);
  rig.world.net.lose = (from, to, text) => text.includes('ping') || text.includes('pong');
  for (let i = 0; i < 100; i++) {
    assert.equal(rig.mesh(0).send(input(0, i)), true);
    assert.equal(rig.mesh(1).send(input(1, i)), true);
    await rig.clock.advance(100);
  }
  assert.equal(rig.world.all.length, 2);
});

test("'failed' and a closed channel end the link at once, 'disconnected' does not", async () => {
  for (const broken of [0, 1]) {
    const rig = await openRig([0, 1]);
    const other = 1 - broken;
    const breaks = [
      () => rig.world.of(broken).setState('failed', ['connectionState']),
      () => rig.world.of(broken).setState('failed', ['iceConnectionState']),
      () => rig.world.of(broken).channel.onclose({}),
    ];
    for (const [i, breakIt] of breaks.entries()) {
      rig.world.of(broken).setState('disconnected');
      await rig.clock.advance(1000);
      assert.equal(rig.state(broken, other), 'direct');
      rig.signals.splice(0);
      rig.world.net.lose = () => true; // the other end hears of it through the relay only
      breakIt();
      assert.equal(rig.state(broken, other), 'relay');
      await rig.clock.advance(20);
      assert.equal(rig.state(other, broken), 'relay');
      assert.deepEqual(rig.kinds(), [`${broken}>${other} close`], 'said once, and not answered');
      assert.equal(rig.world.open().length, 0);
      rig.world.net.lose = () => false;
      await rig.clock.advance(RTC.retryMs[i] + 500);
      assert.equal(rig.state(0, 1), 'direct', 'the offerer tries again, whoever noticed');
    }
    rig.disposeAll();
  }
});

test('a link that lived for 30 s gets all its tries back, a flapping one does not', async () => {
  const flapping = await openRig([0, 1]);
  for (let i = 0; i < 3; i++) {
    flapping.world.of(0).setState('failed');
    await flapping.clock.advance(RTC.retryMs[i] + 500);
    assert.equal(flapping.state(0, 1), 'direct');
  }
  flapping.world.of(0).setState('failed');
  await flapping.clock.advance(600000);
  assert.equal(flapping.world.all.length, 8);
  assert.equal(flapping.state(0, 1), 'relay');

  const steady = await openRig([0, 1]);
  for (let i = 0; i < 8; i++) {
    await steady.clock.advance(RTC.stableMs);
    steady.world.of(0).setState('failed');
    await steady.clock.advance(RTC.retryMs[0] + 500);
    assert.equal(steady.state(0, 1), 'direct');
  }
});

// --- Messages

test('a broadcast reaches every peer, a signal only its own, and nothing else goes direct', async () => {
  const rig = await openRig([0, 1, 2]);
  const sent = [input(0, 5, [1, 2]), { type: 'hash', tick: 59, hash: 'ab' }, { type: 'drop', seat: 1, atTick: 9 }];
  for (const msg of sent) assert.equal(rig.mesh(0).send(msg), true);
  assert.equal(rig.mesh(0).send(hold(2)), true);
  await rig.clock.advance(20);
  assert.deepEqual(rig.got(1), sent.map((msg) => ({ from: 0, msg })));
  assert.deepEqual(rig.got(2), [...sent, hold(2)].map((msg) => ({ from: 0, msg })));
  assert.deepEqual(rig.got(0), []);

  const before = rig.world.sent.length;
  for (const msg of [{ type: 'bye' }, { type: 'start' }, { type: 'lobby' }, { type: 'action' }, { type: 'hello' },
    { type: 'signal', to: 1, data: { rtc: 'offer' } }, { type: 'signal', to: 1, data: null }, hold(7), {}, null, undefined, 'x']) {
    assert.equal(rig.mesh(0).send(msg), false);
  }
  assert.equal(rig.world.sent.length, before);
});

test('one peer without a link sends the whole broadcast through the relay, and nothing twice', async () => {
  const rig = await openRig([0, 1, 2]);
  rig.world.of(0, 2).setState('failed');
  const before = rig.world.sent.length;
  assert.equal(rig.mesh(0).send(input(0)), false);
  assert.equal(rig.mesh(0).send(hold(1)), true);
  assert.equal(rig.mesh(0).send(hold(2)), false);
  assert.equal(rig.world.sent.length, before + 1);
  rig.mesh(0).removePeer(2);
  assert.equal(rig.mesh(0).send(input(0)), true, 'peer 2 has left the room');
  rig.mesh(0).removePeer(1);
  assert.equal(rig.mesh(0).send(input(0)), false, 'nobody is left');
});

test('a full, a closing and a throwing channel hand the message back', async () => {
  const rig = await openRig([0, 1, 2]);
  const { channel } = rig.world.of(0, 2);
  channel.bufferedAmount = RTC.maxBuffered + 1;
  assert.equal(rig.mesh(0).send(input(0)), false);
  channel.bufferedAmount = 0;
  channel.readyState = 'closing';
  const before = rig.world.sent.length;
  assert.equal(rig.mesh(0).send(input(0)), false);
  assert.equal(rig.world.sent.length, before, 'the first peer did not get it either');
  channel.readyState = 'open';
  channel.send = () => { throw new Error('full'); };
  assert.equal(rig.mesh(0).send(input(0)), false);
  delete channel.send;
  assert.equal(rig.mesh(0).send(input(0)), true);
  assert.equal(rig.mesh(0).send({ type: 'hash', tick: 59, hash: 'x'.repeat(NET.maxMessageBytes) }), false);
});

test('whatever comes out of a channel is checked before it goes on', async () => {
  const rig = await openRig([0, 1]);
  const { channel } = rig.world.of(1);
  const wrap = (msg, match = 100) => JSON.stringify({ match, msg });
  const bad = [
    '', 'x', '[]', '1', 'null', '{}', new ArrayBuffer(8), null, undefined, 7, '{"ping":"1"}', '{"pong":null}',
    wrap(null), wrap([]), wrap({ type: 'input' }), wrap({ ...input(0), extra: 1 }), wrap({ type: '__proto__' }),
    wrap({ type: 'bye' }), wrap({ type: 'lobby', state: {} }), wrap({ type: 'start', config: {}, delayTicks: 3 }),
    wrap(hold(0)), wrap({ type: 'signal', to: 1, data: { rtc: 'close', id: 1 } }), wrap(input(0), -1), wrap(input(0), '100'),
    wrap({ type: 'hash', tick: 59, hash: 'x'.repeat(NET.maxMessageBytes) }),
    wrap({ type: 'hash', tick: 59, hash: 'é'.repeat(NET.maxMessageBytes / 2) }),
  ];
  for (const data of bad) channel.onmessage({ data });
  assert.deepEqual(rig.got(1), []);
  channel.onmessage({ data: wrap(input(0)) });
  assert.deepEqual(rig.got(1), [{ from: 0, msg: input(0) }]);
  assert.equal(rig.mesh(1).status().errors, 0);
});

test('a message nested so deeply that its check overflows the stack is thrown away', async () => {
  const rig = await openRig([0, 1]);
  const { channel } = rig.world.of(1);
  const nested = (match, depth) => (
    `{"match":${match},"msg":{"type":"signal","to":1,"data":{"lockstep":"hold","seat":1,"x":${'['.repeat(depth)}${']'.repeat(depth)}}}}`);
  const texts = [nested(100, 8000), nested(200, 8000)]; // for this match and for the next one
  for (const data of texts) assert.ok(data.length <= NET.maxMessageBytes);
  const { msg } = JSON.parse(nested(100, 2000));
  // How deep the check gets depends on what V8 has optimised. So this goes down the stack until a quarter of the depth
  // is too much. There the whole depth is certain to be.
  const deeper = () => {
    try { validateNetMessage(msg); } catch (error) {
      assert.ok(error instanceof RangeError);
      const before = rig.got(1).length;
      for (const data of texts) channel.onmessage({ data });
      assert.equal(rig.got(1).length, before, 'not delivered');
      return;
    }
    deeper();
  };
  for (const data of texts) channel.onmessage({ data });
  deeper();

  assert.equal(rig.mesh(0).send(input(0)), true);
  assert.equal(rig.mesh(1).send(input(1)), true);
  await rig.clock.advance(1000);
  assert.deepEqual(rig.got(1).filter((g) => g.msg.type === 'input'), [{ from: 0, msg: input(0) }]);
  assert.deepEqual(rig.got(0), [{ from: 1, msg: input(1) }]);
  for (const self of [0, 1]) {
    assert.equal(rig.state(self, 1 - self), 'direct');
    assert.equal(rig.mesh(self).status().errors, 0);
  }
  assert.equal(rig.world.all.length, 2, 'the same connections');
  const before = rig.got(1).length;
  rig.mesh(1).beginMatch(200);
  assert.ok(rig.got(1).length - before <= 1, 'the overflowing one was not kept');
  rig.disposeAll();
});

test('callbacks that throw are counted and stop nothing', async () => {
  const boom = () => { throw new Error('boom'); };
  const rig = createRig([0, 1], { options: { onMessage: boom, onState: boom } });
  await rig.clock.advance(500);
  rig.each((mesh) => mesh.beginMatch(100));
  assert.equal(rig.mesh(0).send(input(0)), true);
  await rig.clock.advance(20);
  assert.equal(rig.mesh(1).status().errors, 3); // connecting, direct, message
  const alone = createRig([0], { join: false, options: { sendRelay: boom } });
  alone.mesh(0).addPeer(1);
  await alone.clock.advance(100);
  assert.ok(alone.mesh(0).status().errors > 0);
});

// --- Matches

test('nothing goes direct outside a match', async () => {
  const rig = await openRig([0, 1]);
  rig.mesh(0).endMatch();
  assert.equal(rig.mesh(0).send(input(0)), false);
  assert.equal(rig.mesh(0).status().match, null);
  rig.mesh(0).beginMatch(0);
  assert.equal(rig.mesh(0).send(input(0)), true, 'zero is a seed like any other');
  for (const id of [undefined, null, -1, 1.5, '7', 2 ** 32]) assert.throws(() => rig.mesh(0).beginMatch(id), TypeError);
});

test('a rematch keeps the link, drops what is late and holds what is early', async () => {
  const rig = await openRig([0, 1]);
  const connections = rig.world.all.length;
  // Peer 0 is already in the next match. Peer 1 still shows the results of the last one.
  rig.mesh(0).endMatch();
  rig.mesh(0).beginMatch(200);
  assert.equal(rig.mesh(1).send(input(1, 900)), true);
  for (let i = 0; i < RTC.maxEarly + 5; i++) rig.mesh(0).send(input(0, i));
  await rig.clock.advance(20);
  assert.deepEqual(rig.got(0), [], 'a message of the match that ended is late');
  assert.deepEqual(rig.got(1), [], 'and one of the next match must not reach this lockstep');

  rig.mesh(1).endMatch();
  await rig.clock.advance(20);
  rig.mesh(1).beginMatch(200);
  assert.deepEqual(rig.got(1).map((g) => g.msg.firstTick), Array.from({ length: RTC.maxEarly }, (_, i) => i + 5));
  assert.equal(rig.mesh(1).send(input(1, 0)), true);
  rig.mesh(0).send(input(0, 99));
  await rig.clock.advance(20);
  assert.deepEqual(rig.got(0), [{ from: 1, msg: input(1, 0) }]);
  assert.equal(rig.got(1).at(-1).msg.firstTick, 99);
  assert.equal(rig.world.all.length, connections, 'the same connections');

  rig.mesh(1).beginMatch(300);
  rig.mesh(1).beginMatch(200);
  assert.equal(rig.got(1).length, RTC.maxEarly + 1, 'delivered once');
});

test('late and damaged messages do not push out the early ones', async () => {
  const rig = await openRig([0, 1]);
  const { channel } = rig.world.of(1);
  rig.mesh(1).beginMatch(200);
  for (const match of [300, 100, -1, '300', null]) channel.onmessage({ data: JSON.stringify({ match, msg: input(0, 5) }) });
  rig.mesh(1).beginMatch(300);
  assert.deepEqual(rig.got(1), [{ from: 0, msg: input(0, 5) }]);
});

test('early messages of a match that was skipped never appear', async () => {
  const rig = await openRig([0, 1]);
  for (const id of [200, 300]) {
    rig.mesh(0).beginMatch(id);
    rig.mesh(0).send(input(0, id));
    await rig.clock.advance(20);
  }
  rig.mesh(1).beginMatch(300);
  assert.deepEqual(rig.got(1).map((g) => g.msg.firstTick), [300]);
  rig.mesh(0).beginMatch(400);
  rig.mesh(0).send(input(0, 400));
  await rig.clock.advance(20);
  rig.mesh(1).beginMatch(500);
  assert.equal(rig.got(1).length, 1);
});

test('early messages stop when the first of them ends their match', async () => {
  const ways = {
    endMatch: (mesh) => mesh.endMatch(), beginMatch: (mesh) => mesh.beginMatch(300), dispose: (mesh) => mesh.dispose(),
  };
  for (const [how, end] of Object.entries(ways)) {
    const got = [];
    let rig = null;
    rig = await openRig([0, 1], { options: { onMessage(from, msg) { got.push(msg.firstTick); end(rig.mesh(1)); } } });
    rig.mesh(0).beginMatch(200);
    for (const tick of [1, 2, 3]) rig.mesh(0).send(input(0, tick));
    await rig.clock.advance(20);
    assert.deepEqual(got, []);
    rig.mesh(1).beginMatch(200);
    assert.deepEqual(got, [1], how);
    assert.equal(rig.mesh(1).status().match, how === 'beginMatch' ? 300 : null);
  }
});

// --- Leaving

test('a second hello from the same number is a new connection', async () => {
  const rig = await openRig([0, 1]);
  // Peer 1 reloads its page: a new mesh whose ids start lower than those of the old one.
  rig.mesh(1).dispose();
  rig.create(1).mesh.addPeer(0);
  rig.mesh(0).addPeer(1);
  await rig.clock.advance(500);
  assert.equal(rig.state(0, 1), 'direct');
  assert.equal(rig.state(1, 0), 'direct');

  // The offerer reloads instead.
  rig.mesh(0).dispose();
  rig.create(0);
  rig.mesh(1).addPeer(0);
  rig.mesh(0).addPeer(1);
  await rig.clock.advance(500);
  assert.equal(rig.state(0, 1), 'direct');
  assert.equal(rig.state(1, 0), 'direct');
  assert.equal(rig.world.open().length, 2);

  const old = rig.world.of(0);
  rig.mesh(0).addPeer(1);
  assert.equal(old.signalingState, 'closed');
  assert.equal(rig.world.open().filter((pc) => pc.owner === 0).length, 1);
});

test('dispose and removePeer at any moment leave no timer, listener, channel or connection', async () => {
  for (const how of ['dispose', 'removePeer']) {
    for (let ms = 0; ms <= 60; ms += 1) {
      const rig = createRig([0, 1]);
      await rig.clock.advance(ms);
      if (how === 'dispose') rig.disposeAll();
      else rig.each((mesh, self) => mesh.removePeer(1 - self));
      assert.equal(rig.timers.size, 0);
      const made = rig.world.all.length;
      const states = rig.peers.get(0).states.length;
      await rig.clock.advance(100000);
      assert.equal(rig.world.open().length, 0, `${how} after ${ms} ms`);
      assert.equal(rig.world.all.length, made);
      assert.equal(rig.peers.get(0).states.length, states);
      assert.equal(rig.clock.count(), 0);
    }
  }
});

test('a disposed mesh does nothing, however often it is disposed', async () => {
  const rig = await openRig([0, 1]);
  const mesh = rig.mesh(0);
  mesh.dispose();
  assert.equal(mesh.status().match, null);
  mesh.dispose();
  mesh.addPeer(2);
  mesh.beginMatch(5);
  assert.equal(mesh.status().match, null);
  mesh.endMatch();
  mesh.removePeer(1);
  assert.equal(mesh.send(input(0)), false);
  assert.equal(mesh.receiveSignal(1, { type: 'signal', to: 0, data: { rtc: 'offer', id: 5, sdp: 'offer 1' } }), true);
  assert.deepEqual(mesh.status(), { supported: true, match: null, errors: 0, peers: [] });
  await rig.clock.advance(100);
  assert.equal(rig.state(1, 0), 'relay', 'the other end notices at once');
});

test('the callbacks may dispose the mesh or remove the peer', async () => {
  for (const when of ['connecting', 'direct', 'relay']) {
    for (const how of ['dispose', 'removePeer']) {
      let rig = null;
      const onState = (peer, state) => { if (state === when) rig.each((mesh) => mesh[how](peer)); };
      rig = createRig([0, 1], { join: false, options: { onState } });
      rig.each((mesh, self) => mesh.addPeer(1 - self));
      await rig.clock.advance(500);
      rig.world.of(0)?.setState('failed');
      await rig.clock.advance(100000);
      rig.disposeAll();
      assert.equal(rig.clock.count(), 0, `${how} on ${when}`);
      rig.each((mesh) => assert.equal(mesh.status().errors, 0));
    }
  }
});

test('without injected parts it uses the ones of the browser', async (t) => {
  const clock = createFakeClock();
  const world = createRtcWorld(clock);
  world.net.latency = 40;
  t.mock.method(globalThis, 'setTimeout', clock.setTimeout);
  t.mock.method(globalThis, 'clearTimeout', clock.clearTimeout);
  t.mock.method(globalThis.performance, 'now', clock.now);
  t.after(() => { delete globalThis.RTCPeerConnection; });
  const meshes = [0, 1].map((self) => {
    globalThis.RTCPeerConnection = world.peerConnection(self);
    return createWebRtcMesh({
      self, onMessage() {}, sendRelay: (msg) => { clock.setTimeout(() => meshes[msg.to].receiveSignal(self, msg), RELAY_MS); },
    });
  });
  meshes.forEach((mesh, self) => mesh.addPeer(1 - self));
  await clock.advance(1000);
  for (const mesh of meshes) {
    const [{ state, rttMs }] = mesh.status().peers;
    assert.deepEqual({ state, rttMs }, { state: 'direct', rttMs: 80 });
  }
  world.net.lose = () => true;
  await clock.advance(RTC.quietPings * RTC.pingMs);
  assert.equal(meshes[0].status().peers[0].state, 'direct');
  await clock.advance((RTC.deadPings + 1) * RTC.pingMs);
  assert.equal(meshes[0].status().peers[0].state, 'relay');
  for (const mesh of meshes) mesh.dispose();
  await clock.advance(100);
  assert.equal(world.open().length, 0);
  assert.equal(clock.count(), 0, 'every timer is stopped');
});

test('creation checks its options, and importing the module needs no browser', () => {
  const good = { self: 0, sendRelay() {}, onMessage() {} };
  assert.throws(() => createWebRtcMesh({ ...good, self: -1 }), TypeError);
  assert.throws(() => createWebRtcMesh({ ...good, sendRelay: null }), TypeError);
  assert.throws(() => createWebRtcMesh({ ...good, onMessage: null }), TypeError);
  assert.equal(globalThis.RTCPeerConnection, undefined);
  const mesh = createWebRtcMesh(good); // with the defaults of this Node, which has no WebRTC
  mesh.addPeer(1);
  assert.deepEqual(mesh.status(), { supported: false, match: null, errors: 0, peers: [{ peer: 1, state: 'relay', rttMs: null }] });
  mesh.dispose();
});
