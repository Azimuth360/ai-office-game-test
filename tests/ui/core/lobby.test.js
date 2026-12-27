import test from 'node:test';
import assert from 'node:assert/strict';

import { createUI } from '../../../src/ui/index.js';
import { startDisabledReason } from '../../../src/ui/lobby/index.js';
import { CHARACTER_NAMES, deepFreeze } from '../../../src/contracts/constants.js';
import { validate } from '../../../src/contracts/types.js';
import { createFakeDom } from '../helpers/fake-dom.js';
import {
  checkedConfig, itemByLabel, itemByLabelStartingWith, itemLabel, itemsIn,
  makeLobby, screenRoot, validateCommands, visibleText,
} from '../helpers/fixtures.js';

function press(ui, intents, times = 1) {
  for (let i = 0; i < times; i += 1) ui.handleIntents(intents);
}

function openLobby(ui, model) {
  if (model) ui.setModel(model);
  // showScreen('lobby') re-enters the screen and resets focus to the first row.
  ui.showScreen('lobby');
}

test('lobby shows four seat lines with seat number, character, device and ready', () => {
  const { root } = createFakeDom();
  const ui = createUI({ root });
  const lobby = makeLobby({
    0: { kind: 'human', deviceId: 'kbd', charId: 'tuggs', ready: true },
    1: { kind: 'bot', deviceId: null, charId: 'pipla', ready: true },
    2: { kind: 'off', deviceId: null, charId: 'mox', ready: false },
    3: { kind: 'off', deviceId: null, charId: 'dob', ready: false },
  });
  openLobby(ui, { lobby, devices: ['kbd'] });
  const lobbyRoot = screenRoot(root, 'ui-lobby');
  const seatItems = itemsIn(lobbyRoot).filter((item) => itemLabel(item).startsWith('Seat '));
  assert.equal(seatItems.length, 4);
  assert.match(itemLabel(seatItems[0]), /Seat 1/);
  assert.ok(itemLabel(seatItems[0]).includes(CHARACTER_NAMES.tuggs));
  assert.ok(itemLabel(seatItems[0]).includes('kbd'));
  assert.ok(itemLabel(seatItems[0]).includes('Ready'));
  assert.match(itemLabel(seatItems[1]), /Seat 2/);
  assert.ok(itemLabel(seatItems[1]).includes(CHARACTER_NAMES.pipla));
  assert.ok(itemLabel(seatItems[1]).includes('Bot'));
  assert.ok(itemLabel(seatItems[1]).includes('Ready'));
  assert.match(itemLabel(seatItems[2]), /Seat 3/);
  assert.ok(itemLabel(seatItems[2]).includes('Open'));
  assert.ok(itemLabel(seatItems[2]).includes('Not ready'));
  assert.match(itemLabel(seatItems[3]), /Seat 4/);
  ui.dispose();
});

test('confirm from an unseated device emits a join action with value deviceId', () => {
  const { root } = createFakeDom();
  const commands = [];
  const ui = createUI({ root, onCommand: (command) => commands.push(command) });
  const lobby = makeLobby({
    0: { kind: 'human', deviceId: 'kbd', ready: true },
  });
  openLobby(ui, { lobby, devices: ['kbd'] });

  // On the first row.
  ui.handleIntents([{ deviceId: 'pad-1', intent: 'confirm' }]);
  let command = commands.at(-1);
  assert.equal(command.type, 'lobby');
  assert.deepEqual(command.lobby, { type: 'join', seat: null, value: 'pad-1' });
  assert.equal(validate('UICommand', command).length, 0);
  assert.equal(validate('LobbyAction', command.lobby).length, 0);

  // From any other row too (confirm from a device without a seat joins).
  press(ui, ['down'], 4);
  ui.handleIntents([{ deviceId: 'pad-2', intent: 'confirm' }]);
  command = commands.at(-1);
  assert.deepEqual(command.lobby, { type: 'join', seat: null, value: 'pad-2' });
  assert.equal(validate('LobbyAction', command.lobby).length, 0);

  // No join command for left/right on a value row from an unseated device.
  ui.handleIntents([{ deviceId: 'pad-2', intent: 'right' }]);
  assert.equal(commands.at(-1).lobby.type, 'setArena');
  ui.dispose();
});

