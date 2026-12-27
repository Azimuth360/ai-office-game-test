import test from 'node:test';
import assert from 'node:assert/strict';

import { styleText } from '../../../src/ui/styles.js';
import { ENUMS } from '../../../src/contracts/constants.js';
import { CHARACTER_REGISTRY } from '../../../src/contracts/characters.js';
import { ASSIST_HINTS } from '../../../src/ui/lobby/seat-card.js';
import { itemByLabel, makeLobby, visibleText } from '../helpers/fixtures.js';
import { createLobbyApp } from './app.js';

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
 * Reads the lower bound of a clamp() font-size declaration in pixels.
 *
 * @param {string} rule declaration block
 * @returns {number} minimum font size in px
 */
function minFontPx(rule) {
  const match = /font-size:\s*clamp\(\s*([^,]+),/.exec(rule);
  assert.ok(match, 'rule needs a clamp() font-size');
  const token = match[1].trim();
  if (token.endsWith('rem')) return parseFloat(token) * 16;
  if (token.endsWith('px')) return parseFloat(token);
  assert.fail(`unexpected font-size lower bound ${token}`);
}

test('card rows keep one line, 44 px steps, tight gaps, ellipsis values and 12 px text', () => {
  const css = styleText();

  const menu = ruleOf(css, '.ui-seat-card__menu');
  assert.match(menu, /gap:\s*4px/);
  assert.match(menu, /overflow:\s*visible/);

  const row = ruleOf(css, '.ui-seat-card__menu .ui-item');
  assert.match(row, /flex-wrap:\s*nowrap/);
  assert.match(row, /padding:\s*0[;\s]/);
  assert.match(row, /padding-top:\s*0/);
  assert.match(row, /padding-bottom:\s*0/);
  assert.match(row, /height:\s*44px/);

  const step = ruleOf(css, '.ui-seat-card__menu .ui-step');
  for (const prop of ['width', 'height', 'min-width', 'min-height']) {
    assert.match(step, new RegExp(`${prop}:\\s*44px`), `step ${prop} is 44px`);
  }
  assert.match(step, /padding:\s*0/);

  const value = ruleOf(css, '.ui-seat-card__menu .ui-item__value');
  assert.match(value, /min-width:\s*0/);
  assert.match(value, /overflow:\s*hidden/);
  assert.match(value, /text-overflow:\s*ellipsis/);
  assert.match(value, /white-space:\s*nowrap/);

  const hint = ruleOf(css, '.ui-seat-card__menu .ui-item__hint');
  assert.match(hint, /position:\s*absolute/);
  assert.match(hint, /height:\s*18px/);
  assert.match(hint, /overflow:\s*hidden/);
  assert.match(hint, /white-space:\s*nowrap/);

  const fontSelectors = [
    '.ui-seat-card',
    '.ui-seat-card__header',
    '.ui-seat-card__header .ui-team-badge',
    '.ui-seat-card__seat',
    '.ui-seat-card__device',
    '.ui-seat-card__open-title',
    '.ui-seat-card__open-note',
    '.ui-seat-card__char',
    '.ui-seat-card__archetype',
    '.ui-stat',
    '.ui-seat-card__line',
    '.ui-seat-card__menu .ui-item',
    '.ui-seat-card__menu .ui-item__hint',
    '.ui-seat-card__menu .ui-step',
    '.ui-team-badge',
  ];
  for (const selector of fontSelectors) {
    const size = minFontPx(ruleOf(css, selector));
    assert.ok(size >= 12, `${selector} text is at least 12 px, got ${size}`);
  }
});

test('shared menu stays one row, has hidden horizontal overflow and top prompts', () => {
  const css = styleText();

  const lobby = ruleOf(css, '.ui-lobby');
  assert.match(lobby, /overflow-x:\s*hidden/);

  const shared = ruleOf(css, '.ui-lobby__shared');
  assert.match(shared, /flex-direction:\s*row/);
  assert.match(shared, /flex-wrap:\s*nowrap/);
  assert.match(shared, /overflow-x:\s*hidden/);
  assert.match(shared, /padding:\s*6px/);

  const item = ruleOf(css, '.ui-lobby__shared .ui-item');
  assert.match(item, /flex-wrap:\s*nowrap/);
  assert.match(item, /height:\s*48px/);
  assert.match(item, /max-height:\s*48px/);
  assert.match(item, /padding-top:\s*0/);
  assert.match(item, /padding-bottom:\s*0/);

  const hint = ruleOf(css, '.ui-lobby__shared .ui-item__hint');
  assert.match(hint, /white-space:\s*nowrap/);
  assert.match(hint, /overflow:\s*hidden/);
  assert.match(hint, /text-overflow:\s*ellipsis/);

  const prompts = ruleOf(css, '.ui-prompts');
  assert.match(prompts, /justify-content:\s*flex-start/);
  assert.match(prompts, /padding-top:/);
});

test('results scroll their lists and keep the three actions unshrunk in one row', () => {
  const css = styleText();

  const results = ruleOf(css, '.ui-results');
  assert.match(results, /overflow:\s*hidden/);

  const lists = /\.ui-results__lines,\s*\n\.ui-results__awards\s*\{([^}]*)\}/.exec(css);
  assert.ok(lists, 'missing player and award list rule');
  assert.match(lists[1], /overflow-y:\s*auto/);
  assert.match(lists[1], /overflow-x:\s*hidden/);
  assert.match(lists[1], /min-height:\s*0/);
  assert.match(lists[1], /max-height:\s*clamp\(/);

  const actions = ruleOf(css, '.ui-results .ui-menu');
  assert.match(actions, /flex-shrink:\s*0/);
  assert.match(actions, /flex-direction:\s*row/);
  assert.match(actions, /flex-wrap:\s*nowrap/);
  assert.match(actions, /overflow:\s*visible/);

  const actionItem = ruleOf(css, '.ui-results .ui-menu .ui-item');
  assert.match(actionItem, /flex-wrap:\s*nowrap/);
  assert.match(actionItem, /max-height:\s*48px/);
});

test('a human card hides the repeated lines and puts its team badge in the header', () => {
  const lobby = makeLobby({
    0: {
      kind: 'human', deviceId: 'pad:0', charId: 'tuggs', team: 0,
      assist: 'full', ready: true,
    },
    1: {
      kind: 'bot', deviceId: null, charId: 'pipla', team: 1,
      assist: 'light', ready: true, difficulty: 'hard',
    },
  }, { teamMode: 'teams', botFill: true });
  const app = createLobbyApp({ lobby, devices: ['pad:0'] });
  const human = app.card(0);

  for (const line of ['colour', 'team', 'assist', 'ready']) {
    const node = human.querySelector(`.ui-seat-card__${line}`);
    assert.ok(node, `human card has the ${line} line node`);
    assert.equal(node.hidden, true, `human card hides the ${line} line`);
  }
  assert.equal(human.querySelector('.ui-seat-card__perk').hidden, false);
  assert.ok(visibleText(human).includes('Kettle Guard'));
  assert.ok(visibleText(human).includes('Bruiser'));

  const badge = human.querySelector('.ui-seat-card__header .ui-team-badge');
  assert.ok(badge, 'human team badge lives in the card header');
  assert.equal(badge.textContent, 'Sun');
  assert.ok(badge.classList.contains('ui-team-badge--sun'));
  assert.ok(badge.classList.contains('ui-team-badge--stripes'));

  assert.equal(human.querySelector('.ui-seat-card__menu').hidden, false);
  assert.ok(human.querySelectorAll('.ui-seat-card__menu .ui-item').length > 0);
  app.close();
});

test('a bot card shows the repeated lines and has no menu', () => {
  const lobby = makeLobby({
    0: { kind: 'human', deviceId: 'pad:0', charId: 'tuggs', team: 0, assist: 'off' },
    1: {
      kind: 'bot', deviceId: null, charId: 'pipla', team: 1,
      assist: 'light', ready: true, difficulty: 'hard',
    },
  }, { teamMode: 'teams', botFill: true });
  const app = createLobbyApp({ lobby, devices: ['pad:0'] });
  const bot = app.card(1);

  for (const line of ['colour', 'team', 'assist', 'ready']) {
    const node = bot.querySelector(`.ui-seat-card__${line}`);
    assert.ok(node, `bot card has the ${line} line node`);
    assert.equal(node.hidden, false, `bot card shows the ${line} line`);
  }
  const text = visibleText(bot);
  assert.ok(text.includes('Assist: Light'));
  assert.ok(text.includes('Moon'));
  assert.ok(text.includes('Bot difficulty: Hard'));

  assert.equal(bot.querySelector('.ui-seat-card__menu').hidden, true);
  assert.equal(bot.querySelectorAll('.ui-seat-card__menu .ui-item').length, 0);
  assert.equal(bot.querySelectorAll('.ui-item').length, 0);
  app.close();
});

test('every character archetype is shown as readable words', () => {
  const readable = {
    tuggs: 'Bruiser',
    pipla: 'Fast pumper',
    mox: 'Chain tactician',
    dob: 'Defender',
    fenn: 'Speedster',
    gildy: 'Heavy demolition',
  };
  const app = createLobbyApp({
    lobby: makeLobby({ 0: { kind: 'human', deviceId: 'pad:0', charId: 'tuggs' } }),
    devices: ['pad:0'],
  });
  for (const charId of ENUMS.CharId) {
    app.setLobby(makeLobby({
      0: { kind: 'human', deviceId: 'pad:0', charId },
    }, { botFill: false }));
    const card = app.card(0);
    const archetypeNode = card.querySelector('.ui-seat-card__archetype');
    assert.ok(archetypeNode, `missing archetype node for ${charId}`);
    assert.equal(archetypeNode.textContent, readable[charId]);
    assert.equal(archetypeNode.textContent.includes(CHARACTER_REGISTRY[charId].archetype), false);
    assert.match(archetypeNode.textContent, /^[A-Z]/);
    assert.ok(visibleText(card).includes(readable[charId]));
  }
  app.close();
});

test('the full assist sentence is only the focused Assist row hint and never moves the card', () => {
  const short = {
    handicap: 'Extra challenge',
    off: 'Standard',
    light: 'Light',
    full: 'Full',
  };
  const app = createLobbyApp({
    lobby: makeLobby({
      0: { kind: 'human', deviceId: 'pad:0', charId: 'tuggs', assist: 'full' },
    }, { botFill: false }),
    devices: ['pad:0'],
  });
  const card = app.card(0);
  const assistRow = itemByLabel(card, 'Assist');
  assert.ok(assistRow);
  const hint = assistRow.querySelector('.ui-item__hint');
  assert.ok(hint);

  // Unfocused: short value, no full sentence anywhere.
  assert.equal(hint.hidden, true);
  assert.equal(assistRow.querySelector('.ui-item__value').textContent, short.full);
  assert.equal(visibleText(card).includes(ASSIST_HINTS.full), false);

  // Focused: the full sentence appears as this row's hint.
  app.focusCardRow('pad:0', 0, 'Assist');
  assert.equal(hint.hidden, false);
  assert.equal(hint.textContent, ASSIST_HINTS.full);
  assert.ok(visibleText(card).includes(ASSIST_HINTS.full));

  // Moving focus away removes it again.
  app.press('down', 'pad:0');
  assert.equal(hint.hidden, true);
  assert.equal(visibleText(card).includes(ASSIST_HINTS.full), false);

  for (const level of ENUMS.AssistLevel) {
    app.setLobby(makeLobby({
      0: { kind: 'human', deviceId: 'pad:0', charId: 'tuggs', assist: level },
    }, { botFill: false }));
    app.focusCardRow('pad:0', 0, 'Assist');
    const row = itemByLabel(app.card(0), 'Assist');
    assert.equal(row.querySelector('.ui-item__value').textContent, short[level]);
    assert.equal(row.querySelector('.ui-item__hint').textContent, ASSIST_HINTS[level]);
    assert.equal(row.querySelector('.ui-item__hint').hidden, false);
  }
  app.close();
});
