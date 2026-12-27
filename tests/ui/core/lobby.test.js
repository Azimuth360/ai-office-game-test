import test from 'node:test';
import assert from 'node:assert/strict';

import { createUI } from '../../../src/ui/index.js';
import { startDisabledReason } from '../../../src/ui/lobby/index.js';
import { CHARACTER_NAMES, deepFreeze } from '../../../src/contracts/constants.js';
import { validate } from '../../../src/contracts/types.js';
import { createFakeDom } from '../helpers/fake-dom.js';
import {
  checkedConfig, itemByLabel, itemLabel, itemsIn,
  makeLobby, screenRoot, validateCommands, visibleText,
} from '../helpers/fixtures.js';

function press(ui, intents, times = 1) {
  for (let i = 0; i < times; i += 1) ui.handleIntents(intents);
}

function pressDevice(ui, deviceId, intent, times = 1) {
  for (let i = 0; i < times; i += 1) {
    ui.handleIntents([{ deviceId, intent }]);
  }
}

function openLobby(ui, model) {
  if (model) ui.setModel(model);
  // showScreen('lobby') re-enters the screen and resets focus to the first row.
  ui.showScreen('lobby');
}

test('lobby shows four seat cards with seat number, character, device and ready', () => {
  const { root } = createFakeDom();
  const ui = createUI({ root });
  const lobby = makeLobby({
    0: { kind: 'human', deviceId: 'kb:left', charId: 'tuggs', ready: true },
    1: { kind: 'bot', deviceId: null, charId: 'pipla', ready: true },
    2: { kind: 'off', deviceId: null, charId: 'mox', ready: false },
    3: { kind: 'off', deviceId: null, charId: 'dob', ready: false },
  });
  openLobby(ui, { lobby, devices: ['kb:left'] });
  const lobbyRoot = screenRoot(root, 'ui-lobby');
  const cards = lobbyRoot.querySelectorAll('.ui-seat-card');
  assert.equal(cards.length, 4);
  assert.ok(lobbyRoot.querySelector('.ui-lobby__cards'));

  const first = visibleText(cards[0]);
  assert.match(first, /Seat 1/);
  assert.ok(first.includes(CHARACTER_NAMES.tuggs));
  assert.ok(first.includes('Keyboard left'));
  assert.ok(first.includes('Ready'));

  const second = visibleText(cards[1]);
  assert.match(second, /Seat 2/);
  assert.ok(second.includes(CHARACTER_NAMES.pipla));
  assert.ok(second.includes('Bot'));
  assert.ok(second.includes('Ready'));

  const third = visibleText(cards[2]);
  assert.match(third, /Seat 3/);
  assert.ok(third.includes('Open'));
  assert.ok(third.includes('Press a button to join'));

  assert.match(visibleText(cards[3]), /Seat 4/);
  ui.dispose();
});

test('confirm from an unseated device joins with deviceId; its other intents do nothing', () => {
  const { root } = createFakeDom();
  const commands = [];
  const ui = createUI({ root, onCommand: (command) => commands.push(command) });
  const lobby = makeLobby({
    0: { kind: 'human', deviceId: 'kbd', ready: true },
  });
  openLobby(ui, { lobby, devices: ['kbd'] });

  ui.handleIntents([{ deviceId: 'pad-1', intent: 'confirm' }]);
  let command = commands.at(-1);
  assert.equal(command.type, 'lobby');
  assert.deepEqual(command.lobby, { type: 'join', seat: null, value: 'pad-1' });
  assert.equal(validate('UICommand', command).length, 0);
  assert.equal(validate('LobbyAction', command.lobby).length, 0);

  // Another unseated device still joins wherever the shared menu focus sits.
  press(ui, ['down'], 4);
  ui.handleIntents([{ deviceId: 'pad-2', intent: 'confirm' }]);
  command = commands.at(-1);
  assert.deepEqual(command.lobby, { type: 'join', seat: null, value: 'pad-2' });
  assert.equal(validate('LobbyAction', command.lobby).length, 0);

  // Up/down/left/right from an unseated device do nothing at all.
  const before = commands.length;
  for (const intent of ['up', 'down', 'left', 'right']) {
    ui.handleIntents([{ deviceId: 'pad-3', intent }]);
  }
  assert.equal(commands.length, before);

  // Back from an unseated device navigates back.
  ui.handleIntents([{ deviceId: 'pad-3', intent: 'back' }]);
  assert.equal(ui.getScreen(), 'title');
  ui.dispose();
});

