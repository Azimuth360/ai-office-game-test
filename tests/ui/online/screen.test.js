import test from 'node:test';
import assert from 'node:assert/strict';

import { createUI } from '../../../src/ui/index.js';
import { validate } from '../../../src/contracts/types.js';
import { createFakeDom } from '../helpers/fake-dom.js';
import {
  itemByLabel, makeLobby, screenRoot, validateCommands, visibleText,
} from '../helpers/fixtures.js';
import { SECURE_WS_ERROR, reasonMessage } from '../../../src/ui/online/messages.js';

const DEFAULT_RELAY = 'ws://localhost:8787';

function netFixture(over = {}) {
  return {
    phase: 'lobby', delayTicks: 3, rttMs: 85, stalledTicks: 0, waitingFor: [],
    roomCode: 'BCDFG', peer: 0, ...over,
  };
}

function lobbyFixture(overrides = {}, over = {}) {
  return makeLobby({
    0: { kind: 'human', charId: 'tuggs', deviceId: 'peer:0:0', ready: true },
    1: { kind: 'human', charId: 'pipla', deviceId: 'peer:1:1', ready: true },
    2: { kind: 'bot', charId: 'mox', deviceId: null, ready: true },
    3: { kind: 'off', charId: 'dob', deviceId: null },
    ...overrides,
  }, { roomCode: 'BCDFG', ...over });
}

function openOnline(options = {}) {
  const dom = createFakeDom();
  if (options.location) {
    dom.root.ownerDocument.defaultView = { location: options.location };
  }
  const commands = [];
  const ui = createUI({ root: dom.root, onCommand: (c) => commands.push(c) });
  ui.showScreen('online');
  const onlineRoot = screenRoot(dom.root, 'ui-online');
  return { ...dom, ui, commands, onlineRoot };
}

function press(ui, intents, times = 1) {
  for (let i = 0; i < times; i += 1) ui.handleIntents(intents);
}

function clickLabel(root, label) {
  const item = itemByLabel(root, label);
  assert.ok(item, `missing menu item ${label}`);
  item.click();
  return item;
}

function fireKey(node, props = {}) {
  const event = {
    type: 'keydown',
    key: props.key ?? '',
    code: props.code ?? '',
    repeat: props.repeat === true,
    bubbles: true,
    defaultPrevented: false,
    propagationStopped: false,
    preventDefault() { this.defaultPrevented = true; },
    stopPropagation() { this.propagationStopped = true; },
  };
  node.dispatchEvent(event);
  return event;
}

function typeInto(input, text) {
  input.value = text;
  input.dispatchEvent({ type: 'input', bubbles: true });
}

function cellsOf(root) {
  return root.querySelectorAll('.ui-online__cell').map((cell) => cell.textContent);
}

function focusedLabel(root) {
  const focused = root.querySelectorAll('.ui-item--focused')[0] ?? null;
  return focused ? focused.querySelector('.ui-item__label').textContent : null;
}

function assertOnlineCommand(command, relay, room) {
  assert.equal(command.type, 'online');
  assert.equal(command.relay, relay);
  assert.equal(command.room, room);
  assert.deepEqual(validate('UICommand', command), []);
}

function openCodeByClick(ui, onlineRoot) {
  clickLabel(onlineRoot, 'Join with a code');
}

