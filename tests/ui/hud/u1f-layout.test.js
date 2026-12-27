import test from 'node:test';
import assert from 'node:assert/strict';

import { styleText } from '../../../src/ui/styles.js';
import { createUI } from '../../../src/ui/index.js';
import { ENUMS } from '../../../src/contracts/constants.js';
import { createFakeDom } from '../helpers/fake-dom.js';
import {
  itemByLabel, makeLobby, makeState, makeView, screenRoot, visibleText,
} from '../helpers/fixtures.js';
import { createLobbyApp } from '../lobby/app.js';

/**
 * Extracts the declaration block for one exact stylesheet selector.
 *
 * @param {string} css stylesheet text
 * @param {string} selector exact selector text
 * @returns {string} declarations inside the rule
 */
function ruleOf(css, selector) {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const match = new RegExp(`(?:^|\\n)${escaped}\\s*\\{([^}]*)\\}`).exec(css);
  assert.ok(match, `missing stylesheet rule for ${selector}`);
  return match[1];
}

/**
 * Reads the lower bound of a font-size declaration in pixels.
 *
 * @param {string} rule declaration block
 * @returns {number} minimum font size in px
 */
function minFontPx(rule) {
  const match = /font-size:\s*([^;]+);/.exec(rule);
  assert.ok(match, 'rule needs a font-size');
  const raw = match[1].trim();
  const clamp = /^clamp\(\s*([^,]+),/.exec(raw);
  const token = clamp ? clamp[1].trim() : raw;
  if (token.endsWith('rem')) return parseFloat(token) * 16;
  if (token.endsWith('px')) return parseFloat(token);
  if (token.endsWith('em')) return parseFloat(token) * 12;
  assert.fail(`unexpected font-size ${raw}`);
}

/**
 * Reads a pixel value for one exact declaration property from a block.
 *
 * @param {string} rule declaration block
 * @param {string} property property name
 * @returns {number} value in px
 */
function pxValue(rule, property) {
  const escaped = property.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const match = new RegExp(`(?:^|[;\\s])${escaped}:\\s*([0-9.]+)px`).exec(rule);
  assert.ok(match, `missing ${property} in px`);
  return parseFloat(match[1]);
}

/**
 * Returns the label of the focused menu row if there is one.
 *
 * @param {object} root results screen root
 * @returns {string} focused label, or an empty string
 */
function focusedLabel(root) {
  const item = root.querySelector('.ui-item--focused');
  if (!item) return '';
  const label = item.querySelector('.ui-item__label');
  return label ? label.textContent : '';
}

/**
 * Builds a result player entry with zeroed statistics.
 *
 * @param {object} [over] field overrides
 * @returns {object} result player entry
 */
function playerEntry(over = {}) {
  return {
    playerId: 0,
    charId: 'tuggs',
    hearts: 2,
    stats: { bombs: 1, fire: 0, speed: 0, kick: false, remote: false, megaCore: false, mini: 0 },
    points: 0,
    kos: 0,
    ringOuts: 0,
    bonkKos: 0,
    bestChain: 0,
    ...over,
  };
}

/**
 * Builds a minimal match result fixture.
 *
 * @param {object} [over] field overrides
 * @returns {object} result fixture
 */
function makeResult(over = {}) {
  return {
    mode: 'battle',
    campaignId: null,
    stage: 0,
    cleared: false,
    winnerTeam: null,
    ticks: 1234,
    medals: [],
    assisted: false,
    classicStats: false,
    players: [],
    ...over,
  };
}

test('HUD stylesheet places pause top right, panel above players and keeps HUD text at 12 px or more', () => {
  const css = styleText();

  const hud = ruleOf(css, '.ui-hud');
  assert.match(hud, /display:\s*grid/);
  assert.match(hud, /grid-template-rows:\s*auto\s+minmax\(0,\s*1fr\)\s+auto\s+auto/);

  const top = ruleOf(css, '.ui-hud__top');
  assert.match(top, /grid-row:\s*1/);
  assert.match(top, /justify-content:\s*center/);
  assert.match(top, /flex-wrap:\s*nowrap/);

  const pause = ruleOf(css, '.ui-hud__pause');
  assert.match(pause, /grid-row:\s*1/);
  assert.match(pause, /justify-self:\s*end/);
  assert.match(pause, /min-width:\s*44px/);
  assert.match(pause, /min-height:\s*44px/);

  const players = ruleOf(css, '.ui-hud__players');
  assert.match(players, /grid-row:\s*4/);
  assert.match(players, /display:\s*flex/);
  assert.match(players, /flex-wrap:\s*wrap/);
  assert.match(players, /justify-content:\s*center/);

  const bottom = ruleOf(css, '.ui-hud__bottom');
  assert.match(bottom, /grid-row:\s*3/);

  const hidden = ruleOf(css, '.ui-root [hidden]');
  assert.match(hidden, /display:\s*none\s*!important/);

  const player = ruleOf(css, '.ui-player');
  assert.match(player, /flex-direction:\s*column/);
  assert.match(player, /overflow:\s*hidden/);
  assert.match(player, /flex:\s*0\s+0\s+calc\([^;]*\/\s*4\)/);

  const line = ruleOf(css, '.ui-player__line');
  assert.match(line, /flex-wrap:\s*nowrap/);
  assert.match(line, /overflow:\s*hidden/);

  const name = ruleOf(css, '.ui-player__char');
  assert.match(name, /min-width:\s*0/);
  assert.match(name, /overflow:\s*hidden/);
  assert.match(name, /text-overflow:\s*ellipsis/);
  assert.match(name, /white-space:\s*nowrap/);

  const flag = ruleOf(css, '.ui-flag');
  assert.match(flag, /flex:\s*0\s+0\s+auto/);
  assert.match(flag, /white-space:\s*nowrap/);

  const hudFontSelectors = [
    '.ui-pill',
    '.ui-hud__timer',
    '.ui-hud__round',
    '.ui-hud__phase',
    '.ui-hud__pause',
    '.ui-player',
    '.ui-player__line',
    '.ui-player__seat',
    '.ui-player__shape',
    '.ui-player__char',
    '.ui-player__hearts',
    '.ui-player__wins',
    '.ui-flag',
    '.ui-hud__mutators',
    '.ui-mutator',
    '.ui-chain',
    '.ui-ring',
    '.ui-chain--tier-1',
    '.ui-chain--tier-2',
    '.ui-chain--tier-3',
    '.ui-chain--tier-4',
    '.ui-chain--tier-5',
    '.ui-chain--tier-6',
  ];
  for (const selector of hudFontSelectors) {
    const rule = ruleOf(css, selector);
    if (!rule.includes('font-size:')) continue;
    const size = minFontPx(rule);
    assert.ok(size >= 12, `${selector} text is at least 12 px, got ${size}`);
  }
});

test('results stylesheet fixes line height, list gap, dark scrollbar and scrim backgrounds', () => {
  const css = styleText();

  for (const selector of ['.ui-results', '.ui-pause']) {
    const rule = ruleOf(css, selector);
    assert.match(rule, /background:\s*var\(--fr-scrim\)/, `${selector} has the scrim background`);
  }

  const lists = /\.ui-results__lines,\s*\n\.ui-results__awards\s*\{([^}]*)\}/.exec(css);
  assert.ok(lists, 'missing player and award list rule');
  assert.ok(pxValue(lists[1], 'gap') <= 5, 'list gap is at most 5 px');
  assert.match(
    lists[1],
    /scrollbar-color:\s*var\(--fr-panel-raised\)\s+var\(--fr-panel\)/,
    'scrollbar uses the dark panel colours',
  );

  const lines = /\.ui-result-line,\s*\n\.ui-award-line,\s*\n\.ui-results__empty\s*\{([^}]*)\}/.exec(css);
  assert.ok(lines, 'missing result line rule');
  assert.ok(pxValue(lines[1], 'height') <= 34, 'result line height is at most 34 px');
  assert.ok(pxValue(lines[1], 'max-height') <= 34, 'result line max-height is at most 34 px');
  assert.ok(pxValue(lines[1], 'line-height') <= 34, 'result line line-height fits 34 px');
  assert.ok(minFontPx(lines[1]) >= 12, 'result line text is at least 12 px');

  const guide = ruleOf(css, '.ui-award-guide');
  assert.ok(minFontPx(guide) >= 12, 'award legend text is at least 12 px');
});

