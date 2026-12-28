import test from 'node:test';
import assert from 'node:assert/strict';

import { createUI } from '../../../src/ui/index.js';
import { startDisabledReason } from '../../../src/ui/lobby/index.js';
import { deviceName } from '../../../src/ui/lobby/device-name.js';
import {
  CHARACTER_NAMES, ENUMS, deepFreeze,
} from '../../../src/contracts/constants.js';
import { CHARACTER_REGISTRY } from '../../../src/contracts/characters.js';
import { statsFor } from '../../../src/contracts/battle-rules.js';
import {
  createLobbyState, createProfile, validate,
} from '../../../src/contracts/types.js';
import { canStart, toMatchConfig } from '../../../src/modes/lobby.js';
import { createFakeDom } from '../helpers/fake-dom.js';
import {
  checkedConfig, itemByLabel, makeLobby, screenRoot, validateCommands, visibleText,
} from '../helpers/fixtures.js';
import { createLobbyApp } from './app.js';

const BATTLE_ACTIONS = [
  'join', 'leave', 'setChar', 'setPalette', 'setTeam', 'setAssist', 'setReady',
  'setTeamMode', 'setArena', 'setRounds', 'setBotFill', 'setDifficulty',
  'setClassicStats', 'setPreset', 'setChaos',
];

/**
 * Reads one stat value node from a seat card.
 *
 * @param {object} cardNode seat card root
 * @param {string} stat stat key
 * @returns {{value: string, width: string}} displayed number and bar width
 */
function statDisplay(cardNode, stat) {
  const node = cardNode.querySelector(`.ui-stat--${stat}`);
  assert.ok(node, `missing stat ${stat}`);
  const value = node.querySelector('.ui-stat__value').textContent;
  const fill = node.querySelector('.ui-stat__fill');
  return { value, width: fill.style.width };
}

/**
 * Builds a battle lobby with a chosen number of ready-or-not humans.
 *
 * @param {number} count humans at seats 0..count-1
 * @param {'ffa'|'teams'|'coop'} teamMode team mode
 * @param {boolean} [ready] ready flag for every human
 * @returns {object} LobbyState
 */
function humanLobby(count, teamMode, ready = false) {
  const seats = {};
  for (let i = 0; i < count; i += 1) {
    seats[i] = {
      kind: 'human',
      deviceId: `dev-${i}`,
      charId: ENUMS.CharId[i],
      palette: 0,
      team: teamMode === 'teams' ? i % 2 : teamMode === 'coop' ? 0 : i,
      difficulty: 'normal',
      assist: 'off',
      ready,
    };
  }
  return makeLobby(seats, { mode: 'battle', teamMode, botFill: true });
}

