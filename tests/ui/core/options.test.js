import test from 'node:test';
import assert from 'node:assert/strict';

import { createUI } from '../../../src/ui/index.js';
import { OPTIONS_STORAGE_KEY } from '../../../src/ui/options-store.js';
import { validate } from '../../../src/contracts/types.js';
import { createFakeDom } from '../helpers/fake-dom.js';
import {
  itemByLabel, itemValue, memoryStorage, screenRoot, throwingStorage,
  validateCommands,
} from '../helpers/fixtures.js';

function press(ui, intents, times = 1) {
  for (let i = 0; i < times; i += 1) ui.handleIntents(intents);
}

function openOptions(ui, data = { from: 'modeSelect' }) {
  ui.showScreen('options', data);
}

function optionValues(commands) {
  return commands.filter((command) => command.type === 'option');
}

test('options start from defaults and each change emits a full option command', () => {
  const { root } = createFakeDom();
  const commands = [];
  const ui = createUI({ root, onCommand: (command) => commands.push(command) });
  openOptions(ui);
  const optionsRoot = screenRoot(root, 'ui-options');
  assert.equal(itemValue(itemByLabel(optionsRoot, 'Music volume')), '70%');
  assert.equal(itemValue(itemByLabel(optionsRoot, 'SFX volume')), '80%');
  assert.equal(itemValue(itemByLabel(optionsRoot, 'Muted')), 'Off');
  assert.equal(itemValue(itemByLabel(optionsRoot, 'Reduced motion')), 'Off');
  assert.equal(itemValue(itemByLabel(optionsRoot, 'Night mode')), 'Off');

  // Music volume 0.7 -> 0.8 on right, then left twice to 0.6.
  ui.handleIntents(['right']);
  let command = commands.at(-1);
  assert.equal(command.type, 'option');
  assert.equal(command.key, 'musicVolume');
  assert.equal(command.value, 0.8);
  assert.equal(validate('UICommand', command).length, 0);
  assert.equal(itemValue(itemByLabel(optionsRoot, 'Music volume')), '80%');

  press(ui, ['left'], 2);
  command = commands.at(-1);
  assert.equal(command.key, 'musicVolume');
  assert.equal(command.value, 0.6);
  assert.equal(itemValue(itemByLabel(optionsRoot, 'Music volume')), '60%');

  // SFX volume 0.8 -> 0.9.
  ui.handleIntents(['down']);
  ui.handleIntents(['right']);
  command = commands.at(-1);
  assert.equal(command.key, 'sfxVolume');
  assert.equal(command.value, 0.9);
  assert.equal(itemValue(itemByLabel(optionsRoot, 'SFX volume')), '90%');

  // Muted toggles 0/1; confirm and left/right both toggle.
  ui.handleIntents(['down']);
  ui.handleIntents(['confirm']);
  command = commands.at(-1);
  assert.equal(command.key, 'muted');
  assert.equal(command.value, 1);
  assert.equal(itemValue(itemByLabel(optionsRoot, 'Muted')), 'On');
  ui.handleIntents(['confirm']);
  command = commands.at(-1);
  assert.equal(command.key, 'muted');
  assert.equal(command.value, 0);
  assert.equal(itemValue(itemByLabel(optionsRoot, 'Muted')), 'Off');
  ui.handleIntents(['right']);
  command = commands.at(-1);
  assert.equal(command.key, 'muted');
  assert.equal(command.value, 1);
  assert.equal(itemValue(itemByLabel(optionsRoot, 'Muted')), 'On');

  // Reduced motion and night mode as 0/1 and root classes follow.
  ui.handleIntents(['down']);
  ui.handleIntents(['confirm']);
  assert.equal(commands.at(-1).key, 'reducedMotion');
  assert.equal(commands.at(-1).value, 1);
  assert.ok(root.classList.contains('ui-reduced-motion'));
  ui.handleIntents(['down']);
  ui.handleIntents(['confirm']);
  assert.equal(commands.at(-1).key, 'nightMode');
  assert.equal(commands.at(-1).value, 1);
  assert.ok(root.classList.contains('ui-night-mode'));

  ui.handleIntents(['down']); // Back row
  ui.handleIntents(['confirm']);
  assert.equal(ui.getScreen(), 'modeSelect');

  assert.deepEqual(validateCommands(commands), []);
  for (const item of optionValues(commands)) {
    assert.deepEqual(
      Object.keys(item).sort(),
      ['config', 'key', 'lobby', 'relay', 'room', 'type', 'value'],
    );
  }
  ui.dispose();
});

