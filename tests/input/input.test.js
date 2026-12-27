import test from 'node:test';
import assert from 'node:assert/strict';

import { BUTTON, INPUT_BUFFER_TICKS, MAX_PLAYERS } from '../../src/contracts/constants.js';
import { assertImplements } from '../../src/contracts/interfaces.js';
import { createInputFrame, validate } from '../../src/contracts/types.js';
import { createInput } from '../../src/input/index.js';
import {
  KEYBOARD_LAYOUTS, KEYBOARD_LAYOUT, createKeyboardDevices,
} from '../../src/input/keyboard.js';
import { GAMEPAD_DEAD_ZONE } from '../../src/input/gamepad.js';
import { TOUCH_LAYOUT } from '../../src/input/touch.js';

const { BOMB, GRAB, PUMP, DETONATE, TAUNT } = BUTTON;

function makeTarget({ width = 1000, height = 500, hidden = false } = {}) {
  const listeners = new Map();
  return {
    width,
    height,
    hidden,
    visibilityState: hidden ? 'hidden' : 'visible',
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
      const base = {
        type, target: this, preventDefault() {}, ...event,
      };
      for (const handler of [...(listeners.get(type) ?? [])]) handler(base);
      return base;
    },
    listenerCount() {
      let count = 0;
      for (const list of listeners.values()) count += list.length;
      return count;
    },
    listenersFor(type) {
      return [...(listeners.get(type) ?? [])];
    },
  };
}

function makePad(index, id = `Fake Pad ${index}`) {
  return {
    index,
    id,
    connected: true,
    mapping: 'standard',
    buttons: Array.from({ length: 16 }, () => ({ pressed: false, value: 0 })),
    axes: [0, 0],
    press(button, value = 1) {
      this.buttons[button] = { pressed: true, value };
      return this;
    },
    release(button) {
      this.buttons[button] = { pressed: false, value: 0 };
      return this;
    },
    stick(x, y) {
      this.axes = [x, y];
      return this;
    },
  };
}

function makeStorage() {
  const data = new Map();
  return {
    getItem(key) { return data.has(key) ? data.get(key) : null; },
    setItem(key, value) { data.set(key, String(value)); },
    removeItem(key) { data.delete(key); },
    dump() { return new Map(data); },
  };
}

function key(target, type, code, extra = {}) {
  return target.dispatch(type, { code, repeat: false, ...extra });
}

function touch(id, clientX, clientY) {
  return { identifier: id, clientX, clientY, pageX: clientX, pageY: clientY };
}

function assertValidFrames(source) {
  const frames = source.sample();
  assert.equal(frames.length, MAX_PLAYERS);
  for (const frame of frames) {
    if (frame !== null) assert.deepEqual(validate('InputFrame', frame), []);
  }
  return frames;
}

test('createInput implements InputSource and works with no options or throwing sources', () => {
  assertImplements('InputSource', createInput());
  const throwing = {
    addEventListener() { throw new Error('no listeners'); },
    removeEventListener() { throw new Error('no remove'); },
  };
  const source = createInput({
    target: throwing,
    getGamepads() { throw new Error('no pads'); },
    storage: {
      getItem() { throw new Error('no get'); },
      setItem() { throw new Error('no set'); },
    },
  });
  assertImplements('InputSource', source);
  assert.deepEqual(source.sample(), [null, null, null, null]);
  assert.deepEqual(source.listDevices(), []);
  assert.doesNotThrow(() => source.assign(0, 'kb:left'));
  assert.doesNotThrow(() => source.assign(0, null));
  assert.doesNotThrow(() => source.dispose());
  assert.doesNotThrow(() => source.dispose());
});

