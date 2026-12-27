import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { createBattle } from '../../src/app/battle.js';
import { ENUMS } from '../../src/contracts/constants.js';
import { hashState } from '../../src/contracts/types.js';
import { createUI } from '../../src/ui/index.js';
import { createFakeDom } from '../ui/helpers/fake-dom.js';
import {
  createBattleHarness, createFakeInput, createFakeRenderer, realFactories,
} from './j2-helpers.js';
import { makeLobby, visibleText } from '../ui/helpers/fixtures.js';

const HINT_TEXT = 'Space, Enter or gamepad A: join and confirm. '
  + 'In play: move with WASD, arrows or stick, bomb with Space, Enter or A.';

/** Builds a ready two-human FFA lobby. */
function readyLobby(overrides = {}) {
  return makeLobby({
    0: {
      kind: 'human', deviceId: 'pad:0', charId: 'tuggs', palette: 0, team: 0, assist: 'off', ready: true,
    },
    1: {
      kind: 'human', deviceId: 'pad:1', charId: 'pipla', palette: 0, team: 1, assist: 'off', ready: true,
    },
  }, {
    mode: 'battle',
    teamMode: 'ffa',
    arenaId: 'mossgear',
    botFill: false,
    roundsToWin: 3,
    ...overrides,
  });
}

/**
 * Wraps listDevices so a test can make a known device disappear and come back while keeping
 * its input assignment, the way the real input manager keeps a seat assignment through a blip.
 *
 * @param {object} app J2 battle harness
 * @returns {{hide: (deviceId: string) => void, show: (deviceId: string) => void}} controls
 */
function deviceListControl(app) {
  const realListDevices = app.input.listDevices.bind(app.input);
  const hidden = new Set();
  app.input.listDevices = () => realListDevices().filter((deviceId) => !hidden.has(deviceId));
  return {
    hide(deviceId) { hidden.add(deviceId); },
    show(deviceId) { hidden.delete(deviceId); },
  };
}

/** Finds the visible prompt overlay text. */
function promptText(app) {
  const overlay = app.root.querySelector('.ui-prompts');
  return overlay ? visibleText(overlay) : '';
}

/** Starts a ready lobby match through the seat card's Start row. */
function startReadyMatch(app) {
  app.ui.showScreen('lobby');
  const card = app.root.querySelectorAll('.ui-lobby .ui-seat-card')[0];
  assert.ok(card, 'the lobby mounts seat cards');
  app.clickRow(card, 'Start');
  assert.equal(app.ui.getScreen(), 'hud');
  app.runUntil(() => app.battle.getMatch().getView().phase === 'playing', 1000);
  return app.battle.getMatch();
}

/**
 * Builds a battle app with a counting controls-hint element, using the real UI and J2 fakes.
 *
 * @param {{overlay?: object|null, lobby?: object}} [options] optional overlay and starting lobby
 * @returns {{battle: object, ui: object, input: object, root: object, controlsHint: object,
 *   writes: object}} app
 */
function createHintHarness(options = {}) {
  const input = createFakeInput();
  input.addDevice('pad:0');
  input.addDevice('pad:1');
  const renderer = createFakeRenderer();
  const { root } = createFakeDom();
  const writes = { hidden: 0, textContent: 0 };
  let hiddenValue = false;
  let textValue = '';
  const controlsHint = {};
  Object.defineProperty(controlsHint, 'hidden', {
    get: () => hiddenValue,
    set: (value) => { hiddenValue = value; writes.hidden += 1; },
  });
  Object.defineProperty(controlsHint, 'textContent', {
    get: () => textValue,
    set: (value) => { textValue = value; writes.textContent += 1; },
  });
  let battle = null;
  const ui = createUI({ root, onCommand: (command) => battle?.handleCommand(command) });
  battle = createBattle({
    input,
    renderer,
    ui,
    seedSource: () => 0x51a7c0de,
    factories: realFactories(),
    controlsHint,
    overlay: options.overlay ?? null,
    lobby: options.lobby,
  });
  return { battle, ui, input, root, controlsHint, writes };
}

/** Clicks the Start row on seat 0's card. */
function clickStart(app) {
  const card = app.root.querySelectorAll('.ui-lobby .ui-seat-card')[0];
  assert.ok(card, 'the lobby mounts seat cards');
  const row = card.querySelectorAll('.ui-item').find(
    (item) => (item.querySelector('.ui-item__label')?.textContent ?? '') === 'Start',
  );
  assert.ok(row, 'seat 0 has a Start row');
  row.click();
}