test('seat cards show device, character, stats, perk, colour, team badge, assist and ready', () => {
  const lobby = makeLobby({
    0: {
      kind: 'human', deviceId: 'pad:0', charId: 'tuggs', palette: 0, team: 0,
      assist: 'off', ready: true,
    },
    1: {
      kind: 'human', deviceId: 'kb:left', charId: 'pipla', palette: 1, team: 1,
      assist: 'full', ready: false,
    },
    2: {
      kind: 'human', deviceId: 'kb:right', charId: 'mox', palette: 0, team: 0,
      assist: 'light', ready: false,
    },
    3: { kind: 'off', deviceId: null, charId: 'dob', difficulty: 'hard' },
  }, { teamMode: 'teams', botFill: true });
  const app = createLobbyApp({
    lobby, devices: ['pad:0', 'kb:left', 'kb:right', 'touch'],
  });
  const cards = app.seatCards();
  assert.equal(cards.length, 4);

  const first = visibleText(cards[0]);
  assert.match(first, /Seat 1/);
  assert.ok(first.includes('Gamepad 1'));
  assert.ok(first.includes(CHARACTER_NAMES.tuggs));
  assert.ok(first.includes('Bruiser'));
  for (const label of ['Move', 'Bombs', 'Pump', 'Throw', 'Blast', 'Hearts']) {
    assert.ok(first.includes(label), `stat label ${label}`);
  }
  assert.ok(first.includes('0.95'));
  assert.ok(first.includes('1.1'));
  assert.ok(!first.includes('1.15'), 'the throw force from before CX2');
  assert.ok(first.includes('Kettle Guard'));
  assert.ok(first.includes('Colour 1'));
  assert.ok(first.includes('Sun'));
  assert.ok(first.includes('Assist'));
  assert.ok(first.includes('Standard'));
  assert.ok(first.includes('Ready'));
  const sunBadge = cards[0].querySelector('.ui-team-badge');
  assert.ok(sunBadge.classList.contains('ui-team-badge--sun'));
  assert.ok(sunBadge.classList.contains('ui-team-badge--stripes'));
  assert.equal(sunBadge.textContent, 'Sun');
  assert.equal(sunBadge.getAttribute('data-pattern'), 'stripes');

  const second = visibleText(cards[1]);
  assert.ok(second.includes('Keyboard left'));
  assert.ok(second.includes(CHARACTER_NAMES.pipla));
  assert.ok(second.includes('Moon'));
  assert.ok(second.includes('Full'));
  assert.ok(second.includes('Not ready'));
  const moonBadge = cards[1].querySelector('.ui-team-badge');
  assert.ok(moonBadge.classList.contains('ui-team-badge--moon'));
  assert.ok(moonBadge.classList.contains('ui-team-badge--dots'));
  assert.equal(moonBadge.textContent, 'Moon');
  assert.equal(moonBadge.getAttribute('data-pattern'), 'dots');

  const third = visibleText(cards[2]);
  assert.ok(third.includes('Keyboard right'));
  assert.ok(third.includes('Light'));

  const fourth = visibleText(cards[3]);
  assert.ok(fourth.includes('Press a button to join'));
  assert.ok(fourth.includes('Bot fills this seat'));
  assert.ok(fourth.includes('Hard'));

  assert.equal(deviceName('pad:0'), 'Gamepad 1');
  assert.equal(deviceName('kb:left'), 'Keyboard left');
  assert.equal(deviceName('kb:right'), 'Keyboard right');
  assert.equal(deviceName('touch'), 'Touch');
  assert.equal(deviceName('custom-device'), 'custom-device');

  // Touch and an unknown device id are shown as specified on the card too.
  const touchLobby = makeLobby({
    0: { kind: 'human', deviceId: 'touch' },
    1: { kind: 'human', deviceId: 'my-remote' },
  }, { botFill: false });
  app.setLobby(touchLobby);
  const refreshed = app.seatCards();
  assert.ok(visibleText(refreshed[0]).includes('Touch'));
  assert.ok(visibleText(refreshed[1]).includes('my-remote'));
  const openCard = visibleText(refreshed[2]);
  assert.ok(openCard.includes('Press a button to join'));
  assert.equal(openCard.includes('Bot fills this seat'), false);
  app.close();
});

test('assist labels describe the effect and never judge the player', () => {
  const expected = {
    handicap: 'Extra challenge',
    off: 'Standard',
    light: 'Light',
    full: 'Full',
  };
  const hints = {
    handicap: 'Extra challenge',
    off: 'Standard',
    light: 'Extra heart, softer hits',
    full: 'Extra hearts, no self-damage, ledge guard',
  };
  const app = createLobbyApp({
    lobby: makeLobby({ 0: { kind: 'human', deviceId: 'pad:0', assist: 'off' } }),
    devices: ['pad:0'],
  });
  for (const level of ENUMS.AssistLevel) {
    app.setLobby(makeLobby({ 0: { kind: 'human', deviceId: 'pad:0', assist: level } }));
    const card = app.card(0);
    assert.ok(visibleText(itemByLabel(card, 'Assist')).includes(expected[level]), `assist ${level} value`);
    app.focusCardRow('pad:0', 0, 'Assist');
    const text = visibleText(card);
    assert.ok(text.includes(hints[level]), `assist ${level} hint`);
    assert.equal(/easy|weak/i.test(text), false, `assist ${level} wording must be neutral`);
  }
  app.close();
});