test('two keyboard halves and four pads: six devices, four seats, every seat gets only its own input', () => {
  const target = makeTarget();
  const pads = [0, 1, 2, 3].map((i) => makePad(i));
  const source = createInput({
    target, getGamepads: () => pads, storage: makeStorage(),
  });
  assert.deepEqual(source.listDevices(), ['kb:left', 'kb:right', 'pad:0', 'pad:1', 'pad:2', 'pad:3']);

  source.assign(0, 'kb:left');
  source.assign(1, 'kb:right');
  source.assign(2, 'pad:2');
  source.assign(3, 'pad:3');

  // All six devices act in the same tick; unassigned pads 0 and 1 must not leak anywhere.
  key(target, 'keydown', 'KeyD');
  key(target, 'keydown', 'Space');
  key(target, 'keydown', 'ArrowUp');
  key(target, 'keydown', 'Enter');
  pads[0].press(0).stick(1, 0);
  pads[1].press(2).stick(0, 1);
  pads[2].press(2).stick(0.8, -0.4);
  pads[3].press(3).stick(-0.6, 0.2);

  const frames = assertValidFrames(source);
  assert.equal(frames[0].moveX, 1);
  assert.equal(frames[0].moveZ, 0);
  assert.equal(frames[0].pressed, BOMB);
  assert.equal(frames[1].moveZ, -1);
  assert.equal(frames[1].pressed, BOMB);
  assert.equal(frames[2].pressed, GRAB);
  assert.ok(frames[2].moveX > 0.5 && frames[2].moveZ < 0);
  assert.equal(frames[3].pressed, TAUNT);
  assert.ok(frames[3].moveX < 0 && frames[3].moveZ > 0);
  // Pad 0 and pad 1 were never assigned, so their BOMB/GRAB presses did not reach a seat.
  assert.equal(frames[0].pressed & GRAB, 0);
  assert.equal(frames[1].pressed & GRAB, 0);
  assert.equal(frames[2].pressed & BOMB, 0);
  assert.equal(frames[3].pressed & BOMB, 0);
});

test('holding never repeats a press; a press released between samples is reported once', () => {
  const target = makeTarget();
  const pads = [makePad(0)];
  const source = createInput({ target, getGamepads: () => pads, storage: makeStorage() });
  source.assign(0, 'kb:left');
  source.assign(1, 'pad:0');

  key(target, 'keydown', 'Space');
  assert.equal(source.sample()[0].pressed, BOMB);
  for (let i = 0; i < 5; i++) {
    const frame = source.sample()[0];
    assert.equal(frame.pressed, 0);
    assert.equal(frame.held, BOMB);
  }
  key(target, 'keydown', 'Space', { repeat: true });
  assert.equal(source.sample()[0].pressed, 0, 'key repeat is ignored');
  key(target, 'keyup', 'Space');
  assert.equal(source.sample()[0].held, 0);

  // Press and release between two samples still yields one new press.
  key(target, 'keydown', 'KeyE');
  key(target, 'keyup', 'KeyE');
  const quick = source.sample()[0];
  assert.equal(quick.pressed, GRAB);
  assert.equal(quick.held, 0);
  assert.equal(source.sample()[0].pressed, 0);

  // Gamepad held button behaves the same way.
  pads[0].press(0);
  assert.equal(source.sample()[1].pressed, BOMB);
  for (let i = 0; i < 4; i++) {
    const frame = source.sample()[1];
    assert.equal(frame.pressed, 0);
    assert.equal(frame.held, BOMB);
  }
  pads[0].release(0);
  assert.equal(source.sample()[1].held, 0);
});

test('movement vectors and diagonals have length at most 1; dead zone is radial', () => {
  assert.equal(GAMEPAD_DEAD_ZONE, 0.18);
  const target = makeTarget();
  const pads = [makePad(0)];
  const source = createInput({ target, getGamepads: () => pads, storage: makeStorage() });
  source.assign(0, 'kb:left');
  source.assign(1, 'pad:0');

  key(target, 'keydown', 'KeyW');
  key(target, 'keydown', 'KeyD');
  let frames = assertValidFrames(source);
  const diagonal = Math.sqrt(frames[0].moveX ** 2 + frames[0].moveZ ** 2);
  assert.ok(diagonal <= 1.0001);
  assert.ok(Math.abs(frames[0].moveX) > 0 && Math.abs(frames[0].moveZ) > 0);
  key(target, 'keyup', 'KeyW');
  key(target, 'keyup', 'KeyD');

  pads[0].stick(0.17, 0);
  frames = assertValidFrames(source);
  assert.equal(frames[1].moveX, 0);
  assert.equal(frames[1].moveZ, 0);

  pads[0].stick(0.15, 0.15);
  frames = assertValidFrames(source);
  assert.ok(frames[1].moveX !== 0 || frames[1].moveZ !== 0, 'corner outside radial dead zone');

  pads[0].stick(0.2, 0);
  frames = assertValidFrames(source);
  assert.ok(frames[1].moveX > 0 && frames[1].moveX < 0.1, 'movement starts from zero at the edge');

  // A square-gated corner would overflow after rescaling; we clamp after rescaling.
  pads[0].stick(1, 1);
  frames = assertValidFrames(source);
  const corner = Math.sqrt(frames[1].moveX ** 2 + frames[1].moveZ ** 2);
  assert.ok(corner <= 1.0001);
  for (const [x, y] of [[1, 0], [-1, 0], [0, 1], [0, -1], [0.7, 0.7]]) {
    pads[0].stick(x, y);
    assertValidFrames(source);
  }
});

