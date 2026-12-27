import test from 'node:test';
import assert from 'node:assert/strict';

import { BUTTON, INPUT_BUFFER_TICKS, MAX_PLAYERS } from '../../../src/contracts/constants.js';
import { makeEvent } from '../../../src/contracts/events.js';
import { assertImplements } from '../../../src/contracts/interfaces.js';
import { createInputFrame, validate } from '../../../src/contracts/types.js';
import { createPressBuffer } from '../../../src/net/press-buffer.js';

const { BOMB, GRAB, PUMP } = BUTTON;
const NEUTRAL = [null, null, null, null];
const SEATS = [0, 1, 2, 3];

/** Four frames, neutral except for `over` at `seat`. */
const framesFor = (seat, over) => SEATS.map((s) => createInputFrame(s === seat ? over : {}));
const press = (seat, pressed) => framesFor(seat, { pressed });
const used = (playerId, button) => makeEvent('input_consumed', 1, { playerId, button });
const pressedBits = (frames) => frames.map((f) => f.pressed);

test('a press of any button on any seat is visible for exactly 6 ticks', () => {
  assert.equal(INPUT_BUFFER_TICKS, 6);
  assertImplements('PressBuffer', createPressBuffer());
  for (const seat of SEATS) {
    for (const button of Object.values(BUTTON)) {
      const buffer = createPressBuffer();
      const expected = SEATS.map((s) => (s === seat ? button : 0));
      assert.deepEqual(pressedBits(buffer.apply(press(seat, button))), expected);
      for (let tick = 2; tick <= 6; tick++) {
        assert.deepEqual(pressedBits(buffer.apply(NEUTRAL)), expected, `seat ${seat}, tick ${tick}`);
      }
      assert.deepEqual(pressedBits(buffer.apply(NEUTRAL)), [0, 0, 0, 0], `seat ${seat}, tick 7`);
    }
  }
});

test('consume clears only its own bit on its own seat', () => {
  const buffer = createPressBuffer();
  buffer.apply([press(0, BOMB | GRAB)[0], press(1, BOMB)[1], null, null]);
  buffer.consume([used(0, BOMB)]);
  assert.deepEqual(pressedBits(buffer.apply(NEUTRAL)), [GRAB, BOMB, 0, 0]);
  buffer.consume([used(1, BOMB), used(0, GRAB)]);
  assert.deepEqual(pressedBits(buffer.apply(NEUTRAL)), [0, 0, 0, 0]);
});

test('consume ignores other events, rival ids and buttons that are not buffered', () => {
  const buffer = createPressBuffer();
  buffer.apply(press(0, BOMB));
  buffer.consume([]);
  buffer.consume([
    makeEvent('taunt', 1, { playerId: 0 }), used(4, BOMB), used(7, BOMB), used(0, PUMP), used(2, BOMB),
    { type: 'some_later_event', tick: 1, playerId: 0, button: BOMB },
  ]);
  assert.deepEqual(pressedBits(buffer.apply(NEUTRAL)), [BOMB, 0, 0, 0]);
});

test('a used press does not return while the button is held, and a new press works at once', () => {
  const buffer = createPressBuffer();
  buffer.apply(framesFor(0, { held: BOMB, pressed: BOMB }));
  buffer.consume([used(0, BOMB)]);
  for (let i = 0; i < 10; i++) {
    const [frame] = buffer.apply(framesFor(0, { held: BOMB }));
    assert.equal(frame.pressed, 0);
    assert.equal(frame.held, BOMB);
  }
  assert.equal(buffer.apply(press(0, BOMB))[0].pressed, BOMB);
});

test('pressing again before the first press is used restarts the 6 ticks and stays one press', () => {
  const buffer = createPressBuffer();
  buffer.apply(press(0, BOMB));
  buffer.apply(NEUTRAL);
  buffer.apply(NEUTRAL);
  buffer.apply(press(0, BOMB));
  for (let tick = 2; tick <= 6; tick++) assert.equal(buffer.apply(NEUTRAL)[0].pressed, BOMB, `tick ${tick}`);
  assert.equal(buffer.apply(NEUTRAL)[0].pressed, 0);

  buffer.apply(press(0, BOMB));
  buffer.apply(press(0, BOMB));
  buffer.consume([used(0, BOMB)]);
  assert.equal(buffer.apply(NEUTRAL)[0].pressed, 0, 'one use clears both');
});

test('null, absent and neutral seats behave the same and presses keep ageing', () => {
  for (const idle of [NEUTRAL, [], framesFor(0, {})]) {
    const buffer = createPressBuffer();
    buffer.apply(press(3, GRAB));
    for (let tick = 2; tick <= 6; tick++) {
      assert.deepEqual(buffer.apply(idle), press(3, GRAB));
    }
    assert.deepEqual(buffer.apply(idle), framesFor(0, {}));
  }
});

test('movement and held pass through, input frames are not changed and output is valid', () => {
  const buffer = createPressBuffer();
  const input = framesFor(1, { moveX: 0.6, moveZ: -0.8, held: GRAB, pressed: BOMB }).map(Object.freeze);
  buffer.apply(press(1, PUMP));
  const output = buffer.apply(Object.freeze(input));
  assert.equal(output.length, MAX_PLAYERS);
  assert.deepEqual(output[1], { moveX: 0.6, moveZ: -0.8, held: GRAB, pressed: BOMB | PUMP });
  for (const frame of output) assert.deepEqual(validate('InputFrame', frame), []);

  output[1].pressed = 0;
  assert.equal(buffer.apply(NEUTRAL)[1].pressed, BOMB | PUMP, 'output is a copy');
});

test('reset drops every buffered press', () => {
  const buffer = createPressBuffer();
  buffer.apply(SEATS.map(() => createInputFrame({ pressed: 255 })));
  buffer.reset();
  assert.deepEqual(pressedBits(buffer.apply(NEUTRAL)), [0, 0, 0, 0]);
});

test('apply rejects a stalled take, and the rejected call does not age presses', () => {
  const buffer = createPressBuffer();
  buffer.apply(press(0, BOMB));
  for (let i = 0; i < 10; i++) assert.throws(() => buffer.apply(null), TypeError);
  assert.throws(() => buffer.apply(new Array(MAX_PLAYERS + 1).fill(null)), TypeError);
  for (let tick = 2; tick <= 6; tick++) assert.equal(buffer.apply(NEUTRAL)[0].pressed, BOMB);
  assert.equal(buffer.apply(NEUTRAL)[0].pressed, 0);
});
