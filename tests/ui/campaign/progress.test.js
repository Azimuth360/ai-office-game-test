import test from 'node:test';
import assert from 'node:assert/strict';

import { validate } from '../../../src/contracts/types.js';
import {
  isCleared, isUnlocked, nextStage, starsFor, totals,
} from '../../../src/ui/campaign/progress.js';
import { makeCampaign, makeProfile, makeCampaignSet, progressProfile } from './fixtures.js';

test('fixture campaigns of 3, 4 and 8 stages and profiles pass contract validation', () => {
  for (const campaign of makeCampaignSet()) {
    assert.deepEqual(validate('CampaignDef', campaign), []);
  }
  assert.deepEqual(validate('ProfileState', progressProfile()), []);
  assert.deepEqual(validate('ProfileState', makeProfile()), []);
});

test('starsFor reads flat stage keys and treats missing or malformed data as zero', () => {
  const campaign = makeCampaign('three', 3);
  const profile = makeProfile({ stars: { 'three-1': 3, 'three-2': 0, 'three-3': 1 } });
  assert.equal(starsFor(profile, campaign.stages[0]), 3);
  assert.equal(starsFor(profile, campaign.stages[1]), 0);
  assert.equal(starsFor(profile, campaign.stages[2]), 1);
  assert.equal(starsFor(makeProfile(), campaign.stages[0]), 0);
  assert.equal(starsFor(null, campaign.stages[0]), 0);
  assert.equal(starsFor({}, campaign.stages[0]), 0);
  assert.equal(starsFor({ stars: null }, campaign.stages[0]), 0);
  assert.equal(starsFor({ stars: { 'three-1': 9 } }, campaign.stages[0]), 0);
  assert.equal(starsFor(profile, null), 0);
});

test('isCleared checks key existence, including a 0-star clear', () => {
  const campaign = makeCampaign('three', 3);
  const profile = makeProfile({ stars: { 'three-1': 0, 'three-2': 2 } });
  assert.equal(isCleared(campaign.stages[0], profile), true);
  assert.equal(isCleared(campaign.stages[1], profile), true);
  assert.equal(isCleared(campaign.stages[2], profile), false);
  assert.equal(isCleared(campaign.stages[0], makeProfile()), false);
  assert.equal(isCleared(campaign.stages[0], null), false);
  assert.equal(isCleared(null, profile), false);
});

test('isUnlocked requires every campaign requirement in profile.unlocked', () => {
  const campaign = makeCampaign('four', 4, { requires: ['char:fenn', 'arena:wickwell'] });
  assert.equal(isUnlocked(campaign, makeProfile({ unlocked: ['char:fenn', 'arena:wickwell'] })), true);
  assert.equal(isUnlocked(campaign, makeProfile({ unlocked: ['char:fenn'] })), false);
  assert.equal(isUnlocked(campaign, makeProfile()), false);
  assert.equal(isUnlocked(makeCampaign('three', 3), null), true);
});

test('nextStage follows the path order without letting stars lock a stage', () => {
  const campaign = makeCampaign('four', 4);
  assert.equal(nextStage(campaign, makeProfile()), 0);

  const afterFirst = makeProfile({ stars: { 'four-1': 1 } });
  assert.equal(nextStage(campaign, afterFirst), 1);

  const afterSecond = makeProfile({ stars: { 'four-1': 0, 'four-2': 3 } });
  assert.equal(nextStage(campaign, afterSecond), 2);

  const allCleared = makeProfile({
    stars: { 'four-1': 1, 'four-2': 0, 'four-3': 2, 'four-4': 3 },
  });
  assert.equal(nextStage(campaign, allCleared), -1);
  assert.equal(nextStage(null, afterFirst), -1);
});

test('totals reports earned and possible stars out of 3 per stage', () => {
  const campaign = makeCampaign('four', 4);
  const profile = makeProfile({ stars: { 'four-1': 2, 'four-2': 0, 'four-3': 3 } });
  const total = totals(campaign, profile);
  assert.equal(total.earned, 5);
  assert.equal(total.possible, 12);
  assert.deepEqual(total, { earned: 5, possible: 12 });
  assert.equal(total.stars, 5);
  assert.equal(total.maxStars, 12);
  assert.equal(total.cleared, 3);
  assert.deepEqual(totals(null, profile), { earned: 0, possible: 0 });
  assert.deepEqual(totals(campaign, null), { earned: 0, possible: 12 });
});
