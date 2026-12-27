// FROZEN after CX1 (contracts v2). Blast, cover and stat formulas, plus the lint for showcase arenas.
import { ARENA_RULES, BOMB, BOMB_MINI, BOMB_PHYSICS, CHAIN, COVER, PLAYER, SHOCKWAVE } from './constants.js';
import { CHARACTER_REGISTRY } from './characters.js';
import { len2 } from './dmath.js';

const CLASSIC = Object.freeze({ move: 1, bombs: 0, pump: 1, throwForce: 1, blastDelta: 0, maxHearts: PLAYER.maxHearts });

/** CharacterStats for a player. Classic Stats gives everyone the same neutral set. */
export const statsFor = (charId, classicStats) => (classicStats ? CLASSIC : CHARACTER_REGISTRY[charId].stats);
/** PerkId for a player, or null under Classic Stats. */
export const perkFor = (charId, classicStats) => (classicStats ? null : CHARACTER_REGISTRY[charId].perk);

/** Final blast radius in metres after fire-ups, character delta, chain scale and caps. */
export function blastRadiusFor({ variant, tier, fireUps = 0, blastDelta = 0, chainCount = 1 }) {
  const chain = Math.min(1 + CHAIN.radiusPerLink * (chainCount - 1), CHAIN.maxRadiusScale);
  if (variant === 'mini') {
    const base = BOMB_MINI.blastRadius + fireUps * BOMB_MINI.radiusPerFireUp + blastDelta;
    return Math.min(base * chain, BOMB_MINI.maxBlastRadius);
  }
  const base = BOMB.blastRadius[tier - 1];
  const fired = Math.min(base * BOMB_PHYSICS.maxFireScale, base + fireUps * BOMB.radiusPerFireUp);
  return Math.min((fired + blastDelta) * chain, BOMB_PHYSICS.maxBlastRadius);
}

/** Shockwave radius for a final blast radius. */
export const shockwaveRadiusFor = (variant, tier, radius) => radius
  * (variant === 'mini' ? SHOCKWAVE.miniScale : SHOCKWAVE.scale[tier - 1]);

/** Radial speed at `distance` before mass, assists and occlusion. 0 outside the shockwave. */
export function knockbackSpeedAt(variant, tier, radius, distance) {
  const outer = shockwaveRadiusFor(variant, tier, radius);
  if (distance > outer) return 0;
  const core = radius * 0.4;
  const falloff = Math.min(1, Math.max(SHOCKWAVE.minFalloff, 1 - (distance - core) / (outer - core)));
  return (variant === 'mini' ? SHOCKWAVE.miniSpeed : SHOCKWAVE.speed[tier - 1]) * falloff;
}

/** Tier used against cover and bridges. Long chains hit one tier harder. */
export const coverTierFor = (tier, chainCount) => (chainCount >= COVER.chainTierUpAt ? Math.min(3, tier + 1) : tier);

/** @param {'crate'|'light'|'heavy'} cover */
export const coverDamageFor = (cover, variant, tier, chainCount = 1) => (variant === 'mini'
  ? COVER[cover].mini : COVER[cover].tier[coverTierFor(tier, chainCount) - 1]);

const distXZ = (a, b) => len2(a.x - b.x, a.z - b.z);

/** Structural rules for showcase arenas. Never applied to 'graybox'. @returns {string[]} */
export function lintBattleArena(arena) {
  const R = ARENA_RULES;
  const errors = [];
  const need = (ok, text) => { if (!ok) errors.push(`${arena.id}: ${text}`); };
  const floors = arena.solids.filter((s) => s.kind === 'floor');
  const span = (k) => Math.max(...floors.map((s) => s.max[k])) - Math.min(...floors.map((s) => s.min[k]));
  const sides = [span('x'), span('z')].sort((a, b) => a - b);
  need(sides[0] >= R.minShortSide, `shorter side ${sides[0]} m is under ${R.minShortSide}`);
  need(sides[1] <= R.maxLongSide, `longer side ${sides[1]} m is over ${R.maxLongSide}`);

  const tops = floors.filter((s) => (s.max.x - s.min.x) * (s.max.z - s.min.z) >= R.minLevelArea)
    .map((s) => s.max.y).sort((a, b) => a - b);
  let levels = 0;
  let last = -Infinity;
  for (const y of tops) if (y - last >= R.minLevelStep - 1e-9) { levels += 1; last = y; }
  need(levels >= R.minLevels, `${levels} elevations, need ${R.minLevels}`);

  const { spawns, rivalSpawns } = arena;
  spawns.forEach((a, i) => spawns.slice(i + 1).forEach((b, j) => {
    need(distXZ(a, b) >= R.minSpawnDist, `spawns ${i} and ${i + 1 + j} are too close`);
  }));
  rivalSpawns.forEach((r, i) => need(spawns.every((s) => distXZ(r, s) >= R.minRivalDist), `rival spawn ${i} is too close`));
  const loose = [...arena.crates, ...arena.props];
  [...spawns, ...rivalSpawns].forEach((s, i) => {
    need(loose.every((o) => distXZ(o.pos, s) >= R.spawnClearance), `spawn ${i} is blocked by a crate or prop`);
    need(floors.some((f) => !f.destructible && Math.abs(f.max.y - s.y) < 1e-6
      && s.x >= f.min.x && s.x <= f.max.x && s.z >= f.min.z && s.z <= f.max.z), `spawn ${i} is not on a permanent floor`);
    need(len2(s.x, s.z) + 1 <= arena.ringStartRadius, `spawn ${i} starts outside the ring`);
  });

  need(arena.crates.length >= R.minCrates, `needs ${R.minCrates} crates`);
  need(arena.solids.filter((s) => s.coverClass === 'heavy').length >= R.minHeavy, 'needs heavy cover');
  need(arena.solids.filter((s) => s.kind === 'bridge' || s.kind === 'crumble').length >= R.minBridges, 'needs a collapsing route');
  need(arena.props.length >= R.minProps, `needs ${R.minProps} explosive props`);
  need(arena.killY <= Math.min(...tops) - R.minKillDepth, 'killY is too shallow');
  return errors;
}
