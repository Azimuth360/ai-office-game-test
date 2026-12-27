import test from 'node:test';
import assert from 'node:assert/strict';

import { ENUMS } from '../../../src/contracts/constants.js';
import { validate } from '../../../src/contracts/types.js';
import { bosses } from '../../../src/campaigns/bosses.js';
import { campaignRegistry } from '../../../src/campaigns/index.js';
import { getArena } from '../../../src/arenas/index.js';

const CAMPAIGN_IDS = ['fuse-gauntlet', 'demolition-rush', 'grandwicks-clockloft'];

/**
 * Checks that one unlock key names a real piece of content.
 * @param {string} key The unlock key.
 * @param {string} where Label for failure messages.
 * @returns {void}
 */
function assertRealUnlockKey(key, where) {
  const colon = key.indexOf(':');
  assert.ok(colon > 0, `${where}: malformed unlock key ${key}`);
  const kind = key.slice(0, colon);
  const name = key.slice(colon + 1);
  if (kind === 'char') assert.ok(ENUMS.CharId.includes(name), `${where}: unknown character ${name}`);
  else if (kind === 'arena') assert.ok(ENUMS.ArenaId.includes(name), `${where}: unknown arena ${name}`);
  else if (kind === 'preset') assert.ok(ENUMS.BattlePreset.includes(name), `${where}: unknown preset ${name}`);
  else if (kind === 'palette') assert.ok(ENUMS.ArenaId.includes(name), `${where}: unknown palette ${name}`);
  else if (kind === 'campaign') assert.ok(CAMPAIGN_IDS.includes(name), `${where}: unknown campaign ${name}`);
  else assert.fail(`${where}: unknown unlock kind ${kind}`);
}

test('campaignRegistry is frozen, in menu order, and only holds finished campaigns', () => {
  assert.ok(Object.isFrozen(campaignRegistry));
  const ids = campaignRegistry.map((campaign) => campaign.id);
  for (const id of ids) assert.ok(CAMPAIGN_IDS.includes(id), `${id}: not in CAMPAIGN_IDS`);
  assert.deepEqual(ids, CAMPAIGN_IDS.filter((id) => ids.includes(id)));
  assert.equal(new Set(ids).size, ids.length);
  assert.ok(ids.includes('fuse-gauntlet'));
  assert.ok(ids.includes('demolition-rush'));
  for (const campaign of campaignRegistry) assert.ok(Object.isFrozen(campaign));
});

test('every campaign and boss validates and refers only to real content', () => {
  for (const bark of Object.values(bosses)) assert.deepEqual(validate('BossDef', bark), [], bark.id);
  for (const campaign of campaignRegistry) {
    assert.deepEqual(validate('CampaignDef', campaign), [], campaign.id);
    assert.ok(Object.hasOwn(bosses, campaign.bossId), `${campaign.id}: unknown boss ${campaign.bossId}`);
    for (const key of campaign.requires) assertRealUnlockKey(key, campaign.id);
    for (const stage of campaign.stages) {
      const arena = getArena(stage.arenaId);
      assert.ok(arena && arena.id === stage.arenaId, `${stage.id}: unknown arena ${stage.arenaId}`);
      if (stage.bossId !== null) {
        assert.ok(Object.hasOwn(bosses, stage.bossId), `${stage.id}: unknown boss ${stage.bossId}`);
      }
      const solidIds = new Set(arena.solids.map((solid) => solid.id));
      for (const id of stage.removedSolids) {
        assert.ok(solidIds.has(id), `${stage.id}: unknown removed solid ${id}`);
      }
      for (const key of stage.rewards) assertRealUnlockKey(key, stage.id);
    }
  }
});