test('start view has the four items in order, a real limited relay input and exact commands', () => {
  const { ui, commands, onlineRoot, document: doc } = openOnline();
  const labels = onlineRoot.querySelectorAll('.ui-item__label').map((n) => n.textContent);
  assert.deepEqual(labels, ['Create room', 'Join with a code', 'Relay address', 'Back']);
  assert.equal(focusedLabel(onlineRoot), 'Create room');
  assert.equal(onlineRoot.querySelector('.ui-heading').textContent, 'Online');
  const input = onlineRoot.querySelector('input');
  assert.ok(input);
  assert.equal(input.value, DEFAULT_RELAY);
  assert.equal(input.getAttribute('maxlength'), '200');

  input.value = `  ws://relay.test:9000  `;
  input.dispatchEvent({ type: 'input', bubbles: true });
  clickLabel(onlineRoot, 'Create room');
  assert.equal(commands.length, 1);
  assertOnlineCommand(commands[0], 'ws://relay.test:9000', null);

  // The address survives a leave and a retry.
  ui.setModel({ net: netFixture({ phase: 'connecting' }) });
  assert.ok(visibleText(onlineRoot).includes('Connecting...'));
  clickLabel(onlineRoot, 'Cancel');
  assert.equal(commands.at(-1).type, 'online');
  assert.equal(commands.at(-1).relay, null);
  assert.equal(commands.at(-1).room, null);
  assert.ok(visibleText(onlineRoot).includes('Create room'));
  assert.equal(onlineRoot.querySelector('input').value, '  ws://relay.test:9000  ');

  const long = 'x'.repeat(260);
  input.value = long;
  input.dispatchEvent({ type: 'input', bubbles: true });
  assert.equal(input.value.length, 200);
  assert.deepEqual(validateCommands(commands), []);
  assert.ok(doc.createdCount > 0);
  ui.dispose();
});

test('relay errors disable Create and Join with the hint, and the https page refuses ws://', () => {
  const { ui, commands, onlineRoot } = openOnline();
  const input = onlineRoot.querySelector('input');
  input.value = 'http://localhost:8787';
  input.dispatchEvent({ type: 'input', bubbles: true });
  assert.ok(itemByLabel(onlineRoot, 'Create room').classList.contains('ui-item--disabled'));
  assert.ok(itemByLabel(onlineRoot, 'Join with a code').classList.contains('ui-item--disabled'));
  const hint = itemByLabel(onlineRoot, 'Create room').querySelector('.ui-item__hint');
  assert.equal(hint.textContent, 'The address must start with ws:// or wss://');
  assert.equal(hint.hidden, false);
  itemByLabel(onlineRoot, 'Create room').click();
  assert.equal(commands.length, 0);

  input.value = 'ws://';
  input.dispatchEvent({ type: 'input', bubbles: true });
  assert.ok(itemByLabel(onlineRoot, 'Create room').classList.contains('ui-item--disabled'));

  input.value = 'ws://user:pass@relay.test';
  input.dispatchEvent({ type: 'input', bubbles: true });
  assert.ok(itemByLabel(onlineRoot, 'Create room').classList.contains('ui-item--disabled'));
  ui.dispose();

  const secure = openOnline({ location: { protocol: 'https:', hostname: 'play.test' } });
  const secureInput = secure.onlineRoot.querySelector('input');
  assert.equal(secureInput.value, 'wss://play.test');
  secureInput.value = 'ws://play.test';
  secureInput.dispatchEvent({ type: 'input', bubbles: true });
  assert.equal(
    itemByLabel(secure.onlineRoot, 'Create room').querySelector('.ui-item__hint').textContent,
    SECURE_WS_ERROR,
  );
  assert.ok(itemByLabel(secure.onlineRoot, 'Create room').classList.contains('ui-item--disabled'));
  assert.ok(itemByLabel(secure.onlineRoot, 'Join with a code').classList.contains('ui-item--disabled'));
  secureInput.value = 'wss://play.test:9443';
  secureInput.dispatchEvent({ type: 'input', bubbles: true });
  assert.equal(itemByLabel(secure.onlineRoot, 'Create room').classList.contains('ui-item--disabled'), false);
  clickLabel(secure.onlineRoot, 'Create room');
  assertOnlineCommand(secure.commands[0], 'wss://play.test:9443', null);
  secure.ui.dispose();

  const http = openOnline({ location: { protocol: 'http:', hostname: 'home.test' } });
  assert.equal(http.onlineRoot.querySelector('input').value, 'ws://home.test:8787');
  http.ui.dispose();
});