test('blur, page hiding and pad disconnect release held state and drop uncollected presses', () => {
  const target = makeTarget();
  const pads = [makePad(0)];
  const source = createInput({ target, getGamepads: () => pads, storage: makeStorage() });
  source.assign(0, 'kb:left');
  source.assign(1, 'pad:0');

  key(target, 'keydown', 'KeyW');
  key(target, 'keydown', 'Space');
  pads[0].press(0).stick(0.8, 0);
  assert.equal(source.sample()[0].held, BOMB);
  assert.equal(source.sample()[1].held, BOMB);

  key(target, 'keyup', 'Space');
  key(target, 'keydown', 'Space');
  target.dispatch('blur');
  let frames = assertValidFrames(source);
  assert.equal(frames[0].moveZ, 0);
  assert.equal(frames[0].pressed, 0);
  assert.equal(frames[1].held, 0);
  assert.equal(frames[1].pressed, 0);
  // The pad is still physically held after blur, so it stays released until neutral.
  frames = assertValidFrames(source);
  assert.equal(frames[1].held, 0);
  pads[0].release(0).stick(0, 0);
  assertValidFrames(source);
  pads[0].press(0);
  assert.equal(source.sample()[1].pressed, BOMB, 'a fresh press works after blur');
  pads[0].release(0);
  assertValidFrames(source);

  // Page hiding releases held keys too.
  key(target, 'keydown', 'KeyD');
  assert.equal(source.sample()[0].moveX, 1);
  target.dispatch('visibilitychange', { target: { hidden: true, visibilityState: 'hidden' } });
  assert.equal(source.sample()[0].moveX, 0);
  key(target, 'keyup', 'KeyD');

  // Disconnect releases the pad and drops its pending press; reconnect returns its seat.
  const pad0 = pads[0];
  pads[0].press(2);
  assert.equal(source.sample()[1].pressed, GRAB);
  pads.length = 0;
  frames = assertValidFrames(source);
  assert.equal(frames[1], null);
  assert.deepEqual(source.listDevices(), ['kb:left', 'kb:right']);
  pad0.release(2).stick(0, 0);
  pads.push(pad0);
  frames = assertValidFrames(source);
  assert.deepEqual(frames[1], createInputFrame());
  assert.equal(frames[1].pressed, 0);
});

test('hot-plug at the same index restores the seat; an ambiguous return waits for a button', () => {
  const target = makeTarget();
  const padA = makePad(0, 'Controller A');
  const padB = makePad(1, 'Controller B');
  let pads = [padA, padB];
  const source = createInput({ target, getGamepads: () => pads, storage: makeStorage() });
  source.assign(0, 'pad:0');
  source.assign(1, 'pad:1');
  assert.equal(source.listDevices().join(','), 'kb:left,kb:right,pad:0,pad:1');

  pads = [];
  assert.deepEqual(source.sample(), [null, null, null, null]);
  pads = [padA, padB];
  let frames = assertValidFrames(source);
  assert.deepEqual(frames[0], createInputFrame());
  assert.deepEqual(frames[1], createInputFrame());
  padA.press(0);
  assert.equal(source.sample()[0].pressed, BOMB);

  // Two identical pads assigned to two seats. One returns at a new index: two seats could
  // claim it, so it stays unassigned until a button is pressed on it.
  const target2 = makeTarget();
  const sameA = makePad(0, 'Twin Pad');
  const sameB = makePad(1, 'Twin Pad');
  let twins = [sameA, sameB];
  const twinsSource = createInput({ target: target2, getGamepads: () => twins, storage: makeStorage() });
  twinsSource.assign(0, 'pad:0');
  twinsSource.assign(1, 'pad:1');
  twins = [];
  assert.deepEqual(twinsSource.sample(), [null, null, null, null]);

  const returned = makePad(2, 'Twin Pad');
  twins = [returned];
  frames = assertValidFrames(twinsSource);
  assert.equal(frames[0], null);
  assert.equal(frames[1], null);
  assert.ok(twinsSource.listDevices().includes('pad:2'));

  returned.press(0);
  frames = assertValidFrames(twinsSource);
  assert.equal(frames[0].pressed, BOMB);
  assert.equal(frames[1], null);
});

