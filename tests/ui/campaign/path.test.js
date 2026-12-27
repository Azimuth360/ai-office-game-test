import test from 'node:test';
import assert from 'node:assert/strict';

import { createUI } from '../../../src/ui/index.js';
import { createFakeDom } from '../helpers/fake-dom.js';
import {
  itemByLabel, itemLabel, itemsIn, screenRoot, validateCommands, visibleText,
} from '../helpers/fixtures.js';
import {
  makeCampaign, makeCampaignSet, makeProfile, progressProfile,
} from './fixtures.js';

function openCampaignList(commands = []) {
  const { root } = createFakeDom();
  const ui = createUI({ root, onCommand: (command) => commands.push(command) });
  ui.handleIntents(['confirm']); // title -> modeSelect
  ui.handleIntents(['down']);
  ui.handleIntents(['confirm']); // Campaign -> campaign
  return { root, ui };
}

function focusedItem(campaignRoot) {
  return itemsIn(campaignRoot).find((item) => item.classList.contains('ui-item--focused')) ?? null;
}

test('stage path shows number, title, arena, goal, par, stars and remaining rewards', () => {
  const campaigns = makeCampaignSet();
  const profile = makeProfile({
    unlocked: ['char:fenn'],
    stars: { 'four-1': 3 },
  });
  const { root, ui } = openCampaignList();
  ui.setModel({ campaigns, profile });
  const campaignRoot = screenRoot(root, 'ui-campaign');
  itemByLabel(campaignRoot, 'Campaign four').click();
  assert.equal(ui.getScreen(), 'campaign');

  const pathRoot = campaignRoot.querySelector('.ui-campaign__path');
  assert.equal(pathRoot.hidden, false);
  assert.equal(campaignRoot.querySelector('.ui-campaign__list').hidden, true);
  const items = itemsIn(campaignRoot);
  assert.equal(items.length, 5); // 4 stages + Back

  const stage1 = items[0];
  assert.ok(itemLabel(stage1).includes('1. Trial 1'));
  const text1 = visibleText(stage1);
  assert.ok(text1.includes('Mossgear Terrace'));
  assert.ok(text1.includes('Last crew standing'));
  assert.ok(text1.includes('Par 1:30'));
  assert.ok(text1.includes('\u2605\u2605\u2605'));
  assert.ok(text1.includes('3 of 3 stars'));
  // char:fenn is unlocked, so it is no longer a reward still to earn.
  assert.ok(!text1.includes('Fenn'));
  assert.ok(text1.includes('Rewards:'));

  const stage2 = visibleText(items[1]);
  assert.ok(stage2.includes('Tidelock Baths'));
  assert.ok(stage2.includes('Break 40 points of structures'));
  assert.ok(stage2.includes('Par 1:40'));
  assert.ok(stage2.includes('\u2606\u2606\u2606'));
  assert.ok(stage2.includes('0 of 3 stars'));
  assert.ok(stage2.includes('arena: Wickwell'));

  const stage3 = visibleText(items[2]);
  assert.ok(stage3.includes('Cinderkettle Foundry'));
  assert.ok(stage3.includes('Survive 90 seconds'));
  assert.ok(stage3.includes('Par 1:50'));
  assert.ok(stage3.includes('preset: Mega Only'));

  const stage4 = visibleText(items[3]);
  assert.ok(stage4.includes('Nullspire Citadel'));
  assert.ok(stage4.includes('Defeat Overwick'));
  assert.ok(stage4.includes('Par 2:00'));
  assert.ok(stage4.includes('character: Gildy'));
  ui.dispose();
});

test('continue focus lands on the first open stage without a clear, and all-cleared focuses the first', () => {
  const campaigns = makeCampaignSet();
  const { root, ui } = openCampaignList();

  // Four-stage campaign: stage 1 cleared, stages 2-4 open in order, focus lands on stage 2.
  ui.setModel({
    campaigns,
    profile: makeProfile({ stars: { 'four-1': 3 } }),
  });
  let campaignRoot = screenRoot(root, 'ui-campaign');
  itemByLabel(campaignRoot, 'Campaign four').click();
  let focused = focusedItem(campaignRoot);
  assert.ok(focused);
  assert.ok(itemLabel(focused).includes('2. Trial 2'));
  assert.ok(itemLabel(focused).includes('Continue'));

  // Back goes to the list, then back leaves the screen for the previous screen.
  ui.handleIntents(['back']);
  assert.equal(campaignRoot.querySelector('.ui-campaign__list').hidden, false);
  assert.equal(campaignRoot.querySelector('.ui-campaign__path').hidden, true);
  assert.equal(ui.getScreen(), 'campaign');
  ui.handleIntents(['back']);
  assert.equal(ui.getScreen(), 'modeSelect');

  // All stages cleared: focus lands on stage 1 and no later row claims Continue.
  ui.handleIntents(['confirm']); // modeSelect -> campaign
  ui.setModel({
    campaigns,
    profile: makeProfile({
      stars: { 'three-1': 1, 'three-2': 2, 'three-3': 3 },
    }),
  });
  campaignRoot = screenRoot(root, 'ui-campaign');
  itemByLabel(campaignRoot, 'Campaign three').click();
  focused = focusedItem(campaignRoot);
  assert.ok(focused);
  assert.ok(itemLabel(focused).startsWith('1. Trial 1'));
  assert.equal(itemsIn(campaignRoot).some((item) => itemLabel(item).includes('Continue')), false);
  ui.dispose();
});