test('D-pad alone fills all five cells with wrapping and joins from the last cell', () => {
  const { ui, commands, onlineRoot, document: doc } = openOnline();
  openCodeByClick(ui, onlineRoot);
  const codeInput = onlineRoot.querySelector('.ui-online__code-input');
  assert.equal(doc.activeElement, codeInput, 'a click focuses the code field');
  assert.deepEqual(cellsOf(onlineRoot), ['', '', '', '', '']);

  // Cell 0: empty wraps to the last and first letters.
  press(ui, ['up']);
  assert.deepEqual(cellsOf(onlineRoot), ['9', '', '', '', '']);
  press(ui, ['up']);
  assert.deepEqual(cellsOf(onlineRoot), ['8', '', '', '', '']);
  press(ui, ['down']);
  press(ui, ['down']);
  assert.deepEqual(cellsOf(onlineRoot), ['B', '', '', '', '']);

  // Move right to cell 1, then back left and right again.
  press(ui, ['confirm']);
  press(ui, ['right']);
  press(ui, ['left']);
  press(ui, ['down']);
  press(ui, ['down']);
  assert.deepEqual(cellsOf(onlineRoot), ['B', 'C', '', '', '']);

  // Fill the remaining cells using confirm and both letter directions.
  press(ui, ['confirm']);
  press(ui, ['up']);
  assert.deepEqual(cellsOf(onlineRoot), ['B', 'C', '9', '', '']);
  press(ui, ['down'], 3); // 9 -> B -> C -> D
  press(ui, ['confirm']);
  press(ui, ['up']);
  press(ui, ['down'], 4); // 9 -> B -> C -> D -> F
  press(ui, ['confirm']);
  press(ui, ['up']);
  press(ui, ['down'], 5); // 9 -> B -> C -> D -> F -> G
  assert.deepEqual(cellsOf(onlineRoot), ['B', 'C', 'D', 'F', 'G']);
  assert.equal(commands.length, 0);

  press(ui, ['confirm']);
  assert.equal(commands.length, 1);
  assertOnlineCommand(commands[0], DEFAULT_RELAY, 'BCDFG');
  assert.deepEqual(validateCommands(commands), []);
  ui.dispose();
});

test('an incomplete code never emits and says Enter all five characters', () => {
  const { ui, commands, onlineRoot } = openOnline();
  openCodeByClick(ui, onlineRoot);
  press(ui, ['confirm']);
  press(ui, ['confirm']);
  press(ui, ['confirm']);
  press(ui, ['confirm']);
  press(ui, ['confirm']);
  assert.equal(commands.length, 0);
  const notice = onlineRoot.querySelector('.ui-online__notice');
  assert.equal(notice.hidden, false);
  assert.equal(notice.textContent, 'Enter all five characters');
  assert.ok(visibleText(onlineRoot).includes('Enter all five characters'));

  // Four cells filled are still incomplete.
  press(ui, ['back']);
  openCodeByClick(ui, onlineRoot);
  const input = onlineRoot.querySelector('.ui-online__code-input');
  typeInto(input, 'BCDF');
  fireKey(input, { key: 'Enter', code: 'Enter' });
  assert.equal(commands.length, 0);
  assert.ok(visibleText(onlineRoot).includes('Enter all five characters'));
  ui.dispose();
});