test('an ambiguous pad press with no free candidate seat stays unassigned and keeps existing seats', () => {
  const target = makeTarget();
  const pad0 = makePad(0, 'Twin Pad');
  const pad1 = makePad(1, 'Twin Pad');
  let pads = [pad0, pad1];
  const source = createInput({ target, getGamepads: () => pads, storage: makeStorage() });
  source.assign(0, 'pad:0');
  source.assign(1, 'pad:1');
  pads = [];
  assert.deepEqual(source.sample(), [null, null, null, null]);

  const pad2 = makePad(2, 'Twin Pad');
  pads = [null, null, pad2];
  let frames = assertValidFrames(source);
  assert.equal(frames[0], null);
  assert.equal(frames[1], null);
  assert.ok(source.listDevices().includes('pad:2'));

  pads = [pad0, pad1, pad2];
  frames = assertValidFrames(source);
  assert.deepEqual(frames[0], createInputFrame());
  assert.deepEqual(frames[1], createInputFrame());

  pad0.press(2);
  pad1.press(3);
  pad2.press(0);
  frames = assertValidFrames(source);
  assert.equal(frames[0].pressed, GRAB);
  assert.equal(frames[1].pressed, TAUNT);
  assert.equal(frames[2], null);
  source.dispose();
});

test('keydowns in editable fields are ignored except Escape, while keyup still releases held keys', () => {
  const target = makeTarget();
  const source = createInput({ target, getGamepads: () => [], storage: makeStorage() });
  source.assign(0, 'kb:left');
  const input = { tagName: 'INPUT', isContentEditable: false };

  // E in a room code must not mean back, and Space must not press a bomb.
  key(target, 'keydown', 'KeyE', { target: input });
  key(target, 'keydown', 'Space', { target: input });
  assert.deepEqual(source.pollDevices(), []);
  assert.deepEqual(source.pollMenu(), []);
  let frame = source.sample()[0];
  assert.equal(frame.pressed, 0);
  assert.equal(frame.held, 0);

  const editable = { tagName: 'DIV', isContentEditable: true };
  key(target, 'keydown', 'KeyD', { target: editable });
  key(target, 'keydown', 'Space', { target: editable });
  assert.equal(source.sample()[0].moveX, 0);
  assert.equal(source.sample()[0].pressed, 0);

  // Escape from an editable target still sends pause.
  key(target, 'keydown', 'Escape', { target: input });
  assert.deepEqual(source.pollDevices(), [{ deviceId: 'kb:left', intent: 'pause' }]);
  key(target, 'keyup', 'Escape', { target: input });

  // A key held before the field got focus is still released by a keyup in the field.
  key(target, 'keydown', 'KeyD');
  assert.equal(source.sample()[0].moveX, 1);
  const field = { tagName: 'TEXTAREA' };
  key(target, 'keydown', 'KeyW', { target: field });
  key(target, 'keyup', 'KeyD', { target: field });
  frame = source.sample()[0];
  assert.equal(frame.moveX, 0);
  assert.equal(frame.moveZ, 0);

  key(target, 'keydown', 'Space');
  source.sample();
  key(target, 'keyup', 'Space', { target: field });
  assert.equal(source.sample()[0].held, 0);
  source.dispose();
});