test('confirm from a seated device on its Ready row toggles setReady', () => {
  const { root } = createFakeDom();
  const commands = [];
  const ui = createUI({ root, onCommand: (command) => commands.push(command) });
  let lobby = makeLobby({
    0: { kind: 'human', deviceId: 'kbd', ready: false },
    1: { kind: 'human', deviceId: 'pad', ready: true },
  });
  openLobby(ui, { lobby, devices: ['kbd', 'pad'] });

  // Focus is on seat 1, held by kbd.
  ui.handleIntents([{ deviceId: 'kbd', intent: 'confirm' }]);
  let command = commands.at(-1);
  assert.deepEqual(command.lobby, { type: 'setReady', seat: 0, value: true });
  assert.equal(validate('UICommand', command).length, 0);
  assert.equal(validate('LobbyAction', command.lobby).length, 0);

  // The app applies the action through setModel; the UI waits for it.
  lobby = makeLobby({
    0: { kind: 'human', deviceId: 'kbd', ready: true },
    1: { kind: 'human', deviceId: 'pad', ready: true },
  });
  ui.setModel({ lobby });
  ui.handleIntents([{ deviceId: 'kbd', intent: 'confirm' }]);
  command = commands.at(-1);
  assert.deepEqual(command.lobby, { type: 'setReady', seat: 0, value: false });

  // Another device on this seat's row does not toggle it.
  const before = commands.length;
  ui.handleIntents([{ deviceId: 'pad', intent: 'confirm' }]);
  assert.equal(commands.length, before);
  ui.dispose();
});

test('each lobby setting row emits a valid LobbyAction and leaves a deep-frozen model unchanged', () => {
  const { root } = createFakeDom();
  const commands = [];
  const ui = createUI({ root, onCommand: (command) => commands.push(command) });
  const lobby = deepFreeze(makeLobby({
    0: { kind: 'human', deviceId: 'kbd', ready: true },
    1: { kind: 'bot', deviceId: null, charId: 'pipla', ready: true },
  }));
  const config = checkedConfig();
  const snapshot = JSON.stringify(lobby);

  const cases = [
    ['arena', 4, 'right', 'setArena', 'tidelock'],
    ['rounds', 5, 'right', 'setRounds', 4],
    ['chaos', 6, 'right', 'setChaos', 3],
    ['botFill', 7, 'right', 'setBotFill', false],
    ['difficulty', 8, 'right', 'setDifficulty', 'hard'],
  ];

  for (const [row, downs, intent, expectedType, expectedValue] of cases) {
    openLobby(ui, { lobby, startConfig: config, devices: ['kbd'] });
    press(ui, ['down'], downs);
    ui.handleIntents([intent]);
    const command = commands.at(-1);
    assert.equal(command.type, 'lobby', `${row} must emit a lobby command`);
    assert.equal(command.lobby.type, expectedType, `${row} action type`);
    assert.equal(command.lobby.seat, null, `${row} action seat`);
    assert.equal(command.lobby.value, expectedValue, `${row} action value`);
    assert.equal(validate('UICommand', command).length, 0);
    assert.equal(validate('LobbyAction', command.lobby).length, 0);
  }

  // Setup goes to the setup screen and Back returns.
  openLobby(ui, { lobby, startConfig: config, devices: ['kbd'] });
  press(ui, ['down'], 9);
  ui.handleIntents(['confirm']);
  assert.equal(ui.getScreen(), 'setup');
  ui.handleIntents(['back']);
  assert.equal(ui.getScreen(), 'lobby');

  // Start emits a valid UICommand carrying the valid MatchConfig and opens the HUD.
  press(ui, ['down'], 10);
  ui.handleIntents(['confirm']);
  assert.equal(ui.getScreen(), 'hud');
  const start = commands.at(-1);
  assert.equal(start.type, 'start');
  assert.deepEqual(start.config, config);
  assert.deepEqual(validate('MatchConfig', start.config), []);
  assert.equal(validate('UICommand', start).length, 0);

  // The UI never touched the lobby object it was handed.
  assert.equal(JSON.stringify(lobby), snapshot);
  assert.ok(Object.isFrozen(lobby));
  assert.ok(Object.isFrozen(lobby.seats[0]));
  assert.deepEqual(validateCommands(commands), []);
  ui.dispose();
});

