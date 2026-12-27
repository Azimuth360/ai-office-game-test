// J6 coming-soon campaign UI: disabled boss stages, disabled Next stage, focus and [] parity.
import test from 'node:test';
import assert from 'node:assert/strict';

import { campaignRegistry } from '../../../src/campaigns/index.js';
import { unlockLine } from '../../../src/ui/campaign/format.js';
import { campaignStyleText } from '../../../src/ui/campaign/styles.js';
import { createUI } from '../../../src/ui/index.js';
import { createFakeDom } from '../helpers/fake-dom.js';
import {
  itemByLabel, itemsIn, screenRoot, validateCommands, visibleText,
} from '../helpers/fixtures.js';
import {
  makeCampaignSet, makeProfile, makeResult,
} from './fixtures.js';

/**
 * Opens the campaign screen from the title using intents only.
 *
 * @param {string[]} [commands] command collector
 * @returns {{root: object, ui: object}} runtime
 */
function openCampaignList(commands = []) {
  const { root } = createFakeDom();
  const ui = createUI({ root, onCommand: (command) => commands.push(command) });
  ui.handleIntents(['confirm']); // title -> modeSelect
  ui.handleIntents(['down']);
  ui.handleIntents(['confirm']); // Campaign -> campaign
  return { root, ui };
}

/**
 * Returns the focused menu item inside the campaign screen.
 *
 * @param {object} root fake document root
 * @returns {object|null} focused item node
 */
function focusedItem(root) {
  const campaignRoot = screenRoot(root, 'ui-campaign');
  return campaignRoot.querySelector('.ui-item--focused');
}

/**
 * Finds one path row whose label starts with `prefix`.
 *
 * @param {object} campaignRoot campaign screen root
 * @param {string} prefix label prefix
 * @returns {object|null} item node
 */
function pathRow(campaignRoot, prefix) {
  return itemsIn(campaignRoot).find(
    (item) => (item.querySelector('.ui-item__label')?.textContent ?? '').startsWith(prefix),
  ) ?? null;
}

/**
 * Builds clear-screen enter data for one fixture result.
 *
 * @param {object} over clear data overrides
 * @param {object} [resultOver] result overrides
 * @returns {object} clear screen data
 */
function clearData(over = {}, resultOver = {}) {
  return {
    result: makeResult({ campaignId: 'three', stage: 1, ...resultOver }),
    stars: 2,
    unlocked: [],
    ...over,
  };
}

test('a coming-soon stage is disabled in the path with the Coming soon hint and cannot be chosen', () => {
  const campaigns = makeCampaignSet();
  const commands = [];
  const { root, ui } = openCampaignList(commands);
  const profile = makeProfile({ stars: { 'four-1': 3, 'four-2': 1, 'four-3': 2 } });
  ui.setModel({ campaigns, profile, comingSoon: ['four-4'] });
  const campaignRoot = screenRoot(root, 'ui-campaign');
  itemByLabel(campaignRoot, 'Campaign four').click();
  commands.length = 0;

  const bossRow = pathRow(campaignRoot, '4. Trial 4');
  assert.ok(bossRow);
  assert.equal(bossRow.classList.contains('ui-item--disabled'), true);
  assert.ok(visibleText(bossRow).includes('Coming soon'));
  assert.equal(pathRow(campaignRoot, '1. Trial 1').classList.contains('ui-item--disabled'), false);

  // Focus skips the disabled boss stage and lands on an enabled row.
  const focused = focusedItem(root);
  assert.ok(focused);
  assert.equal(focused.classList.contains('ui-item--disabled'), false);
  assert.ok(!(focused.querySelector('.ui-item__label')?.textContent ?? '').includes('4. Trial 4'));

  bossRow.click();
  assert.equal(ui.getScreen(), 'campaign');
  assert.deepEqual(commands, []);
  ui.handleIntents(['confirm']);
  assert.equal(ui.getScreen(), 'campaign');
  assert.deepEqual(commands, []);

  // A locked coming-soon stage is also disabled and still explains Coming soon.
  ui.setModel({ campaigns, profile: makeProfile(), comingSoon: ['four-4'] });
  const lockedRoot = screenRoot(root, 'ui-campaign');
  const lockedBoss = pathRow(lockedRoot, '4. Trial 4');
  assert.equal(lockedBoss.classList.contains('ui-item--disabled'), true);
  assert.ok(visibleText(lockedBoss).includes('Coming soon'));
  assert.ok(visibleText(lockedBoss).includes('Clear the previous stage first'));
  ui.dispose();
});