test('the three bosses match their specified HP, exposure, attacks and triggers', () => {
  assert.deepEqual(Object.keys(bosses).sort(), ['grandwick', 'kilnmaw', 'overwick']);
  assert.deepEqual(bosses.overwick.stageHp, [12, 8, 4]);
  assert.equal(bosses.overwick.exposeRule, 'blastTier');
  assert.deepEqual(bosses.overwick.exposeTier, [2, 2, 2]);
  assert.deepEqual(bosses.overwick.exposedTicks, [240, 240, 240]);
  assert.equal(bosses.overwick.attackGapTicks, 90);
  assert.deepEqual(bosses.overwick.attacks.map((entry) => [entry.kind, entry.minStage]),
    [['slam', 1], ['waxSpit', 2], ['spin', 3]]);
  assert.deepEqual(bosses.overwick.triggers, []);

  assert.deepEqual(bosses.kilnmaw.stageHp, [16, 10, 5]);
  assert.equal(bosses.kilnmaw.exposeRule, 'afterSlam');
  assert.deepEqual(bosses.kilnmaw.exposeTier, [1, 1, 1]);
  assert.deepEqual(bosses.kilnmaw.exposedTicks, [180, 150, 120]);
  assert.deepEqual(bosses.kilnmaw.attacks.map((entry) => [entry.kind, entry.minStage]),
    [['slam', 1], ['spin', 2], ['waxSpit', 3]]);
  assert.deepEqual(bosses.kilnmaw.triggers, [
    { stage: 2, action: 'warnBridges' },
    { stage: 3, action: 'spawnBarrels' },
  ]);

  assert.deepEqual(bosses.grandwick.stageHp, [18, 12, 6]);
  assert.equal(bosses.grandwick.exposeRule, 'blastTier');
  assert.deepEqual(bosses.grandwick.exposeTier, [2, 2, 3]);
  assert.deepEqual(bosses.grandwick.exposedTicks, [240, 210, 180]);
  assert.equal(bosses.grandwick.attackGapTicks, 75);
  assert.deepEqual(bosses.grandwick.attacks.map((entry) => [entry.kind, entry.minStage]),
    [['slam', 1], ['waxSpit', 1], ['spin', 2]]);
  assert.deepEqual(bosses.grandwick.triggers, [{ stage: 3, action: 'doubleGusts' }]);

  for (const bark of Object.values(bosses)) {
    assert.equal(bark.coopHpScale, 1.25);
    for (const entry of bark.attacks) {
      const expected = {
        slam: { telegraphTicks: 60, activeTicks: 30, radius: 3.5, knockback: 9 },
        waxSpit: { telegraphTicks: 45, activeTicks: 20, radius: 2.5, knockback: 6 },
        spin: { telegraphTicks: 50, activeTicks: 60, radius: 3, knockback: 8 },
      }[entry.kind];
      assert.deepEqual({
        telegraphTicks: entry.telegraphTicks,
        activeTicks: entry.activeTicks,
        radius: entry.radius,
        knockback: entry.knockback,
      }, expected);
    }
  }
});

test('the Fuse Gauntlet carries its four specified stages', () => {
  const campaign = campaignRegistry[0];
  assert.equal(campaign.id, 'fuse-gauntlet');
  assert.equal(campaign.name, 'The Fuse Gauntlet');
  assert.equal(campaign.twist, 'emberCarry');
  assert.deepEqual(campaign.requires, []);
  assert.equal(campaign.bossId, 'overwick');
  assert.deepEqual(campaign.stages.map((stage) => [stage.id, stage.title, stage.arenaId, stage.objective]), [
    ['fuse-1', 'Garden Party', 'mossgear', 'lastStanding'],
    ['fuse-2', 'High Tide', 'tidelock', 'lastStanding'],
    ['fuse-3', 'Boiling Point', 'cinderkettle', 'lastStanding'],
    ['fuse-4', 'Snuffed Out', 'nullspire', 'boss'],
  ]);
  assert.deepEqual(campaign.stages.map((stage) => stage.rivals), [
    [2, 3, 4, 4], [3, 3, 4, 4], [3, 4, 4, 4], [0, 0, 0, 0],
  ]);
  assert.deepEqual(campaign.stages.map((stage) => stage.parTicks), [5400, 7200, 7200, 10800]);
  assert.deepEqual(campaign.stages.map((stage) => stage.rules.chaos), [0, 2, 3, 0]);
  for (const stage of campaign.stages) assert.equal(stage.rules.startHearts, 3);
  assert.deepEqual(campaign.stages[1].rewards, ['char:fenn']);
  assert.deepEqual(campaign.stages[2].rewards, ['palette:cinderkettle']);
  assert.deepEqual(campaign.stages[3].rewards, ['char:gildy', 'campaign:grandwicks-clockloft']);
  const final = campaign.stages[3];
  assert.equal(final.target, 12);
  assert.equal(final.bossId, 'overwick');
  assert.equal(final.rules.suddenDeath, false);
  assert.equal(final.rules.roundTicks, 36000);
  assert.deepEqual(final.rules.mutators, ['popcornRain']);
});
