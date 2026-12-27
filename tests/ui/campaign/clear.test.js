import test from 'node:test';
import assert from 'node:assert/strict';

import { createUI } from '../../../src/ui/index.js';
import { createFakeDom } from '../helpers/fake-dom.js';
import {
  itemByLabel, itemsIn, screenRoot, validateCommands, visibleText,
} from '../helpers/fixtures.js';
import {
  makeCampaignSet, makeProfile, makeResult,
} from './fixtures.js';

function openUi(commands = []) {
  const { root } = createFakeDom();
  const ui = createUI({ root, onCommand: (command) => commands.push(command) });
  ui.setModel({ campaigns: makeCampaignSet(), profile: makeProfile() });
  return { root, ui };
}

function clearData(over = {}, resultOver = {}) {
  return {
    result: makeResult(resultOver),
    stars: 2,
    unlocked: ['char:fenn', 'arena:wickwell', 'preset:megaOnly'],
    ...over,
  };
}

test('cleared stage view shows title, stars, medals, time against par and unlock lines', () => {
  const { root, ui } = openUi();
  ui.showScreen('campaign', clearData());
  const campaignRoot = screenRoot(root, 'ui-campaign');
  const text = visibleText(campaignRoot);
  assert.ok(text.includes('Stage clear'));
  assert.ok(text.includes('Trial 1'));
  assert.ok(text.includes('\u2605\u2605\u2606'));
  assert.ok(text.includes('2 of 3 stars'));
  assert.ok(text.includes('Medals: Swift, Bonk'));
  assert.ok(text.includes('Time 1:10'));
  assert.ok(text.includes('Par 1:30'));
  assert.ok(text.includes('New character: Fenn'));
  assert.ok(text.includes('New arena: Wickwell'));
  assert.ok(text.includes('New preset: Mega Only'));
  assert.ok(!text.includes('char:fenn'));
  assert.ok(!text.includes('arena:wickwell'));
  assert.ok(!text.includes('preset:megaOnly'));

  assert.equal(campaignRoot.querySelectorAll('.ui-campaign__unlock').length, 3);
  assert.ok(itemByLabel(campaignRoot, 'Next stage'));
  assert.ok(itemByLabel(campaignRoot, 'Play again'));
  assert.ok(itemByLabel(campaignRoot, 'Stage path'));
  assert.equal(itemByLabel(campaignRoot, 'Campaign complete'), null);
  ui.dispose();
});

test('clearing the last stage offers Campaign complete instead of Next stage', () => {
  const { root, ui } = openUi();
  ui.showScreen('campaign', clearData({ stars: 3 }, { stage: 2, ticks: 9000 }));
  const campaignRoot = screenRoot(root, 'ui-campaign');
  assert.ok(itemByLabel(campaignRoot, 'Campaign complete'));
  assert.equal(itemByLabel(campaignRoot, 'Next stage'), null);
  assert.ok(itemByLabel(campaignRoot, 'Play again'));
  assert.ok(itemByLabel(campaignRoot, 'Stage path'));
  assert.ok(visibleText(campaignRoot).includes('Trial 3'));
  assert.ok(visibleText(campaignRoot).includes('3 of 3 stars'));
  ui.dispose();
});

test('not-cleared stage view shows So close with Try again and Stage path', () => {
  const { root, ui } = openUi();
  ui.showScreen('campaign', clearData({ stars: 0, unlocked: [] }, { cleared: false, medals: [] }));
  const campaignRoot = screenRoot(root, 'ui-campaign');
  const text = visibleText(campaignRoot);
  assert.ok(text.includes('So close'));
  assert.ok(text.includes('0 of 3 stars'));
  assert.ok(text.includes('\u2606\u2606\u2606'));
  assert.ok(text.includes('Medals: none'));
  assert.ok(itemByLabel(campaignRoot, 'Try again'));
  assert.ok(itemByLabel(campaignRoot, 'Stage path'));
  assert.equal(itemByLabel(campaignRoot, 'Next stage'), null);
  assert.equal(itemByLabel(campaignRoot, 'Play again'), null);
  assert.equal(itemsIn(campaignRoot).length, 2);
  ui.dispose();
});

