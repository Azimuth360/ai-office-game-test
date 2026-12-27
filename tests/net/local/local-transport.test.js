import test from 'node:test';
import assert from 'node:assert/strict';

import { BUTTON, MAX_PLAYERS } from '../../../src/contracts/constants.js';
import { makeEvent } from '../../../src/contracts/events.js';
import { assertImplements } from '../../../src/contracts/interfaces.js';
import { packFrame, unpackFrame } from '../../../src/contracts/net.js';
import { createInputFrame, rngNext, validate } from '../../../src/contracts/types.js';
import { createLocalTransport } from '../../../src/net/local-transport.js';
import { createPressBuffer } from '../../../src/net/press-buffer.js';

const { BOMB, GRAB } = BUTTON;
const SEATS = [0, 1, 2, 3];
const neutral = () => SEATS.map(() => createInputFrame());

/** A valid frame with seeded movement and buttons. */
function randomFrame(holder) {
  const x = rngNext(holder) * 2 - 1;
  const z = (rngNext(holder) * 2 - 1) * Math.sqrt(1 - x * x);
  const buttons = () => Math.floor(rngNext(holder) * 256);
  return createInputFrame({ moveX: x, moveZ: z, held: buttons(), pressed: buttons() });
}

test('implements InputTransport and reports a valid local NetStatus', () => {
  const transport = assertImplements('InputTransport', createLocalTransport());
  const status = transport.status();
  assert.deepEqual(validate('NetStatus', status), []);
  assert.equal(status.phase, 'local');
  assert.equal(status.delayTicks, 0);
  assert.deepEqual(status.waitingFor, []);
});

test('output equals pack-then-unpack of the input for all four seats', () => {
  const transport = createLocalTransport();
  const holder = { rng: 0x51a7c0de };
  let changedByPacking = 0;
  for (let tick = 0; tick < 2000; tick++) {
    const frames = SEATS.map(() => randomFrame(holder));
    transport.submit(tick, frames);
    const taken = transport.take(tick);
    assert.deepEqual(taken, frames.map((f) => unpackFrame(packFrame(f))));
    for (const frame of taken) assert.deepEqual(validate('InputFrame', frame), []);
    if (taken[0].moveX !== frames[0].moveX) changedByPacking++;
  }
  assert.ok(changedByPacking > 1900, 'frames really went through the 8-bit format');
});

test('null and absent seats arrive as neutral frames', () => {
  const transport = createLocalTransport();
  const pressed = createInputFrame({ pressed: BOMB });
  transport.submit(0, [null, pressed]);
  assert.deepEqual(transport.take(0), [createInputFrame(), pressed, createInputFrame(), createInputFrame()]);
  transport.submit(1, []);
  assert.deepEqual(transport.take(1), neutral());
});

test('frames are copied when submitted', () => {
  const transport = createLocalTransport();
  const frames = neutral();
  frames[2].pressed = GRAB;
  transport.submit(0, frames);
  transport.submit(1, frames);
  frames[2].pressed = 0;
  const first = transport.take(0);
  assert.equal(first[2].pressed, GRAB);
  first[2].pressed = 0;
  assert.equal(transport.take(1)[2].pressed, GRAB);
});

test('take returns null until the tick is submitted, and waiting loses nothing', () => {
  const transport = createLocalTransport();
  assert.equal(transport.take(0), null);
  transport.submit(0, [createInputFrame({ pressed: BOMB })]);
  assert.equal(transport.take(1), null);
  assert.equal(transport.take(0)[0].pressed, BOMB);
  assert.equal(transport.take(1), null);
  transport.submit(1, [createInputFrame({ pressed: GRAB })]);
  assert.equal(transport.take(1)[0].pressed, GRAB);
});

