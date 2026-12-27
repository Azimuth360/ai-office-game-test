import test from 'node:test';
import assert from 'node:assert/strict';

import { BUTTON, INPUT_BUFFER_TICKS, MAX_PLAYERS } from '../../../src/contracts/constants.js';
import { makeEvent } from '../../../src/contracts/events.js';
import { assertImplements } from '../../../src/contracts/interfaces.js';
import { packFrame, unpackFrame } from '../../../src/contracts/net.js';
import { createInputFrame, validate } from '../../../src/contracts/types.js';
import { createInput } from '../../../src/input/index.js';
import { createLocalTransport, createPressBuffer } from '../../../src/net/index.js';

const { BOMB, GRAB } = BUTTON;
const SEATS = [0, 1, 2, 3];

function makeTarget() {
  const listeners = new Map();
  return {
    addEventListener(type, handler) {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(handler);
    },
    removeEventListener(type, handler) {
      const list = listeners.get(type);
      if (!list) return;
      const index = list.indexOf(handler);
      if (index >= 0) list.splice(index, 1);
    },
    dispatch(type, event = {}) {
      const base = { type, target: this, preventDefault() {}, ...event };
      for (const handler of [...(listeners.get(type) ?? [])]) handler(base);
    },
  };
}

function makePad(index, id = `Pad ${index}`) {
  return {
    index,
    id,
    connected: true,
    mapping: 'standard',
    buttons: Array.from({ length: 16 }, () => ({ pressed: false, value: 0 })),
    axes: [0, 0],
    press(button) { this.buttons[button] = { pressed: true, value: 1 }; },
    release(button) { this.buttons[button] = { pressed: false, value: 0 }; },
    stick(x, y) { this.axes = [x, y]; },
  };
}

function makeStorage() {
  const data = new Map();
  return {
    getItem(key) { return data.has(key) ? data.get(key) : null; },
    setItem(key, value) { data.set(key, String(value)); },
  };
}

function makeSource() {
  const target = makeTarget();
  const pads = [0, 1, 2, 3].map((i) => makePad(i));
  const source = createInput({ target, getGamepads: () => pads, storage: makeStorage() });
  source.assign(0, 'kb:left');
  source.assign(1, 'kb:right');
  source.assign(2, 'pad:2');
  source.assign(3, 'pad:3');
  return { target, pads, source };
}

function pressDevice({ target, pads }, seat, action) {
  if (seat === 0) {
    target.dispatch('keydown', { code: action === BOMB ? 'Space' : 'KeyE' });
    target.dispatch('keyup', { code: action === BOMB ? 'Space' : 'KeyE' });
  } else if (seat === 1) {
    target.dispatch('keydown', { code: action === BOMB ? 'Enter' : 'Period' });
    target.dispatch('keyup', { code: action === BOMB ? 'Enter' : 'Period' });
  } else {
    const pad = pads[seat];
    pad.press(action === BOMB ? 0 : 2);
  }
}

function releasePads({ pads }) {
  for (const pad of pads) {
    for (let i = 0; i < pad.buttons.length; i++) pad.release(i);
  }
}

test('net index exports only the two local factories and their stubs throw', async () => {
  const net = await import('../../../src/net/index.js');
  assert.deepEqual(Object.keys(net).sort(), ['createLocalTransport', 'createPressBuffer']);
  assertImplements('InputTransport', net.createLocalTransport());
  assertImplements('PressBuffer', net.createPressBuffer());
  const lockstep = await import('../../../src/net/lockstep.js');
  const room = await import('../../../src/net/room.js');
  const client = await import('../../../src/net/client/index.js');
  assert.throws(() => lockstep.createLockstep(), /not implemented until card N1\/N3/);
  assert.throws(() => room.createRoom(), /not implemented until card N1\/N3/);
  assert.throws(() => client.createOnlineClient(), /not implemented until card N1\/N3/);
});

test('sample feeds the transport and press buffer; a press survives exactly INPUT_BUFFER_TICKS ticks', () => {
  const context = makeSource();
  const { source } = context;
  const transport = createLocalTransport();
  const buffer = createPressBuffer();

  pressDevice(context, 0, BOMB);
  const frames = source.sample();
  for (const frame of frames) if (frame !== null) assert.deepEqual(validate('InputFrame', frame), []);
  transport.submit(0, frames);
  let out = buffer.apply(transport.take(0));
  assert.equal(out[0].pressed, BOMB);
  assert.equal(out[0].held, 0);

  for (let tick = 1; tick < INPUT_BUFFER_TICKS; tick++) {
    transport.submit(tick, source.sample());
    out = buffer.apply(transport.take(tick));
    assert.equal(out[0].pressed, BOMB, `tick ${tick}`);
  }
  transport.submit(INPUT_BUFFER_TICKS, source.sample());
  out = buffer.apply(transport.take(INPUT_BUFFER_TICKS));
  assert.equal(out[0].pressed, 0, 'expires after exactly six ticks');
  for (const frame of out) assert.deepEqual(validate('InputFrame', frame), []);
});

