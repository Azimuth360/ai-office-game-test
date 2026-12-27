import test from 'node:test';
import assert from 'node:assert/strict';

import { ENUMS } from '../../../src/contracts/constants.js';
import { createMatchRules, validate } from '../../../src/contracts/types.js';
import { bosses } from '../../../src/campaigns/bosses.js';
import grandwicksDefault, { grandwicksClockloft } from '../../../src/campaigns/grandwicks-clockloft.js';
import { campaignRegistry } from '../../../src/campaigns/index.js';
import { getArena } from '../../../src/arenas/index.js';

/**
 * Asserts that a value and every nested object or array is frozen.
 * @param {unknown} value The value to inspect.
 * @param {string} path Label for failure messages.
 * @returns {void}
 */
function assertDeepFrozen(value, path) {
  if (value === null || typeof value !== 'object') return;
  assert.ok(Object.isFrozen(value), `${path} is frozen`);
  for (const [key, child] of Object.entries(value)) {
    assertDeepFrozen(child, `${path}.${key}`);
  }
}

/** The stage rules shared by every clockloft stage, with the stage's chaos. Boss stages list no mutators. */
const stageRules = (chaos) => createMatchRules({
  startHearts: 3,
  suddenDeath: false,
  roundTicks: 36000,
  chaos,
  mutators: chaos === 0 ? [] : [...ENUMS.MutatorId],
});

test('Grandwick\'s Clockloft validates as a frozen CampaignDef with the specified fields and stages', () => {
  assert.deepEqual(validate('CampaignDef', grandwicksClockloft), []);
  assertDeepFrozen(grandwicksClockloft, 'grandwicksClockloft');
  assert.deepEqual(grandwicksClockloft, {
    id: 'grandwicks-clockloft',
    name: "Grandwick's Clockloft",
    tagline: 'A boss rush on one wick.',
    twist: 'oneWick',
    requires: ['campaign:grandwicks-clockloft'],
    bossId: 'grandwick',
    stages: [
      {
        id: 'wick-1',
        title: 'The Candle Again',
        arenaId: 'nullspire',
        objective: 'boss',
        target: 12,
        clockTicks: 0,
        rivals: [0, 0, 0, 0],
        difficulty: 'hard',
        rules: stageRules(0),
        bossId: 'overwick',
        bossSkill: 1,
        removedSolids: [],
        parTicks: 10800,
        rewards: [],
      },
      {
        id: 'wick-2',
        title: 'The Furnace Again',
        arenaId: 'cinderkettle',
        objective: 'boss',
        target: 16,
        clockTicks: 0,
        rivals: [0, 0, 0, 0],
        difficulty: 'hard',
        rules: stageRules(0),
        bossId: 'kilnmaw',
        bossSkill: 0,
        removedSolids: [16],
        parTicks: 10800,
        rewards: [],
      },
      {
        id: 'wick-3',
        title: 'The Long Tick',
        arenaId: 'clockloft',
        objective: 'survive',
        target: 90,
        clockTicks: 5400,
        rivals: [2, 3, 4, 4],
        difficulty: 'hard',
        rules: stageRules(3),
        bossId: null,
        bossSkill: 0,
        removedSolids: [],
        parTicks: 5400,
        rewards: ['arena:clockloft'],
      },
      {
        id: 'wick-4',
        title: 'Midnight',
        arenaId: 'clockloft',
        objective: 'boss',
        target: 18,
        clockTicks: 0,
        rivals: [0, 0, 0, 0],
        difficulty: 'hard',
        rules: stageRules(0),
        bossId: 'grandwick',
        bossSkill: 0,
        removedSolids: [],
        parTicks: 14400,
        rewards: ['palette:clockloft'],
      },
    ],
  });
});

test('every arena, boss and reward key names real content', () => {
  assert.ok(Object.hasOwn(bosses, grandwicksClockloft.bossId));
  assert.equal(bosses[grandwicksClockloft.bossId].id, grandwicksClockloft.bossId);
  assert.deepEqual(grandwicksClockloft.requires, ['campaign:grandwicks-clockloft']);
  const [kind, name] = grandwicksClockloft.requires[0].split(':');
  assert.equal(kind, 'campaign');
  assert.equal(name, grandwicksClockloft.id);

  for (const stage of grandwicksClockloft.stages) {
    const arena = getArena(stage.arenaId);
    assert.equal(arena.id, stage.arenaId);
    if (stage.bossId !== null) {
      assert.ok(Object.hasOwn(bosses, stage.bossId), `${stage.id}: boss ${stage.bossId}`);
      assert.equal(bosses[stage.bossId].id, stage.bossId);
    }
    for (const key of stage.rewards) {
      const colon = key.indexOf(':');
      assert.ok(colon > 0, `${stage.id}: malformed reward key ${key}`);
      const rewardKind = key.slice(0, colon);
      const rewardName = key.slice(colon + 1);
      if (rewardKind === 'arena' || rewardKind === 'palette') {
        assert.ok(ENUMS.ArenaId.includes(rewardName), `${stage.id}: unknown arena ${rewardName}`);
        assert.equal(getArena(rewardName).id, rewardName);
      } else {
        assert.fail(`${stage.id}: unexpected reward kind ${rewardKind}`);
      }
    }
  }
});

test('the default export puts the campaign in the registry, last in menu order', () => {
  assert.equal(grandwicksDefault, grandwicksClockloft);
  assert.deepEqual(campaignRegistry.map((campaign) => campaign.id),
    ['fuse-gauntlet', 'demolition-rush', 'grandwicks-clockloft']);
});

test('the last stage of either other campaign unlocks this one', () => {
  for (const campaign of campaignRegistry) {
    if (campaign === grandwicksClockloft) continue;
    assert.ok(campaign.stages.at(-1).rewards.includes(grandwicksClockloft.requires[0]), campaign.id);
  }
});