test('each seated device drives its own card: Ready toggles and Back un-readies or leaves', () => {
  const { root } = createFakeDom();
  const commands = [];
  const ui = createUI({ root, onCommand: (command) => commands.push(command) });
  let lobby = makeLobby({
    0: { kind: 'human', deviceId: 'kbd', ready: false },
    1: { kind: 'human', deviceId: 'pad', ready: true },
  });
  openLobby(ui, { lobby, devices: ['kbd', 'pad'] });

  // Cards are independent: pad's confirm on Character stays on seat 1 and does not touch seat 0.
  ui.handleIntents([{ deviceId: 'pad', intent: 'confirm' }]);
  let command = commands.at(-1);
  assert.equal(command.lobby.type, 'setChar');
  assert.equal(command.lobby.seat, 1);
  assert.notEqual(command.lobby.seat, 0);

  // kbd moves its own card Character -> Colour -> Assist -> Ready and toggles setReady.
  pressDevice(ui, 'kbd', 'down', 3);
  ui.handleIntents([{ deviceId: 'kbd', intent: 'confirm' }]);
  command = commands.at(-1);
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

  // Back on a ready player becomes not ready, not a leave.
  lobby = makeLobby({
    0: { kind: 'human', deviceId: 'kbd', ready: true },
    1: { kind: 'human', deviceId: 'pad', ready: true },
  });
  ui.setModel({ lobby });
  ui.handleIntents([{ deviceId: 'kbd', intent: 'back' }]);
  command = commands.at(-1);
  assert.deepEqual(command.lobby, { type: 'setReady', seat: 0, value: false });

  // Back on a not-ready player leaves the seat.
  lobby = makeLobby({
    0: { kind: 'human', deviceId: 'kbd', ready: false },
    1: { kind: 'human', deviceId: 'pad', ready: true },
  });
  ui.setModel({ lobby });
  ui.handleIntents([{ deviceId: 'kbd', intent: 'back' }]);
  command = commands.at(-1);
  assert.deepEqual(command.lobby, { type: 'leave', seat: 0, value: null });
  ui.dispose();
});

test('each lobby card and setup row emits a valid LobbyAction and leaves a deep-frozen model unchanged', () => {
  const { root } = createFakeDom();
  const commands = [];
  const ui = createUI({ root, onCommand: (command) => commands.push(command) });
  const lobby = deepFreeze(makeLobby({
    0: { kind: 'human', deviceId: 'pad:0', ready: true },
    1: { kind: 'human', deviceId: 'kb:left', ready: true },
  }, { teamMode: 'teams', botFill: true }));
  const config = checkedConfig();
  const snapshot = JSON.stringify(lobby);
  const devices = ['pad:0', 'kb:left'];

  const cardCases = [
    ['character', 0, 'right', 'setChar', 'pipla'],
    ['colour', 1, 'right', 'setPalette', 1],
    ['team', 2, 'right', 'setTeam', 1],
    ['assist', 3, 'right', 'setAssist', 'light'],
    ['ready', 4, 'right', 'setReady', false],
  ];
  for (const [row, downs, intent, expectedType, expectedValue] of cardCases) {
    openLobby(ui, { lobby, startConfig: config, devices });
    pressDevice(ui, 'pad:0', 'down', downs);
    ui.handleIntents([{ deviceId: 'pad:0', intent }]);
    const command = commands.at(-1);
    assert.equal(command.type, 'lobby', `${row} must emit a lobby command`);
    assert.equal(command.lobby.type, expectedType, `${row} action type`);
    assert.equal(command.lobby.seat, 0, `${row} action seat`);
    assert.equal(command.lobby.value, expectedValue, `${row} action value`);
    assert.equal(validate('UICommand', command).length, 0);
    assert.equal(validate('LobbyAction', command.lobby).length, 0);
  }

  const setupCases = [
    ['teamMode', 0, 'setTeamMode', 'coop'],
    ['arena', 1, 'setArena', 'tidelock'],
    ['rounds', 2, 'setRounds', 4],
    ['botFill', 3, 'setBotFill', false],
    ['difficulty', 4, 'setDifficulty', 'hard'],
    ['preset', 5, 'setPreset', 'miniMayhem'],
    ['chaos', 6, 'setChaos', 3],
    ['classicStats', 7, 'setClassicStats', true],
  ];
  for (const [row, downs, expectedType, expectedValue] of setupCases) {
    openLobby(ui, { lobby, startConfig: config, devices });
    ui.handleIntents(['confirm']); // shared menu focus starts on Setup
    assert.equal(ui.getScreen(), 'setup');
    press(ui, ['down'], downs);
    ui.handleIntents(['right']);
    const command = commands.at(-1);
    assert.equal(command.type, 'lobby', `${row} must emit a lobby command`);
    assert.equal(command.lobby.type, expectedType, `${row} action type`);
    assert.equal(command.lobby.seat, null, `${row} action seat`);
    assert.equal(command.lobby.value, expectedValue, `${row} action value`);
    assert.equal(validate('UICommand', command).length, 0);
    assert.equal(validate('LobbyAction', command.lobby).length, 0);
  }

  // Setup goes to the setup screen and Back returns.
  openLobby(ui, { lobby, startConfig: config, devices });
  ui.handleIntents(['confirm']);
  assert.equal(ui.getScreen(), 'setup');
  ui.handleIntents(['back']);
  assert.equal(ui.getScreen(), 'lobby');

  // Start emits a valid UICommand carrying the valid MatchConfig and opens the HUD.
  press(ui, ['down']); // shared menu: Setup -> Start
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
  ui.handleIntents(['down']);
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
  pressDevice(ui, 'kbd', 'down', 5); // Character, Colour, Assist, Ready, Setup -> Start
  ui.handleIntents([{ deviceId: 'kbd', intent: 'confirm' }]);
  assert.equal(ui.getScreen(), 'hud');
  const start = commands.at(-1);
  assert.equal(start.type, 'start');
  assert.deepEqual(start.config, config);
  ui.dispose();
});