test('transport output equals pack-then-unpack of sampled input, with unassigned seats neutral', () => {
  const target = makeTarget();
  const pads = [makePad(2, 'Pad 2')];
  const source = createInput({ target, getGamepads: () => pads, storage: makeStorage() });
  source.assign(0, 'kb:left');
  source.assign(2, 'pad:2');
  const transport = createLocalTransport();

  target.dispatch('keydown', { code: 'KeyD' });
  pads[0].stick(0.8, 0.3);
  pads[0].press(0);
  const frames = source.sample();
  assert.equal(frames[1], null);
  assert.equal(frames[3], null);
  transport.submit(0, frames);
  pads[0].release(0);

  const taken = transport.take(0);
  assert.equal(taken.length, MAX_PLAYERS);
  for (let seat = 0; seat < MAX_PLAYERS; seat++) {
    const expected = frames[seat] === null
      ? unpackFrame(packFrame(createInputFrame()))
      : unpackFrame(packFrame(frames[seat]));
    assert.deepEqual(taken[seat], expected, `seat ${seat}`);
    assert.deepEqual(validate('InputFrame', taken[seat]), []);
  }
  assert.deepEqual(taken[1], createInputFrame());
  assert.deepEqual(taken[3], createInputFrame());
});

test('consume clears only its own bit and only its own player', () => {
  const context = makeSource();
  const { source } = context;
  const transport = createLocalTransport();
  const buffer = createPressBuffer();

  pressDevice(context, 0, BOMB);
  pressDevice(context, 0, GRAB);
  pressDevice(context, 1, BOMB);
  pressDevice(context, 2, BOMB);
  const frames = source.sample();
  assert.equal(frames[0].pressed, BOMB | GRAB);
  assert.equal(frames[1].pressed, BOMB);
  assert.equal(frames[2].pressed, BOMB);
  releasePads(context);
  transport.submit(0, frames);
  let out = buffer.apply(transport.take(0));
  assert.deepEqual(out.map((f) => f.pressed), [BOMB | GRAB, BOMB, BOMB, 0]);

  buffer.consume([makeEvent('input_consumed', 0, { playerId: 0, button: BOMB })]);
  transport.submit(1, source.sample());
  out = buffer.apply(transport.take(1));
  assert.deepEqual(out.map((f) => f.pressed), [GRAB, BOMB, BOMB, 0]);

  buffer.consume([makeEvent('input_consumed', 1, { playerId: 2, button: BOMB })]);
  transport.submit(2, source.sample());
  out = buffer.apply(transport.take(2));
  assert.deepEqual(out.map((f) => f.pressed), [GRAB, BOMB, 0, 0]);

  buffer.consume([makeEvent('input_consumed', 2, { playerId: 0, button: GRAB })]);
  transport.submit(3, source.sample());
  out = buffer.apply(transport.take(3));
  assert.deepEqual(out.map((f) => f.pressed), [0, BOMB, 0, 0], 'only the named bits clear');
});

test('no seat leaks a press to another seat through the input, transport and buffer', () => {
  const context = makeSource();
  const { source } = context;
  const transport = createLocalTransport();
  const buffer = createPressBuffer();
  let tick = 0;
  for (let seat = 0; seat < MAX_PLAYERS; seat++) {
    pressDevice(context, seat, BOMB);
    const frames = source.sample();
    releasePads(context);
    transport.submit(tick, frames);
    const out = buffer.apply(transport.take(tick));
    tick += 1;
    for (let s = 0; s < MAX_PLAYERS; s++) {
      assert.equal(out[s].pressed, s === seat ? BOMB : 0, `tick ${seat}, seat ${s}`);
    }
    // Age the buffer until this press expires before testing the next seat.
    for (let i = 1; i < INPUT_BUFFER_TICKS; i++) {
      transport.submit(tick, source.sample());
      buffer.apply(transport.take(tick));
      tick += 1;
    }
  }
});

/**
 * Runs presses from the real input source through the transport and press buffer with a
 * test-only delay. The first `delay` ticks have no input, so the caller submits neutral frames.
 */
function runPressesWithDelay(presses, delay) {
  const context = makeSource();
  const { source } = context;
  const transport = createLocalTransport();
  const buffer = createPressBuffer();
  const busy = [0, 0, 0, 0];
  const actions = [];

  for (let tick = 0; tick < delay; tick++) transport.submit(tick, []);
  for (let tick = 0; tick < 120 + delay; tick++) {
    for (const planned of presses) {
      if (planned.tick === tick) pressDevice(context, planned.seat, BOMB);
    }
    transport.submit(tick + delay, source.sample());
    releasePads(context);
    const ready = transport.take(tick);
    assert.ok(ready, `local transport never stalls at tick ${tick}`);
    const events = [];
    buffer.apply(ready).forEach((input, seat) => {
      if (busy[seat] > 0) busy[seat] -= 1;
      else if (input.pressed & BOMB) {
        busy[seat] = 10;
        actions.push({ seat, tick: tick - delay });
        events.push(makeEvent('input_consumed', tick, { playerId: seat, button: BOMB }));
      }
    });
    buffer.consume(events);
  }
  return actions;
}

test('the same presses through delays 0, 3 and 6 trigger the same actions', () => {
  const presses = [
    { seat: 0, tick: 0 },
    { seat: 0, tick: 7 },
    { seat: 1, tick: 20 },
    { seat: 1, tick: 24 },
    { seat: 2, tick: 50 },
    { seat: 3, tick: 50 },
  ];
  const expected = [
    { seat: 0, tick: 0 }, { seat: 0, tick: 11 }, { seat: 1, tick: 20 },
    { seat: 2, tick: 50 }, { seat: 3, tick: 50 },
  ];
  for (const delay of [0, 3, 6]) {
    assert.deepEqual(runPressesWithDelay(presses, delay), expected, `delay ${delay}`);
  }
});

test('submit and take throw on a repeated tick in the sample-to-buffer path', () => {
  const { source } = makeSource();
  const transport = createLocalTransport();
  const frames = source.sample();
  transport.submit(0, frames);
  assert.throws(() => transport.submit(0, frames), RangeError);
  assert.ok(transport.take(0));
  assert.throws(() => transport.take(0), RangeError);
});
