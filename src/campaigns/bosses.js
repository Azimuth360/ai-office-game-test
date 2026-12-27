// Boss definitions shared by the campaign data files and the campaign engine.
import { BOSS, deepFreeze } from '../contracts/constants.js';

/** Attack timings and reach for every boss attack. */
const ATTACK_SHAPE = deepFreeze({
  slam: { telegraphTicks: 60, activeTicks: 30, radius: 3.5, knockback: 9 },
  waxSpit: { telegraphTicks: 45, activeTicks: 20, radius: 2.5, knockback: 6 },
  spin: { telegraphTicks: 50, activeTicks: 60, radius: 3, knockback: 8 },
});

/**
 * Builds one BossDef attack entry.
 * @param {'slam'|'waxSpit'|'spin'} kind The BossAttack id.
 * @param {number} minStage The first boss stage where the attack unlocks.
 * @returns {object} A BossDef attack.
 */
function attack(kind, minStage) {
  return { kind, minStage, ...ATTACK_SHAPE[kind] };
}

/**
 * The three campaign bosses, keyed by BossId.
 * @type {Record<string, object>}
 */
export const bosses = deepFreeze({
  overwick: {
    id: 'overwick',
    name: 'Overwick, the Candle Colossus',
    maxHp: 12,
    stageHp: [12, 8, 4],
    coopHpScale: 1.25,
    radius: BOSS.radius,
    height: BOSS.height,
    speed: BOSS.speed,
    exposeRule: 'blastTier',
    exposeTier: [2, 2, 2],
    exposedTicks: [240, 240, 240],
    attackGapTicks: 90,
    attacks: [attack('slam', 1), attack('waxSpit', 2), attack('spin', 3)],
    triggers: [],
  },
  kilnmaw: {
    id: 'kilnmaw',
    name: 'Kilnmaw, the Furnace Maw',
    maxHp: 16,
    stageHp: [16, 10, 5],
    coopHpScale: 1.25,
    radius: BOSS.radius,
    height: BOSS.height,
    speed: BOSS.speed,
    exposeRule: 'afterSlam',
    exposeTier: [1, 1, 1],
    exposedTicks: [180, 150, 120],
    attackGapTicks: 90,
    attacks: [attack('slam', 1), attack('spin', 2), attack('waxSpit', 3)],
    triggers: [
      { stage: 2, action: 'warnBridges' },
      { stage: 3, action: 'spawnBarrels' },
    ],
  },
  grandwick: {
    id: 'grandwick',
    name: 'Grandwick, the Unsnuffed',
    maxHp: 18,
    stageHp: [18, 12, 6],
    coopHpScale: 1.25,
    radius: BOSS.radius,
    height: BOSS.height,
    speed: BOSS.speed,
    exposeRule: 'blastTier',
    exposeTier: [2, 2, 3],
    exposedTicks: [240, 210, 180],
    attackGapTicks: 75,
    attacks: [attack('slam', 1), attack('waxSpit', 1), attack('spin', 2)],
    triggers: [{ stage: 3, action: 'doubleGusts' }],
  },
});