test('pollMenu and pollDevices keep independent bounded queues and carry device ids', () => {
  const target = makeTarget();
  const pads = [makePad(0)];
  const source = createInput({ target, getGamepads: () => pads, storage: makeStorage() });
  key(target, 'keydown', 'KeyW');
  key(target, 'keyup', 'KeyW');
  key(target, 'keydown', 'Space');
  key(target, 'keyup', 'Space');
  pads[0].press(0);
  source.sample();
  pads[0].release(0);

  const devices = source.pollDevices();
  assert.deepEqual(devices, [
    { deviceId: 'kb:left', intent: 'up' },
    { deviceId: 'kb:left', intent: 'confirm' },
    { deviceId: 'pad:0', intent: 'confirm' },
  ]);
  assert.deepEqual(source.pollMenu(), ['up', 'confirm', 'confirm']);
  assert.deepEqual(source.pollDevices(), []);
  assert.deepEqual(source.pollMenu(), []);

  // The other order works too: pollMenu does not steal from pollDevices.
  key(target, 'keydown', 'Escape');
  key(target, 'keyup', 'Escape');
  assert.deepEqual(source.pollMenu(), ['pause']);
  assert.deepEqual(source.pollDevices(), [{ deviceId: 'kb:left', intent: 'pause' }]);

  // Gamepad menu directions use one intent per push past 0.5, with no auto-repeat.
  pads[0].stick(0.6, 0);
  assert.deepEqual(source.pollMenu(), ['right']);
  assert.deepEqual(source.pollMenu(), []);
  pads[0].stick(0, 0);
  source.pollMenu();
  pads[0].stick(0.6, 0);
  assert.deepEqual(source.pollMenu(), ['right']);

  // Both queues are bounded under a flood.
  for (let i = 0; i < 500; i++) {
    key(target, 'keydown', 'Space');
    key(target, 'keyup', 'Space');
  }
  const menu = source.pollMenu();
  const tagged = source.pollDevices();
  assert.ok(menu.length > 0 && menu.length <= 64);
  assert.ok(tagged.length > 0 && tagged.length <= 64);
  assert.equal(menu.length, tagged.length);
});

test('assign moves a device between seats and storage round-trips; corrupt and throwing storage is ignored', () => {
  const target = makeTarget();
  const pads = [makePad(0)];
  const storage = makeStorage();
  const first = createInput({ target, getGamepads: () => pads, storage });
  first.assign(0, 'kb:left');
  first.assign(1, 'pad:0');
  // Assigning the same device elsewhere moves it.
  first.assign(2, 'kb:left');
  assert.deepEqual(first.listDevices(), ['kb:left', 'kb:right', 'pad:0']);
  key(target, 'keydown', 'KeyD');
  let frames = assertValidFrames(first);
  assert.equal(frames[0], null);
  assert.deepEqual(frames[1], createInputFrame());
  assert.equal(frames[2].moveX, 1);
  key(target, 'keyup', 'KeyD');
  first.assign(3, 'pad:0');
  frames = assertValidFrames(first);
  assert.equal(frames[1], null);
  assert.equal(frames[3].moveX, 0);
  pads[0].stick(1, 0);
  assert.equal(first.sample()[3].moveX, 1);
  first.dispose();

  const secondTarget = makeTarget();
  const second = createInput({ target: secondTarget, getGamepads: () => pads, storage });
  assert.deepEqual(second.sample()[3].moveX, 1, 'pad assignment restored from storage');
  key(secondTarget, 'keydown', 'KeyA');
  assert.equal(second.sample()[2].moveX, -1, 'keyboard assignment restored from storage');
  key(secondTarget, 'keyup', 'KeyA');

  const corrupt = createInput({
    target: makeTarget(),
    getGamepads: () => [],
    storage: {
      getItem() { return '{not valid json'; },
      setItem() { throw new Error('quota'); },
    },
  });
  assertImplements('InputSource', corrupt);
  assert.deepEqual(corrupt.sample(), [null, null, null, null]);
  corrupt.assign(0, 'kb:left');
  assert.deepEqual(corrupt.sample()[0], createInputFrame());
  assert.doesNotThrow(() => corrupt.dispose());

  const wrongShape = createInput({
    target: makeTarget(),
    getGamepads: () => [],
    storage: {
      getItem() { return JSON.stringify({ seats: 'nope', hardware: 4 }); },
      setItem() {},
    },
  });
  assert.deepEqual(wrongShape.sample(), [null, null, null, null]);
});