test('a device that leaves and returns in the lobby shows both prompts and sends one model per change', (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'] });
  t.after(() => t.mock.timers.reset());
  const app = createBattleHarness({ devices: ['pad:0', 'pad:1'], lobby: readyLobby() });
  app.ui.showScreen('lobby');
  const devices = deviceListControl(app);
  const before = app.setModelCalls.length;

  devices.hide('pad:0');
  app.advance(1);
  assert.equal(app.setModelCalls.length, before + 1, 'one model update when a device leaves');
  assert.deepEqual(app.getModel().devices, ['pad:1']);
  assert.equal(app.root.querySelector('.ui-prompts').hidden, false);
  assert.ok(promptText(app).includes('Gamepad 1 lost'));
  assert.ok(promptText(app).includes('10 s left'));

  const afterLeave = app.setModelCalls.length;
  app.advance(100);
  assert.equal(app.setModelCalls.length, afterLeave, '100 quiet frames send no model');

  devices.show('pad:0');
  app.advance(1);
  assert.equal(app.setModelCalls.length, afterLeave + 1, 'one model update when the device returns');
  assert.deepEqual(app.getModel().devices, ['pad:0', 'pad:1']);
  assert.ok(promptText(app).includes('Welcome back'));
  assert.equal(promptText(app).includes('lost'), false);
  assert.equal(app.battle.getLobby().seats[0].kind, 'human');
  assert.equal(app.battle.getLobby().seats[0].deviceId, 'pad:0');

  const afterReturn = app.setModelCalls.length;
  app.advance(100);
  assert.equal(app.setModelCalls.length, afterReturn, 'quiet frames after the return send no model');
  app.battle.dispose();
});

test('a device blip during a match keeps the same seat and the same match hash as neutral input', (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'] });
  t.after(() => t.mock.timers.reset());
  const lostApp = createBattleHarness({ devices: ['pad:0', 'pad:1'], lobby: readyLobby() });
  const neutralApp = createBattleHarness({ devices: ['pad:0', 'pad:1'], lobby: readyLobby() });
  const lostMatch = startReadyMatch(lostApp);
  const neutralMatch = startReadyMatch(neutralApp);
  assert.equal(lostMatch.getState().tick, neutralMatch.getState().tick);
  assert.equal(hashState(lostMatch.snapshot()), hashState(neutralMatch.snapshot()));

  const devices = deviceListControl(lostApp);
  const before = lostApp.setModelCalls.length;
  devices.hide('pad:0');
  lostApp.advance(1);
  neutralApp.advance(1);
  assert.equal(lostApp.setModelCalls.length, before + 1, 'one model update on the loss');
  assert.ok(promptText(lostApp).includes('Gamepad 1 lost'));
  assert.equal(hashState(lostMatch.snapshot()), hashState(neutralMatch.snapshot()));

  const afterLeave = lostApp.setModelCalls.length;
  lostApp.advance(100);
  neutralApp.advance(100);
  assert.equal(lostApp.setModelCalls.length, afterLeave, '100 quiet frames send no model');
  assert.equal(hashState(lostMatch.snapshot()), hashState(neutralMatch.snapshot()));

  devices.show('pad:0');
  lostApp.advance(1);
  neutralApp.advance(1);
  assert.equal(lostApp.setModelCalls.length, afterLeave + 1, 'one model update on the return');
  assert.ok(promptText(lostApp).includes('Welcome back'));
  assert.equal(hashState(lostMatch.snapshot()), hashState(neutralMatch.snapshot()));
  assert.equal(lostApp.battle.getMatch(), lostMatch, 'the running match is unchanged');
  assert.equal(lostApp.input.assignments.get(0), 'pad:0', 'the seat assignment survived');
  assert.equal(lostMatch.getState().players[0].active, true);
  assert.equal(lostMatch.getState().players[0].kind, 'human');

  // The returned device still drives seat 0's character.
  const startX = lostMatch.getState().players[0].pos.x;
  lostApp.input.hold('pad:0', 1, 0);
  lostApp.advance(12);
  assert.ok(lostMatch.getState().players[0].pos.x !== startX, 'the returning device moves its seat');
  assert.equal(hashState(lostMatch.snapshot()) !== hashState(neutralMatch.snapshot()), true);
  lostApp.battle.dispose();
  neutralApp.battle.dispose();
});

test('a lost device frees only its lobby seat after the deadline; the running match keeps the player', (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'] });
  t.after(() => t.mock.timers.reset());
  const app = createBattleHarness({ devices: ['pad:0', 'pad:1'], lobby: readyLobby() });
  const match = startReadyMatch(app);
  const devices = deviceListControl(app);
  devices.hide('pad:0');
  app.advance(1);
  assert.ok(promptText(app).includes('Gamepad 1 lost'));
  assert.equal(app.battle.getLobby().seats[0].kind, 'human');

  t.mock.timers.tick(10000);
  assert.equal(app.battle.getLobby().seats[0].kind, 'off', 'the deadline frees seat 0 in the lobby');
  assert.equal(app.battle.getMatch(), match, 'the running match is not replaced');
  assert.equal(match.getState().players[0].active, true, 'the running match keeps its player');
  assert.equal(match.getState().players[0].kind, 'human');
  assert.equal(app.battle.getConfig().slots[0].kind, 'human');
  assert.equal(app.battle.getLobby().seats[1].kind, 'human');
  assert.equal(app.getModel().startConfig, null, 'the freed lobby cannot build the next match as-is');

  // The returning device still plays on in its old running seat.
  devices.show('pad:0');
  app.advance(1);
  assert.equal(app.input.assignments.get(0), 'pad:0');
  const startX = match.getState().players[0].pos.x;
  app.input.hold('pad:0', 1, 0);
  app.advance(12);
  assert.ok(match.getState().players[0].pos.x !== startX, 'the returned device plays on in seat 0');
  assert.equal(app.battle.getMatch(), match);
  app.battle.dispose();
});