test('typing and pasting filter to upper-case room-code characters', () => {
  const { ui, commands, onlineRoot } = openOnline();
  openCodeByClick(ui, onlineRoot);
  const input = onlineRoot.querySelector('.ui-online__code-input');

  typeInto(input, 'bc-dfg');
  assert.equal(input.value, 'BCDFG');
  assert.deepEqual(cellsOf(onlineRoot), ['B', 'C', 'D', 'F', 'G']);
  fireKey(input, { key: 'Enter', code: 'Enter' });
  assert.equal(commands.length, 1);
  assertOnlineCommand(commands[0], DEFAULT_RELAY, 'BCDFG');

  // Reopen keeps the code; typing junk replaces it with nothing.
  press(ui, ['back']);
  openCodeByClick(ui, onlineRoot);
  assert.deepEqual(cellsOf(onlineRoot), ['B', 'C', 'D', 'F', 'G']);
  typeInto(input, 'A0IOU');
  assert.equal(input.value, '');
  assert.deepEqual(cellsOf(onlineRoot), ['', '', '', '', '']);

  // Typing keydowns also filter spaces and dashes.
  fireKey(input, { key: 'b' });
  fireKey(input, { key: 'C' });
  fireKey(input, { key: '-' });
  fireKey(input, { key: ' ' });
  fireKey(input, { key: 'D' });
  fireKey(input, { key: 'f' });
  fireKey(input, { key: 'G' });
  assert.deepEqual(cellsOf(onlineRoot), ['B', 'C', 'D', 'F', 'G']);

  // A pasted event is filtered too.
  typeInto(input, '');
  input.dispatchEvent({
    type: 'paste',
    bubbles: true,
    clipboardData: { getData: (kind) => (kind === 'text/plain' ? 'bc-dfg' : '') },
    preventDefault() {},
    stopPropagation() {},
  });
  assert.deepEqual(cellsOf(onlineRoot), ['B', 'C', 'D', 'F', 'G']);
  ui.dispose();
});

test('Enter joins once, repeat and the opening key are ignored, Escape leaves the field', () => {
  const { ui, commands, onlineRoot, document: doc } = openOnline();
  // Open with keyboard right after focusing Join with a code.
  press(ui, ['down']);
  ui.handleIntents([{ deviceId: 'kb:right', intent: 'confirm' }]);
  const input = onlineRoot.querySelector('.ui-online__code-input');
  assert.equal(doc.activeElement, input, 'keyboard focus goes to the code field');

  // The key that opened the view does not count as typing or joining.
  fireKey(input, { key: 'Enter', code: 'Enter' });
  assert.equal(commands.length, 0);
  assert.equal(onlineRoot.querySelector('.ui-online__notice').hidden, true);

  typeInto(input, 'BCDFG');
  fireKey(input, { key: 'Enter', code: 'Enter', repeat: true });
  assert.equal(commands.length, 0);
  fireKey(input, { key: 'Enter', code: 'Enter' });
  assert.equal(commands.length, 1);
  assertOnlineCommand(commands[0], DEFAULT_RELAY, 'BCDFG');

  // Escape blurs the field and does not leave the screen.
  fireKey(input, { key: 'Escape', code: 'Escape' });
  assert.notEqual(doc.activeElement, input);
  assert.equal(ui.getScreen(), 'online');
  assert.deepEqual(cellsOf(onlineRoot), ['B', 'C', 'D', 'F', 'G']);

  // Guarded focus and blur never throw when the fake DOM lacks them.
  const { ui: ui2, onlineRoot: root2, document: doc2 } = openOnline();
  const rawInput = doc2.createdNodes.find((node) => node.classList.contains('ui-online__code-input'));
  rawInput.focus = undefined;
  rawInput.blur = undefined;
  clickLabel(root2, 'Join with a code');
  assert.equal(ui2.getScreen(), 'online');
  fireKey(rawInput, { key: 'Escape', code: 'Escape' });
  assert.ok(cellsOf(root2).length === 5);
  ui2.dispose();
  ui.dispose();
});

test('a gamepad opens code entry without focusing the field', () => {
  const { ui, onlineRoot, document: doc } = openOnline();
  press(ui, ['down']);
  ui.handleIntents([{ deviceId: 'pad:0', intent: 'confirm' }]);
  const input = onlineRoot.querySelector('.ui-online__code-input');
  assert.ok(input);
  assert.notEqual(doc.activeElement, input);
  assert.equal(doc.activeElement, null);
  ui.dispose();
});

