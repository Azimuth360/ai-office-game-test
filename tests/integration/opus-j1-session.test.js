// OPUS PACK (J1). Self-contained: a toy match, the real L1 modules, and fake late transports.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createSession } from '../../src/app/session.js';
import { BUTTON, DT, INPUT_BUFFER_TICKS, MAX_PLAYERS, PLAYER, TICK_RATE } from '../../src/contracts/constants.js';
import { makeEvent } from '../../src/contracts/events.js';
import { assertImplements } from '../../src/contracts/interfaces.js';
import { packFrame, unpackFrame } from '../../src/contracts/net.js';
import { createInputFrame, hashState, rngNext, validate } from '../../src/contracts/types.js';
import { createLocalTransport } from '../../src/net/local-transport.js';
import { createPressBuffer } from '../../src/net/press-buffer.js';

const SEATS = Array.from({ length: MAX_PLAYERS }, (_, seat) => seat);
const TICK_MS = 1000 / TICK_RATE;

/** A tiny match whose state depends on every input: seats move, and use BOMB when their cooldown allows it. */
function createToyMatch() {
  const state = { tick: 0, seats: SEATS.map(() => ({ x: 0, z: 0, cooldown: 0, uses: 0 })) };
  const hashes = [hashState(state)]; // by tick
  return {
    hashes,
    uses: () => state.seats.map((s) => s.uses),
    update(inputs) {
      state.tick += 1;
      const events = [];
      state.seats.forEach((s, playerId) => {
        assert.deepEqual(validate('InputFrame', inputs[playerId]), []);
        s.x += inputs[playerId].moveX * PLAYER.speed * DT;
        s.z += inputs[playerId].moveZ * PLAYER.speed * DT;
        if (s.cooldown > 0) s.cooldown -= 1;
        else if (inputs[playerId].pressed & BUTTON.BOMB) {
          s.cooldown = 9;
          s.uses += 1;
          events.push(makeEvent('input_consumed', state.tick, { playerId, button: BUTTON.BOMB }));
        }
      });
      hashes.push(hashState(state));
      return events;
    },
    snapshot: () => structuredClone(state),
  };
}

/** Seeded frames for four seats, by sample. */
function createLog(seed, length) {
  const h = { rng: seed };
  return Array.from({ length }, () => SEATS.map(() => createInputFrame({
    moveX: rngNext(h) - 0.5, moveZ: rngNext(h) - 0.5, pressed: rngNext(h) < 0.15 ? BUTTON.BOMB : 0,
  })));
}

function createLogInput(log) {
  let next = 0;
  return { sample: () => log[next++] ?? [], count: () => next };
}

/** The real local transport behind a delay, reported as online. `isLate()` is asked on every take. */
function createLateTransport({ delayTicks = 0, isLate = () => false, phase = 'playing' } = {}) {
  const inner = createLocalTransport();
  return assertImplements('InputTransport', {
    submit: inner.submit,
    take: (tick) => (isLate(tick) ? null : inner.take(tick)),
    status: () => ({ ...inner.status(), phase, delayTicks }),
    dispose: inner.dispose,
  });
}

/** Plays a log for `ticks` ticks. `frameMs` is a number or a function giving each frame's length. */
function play({ log, ticks, frameMs = TICK_MS, transport = createLocalTransport(), getTimeScale }) {
  const match = createToyMatch();
  const input = createLogInput(log);
  const session = createSession({ match, input, transport, pressBuffer: createPressBuffer(), getTimeScale });
  const events = [];
  let frames = 0;
  while (match.hashes.length <= ticks) {
    events.push(...session.advance(typeof frameMs === 'number' ? frameMs : frameMs()).events);
    frames += 1;
    assert.ok(frames < ticks * 50, 'the session stopped making progress');
  }
  return { hashes: match.hashes.slice(0, ticks + 1), events: events.filter((e) => e.tick <= ticks), uses: match.uses(), frames };
}