test('each tick is submitted once and delivered once', () => {
  const transport = createLocalTransport();
  transport.submit(5, [createInputFrame({ pressed: BOMB })]);
  assert.throws(() => transport.submit(5, neutral()), RangeError);
  assert.throws(() => transport.submit(4, neutral()), RangeError);
  assert.equal(transport.take(5)[0].pressed, BOMB, 'the first submit stands');
  assert.throws(() => transport.take(5), RangeError);
  assert.throws(() => transport.submit(5, neutral()), RangeError);

  transport.submit(6, neutral());
  transport.submit(7, neutral());
  assert.ok(transport.take(7));
  assert.throws(() => transport.take(6), RangeError, 'a skipped tick cannot arrive late');
});

test('bad ticks and frames are rejected without using up the tick', () => {
  const transport = createLocalTransport();
  for (const tick of [-1, 0.5, Number.NaN, '0', undefined]) {
    assert.throws(() => transport.submit(tick, neutral()), TypeError);
    assert.throws(() => transport.take(tick), TypeError);
  }
  assert.throws(() => transport.submit(0, null), TypeError);
  assert.throws(() => transport.submit(0, new Array(MAX_PLAYERS + 1).fill(null)), TypeError);
  // Packed as it is, a move of 1.01 would come out as a run in the opposite direction.
  assert.ok(unpackFrame(packFrame(createInputFrame({ moveX: 1.01 }))).moveX < 0);
  for (const over of [{ moveX: 1.01 }, { moveX: 1, moveZ: 1 }, { moveX: Number.NaN }, { pressed: -1 }]) {
    assert.throws(() => transport.submit(0, [null, createInputFrame(over)]), TypeError);
  }
  transport.submit(0, neutral());
  assert.deepEqual(transport.take(0), neutral());
});

test('dispose closes the transport and is safe to repeat', () => {
  const transport = createLocalTransport();
  transport.submit(0, neutral());
  transport.dispose();
  transport.dispose();
  assert.equal(transport.take(0), null);
  transport.submit(1, neutral());
  assert.equal(transport.take(1), null);
  assert.equal(transport.status().phase, 'closed');
  assert.deepEqual(validate('NetStatus', transport.status()), []);
});

/**
 * Runs the plan's input loop at a fixed delay over a stand-in sim: each seat acts on BOMB, then is busy for
 * 10 ticks. The first `delay` ticks have no input yet, so the caller fills them with neutral frames.
 * @returns {{seat: number, tick: number}[]} actions, with the delay subtracted from each tick
 */
function runPresses(presses, delay) {
  const transport = createLocalTransport();
  const pressBuffer = createPressBuffer();
  const busy = [0, 0, 0, 0];
  const actions = [];
  for (let tick = 0; tick < delay; tick++) transport.submit(tick, []);
  for (let tick = 0; tick < 120 + delay; tick++) {
    transport.submit(tick + delay, SEATS.map((seat) => createInputFrame({
      pressed: presses.some((p) => p.seat === seat && p.tick === tick) ? BOMB : 0,
    })));
    const ready = transport.take(tick);
    assert.ok(ready, 'local play never stalls');
    const events = [];
    pressBuffer.apply(ready).forEach((input, seat) => {
      if (busy[seat] > 0) busy[seat] -= 1;
      else if (input.pressed & BOMB) {
        busy[seat] = 10;
        actions.push({ seat, tick: tick - delay });
        events.push(makeEvent('input_consumed', tick, { playerId: seat, button: BOMB }));
      }
    });
    pressBuffer.consume(events);
  }
  return actions;
}

test('the same presses at delays 0, 3 and 6 trigger the same actions', () => {
  const presses = [
    { seat: 0, tick: 0 }, // acts at once
    { seat: 0, tick: 7 }, // busy until tick 11, so the buffer holds it and it acts then
    { seat: 1, tick: 20 }, // acts at once
    { seat: 1, tick: 24 }, // busy until tick 31: more than 6 ticks away, so it expires
    { seat: 2, tick: 50 }, // two seats on the same tick
    { seat: 3, tick: 50 },
  ];
  const expected = [
    { seat: 0, tick: 0 }, { seat: 0, tick: 11 }, { seat: 1, tick: 20 }, { seat: 2, tick: 50 }, { seat: 3, tick: 50 },
  ];
  for (const delay of [0, 3, 6]) assert.deepEqual(runPresses(presses, delay), expected, `delay ${delay}`);
});