test('room view shows separate code letters, four seat lines, quality and delay', () => {
  const { ui, onlineRoot } = openOnline();
  ui.setModel({
    net: netFixture({ peer: 0, roomCode: 'BCDFG', rttMs: 85, delayTicks: 3 }),
    lobby: lobbyFixture(),
  });
  assert.equal(onlineRoot.querySelector('.ui-online__room-code').getAttribute('aria-label'),
    'Room code B C D F G');
  const letters = onlineRoot.querySelectorAll('.ui-online__code-letter').map((n) => n.textContent);
  assert.deepEqual(letters, ['B', 'C', 'D', 'F', 'G']);
  const seats = onlineRoot.querySelectorAll('.ui-online__seat').map((n) => n.textContent);
  assert.deepEqual(seats, ['P1 Tuggs, this computer', 'P2 Pipla, online, ready', 'Bot', 'Empty']);
  assert.equal(onlineRoot.querySelector('.ui-online__quality').textContent, 'Good, 85 ms');
  assert.equal(onlineRoot.querySelector('.ui-online__delay').textContent,
    'Input delay 3 ticks (50 ms)');
  assert.equal(focusedLabel(onlineRoot), 'Go to lobby');
  assert.ok(itemByLabel(onlineRoot, 'Go to lobby'));
  assert.ok(itemByLabel(onlineRoot, 'Leave room'));

  clickLabel(onlineRoot, 'Go to lobby');
  assert.equal(ui.getScreen(), 'lobby');
  ui.dispose();
});

test('missing peer and missing lobby fall back safely without printing undefined', () => {
  const { ui, onlineRoot } = openOnline();
  ui.setModel({ net: netFixture({ peer: undefined, roomCode: 'BCDFG' }), lobby: lobbyFixture() });
  const seats = onlineRoot.querySelectorAll('.ui-online__seat').map((n) => n.textContent);
  assert.deepEqual(seats, ['Tuggs, ready', 'Pipla, ready', 'Bot', 'Empty']);
  assert.equal(visibleText(onlineRoot).includes('undefined'), false);
  assert.equal(visibleText(onlineRoot).includes('this computer'), false);
  assert.equal(visibleText(onlineRoot).includes('online'), false);

  ui.setModel({ net: netFixture({ peer: 0 }), lobby: null });
  const emptySeats = onlineRoot.querySelectorAll('.ui-online__seat').map((n) => n.textContent);
  assert.deepEqual(emptySeats, ['Empty', 'Empty', 'Empty', 'Empty']);
  assert.equal(visibleText(onlineRoot).includes('undefined'), false);

  ui.setModel({ net: netFixture({ peer: null, rttMs: undefined, delayTicks: undefined }) });
  assert.equal(visibleText(onlineRoot).includes('undefined'), false);
  ui.dispose();
});

test('room leave asks Leave the room with Stay focused, host warning and a working Leave', () => {
  const { ui, commands, onlineRoot } = openOnline();
  ui.setModel({ net: netFixture({ peer: 0 }), lobby: lobbyFixture() });
  press(ui, ['back']);
  assert.ok(visibleText(onlineRoot).includes('Leave the room?'));
  assert.equal(focusedLabel(onlineRoot), 'Stay');
  assert.ok(visibleText(onlineRoot).includes('Everyone else will be sent out'));
  assert.equal(commands.length, 0);

  clickLabel(onlineRoot, 'Stay');
  assert.equal(visibleText(onlineRoot).includes('Leave the room?'), false);
  assert.ok(visibleText(onlineRoot).includes('Go to lobby'));
  assert.equal(commands.length, 0);

  clickLabel(onlineRoot, 'Leave room');
  assert.ok(visibleText(onlineRoot).includes('Leave the room?'));
  clickLabel(onlineRoot, 'Leave');
  assert.equal(commands.length, 1);
  assertOnlineCommand(commands[0], null, null);
  assert.ok(visibleText(onlineRoot).includes('Create room'));

  // A non-host sees no extra warning.
  const other = openOnline();
  other.ui.setModel({ net: netFixture({ peer: 1 }), lobby: lobbyFixture() });
  other.ui.handleIntents(['back']);
  assert.equal(visibleText(other.onlineRoot).includes('Everyone else will be sent out'), false);
  other.ui.dispose();
  ui.dispose();
});

