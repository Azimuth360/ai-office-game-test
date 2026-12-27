// S1: the one place where every number a perk, curse, assist, mutator or preset may change is computed.
// S1 uses the base rules plus player stats, rules.startTier and overcharge. Later cards edit only this file.
import { ASSIST, BOMB, BOMB_MINI, BONK, BRIDGE, CHAIN, GRAVITY, PERKS, PLAYER } from '../contracts/constants.js';
import { blastRadiusFor, perkFor, statsFor } from '../contracts/battle-rules.js';
import { len2 } from '../contracts/dmath.js';

const SLOWPOKE_SPEED_FACTOR = 0.5;
const LEAKY_FUSE_FACTOR = 0.5;
const EPSILON = 1e-9;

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
  return PLAYER.accel;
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
    const pulled = perksAux(ctx)?.pulled;
    if (Array.isArray(pulled) && pulled.includes(subject.id)) return 0;
  }
  return PLAYER.decel;
}

/**
 * Downward acceleration in m/s^2 for a player, or a bomb or debris piece.
 * Dob's parasol scales only her own fall gravity.
 * @param {object} ctx
 * @param {object} subject   a player, a bomb or debris
 * @returns {number}
 */
export function gravity(ctx, subject) {
  if (!isPlayerState(subject)) return GRAVITY;
  const drift = perksAux(ctx)?.drift;
  if (subject.grounded === true) {
    if (Array.isArray(drift)) {
      const index = drift.findIndex((entry) => entry.playerId === subject.id);
      if (index !== -1) drift.splice(index, 1);
    }
    return GRAVITY;
  }
  if (subject.vel && subject.vel.y > 0) return GRAVITY;
  if (Array.isArray(drift)) {
    const entry = drift.find((d) => d.playerId === subject.id);
    if (entry && ctx.state.tick <= entry.untilTick) return GRAVITY * PERKS.parasolDrift.gravityScale;
  }
  return GRAVITY;
}

/**
 * Downward acceleration of a bomb in m/s^2, positive. Bombs use this for hops and flight.
 * @param {object} ctx
 * @param {object} bomb
 * @returns {number}
 */
export function bombGravity(ctx, bomb) {
  return GRAVITY;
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
  const p = playerOf(ctx, subject);
  return p && p.curse && p.curse.kind === 'leakyFuse' ? Math.floor(base * LEAKY_FUSE_FACTOR) : base;
}

/**
 * True while a bomb's fuse keeps running. A carried bomb pauses unless its fuse is already zero
 * (an overcooked bomb has to detonate in the carrier's hands).
 * @param {object} ctx
 * @param {object} bomb
 * @returns {boolean}
 */
export function fuseRuns(ctx, bomb) {
  return !bomb || bomb.phase !== 'carried' || bomb.fuseTicks <= 0;
}

/**
 * Tier a player's next placed bomb starts at.
 * @param {object} ctx
 * @param {object} player
 * @returns {1|2|3}
 */
export function startTier(ctx, player) {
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
  return Math.min(limit, PLAYER.maxBombs);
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
 * A launched player may slide or fall off until grounded again, while falling at walking speed or less.
 * @param {object} ctx
 * @param {object} player
 * @returns {boolean}
 */
export function ledgeGuard(ctx, player) {
  const p = playerOf(ctx, player);
  if (!p || !assistOf(p).ledgeGuard) return false;
  const launched = perksAux(ctx)?.launched;
  if (Array.isArray(launched) && launched.includes(p.id) && !p.grounded) {
    const speed = len2(p.vel.x, p.vel.z);
    if (p.vel.y <= 0 && speed <= PLAYER.speed + EPSILON) return false;
  }
  return true;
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
  return 1;
}

/**
 * Hop number from which a bonk also costs a heart.
 * @param {object} ctx
 * @returns {number}
 */
export function bonkDamageFromHop(ctx) {
  return BONK.damageFromHop;
}
