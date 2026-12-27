// Grandwick's Clockloft: the third campaign, a boss rush on one wick with no refills.
import { ENUMS, deepFreeze } from '../contracts/constants.js';
import { createMatchRules } from '../contracts/types.js';

/**
 * Builds one Grandwick's Clockloft stage.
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
    difficulty: 'hard',
    rules: createMatchRules({
      startHearts: 3,
      suddenDeath: false,
      roundTicks: 36000,
      chaos: over.chaos ?? 0,
      // With a boss and chaos 0 a non-empty list starts one mutator per boss stage. These bosses have none.
      mutators: over.chaos ? [...ENUMS.MutatorId] : [],
    }),
    bossId: over.bossId ?? null,
    bossSkill: over.bossSkill ?? 0,
    removedSolids: over.removedSolids ?? [],
    parTicks: over.parTicks,
    rewards: over.rewards ?? [],
  };
}

/** The frozen Grandwick's Clockloft campaign definition. */
export const grandwicksClockloft = deepFreeze({
  id: 'grandwicks-clockloft',
  name: "Grandwick's Clockloft",
  tagline: 'A boss rush on one wick.',
  twist: 'oneWick',
  requires: ['campaign:grandwicks-clockloft'],
  bossId: 'grandwick',
  stages: [
    stage({
      id: 'wick-1',
      title: 'The Candle Again',
      arenaId: 'nullspire',
      objective: 'boss',
      target: 12,
      rivals: [0, 0, 0, 0],
      bossId: 'overwick',
      bossSkill: 1,
      parTicks: 10800,
    }),
    stage({
      id: 'wick-2',
      title: 'The Furnace Again',
      arenaId: 'cinderkettle',
      objective: 'boss',
      target: 16,
      rivals: [0, 0, 0, 0],
      removedSolids: [16],
      bossId: 'kilnmaw',
      parTicks: 10800,
    }),
    stage({
      id: 'wick-3',
      title: 'The Long Tick',
      arenaId: 'clockloft',
      objective: 'survive',
      target: 90,
      clockTicks: 5400,
      rivals: [2, 3, 4, 4],
      chaos: 3,
      parTicks: 5400,
      rewards: ['arena:clockloft'],
    }),
    stage({
      id: 'wick-4',
      title: 'Midnight',
      arenaId: 'clockloft',
      objective: 'boss',
      target: 18,
      rivals: [0, 0, 0, 0],
      bossId: 'grandwick',
      parTicks: 14400,
      rewards: ['palette:clockloft'],
    }),
  ],
});

export default grandwicksClockloft;
