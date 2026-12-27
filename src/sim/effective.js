// S1: the one place where every number a perk, curse, assist, mutator or preset may change is computed.
// S1 uses the base rules plus player stats, rules.startTier and overcharge. Later cards edit only this file.
import {
  ASSIST, BOMB, BOMB_MINI, BONK, BRIDGE, CHAIN, GRAVITY, MUTATORS, PERKS, PLAYER, SUDDEN_DEATH,
} from '../contracts/constants.js';
import { blastRadiusFor, perkFor, statsFor } from '../contracts/battle-rules.js';
import { PRESET_VALUES } from './systems/presets.js';

const SLOWPOKE_SPEED_FACTOR = 0.5;
const LEAKY_FUSE_FACTOR = 0.5;
const BIG_NOGGIN_DAMAGE_FROM_HOP = 1;

/** True while a mutator is active in the live state. */
function hasMutator(ctx, id) {
  return Array.isArray(ctx.state.mutators) && ctx.state.mutators.some((entry) => entry.id === id);
}

/** True when the active preset is `id`. */
function hasPreset(ctx, id) {
  return ctx.rules.preset === id;
}

/** Private mutator memory, created by mutators.init when chaos can run. */
function mutatorsAux(ctx) {
  const aux = ctx.state.aux;
  return aux && aux.mutators && typeof aux.mutators === 'object' ? aux.mutators : null;
}

/** How many live Twin Fuse copies belong to a player. */
function liveCopiesOf(ctx, playerId) {
  const aux = mutatorsAux(ctx);
  if (!aux || !Array.isArray(aux.copies)) return 0;
  let count = 0;
  for (const copy of aux.copies) {
    if (copy.playerId !== playerId) continue;
    if (ctx.state.bombs.some((bomb) => bomb.id === copy.bombId && bomb.ownerId === playerId)) count += 1;
  }
  return count;
}

/** True for a PlayerState, and false for bombs, debris and other bodies that also carry an id. */
function isPlayerState(subject) {
  return subject !== null && typeof subject === 'object'
    && typeof subject.charId === 'string'
    && subject.stats !== null && typeof subject.stats === 'object';
}

/** Resolves a player state from a player, a bomb's owner or null. @returns {object|null} */
function playerOf(ctx, subject) {
  if (!subject || typeof subject !== 'object') return null;
  if (typeof subject.stats === 'object' && subject.stats !== null) return subject;
  if (typeof subject.ownerId === 'number') return ctx.state.players[subject.ownerId] ?? null;
  if (typeof subject.id === 'number') return ctx.state.players[subject.id] ?? null;
  return null;
}

const isBomb = (subject) => subject !== null && typeof subject === 'object'
  && typeof subject.tier === 'number' && typeof subject.variant === 'string';

/** Character stats for a player, honouring Classic Stats. */
function statsOf(ctx, player) {
  return player ? statsFor(player.charId, ctx.rules.classicStats) : null;
}

/** The assist table entry for a player. */
function assistOf(player) {
  return ASSIST[player.assist] ?? ASSIST.off;
}

/** Private perk memory, made by perks.init. */
function perksAux(ctx) {
  const aux = ctx.state.aux;
  return aux && aux.perks && typeof aux.perks === 'object' ? aux.perks : null;
}

/**
 * Walking speed in m/s for a player, including character move, assist, overcharge and carry penalty.
 * @param {object} ctx
 * @param {object} player
 * @returns {number}
 */
export function speed(ctx, player) {
  const p = playerOf(ctx, player);
  const stats = statsOf(ctx, p);
  const ups = p ? Math.min(p.stats.speed ?? 0, PLAYER.maxSpeedUps) : 0;
  let value = (PLAYER.speed + ups * PLAYER.speedPerUp) * (stats ? stats.move : 1);
  if (p) value *= assistOf(p).speed;
  if (p && p.overchargeTicks > 0) value *= CHAIN.overchargeSpeed;
  if (p && p.carryingId !== null) {
    const bomb = ctx.state.bombs.find((b) => b.id === p.carryingId);
    if (bomb) {
      value *= bomb.variant === 'mini' ? BOMB_MINI.carrySpeed : BOMB.carrySpeed[bomb.tier - 1];
    }
  }
  if (p && p.curse && p.curse.kind === 'slowpoke') value *= SLOWPOKE_SPEED_FACTOR;
  return value;
}

