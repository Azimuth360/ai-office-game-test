// S1 bombs: placing, ball movement, fuses, due queue, detonation removal, blockers and cleanup.
import { BOMB, BOMB_MINI, BOMB_PHYSICS, BUTTON, DT } from '../contracts/constants.js';
import { len2 } from '../contracts/dmath.js';
import { ballShape, blockerAt, moveBody } from './collision.js';
import * as effective from './effective.js';
import * as bonk from './systems/bonk.js';
import * as hold from './systems/hold.js';

const EPSILON = 1e-9;

/** Blast mesh radius of a bomb. @returns {number} */
function radiusOf(bomb) {
  return bomb.variant === 'mini' ? BOMB_MINI.radius : BOMB.radius[bomb.tier - 1];
}

/** Restitution of a bomb by variant and tier. @returns {number} */
function restitutionOf(bomb) {
  return bomb.variant === 'mini' ? BOMB_MINI.restitution : BOMB_PHYSICS.restitution[bomb.tier - 1];
}

/**
 * Places a bomb at the player's feet when empty-handed and under the limit.
 * @param {object} ctx
 * @param {object} player
 * @param {object} _input   this tick's InputFrame (press state is read through ctx)
 * @returns {object|null} the new BombState, or null
 */
export function act(ctx, player, _input) {
  if (player.stats.remote === true && ctx.pressed(player, BUTTON.DETONATE)) {
    let oldest = null;
    for (const bomb of ctx.state.bombs) {
      if (bomb.ownerId !== player.id || !bomb.remote || bomb.phase !== 'resting') continue;
      if (oldest === null || bomb.id < oldest.id) oldest = bomb;
    }
    if (oldest !== null && ctx.consume(player, BUTTON.DETONATE)) oldest.fuseTicks = 0;
  }
  if (player.carryingId !== null) return null;
  if (!ctx.pressed(player, BUTTON.BOMB)) return null;
  const owned = ctx.state.bombs.filter((b) => b.ownerId === player.id).length;
  if (owned >= effective.bombLimit(ctx, player)) return null;
  if (ctx.state.bombs.length >= BOMB_PHYSICS.maxActiveBombs) return null;
  if (!ctx.consume(player, BUTTON.BOMB)) return null;

  const variant = effective.placedVariant(ctx, player);
  const tier = variant === 'mini' ? 1 : effective.startTier(ctx, player);
  const radius = variant === 'mini' ? BOMB_MINI.radius : BOMB.radius[tier - 1];
  const id = ctx.newId();
  const bomb = {
    id,
    ownerId: player.id,
    tier,
    variant,
    phase: 'resting',
    pos: { x: player.pos.x, y: player.pos.y + radius, z: player.pos.z },
    vel: { x: 0, y: 0, z: 0 },
    fuseTicks: effective.fuseTicks(ctx, player, variant),
    blastRadius: effective.blastRadius(ctx, player, tier, variant),
    remote: player.stats.remote === true,
    carrierId: null,
    hops: 0,
  };
  if (variant === 'mini' && ctx.rules.preset !== 'miniMayhem') player.stats.mini -= 1;
  ctx.state.bombs.push(bomb);
  ctx.setAction(player, 'place');
  ctx.emit('bomb_placed', {
    bombId: bomb.id, ownerId: bomb.ownerId, pos: { ...bomb.pos }, tier: bomb.tier, variant: bomb.variant,
  });
  ctx.hooks.onPlace(player, bomb);
  return bomb;
}

/**
 * Moves one non-carried bomb for one tick. Bombs store their grounded state in `phase`.
 * @param {object} ctx
 * @param {object} bomb
 * @returns {void}
 */
