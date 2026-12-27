// Valid campaign and profile fixtures for the campaign UI tests.

import { createMatchRules, createProfile, validate } from '../../../src/contracts/types.js';

const ARENA_CYCLE = ['mossgear', 'tidelock', 'cinderkettle', 'nullspire', 'wickwell', 'clockloft'];
const OBJECTIVE_CYCLE = ['lastStanding', 'demolish', 'survive'];

/**
 * Builds one valid StageDef-shaped stage.
 *
 * @param {string} campaignId owning campaign id
 * @param {number} index 0-based stage index
 * @param {number} count total stages
 * @param {string} bossId campaign boss id
 * @param {object} [over] field overrides
 * @returns {object} StageDef
 */
export function makeStage(campaignId, index, count, bossId, over = {}) {
  const last = index === count - 1;
  const objective = last ? 'boss' : OBJECTIVE_CYCLE[index % OBJECTIVE_CYCLE.length];
  const rewards = [];
  if (index === 0) rewards.push('char:fenn');
  if (index === 1) rewards.push('arena:wickwell');
  if (index === 2) rewards.push('preset:megaOnly');
  if (index === 3) rewards.push('char:gildy');
  return {
    id: `${campaignId}-${index + 1}`,
    title: `Trial ${index + 1}`,
    arenaId: ARENA_CYCLE[index % ARENA_CYCLE.length],
    objective,
    target: objective === 'demolish' ? 40 : (objective === 'survive' ? 90 : 0),
    clockTicks: objective === 'survive' ? 5400 : 7200,
    rivals: [1, 2, 3, 4],
    difficulty: ['easy', 'normal', 'hard'][index % 3],
    rules: createMatchRules({ roundTicks: 7200 }),
    bossId: objective === 'boss' ? bossId : null,
    bossSkill: 0,
    removedSolids: [],
    parTicks: 5400 + index * 600,
    rewards,
    ...over,
  };
}

/**
 * Builds a valid CampaignDef with the requested number of stages.
 *
 * @param {string} id campaign id
 * @param {number} stageCount number of stages (at least 3)
 * @param {object} [over] campaign overrides
 * @returns {object} CampaignDef
 */
export function makeCampaign(id, stageCount, over = {}) {
  const bossId = over.bossId ?? 'overwick';
  const stages = Array.from({ length: stageCount }, (_, index) => makeStage(id, index, stageCount, bossId));
  const campaign = {
    id,
    name: `Campaign ${id}`,
    tagline: `Tagline for ${id}`,
    twist: 'emberCarry',
    requires: [],
    bossId,
    stages,
    ...over,
  };
  const errors = validate('CampaignDef', campaign);
  if (errors.length > 0) throw new Error(`fixture campaign invalid: ${errors.join('; ')}`);
  return campaign;
}

/**
 * Builds a valid ProfileState with optional stars and unlocks.
 *
 * @param {object} [over] profile overrides
 * @returns {object} ProfileState
 */
export function makeProfile(over = {}) {
  const profile = createProfile(over);
  const errors = validate('ProfileState', profile);
  if (errors.length > 0) throw new Error(`fixture profile invalid: ${errors.join('; ')}`);
  return profile;
}

/** Three campaigns with 3, 4 and 8 stages; the first two are unlocked. */
export function makeCampaignSet() {
  return [
    makeCampaign('three', 3),
    makeCampaign('four', 4),
    makeCampaign('eight', 8),
  ];
}

/** Profile with stage clears and unlocks used across screen tests. */
export function progressProfile() {
  return makeProfile({
    unlocked: ['char:fenn'],
    stars: {
      'three-1': 2,
      'three-2': 0,
      'four-1': 3,
    },
  });
}

/** A valid MatchResult in campaign mode. */
export function makeResult(over = {}) {
  return {
    mode: 'campaign',
    campaignId: 'three',
    stage: 0,
    cleared: true,
    winnerTeam: 0,
    ticks: 4200,
    medals: ['swift', 'bonk'],
    assisted: false,
    classicStats: false,
    players: [],
    ...over,
  };
}