test('volumes clamp to 0..1 in 0.1 steps', () => {
  const { root } = createFakeDom();
  const commands = [];
  const ui = createUI({ root, onCommand: (command) => commands.push(command) });
  openOptions(ui);
  const optionsRoot = screenRoot(root, 'ui-options');

  press(ui, ['right'], 20);
  let music = optionValues(commands).filter((command) => command.key === 'musicVolume');
  assert.deepEqual(music.map((command) => command.value), [0.8, 0.9, 1]);
  assert.equal(itemValue(itemByLabel(optionsRoot, 'Music volume')), '100%');

  press(ui, ['left'], 30);
  music = optionValues(commands).filter((command) => command.key === 'musicVolume');
  assert.equal(music.at(-1).value, 0);
  assert.equal(itemValue(itemByLabel(optionsRoot, 'Music volume')), '0%');
  assert.ok(music.every((command) => command.value >= 0 && command.value <= 1));
  // 0.8, 0.9, 1.0 up then 0.9..0.0 down: exactly 13 changes, no duplicates at the rails.
  assert.equal(music.length, 13);

  // Touch step buttons move a value row both ways without changing the clamp.
  const musicItem = itemByLabel(optionsRoot, 'Music volume');
  musicItem.querySelector('.ui-step--plus').click();
  assert.equal(optionValues(commands).at(-1).value, 0.1);
  assert.equal(itemValue(musicItem), '10%');
  musicItem.querySelector('.ui-step--minus').click();
  assert.equal(optionValues(commands).at(-1).value, 0);
  assert.equal(itemValue(musicItem), '0%');

  // SFX volume clamps at the top too.
  ui.handleIntents(['down']);
  press(ui, ['right'], 6);
  const sfx = optionValues(commands).filter((command) => command.key === 'sfxVolume');
  assert.equal(sfx.at(-1).value, 1);
  assert.ok(sfx.every((command) => command.value >= 0 && command.value <= 1));
  assert.equal(itemValue(itemByLabel(optionsRoot, 'SFX volume')), '100%');
  assert.deepEqual(validateCommands(commands), []);
  ui.dispose();
});

test('options persist to storage and a new UI restores them and emits saved option commands', () => {
  const storage = memoryStorage();
  const first = createFakeDom();
  const firstCommands = [];
  const ui = createUI({ root: first.root, storage, onCommand: (c) => firstCommands.push(c) });
  openOptions(ui);

  ui.handleIntents(['right']); // musicVolume 0.8
  ui.handleIntents(['down']);
  ui.handleIntents(['right']); // sfxVolume 0.9
  ui.handleIntents(['down']);
  ui.handleIntents(['confirm']); // muted 1
  ui.handleIntents(['down']);
  ui.handleIntents(['confirm']); // reducedMotion 1
  ui.handleIntents(['down']);
  ui.handleIntents(['confirm']); // nightMode 1

  const stored = JSON.parse(storage.getItem(OPTIONS_STORAGE_KEY));
  assert.deepEqual(stored, {
    musicVolume: 0.8,
    sfxVolume: 0.9,
    muted: 1,
    reducedMotion: 1,
    nightMode: 1,
  });
  ui.dispose();

  const second = createFakeDom();
  const secondCommands = [];
  const ui2 = createUI({ root: second.root, storage, onCommand: (c) => secondCommands.push(c) });
  assert.equal(ui2.getScreen(), 'title');
  assert.ok(second.root.classList.contains('ui-reduced-motion'));
  assert.ok(second.root.classList.contains('ui-night-mode'));
  const saved = optionValues(secondCommands);
  assert.equal(saved.length, 5);
  const values = Object.fromEntries(saved.map((command) => [command.key, command.value]));
  assert.deepEqual(values, {
    musicVolume: 0.8,
    sfxVolume: 0.9,
    muted: 1,
    reducedMotion: 1,
    nightMode: 1,
  });
  for (const command of saved) {
    assert.equal(validate('UICommand', command).length, 0);
    assert.equal(command.config, null);
    assert.equal(command.lobby, null);
    assert.equal(command.relay, null);
    assert.equal(command.room, null);
  }
  assert.deepEqual(validateCommands(secondCommands), []);

  openOptions(ui2);
  const optionsRoot = screenRoot(second.root, 'ui-options');
  assert.equal(itemValue(itemByLabel(optionsRoot, 'Music volume')), '80%');
  assert.equal(itemValue(itemByLabel(optionsRoot, 'SFX volume')), '90%');
  assert.equal(itemValue(itemByLabel(optionsRoot, 'Muted')), 'On');
  assert.equal(itemValue(itemByLabel(optionsRoot, 'Reduced motion')), 'On');
  assert.equal(itemValue(itemByLabel(optionsRoot, 'Night mode')), 'On');
  ui2.dispose();
});

