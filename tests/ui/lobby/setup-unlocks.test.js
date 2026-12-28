// J8A setup panel unlocks: open-only stepping, lock hints and the campaign chaos hint.
import test from 'node:test';
import assert from 'node:assert/strict';

import { ENUMS } from '../../../src/contracts/constants.js';
import { createProfile, validate } from '../../../src/contracts/types.js';
import { lockedKeys } from '../../../src/app/campaign.js';
import { campaignRegistry } from '../../../src/campaigns/index.js';
import { listArenas } from '../../../src/arenas/index.js';
import { styleText } from '../../../src/ui/styles.js';
import {
  itemByLabel, itemValue, makeLobby, validateCommands, visibleText,
} from '../helpers/fixtures.js';
import { createLobbyApp } from './app.js';

const ARENAS = listArenas();

/** Reads the hint text of a setup row. */
function rowHint(row) {
  return row.querySelector('.ui-item__hint')?.textContent ?? '';
}

/** Builds a setup-screen app with locked reward keys. */
function setupApp(locked, options = {}) {
  const lobby = options.lobby ?? makeLobby({
    0: {
      kind: 'human', deviceId: 'pad:0', charId: 'tuggs', palette: 0, team: 0,
      assist: 'off', ready: true,
    },
  }, {
    mode: options.mode ?? 'battle',
    teamMode: options.mode === 'campaign' ? 'coop' : 'ffa',
    arenaId: options.arenaId ?? 'mossgear',
    botFill: true,
    roundsToWin: 3,
    ...(options.lobbyOverrides ?? {}),
  });
  const app = createLobbyApp({
    lobby,
    devices: options.devices ?? ['pad:0'],
    arenas: options.arenas ?? ARENAS,
  });
  app.ui.setModel({ locked });
  app.ui.showScreen('setup');
  return app;
}

test('arena steps both ways skip locked arenas, wrap and emit one command per step', () => {
  const app = setupApp(['arena:wickwell', 'arena:clockloft']);
  const root = app.setupRoot();
  app.focusSetupRow(null, 'Arena');
  const open = ['mossgear', 'tidelock', 'cinderkettle', 'nullspire'];
  const right = [];
  for (let i = 0; i < open.length; i += 1) {
    const before = app.commands.length;
    app.press('right', null);
    assert.equal(app.commands.length, before + 1, 'one command per right step');
    const command = app.commands.at(-1);
    assert.equal(command.type, 'lobby');
    assert.equal(command.lobby.type, 'setArena');
    assert.equal(command.lobby.seat, null);
    assert.equal(validate('UICommand', command).length, 0);
    right.push(app.getLobby().arenaId);
  }
  assert.deepEqual(right, ['tidelock', 'cinderkettle', 'nullspire', 'mossgear']);
  assert.equal(right.includes('wickwell'), false);
  assert.equal(right.includes('clockloft'), false);
  assert.equal(itemValue(itemByLabel(root, 'Arena')), 'Mossgear Terrace');

  const left = [];
  for (let i = 0; i < open.length; i += 1) {
    const before = app.commands.length;
    app.press('left', null);
    assert.equal(app.commands.length, before + 1, 'one command per left step');
    assert.equal(app.commands.at(-1).lobby.type, 'setArena');
    left.push(app.getLobby().arenaId);
  }
  assert.deepEqual(left, ['nullspire', 'cinderkettle', 'tidelock', 'mossgear']);
  assert.equal(validateCommands(app.commands).length, 0);
  app.close();
});

test('arena starting on a locked entry moves to the first open arena or the last when stepping left', () => {
  const app = setupApp(['arena:mossgear'], { arenaId: 'mossgear' });
  app.focusSetupRow(null, 'Arena');
  app.press('right', null);
  assert.equal(app.getLobby().arenaId, 'tidelock', 'right from a locked entry takes first open');
  app.ui.setModel({ locked: ['arena:mossgear'] });
  app.setLobby(makeLobby({}, { arenaId: 'mossgear', botFill: true }));
  app.focusSetupRow(null, 'Arena');
  app.press('left', null);
  assert.equal(app.getLobby().arenaId, 'clockloft', 'left from a locked entry wraps to last open');
  app.close();
});

test('preset steps both ways skip locked presets, wrap and emit one command per step', () => {
  const app = setupApp(['preset:megaOnly', 'preset:barrelParty']);
  const root = app.setupRoot();
  app.focusSetupRow(null, 'Preset');
  const open = ENUMS.BattlePreset.filter(
    (preset) => preset !== 'megaOnly' && preset !== 'barrelParty',
  );
  const right = ['none'];
  for (let i = 1; i < open.length; i += 1) {
    const before = app.commands.length;
    app.press('right', null);
    assert.equal(app.commands.length, before + 1, 'one command per right step');
    const command = app.commands.at(-1);
    assert.equal(command.type, 'lobby');
    assert.equal(command.lobby.type, 'setPreset');
    assert.equal(command.lobby.seat, null);
    assert.equal(validate('LobbyAction', command.lobby).length, 0);
    right.push(command.lobby.value);
  }
  // One more right wraps to the first open preset.
  const beforeWrap = app.commands.length;
  app.press('right', null);
  assert.equal(app.commands.length, beforeWrap + 1);
  assert.equal(app.commands.at(-1).lobby.value, open[0]);
  right.push(open[0]);
  assert.deepEqual(right, [...open, open[0]]);
  assert.equal(right.includes('megaOnly'), false);
  assert.equal(right.includes('barrelParty'), false);
  assert.ok(visibleText(itemByLabel(root, 'Preset')).includes(itemValue(itemByLabel(root, 'Preset'))));

  app.setLobby(makeLobby({}, {
    mode: 'battle', teamMode: 'ffa', arenaId: 'mossgear', botFill: true,
    rules: { ...app.getLobby().rules, preset: 'none' },
  }));
  app.focusSetupRow(null, 'Preset');
  app.press('left', null);
  assert.equal(app.commands.at(-1).lobby.value, open[open.length - 1], 'left wraps to last open');
  app.press('left', null);
  assert.equal(app.commands.at(-1).lobby.value, open[open.length - 2]);
  assert.equal(validateCommands(app.commands).length, 0);
  app.close();
});