test('match phases show Match running and ask before leaving', () => {
  const { ui, commands, onlineRoot } = openOnline();
  ui.setModel({ net: netFixture({ phase: 'playing' }) });
  assert.ok(visibleText(onlineRoot).includes('Match running'));
  assert.equal(focusedLabel(onlineRoot), 'Return to match');
  assert.ok(itemByLabel(onlineRoot, 'Return to match'));
  assert.ok(itemByLabel(onlineRoot, 'Leave room'));

  clickLabel(onlineRoot, 'Return to match');
  assert.equal(ui.getScreen(), 'hud');
  ui.showScreen('online');
  ui.setModel({ net: netFixture({ phase: 'stalled', stalledTicks: 100 }) });
  assert.ok(visibleText(onlineRoot).includes('Match running'));
  assert.equal(focusedLabel(onlineRoot), 'Return to match');
  press(ui, ['back']);
  assert.ok(visibleText(onlineRoot).includes('Leave the room?'));
  clickLabel(onlineRoot, 'Leave');
  assertOnlineCommand(commands.at(-1), null, null);
  assert.ok(visibleText(onlineRoot).includes('Create room'));
  ui.dispose();
});

test('desync shows the sentence, leaves without a question and Main menu leaves then titles', () => {
  const { ui, commands, onlineRoot } = openOnline();
  ui.setModel({ net: netFixture({ phase: 'playing' }) });
  ui.setModel({ net: netFixture({ phase: 'desync' }) });
  assert.ok(visibleText(onlineRoot).includes(
    'The computers no longer agree on the match. It cannot go on.',
  ));
  assert.equal(focusedLabel(onlineRoot), 'Leave room');
  assert.equal(visibleText(onlineRoot).includes('Leave the room?'), false);
  clickLabel(onlineRoot, 'Leave room');
  assertOnlineCommand(commands.at(-1), null, null);
  assert.equal(commands.length, 1);
  assert.ok(visibleText(onlineRoot).includes('Create room'));
  ui.dispose();

  const second = openOnline();
  second.ui.setModel({ net: netFixture({ phase: 'desync' }) });
  clickLabel(second.onlineRoot, 'Main menu');
  assertOnlineCommand(second.commands.at(-1), null, null);
  assert.equal(second.ui.getScreen(), 'title');
  assert.deepEqual(validateCommands(second.commands), []);
  second.ui.dispose();
});

test('every closed reason is shown in plain words; unknown and missing use the lost text', () => {
  const reasons = [
    'no room', 'full', 'started', 'wait', 'version', 'busy', 'seats',
    'too fast', 'bad message', 'not allowed', 'host left', 'left',
  ];
  for (const reason of reasons) {
    const { ui, onlineRoot } = openOnline();
    ui.setModel({ net: netFixture({ phase: 'closed', reason }) });
    const text = onlineRoot.querySelector('.ui-online__reason').textContent;
    assert.equal(text, reasonMessage(reason));
    assert.equal(focusedLabel(onlineRoot), 'Try again');
    assert.ok(itemByLabel(onlineRoot, 'Try again'));
    assert.ok(itemByLabel(onlineRoot, 'Main menu'));
    ui.dispose();
  }
  for (const reason of ['mystery', '', undefined]) {
    const { ui, onlineRoot } = openOnline();
    const net = netFixture({ phase: 'closed' });
    if (reason !== undefined) net.reason = reason;
    ui.setModel({ net });
    assert.equal(onlineRoot.querySelector('.ui-online__reason').textContent,
      'The connection was lost');
    assert.equal(visibleText(onlineRoot).includes('undefined'), false);
    if (reason === 'mystery') assert.equal(visibleText(onlineRoot).includes('mystery'), false);
    ui.dispose();
  }
});

