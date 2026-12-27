// Boss rig registry. Unknown BossIds fall back to Overwick, as in the view.
import { buildOverwick } from './overwick.js';
import { buildKilnmaw } from './kilnmaw.js';
import { buildGrandwick } from './grandwick.js';

/** Builder per BossId. */
export const BOSS_BUILDERS = Object.freeze({
  overwick: buildOverwick,
  kilnmaw: buildKilnmaw,
  grandwick: buildGrandwick,
});

export const BOSS_MODELS = BOSS_BUILDERS;
export const BOSSES = BOSS_BUILDERS;
export const builders = BOSS_BUILDERS;

/**
 * Builds one boss rig by id, falling back to Overwick for unknown ids.
 * @param {string} bossId
 * @returns {object}
 */
export function buildBoss(bossId) {
  const builder = BOSS_BUILDERS[bossId] ?? BOSS_BUILDERS.overwick;
  return builder();
}

export const createBossModel = buildBoss;
export const buildBossModel = buildBoss;
export const createBoss = buildBoss;

export { buildOverwick, buildKilnmaw, buildGrandwick };
export { TELEGRAPH_RADII, createTelegraphSet } from './telegraphs.js';
