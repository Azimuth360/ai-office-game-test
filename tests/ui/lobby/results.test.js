import test from 'node:test';
import assert from 'node:assert/strict';

import { createUI } from '../../../src/ui/index.js';
import {
  createMatchRules, createSlots, validate,
} from '../../../src/contracts/types.js';
import { createFakeDom } from '../helpers/fake-dom.js';
import {
  makeView, screenRoot, visibleText,
} from '../helpers/fixtures.js';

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

function makeBattleConfig(assists = []) {
  const slots = createSlots(['human', 'human', 'human', 'off']);
  for (let i = 0; i < assists.length; i += 1) slots[i].assist = assists[i];
  const config = {
    mode: 'battle',
    teamMode: 'ffa',
    arenaId: 'mossgear',
    seed: 0x51a7c0de,
    slots,
    roundsToWin: 3,
    campaignId: null,
    stage: 0,
    rules: createMatchRules(),
  };
  assert.deepEqual(validate('MatchConfig', config), []);
  return config;
}

test('results lists the four award names with short explanations and keeps the award lines', () => {
  const { root } = createFakeDom();
  const ui = createUI({ root });
  const result = makeResult({
    players: [
      playerEntry({ playerId: 0, charId: 'tuggs', points: 250 }),
      playerEntry({ playerId: 1, charId: 'pipla', points: 500 }),
    ],
  });
  const view = makeView({
    matchWinnerId: 1,
    awards: [{ award: 'mvp', playerId: 1 }, { award: 'edgeLord', playerId: 0 }],
  });
  ui.showScreen('results', { result, view });
  const resultsRoot = screenRoot(root, 'ui-results');

  // Existing award line text is unchanged.
  const lines = resultsRoot.querySelectorAll('.ui-award-line');
  assert.equal(lines.length, 2);
  assert.equal(lines[0].textContent, 'MVP: Pipla Lampwick');
  assert.equal(lines[1].textContent, 'Edge Lord: Tuggs Kettleby');

  const guides = resultsRoot.querySelectorAll('.ui-award-guide');
  assert.equal(guides.length, 4);
  const names = guides.map((guide) => guide.querySelector('.ui-award-guide__name').textContent);
  const notes = guides.map((guide) => guide.querySelector('.ui-award-guide__note').textContent);
  assert.deepEqual(names, ['MVP', 'Chain Boss', 'Bonk Artist', 'Edge Lord']);
  for (const note of notes) {
    assert.ok(typeof note === 'string' && note.length >= 6, `short explanation: ${note}`);
  }
  assert.equal(new Set(notes).size, 4);
  const allText = guides.map((guide) => guide.textContent).join(' | ');
  assert.match(allText, /points/i);
  assert.match(allText, /chain/i);
  assert.match(allText, /ricochet/i);
  assert.match(allText, /ring-outs/i);
  ui.dispose();
});

test('results shows a Classic Stats tag only when result.classicStats is true', () => {
  const { root } = createFakeDom();
  const ui = createUI({ root });
  const players = [playerEntry({ playerId: 0 })];
  const view = makeView({ matchWinnerId: 0 });

  ui.showScreen('results', { result: makeResult({ classicStats: true, players }), view });
  let resultsRoot = screenRoot(root, 'ui-results');
  const tag = resultsRoot.querySelector('.ui-results__tag--classic');
  assert.ok(tag);
  assert.equal(tag.hidden, false);
  assert.equal(tag.textContent, 'Classic Stats');
  assert.ok(visibleText(resultsRoot).includes('Classic Stats'));

  ui.showScreen('results', { result: makeResult({ classicStats: false, players }), view });
  resultsRoot = screenRoot(root, 'ui-results');
  const hiddenTag = resultsRoot.querySelector('.ui-results__tag--classic');
  assert.equal(hiddenTag.hidden, true);
  assert.equal(visibleText(resultsRoot).includes('Classic Stats'), false);

  ui.showScreen('results', { result: null, view: null });
  resultsRoot = screenRoot(root, 'ui-results');
  assert.equal(resultsRoot.querySelector('.ui-results__tag--classic').hidden, true);
  ui.dispose();
});