test('lobby cards hide the team badge and Team line in ffa, and switch them back on in teams and coop', () => {
  const seats = {
    0: {
      kind: 'human', deviceId: 'pad:0', charId: 'tuggs', team: 0,
      assist: 'off', ready: true,
    },
    1: {
      kind: 'bot', deviceId: null, charId: 'pipla', team: 1,
      assist: 'light', ready: true, difficulty: 'hard',
    },
  };
  const app = createLobbyApp({
    lobby: makeLobby(seats, { teamMode: 'ffa', botFill: true }),
    devices: ['pad:0'],
  });

  function assertBadges(hiddenCount, label) {
    const cards = app.seatCards();
    assert.equal(cards.length, 4, label);
    for (let index = 0; index < cards.length; index += 1) {
      const badge = cards[index].querySelector('.ui-seat-card__header .ui-team-badge');
      assert.ok(badge, `${label}: card ${index} has a header badge`);
      assert.equal(badge.hidden, hiddenCount, `${label}: card ${index} badge hidden state`);
    }
  }

  assertBadges(true, 'ffa');
  const ffaHuman = app.card(0);
  const ffaBot = app.card(1);
  assert.equal(ffaBot.querySelector('.ui-seat-card__team').hidden, true, 'ffa bot Team line is hidden');
  assert.equal(itemByLabel(ffaHuman, 'Team'), null, 'ffa human card has no Team row');
  assert.equal(visibleText(ffaBot).includes('Moon'), false);

  app.setLobby(makeLobby(seats, { teamMode: 'teams', botFill: true }));
  assertBadges(false, 'teams');
  const teamsHuman = app.card(0);
  const teamsBot = app.card(1);
  assert.ok(teamsHuman.querySelector('.ui-seat-card__header .ui-team-badge').textContent.includes('Sun'));
  assert.equal(teamsBot.querySelector('.ui-seat-card__team').hidden, false, 'teams bot Team line is visible');
  assert.ok(visibleText(teamsBot).includes('Moon'));
  assert.ok(itemByLabel(teamsHuman, 'Team'), 'teams human card exposes the Team row');

  app.setLobby(makeLobby(seats, { teamMode: 'coop', botFill: true }));
  assertBadges(false, 'coop');
  const coopBot = app.card(1);
  assert.equal(coopBot.querySelector('.ui-seat-card__team').hidden, false, 'coop bot Team line is visible');
  assert.ok(visibleText(coopBot).includes('Moon'));

  app.setLobby(makeLobby(seats, { teamMode: 'ffa', botFill: true }));
  assertBadges(true, 'ffa again');
  assert.equal(app.card(1).querySelector('.ui-seat-card__team').hidden, true, 'switching back hides the bot Team line');
  app.close();
});