test('unlocks are shown once per session across enter and refresh, including unknown keys', () => {
  const commands = [];
  const { root, ui } = openUi(commands);
  ui.showScreen('campaign', clearData());
  let campaignRoot = screenRoot(root, 'ui-campaign');
  assert.equal(campaignRoot.querySelectorAll('.ui-campaign__unlock').length, 3);

  // A refresh keeps the lines that belong to the current view.
  ui.setModel({ profile: makeProfile({ unlocked: ['char:fenn'] }) });
  assert.equal(campaignRoot.querySelectorAll('.ui-campaign__unlock').length, 3);

  // A later enter with the same keys does not repeat them.
  ui.showScreen('campaign', clearData());
  assert.equal(campaignRoot.querySelectorAll('.ui-campaign__unlock').length, 0);
  assert.ok(!visibleText(campaignRoot).includes('New character: Fenn'));

  // New keys still show, old keys do not; unknown keys show their name part only.
  ui.showScreen('campaign', clearData({
    unlocked: ['char:fenn', 'char:gildy', 'mystery:goldStar'],
  }));
  const lines = campaignRoot.querySelectorAll('.ui-campaign__unlock').map((node) => node.textContent);
  assert.deepEqual(lines, ['New character: Gildy', 'New unlock: Gold Star (goldStar)']);
  const text = visibleText(campaignRoot);
  assert.ok(!text.includes('char:fenn'));
  assert.ok(!text.includes('mystery:goldStar'));
  assert.ok(!text.includes('undefined'));

  // Unknown or missing pieces never throw or print undefined.
  assert.doesNotThrow(() => {
    ui.showScreen('campaign', {
      result: { campaignId: 'missing', stage: 0, cleared: true },
      stars: null,
      unlocked: null,
    });
    ui.showScreen('campaign', { result: { cleared: false } });
  });
  campaignRoot = screenRoot(root, 'ui-campaign');
  assert.ok(!visibleText(campaignRoot).includes('undefined'));
  assert.ok(visibleText(campaignRoot).includes('So close'));
  ui.dispose();
});

test('clear actions emit valid stage commands, open the path and finish the campaign', () => {
  const commands = [];
  const { root, ui } = openUi(commands);
  ui.showScreen('campaign', clearData({ unlocked: [] }));
  const campaignRoot = screenRoot(root, 'ui-campaign');
  commands.length = 0;

  itemByLabel(campaignRoot, 'Next stage').click();
  assert.equal(ui.getScreen(), 'lobby');
  assert.deepEqual(commands.map((command) => command.lobby.type), [
    'setCampaign', 'setStage', 'setArena',
  ]);
  assert.equal(commands[0].lobby.value, 'three');
  assert.equal(commands[1].lobby.value, 1);
  assert.equal(commands[2].lobby.value, 'tidelock');
  assert.deepEqual(validateCommands(commands), []);

  // Play again repeats the cleared stage.
  commands.length = 0;
  ui.showScreen('campaign', clearData({ unlocked: [] }));
  itemByLabel(campaignRoot, 'Play again').click();
  assert.equal(ui.getScreen(), 'lobby');
  assert.equal(commands[1].lobby.value, 0);
  assert.equal(commands[2].lobby.value, 'mossgear');
  assert.deepEqual(validateCommands(commands), []);

  // Stage path returns to the path view for the same campaign.
  commands.length = 0;
  ui.showScreen('campaign', clearData({ unlocked: [] }));
  itemByLabel(campaignRoot, 'Stage path').click();
  assert.equal(ui.getScreen(), 'campaign');
  assert.equal(campaignRoot.querySelector('.ui-campaign__path').hidden, false);
  assert.equal(campaignRoot.querySelector('.ui-campaign__clear').hidden, true);
  assert.deepEqual(commands, []);

  // Campaign complete on the last stage returns to the campaign list.
  ui.showScreen('campaign', clearData({
    unlocked: [],
    result: makeResult({ stage: 2 }),
  }));
  itemByLabel(campaignRoot, 'Campaign complete').click();
  assert.equal(ui.getScreen(), 'campaign');
  assert.equal(campaignRoot.querySelector('.ui-campaign__list').hidden, false);
  assert.ok(itemByLabel(campaignRoot, 'Campaign three'));
  assert.deepEqual(commands, []);
  ui.dispose();
});
