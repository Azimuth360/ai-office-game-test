import test from 'node:test';
import assert from 'node:assert/strict';

import { ENUMS } from '../../../src/contracts/constants.js';
import { validate } from '../../../src/contracts/types.js';
import { el } from '../../../src/ui/dom.js';
import { createSetupPanelScreen } from '../../../src/ui/setup-panel/index.js';
import { createFakeDom } from '../helpers/fake-dom.js';
import {
  itemByLabel, itemLabel, itemValue, itemsIn, makeLobby, validateCommands, visibleText,
} from '../helpers/fixtures.js';
import { createLobbyApp } from './app.js';

const BATTLE_SETUP_ROWS = [
  'Team mode', 'Arena', 'Rounds', 'Bot fill', 'Bot difficulty', 'Preset', 'Chaos',
  'Classic Stats', 'Back',
];

const CAMPAIGN_SETUP_ROWS = [
  'Bot fill', 'Bot difficulty', 'Chaos', 'Classic Stats', 'Back',
];

test('battle setup panel lists shared rules with readable values and one valid command per change', () => {
  const app = createLobbyApp({
    lobby: makeLobby({
      0: { kind: 'human', deviceId: 'pad:0', difficulty: 'normal' },
    }, { mode: 'battle', teamMode: 'ffa', arenaId: 'mossgear', roundsToWin: 3, botFill: true }),
    devices: ['pad:0'],
  });
  app.openSetup();
  assert.equal(app.ui.getScreen(), 'setup');
  const setupRoot = app.setupRoot();
  assert.equal(setupRoot.hidden, false);
  assert.equal(setupRoot.querySelector('.ui-heading').textContent, 'Setup');

  const rows = itemsIn(setupRoot);
  assert.deepEqual(rows.map((row) => itemLabel(row)), BATTLE_SETUP_ROWS);
  assert.equal(itemValue(itemByLabel(setupRoot, 'Team mode')), 'Free for all');
  assert.equal(itemValue(itemByLabel(setupRoot, 'Arena')), 'Mossgear Terrace');
  assert.equal(itemValue(itemByLabel(setupRoot, 'Rounds')), '3');
  assert.equal(itemValue(itemByLabel(setupRoot, 'Bot fill')), 'On');
  assert.equal(itemValue(itemByLabel(setupRoot, 'Bot difficulty')), 'Normal');
  assert.equal(itemValue(itemByLabel(setupRoot, 'Preset')), 'None');
  assert.equal(itemValue(itemByLabel(setupRoot, 'Chaos')), '2');
  assert.equal(itemValue(itemByLabel(setupRoot, 'Classic Stats')), 'Off');

  function clickAndCheck(label, expectedType, expectedValue) {
    const before = app.commands.length;
    const row = itemByLabel(setupRoot, label);
    assert.ok(row, `row ${label}`);
    row.click();
    assert.equal(app.commands.length, before + 1, `${label} emits exactly one command`);
    const command = app.commands.at(-1);
    assert.equal(command.type, 'lobby');
    assert.equal(command.lobby.type, expectedType);
    assert.equal(command.lobby.seat, null);
    assert.equal(command.lobby.value, expectedValue);
    assert.equal(validate('UICommand', command).length, 0);
    assert.equal(validate('LobbyAction', command.lobby).length, 0);
  }

  clickAndCheck('Team mode', 'setTeamMode', 'teams');
  assert.equal(itemValue(itemByLabel(setupRoot, 'Team mode')), 'Teams');
  clickAndCheck('Team mode', 'setTeamMode', 'coop');
  assert.equal(itemValue(itemByLabel(setupRoot, 'Team mode')), 'Co-op vs bots');
  clickAndCheck('Team mode', 'setTeamMode', 'ffa');
  assert.equal(itemValue(itemByLabel(setupRoot, 'Team mode')), 'Free for all');

  clickAndCheck('Arena', 'setArena', 'tidelock');
  assert.equal(itemValue(itemByLabel(setupRoot, 'Arena')), 'Tidelock Baths');
  clickAndCheck('Rounds', 'setRounds', 4);
  assert.equal(itemValue(itemByLabel(setupRoot, 'Rounds')), '4');
  clickAndCheck('Bot fill', 'setBotFill', false);
  assert.equal(itemValue(itemByLabel(setupRoot, 'Bot fill')), 'Off');
  clickAndCheck('Bot difficulty', 'setDifficulty', 'hard');
  assert.equal(itemValue(itemByLabel(setupRoot, 'Bot difficulty')), 'Hard');
  assert.equal(app.getLobby().seats[0].difficulty, 'hard');

  // Preset cycles through every BattlePreset with readable names.
  const presetValues = [];
  const presetLabels = [];
  for (let i = 0; i < ENUMS.BattlePreset.length; i += 1) {
    const before = app.commands.length;
    itemByLabel(setupRoot, 'Preset').click();
    assert.equal(app.commands.length, before + 1);
    const command = app.commands.at(-1);
    assert.equal(command.type, 'lobby');
    assert.equal(command.lobby.type, 'setPreset');
    assert.equal(command.lobby.seat, null);
    assert.equal(validate('UICommand', command).length, 0);
    assert.equal(validate('LobbyAction', command.lobby).length, 0);
    presetValues.push(command.lobby.value);
    presetLabels.push(itemValue(itemByLabel(setupRoot, 'Preset')));
    const row = itemByLabel(setupRoot, 'Preset');
    const hint = visibleText(row);
    assert.ok(hint.includes(itemValue(row)), 'preset row keeps a readable value');
  }
  assert.deepEqual([...presetValues].sort(), [...ENUMS.BattlePreset].sort());
  assert.equal(new Set(presetLabels).size, ENUMS.BattlePreset.length);
  assert.ok(presetLabels.includes('Mini Mayhem'));
  assert.ok(presetLabels.includes('Sudden Death Start'));
  assert.equal(presetLabels.includes('miniMayhem'), false);

  clickAndCheck('Chaos', 'setChaos', 3);
  assert.equal(itemValue(itemByLabel(setupRoot, 'Chaos')), '3');
  // At the cap a further step does not emit a command.
  const beforeCap = app.commands.length;
  itemByLabel(setupRoot, 'Chaos').click();
  assert.equal(app.commands.length, beforeCap);

  clickAndCheck('Classic Stats', 'setClassicStats', true);
  assert.equal(itemValue(itemByLabel(setupRoot, 'Classic Stats')), 'On');
  clickAndCheck('Classic Stats', 'setClassicStats', false);
  assert.equal(itemValue(itemByLabel(setupRoot, 'Classic Stats')), 'Off');

  // Rounds clamp at 1 and 5.
  const lowRounds = makeLobby({}, { roundsToWin: 1, botFill: true });
  app.setLobby(lowRounds);
  app.focusSetupRow(null, 'Rounds');
  const beforeLow = app.commands.length;
  app.press('left', null);
  assert.equal(app.commands.length, beforeLow);
  const highRounds = makeLobby({}, { roundsToWin: 5, botFill: true });
  app.setLobby(highRounds);
  app.focusSetupRow(null, 'Rounds');
  app.press('right', null);
  const beforeHigh = app.commands.length;
  app.press('right', null);
  assert.equal(app.commands.length, beforeHigh);

  // Back returns to the lobby through history.
  app.setLobby(makeLobby({}, { roundsToWin: 3, botFill: true }));
  itemByLabel(setupRoot, 'Back').click();
  assert.equal(app.ui.getScreen(), 'lobby');
  assert.deepEqual(validateCommands(app.commands), []);
  app.close();
});