test('results scroll the player list by a line in overflow and choose actions with left and right', () => {
  const { root } = createFakeDom();
  const ui = createUI({ root });
  const players = Array.from({ length: 8 }, (_, index) => playerEntry({
    playerId: index,
    charId: ENUMS.CharId[index % ENUMS.CharId.length],
    points: 100 - index,
  }));
  const awards = [
    { award: 'mvp', playerId: 0 },
    { award: 'edgeLord', playerId: 7 },
  ];
  const view = makeView({ matchWinnerId: 0, awards });
  ui.showScreen('results', { result: makeResult({ players }), view });

  const resultsRoot = screenRoot(root, 'ui-results');
  const list = resultsRoot.querySelector('.ui-results__lines');
  assert.equal(list.children.length, 8);
  assert.equal(list.scrollTop, 0);
  assert.equal(focusedLabel(resultsRoot), 'Rematch');

  ui.handleIntents(['down']);
  assert.equal(list.scrollTop, 38, 'down scrolls one 34 px line plus its 4 px gap');
  assert.equal(focusedLabel(resultsRoot), 'Rematch', 'scrolling does not move button focus');
  ui.handleIntents(['down']);
  assert.equal(list.scrollTop, 76);
  ui.handleIntents(['up']);
  assert.equal(list.scrollTop, 38);
  ui.handleIntents(['up']);
  assert.equal(list.scrollTop, 0);
  ui.handleIntents(['up']);
  assert.equal(list.scrollTop, 0, 'up at the top stays put');

  for (let index = 0; index < 6; index += 1) ui.handleIntents(['down']);
  assert.equal(list.scrollTop, 152, 'down stops after the four hidden lines');
  assert.equal(focusedLabel(resultsRoot), 'Rematch');

  ui.handleIntents(['right']);
  assert.equal(focusedLabel(resultsRoot), 'Lobby');
  ui.handleIntents(['right']);
  assert.equal(focusedLabel(resultsRoot), 'Title');
  ui.handleIntents(['left']);
  assert.equal(focusedLabel(resultsRoot), 'Lobby');
  ui.handleIntents(['confirm']);
  assert.equal(ui.getScreen(), 'lobby');

  // With four lines and awards all visible, up and down still move the button focus.
  ui.showScreen('results', {
    result: makeResult({ players: players.slice(0, 4) }),
    view: makeView({ matchWinnerId: 0, awards: [] }),
  });
  const fourRoot = screenRoot(root, 'ui-results');
  const fourList = fourRoot.querySelector('.ui-results__lines');
  assert.equal(fourList.children.length, 4);
  assert.equal(fourList.scrollTop, 0);
  ui.handleIntents(['down']);
  assert.equal(focusedLabel(fourRoot), 'Lobby');
  assert.equal(fourList.scrollTop, 0);
  ui.handleIntents(['down']);
  assert.equal(focusedLabel(fourRoot), 'Title');
  ui.handleIntents(['up']);
  assert.equal(focusedLabel(fourRoot), 'Lobby');
  ui.dispose();
});

