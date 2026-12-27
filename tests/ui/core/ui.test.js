import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { createUI } from '../../../src/ui/index.js';
import { OPTIONS_STORAGE_KEY } from '../../../src/ui/options-store.js';
import { assertImplements } from '../../../src/contracts/interfaces.js';
import { validate } from '../../../src/contracts/types.js';
import { createFakeDom } from '../helpers/fake-dom.js';
import {
  checkedConfig, itemByLabel, itemLabel, itemsIn, makeLobby, makeState, makeView,
  memoryStorage, screenRoot, TITLE, validateCommands,
} from '../helpers/fixtures.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const UI_ROOT = path.resolve(HERE, '../../../src/ui');

function listJs(dir) {
  if (!existsSync(dir)) return [];
  const out = [];
  for (const entry of readdirSync(dir)) {
    const full = path.join(dir, entry);
    if (statSync(full).isDirectory()) out.push(...listJs(full));
    else if (entry.endsWith('.js')) out.push(full);
  }
  return out.sort();
}

function walk(ui, intents, times = 1) {
  for (let i = 0; i < times; i += 1) ui.handleIntents(intents);
}

test('createUI implements UI, starts on title and rejects unknown screens', () => {
  assert.equal(typeof document, 'undefined');
  assert.equal(typeof window, 'undefined');
  const { document: doc, root } = createFakeDom();
  const commands = [];
  const ui = createUI({ root, onCommand: (command) => commands.push(command) });
  assert.equal(assertImplements('UI', ui), ui);
  assert.equal(ui.getScreen(), 'title');
  assert.equal(root.querySelector('.ui-title__heading').textContent, TITLE);
  assert.equal(root.querySelectorAll('style.ui-styles').length, 1);
  assert.throws(() => ui.showScreen('settings'), /unknown screen/);
  assert.throws(() => ui.showScreen(null), /unknown screen/);
  assert.equal(ui.getScreen(), 'title');

  ui.dispose();
  ui.dispose();
  assert.equal(root.children.length, 0);
  assert.equal(root.className, '');
  assert.ok(doc.createdCount > 0);
});

test('src/ui never touches browser globals', () => {
  const offenders = [];
  const patterns = [
    ['document.', /\bdocument\s*\./],
    ['window.', /\bwindow\s*\./],
    ['localStorage', /\blocalStorage\b/],
    ['sessionStorage', /\bsessionStorage\b/],
    ['navigator.', /\bnavigator\s*\./],
  ];
  for (const file of listJs(UI_ROOT)) {
    const source = readFileSync(file, 'utf8');
    const rel = path.relative(UI_ROOT, file);
    for (const [name, pattern] of patterns) {
      if (pattern.test(source)) offenders.push(`${rel}: ${name}`);
    }
  }
  assert.deepEqual(offenders, []);
});