/**
 * Two peers with one seat each, on a network with latency and jitter. Both run until `ticks`.
 * `onFrame(peer, frameNumber)` runs before each of a peer's frames.
 */
function playOnline({ ticks, fps, delayTicks, latencyMs, jitterMs, makeInput, onFrame = () => {} }) {
  const h = { rng: 77 };
  let now = 0;
  const wire = [0, 1].map(() => new Map()); // by receiving peer: "seat:tick" -> { packed, at }
  const peers = [0, 1].map((id) => {
    const match = createToyMatch();
    const pressBuffer = createPressBuffer();
    const stalls = { count: 0 };
    const transport = {
      submit(tick, frames) {
        const packed = packFrame(frames[id] ?? createInputFrame());
        wire.forEach((inbox, to) => inbox.set(`${id}:${tick}`, {
          packed, at: to === id ? now : now + latencyMs + rngNext(h) * jitterMs,
        }));
      },
      take(tick) {
        const got = [0, 1].map((seat) => wire[id].get(`${seat}:${tick}`));
        if (got.some((m) => !m || m.at > now)) { stalls.count += 1; return null; }
        return SEATS.map((seat) => (got[seat] ? unpackFrame(got[seat].packed) : createInputFrame()));
      },
      status: () => ({ phase: 'playing', delayTicks, rttMs: 0, stalledTicks: 0, waitingFor: [], roomCode: null }),
      dispose() {},
    };
    const session = createSession({ match, input: makeInput(id), transport, pressBuffer });
    return { id, match, pressBuffer, session, stalls, frameMs: 1000 / fps[id], due: 1000 / fps[id], frames: 0 };
  });
  while (peers.some((p) => p.match.hashes.length <= ticks)) {
    const peer = peers[0].due <= peers[1].due ? peers[0] : peers[1];
    now = peer.due;
    onFrame(peer, peer.frames);
    peer.session.advance(peer.frameMs);
    peer.due += peer.frameMs;
    peer.frames += 1;
    assert.ok(peer.frames < ticks * 50, 'the peers stopped making progress');
  }
  return peers.map((p) => ({ hashes: p.match.hashes.slice(0, ticks + 1), stalls: p.stalls.count, uses: p.match.uses() }));
}

test('every tick runs sample, submit, take, apply, update, consume, and a stall retries take alone', () => {
  const calls = [];
  const note = (name, value) => (...args) => { calls.push(name); return value?.(...args); };
  let stalls = 2;
  const session = createSession({
    match: { update: note('update', () => []), snapshot: () => ({}) },
    input: { sample: note('sample', () => []) },
    transport: {
      submit: (tick) => { calls.push(`submit ${tick}`); },
      take: (tick) => { calls.push(`take ${tick}`); return tick === 1 && stalls-- > 0 ? null : []; },
      status: () => ({ phase: 'playing', delayTicks: 3 }),
    },
    pressBuffer: { apply: note('apply', (frames) => frames), consume: note('consume'), reset: note('reset') },
  });
  assert.deepEqual(calls.splice(0), ['submit 0', 'submit 1', 'submit 2'], 'opening ticks of the delay');
  session.advance(TICK_MS);
  assert.deepEqual(calls.splice(0), ['sample', 'submit 3', 'take 0', 'apply', 'update', 'consume']);
  session.advance(TICK_MS);
  assert.deepEqual(calls.splice(0), ['sample', 'submit 4', 'take 1']);
  session.advance(TICK_MS);
  assert.deepEqual(calls.splice(0), ['take 1']);
  session.advance(TICK_MS);
  assert.deepEqual(calls.splice(0), ['take 1', 'apply', 'update', 'consume']);
});