test('six devices: four join, the fifth and sixth are refused, a leave opens a seat, seated devices never join again', () => {
  const devices = ['pad:0', 'pad:1', 'pad:2', 'pad:3', 'pad:4', 'pad:5'];
  const app = createLobbyApp({ lobby: makeLobby({}, { botFill: false }), devices });

  for (let i = 0; i < 4; i += 1) {
    app.press('confirm', devices[i]);
    assert.equal(app.getLobby().seats[i].kind, 'human');
    assert.equal(app.getLobby().seats[i].deviceId, devices[i]);
  }
  const fullSnapshot = JSON.stringify(app.getLobby());
  app.press('confirm', devices[4]);
  assert.equal(JSON.stringify(app.getLobby()), fullSnapshot);
  app.press('confirm', devices[5]);
  assert.equal(JSON.stringify(app.getLobby()), fullSnapshot);
  assert.equal(app.getLobby().seats.filter((seat) => seat.kind === 'human').length, 4);

  // The first player is not ready, so Back leaves the seat.
  app.press('back', devices[0]);
  assert.equal(app.getLobby().seats[0].kind, 'off');
  // The fifth device now takes the free seat.
  app.press('confirm', devices[4]);
  assert.equal(app.getLobby().seats[0].kind, 'human');
  assert.equal(app.getLobby().seats[0].deviceId, devices[4]);

  // A seated device pressing confirm on a card row never emits another join.
  const joinsForSecond = () => app.commands
    .filter((command) => command.lobby && command.lobby.type === 'join'
      && command.lobby.value === devices[1]).length;
  assert.equal(joinsForSecond(), 1);
  app.focusCardRow(devices[1], 1, 'Setup');
  const before = JSON.stringify(app.getLobby());
  app.press('confirm', devices[1]);
  assert.equal(app.ui.getScreen(), 'setup');
  assert.equal(JSON.stringify(app.getLobby()), before);
  assert.equal(joinsForSecond(), 1);
  app.press('back', null);
  assert.equal(app.ui.getScreen(), 'lobby');
  app.close();
});

test('four devices move through their own cards without touching each other focus', () => {
  const lobby = makeLobby({
    0: { kind: 'human', deviceId: 'pad:0' },
    1: { kind: 'human', deviceId: 'kb:left' },
    2: { kind: 'human', deviceId: 'kb:right' },
    3: { kind: 'human', deviceId: 'touch' },
  }, { teamMode: 'ffa', botFill: false });
  const app = createLobbyApp({
    lobby, devices: ['pad:0', 'kb:left', 'kb:right', 'touch'],
  });
  const labels = () => app.seatCards().map((node) => app.focusedLabel(node));
  assert.deepEqual(labels(), ['Character', 'Character', 'Character', 'Character']);

  app.press('down', 'pad:0');
  assert.deepEqual(labels(), ['Colour', 'Character', 'Character', 'Character']);
  app.press('down', 'kb:left', 2);
  assert.deepEqual(labels(), ['Colour', 'Assist', 'Character', 'Character']);
  // Up from the first row wraps to the last row on that card only.
  app.press('up', 'kb:right');
  assert.deepEqual(labels(), ['Colour', 'Assist', 'Start', 'Character']);
  app.press('up', 'kb:right');
  assert.deepEqual(labels(), ['Colour', 'Assist', 'Setup', 'Character']);

  for (let i = 0; i < 4; i += 1) {
    const focused = app.card(i).querySelectorAll('.ui-item--focused');
    assert.equal(focused.length, 1);
    assert.equal(focused[0].querySelector('.ui-item__marker').textContent, '\u25B6');
    const rows = app.card(i).querySelectorAll('.ui-item');
    for (const row of rows) {
      if (row !== focused[0]) {
        assert.equal(row.querySelector('.ui-item__marker').textContent, '');
      }
    }
  }

  // Colour changes only on the device's own seat.
  app.focusCardRow('pad:0', 0, 'Colour');
  app.press('right', 'pad:0');
  const command = app.commands.at(-1);
  assert.deepEqual(command.lobby, { type: 'setPalette', seat: 0, value: 1 });
  assert.equal(app.getLobby().seats[0].palette, 1);
  assert.equal(app.getLobby().seats[1].palette, 0);
  assert.equal(app.getLobby().seats[2].palette, 0);
  assert.equal(app.getLobby().seats[3].palette, 0);
  app.close();
});

