import test from 'node:test';
import assert from 'node:assert/strict';

import { createUI } from '../../../src/ui/index.js';
import { CHARACTER_NAMES } from '../../../src/contracts/constants.js';
import { validate } from '../../../src/contracts/types.js';
import { createFakeDom } from '../helpers/fake-dom.js';
import {
  makeView, screenRoot, validateCommands,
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

test('results shows a winner, per-player lines and awards', () => {
  const { root } = createFakeDom();
  const ui = createUI({ root });
  const result = makeResult({
    players: [
      playerEntry({ playerId: 0, charId: 'tuggs', points: 250, kos: 2, ringOuts: 1, bonkKos: 3, bestChain: 4 }),
      playerEntry({ playerId: 1, charId: 'pipla', points: 500, kos: 3, ringOuts: 2, bonkKos: 1, bestChain: 6 }),
    ],
  });
  const view = makeView({
    matchWinnerId: 1,
    awards: [
      { award: 'mvp', playerId: 1 },
      { award: 'bonkArtist', playerId: 0 },
    ],
  });
  ui.showScreen('results', { result, view });
  const resultsRoot = screenRoot(root, 'ui-results');

  assert.equal(
    resultsRoot.querySelector('.ui-results__winner').textContent,
    `Winner: ${CHARACTER_NAMES.pipla}`,
  );
  const lines = resultsRoot.querySelectorAll('.ui-result-line');
  assert.equal(lines.length, 2);
  const first = lines[0].textContent;
  assert.ok(first.includes(CHARACTER_NAMES.tuggs));
  assert.ok(first.includes('Points 250'));
  assert.ok(first.includes('KOs 2'));
  assert.ok(first.includes('Ring-outs 1'));
  assert.ok(first.includes('Bonk KOs 3'));
  assert.ok(first.includes('Best chain 4'));
  assert.equal(first.includes('Points 500'), false);
  const second = lines[1].textContent;
  assert.ok(second.includes(CHARACTER_NAMES.pipla));
  assert.ok(second.includes('Points 500'));
  assert.ok(second.includes('KOs 3'));
  assert.ok(second.includes('Ring-outs 2'));
  assert.ok(second.includes('Bonk KOs 1'));
  assert.ok(second.includes('Best chain 6'));
  assert.ok(lines[1].classList.contains('ui-result-line--winner'));
  assert.ok(!lines[0].classList.contains('ui-result-line--winner'));

  const awards = resultsRoot.querySelectorAll('.ui-award-line');
  assert.equal(awards.length, 2);
  assert.equal(awards[0].textContent, `MVP: ${CHARACTER_NAMES.pipla}`);
  assert.equal(awards[1].textContent, `Bonk Artist: ${CHARACTER_NAMES.tuggs}`);
  ui.dispose();
});

test('results shows a team winner and falls back to result.winnerTeam', () => {
  const { root } = createFakeDom();
  const ui = createUI({ root });
  const result = makeResult({
    winnerTeam: 1,
    players: [
      playerEntry({ playerId: 0, charId: 'tuggs', points: 100 }),
      playerEntry({ playerId: 1, charId: 'pipla', points: 200 }),
    ],
  });
  const view = makeView({
    teamMode: 'teams',
    matchWinnerId: null,
    matchWinnerTeam: 1,
    awards: [{ award: 'chainBoss', playerId: 0 }],
  });
  ui.showScreen('results', { result, view });
  const resultsRoot = screenRoot(root, 'ui-results');
  assert.equal(resultsRoot.querySelector('.ui-results__winner').textContent, 'Team 2 wins');
  assert.ok(resultsRoot.classList.contains('ui-results'));
  assert.equal(
    resultsRoot.querySelector('.ui-award-line').textContent,
    `Chain Boss: ${CHARACTER_NAMES.tuggs}`,
  );

  // With no view winner fields, result.winnerTeam decides team winner too.
  const fallbackView = makeView({ teamMode: 'teams', matchWinnerTeam: null });
  ui.showScreen('results', { result: makeResult({ winnerTeam: 0, players: [] }), view: fallbackView });
  assert.equal(screenRoot(root, 'ui-results').querySelector('.ui-results__winner').textContent, 'Team 1 wins');
  ui.dispose();
});

test('results shows a draw and empty awards', () => {
  const { root } = createFakeDom();
  const ui = createUI({ root });
  const result = makeResult({
    winnerTeam: null,
    players: [playerEntry({ playerId: 0, points: 50 })],
  });
  const view = makeView({ matchWinnerId: null, matchWinnerTeam: null, awards: [] });
  ui.showScreen('results', { result, view });
  const resultsRoot = screenRoot(root, 'ui-results');
  assert.equal(resultsRoot.querySelector('.ui-results__winner').textContent, 'Draw');
  assert.ok(resultsRoot.querySelector('.ui-results__winner').classList.contains('ui-results__winner--draw'));
  assert.equal(resultsRoot.querySelectorAll('.ui-result-line').length, 1);
  assert.equal(resultsRoot.querySelectorAll('.ui-award-line').length, 0);
  assert.equal(resultsRoot.querySelector('.ui-results__empty').textContent, 'No awards');
  ui.dispose();
});

test('results tolerates missing and partial data', () => {
  const { root } = createFakeDom();
  const ui = createUI({ root });
  const missingCases = [
    undefined,
    {},
    { result: null, view: null },
    { result: { players: null }, view: null },
    { result: { players: [null, { charId: 'not-a-character', playerId: 3 }] }, view: null },
    { result: null, view: { awards: [{ award: 'mvp', playerId: 7 }, null] } },
  ];
  for (const data of missingCases) {
    assert.doesNotThrow(() => ui.showScreen('results', data));
    const resultsRoot = screenRoot(root, 'ui-results');
    assert.ok(resultsRoot, 'results screen still mounted');
    assert.ok(resultsRoot.querySelector('.ui-results__winner').textContent.length > 0);
  }
  // The partial player still gets a safe line with zeroed stats.
  ui.showScreen('results', { result: { players: [{ charId: 'not-a-character', playerId: 3 }] }, view: null });
  const line = screenRoot(root, 'ui-results').querySelector('.ui-result-line');
  assert.ok(line.textContent.includes('not-a-character'));
  assert.ok(line.textContent.includes('Points 0'));
  ui.dispose();
});

test('results actions emit valid commands and open the right screens', () => {
  const { root } = createFakeDom();
  const commands = [];
  const ui = createUI({ root, onCommand: (command) => commands.push(command) });
  const result = makeResult({ players: [playerEntry({ playerId: 0 })] });
  const view = makeView({ matchWinnerId: 0 });

  ui.showScreen('results', { result, view });
  ui.handleIntents(['confirm']);
  assert.equal(ui.getScreen(), 'hud');
  assert.equal(commands.at(-1).type, 'restart');
  assert.deepEqual(commands.at(-1).config, null);

  ui.showScreen('results', { result, view });
  ui.handleIntents(['down']);
  ui.handleIntents(['confirm']);
  assert.equal(ui.getScreen(), 'lobby');
  assert.equal(commands.at(-1).type, 'quit');

  ui.showScreen('results', { result, view });
  ui.handleIntents(['down', 'down']);
  ui.handleIntents(['confirm']);
  assert.equal(ui.getScreen(), 'title');
  assert.equal(commands.at(-1).type, 'quit');

  // Back on results is the Title action.
  ui.showScreen('results', { result, view });
  ui.handleIntents(['back']);
  assert.equal(ui.getScreen(), 'title');
  assert.equal(commands.at(-1).type, 'quit');

  assert.deepEqual(validateCommands(commands), []);
  for (const command of commands) {
    assert.deepEqual(
      Object.keys(command).sort(),
      ['config', 'key', 'lobby', 'relay', 'room', 'type', 'value'],
    );
    assert.equal(validate('UICommand', command).length, 0);
  }
  ui.dispose();
});
