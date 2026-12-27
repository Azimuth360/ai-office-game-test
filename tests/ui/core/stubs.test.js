import test from 'node:test';
import assert from 'node:assert/strict';

import { createUI } from '../../../src/ui/index.js';
import { el } from '../../../src/ui/dom.js';
import { createTitleScreen } from '../../../src/ui/screens/title.js';
import { createModeSelectScreen } from '../../../src/ui/screens/mode-select.js';
import { createPauseScreen } from '../../../src/ui/screens/pause.js';
import { createOptionsScreen } from '../../../src/ui/screens/options.js';
import { createLobbyScreen } from '../../../src/ui/lobby/index.js';
import { createPromptsOverlay } from '../../../src/ui/lobby/prompts.js';
import { createSetupPanelScreen } from '../../../src/ui/setup-panel/index.js';
import { createResultsScreen } from '../../../src/ui/results/index.js';
import { createCampaignScreen } from '../../../src/ui/campaign/index.js';
import { createOnlineScreen } from '../../../src/ui/online/index.js';
import { createOnlineOverlay } from '../../../src/ui/online/overlay.js';
import { createHudScreen } from '../../../src/ui/hud/index.js';
import { createObjectivePanel } from '../../../src/ui/hud/objective.js';
import { makeEvent } from '../../../src/contracts/events.js';
import { createFakeDom } from '../helpers/fake-dom.js';
import {
  itemByLabel, makeState, makeView, screenRoot,
} from '../helpers/fixtures.js';

function press(ui, intents, times = 1) {
  for (let i = 0; i < times; i += 1) ui.handleIntents(intents);
}

test('stub screens show a heading and a Back item; the setup panel opens from the lobby', () => {
  const { root } = createFakeDom();
  const ui = createUI({ root });
  ui.handleIntents(['confirm']); // title -> modeSelect

  // Campaign stub.
  press(ui, ['down'], 1);
  ui.handleIntents(['confirm']);
  assert.equal(ui.getScreen(), 'campaign');
  const campaignRoot = screenRoot(root, 'ui-campaign');
  assert.equal(campaignRoot.hidden, false);
  assert.equal(campaignRoot.querySelector('.ui-heading').textContent, 'Campaign');
  assert.ok(itemByLabel(campaignRoot, 'Back'));
  itemByLabel(campaignRoot, 'Back').click();
  assert.equal(ui.getScreen(), 'modeSelect');
  assert.equal(campaignRoot.hidden, true);

  // Online stub.
  press(ui, ['down'], 2);
  ui.handleIntents(['confirm']);
  assert.equal(ui.getScreen(), 'online');
  const onlineRoot = screenRoot(root, 'ui-online');
  assert.equal(onlineRoot.hidden, false);
  assert.equal(onlineRoot.querySelector('.ui-heading').textContent, 'Online');
  assert.ok(itemByLabel(onlineRoot, 'Back'));
  ui.handleIntents(['back']);
  assert.equal(ui.getScreen(), 'modeSelect');
  assert.equal(onlineRoot.hidden, true);

  // Setup panel reached from the lobby.
  ui.handleIntents(['confirm']); // Battle -> lobby
  assert.equal(ui.getScreen(), 'lobby');
  const lobbyRoot = screenRoot(root, 'ui-lobby');
  itemByLabel(lobbyRoot, 'Setup').click();
  assert.equal(ui.getScreen(), 'setup');
  const setupRoot = screenRoot(root, 'ui-setup');
  assert.equal(setupRoot.hidden, false);
  assert.equal(setupRoot.querySelector('.ui-heading').textContent, 'Setup');
  assert.ok(itemByLabel(setupRoot, 'Team mode'));
  assert.ok(itemByLabel(setupRoot, 'Back'));
  itemByLabel(setupRoot, 'Back').click();
  assert.equal(ui.getScreen(), 'lobby');
  assert.equal(setupRoot.hidden, true);

  ui.dispose();
});

test('both overlays are mounted on every screen and stay hidden when there is nothing to say', () => {
  const { root } = createFakeDom();
  const ui = createUI({ root });
  const layer = root.querySelector('.ui-overlay-layer');
  assert.ok(layer);
  const prompts = layer.querySelector('.ui-prompts');
  const online = layer.querySelector('.ui-online-overlay');
  assert.ok(prompts);
  assert.ok(online);
  assert.equal(prompts.hidden, true);
  assert.equal(online.hidden, true);

  const state = makeState();
  const view = makeView();
  const event = makeEvent('mutator_warned', 5, { mutatorId: 'moonBoots', ticks: 120 });
  for (const screen of ['title', 'modeSelect', 'lobby', 'setup', 'campaign', 'online', 'hud', 'pause', 'options', 'results']) {
    ui.showScreen(screen, screen === 'results' ? { result: null, view: null } : undefined);
    assert.equal(ui.getScreen(), screen);
    assert.equal(prompts.hidden, true, `prompts hidden on ${screen}`);
    assert.equal(online.hidden, true, `online overlay hidden on ${screen}`);
    assert.equal(prompts.parentNode, layer);
    assert.equal(online.parentNode, layer);
  }
  ui.setModel({ lobby: null });
  ui.update(state, view);
  ui.handleEvents([event]);
  assert.equal(prompts.hidden, true);
  assert.equal(online.hidden, true);

  // The objective stub lives inside the HUD and is hidden.
  ui.showScreen('hud');
  const hudRoot = screenRoot(root, 'ui-hud');
  const objective = hudRoot.querySelector('.ui-objective');
  assert.ok(objective);
  assert.equal(objective.hidden, true);
  assert.ok(hudRoot.contains(objective));
  ui.dispose();
});

test('overlay and objective factories return the documented shapes and start hidden', () => {
  const { document: doc } = createFakeDom();
  const ctx = { el: (tag, className, text) => el(doc, tag, className, text) };
  for (const factory of [createPromptsOverlay, createOnlineOverlay, createObjectivePanel]) {
    const panel = factory(ctx);
    assert.ok(panel.root);
    assert.equal(panel.root.hidden, true);
    assert.equal(typeof panel.refresh, 'function');
    assert.equal(typeof panel.update, 'function');
    assert.equal(typeof panel.handleEvents, 'function');
    assert.equal(panel.root.ownerDocument, doc);
  }
});

test('every screen factory takes ctx and returns the documented screen shape', () => {
  const { document: doc } = createFakeDom();
  const ctx = {
    el: (tag, className, text) => el(doc, tag, className, text),
    getModel: () => ({}),
    go() {},
    back() {},
    emit() {},
  };
  const factories = [
    ['title', createTitleScreen],
    ['modeSelect', createModeSelectScreen],
    ['lobby', createLobbyScreen],
    ['setup', createSetupPanelScreen],
    ['campaign', createCampaignScreen],
    ['online', createOnlineScreen],
    ['hud', createHudScreen],
    ['pause', createPauseScreen],
    ['results', createResultsScreen],
    ['options', createOptionsScreen],
  ];
  for (const [name, factory] of factories) {
    const screen = factory(ctx);
    assert.ok(screen.root, `${name} has a root`);
    assert.equal(screen.root.ownerDocument, doc, `${name} uses the owning document`);
    for (const method of ['enter', 'leave', 'onIntent', 'refresh']) {
      assert.equal(typeof screen[method], 'function', `${name}.${method}`);
    }
    if (name === 'hud') {
      assert.equal(typeof screen.update, 'function');
      assert.equal(typeof screen.handleEvents, 'function');
    }
  }
});