export function move(ctx, bomb) {
  if (bomb.phase === 'carried') return;
  const wasGrounded = bomb.phase === 'resting' || bomb.phase === 'sliding';
  const wasAirborne = bomb.phase === 'airborne';
  const radius = radiusOf(bomb);
  const kicked = hold.isKicked(ctx, bomb);

  if (wasGrounded) {
    const speed = len2(bomb.vel.x, bomb.vel.z);
    if (speed > EPSILON && !kicked) {
      const drop = effective.traction(ctx, bomb) * DT;
      if (speed <= drop) {
        bomb.vel.x = 0;
        bomb.vel.z = 0;
      } else {
        const keep = (speed - drop) / speed;
        bomb.vel.x *= keep;
        bomb.vel.z *= keep;
      }
    }
  }
  if (!wasGrounded || bomb.vel.y > 0) bomb.vel.y -= effective.bombGravity(ctx, bomb) * DT;

  const result = moveBody(ctx.world, ctx.state, bomb, ballShape(radius), {
    grounded: wasGrounded,
    restitution: restitutionOf(bomb),
    blockers: ctx.blockers(bomb),
    ledgeGuard: false,
  });

  if (result.contacts.length > 0 && bonk.isSpent(bomb)) bomb.fuseTicks = 0;

  for (const contact of result.contacts) {
    if (contact.speed <= EPSILON) continue;
    ctx.emit('bomb_bounced', {
      bombId: bomb.id, pos: { ...bomb.pos }, speed: contact.speed, surface: contact.surface,
    });
  }

  const horizontal = len2(bomb.vel.x, bomb.vel.z);
  if (result.grounded) {
    bomb.phase = horizontal > EPSILON ? 'sliding' : 'resting';
    if (wasAirborne) bonk.endFlight(ctx, bomb);
  } else {
    bomb.phase = 'airborne';
  }
  if (result.contacts.length > 0 && kicked) hold.clearKicked(ctx, bomb);
}

/**
 * Counts down fuses of bombs that existed when this tick began. Carried bombs pause.
 * @param {object} ctx
 * @returns {void}
 */
export function tickFuses(ctx) {
  for (const bomb of ctx.state.bombs) {
    if (bomb.id >= ctx.firstNewId) continue;
    if (!effective.fuseRuns(ctx, bomb)) continue;
    if (bomb.fuseTicks > 0) bomb.fuseTicks -= 1;
  }
}

/**
 * Detonations for bombs whose fuse has reached zero, in ascending id order.
 * @param {object} ctx
 * @returns {object[]} Detonation objects for step's detonation queue
 */
export function due(ctx) {
  const out = [];
  for (const bomb of ctx.state.bombs) {
    if (bomb.fuseTicks <= 0 && effective.fuseRuns(ctx, bomb)) {
      out.push({
        id: bomb.id,
        source: 'bomb',
        ownerId: bomb.ownerId,
        pos: { ...bomb.pos },
        tier: bomb.tier,
        variant: bomb.variant,
        radius: bomb.blastRadius,
      });
    }
  }
  return out.sort((a, b) => a.id - b.id);
}

/**
 * Removes a detonated bomb and clears its carrier's carryingId. The blast itself is owned by step.
 * @param {object} ctx
 * @param {number} id
 * @param {object} _blast
 * @returns {void}
 */
export function onDetonated(ctx, id, _blast) {
  const { state } = ctx;
  const index = state.bombs.findIndex((b) => b.id === id);
  let carrierId = null;
  if (index !== -1) {
    const bomb = state.bombs[index];
    carrierId = bomb.carrierId;
    hold.clearKicked(ctx, bomb);
    state.bombs.splice(index, 1);
  }
  if (carrierId !== null) {
    const carrier = state.players[carrierId];
    if (carrier && carrier.carryingId === id) {
      carrier.carryingId = null;
      carrier.pumpTicks = 0;
    }
  }
  for (const player of state.players) {
    if (player.carryingId === id) {
      player.carryingId = null;
      player.pumpTicks = 0;
    }
  }
}

/**
 * Solid blockers made by resting, sliding or airborne bombs, never the moving body itself.
 * @param {object} ctx
 * @param {object} body
 * @returns {object[]}
 */
export function blockers(ctx, body) {
  const out = [];
  const bodyId = body && typeof body.id === 'number' ? body.id : null;
  for (const bomb of ctx.state.bombs) {
    if (bomb.id === bodyId) continue;
    if (bomb.phase === 'carried') continue;
    const radius = radiusOf(bomb);
    out.push(blockerAt(bomb.id, 'wall', {
      x: bomb.pos.x, y: bomb.pos.y - radius, z: bomb.pos.z,
    }, radius, radius * 2));
  }
  return out;
}

/**
 * Phase 13 cleanup: removes bombs that fell below the arena's kill plane and fixes carrier links.
 * @param {object} ctx
 * @returns {void}
 */
export function cleanup(ctx) {
  const { state } = ctx;
  const killY = ctx.arena.killY;
  for (let i = state.bombs.length - 1; i >= 0; i--) {
    const bomb = state.bombs[i];
    if (!(bomb.pos.y < killY)) continue;
    hold.clearKicked(ctx, bomb);
    state.bombs.splice(i, 1);
    for (const player of state.players) {
      if (player.carryingId === bomb.id) {
        player.carryingId = null;
        player.pumpTicks = 0;
      }
    }
  }
}