test('the same input log gives the same hashes at 30, 60 and 144 fps, on uneven frames and through hitstop', () => {
  const ticks = 1200;
  const log = createLog(1, ticks + 10);
  const base = play({ log, ticks, frameMs: 1000 / 60 });
  assert.ok(Math.min(...base.uses) > 20, 'the log exercises presses');
  assert.equal(new Set(base.hashes).size, ticks + 1);
  const h = { rng: 5 };
  const runs = {
    '30 fps': { frameMs: 1000 / 30 },
    '144 fps': { frameMs: 1000 / 144 },
    'uneven frames': { frameMs: () => rngNext(h) * 130 },
    hitstop: { frameMs: 1000 / 60, getTimeScale: () => (rngNext(h) < 0.2 ? 0 : rngNext(h)) },
  };
  for (const [name, options] of Object.entries(runs)) {
    const run = play({ log, ticks, ...options });
    assert.deepEqual(run.hashes, base.hashes, name);
    assert.deepEqual(run.events, base.events, name);
  }
});

test('a late transport changes nothing but time: same hashes and events, each press used the same number of times', () => {
  const ticks = 900;
  const log = createLog(2, ticks + 10);
  const base = play({ log, ticks });
  for (const fps of [30, 60, 144]) {
    const h = { rng: fps };
    const transport = createLateTransport({ isLate: () => rngNext(h) < 0.4 });
    const run = play({ log, ticks, frameMs: 1000 / fps, transport });
    assert.deepEqual(run.hashes, base.hashes, `${fps} fps`);
    assert.deepEqual(run.events, base.events, `${fps} fps`);
  }
});

test('input delay shifts the actions by exactly that many ticks and never repeats one', () => {
  const ticks = 900;
  const log = createLog(3, ticks);
  const usesOf = (run, delay) => run.events.map((e) => `${e.tick - delay}:${e.playerId}`);
  const base = usesOf(play({ log, ticks }), 0);
  for (const delayTicks of [3, 6, 12]) {
    const h = { rng: delayTicks };
    const transport = createLateTransport({ delayTicks, isLate: () => rngNext(h) < 0.3 });
    assert.deepEqual(usesOf(play({ log, ticks: ticks + delayTicks, transport }), delayTicks), base, `delay ${delayTicks}`);
  }
});

test('while a seat is late the picture holds still, and the wait is not caught up afterwards', () => {
  let late = false;
  const match = createToyMatch();
  const input = createLogInput(createLog(4, 200));
  const session = createSession({
    match, input, transport: createLateTransport({ isLate: () => late }), pressBuffer: createPressBuffer(),
  });
  for (let i = 0; i < 10; i++) session.advance(TICK_MS);
  late = true;
  const held = session.advance(TICK_MS);
  const sampled = input.count();
  for (let i = 0; i < 120; i++) {
    const frame = session.advance(TICK_MS);
    assert.equal(frame.prev, held.prev);
    assert.equal(frame.curr, held.curr);
    assert.equal(frame.curr.tick, 10);
    assert.equal(frame.alpha, 1);
    assert.deepEqual(frame.events, []);
  }
  assert.equal(input.count(), sampled, 'devices keep collecting; nothing is sampled during a stall');
  late = false;
  for (const expected of [11, 12, 13]) assert.equal(session.advance(TICK_MS).curr.tick, expected);
});

test('one second is 60 ticks at any frame rate, a slow frame runs at most 5, and its backlog is dropped', () => {
  const make = () => {
    const parts = { match: createToyMatch(), input: createLogInput([]), transport: createLocalTransport(), pressBuffer: createPressBuffer() };
    return createSession(parts);
  };
  for (const fps of [30, 60, 144]) {
    const session = make();
    let frame;
    for (let i = 0; i < fps * 10; i++) frame = session.advance(1000 / fps);
    assert.ok(Math.abs(frame.curr.tick - 10 * TICK_RATE) <= 1, `${fps} fps ran ${frame.curr.tick} ticks`);
  }
  const session = make();
  const first = session.advance(-3);
  assert.equal(first.curr.tick, 0);
  assert.equal(first.alpha, 0);
  assert.equal(first.dtMs, 0);
  const slow = session.advance(5000);
  assert.equal(slow.curr.tick, 5);
  assert.equal(slow.prev.tick, 4);
  assert.equal(slow.alpha, 0);
  assert.equal(slow.dtMs, 100);
  const half = session.advance(TICK_MS / 2);
  assert.equal(half.curr.tick, 5);
  assert.ok(Math.abs(half.alpha - 0.5) < 1e-6);
  // Exactly five ticks of time is not a backlog, so the remainder is kept.
  assert.equal(session.advance(TICK_MS * 5).curr.tick, 10);
  assert.equal(session.advance(TICK_MS / 2).curr.tick, 11);
});