test('keyboard layout data, numpad layout, preventDefault rules, and every frame validates', () => {
  assert.equal(KEYBOARD_LAYOUT, KEYBOARD_LAYOUTS.default);
  assert.equal(KEYBOARD_LAYOUT.left.bomb, 'Space');
  assert.equal(KEYBOARD_LAYOUT.right.bomb, 'Enter');
  assert.equal(KEYBOARD_LAYOUTS.numpad.right.moveUp, 'Numpad8');
  assert.equal(KEYBOARD_LAYOUTS.numpad.right.moveDown, 'Numpad5');
  assert.equal(KEYBOARD_LAYOUTS.numpad.right.moveLeft, 'Numpad4');
  assert.equal(KEYBOARD_LAYOUTS.numpad.right.moveRight, 'Numpad6');
  assert.equal(KEYBOARD_LAYOUTS.numpad.right.bomb, 'Numpad0');
  assert.equal(KEYBOARD_LAYOUTS.numpad.right.grab, 'NumpadDecimal');
  assert.equal(KEYBOARD_LAYOUTS.numpad.right.pump, 'NumpadEnter');
  assert.equal(KEYBOARD_LAYOUTS.numpad.right.detonate, 'NumpadAdd');
  assert.equal(KEYBOARD_LAYOUTS.numpad.right.taunt, 'NumpadSubtract');

  const target = makeTarget();
  const source = createInput({ target, getGamepads: () => [], storage: makeStorage() });
  source.assign(0, 'kb:right');

  key(target, 'keydown', 'ArrowUp');
  assert.equal(source.sample()[0].moveZ, -1);
  key(target, 'keyup', 'ArrowUp');

  source.setKeyboardLayout('numpad');
  key(target, 'keydown', 'ArrowUp');
  assert.equal(source.sample()[0].moveZ, 0, 'arrow key is no longer part of kb:right');
  key(target, 'keyup', 'ArrowUp');
  key(target, 'keydown', 'Numpad8');
  assert.equal(source.sample()[0].moveZ, -1);
  key(target, 'keyup', 'Numpad8');

  for (const [code, bit] of [
    ['Numpad0', BOMB], ['NumpadDecimal', GRAB], ['NumpadEnter', PUMP],
    ['NumpadAdd', DETONATE], ['NumpadSubtract', TAUNT],
  ]) {
    key(target, 'keydown', code);
    const frame = source.sample()[0];
    assert.deepEqual(validate('InputFrame', frame), []);
    assert.equal(frame.pressed, bit, code);
    key(target, 'keyup', code);
  }
  source.setKeyboardLayout('default');
  key(target, 'keydown', 'ArrowDown');
  assert.equal(source.sample()[0].moveZ, 1);
  key(target, 'keyup', 'ArrowDown');

  let prevented = 0;
  const spy = { preventDefault() { prevented++; } };
  target.dispatch('keydown', { code: 'KeyW', preventDefault: spy.preventDefault });
  assert.equal(prevented, 1);
  target.dispatch('keyup', { code: 'KeyW', preventDefault: spy.preventDefault });
  target.dispatch('keydown', { code: 'KeyZ', preventDefault: spy.preventDefault });
  target.dispatch('keyup', { code: 'KeyZ', preventDefault: spy.preventDefault });
  assert.equal(prevented, 2, 'only mapped game keys call preventDefault');

  // Never preventDefault while a text field has focus.
  const input = { tagName: 'INPUT', isContentEditable: false };
  target.dispatch('keydown', { code: 'Space', target: input, preventDefault: spy.preventDefault });
  target.dispatch('keyup', { code: 'Space', target: input, preventDefault: spy.preventDefault });
  assert.equal(prevented, 2);
  source.sample();

  // Direct keyboard helper also disposes its listeners.
  const directTarget = makeTarget();
  const halves = createKeyboardDevices({ target: directTarget });
  assert.ok(directTarget.listenerCount() > 0);
  halves.dispose();
  assert.equal(directTarget.listenerCount(), 0);
});

