// OPUS PACK (S3). Protected: report a bug here, do not edit.
// What a blast pushes: players, loose bombs and debris. How hard, which way, and who gets the credit.
//
// This file changes velocity, and bomb and player state that goes with it. It never changes a position, a fuse, an
// owner or hearts. Bodies move later through moveBody, which sweeps them, so no push can put one through a wall.
//
// Who does what for a bomb near a blast, decided by `bombZone` alone so the two files cannot disagree:
//   'chain'   in the open, inside blast.radius    chains.js lights it. Not pushed here.
//   'launch'  in the open, in the ring outside    launched here. chains.js leaves it alone.
//   'push'    behind cover, anywhere in reach     slides here with 35% of the push. chains.js leaves it alone.
//   null      out of reach, or carried            nobody touches it.
import { knockbackSpeedAt } from '../../contracts/battle-rules.js';
import { BOMB_MINI, BOMB_PHYSICS, PLAYER, SHOCKWAVE } from '../../contracts/constants.js';
import { len2, norm2 } from '../../contracts/dmath.js';
import { isOccluded } from '../../contracts/types.js';
import { clampSpeed } from '../collision.js';
// Namespace imports, so this file still links while effective.js lacks knockbackScale(ctx, player).
import * as effective from '../effective.js';
import * as ko from '../ko.js';
import * as bonk from './bonk.js';

/**
 * @typedef {object} Push
 * @property {{x: number, z: number}} dir   unit vector across the ground, away from the blast
 * @property {number} speed   m/s after falloff and cover, before mass
 * @property {boolean} covered   a solid stands between the blast and the body
 */

/** state.aux.shockwave.launches holds {bombId, byId} for each launched bomb that has not been grabbed since. */
export function init(ctx) { ctx.state.aux.shockwave = { launches: [] }; }

/** The push on a body whose nearest point is `point`, or null out of reach. @returns {Push|null} */
function pushAt(ctx, blast, point, distance) {
  const speed = knockbackSpeedAt(blast.variant, blast.tier, blast.radius, distance);
  if (speed === 0) return null;
  const covered = isOccluded(ctx.arena, ctx.state, blast.pos, point);
  return {
    dir: norm2(point.x - blast.pos.x, point.z - blast.pos.z),
    speed: covered ? speed * SHOCKWAVE.occludedScale : speed,
    covered,
  };
}

/** Distance between the centres of a blast and a bomb or debris piece. */
const centreDistance = (blast, { pos }) => len2(len2(pos.x - blast.pos.x, pos.z - blast.pos.z), pos.y - blast.pos.y);

const zoneFor = (push, blast, distance) => {
  if (push.covered) return 'push';
  return distance <= blast.radius ? 'chain' : 'launch';
};

/**
 * What a blast does to a bomb. chains.js must light exactly the bombs for which this returns 'chain'.
 * @returns {'chain'|'launch'|'push'|null}
 */
export function bombZone(ctx, blast, bomb) {
  if (bomb.phase === 'carried') return null;
  const distance = centreDistance(blast, bomb);
  const push = pushAt(ctx, blast, bomb.pos, distance);
  return push === null ? null : zoneFor(push, blast, distance);
}

/** Who gets the credit for what a blast does: the owner of its chain, or of the blast if it has no chain yet. */
export function creditFor(ctx, blast) {
  const chain = ctx.state.chains.find((c) => c.id === blast.chainId);
  return chain === undefined ? blast.ownerId : chain.ownerId;
}

/** Who last launched a bomb, or null. When it explodes, that player and not its owner gets the credit. */
export function launcherOf(ctx, bombId) {
  return ctx.state.aux.shockwave.launches.find((l) => l.bombId === bombId)?.byId ?? null;
}

/** Forgets the launcher of every bomb that is gone or has been grabbed. chains.tick calls this once per tick. */
export function forgetLaunches(ctx) {
  const { aux, bombs } = ctx.state;
  aux.shockwave.launches = aux.shockwave.launches
    .filter((l) => bombs.some((b) => b.id === l.bombId && b.phase !== 'carried'));
}

/**
 * Sideways speeds add up, so opposite blasts cancel. Lift does not add up: a long chain would otherwise throw a body
 * out of the arena, because vertical speed has no cap.
 */