/**
 * Ground acceleration in m/s^2.
 * @param {object} ctx
 * @param {object} subject
 * @returns {number}
 */
export function acceleration(ctx, subject) {
  const scale = hasMutator(ctx, 'greasedFloor') ? MUTATORS.greasedFloor.tractionScale : 1;
  return PLAYER.accel * scale;
}

/**
 * Ground deceleration (traction) in m/s^2. Also used by sliding bombs.
 * A bomb pulled by a lodestone this tick has no traction, so the pull can move it.
 * @param {object} ctx
 * @param {object} subject   a player or a bomb
 * @returns {number}
 */
export function traction(ctx, subject) {
  if (isBomb(subject)) {
    if (hasMutator(ctx, 'tiltQuake')) return 0;
    const mutatorMemory = mutatorsAux(ctx);
    if (hasMutator(ctx, 'magnetMayhem')
      && Array.isArray(mutatorMemory?.magnetPulled)
      && mutatorMemory.magnetPulled.includes(subject.id)) return 0;
    const pulled = perksAux(ctx)?.pulled;
    if (Array.isArray(pulled) && pulled.includes(subject.id)) return 0;
  }
  const scale = hasMutator(ctx, 'greasedFloor') ? MUTATORS.greasedFloor.tractionScale : 1;
  return PLAYER.decel * scale;
}

/**
 * Downward acceleration in m/s^2 for a player, or a bomb or debris piece.
 * Dob's parasol scales only her own fall gravity.
 * @param {object} ctx
 * @param {object} subject   a player, a bomb or debris
 * @returns {number}
 */
export function gravity(ctx, subject) {
  let factor = hasMutator(ctx, 'moonBoots') ? MUTATORS.moonBoots.gravityScale : 1;
  if (!isPlayerState(subject)) return GRAVITY * factor;
  const drift = perksAux(ctx)?.drift;
  if (subject.grounded === true) {
    if (Array.isArray(drift)) {
      const index = drift.findIndex((entry) => entry.playerId === subject.id);
      if (index !== -1) drift.splice(index, 1);
    }
    return GRAVITY * factor;
  }
  if (subject.vel && subject.vel.y > 0) return GRAVITY * factor;
  if (Array.isArray(drift)) {
    const entry = drift.find((d) => d.playerId === subject.id);
    if (entry && ctx.state.tick <= entry.untilTick) {
      factor = Math.min(factor, PERKS.parasolDrift.gravityScale);
    }
  }
  return GRAVITY * factor;
}

/**
 * Downward acceleration of a bomb in m/s^2, positive. Bombs use this for hops and flight.
 * @param {object} ctx
 * @param {object} bomb
 * @returns {number}
 */
export function bombGravity(ctx, bomb) {
  let factor = hasMutator(ctx, 'moonBoots') ? MUTATORS.moonBoots.gravityScale : 1;
  if (hasPreset(ctx, 'lowGravThrows') && bomb && bomb.phase === 'airborne') {
    factor = Math.min(factor, PRESET_VALUES.lowGravThrows.bombGravityScale);
  }
  return GRAVITY * factor;
}

/**
 * Fuse length in ticks when a bomb is placed.
 * @param {object} ctx
 * @param {object} subject   a player (with an optional variant) or a bomb
 * @param {'standard'|'mini'} [variant]
 * @returns {number}
 */
export function fuseTicks(ctx, subject, variant) {
  const resolved = variant ?? (subject && typeof subject.variant === 'string' ? subject.variant : 'standard');
  const base = resolved === 'mini' ? BOMB_MINI.fuseTicks : BOMB.fuseTicks;
  let value = base;
  if (hasPreset(ctx, 'popPop')) value *= PRESET_VALUES.popPop.fuseScale;
  if (hasMutator(ctx, 'hotPotato')) value *= MUTATORS.hotPotato.fuseScale;
  const p = playerOf(ctx, subject);
  if (p && p.curse && p.curse.kind === 'leakyFuse') value *= LEAKY_FUSE_FACTOR;
  return value === base ? base : Math.floor(value);
}