test('choosing an open stage emits setCampaign, setStage, setArena in order then opens lobby', () => {
  const campaigns = makeCampaignSet();
  const commands = [];
  const { root, ui } = openCampaignList(commands);
  ui.setModel({
    campaigns,
    profile: makeProfile({ stars: { 'eight-1': 0 } }),
  });
  const campaignRoot = screenRoot(root, 'ui-campaign');
  itemByLabel(campaignRoot, 'Campaign eight').click();
  commands.length = 0;

  // A 0-star clear still opens the next stage.
  const focused = focusedItem(campaignRoot);
  assert.ok(itemLabel(focused).includes('2. Trial 2'));
  assert.ok(itemLabel(focused).includes('Continue'));
  ui.handleIntents(['confirm']);
  assert.equal(ui.getScreen(), 'lobby');
  assert.deepEqual(commands.map((command) => command.lobby.type), [
    'setCampaign', 'setStage', 'setArena',
  ]);
  assert.equal(commands[0].lobby.value, 'eight');
  assert.equal(commands[1].lobby.value, 1);
  assert.equal(commands[2].lobby.value, 'tidelock');
  assert.deepEqual(validateCommands(commands), []);
  ui.dispose();
});

test('locked stages emit nothing by click or confirm, while stage 1 is always open', () => {
  const campaigns = [makeCampaign('four', 4)];
  const commands = [];
  const { root, ui } = openCampaignList(commands);
  ui.setModel({ campaigns, profile: makeProfile() });
  const campaignRoot = screenRoot(root, 'ui-campaign');
  itemByLabel(campaignRoot, 'Campaign four').click();
  commands.length = 0;

  const items = itemsIn(campaignRoot);
  assert.equal(items[0].classList.contains('ui-item--disabled'), false);
  assert.equal(items[1].classList.contains('ui-item--disabled'), true);
  assert.ok(visibleText(items[1]).includes('Clear the previous stage first'));
  items[1].click();
  assert.equal(ui.getScreen(), 'campaign');
  assert.deepEqual(commands, []);

  // The click focused the locked second stage; confirm still emits nothing.
  const focused = focusedItem(campaignRoot);
  assert.ok(itemLabel(focused).includes('2. Trial 2'));
  assert.equal(focused.classList.contains('ui-item--disabled'), true);
  ui.handleIntents(['confirm']);
  assert.equal(ui.getScreen(), 'campaign');
  assert.deepEqual(commands, []);
  assert.deepEqual(validateCommands(commands), []);
  ui.dispose();
});

test('the eight-stage path scrolls in its own box and focuses rows into view when supported', () => {
  const campaigns = makeCampaignSet();
  const { root, ui } = openCampaignList();
  ui.setModel({ campaigns, profile: makeProfile() });
  const campaignRoot = screenRoot(root, 'ui-campaign');
  itemByLabel(campaignRoot, 'Campaign eight').click();

  const pathRoot = campaignRoot.querySelector('.ui-campaign__path');
  const scroll = pathRoot.querySelector('.ui-campaign__path-scroll');
  assert.ok(scroll);
  assert.equal(itemsIn(campaignRoot).length, 9);
  assert.ok(pathRoot.querySelector('.ui-campaign__path-header'));
  assert.ok(itemByLabel(campaignRoot, 'Back'));

  // Focus moves down and calls scrollIntoView only on rows that provide it.
  const rows = itemsIn(campaignRoot);
  const calls = [];
  rows[2].scrollIntoView = (options) => calls.push(options);
  ui.handleIntents(['down']);
  ui.handleIntents(['down']);
  assert.ok(focusedItem(campaignRoot).classList.contains('ui-item--focused'));
  assert.ok(calls.length >= 1);
  assert.equal(calls[0].block, 'nearest');
  // Clicking a row below without scrollIntoView does not throw.
  assert.doesNotThrow(() => rows[3].click());
  ui.dispose();
});