function shove(vel, dir, speed, lift) {
  vel.x += dir.x * speed;
  vel.z += dir.z * speed;
  vel.y = Math.max(vel.y, lift);
}

function pushPlayer(ctx, blast, player, byId) {
  const { pos, vel } = player;
  // Nearest point of the upright body, the same measure as for hearts
  const y = Math.min(pos.y + PLAYER.height, Math.max(pos.y, blast.pos.y));
  const across = Math.max(0, len2(pos.x - blast.pos.x, pos.z - blast.pos.z) - PLAYER.radius);
  const push = pushAt(ctx, blast, { x: pos.x, y, z: pos.z }, len2(across, y - blast.pos.y));
  if (push === null) return;
  const speed = push.speed * effective.knockbackScale(ctx, player);
  shove(vel, push.dir, speed, Math.max(SHOCKWAVE.playerUpMin, speed * SHOCKWAVE.playerUpScale));
  clampSpeed(vel);
  player.grounded = false;
  if (player.stunTicks === 0) ctx.setAction(player, 'launched');
  // With friendly fire off, a teammate's blast still pushes but never earns a ring-out.
  const friendly = byId !== null && byId !== player.id && !ctx.rules.friendlyFire
    && ctx.state.players[byId].team === player.team;
  if (byId !== null && !friendly) ko.credit(ctx, player, byId);
  ctx.hooks.onLaunch(player);
  ctx.emit('player_knocked', { playerId: player.id, blastId: blast.id, byId, vel });
}

function capBombSpeed(vel) {
  const speed = len2(vel.x, vel.z);
  if (speed <= SHOCKWAVE.bombMaxSpeed) return;
  vel.x *= SHOCKWAVE.bombMaxSpeed / speed;
  vel.z *= SHOCKWAVE.bombMaxSpeed / speed;
}

function pushBomb(ctx, blast, bomb, byId) {
  if (bomb.phase === 'carried') return;
  const distance = centreDistance(blast, bomb);
  const push = pushAt(ctx, blast, bomb.pos, distance);
  if (push === null) return;
  const zone = zoneFor(push, blast, distance);
  if (zone === 'chain') return;
  const { vel } = bomb;
  const speed = push.speed / (bomb.variant === 'mini' ? BOMB_MINI.mass : BOMB_PHYSICS.mass[bomb.tier - 1]);
  if (zone === 'push') {
    shove(vel, push.dir, speed, vel.y); // no lift
    capBombSpeed(vel);
    if (bomb.phase === 'resting') bomb.phase = 'sliding';
    return;
  }
  shove(vel, push.dir, speed, Math.max(SHOCKWAVE.bombUpMin, speed * SHOCKWAVE.bombUpScale));
  capBombSpeed(vel);
  bomb.phase = 'airborne';
  bonk.startFlight(ctx, bomb, byId); // it can now bonk heads, for the launcher
  const { shockwave } = ctx.state.aux;
  shockwave.launches = shockwave.launches.filter((l) => l.bombId !== bomb.id);
  if (byId !== null) shockwave.launches.push({ bombId: bomb.id, byId });
  ctx.emit('bomb_launched', { bombId: bomb.id, blastId: blast.id, byId, pos: bomb.pos, vel });
}

/** Debris has no mass in the contracts, so it counts as 1. It cannot chain, so it flies from inside the blast too. */
function pushDebris(ctx, blast, piece) {
  const push = pushAt(ctx, blast, piece.pos, centreDistance(blast, piece));
  if (push === null) return;
  shove(piece.vel, push.dir, push.speed, Math.max(SHOCKWAVE.bombUpMin, push.speed * SHOCKWAVE.bombUpScale));
  clampSpeed(piece.vel);
  piece.grounded = false;
}

/** Called by step.js once for each new blast, after hearts are taken and before bombs are lit and cover breaks. */
export function apply(ctx, blast) {
  const byId = creditFor(ctx, blast);
  for (const player of ctx.standing()) pushPlayer(ctx, blast, player, byId);
  for (const bomb of ctx.state.bombs) pushBomb(ctx, blast, bomb, byId);
  for (const piece of ctx.state.debris) pushDebris(ctx, blast, piece);
}