/**
 * True while a bomb's fuse keeps running. A carried bomb pauses unless its fuse is already zero
 * (an overcooked bomb has to detonate in the carrier's hands).
 * @param {object} ctx
 * @param {object} bomb
 * @returns {boolean}
 */
export function fuseRuns(ctx, bomb) {
  if (hasMutator(ctx, 'hotPotato')) return true;
  return !bomb || bomb.phase !== 'carried' || bomb.fuseTicks <= 0;
}

/**
 * Tier a player's next placed bomb starts at.
 * @param {object} ctx
 * @param {object} player
 * @returns {1|2|3}
 */
export function startTier(ctx, player) {
  if (hasPreset(ctx, 'megaOnly')) {
    return Math.min(BOMB.radius.length, PRESET_VALUES.megaOnly.tier);
  }
  const p = playerOf(ctx, player);
  let tier = ctx.rules.startTier;
  if (p && p.overchargeTicks > 0) tier = Math.max(tier, 2);
  return Math.min(BOMB.radius.length, Math.max(1, tier));
}

/**
 * How many active bombs a player may own at once.
 * @param {object} ctx
 * @param {object} player
 * @returns {number}
 */
export function bombLimit(ctx, player) {
  const p = playerOf(ctx, player);
  const limit = p ? (p.stats.bombs ?? PLAYER.startBombs) : PLAYER.startBombs;
  let value = Math.min(limit, PLAYER.maxBombs);
  if (hasPreset(ctx, 'miniMayhem')) {
    value = Math.min(value + PRESET_VALUES.miniMayhem.bombLimitBonus,
      PLAYER.maxBombs + PRESET_VALUES.miniMayhem.bombLimitBonus);
  }
  if (hasMutator(ctx, 'twinFuse') && p) value += liveCopiesOf(ctx, p.id);
  return value;
}

/**
 * Maximum hearts for a player: character cap plus assist, never above PLAYER.maxHearts.
 * @param {object} ctx
 * @param {object} player
 * @returns {number}
 */
export function maxHearts(ctx, player) {
  const p = playerOf(ctx, player);
  if (!p) return PLAYER.maxHearts;
  const stats = statsOf(ctx, p);
  return Math.min(PLAYER.maxHearts, stats.maxHearts + assistOf(p).heartsDelta);
}

/**
 * Whether walking is refused at a ledge for this player.
 * A launched player may slide or fall off. perks.tick ends that once the player is back at walking speed.
 * @param {object} ctx
 * @param {object} player
 * @returns {boolean}
 */
export function ledgeGuard(ctx, player) {
  const p = playerOf(ctx, player);
  if (!p || !assistOf(p).ledgeGuard) return false;
  const launched = perksAux(ctx)?.launched;
  return !(Array.isArray(launched) && launched.includes(p.id));
}

/**
 * Blast radius in metres before chain scaling. Accepts a bomb or (player, tier[, variant]).
 * @param {object} ctx
 * @param {object} subject   a bomb or a player
 * @param {1|2|3} [tier]
 * @param {'standard'|'mini'} [variant]
 * @returns {number}
 */
export function blastRadius(ctx, subject, tier, variant) {
  let tierValue = tier;
  let variantValue = variant;
  let p;
  if (isBomb(subject)) {
    tierValue = subject.tier;
    variantValue = subject.variant;
    p = playerOf(ctx, subject);
  } else {
    p = playerOf(ctx, subject);
    tierValue = tier ?? 1;
    variantValue = variant ?? 'standard';
  }
  const fireUps = p ? Math.min(p.stats.fire ?? 0, PLAYER.maxFireUps) : 0;
  const blastDelta = p ? statsOf(ctx, p).blastDelta : 0;
  return blastRadiusFor({ variant: variantValue, tier: tierValue, fireUps, blastDelta });
}