test('every Screen can be reached and left by intents alone, and commands validate', () => {
  const { root } = createFakeDom();
  const commands = [];
  const ui = createUI({ root, onCommand: (command) => commands.push(command) });

  // Title stays on back and opens mode select.
  ui.handleIntents(['back']);
  assert.equal(ui.getScreen(), 'title');
  ui.handleIntents(['confirm']);
  assert.equal(ui.getScreen(), 'modeSelect');
  ui.handleIntents(['back']);
  assert.equal(ui.getScreen(), 'title');
  ui.handleIntents(['confirm']);

  // Battle -> lobby, then setup and back.
  ui.handleIntents(['confirm']);
  assert.equal(ui.getScreen(), 'lobby');
  assert.equal(commands.at(-1).lobby.type, 'setMode');
  assert.equal(commands.at(-1).lobby.value, 'battle');
  walk(ui, ['down'], 3); // shared menu has Setup, Start and Back; three downs wrap to Setup
  ui.handleIntents(['confirm']);
  assert.equal(ui.getScreen(), 'setup');
  ui.handleIntents(['back']);
  assert.equal(ui.getScreen(), 'lobby');
  ui.handleIntents(['back']);
  assert.equal(ui.getScreen(), 'modeSelect');

  // Campaign -> stub, back.
  ui.handleIntents(['down']);
  ui.handleIntents(['confirm']);
  assert.equal(ui.getScreen(), 'campaign');
  assert.equal(commands.at(-1).lobby.type, 'setMode');
  assert.equal(commands.at(-1).lobby.value, 'campaign');
  ui.handleIntents(['back']);
  assert.equal(ui.getScreen(), 'modeSelect');

  // Online -> stub, back.
  walk(ui, ['down'], 2);
  ui.handleIntents(['confirm']);
  assert.equal(ui.getScreen(), 'online');
  ui.handleIntents(['back']);
  assert.equal(ui.getScreen(), 'modeSelect');

  // Options -> back to mode select.
  walk(ui, ['down'], 3);
  ui.handleIntents(['confirm']);
  assert.equal(ui.getScreen(), 'options');
  ui.handleIntents(['back']);
  assert.equal(ui.getScreen(), 'modeSelect');

  // Battle with a valid start config, then start -> HUD.
  const lobby = makeLobby({
    0: { kind: 'human', deviceId: 'kbd', ready: true },
    1: { kind: 'bot', deviceId: null, charId: 'pipla', ready: true },
    2: { kind: 'human', deviceId: 'pad', ready: true },
  });
  const config = checkedConfig();
  ui.setModel({ lobby, startConfig: config, devices: ['kbd', 'pad'] });
  ui.handleIntents(['confirm']);
  assert.equal(ui.getScreen(), 'lobby');
  walk(ui, ['down'], 1); // shared menu: Setup -> Start
  ui.handleIntents(['confirm']);
  assert.equal(ui.getScreen(), 'hud');
  const startCommand = commands.at(-1);
  assert.equal(startCommand.type, 'start');
  assert.deepEqual(startCommand.config, config);
  assert.deepEqual(validate('MatchConfig', startCommand.config), []);

  // HUD pause intent -> pause; back resumes.
  ui.handleIntents(['pause']);
  assert.equal(ui.getScreen(), 'pause');
  assert.equal(commands.at(-1).type, 'start');
  ui.handleIntents(['back']);
  assert.equal(ui.getScreen(), 'hud');
  assert.equal(commands.at(-1).type, 'resume');

  // Pause via pause intent again; Options returns to pause.
  ui.handleIntents(['pause']);
  assert.equal(ui.getScreen(), 'pause');
  walk(ui, ['down'], 2);
  ui.handleIntents(['confirm']);
  assert.equal(ui.getScreen(), 'options');
  ui.handleIntents(['back']);
  assert.equal(ui.getScreen(), 'pause');

  // Restart and Quit.
  ui.handleIntents(['down']);
  ui.handleIntents(['confirm']);
  assert.equal(ui.getScreen(), 'hud');
  assert.equal(commands.at(-1).type, 'restart');
  ui.handleIntents(['pause']);
  walk(ui, ['down'], 3);
  ui.handleIntents(['confirm']);
  assert.equal(ui.getScreen(), 'title');
  assert.equal(commands.at(-1).type, 'quit');

  // Results can be opened with showScreen; all three actions leave it.
  const result = {
    mode: 'battle', campaignId: null, stage: 0, cleared: false, winnerTeam: null, ticks: 900,
    medals: [], assisted: false, classicStats: false,
    players: [{ playerId: 0, charId: 'tuggs', hearts: 2, stats: makeState().players[0].stats,
      points: 100, kos: 1, ringOuts: 0, bonkKos: 0, bestChain: 2 }],
  };
  const view = makeView({ matchWinnerId: 0 });
  ui.showScreen('results', { result, view });
  assert.equal(ui.getScreen(), 'results');
  ui.handleIntents(['confirm']);
  assert.equal(ui.getScreen(), 'hud');
  assert.equal(commands.at(-1).type, 'restart');

  ui.showScreen('results', { result, view });
  ui.handleIntents(['down']);
  ui.handleIntents(['confirm']);
  assert.equal(ui.getScreen(), 'lobby');
  assert.equal(commands.at(-1).type, 'quit');

  ui.showScreen('results', { result, view });
  walk(ui, ['down'], 2);
  ui.handleIntents(['confirm']);
  assert.equal(ui.getScreen(), 'title');
  assert.equal(commands.at(-1).type, 'quit');

  assert.deepEqual(validateCommands(commands), []);
  for (const command of commands) {
    assert.deepEqual(
      Object.keys(command).sort(),
      ['config', 'key', 'lobby', 'relay', 'room', 'type', 'value'],
      `command ${command.type} must be a full UICommand`,
    );
    assert.equal(validate('UICommand', command).length, 0);
  }

  ui.dispose();
});

