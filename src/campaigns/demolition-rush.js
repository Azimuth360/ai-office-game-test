// Demolition Rush: the second campaign, four timed stages of breaking things ending at Kilnmaw.
import { deepFreeze } from '../contracts/constants.js';
import { createMatchRules } from '../contracts/types.js';

/**
 * Builds one Demolition Rush stage.
 * @param {object} over Fields that differ from the shared stage defaults.
 * @returns {object} A StageDef.
 */
function stage(over) {
  return {
    id: over.id,
    title: over.title,
    arenaId: over.arenaId,
    objective: over.objective ?? 'demolish',
    target: over.target,
    clockTicks: over.clockTicks,
    rivals: over.rivals,
    difficulty: over.difficulty,
    rules: createMatchRules({
      startHearts: 3,
      suddenDeath: false,
      roundTicks: 36000,
      chaos: over.chaos,
    }),
    bossId: over.bossId ?? null,
    bossSkill: over.bossSkill ?? 0,
    removedSolids: over.removedSolids ?? [],
    parTicks: over.parTicks,
    rewards: over.rewards ?? [],
  };
}

/** The frozen Demolition Rush campaign definition. */
export const demolitionRush = deepFreeze({
  id: 'demolition-rush',
  name: 'Demolition Rush',
  tagline: 'Break everything before the clock breaks you.',
  twist: 'demolitionClock',
  requires: [],
  bossId: 'kilnmaw',
  stages: [
    stage({
      id: 'demo-1',
      title: 'Yard Sale',
      arenaId: 'wickwell',
      target: 36,
      clockTicks: 4500,
      rivals: [1, 2, 3, 4],
      difficulty: 'easy',
      chaos: 0,
      parTicks: 3000,
      rewards: ['arena:wickwell'],
    }),
    stage({
      id: 'demo-2',
      title: 'Pull the Plug',
      arenaId: 'tidelock',
      target: 40,
      clockTicks: 4500,
      rivals: [2, 2, 3, 4],
      difficulty: 'normal',
      chaos: 1,
      parTicks: 3000,
      rewards: ['preset:megaOnly'],
    }),
    stage({
      id: 'demo-3',
      title: 'Structural Failure',
      arenaId: 'cinderkettle',
      target: 24,
      clockTicks: 7200,
      rivals: [2, 3, 4, 4],
      difficulty: 'normal',
      chaos: 2,
      parTicks: 5400,
      rewards: ['preset:barrelParty'],
    }),
    stage({
      id: 'demo-4',
      title: 'Feed the Furnace',
      arenaId: 'cinderkettle',
      objective: 'boss',
      bossId: 'kilnmaw',
      target: 16,
      clockTicks: 12600,
      rivals: [0, 0, 0, 0],
      difficulty: 'normal',
      chaos: 2,
      parTicks: 9000,
      rewards: ['palette:wickwell', 'campaign:grandwicks-clockloft'],
    }),
  ],
});

export default demolitionRush;