test('hitstop slows couch play and is ignored online', () => {
  const ticksRun = (transport) => {
    const session = createSession({
      match: createToyMatch(), input: createLogInput([]), transport, pressBuffer: createPressBuffer(), getTimeScale: () => 0,
    });
    let frame;
    for (let i = 0; i < 30; i++) frame = session.advance(TICK_MS);
    assert.ok(Math.abs(frame.dtMs - TICK_MS) < 1e-9, 'the renderer gets real time, so hitstop can end');
    return frame.curr.tick;
  };
  assert.equal(ticksRun(createLocalTransport()), 0);
  assert.equal(ticksRun(createLateTransport()), 30);
});

test('two peers at different frame rates on a jittery network keep equal hashes', () => {
  const ticks = 900;
  const logs = [createLog(10, ticks + 50), createLog(11, ticks + 50)];
  for (const delayTicks of [3, 6]) {
    const [a, b] = playOnline({
      ticks, delayTicks, fps: [30, 144], latencyMs: 40, jitterMs: 60, makeInput: (id) => createLogInput(logs[id]),
    });
    assert.deepEqual(a.hashes, b.hashes);
    assert.ok(a.stalls + b.stalls > 10, 'the network really was late');
    assert.ok(Math.min(a.uses[0], a.uses[1]) > 20);
  }
});

test('a peer that loses focus stays in sync, because blur releases devices and never resets the press buffer', () => {
  const ticks = 600;
  const logs = [createLog(20, ticks + 50), createLog(21, ticks + 50)];
  const run = (onBlur) => {
    const focused = [true, true];
    return playOnline({
      ticks, delayTicks: 3, fps: [60, 60], latencyMs: 20, jitterMs: 20,
      makeInput: (id) => { // what src/input does: a blurred window sends neutral frames
        const source = createLogInput(logs[id]);
        return { sample: () => { const frames = source.sample(); return focused[id] ? frames : []; } };
      },
      onFrame(peer, n) {
        if (peer.id !== 0 || n % 45 !== 44) return;
        focused[0] = !focused[0];
        if (!focused[0]) onBlur(peer);
      },
    });
  };
  const [a, b] = run(() => {});
  assert.deepEqual(a.hashes, b.hashes);
  // Control: a reset on blur drops presses the other peer still has, so the peers drift apart.
  const [c, d] = run((peer) => peer.pressBuffer.reset());
  assert.notDeepEqual(c.hashes, d.hashes);
});

test('a press made during a stall is used once, and one the match cannot use yet waits in the buffer', () => {
  let late = false;
  let pending = 0;
  const match = createToyMatch();
  const session = createSession({
    match,
    input: { sample: () => { const pressed = pending; pending = 0; return [createInputFrame({ pressed })]; } },
    transport: createLateTransport({ isLate: () => late }), pressBuffer: createPressBuffer(),
  });
  session.advance(TICK_MS);
  late = true;
  for (let i = 0; i < INPUT_BUFFER_TICKS * 5; i++) {
    if (i === 5) pending |= BUTTON.BOMB;
    session.advance(TICK_MS);
  }
  assert.equal(match.uses()[0], 0);
  late = false;
  for (let i = 0; i < 5; i++) session.advance(TICK_MS);
  assert.equal(match.uses()[0], 1);
  for (let i = 0; i < 2; i++) session.advance(TICK_MS);
  pending |= BUTTON.BOMB; // a few ticks before the cooldown ends, inside the buffer's window
  for (let i = 0; i < 20; i++) session.advance(TICK_MS);
  assert.equal(match.uses()[0], 2);
});