test('any device may change shared setup rules, including a device without a seat', () => {
  const app = createLobbyApp({
    lobby: makeLobby({
      0: { kind: 'human', deviceId: 'pad:0' },
    }, { teamMode: 'ffa', roundsToWin: 3, botFill: true }),
    devices: ['pad:0'],
  });
  app.openSetup();
  app.focusSetupRow('pad:0', 'Arena');
  app.press('right', 'pad:0');
  assert.equal(app.commands.at(-1).lobby.type, 'setArena');
  assert.equal(app.commands.at(-1).lobby.seat, null);

  app.focusSetupRow('kb:left', 'Rounds');
  app.press('right', 'kb:left');
  assert.equal(app.commands.at(-1).lobby.type, 'setRounds');
  assert.equal(app.commands.at(-1).lobby.value, 4);

  app.focusSetupRow(null, 'Chaos');
  app.press('right', null);
  assert.equal(app.commands.at(-1).lobby.type, 'setChaos');
  assert.equal(app.commands.at(-1).lobby.value, 3);

  for (const command of app.commands) {
    assert.equal(validate('UICommand', command).length, 0);
    assert.equal(validate('LobbyAction', command.lobby).length, 0);
  }
  app.close();
});

test('campaign setup hides team mode, arena, rounds and preset', () => {
  const app = createLobbyApp({
    lobby: makeLobby({}, { mode: 'campaign', teamMode: 'coop', botFill: false }),
    devices: [],
  });
  app.openSetup();
  assert.equal(app.ui.getScreen(), 'setup');
  const setupRoot = app.setupRoot();
  assert.deepEqual(itemsIn(setupRoot).map((row) => itemLabel(row)), CAMPAIGN_SETUP_ROWS);
  for (const hidden of ['Team mode', 'Arena', 'Rounds', 'Preset']) {
    assert.equal(itemByLabel(setupRoot, hidden), null, `campaign hides ${hidden}`);
  }
  assert.equal(itemValue(itemByLabel(setupRoot, 'Bot fill')), 'Off');
  assert.equal(itemValue(itemByLabel(setupRoot, 'Bot difficulty')), 'Normal');

  // Remaining shared rules still work in campaign mode.
  itemByLabel(setupRoot, 'Chaos').click();
  assert.equal(app.commands.at(-1).lobby.type, 'setChaos');
  itemByLabel(setupRoot, 'Classic Stats').click();
  assert.equal(app.commands.at(-1).lobby.type, 'setClassicStats');
  app.close();
});