test('the same menus work by click', () => {
  const { document: doc, root } = createFakeDom();
  const commands = [];
  const ui = createUI({ root, onCommand: (command) => commands.push(command) });

  const titleRoot = screenRoot(root, 'ui-title');
  itemByLabel(titleRoot, 'Start').click();
  assert.equal(ui.getScreen(), 'modeSelect');

  const modeRoot = screenRoot(root, 'ui-mode-select');
  itemByLabel(modeRoot, 'Battle').click();
  assert.equal(ui.getScreen(), 'lobby');
  assert.equal(commands.at(-1).lobby.type, 'setMode');

  const config = checkedConfig();
  const lobby = makeLobby({
    0: { kind: 'human', deviceId: 'kbd', ready: true },
    1: { kind: 'bot', deviceId: null, charId: 'pipla', ready: true },
  });
  ui.setModel({ lobby, startConfig: config, devices: ['kbd'] });
  const lobbyRoot = screenRoot(root, 'ui-lobby');
  itemByLabel(lobbyRoot, 'Setup').click();
  assert.equal(ui.getScreen(), 'setup');
  const setupRoot = screenRoot(root, 'ui-setup');
  itemByLabel(setupRoot, 'Arena').click();
  assert.equal(commands.at(-1).lobby.type, 'setArena');
  assert.equal(commands.at(-1).lobby.value, 'tidelock');
  itemByLabel(setupRoot, 'Back').click();
  assert.equal(ui.getScreen(), 'lobby');
  itemByLabel(lobbyRoot, 'Start').click();
  assert.equal(ui.getScreen(), 'hud');
  assert.equal(commands.at(-1).type, 'start');

  // HUD Pause button -> pause -> Resume click.
  root.querySelector('.ui-hud__pause').click();
  assert.equal(ui.getScreen(), 'pause');
  itemByLabel(screenRoot(root, 'ui-pause'), 'Resume').click();
  assert.equal(ui.getScreen(), 'hud');
  assert.equal(commands.at(-1).type, 'resume');

  // Options rows cycle by click, and Back returns to pause.
  ui.handleIntents(['pause']);
  itemByLabel(screenRoot(root, 'ui-pause'), 'Options').click();
  assert.equal(ui.getScreen(), 'options');
  const optionsRoot = screenRoot(root, 'ui-options');
  itemByLabel(optionsRoot, 'Music volume').click();
  assert.equal(commands.at(-1).type, 'option');
  assert.equal(commands.at(-1).key, 'musicVolume');
  assert.equal(commands.at(-1).value, 0.8);
  itemByLabel(optionsRoot, 'Muted').click();
  assert.equal(commands.at(-1).key, 'muted');
  assert.equal(commands.at(-1).value, 1);
  itemByLabel(optionsRoot, 'Back').click();
  assert.equal(ui.getScreen(), 'pause');

  // Pause Quit -> title; results actions and stub backs work by click too.
  itemByLabel(screenRoot(root, 'ui-pause'), 'Quit').click();
  assert.equal(ui.getScreen(), 'title');
  const result = {
    mode: 'battle', campaignId: null, stage: 0, cleared: false, winnerTeam: null, ticks: 10,
    medals: [], assisted: false, classicStats: false, players: [],
  };
  ui.showScreen('results', { result, view: makeView() });
  itemByLabel(screenRoot(root, 'ui-results'), 'Lobby').click();
  assert.equal(ui.getScreen(), 'lobby');
  assert.equal(commands.at(-1).type, 'quit');

  ui.showScreen('results', { result, view: makeView() });
  itemByLabel(screenRoot(root, 'ui-results'), 'Rematch').click();
  assert.equal(ui.getScreen(), 'hud');
  assert.equal(commands.at(-1).type, 'restart');

  ui.showScreen('results', { result, view: makeView() });
  itemByLabel(screenRoot(root, 'ui-results'), 'Title').click();
  assert.equal(ui.getScreen(), 'title');
  assert.equal(commands.at(-1).type, 'quit');

  ui.handleIntents(['confirm']);
  itemByLabel(screenRoot(root, 'ui-mode-select'), 'Campaign').click();
  assert.equal(ui.getScreen(), 'campaign');
  itemByLabel(screenRoot(root, 'ui-campaign'), 'Back').click();
  assert.equal(ui.getScreen(), 'modeSelect');
  itemByLabel(screenRoot(root, 'ui-mode-select'), 'Online').click();
  assert.equal(ui.getScreen(), 'online');
  itemByLabel(screenRoot(root, 'ui-online'), 'Back').click();
  assert.equal(ui.getScreen(), 'modeSelect');
  itemByLabel(screenRoot(root, 'ui-mode-select'), 'Options').click();
  assert.equal(ui.getScreen(), 'options');
  itemByLabel(screenRoot(root, 'ui-options'), 'Back').click();
  assert.equal(ui.getScreen(), 'modeSelect');

  assert.deepEqual(validateCommands(commands), []);
  assert.ok(doc.createdCount > 0);
  ui.dispose();
});

