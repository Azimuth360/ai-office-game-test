// The Fuse Gauntlet: the first campaign, a four-stage climb ending at Overwick.
import { deepFreeze } from '../contracts/constants.js';
import { createMatchRules } from '../contracts/types.js';

/**
 * Builds one Fuse Gauntlet stage.
 * @param {object} over Fields that differ from the shared stage defaults.
 * @returns {object} A StageDef.
 */
function stage(over) {
  return {
    id: over.id,
    title: over.title,
    arenaId: over.arenaId,
    objective: over.objective ?? 'lastStanding',
    target: over.target ?? 1,
    clockTicks: over.clockTicks ?? 0,
    rivals: over.rivals,
    difficulty: over.difficulty,
    rules: createMatchRules({
      startHearts: 3,
      chaos: over.chaos,
      ...(over.rules ?? {}),
    }),
    bossId: over.bossId ?? null,
    bossSkill: over.bossSkill ?? 0,
    removedSolids: over.removedSolids ?? [],
    parTicks: over.parTicks,
    rewards: over.rewards ?? [],
  };
}

/** The frozen Fuse Gauntlet campaign definition. */
export const fuseGauntlet = deepFreeze({
  id: 'fuse-gauntlet',
  name: 'The Fuse Gauntlet',
  tagline: 'The classic climb.',
  twist: 'emberCarry',
  requires: [],
  bossId: 'overwick',
  stages: [
    stage({
      id: 'fuse-1',
      title: 'Garden Party',
      arenaId: 'mossgear',
      rivals: [2, 3, 4, 4],
      difficulty: 'normal',
      chaos: 0,
      parTicks: 5400,
    }),
    stage({
      id: 'fuse-2',
      title: 'High Tide',
      arenaId: 'tidelock',
      rivals: [3, 3, 4, 4],
      difficulty: 'normal',
      chaos: 2,
      parTicks: 7200,
      rewards: ['char:fenn'],
    }),
    stage({
      id: 'fuse-3',
      title: 'Boiling Point',
      arenaId: 'cinderkettle',
      rivals: [3, 4, 4, 4],
      difficulty: 'hard',
      chaos: 3,
      parTicks: 7200,
      rewards: ['palette:cinderkettle'],
    }),
    stage({
      id: 'fuse-4',
      title: 'Snuffed Out',
      arenaId: 'nullspire',
      objective: 'boss',
      target: 12,
      rivals: [0, 0, 0, 0],
      difficulty: 'normal',
      chaos: 0,
      rules: {
        mutators: ['popcornRain'],
        suddenDeath: false,
        roundTicks: 36000,
      },
      bossId: 'overwick',
      parTicks: 10800,
      rewards: ['char:gildy', 'campaign:grandwicks-clockloft'],
    }),
  ],
});

export default fuseGauntlet;