test('missing, throwing and corrupt storage falls back to defaults and still works', () => {
  // Throwing storage: no option commands on title, defaults on screen, writes survive.
  const throwing = createFakeDom();
  const throwingCommands = [];
  const throwingUi = createUI({
    root: throwing.root,
    storage: throwingStorage(),
    onCommand: (command) => throwingCommands.push(command),
  });
  assert.equal(throwingCommands.length, 0);
  openOptions(throwingUi);
  const throwingRoot = screenRoot(throwing.root, 'ui-options');
  assert.equal(itemValue(itemByLabel(throwingRoot, 'Music volume')), '70%');
  throwingUi.handleIntents(['right']);
  assert.equal(optionValues(throwingCommands).at(-1).value, 0.8);
  assert.equal(itemValue(itemByLabel(throwingRoot, 'Music volume')), '80%');
  assert.deepEqual(validateCommands(throwingCommands), []);
  throwingUi.dispose();

  // Corrupt JSON: defaults, and a change replaces the corrupt entry with valid JSON.
  const corruptStore = memoryStorage({ [OPTIONS_STORAGE_KEY]: '{not json' });
  const corrupt = createFakeDom();
  const corruptCommands = [];
  const corruptUi = createUI({
    root: corrupt.root,
    storage: corruptStore,
    onCommand: (command) => corruptCommands.push(command),
  });
  assert.equal(corruptCommands.length, 0);
  openOptions(corruptUi);
  assert.equal(
    itemValue(itemByLabel(screenRoot(corrupt.root, 'ui-options'), 'Music volume')),
    '70%',
  );
  corruptUi.handleIntents(['right']);
  assert.equal(JSON.parse(corruptStore.getItem(OPTIONS_STORAGE_KEY)).musicVolume, 0.8);
  corruptUi.dispose();

  const third = createFakeDom();
  const thirdCommands = [];
  const thirdUi = createUI({
    root: third.root, storage: corruptStore, onCommand: (command) => thirdCommands.push(command),
  });
  assert.equal(optionValues(thirdCommands).length, 1);
  assert.equal(optionValues(thirdCommands)[0].key, 'musicVolume');
  assert.equal(optionValues(thirdCommands)[0].value, 0.8);
  thirdUi.dispose();

  // Valid JSON with out-of-range or wrong-typed values: valid keys are clamped,
  // wrong keys fall back to defaults.
  const oddStore = memoryStorage({
    [OPTIONS_STORAGE_KEY]: JSON.stringify({
      musicVolume: 5,
      sfxVolume: -3,
      muted: 'yes',
      reducedMotion: 7,
      nightMode: 0,
    }),
  });
  const odd = createFakeDom();
  const oddCommands = [];
  const oddUi = createUI({
    root: odd.root, storage: oddStore, onCommand: (command) => oddCommands.push(command),
  });
  const oddSaved = optionValues(oddCommands);
  assert.deepEqual(
    Object.fromEntries(oddSaved.map((command) => [command.key, command.value])),
    { musicVolume: 1, sfxVolume: 0, reducedMotion: 1, nightMode: 0 },
  );
  openOptions(oddUi);
  const oddRoot = screenRoot(odd.root, 'ui-options');
  assert.equal(itemValue(itemByLabel(oddRoot, 'Music volume')), '100%');
  assert.equal(itemValue(itemByLabel(oddRoot, 'SFX volume')), '0%');
  assert.equal(itemValue(itemByLabel(oddRoot, 'Muted')), 'Off');
  assert.equal(itemValue(itemByLabel(oddRoot, 'Reduced motion')), 'On');
  assert.equal(itemValue(itemByLabel(oddRoot, 'Night mode')), 'Off');
  oddUi.dispose();

  // No storage at all: defaults and changes still emit.
  const none = createFakeDom();
  const noneCommands = [];
  const noneUi = createUI({ root: none.root, onCommand: (command) => noneCommands.push(command) });
  openOptions(noneUi);
  noneUi.handleIntents(['right']);
  assert.equal(optionValues(noneCommands).at(-1).value, 0.8);
  noneUi.dispose();
});

test('Options returns to pause and back from mode select returns to mode select', () => {
  const { root } = createFakeDom();
  const commands = [];
  const ui = createUI({ root, onCommand: (command) => commands.push(command) });

  // mode select -> options -> back
  ui.handleIntents(['confirm']);
  assert.equal(ui.getScreen(), 'modeSelect');
  press(ui, ['down'], 3);
  ui.handleIntents(['confirm']);
  assert.equal(ui.getScreen(), 'options');
  ui.handleIntents(['back']);
  assert.equal(ui.getScreen(), 'modeSelect');

  // hud -> pause -> Options -> back returns to pause
  ui.showScreen('hud');
  ui.handleIntents(['pause']);
  assert.equal(ui.getScreen(), 'pause');
  press(ui, ['down'], 2);
  ui.handleIntents(['confirm']);
  assert.equal(ui.getScreen(), 'options');
  ui.handleIntents(['back']);
  assert.equal(ui.getScreen(), 'pause');

  // Pause back resumes the HUD.
  ui.handleIntents(['back']);
  assert.equal(ui.getScreen(), 'hud');
  assert.equal(commands.at(-1).type, 'resume');
  assert.deepEqual(validateCommands(commands), []);
  ui.dispose();
});