test('arena cycles model.arenas when supplied and every non-graybox ArenaId otherwise', () => {
  const custom = createLobbyApp({
    lobby: makeLobby({}, { arenaId: 'mossgear' }),
    devices: [],
    arenas: ['wickwell', 'tidelock'],
  });
  custom.openSetup();
  const customRoot = custom.setupRoot();
  itemByLabel(customRoot, 'Arena').click();
  assert.equal(custom.commands.at(-1).lobby.value, 'wickwell');
  itemByLabel(customRoot, 'Arena').click();
  assert.equal(custom.commands.at(-1).lobby.value, 'tidelock');
  itemByLabel(customRoot, 'Arena').click();
  assert.equal(custom.commands.at(-1).lobby.value, 'wickwell');
  custom.close();

  const fallback = createLobbyApp({
    lobby: makeLobby({}, { arenaId: 'mossgear' }),
    devices: [],
    arenas: null,
  });
  fallback.openSetup();
  const fallbackRoot = fallback.setupRoot();
  const expected = ENUMS.ArenaId.filter((id) => id !== 'graybox');
  const visited = [];
  for (let i = 0; i < expected.length; i += 1) {
    itemByLabel(fallbackRoot, 'Arena').click();
    visited.push(fallback.commands.at(-1).lobby.value);
  }
  assert.deepEqual([...visited].sort(), [...expected].sort());
  assert.equal(visited.includes('graybox'), false);
  // Next click wraps back to the start.
  itemByLabel(fallbackRoot, 'Arena').click();
  assert.equal(fallback.commands.at(-1).lobby.value, visited[0]);

  // A non-ArenaId list also falls back.
  fallback.setArenas(['not-an-arena']);
  itemByLabel(fallbackRoot, 'Arena').click();
  assert.equal(fallback.commands.at(-1).lobby.value, 'cinderkettle');
  fallback.close();
});

test('setup panel factory tolerates a minimal ctx and missing model fields', () => {
  const { document: doc } = createFakeDom();
  const ctx = { el: (tag, className, text) => el(doc, tag, className, text) };
  const screen = createSetupPanelScreen(ctx);
  assert.equal(screen.root.ownerDocument, doc);
  assert.equal(screen.root.querySelector('.ui-heading').textContent, 'Setup');
  assert.doesNotThrow(() => screen.refresh({ lobby: null }));
  assert.doesNotThrow(() => screen.refresh({ lobby: null, arenas: null }));
  assert.equal(screen.root.querySelectorAll('.ui-item').length > 0, true);
});