test('Start is disabled while startConfig is null and explains why', () => {
  const { root } = createFakeDom();
  const commands = [];
  const ui = createUI({ root, onCommand: (command) => commands.push(command) });

  // Nobody has joined.
  openLobby(ui, { lobby: makeLobby({}), startConfig: null, devices: [] });
  let lobbyRoot = screenRoot(root, 'ui-lobby');
  let startItem = itemByLabel(lobbyRoot, 'Start');
  assert.ok(startItem.classList.contains('ui-item--disabled'));
  assert.equal(startItem.getAttribute('aria-disabled'), 'true');
  assert.match(visibleText(startItem), /Nobody/i);
  press(ui, ['down'], 10);
  ui.handleIntents(['confirm']);
  assert.equal(ui.getScreen(), 'lobby');
  assert.equal(commands.filter((command) => command.type === 'start').length, 0);
  startItem.click();
  assert.equal(commands.filter((command) => command.type === 'start').length, 0);

  // Humans exist but someone is not ready.
  openLobby(ui, {
    lobby: makeLobby({ 0: { kind: 'human', deviceId: 'kbd', ready: false } }),
    startConfig: null,
    devices: ['kbd'],
  });
  lobbyRoot = screenRoot(root, 'ui-lobby');
  startItem = itemByLabel(lobbyRoot, 'Start');
  assert.ok(startItem.classList.contains('ui-item--disabled'));
  assert.match(visibleText(startItem), /Not everyone is ready/i);
  press(ui, ['down'], 10);
  ui.handleIntents([{ deviceId: 'kbd', intent: 'confirm' }]);
  assert.equal(ui.getScreen(), 'lobby');
  assert.equal(commands.filter((command) => command.type === 'start').length, 0);

  // With a valid startConfig, Start is enabled and emits the config.
  const config = checkedConfig();
  openLobby(ui, {
    lobby: makeLobby({ 0: { kind: 'human', deviceId: 'kbd', ready: true } }),
    startConfig: config,
    devices: ['kbd'],
  });
  lobbyRoot = screenRoot(root, 'ui-lobby');
  startItem = itemByLabel(lobbyRoot, 'Start');
  assert.equal(startItem.classList.contains('ui-item--disabled'), false);
  assert.equal(startItem.getAttribute('aria-disabled'), 'false');
  press(ui, ['down'], 10);
  ui.handleIntents(['confirm']);
  assert.equal(ui.getScreen(), 'hud');
  const start = commands.at(-1);
  assert.equal(start.type, 'start');
  assert.deepEqual(start.config, config);
  ui.dispose();
});

test('clicking an empty seat row joins with the pointer device, and clicks drive rows', () => {
  const { root } = createFakeDom();
  const commands = [];
  const ui = createUI({ root, onCommand: (command) => commands.push(command) });
  const lobby = makeLobby({
    0: { kind: 'human', deviceId: 'kbd', ready: true },
  });
  openLobby(ui, { lobby, startConfig: null, devices: ['kbd', 'pad-free'] });
  const lobbyRoot = screenRoot(root, 'ui-lobby');

  // Clicking the empty fourth seat row joins as the first free reported device.
  const seat4 = itemByLabelStartingWith(lobbyRoot, 'Seat 4:');
  seat4.click();
  let command = commands.at(-1);
  assert.equal(command.type, 'lobby');
  assert.equal(command.lobby.type, 'join');
  assert.equal(command.lobby.value, 'pad-free');

  const arena = itemByLabel(lobbyRoot, 'Arena');
  arena.click();
  command = commands.at(-1);
  assert.equal(command.lobby.type, 'setArena');
  assert.equal(command.lobby.value, 'tidelock');

  const music = itemByLabel(lobbyRoot, 'Start');
  music.click();
  assert.equal(ui.getScreen(), 'lobby'); // startConfig is null, so click is a no-op

  assert.deepEqual(validateCommands(commands), []);
  for (const cmd of commands) {
    if (cmd.lobby) assert.equal(validate('LobbyAction', cmd.lobby).length, 0);
  }
  ui.dispose();
});