test('arena and preset rows show singular and plural campaign hints while choices are locked', () => {
  const oneArena = setupApp(['arena:wickwell']);
  assert.equal(
    rowHint(itemByLabel(oneArena.setupRoot(), 'Arena')),
    '1 more arena in the campaigns',
  );
  assert.equal(rowHint(itemByLabel(oneArena.setupRoot(), 'Preset')), '');
  oneArena.close();

  const twoArenas = setupApp(['arena:wickwell', 'arena:clockloft']);
  assert.equal(
    rowHint(itemByLabel(twoArenas.setupRoot(), 'Arena')),
    '2 more arenas in the campaigns',
  );
  twoArenas.close();

  const onePreset = setupApp(['preset:megaOnly']);
  assert.equal(
    rowHint(itemByLabel(onePreset.setupRoot(), 'Preset')),
    '1 more preset in the campaigns',
  );
  assert.equal(rowHint(itemByLabel(onePreset.setupRoot(), 'Arena')), '');
  onePreset.close();

  const twoPresets = setupApp(['preset:megaOnly', 'preset:barrelParty']);
  assert.equal(
    rowHint(itemByLabel(twoPresets.setupRoot(), 'Preset')),
    '2 more presets in the campaigns',
  );
  twoPresets.close();

  const realKeys = lockedKeys(campaignRegistry, createProfile());
  const both = setupApp(realKeys);
  const root = both.setupRoot();
  assert.equal(rowHint(itemByLabel(root, 'Arena')), '2 more arenas in the campaigns');
  assert.equal(rowHint(itemByLabel(root, 'Preset')), '2 more presets in the campaigns');
  assert.ok(visibleText(itemByLabel(root, 'Arena')).includes('2 more arenas in the campaigns'));
  assert.ok(visibleText(itemByLabel(root, 'Preset')).includes('2 more presets in the campaigns'));
  both.close();

  const otherKeys = setupApp(['char:fenn', 'palette:wickwell']);
  assert.equal(rowHint(itemByLabel(otherKeys.setupRoot(), 'Arena')), '');
  assert.equal(rowHint(itemByLabel(otherKeys.setupRoot(), 'Preset')), '');
  otherKeys.close();
});

test('hints disappear and locked choices return when locked becomes empty', () => {
  const app = setupApp(['arena:wickwell', 'preset:megaOnly', 'preset:barrelParty']);
  const root = app.setupRoot();
  assert.equal(rowHint(itemByLabel(root, 'Arena')), '1 more arena in the campaigns');
  assert.equal(rowHint(itemByLabel(root, 'Preset')), '2 more presets in the campaigns');

  app.ui.setModel({ locked: [] });
  assert.equal(rowHint(itemByLabel(root, 'Arena')), '');
  assert.equal(rowHint(itemByLabel(root, 'Preset')), '');
  assert.equal(visibleText(itemByLabel(root, 'Arena')).includes('more arena'), false);
  assert.equal(visibleText(itemByLabel(root, 'Preset')).includes('more preset'), false);

  app.focusSetupRow(null, 'Preset');
  const seen = [];
  for (let i = 0; i < ENUMS.BattlePreset.length; i += 1) {
    app.press('right', null);
    seen.push(app.commands.at(-1).lobby.value);
  }
  assert.deepEqual([...seen].sort(), [...ENUMS.BattlePreset].sort());

  app.setLobby(makeLobby({}, {
    mode: 'battle', teamMode: 'ffa', arenaId: 'mossgear', botFill: true,
  }));
  app.focusSetupRow(null, 'Arena');
  const arenas = [];
  for (let i = 0; i < ARENAS.length; i += 1) {
    app.press('right', null);
    arenas.push(app.commands.at(-1).lobby.value);
  }
  assert.deepEqual([...arenas].sort(), [...ARENAS].sort());
  app.close();
});

test('campaign setup keeps the Chaos row with the stage chaos hint', () => {
  const app = setupApp([], { mode: 'campaign', devices: [] });
  const root = app.setupRoot();
  const chaos = itemByLabel(root, 'Chaos');
  assert.ok(chaos, 'campaign keeps the Chaos row');
  assert.equal(rowHint(chaos), 'The stage sets its own chaos');
  assert.ok(visibleText(chaos).includes('The stage sets its own chaos'));

  const before = app.commands.length;
  chaos.click();
  assert.equal(app.commands.length, before + 1);
  assert.equal(app.commands.at(-1).lobby.type, 'setChaos');
  assert.equal(validate('UICommand', app.commands.at(-1)).length, 0);
  assert.equal(rowHint(itemByLabel(root, 'Chaos')), 'The stage sets its own chaos');
  // Battle rows stay hidden and their lock hints do not leak into campaign setup.
  assert.equal(itemByLabel(root, 'Arena'), null);
  assert.equal(itemByLabel(root, 'Preset'), null);
  app.close();
});

test('setup rows never shrink, so a hint is not cut off by the next row', () => {
  const rule = /\.ui-setup \.ui-item \{([^}]*)\}/.exec(styleText());
  assert.ok(rule, 'setup rows have their own rule');
  assert.match(rule[1], /flex-shrink:\s*0;/);
});