test('the clear screen disables Next stage when the next stage is coming soon and focuses an enabled entry', () => {
  const campaigns = makeCampaignSet();
  const commands = [];
  const { root, ui } = openCampaignList(commands);
  ui.setModel({
    campaigns,
    profile: makeProfile({ stars: { 'three-1': 3, 'three-2': 2 } }),
    comingSoon: ['three-3'],
  });
  commands.length = 0;
  ui.showScreen('campaign', clearData());
  const campaignRoot = screenRoot(root, 'ui-campaign');
  const next = itemByLabel(campaignRoot, 'Next stage');
  assert.ok(next);
  assert.equal(next.classList.contains('ui-item--disabled'), true);
  assert.equal(next.querySelector('.ui-item__hint').textContent, 'Coming soon');
  assert.ok(visibleText(next).includes('Coming soon'));

  const focused = focusedItem(root);
  assert.ok(focused);
  assert.equal(focused.classList.contains('ui-item--disabled'), false);
  assert.equal(itemByLabel(campaignRoot, 'Play again'), focused);

  next.click();
  assert.equal(ui.getScreen(), 'campaign');
  assert.deepEqual(commands, []);
  ui.handleIntents(['confirm']);
  assert.equal(ui.getScreen(), 'campaign');
  assert.deepEqual(commands, []);
  ui.dispose();
});

test('with an empty comingSoon list the list, path and clear screens behave exactly as before', () => {
  const campaigns = makeCampaignSet();
  const commands = [];
  const { root, ui } = openCampaignList(commands);
  ui.setModel({
    campaigns,
    profile: makeProfile({ stars: { 'four-1': 3, 'three-1': 3, 'three-2': 2 } }),
    comingSoon: [],
  });
  const campaignRoot = screenRoot(root, 'ui-campaign');
  assert.equal(itemByLabel(campaignRoot, 'Campaign four').classList.contains('ui-item--disabled'), false);
  itemByLabel(campaignRoot, 'Campaign four').click();
  const focusedPath = focusedItem(root);
  assert.ok(focusedPath);
  assert.ok((focusedPath.querySelector('.ui-item__label')?.textContent ?? '').startsWith('2. Trial 2'));
  assert.ok(!visibleText(campaignRoot).includes('Coming soon'));

  commands.length = 0;
  ui.showScreen('campaign', clearData());
  const next = itemByLabel(campaignRoot, 'Next stage');
  assert.equal(next.classList.contains('ui-item--disabled'), false);
  assert.equal(next.querySelector('.ui-item__hint').textContent, '');
  assert.equal(focusedItem(root), next);
  next.click();
  assert.equal(ui.getScreen(), 'lobby');
  assert.deepEqual(commands.map((command) => command.lobby.type), [
    'setCampaign', 'setStage', 'setArena',
  ]);
  assert.deepEqual(validateCommands(commands), []);
  ui.dispose();
});

test('every campaign reward has a readable line without its raw key', () => {
  assert.equal(unlockLine('palette:cinderkettle'), 'New colours: Cinderkettle');
  assert.equal(unlockLine('campaign:grandwicks-clockloft'), 'New campaign: Grandwicks Clockloft');
  for (const campaign of campaignRegistry) {
    for (const stage of campaign.stages) {
      for (const key of stage.rewards) assert.doesNotMatch(unlockLine(key), /New unlock|\(/, key);
    }
  }
});

test('the campaign screen darkens the arena behind it, like the results screen', () => {
  assert.match(campaignStyleText(), /\.ui-campaign \{\s*background: var\(--fr-scrim\);/);
});