test('every battle lobby action is reachable by intents from a gamepad and kb:left, and by clicks', () => {
  function initialLobby(deviceId) {
    return makeLobby({
      0: {
        kind: 'human', deviceId, charId: 'tuggs', palette: 0, team: 0,
        assist: 'off', ready: false,
      },
    }, { teamMode: 'ffa', botFill: true });
  }

  function validateAll(app) {
    assert.deepEqual(validateCommands(app.commands), []);
    for (const command of app.commands) {
      assert.equal(validate('UICommand', command).length, 0);
      if (command.lobby) assert.equal(validate('LobbyAction', command.lobby).length, 0);
    }
  }

  function runIntentWalk(deviceId) {
    const app = createLobbyApp({ lobby: initialLobby(deviceId), devices: [deviceId] });
    // Card value rows: Character, Colour, Assist, Ready.
    app.press('right', deviceId);
    app.focusCardRow(deviceId, 0, 'Colour');
    app.press('right', deviceId);
    app.focusCardRow(deviceId, 0, 'Assist');
    app.press('right', deviceId);
    app.focusCardRow(deviceId, 0, 'Ready');
    app.press('confirm', deviceId); // ready on
    app.press('back', deviceId); // ready off via Back
    app.press('back', deviceId); // leave via Back when not ready
    assert.equal(app.getLobby().seats[0].kind, 'off');
    app.press('confirm', deviceId); // unseated confirm joins
    assert.equal(app.getLobby().seats[0].deviceId, deviceId);

    // Card Setup row opens the shared setup panel.
    app.focusCardRow(deviceId, 0, 'Setup');
    app.press('confirm', deviceId);
    assert.equal(app.ui.getScreen(), 'setup');
    for (const row of ['Team mode', 'Arena', 'Rounds', 'Bot fill', 'Bot difficulty', 'Preset', 'Chaos', 'Classic Stats']) {
      app.focusSetupRow(deviceId, row);
      app.press('right', deviceId);
    }
    app.press('back', deviceId);
    assert.equal(app.ui.getScreen(), 'lobby');

    // Teams mode now exposes the Team row.
    app.focusCardRow(deviceId, 0, 'Team');
    app.press('right', deviceId);
    assert.equal(app.getLobby().seats[0].team, 1);

    const seen = new Set(app.commands
      .filter((command) => command.lobby)
      .map((command) => command.lobby.type));
    for (const type of BATTLE_ACTIONS) assert.ok(seen.has(type), `intent walk covers ${type}`);
    validateAll(app);
    app.close();
  }

  runIntentWalk('pad:0');
  runIntentWalk('kb:left');

  const clickApp = createLobbyApp({
    lobby: makeLobby({}, { teamMode: 'ffa', botFill: true }),
    devices: ['pad:7'],
  });
  // Clicking an open card joins through pointerDeviceId.
  clickApp.card(0).click();
  assert.equal(clickApp.getLobby().seats[0].deviceId, 'pad:7');
  for (const row of ['Character', 'Colour', 'Assist', 'Ready']) {
    clickApp.clickCardRow(0, row);
  }
  // Clicking Ready twice left it not ready; clicking the card header acts as seat Back.
  clickApp.clickCardRow(0, 'Ready');
  clickApp.card(0).querySelector('.ui-seat-card__header').click();
  assert.equal(clickApp.getLobby().seats[0].kind, 'off');
  clickApp.card(0).click();
  assert.equal(clickApp.getLobby().seats[0].deviceId, 'pad:7');

  clickApp.clickCardRow(0, 'Setup');
  assert.equal(clickApp.ui.getScreen(), 'setup');
  for (const row of ['Team mode', 'Arena', 'Rounds', 'Bot fill', 'Bot difficulty', 'Preset', 'Chaos', 'Classic Stats']) {
    clickApp.clickSetupRow(row);
  }
  clickApp.clickSetupRow('Back');
  assert.equal(clickApp.ui.getScreen(), 'lobby');

  clickApp.clickCardRow(0, 'Team');
  const seenClicks = new Set(clickApp.commands
    .filter((command) => command.lobby)
    .map((command) => command.lobby.type));
  for (const type of BATTLE_ACTIONS) assert.ok(seenClicks.has(type), `click walk covers ${type}`);
  validateAll(clickApp);
  clickApp.close();
});

