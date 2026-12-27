import test from 'node:test';
import assert from 'node:assert/strict';

import { createUI } from '../../../src/ui/index.js';
import { createFakeDom } from '../helpers/fake-dom.js';
import {
  itemByLabel, itemsIn, itemValue, screenRoot, validateCommands, visibleText,
} from '../helpers/fixtures.js';
import {
  makeCampaign, makeCampaignSet, makeProfile, progressProfile,
} from './fixtures.js';

function openCampaignUi(commands = []) {
  const { root } = createFakeDom();
  const ui = createUI({ root, onCommand: (command) => commands.push(command) });
  ui.handleIntents(['confirm']); // title -> modeSelect
  ui.handleIntents(['down']);
  ui.handleIntents(['confirm']); // Campaign -> campaign
  return { root, ui };
}

test('campaign list keeps the Campaign heading and Back when there are no campaigns', () => {
  const { root, ui } = openCampaignUi();
  const campaignRoot = screenRoot(root, 'ui-campaign');
  assert.equal(campaignRoot.querySelector('.ui-heading').textContent, 'Campaign');
  assert.ok(visibleText(campaignRoot).includes('Campaigns are coming soon'));
  const back = itemByLabel(campaignRoot, 'Back');
  assert.ok(back);
  assert.equal(itemsIn(campaignRoot).length, 1);
  back.click();
  assert.equal(ui.getScreen(), 'modeSelect');
  ui.dispose();
});

test('campaign rows show name, tagline, stars out of 3 per stage and a state word', () => {
  const campaigns = makeCampaignSet();
  const profile = progressProfile();
  const { root, ui } = openCampaignUi();
  ui.setModel({ campaigns, profile });
  const campaignRoot = screenRoot(root, 'ui-campaign');
  assert.equal(itemsIn(campaignRoot).length, campaigns.length + 1);

  const three = itemByLabel(campaignRoot, 'Campaign three');
  assert.ok(three);
  assert.ok(visibleText(three).includes('Tagline for three'));
  assert.ok(visibleText(three).includes('2 / 9 stars'));
  assert.ok(visibleText(three).includes('In progress'));
  assert.equal(three.classList.contains('ui-item--disabled'), false);

  const four = itemByLabel(campaignRoot, 'Campaign four');
  assert.ok(four);
  assert.ok(visibleText(four).includes('3 / 12 stars'));
  assert.ok(visibleText(four).includes('In progress'));

  const eight = itemByLabel(campaignRoot, 'Campaign eight');
  assert.ok(eight);
  assert.ok(visibleText(eight).includes('0 / 24 stars'));
  assert.ok(visibleText(eight).includes('New'));
  ui.dispose();
});

test('locked campaigns stay visible and focusable, explain themselves and emit nothing', () => {
  const campaigns = [
    makeCampaign('three', 3),
    makeCampaign('four', 4, { requires: ['arena:wickwell', 'char:fenn'] }),
  ];
  const profile = makeProfile({ unlocked: ['char:fenn'], stars: { 'three-1': 1 } });
  const commands = [];
  const { root, ui } = openCampaignUi(commands);
  commands.length = 0;
  ui.setModel({ campaigns, profile });
  const campaignRoot = screenRoot(root, 'ui-campaign');
  const locked = itemByLabel(campaignRoot, 'Campaign four');
  assert.ok(locked);
  assert.equal(locked.classList.contains('ui-item--disabled'), true);
  const text = visibleText(locked);
  assert.ok(text.includes('Locked'));
  assert.ok(text.includes('Tagline for four'));
  assert.ok(text.includes('Finish another campaign first'));
  assert.ok(text.includes('0 / 12 stars'));

  // Moving focus reaches the locked row; confirming it emits nothing and stays on the list.
  ui.handleIntents(['down', 'confirm']);
  assert.equal(ui.getScreen(), 'campaign');
  assert.deepEqual(commands, []);
  assert.deepEqual(validateCommands(commands), []);
  ui.dispose();
});

test('a campaign with every stage cleared reads Complete and missing model parts never throw', () => {
  const campaigns = makeCampaignSet();
  const { root, ui } = openCampaignUi();
  ui.setModel({
    campaigns,
    profile: makeProfile({
      stars: { 'three-1': 1, 'three-2': 2, 'three-3': 3 },
    }),
  });
  const campaignRoot = screenRoot(root, 'ui-campaign');
  const complete = itemByLabel(campaignRoot, 'Campaign three');
  assert.ok(visibleText(complete).includes('6 / 9 stars'));
  assert.ok(visibleText(complete).includes('Complete'));

  assert.doesNotThrow(() => {
    ui.setModel({ campaigns: null, profile: null, lobby: null });
    ui.showScreen('campaign');
    const emptyRoot = screenRoot(root, 'ui-campaign');
    assert.ok(visibleText(emptyRoot).includes('Campaigns are coming soon'));
    assert.ok(visibleText(emptyRoot).includes('Back'));
    assert.ok(!visibleText(emptyRoot).includes('undefined'));
    ui.handleIntents(['confirm']);
    ui.handleIntents(['back']);
  });
  ui.dispose();
});