test('Try again returns to start keeping the address and code, and Main menu leaves', () => {
  const { ui, commands, onlineRoot } = openOnline();
  const input = onlineRoot.querySelector('.ui-online__relay');
  typeInto(input, 'ws://relay.test:9000');
  clickLabel(onlineRoot, 'Join with a code');
  const codeInput = onlineRoot.querySelector('.ui-online__code-input');
  typeInto(codeInput, 'bc-dfg');
  fireKey(codeInput, { key: 'Enter', code: 'Enter' });
  assertOnlineCommand(commands.at(-1), 'ws://relay.test:9000', 'BCDFG');

  ui.setModel({ net: netFixture({ phase: 'closed', reason: 'full' }) });
  clickLabel(onlineRoot, 'Try again');
  assert.ok(visibleText(onlineRoot).includes('Create room'));
  assert.equal(onlineRoot.querySelector('.ui-online__relay').value, 'ws://relay.test:9000');
  const before = commands.length;
  clickLabel(onlineRoot, 'Join with a code');
  assert.deepEqual(cellsOf(onlineRoot), ['B', 'C', 'D', 'F', 'G']);
  assert.equal(commands.length, before, 'Try again emits nothing');

  // Main menu from closed leaves and goes to title.
  const second = openOnline();
  second.ui.setModel({ net: netFixture({ phase: 'closed', reason: 'full' }) });
  clickLabel(second.onlineRoot, 'Main menu');
  assertOnlineCommand(second.commands.at(-1), null, null);
  assert.equal(second.ui.getScreen(), 'title');
  second.ui.dispose();
  ui.dispose();
});

test('all seven NetPhase values have a visible screen and a way out by intents alone', () => {
  const cases = [
    {
      phase: 'local', net: null, text: 'Create room',
      act(ui) { ui.handleIntents(['back']); },
      check(ui, commands) {
        assert.equal(ui.getScreen(), 'title');
        assert.equal(commands.length, 0);
      },
    },
    {
      phase: 'connecting', net: netFixture({ phase: 'connecting' }), text: 'Connecting...',
      act(ui) { ui.handleIntents(['confirm']); },
      check(ui, commands) {
        assertOnlineCommand(commands.at(-1), null, null);
        assert.equal(commands.length, 1);
      },
    },
    {
      phase: 'lobby', net: netFixture({ phase: 'lobby' }), text: 'Go to lobby',
      act(ui) {
        ui.handleIntents(['back']);
        ui.handleIntents(['down']);
        ui.handleIntents(['confirm']);
      },
      check(ui, commands) {
        assertOnlineCommand(commands.at(-1), null, null);
        assert.equal(commands.length, 1);
      },
    },
    {
      phase: 'playing', net: netFixture({ phase: 'playing' }), text: 'Match running',
      act(ui) {
        ui.handleIntents(['back']);
        ui.handleIntents(['down']);
        ui.handleIntents(['confirm']);
      },
      check(ui, commands) {
        assertOnlineCommand(commands.at(-1), null, null);
      },
    },
    {
      phase: 'stalled',
      net: netFixture({ phase: 'stalled', stalledTicks: 300, waitingFor: [1] }), text: 'Match running',
      act(ui) {
        ui.handleIntents(['back']);
        ui.handleIntents(['down']);
        ui.handleIntents(['confirm']);
      },
      check(ui, commands) {
        assertOnlineCommand(commands.at(-1), null, null);
      },
    },
    {
      phase: 'desync', net: netFixture({ phase: 'desync' }), text: 'The computers no longer agree',
      act(ui) { ui.handleIntents(['confirm']); },
      check(ui, commands) {
        assertOnlineCommand(commands.at(-1), null, null);
      },
    },
    {
      phase: 'closed', net: netFixture({ phase: 'closed', reason: 'host left' }),
      text: 'The host has left',
      act(ui) { ui.handleIntents(['confirm']); },
      check(ui, commands, onlineRoot) {
        assert.equal(commands.length, 0);
        assert.ok(visibleText(onlineRoot).includes('Create room'));
      },
    },
  ];
  for (const entry of cases) {
    const { ui, commands, onlineRoot } = openOnline();
    ui.setModel({ net: entry.net, lobby: lobbyFixture() });
    assert.ok(visibleText(onlineRoot).includes(entry.text), `${entry.phase} text`);
    entry.act(ui);
    entry.check(ui, commands, onlineRoot);
    assert.deepEqual(validateCommands(commands), [], `${entry.phase} commands valid`);
    ui.dispose();
  }
});