test('clicking an open card joins with the pointer device, and clicks drive card and setup rows', () => {
  const { root } = createFakeDom();
  const commands = [];
  const ui = createUI({ root, onCommand: (command) => commands.push(command) });
  const lobby = makeLobby({
    0: { kind: 'human', deviceId: 'kbd', ready: true },
  });
  openLobby(ui, { lobby, startConfig: null, devices: ['kbd', 'pad-free'] });
  const lobbyRoot = screenRoot(root, 'ui-lobby');
  const cards = lobbyRoot.querySelectorAll('.ui-seat-card');

  // Clicking the empty fourth card joins as the first free reported device.
  cards[3].click();
  let command = commands.at(-1);
  assert.equal(command.type, 'lobby');
  assert.equal(command.lobby.type, 'join');
  assert.equal(command.lobby.seat, null);
  assert.equal(command.lobby.value, 'pad-free');

  // Clicking a card value row changes that seat's value.
  itemByLabel(cards[0], 'Colour').click();
  command = commands.at(-1);
  assert.deepEqual(command.lobby, { type: 'setPalette', seat: 0, value: 1 });

  // Setup opens from a card row and its Arena row changes the arena.
  itemByLabel(cards[0], 'Setup').click();
  assert.equal(ui.getScreen(), 'setup');
  const setupRoot = screenRoot(root, 'ui-setup');
  const arena = itemByLabel(setupRoot, 'Arena');
  arena.click();
  command = commands.at(-1);
  assert.equal(command.lobby.type, 'setArena');
  assert.equal(command.lobby.seat, null);
  assert.deepEqual(command.lobby, { type: 'setArena', seat: null, value: 'tidelock' });
  itemByLabel(setupRoot, 'Back').click();
  assert.equal(ui.getScreen(), 'lobby');

  // Start clicked while startConfig is null is a no-op.
  const startItem = itemByLabel(screenRoot(root, 'ui-lobby'), 'Start');
  startItem.click();
  assert.equal(ui.getScreen(), 'lobby');

  assert.deepEqual(validateCommands(commands), []);
  for (const cmd of commands) {
    if (cmd.lobby) assert.equal(validate('LobbyAction', cmd.lobby).length, 0);
  }
  ui.dispose();
});

test('tapping the Ready row toggles ready and prefers touch for joining an open card', () => {
  const { root } = createFakeDom();
  const commands = [];
  const ui = createUI({ root, onCommand: (command) => commands.push(command) });
  let lobby = makeLobby({
    0: { kind: 'human', deviceId: 'kbd', ready: false },
  });
  openLobby(ui, { lobby, startConfig: null, devices: ['kbd', 'pad-free', 'touch'] });
  const lobbyRoot = screenRoot(root, 'ui-lobby');
  const firstCard = () => lobbyRoot.querySelectorAll('.ui-seat-card')[0];

  itemByLabel(firstCard(), 'Ready').click();
  assert.deepEqual(commands.at(-1).lobby, { type: 'setReady', seat: 0, value: true });

  lobby = makeLobby({
    0: { kind: 'human', deviceId: 'kbd', ready: true },
  });
  ui.setModel({ lobby });
  itemByLabel(firstCard(), 'Ready').click();
  assert.deepEqual(commands.at(-1).lobby, { type: 'setReady', seat: 0, value: false });

  // The first open card joins as touch while touch is free.
  lobbyRoot.querySelectorAll('.ui-seat-card')[1].click();
  assert.deepEqual(commands.at(-1).lobby, { type: 'join', seat: null, value: 'touch' });

  lobby = makeLobby({
    0: { kind: 'human', deviceId: 'kbd', ready: false },
    1: { kind: 'human', deviceId: 'touch', ready: true },
  });
  ui.setModel({ lobby });
  itemByLabel(lobbyRoot.querySelectorAll('.ui-seat-card')[1], 'Ready').click();
  assert.deepEqual(commands.at(-1).lobby, { type: 'setReady', seat: 1, value: false });

  // Touch now has a seat, so the next open card joins as the next free device.
  lobbyRoot.querySelectorAll('.ui-seat-card')[2].click();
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