/**
 * Tier a blast uses against cover and bridges. Gildy's demolition charge promotes a standard Tier 2 blast.
 * Player damage and knockback still use blast.tier.
 * @param {object} ctx
 * @param {object} blast
 * @returns {number}
 */
export function coverTier(ctx, blast) {
  if (!blast) return 1;
  const ownerId = blast.ownerId;
  const owner = typeof ownerId === 'number' ? ctx.state.players[ownerId] : null;
  if (blast.variant === 'standard' && blast.tier === PERKS.demolitionCharge.fromTier
    && owner && perkFor(owner.charId, ctx.rules.classicStats) === 'demolitionCharge') {
    return PERKS.demolitionCharge.asTier;
  }
  return blast.tier;
}

/**
 * Tier at which a blast starts warning bridges.
 * @param {object} ctx
 * @returns {number}
 */
export function bridgeWarnTier(ctx) {
  return BRIDGE.warnTier;
}

/**
 * Tier at which a blast warns bridges urgently.
 * @param {object} ctx
 * @returns {number}
 */
export function bridgeUrgentTier(ctx) {
  return BRIDGE.urgentTier;
}

/**
 * Warning time in ticks for a blast tier against a bridge, or 0 when it does not warn it.
 * @param {object} ctx
 * @param {number} tier
 * @returns {number}
 */
export function bridgeWarnTicks(ctx, tier) {
  if (hasPreset(ctx, 'glassBridges') && tier === 1) return PRESET_VALUES.glassBridges.tier1WarnTicks;
  if (tier >= BRIDGE.urgentTier) return BRIDGE.urgentTicks;
  if (tier >= BRIDGE.warnTier) return BRIDGE.warnTicks;
  return 0;
}

/**
 * Multiplier applied to knockback received by a player.
 * @param {object} ctx
 * @param {object} player
 * @returns {number}
 */
export function knockbackScale(ctx, player) {
  const p = playerOf(ctx, player);
  return p ? assistOf(p).knockback : 1;
}

/**
 * Multiplier for the radius of a player's bonk zone.
 * @param {object} ctx
 * @returns {number}
 */
export function bonkHeadScale(ctx) {
  return hasMutator(ctx, 'bigNoggin') ? MUTATORS.bigNoggin.headScale : 1;
}

/**
 * Hop number from which a bonk also costs a heart.
 * @param {object} ctx
 * @returns {number}
 */
export function bonkDamageFromHop(ctx) {
  return hasMutator(ctx, 'bigNoggin') ? BIG_NOGGIN_DAMAGE_FROM_HOP : BONK.damageFromHop;
}

/**
 * Variant of a bomb a player is about to place, honouring Mini Mayhem and Mega Only.
 * @param {object} ctx
 * @param {object} player
 * @returns {'standard'|'mini'}
 */
export function placedVariant(ctx, player) {
  if (hasPreset(ctx, 'miniMayhem')) return 'mini';
  if (hasPreset(ctx, 'megaOnly')) return 'standard';
  const p = playerOf(ctx, player);
  return p && (p.stats.mini ?? 0) > 0 ? 'mini' : 'standard';
}

/**
 * Fuse delay for a bomb lit by a chain blast.
 * @param {object} ctx
 * @returns {number}
 */
export function chainStagger(ctx) {
  return hasPreset(ctx, 'chainOverdrive')
    ? PRESET_VALUES.chainOverdrive.staggerTicks : CHAIN.staggerTicks;
}

/**
 * Chain count at which its owner becomes overcharged.
 * @param {object} ctx
 * @returns {number}
 */
export function overchargeAt(ctx) {
  return hasPreset(ctx, 'chainOverdrive')
    ? PRESET_VALUES.chainOverdrive.overchargeAt : CHAIN.overchargeAt;
}

/**
 * Round ticks left at which the ring may leave idle.
 * @param {object} ctx
 * @returns {number}
 */
export function ringStartsAt(ctx) {
  return hasPreset(ctx, 'suddenDeathStart') ? ctx.rules.roundTicks : SUDDEN_DEATH.startAtRemaining;
}