test('1 to 4 humans in all team modes reach a valid startConfig and Start emits it', () => {
  let started = 0;
  for (const teamMode of ENUMS.TeamMode) {
    for (let humans = 1; humans <= 4; humans += 1) {
      if (teamMode === 'coop' && humans === 4) continue;
      const lobby = humanLobby(humans, teamMode, false);
      const devices = Array.from({ length: humans }, (_, i) => `dev-${i}`);
      const app = createLobbyApp({ lobby, devices });
      assert.equal(app.getStartConfig(), null);
      for (let i = 0; i < humans; i += 1) {
        app.focusCardRow(devices[i], i, 'Ready');
        app.press('confirm', devices[i]);
        assert.equal(app.getLobby().seats[i].ready, true);
      }
      const config = app.getStartConfig();
      assert.ok(config, `startConfig for ${humans} humans in ${teamMode}`);
      assert.deepEqual(validate('MatchConfig', config), []);
      assert.equal(canStart(app.getLobby()), true);
      assert.deepEqual(validate('LobbyState', app.getLobby()), []);
      assert.deepEqual(toMatchConfig(app.getLobby(), 0x51a7c0de), config);

      app.focusCardRow(devices[0], 0, 'Start');
      app.press('confirm', devices[0]);
      assert.equal(app.ui.getScreen(), 'hud');
      const startCommand = app.commands.at(-1);
      assert.equal(startCommand.type, 'start');
      assert.deepEqual(startCommand.config, config);
      assert.deepEqual(validate('MatchConfig', startCommand.config), []);
      assert.equal(validate('UICommand', startCommand).length, 0);
      started += 1;
      app.close();
    }
  }
  assert.equal(started, 11);
});

test('four humans in co-op battle are refused with the free-seat reason', () => {
  const lobby = humanLobby(4, 'coop', true);
  const app = createLobbyApp({
    lobby, devices: ['dev-0', 'dev-1', 'dev-2', 'dev-3'],
  });
  const reason = 'Co-op battle needs a free seat for a bot';
  assert.equal(startDisabledReason(lobby), reason);
  assert.equal(app.getStartConfig(), null);
  const startRow = itemByLabel(app.card(0), 'Start');
  assert.ok(startRow.classList.contains('ui-item--disabled'));
  assert.match(visibleText(startRow), /Co-op battle needs a free seat for a bot/);
  const sharedStart = itemByLabel(app.lobbyRoot().querySelector('.ui-lobby__shared'), 'Start');
  assert.match(visibleText(sharedStart), /Co-op battle needs a free seat for a bot/);

  app.focusCardRow('dev-0', 0, 'Start');
  app.press('confirm', 'dev-0');
  assert.equal(app.ui.getScreen(), 'lobby');
  app.press('down', null); // shared menu: Setup -> Start
  app.press('confirm', null);
  assert.equal(app.ui.getScreen(), 'lobby');
  assert.equal(app.commands.filter((command) => command.type === 'start').length, 0);
  app.close();
});