test('tapping a seat toggles human ready and prefers touch for joining an empty seat', () => {
  const { root } = createFakeDom();
  const commands = [];
  const ui = createUI({ root, onCommand: (command) => commands.push(command) });
  let lobby = makeLobby({
    0: { kind: 'human', deviceId: 'kbd', ready: false },
  });
  openLobby(ui, { lobby, startConfig: null, devices: ['kbd', 'pad-free', 'touch'] });
  const lobbyRoot = screenRoot(root, 'ui-lobby');

  itemByLabelStartingWith(lobbyRoot, 'Seat 1:').click();
  assert.deepEqual(commands.at(-1).lobby, { type: 'setReady', seat: 0, value: true });

  lobby = makeLobby({
    0: { kind: 'human', deviceId: 'kbd', ready: true },
  });
  ui.setModel({ lobby });
  itemByLabelStartingWith(lobbyRoot, 'Seat 1:').click();
  assert.deepEqual(commands.at(-1).lobby, { type: 'setReady', seat: 0, value: false });

  itemByLabelStartingWith(lobbyRoot, 'Seat 2:').click();
  assert.deepEqual(commands.at(-1).lobby, { type: 'join', seat: null, value: 'touch' });

  lobby = makeLobby({
    0: { kind: 'human', deviceId: 'kbd', ready: false },
    1: { kind: 'human', deviceId: 'touch', ready: true },
  });
  ui.setModel({ lobby });
  itemByLabelStartingWith(lobbyRoot, 'Seat 2:').click();
  assert.deepEqual(commands.at(-1).lobby, { type: 'setReady', seat: 1, value: false });

  itemByLabelStartingWith(lobbyRoot, 'Seat 3:').click();
  assert.deepEqual(commands.at(-1).lobby, { type: 'join', seat: null, value: 'pad-free' });
  assert.deepEqual(validateCommands(commands), []);
  ui.dispose();
});

test('startDisabledReason explains full co-op battle and one-sided teams but not campaign co-op', () => {
  const fullSeats = {};
  for (let i = 0; i < 4; i += 1) {
    fullSeats[i] = { kind: 'human', deviceId: `dev-${i}`, ready: true };
  }
  const coop = makeLobby(fullSeats, { mode: 'battle', teamMode: 'coop' });
  assert.equal(startDisabledReason(coop), 'Co-op battle needs a free seat for a bot');

  const teamsSeats = {};
  for (let i = 0; i < 4; i += 1) {
    teamsSeats[i] = { kind: 'human', deviceId: `dev-${i}`, ready: true, team: 0 };
  }
  const teams = makeLobby(teamsSeats, { mode: 'battle', teamMode: 'teams' });
  assert.equal(startDisabledReason(teams), 'Both teams need a player');

  const teamsNoBots = makeLobby({
    0: { kind: 'human', deviceId: 'dev-0', ready: true, team: 0 },
    1: { kind: 'human', deviceId: 'dev-1', ready: true, team: 0 },
  }, { mode: 'battle', teamMode: 'teams', botFill: false });
  assert.equal(startDisabledReason(teamsNoBots), 'Both teams need a player');

  const campaign = makeLobby(fullSeats, { mode: 'campaign', teamMode: 'coop', botFill: false });
  assert.notEqual(startDisabledReason(campaign), 'Co-op battle needs a free seat for a bot');
  assert.notEqual(startDisabledReason(campaign), 'Both teams need a player');

  const { root } = createFakeDom();
  const ui = createUI({ root });
  openLobby(ui, { lobby: coop, startConfig: null, devices: [] });
  let startItem = itemByLabel(screenRoot(root, 'ui-lobby'), 'Start');
  assert.match(visibleText(startItem), /Co-op battle needs a free seat for a bot/);
  ui.setModel({ lobby: teams, startConfig: null });
  startItem = itemByLabel(screenRoot(root, 'ui-lobby'), 'Start');
  assert.match(visibleText(startItem), /Both teams need a player/);
  ui.dispose();
});