test('touch is listed after first touch, draws fractional layout, moves and presses with multi-touch', () => {
  const target = makeTarget({ width: 1000, height: 500 });
  const source = createInput({ target, getGamepads: () => [], storage: makeStorage() });
  assert.deepEqual(source.listDevices(), ['kb:left', 'kb:right']);

  const layout = source.getTouchLayout();
  const fractions = [
    layout.stick.x, layout.stick.y, layout.stick.radius,
    ...layout.buttons.flatMap((b) => [b.x, b.y, b.radius]),
  ];
  for (const value of fractions) assert.ok(value >= 0 && value <= 1);
  assert.ok(layout.stick.x < 0.5);
  for (const button of layout.buttons) assert.ok(button.x > 0.5);
  assert.deepEqual(TOUCH_LAYOUT.stick, layout.stick ? {
    x: layout.stick.x, y: layout.stick.y, radius: layout.stick.radius,
  } : null);

  source.assign(0, 'touch');
  assert.equal(source.sample()[0], null, 'assigned touch is inactive before its first touch');

  const scale = 500;
  const stick = touch(1, layout.stick.x * 1000, layout.stick.y * 500);
  target.dispatch('touchstart', { changedTouches: [stick], touches: [stick] });
  assert.ok(source.listDevices().includes('touch'));
  target.dispatch('touchmove', {
    changedTouches: [touch(1, layout.stick.x * 1000 + layout.stick.radius * scale, layout.stick.y * 500)],
    touches: [],
  });
  let frame = assertValidFrames(source)[0];
  assert.ok(frame.moveX > 0.99);
  assert.ok(Math.abs(frame.moveZ) < 1e-9);

  const bomb = layout.buttons.find((b) => b.id === 'bomb');
  const bombTouch = touch(2, bomb.x * 1000, bomb.y * 500);
  target.dispatch('touchstart', {
    changedTouches: [bombTouch],
    touches: [stick, bombTouch],
  });
  frame = assertValidFrames(source)[0];
  assert.equal(frame.pressed, BOMB);
  assert.equal(frame.held, BOMB);
  assert.deepEqual(source.pollDevices(), [{ deviceId: 'touch', intent: 'confirm' }]);
  assert.deepEqual(source.pollMenu(), ['confirm']);
  frame = assertValidFrames(source)[0];
  assert.equal(frame.pressed, 0);
  assert.equal(frame.held, BOMB);

  target.dispatch('touchend', { changedTouches: [bombTouch], touches: [stick] });
  frame = assertValidFrames(source)[0];
  assert.equal(frame.held, 0);
  assert.ok(frame.moveX > 0.99);

  target.dispatch('touchend', { changedTouches: [stick], touches: [] });
  frame = assertValidFrames(source)[0];
  assert.equal(frame.moveX, 0);
  assert.equal(frame.moveZ, 0);

  // Touch pollMenu/pollDevices carry the touch device id.
  const bombAgain = touch(3, bomb.x * 1000, bomb.y * 500);
  target.dispatch('touchstart', { changedTouches: [bombAgain], touches: [bombAgain] });
  assert.deepEqual(source.pollDevices(), [{ deviceId: 'touch', intent: 'confirm' }]);
  assert.deepEqual(source.pollMenu(), ['confirm']);
  target.dispatch('touchend', { changedTouches: [bombAgain], touches: [] });
});

test('dispose removes every listener and is safe twice', () => {
  const target = makeTarget();
  const pads = [makePad(0)];
  const source = createInput({ target, getGamepads: () => pads, storage: makeStorage() });
  source.assign(0, 'kb:left');
  assert.ok(target.listenerCount() > 0);
  source.dispose();
  source.dispose();
  assert.equal(target.listenerCount(), 0);
  assert.deepEqual(source.sample(), [null, null, null, null]);
  assert.deepEqual(source.pollMenu(), []);
  assert.deepEqual(source.listDevices(), []);
});

test('a press is not buffered inside the input source; a fresh press reports once', () => {
  // Input stores only uncollected events. The press buffer after the transport is what keeps
  // a press alive for six ticks; this test pins the input side of that boundary.
  assert.equal(INPUT_BUFFER_TICKS, 6);
  const target = makeTarget();
  const source = createInput({ target, getGamepads: () => [], storage: makeStorage() });
  source.assign(0, 'kb:left');
  key(target, 'keydown', 'Space');
  key(target, 'keyup', 'Space');
  assert.equal(source.sample()[0].pressed, BOMB);
  for (let tick = 0; tick < INPUT_BUFFER_TICKS; tick++) {
    assert.equal(source.sample()[0].pressed, 0);
  }
});