test('locked characters are skipped and appear once the profile unlocks them; Classic Stats changes stats', () => {
  const baseLobby = () => makeLobby({
    0: { kind: 'human', deviceId: 'pad:0', charId: 'tuggs', palette: 0 },
  }, { botFill: false });
  const app = createLobbyApp({
    lobby: baseLobby(), profile: createProfile({ unlocked: [] }), devices: ['pad:0'],
  });
  app.focusCardRow('pad:0', 0, 'Character');
  const lockedCycle = [];
  for (let i = 0; i < 4; i += 1) {
    app.press('right', 'pad:0');
    lockedCycle.push(app.getLobby().seats[0].charId);
  }
  assert.deepEqual(lockedCycle, ['pipla', 'mox', 'dob', 'tuggs']);
  assert.equal(lockedCycle.includes('fenn'), false);
  assert.equal(lockedCycle.includes('gildy'), false);
  // Left from the first starter wraps to dob, still skipping locked gildy.
  app.press('left', 'pad:0');
  assert.equal(app.getLobby().seats[0].charId, 'dob');

  app.setProfile(createProfile({ unlocked: ['char:fenn', 'char:gildy'] }));
  app.setLobby(baseLobby());
  app.focusCardRow('pad:0', 0, 'Character');
  const unlockedCycle = [];
  for (let i = 0; i < ENUMS.CharId.length; i += 1) {
    app.press('right', 'pad:0');
    unlockedCycle.push(app.getLobby().seats[0].charId);
  }
  assert.deepEqual(unlockedCycle, ['pipla', 'mox', 'dob', 'fenn', 'gildy', 'tuggs']);
  app.close();

  // Classic Stats swaps the displayed numbers and hides the perk name.
  const normalApp = createLobbyApp({
    lobby: baseLobby(), devices: ['pad:0'],
  });
  const normalCard = normalApp.card(0);
  const normalStats = statsFor('tuggs', false);
  assert.equal(statDisplay(normalCard, 'move').value, String(normalStats.move));
  assert.equal(statDisplay(normalCard, 'throwForce').value, String(normalStats.throwForce));
  assert.equal(statDisplay(normalCard, 'blastDelta').value, String(normalStats.blastDelta));
  assert.ok(visibleText(normalCard).includes('Kettle Guard'));
  assert.equal(visibleText(normalCard).includes('Classic Stats'), false);
  const normalMoveWidth = statDisplay(normalCard, 'move').width;

  const rules = { ...normalApp.getLobby().rules, classicStats: true };
  normalApp.setLobby(makeLobby({
    0: { kind: 'human', deviceId: 'pad:0', charId: 'tuggs', palette: 0 },
  }, { rules, botFill: false }));
  const classicCard = normalApp.card(0);
  const classicStats = statsFor('tuggs', true);
  for (const key of ['move', 'bombs', 'pump', 'throwForce', 'blastDelta', 'maxHearts']) {
    assert.equal(
      statDisplay(classicCard, key).value,
      String(classicStats[key]),
      `classic stat ${key}`,
    );
  }
  assert.ok(visibleText(classicCard).includes('Classic Stats'));
  assert.equal(visibleText(classicCard).includes('Kettle Guard'), false);
  assert.notEqual(statDisplay(classicCard, 'move').width, normalMoveWidth);
  normalApp.close();
});

test('a deep-frozen model survives every row action and every value row emits valid commands', () => {
  const { root } = createFakeDom();
  const commands = [];
  const ui = createUI({ root, onCommand: (command) => commands.push(command) });
  const lobby = makeLobby({
    0: {
      kind: 'human', deviceId: 'pad:0', charId: 'tuggs', palette: 0, team: 0,
      assist: 'off', ready: false,
    },
    1: { kind: 'human', deviceId: 'kb:left', charId: 'pipla', palette: 1, team: 1 },
  }, { teamMode: 'teams', botFill: true });
  const profile = createProfile({ unlocked: ['char:fenn'] });
  const model = deepFreeze({
    lobby,
    startConfig: null,
    profile,
    campaigns: [],
    net: null,
    options: {},
    devices: ['pad:0', 'kb:left'],
    arenas: ['mossgear', 'tidelock'],
  });
  const snapshot = JSON.stringify(model);
  ui.setModel(model);
  ui.showScreen('lobby');
  const lobbyRoot = screenRoot(root, 'ui-lobby');
  const firstCard = lobbyRoot.querySelectorAll('.ui-seat-card')[0];

  for (const label of ['Character', 'Colour', 'Team', 'Assist', 'Ready']) {
    const row = itemByLabel(firstCard, label);
    assert.ok(row, `card row ${label}`);
    const before = commands.length;
    row.click();
    assert.equal(commands.length, before + 1, `${label} click emits a command`);
    const command = commands.at(-1);
    assert.equal(command.type, 'lobby');
    assert.equal(validate('UICommand', command).length, 0);
    assert.equal(validate('LobbyAction', command.lobby).length, 0);
  }

  // Every taken card value row also validates when driven by its own device.
  for (let i = 0; i < 4; i += 1) {
    const openCardNode = lobbyRoot.querySelectorAll('.ui-seat-card')[i];
    if (openCardNode.classList.contains('ui-seat-card--open')) continue;
    for (const label of ['Character', 'Colour', 'Team', 'Assist', 'Ready']) {
      const row = itemByLabel(openCardNode, label);
      if (!row) continue;
      const before = commands.length;
      row.click();
      if (commands.length > before) {
        assert.equal(validate('UICommand', commands.at(-1)).length, 0);
        assert.equal(validate('LobbyAction', commands.at(-1).lobby).length, 0);
      }
    }
  }

  // Clicking an open card also emits a valid join without mutating the frozen model.
  const openCard = lobbyRoot.querySelectorAll('.ui-seat-card')[2];
  assert.ok(openCard.classList.contains('ui-seat-card--open'));
  openCard.click();
  assert.equal(commands.at(-1).lobby.type, 'join');
  assert.equal(validate('UICommand', commands.at(-1)).length, 0);

  // Setup value rows emit exactly one valid shared lobby command each.
  ui.showScreen('setup');
  const setupRoot = screenRoot(root, 'ui-setup');
  for (const label of ['Team mode', 'Arena', 'Rounds', 'Bot fill', 'Bot difficulty',
    'Preset', 'Chaos', 'Classic Stats']) {
    const row = itemByLabel(setupRoot, label);
    assert.ok(row, `setup row ${label}`);
    const before = commands.length;
    row.click();
    assert.equal(commands.length, before + 1, `setup row ${label} emits one command`);
    const command = commands.at(-1);
    assert.equal(command.type, 'lobby');
    assert.equal(command.lobby.seat, null);
    assert.equal(validate('UICommand', command).length, 0);
    assert.equal(validate('LobbyAction', command.lobby).length, 0);
  }

  assert.equal(JSON.stringify(model), snapshot);
  assert.ok(Object.isFrozen(model));
  assert.ok(Object.isFrozen(model.lobby));
  assert.ok(Object.isFrozen(model.lobby.seats[0]));
  assert.ok(Object.isFrozen(model.lobby.rules));
  assert.ok(Object.isFrozen(model.profile));
  assert.ok(Object.isFrozen(model.devices));
  assert.ok(Object.isFrozen(model.arenas));
  ui.dispose();
});

