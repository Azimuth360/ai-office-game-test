import test from 'node:test';
import assert from 'node:assert/strict';

import { campaignRegistry } from '../../../src/campaigns/index.js';
import demolitionRushDefault, { demolitionRush } from '../../../src/campaigns/demolition-rush.js';
import { createMatchRules, validate } from '../../../src/contracts/types.js';
import { getArena } from '../../../src/arenas/index.js';

/**
 * Asserts that a value and every nested object inside it are frozen.
 * @param {*} value The value to inspect.
 * @returns {void}
 */
function assertDeepFrozen(value) {
  if (value === null || typeof value !== 'object') return;
  assert.ok(Object.isFrozen(value));
  for (const nested of Object.values(value)) assertDeepFrozen(nested);
}

/**
 * Tallies the demolition points available on an arena.
 * @param {object} arena An ArenaDef.
 * @returns {number} The sum of crate, destructible solid and non-mine prop points.
 */
function demolitionPoints(arena) {
  let total = 0;
  for (const crate of arena.crates) total += crate.maxHp >= 2 ? 2 : 1;
  for (const solid of arena.solids) {
    if (!solid.destructible) continue;
    total += solid.kind === 'bridge' || solid.coverClass === 'heavy' ? 5 : 2;
  }
  for (const prop of arena.props) if (prop.kind !== 'mine') total += 2;
  return total;
}

test('demolition-rush validates, is deeply frozen, and is the same campaign as its default export', () => {
  assert.deepEqual(validate('CampaignDef', demolitionRush), []);
  assert.equal(demolitionRushDefault, demolitionRush);
  assertDeepFrozen(demolitionRush);
  assert.equal(demolitionRush.id, 'demolition-rush');
  assert.equal(demolitionRush.name, 'Demolition Rush');
  assert.equal(demolitionRush.tagline, 'Break everything before the clock breaks you.');
  assert.equal(demolitionRush.twist, 'demolitionClock');
  assert.deepEqual(demolitionRush.requires, []);
  assert.equal(demolitionRush.bossId, 'kilnmaw');
});

test('demolition-rush is registered and carries exactly its four stages', () => {
  assert.equal(campaignRegistry.find((campaign) => campaign.id === 'demolition-rush'), demolitionRush);
  const expected = [
    {
      id: 'demo-1',
      title: 'Yard Sale',
      arenaId: 'wickwell',
      objective: 'demolish',
      target: 36,
      clockTicks: 4500,
      rivals: [1, 2, 3, 4],
      difficulty: 'easy',
      chaos: 0,
      bossId: null,
      parTicks: 3000,
      rewards: ['arena:wickwell'],
    },
    {
      id: 'demo-2',
      title: 'Pull the Plug',
      arenaId: 'tidelock',
      objective: 'demolish',
      target: 40,
      clockTicks: 4500,
      rivals: [2, 2, 3, 4],
      difficulty: 'normal',
      chaos: 1,
      bossId: null,
      parTicks: 3000,
      rewards: ['preset:megaOnly'],
    },
    {
      id: 'demo-3',
      title: 'Structural Failure',
      arenaId: 'cinderkettle',
      objective: 'demolish',
      target: 24,
      clockTicks: 7200,
      rivals: [2, 3, 4, 4],
      difficulty: 'normal',
      chaos: 2,
      bossId: null,
      parTicks: 5400,
      rewards: ['preset:barrelParty'],
    },
    {
      id: 'demo-4',
      title: 'Feed the Furnace',
      arenaId: 'cinderkettle',
      objective: 'boss',
      target: 16,
      clockTicks: 12600,
      rivals: [0, 0, 0, 0],
      difficulty: 'normal',
      chaos: 2,
      bossId: 'kilnmaw',
      parTicks: 9000,
      rewards: ['palette:wickwell', 'campaign:grandwicks-clockloft'],
    },
  ];
  assert.deepEqual(demolitionRush.stages.map((stage) => ({
    id: stage.id,
    title: stage.title,
    arenaId: stage.arenaId,
    objective: stage.objective,
    target: stage.target,
    clockTicks: stage.clockTicks,
    rivals: stage.rivals,
    difficulty: stage.difficulty,
    chaos: stage.rules.chaos,
    bossId: stage.bossId,
    parTicks: stage.parTicks,
    rewards: stage.rewards,
  })), expected);
  for (let index = 0; index < demolitionRush.stages.length; index++) {
    const stage = demolitionRush.stages[index];
    assert.deepEqual(stage.rules, createMatchRules({
      startHearts: 3,
      suddenDeath: false,
      roundTicks: 36000,
      chaos: expected[index].chaos,
    }));
    assert.equal(stage.bossSkill, 0);
    assert.deepEqual(stage.removedSolids, []);
  }
});

test('every demolish target is between 25% and 70% of its arena point total', () => {
  for (const stage of demolitionRush.stages) {
    if (stage.objective !== 'demolish') continue;
    const total = demolitionPoints(getArena(stage.arenaId));
    assert.ok(stage.target >= total * 0.25, `${stage.id}: target ${stage.target} below 25% of ${total}`);
    assert.ok(stage.target <= total * 0.7, `${stage.id}: target ${stage.target} above 70% of ${total}`);
  }
});