test('a team win shows the team name and patterned badge beside the unchanged winner text', () => {
  const { root } = createFakeDom();
  const ui = createUI({ root });
  const players = [playerEntry({ playerId: 0 }), playerEntry({ playerId: 1, charId: 'pipla' })];

  // Moon (team 1) wins.
  ui.showScreen('results', {
    result: makeResult({ winnerTeam: 1, players }),
    view: makeView({ teamMode: 'teams', matchWinnerTeam: 1, matchWinnerId: null }),
  });
  let resultsRoot = screenRoot(root, 'ui-results');
  assert.equal(resultsRoot.querySelector('.ui-results__winner').textContent, 'Team 2 wins');
  let teamRow = resultsRoot.querySelector('.ui-results__team');
  assert.equal(teamRow.hidden, false);
  let badge = teamRow.querySelector('.ui-team-badge');
  assert.equal(badge.textContent, 'Moon');
  assert.ok(badge.classList.contains('ui-team-badge--moon'));
  assert.ok(badge.classList.contains('ui-team-badge--dots'));
  assert.equal(badge.getAttribute('data-pattern'), 'dots');
  assert.ok(visibleText(resultsRoot).includes('Moon'));

  // Sun (team 0) wins with stripes.
  ui.showScreen('results', {
    result: makeResult({ winnerTeam: 0, players }),
    view: makeView({ teamMode: 'teams', matchWinnerTeam: 0, matchWinnerId: null }),
  });
  resultsRoot = screenRoot(root, 'ui-results');
  assert.equal(resultsRoot.querySelector('.ui-results__winner').textContent, 'Team 1 wins');
  teamRow = resultsRoot.querySelector('.ui-results__team');
  badge = teamRow.querySelector('.ui-team-badge');
  assert.equal(badge.textContent, 'Sun');
  assert.ok(badge.classList.contains('ui-team-badge--sun'));
  assert.ok(badge.classList.contains('ui-team-badge--stripes'));
  assert.equal(badge.getAttribute('data-pattern'), 'stripes');

  // A player win hides the team row.
  ui.showScreen('results', {
    result: makeResult({ winnerTeam: null, players }),
    view: makeView({ matchWinnerId: 0 }),
  });
  resultsRoot = screenRoot(root, 'ui-results');
  assert.equal(resultsRoot.querySelector('.ui-results__team').hidden, true);
  assert.equal(visibleText(resultsRoot).includes('Winning team'), false);
  ui.dispose();
});

test('results puts one neutral Assist on icon beside players whose startConfig slot has assist', () => {
  const { root } = createFakeDom();
  const ui = createUI({ root });
  const config = makeBattleConfig(['light', 'off', 'handicap']);
  ui.setModel({ startConfig: config });
  const result = makeResult({
    players: [
      playerEntry({ playerId: 0, charId: 'tuggs', points: 120 }),
      playerEntry({ playerId: 1, charId: 'pipla', points: 80 }),
      playerEntry({ playerId: 2, charId: 'mox', points: 60 }),
    ],
  });
  ui.showScreen('results', { result, view: makeView({ matchWinnerId: 0 }) });
  const resultsRoot = screenRoot(root, 'ui-results');
  const lines = resultsRoot.querySelectorAll('.ui-result-line');
  assert.equal(lines.length, 3);

  assert.ok(lines[0].textContent.includes('Points 120'));
  const firstFlag = lines[0].querySelector('.ui-assist-flag');
  assert.ok(firstFlag, 'light assist gets a flag');
  assert.equal(firstFlag.querySelector('.ui-assist-flag__label').textContent, 'Assist on');
  const icons = lines[0].querySelectorAll('.ui-assist-flag__icon');
  assert.equal(icons.length, 1);
  assert.equal(icons[0].getAttribute('aria-hidden'), 'true');
  assert.ok(icons[0].textContent.length > 0);
  assert.equal(firstFlag.getAttribute('aria-label'), 'Assist on');

  assert.equal(lines[1].querySelector('.ui-assist-flag'), null);

  const thirdFlag = lines[2].querySelector('.ui-assist-flag');
  assert.ok(thirdFlag, 'handicap is also an assist other than off');
  assert.equal(thirdFlag.querySelector('.ui-assist-flag__label').textContent, 'Assist on');

  // The screen picks up a later startConfig update too.
  ui.setModel({ startConfig: makeBattleConfig(['off', 'off', 'off']) });
  const refreshedLines = screenRoot(root, 'ui-results').querySelectorAll('.ui-result-line');
  for (const line of refreshedLines) {
    assert.equal(line.querySelector('.ui-assist-flag'), null);
  }
  ui.dispose();
});