test('Start stays disabled with a clear reason until a valid startConfig is supplied', () => {
  const { root } = createFakeDom();
  const commands = [];
  const ui = createUI({ root, onCommand: (command) => commands.push(command) });

  // Nobody has joined.
  ui.setModel({ lobby: makeLobby({}, { botFill: false }), startConfig: null, devices: [] });
  ui.showScreen('lobby');
  const lobbyRoot = screenRoot(root, 'ui-lobby');
  let startItem = itemByLabel(lobbyRoot, 'Start');
  assert.ok(startItem.classList.contains('ui-item--disabled'));
  assert.match(visibleText(startItem), /Nobody/i);
  ui.handleIntents(['down']);
  ui.handleIntents(['confirm']);
  assert.equal(ui.getScreen(), 'lobby');
  assert.equal(commands.filter((command) => command.type === 'start').length, 0);
  startItem.click();
  assert.equal(commands.filter((command) => command.type === 'start').length, 0);

  // Humans exist but someone is not ready.
  ui.setModel({
    lobby: makeLobby({ 0: { kind: 'human', deviceId: 'kbd', ready: false } }),
    startConfig: null,
    devices: ['kbd'],
  });
  startItem = itemByLabel(screenRoot(root, 'ui-lobby'), 'Start');
  assert.ok(startItem.classList.contains('ui-item--disabled'));
  assert.match(visibleText(startItem), /Not everyone is ready/i);
  ui.handleIntents([{ deviceId: 'kbd', intent: 'confirm' }]);
  assert.equal(ui.getScreen(), 'lobby');
  assert.equal(commands.filter((command) => command.type === 'start').length, 0);

  // With a valid startConfig, Start is enabled and emits the config.
  const config = checkedConfig();
  ui.setModel({
    lobby: makeLobby({ 0: { kind: 'human', deviceId: 'kbd', ready: true } }),
    startConfig: config,
    devices: ['kbd'],
  });
  startItem = itemByLabel(screenRoot(root, 'ui-lobby'), 'Start');
  assert.equal(startItem.classList.contains('ui-item--disabled'), false);
  assert.equal(startItem.getAttribute('aria-disabled'), 'false');
  startItem.click();
  assert.equal(ui.getScreen(), 'hud');
  const start = commands.at(-1);
  assert.equal(start.type, 'start');
  assert.deepEqual(start.config, config);
  ui.dispose();
});
