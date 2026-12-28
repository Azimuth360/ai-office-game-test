// Boss attack timings and per-boss rules shared by the AI side.
// Attack numbers mirror src/campaigns/bosses.js; tests/ai/boss compares the two tables.
import { deepFreeze } from '../../contracts/constants.js';

/** Timings and reach of each boss attack kind, keyed by BossAttack. */
export const ATTACK_TIMINGS = deepFreeze({
  slam: { telegraphTicks: 60, activeTicks: 30, radius: 3.5, knockback: 9 },
  waxSpit: { telegraphTicks: 45, activeTicks: 20, radius: 2.5, knockback: 6 },
  spin: { telegraphTicks: 50, activeTicks: 60, radius: 3, knockback: 8 },
});

/** Sim attack checks: a player is hit within this vertical distance of the attack centre. */
export const BOSS_ATTACK_HEIGHT = 1.5;

/** waxSpit is clamped to this reach from the boss by the sim. */
export const WAX_RANGE = 10;

/**
 * Per-boss expose rules, matching the campaign BossDefs, and the bots' own rhythm: `breather` is how many ticks a
 * Normal bot in a crew of four takes after a throw before it sets the next bomb. A smaller crew waits less.
 */
export const BOSS_RULES = deepFreeze({
  overwick: {
    exposeRule: 'blastTier',
    exposeTier: [2, 2, 2],
    exposedTicks: [240, 240, 240],
    breather: 720,
  },
  kilnmaw: {
    exposeRule: 'afterSlam',
    exposeTier: [1, 1, 1],
    exposedTicks: [180, 150, 120],
    breather: 80,
  },
  grandwick: {
    exposeRule: 'blastTier',
    exposeTier: [2, 2, 3],
    exposedTicks: [240, 210, 180],
    breather: 115,
  },
});
