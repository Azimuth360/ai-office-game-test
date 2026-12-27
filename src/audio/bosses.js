// Audio boss-music stub for card A1. Card A2 fills in the per-boss themes and
// phases (Overwick, Kilnmaw and Grandwick) on top of the music scheduler.

/** Placeholder theme table for card A2. */
export const BOSS_THEMES = Object.freeze({});

/**
 * Returns the music theme for a boss, or null while card A2 is still a stub.
 *
 * @param {string} bossId a BossId
 * @returns {object|null} theme descriptor, or null
 */
export function bossThemeFor(bossId) {
  return Object.prototype.hasOwnProperty.call(BOSS_THEMES, bossId) ? BOSS_THEMES[bossId] : null;
}

export default BOSS_THEMES;