test('title emits one option command per saved option on first showing only', () => {
  const { root } = createFakeDom();
  const storage = memoryStorage({
    [OPTIONS_STORAGE_KEY]: JSON.stringify({ musicVolume: 0.4, muted: 1, bogusKey: 9 }),
  });
  const commands = [];
  const ui = createUI({ root, storage, onCommand: (command) => commands.push(command) });
  assert.equal(ui.getScreen(), 'title');
  const options = commands.filter((command) => command.type === 'option');
  assert.equal(options.length, 2);
  const byKey = Object.fromEntries(options.map((command) => [command.key, command.value]));
  assert.deepEqual(byKey, { musicVolume: 0.4, muted: 1 });
  for (const command of options) {
    assert.equal(validate('UICommand', command).length, 0);
    assert.deepEqual(
      Object.keys(command).sort(),
      ['config', 'key', 'lobby', 'relay', 'room', 'type', 'value'],
    );
  }

  // Leaving and returning to title does not re-emit saved options.
  ui.handleIntents(['confirm']);
  assert.equal(ui.getScreen(), 'modeSelect');
  ui.handleIntents(['back']);
  assert.equal(ui.getScreen(), 'title');
  assert.equal(commands.filter((command) => command.type === 'option').length, 2);

  // A missing or corrupt storage emits nothing and still starts on the title.
  for (const bad of [null, memoryStorage({ [OPTIONS_STORAGE_KEY]: '{broken' })]) {
    const fresh = createFakeDom();
    const emitted = [];
    const freshUi = createUI({ root: fresh.root, storage: bad, onCommand: (c) => emitted.push(c) });
    assert.equal(freshUi.getScreen(), 'title');
    assert.equal(emitted.length, 0);
    freshUi.dispose();
  }
  ui.dispose();
});

test('handleIntents accepts plain intents and device-tagged entries', () => {
  const { root } = createFakeDom();
  const commands = [];
  const ui = createUI({ root, onCommand: (command) => commands.push(command) });
  ui.handleIntents(['confirm']);
  assert.equal(ui.getScreen(), 'modeSelect');
  ui.handleIntents([{ deviceId: 'pad-1', intent: 'confirm' }]);
  assert.equal(ui.getScreen(), 'lobby');
  const lobby = makeLobby({ 0: { kind: 'human', deviceId: 'kbd', ready: false } });
  ui.setModel({ lobby });
  // An unseated device that confirms joins with its device id.
  ui.handleIntents([{ deviceId: 'pad-2', intent: 'confirm' }]);
  assert.equal(commands.at(-1).type, 'lobby');
  assert.equal(commands.at(-1).lobby.type, 'join');
  assert.equal(commands.at(-1).lobby.value, 'pad-2');
  assert.equal(validate('UICommand', commands.at(-1)).length, 0);
  ui.dispose();
});
