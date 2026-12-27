import test from 'node:test';
import assert from 'node:assert/strict';

import { createUI } from '../../../src/ui/index.js';
import { createFakeDom } from '../helpers/fake-dom.js';
import { screenRoot, visibleText } from '../helpers/fixtures.js';

function open(deviceId = 'kb:wasd') {
  const dom = createFakeDom();
  const commands = [];
  const ui = createUI({ root: dom.root, onCommand: (command) => commands.push(command) });
  ui.showScreen('online');
  const root = screenRoot(dom.root, 'ui-online');
  const openCode = () => ui.handleIntents(['down', { deviceId, intent: 'confirm' }]);
  const cells = () => root.querySelectorAll('.ui-online__cell').map((cell) => cell.textContent).join('');
  return { ui, root, commands, openCode, cells };
}

/** Sends a key to the field. @returns {boolean} whether the browser's own action was prevented */
function key(input, props) {
  let prevented = false;
  input.dispatchEvent({
    type: 'keydown', bubbles: true, repeat: false, code: '', ...props,
    preventDefault() { prevented = true; }, stopPropagation() {},
  });
  return prevented;
}

function paste(input, text) {
  input.dispatchEvent({
    type: 'paste', bubbles: true, clipboardData: { getData: () => text }, preventDefault() {}, stopPropagation() {},
  });
}

test('browser shortcuts in the code field are left alone and type nothing', () => {
  const { ui, root, openCode, cells } = open();
  openCode();
  const input = root.querySelector('.ui-online__code-input');
  for (const modifier of ['ctrlKey', 'metaKey', 'altKey']) {
    assert.equal(key(input, { key: 'v', code: 'KeyV', [modifier]: true }), false, modifier);
    assert.equal(cells(), '', modifier);
  }
  ui.dispose();
});

test('a whole pasted code replaces an old one, and part of a code is added', () => {
  const { ui, root, openCode, cells } = open();
  openCode();
  const input = root.querySelector('.ui-online__code-input');
  paste(input, 'bcd');
  paste(input, 'f-g');
  assert.equal(cells(), 'BCDFG');
  paste(input, 'hj-kmn');
  assert.equal(cells(), 'HJKMN');
  ui.dispose();
});

test('with text selected the browser edits the field, and the result is filtered', () => {
  const { ui, root, openCode, cells } = open();
  openCode();
  const input = root.querySelector('.ui-online__code-input');
  paste(input, 'BCDFG');
  input.selectionStart = 0;
  input.selectionEnd = 5;
  assert.equal(key(input, { key: 'h', code: 'KeyH' }), false);
  assert.equal(key(input, { key: 'Backspace', code: 'Backspace' }), false);
  input.value = 'h';
  input.dispatchEvent({ type: 'input', bubbles: true });
  assert.equal(cells(), 'H');
  ui.dispose();
});

test('a code that was kept joins with the first Enter', () => {
  const { ui, root, commands, openCode } = open();
  openCode();
  paste(root.querySelector('.ui-online__code-input'), 'BCDFG');
  ui.handleIntents(['back', { deviceId: 'kb:wasd', intent: 'confirm' }]);
  key(root.querySelector('.ui-online__code-input'), { key: 'Enter', code: 'Enter' });
  assert.deepEqual(commands.map((command) => command.room), ['BCDFG']);
  ui.dispose();
});

test('a short stall neither closes the leave question nor moves the focus', () => {
  const { ui, root } = open();
  const net = (phase) => ui.setModel({
    net: { phase, delayTicks: 3, rttMs: 85, stalledTicks: phase === 'stalled' ? 3 : 0, waitingFor: [], roomCode: 'BCDFG' },
  });
  const focused = () => root.querySelectorAll('.ui-item--focused').map((item) => item.textContent).join();
  net('playing');
  ui.handleIntents(['down']);
  net('stalled');
  assert.match(focused(), /Leave room/);
  ui.handleIntents(['back', 'down']);
  net('playing');
  net('stalled');
  assert.ok(visibleText(root).includes('Leave the room?'));
  assert.match(focused(), /Leave/);
  net('desync');
  assert.ok(visibleText(root).includes('no longer agree'));
  ui.dispose();
});