test('same-phase updates keep focus, typed letters and node count; phase changes reset focus', () => {
  const { ui, onlineRoot, document: doc } = openOnline();
  ui.setModel({ net: netFixture({ phase: 'lobby' }), lobby: lobbyFixture() });
  press(ui, ['down']);
  assert.equal(focusedLabel(onlineRoot), 'Leave room');
  const created = doc.createdCount;
  ui.setModel({ net: netFixture({ phase: 'lobby', rttMs: 90 }), lobby: lobbyFixture() });
  assert.equal(doc.createdCount, created);
  assert.equal(focusedLabel(onlineRoot), 'Leave room');
  assert.equal(onlineRoot.querySelector('.ui-online__quality').textContent, 'Good, 90 ms');

  // Phase change moves focus to the first item.
  ui.setModel({ net: netFixture({ phase: 'playing', rttMs: 90 }) });
  assert.equal(focusedLabel(onlineRoot), 'Return to match');
  assert.equal(doc.createdCount, created);

  // Code entry keeps its letters and focus across same-phase refreshes.
  const local = openOnline();
  openCodeByClick(local.ui, local.onlineRoot);
  const input = local.onlineRoot.querySelector('.ui-online__code-input');
  typeInto(input, 'bcdfg');
  fireKey(input, { key: 'Escape', code: 'Escape' });
  input.focus();
  const before = local.document.createdCount;
  local.ui.setModel({ net: null });
  local.ui.setModel({ net: { phase: 'local' } });
  assert.deepEqual(cellsOf(local.onlineRoot), ['B', 'C', 'D', 'F', 'G']);
  assert.equal(input.value, 'BCDFG');
  assert.equal(local.document.createdCount, before);
  assert.equal(local.document.activeElement, input);
  local.ui.dispose();
  ui.dispose();
});

test('after a leave the start view stays until the net status changes', () => {
  const { ui, commands, onlineRoot } = openOnline();
  const lobbyNet = netFixture({ phase: 'lobby', peer: 1 });
  ui.setModel({ net: lobbyNet, lobby: lobbyFixture() });
  clickLabel(onlineRoot, 'Leave room');
  clickLabel(onlineRoot, 'Leave');
  assertOnlineCommand(commands.at(-1), null, null);
  assert.ok(visibleText(onlineRoot).includes('Create room'));

  // Repeating the same status keeps the start view and does not emit again.
  ui.setModel({ net: { ...lobbyNet }, lobby: lobbyFixture() });
  assert.ok(visibleText(onlineRoot).includes('Create room'));
  assert.equal(commands.length, 1);

  // A changed status is followed again.
  ui.setModel({ net: netFixture({ phase: 'connecting' }) });
  assert.ok(visibleText(onlineRoot).includes('Connecting...'));
  assert.equal(commands.length, 1);
  ui.dispose();
});