test('the controls hint is shown on the title only and is written only when that changes', () => {
  const html = readFileSync(new URL('../../index.html', import.meta.url), 'utf8');
  assert.ok(html.includes(`<div id="controls-hint">${HINT_TEXT}</div>`), 'index.html has the new text');

  const app = createHintHarness();
  assert.equal(app.ui.getScreen(), 'title');
  assert.equal(app.controlsHint.hidden, false);
  assert.equal(app.controlsHint.textContent, HINT_TEXT);

  const afterInit = { ...app.writes };
  app.battle.advance(1000 / 60);
  app.battle.advance(1000 / 60);
  assert.deepEqual(app.writes, afterInit, 'a quiet title frame rewrites nothing');

  const nonTitleScreens = ENUMS.Screen.filter((screen) => screen !== 'title');
  let changed = false;
  for (const screen of nonTitleScreens) {
    app.ui.showScreen(screen);
    app.battle.advance(1000 / 60);
    assert.equal(app.controlsHint.hidden, true, `${screen} hides the hint`);
    assert.equal(app.controlsHint.textContent, HINT_TEXT, `${screen} keeps the text`);
    if (!changed) {
      changed = true;
      const writesAfterFirst = { ...app.writes };
      assert.equal(writesAfterFirst.hidden, afterInit.hidden + 1);
      assert.equal(writesAfterFirst.textContent, afterInit.textContent + 1);
    } else {
      assert.equal(app.writes.hidden, afterInit.hidden + 1, `${screen} reuses the hidden state`);
      assert.equal(app.writes.textContent, afterInit.textContent + 1, `${screen} rewrites no text`);
    }
  }
  const afterHidden = { ...app.writes };
  for (let i = 0; i < 100; i += 1) app.battle.advance(1000 / 60);
  assert.deepEqual(app.writes, afterHidden, 'quiet non-title frames rewrite nothing');

  app.ui.showScreen('title');
  app.battle.advance(1000 / 60);
  assert.equal(app.controlsHint.hidden, false);
  assert.equal(app.controlsHint.textContent, HINT_TEXT);
  assert.equal(app.writes.hidden, afterHidden.hidden + 1);
  assert.equal(app.writes.textContent, afterHidden.textContent + 1);
  const afterShow = { ...app.writes };
  for (let i = 0; i < 100; i += 1) app.battle.advance(1000 / 60);
  assert.deepEqual(app.writes, afterShow, 'quiet title frames after returning rewrite nothing');
  app.battle.dispose();
});

test('#debug-overlay is hidden unless ?debug=1 and updates only when the parameter enables it', () => {
  const html = readFileSync(new URL('../../index.html', import.meta.url), 'utf8');
  assert.match(
    html,
    /<div id="debug-overlay"[^>]*\bhidden\b[^>]*>/,
    'the overlay starts hidden in index.html',
  );
  const main = readFileSync(new URL('../../src/main.js', import.meta.url), 'utf8');
  assert.match(main, /new URLSearchParams\(search\)\.get\('debug'\)\s*===\s*'1'/);
  assert.match(main, /debugOverlay\.hidden\s*=\s*!debug/);
  assert.match(main, /overlay:\s*debug\s*\?\s*debugOverlay\s*:\s*null/);

  const enabledOverlay = { textContent: '' };
  const enabled = createHintHarness({ overlay: enabledOverlay, lobby: readyLobby() });
  enabled.ui.showScreen('lobby');
  clickStart(enabled);
  assert.equal(enabled.ui.getScreen(), 'hud');
  enabled.battle.advance(1000 / 60);
  assert.match(enabledOverlay.textContent, /^tick /);
  assert.match(enabledOverlay.textContent, /draw 7$/);
  enabled.battle.dispose();

  const disabled = createHintHarness({ overlay: null, lobby: readyLobby() });
  disabled.ui.showScreen('lobby');
  clickStart(disabled);
  assert.equal(disabled.ui.getScreen(), 'hud');
  assert.doesNotThrow(() => disabled.battle.advance(1000 / 60));
  assert.equal(disabled.controlsHint.textContent, HINT_TEXT);
  disabled.battle.dispose();
});