test('two to eight active players update the pills with two fixed lines and a steady node count', () => {
  const { document: doc, root } = createFakeDom();
  const ui = createUI({ root });
  ui.showScreen('hud');
  const state = makeState();
  const view = makeView();
  for (let index = 0; index < state.players.length; index += 1) {
    state.players[index].active = index < 4;
  }
  ui.update(state, view);
  const created = doc.createdCount;
  const hudRoot = screenRoot(root, 'ui-hud');
  const firstFields = [
    'ui-player__seat', 'ui-player__shape', 'ui-player__char',
    'ui-player__hearts', 'ui-player__wins',
  ];
  const secondFields = ['ui-player__bombs', 'ui-player__fire', 'ui-player__speed'];

  for (let count = 2; count <= 8; count += 1) {
    for (let index = 0; index < state.players.length; index += 1) {
      state.players[index].active = index < count;
    }
    view.wins = state.players.map((_, index) => index % 3);
    ui.update(state, view);
    assert.equal(doc.createdCount, created, `${count} active players create no nodes`);

    const pills = hudRoot.querySelectorAll('.ui-player');
    assert.equal(pills.length, 8);
    const visible = pills.filter((pill) => !pill.hidden);
    assert.equal(visible.length, count);
    for (let index = 0; index < pills.length; index += 1) {
      assert.equal(pills[index].hidden, index >= count, `pill ${index + 1} hidden state at ${count}`);
    }
    for (const pill of visible) {
      const lines = pill.querySelectorAll('.ui-player__line');
      assert.equal(lines.length, 2, 'each pill has exactly two lines');
      assert.deepEqual(
        lines[0].children.map((node) => node.className.split(/\s+/)[0]),
        firstFields,
      );
      assert.equal(lines[1].children.length, 11);
      assert.deepEqual(
        lines[1].children.slice(0, 3).map((node) => node.className.split(/\s+/)[0]),
        secondFields,
      );
    }
  }
  ui.dispose();
});
