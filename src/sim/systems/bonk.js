// OPUS PACK (S2). Protected: report a bug here, do not edit.
// Head bonks (blueprint 3.4): who a thrown bomb hits, what that costs them, and where the bomb goes next.
//
// Only a bomb with a flight can bonk, so a placed, kicked or falling bomb never does. Callers must:
// - hold.js, on every grab, in the air or not: endFlight(ctx, bomb)
// - hold.js, on every throw:                   startFlight(ctx, bomb, player.id)
// - bombs.js, after moveBody, on any contact:  if (isSpent(bomb)) bomb.fuseTicks = 0
// - any system that launches a bomb (S3):      startFlight(ctx, bomb, <who gets the credit, or null>)
//
// A flight ends by itself when the bomb stops being airborne. A bounce that stays airborne does not end it.
import { BOMB, BOMB_MINI, BONK, DT, PLAYER } from '../../contracts/constants.js';
import { cosTurns, len2 } from '../../contracts/dmath.js';
// A namespace import, so this file still links while effective.js lacks the three functions used here:
// bombGravity(ctx, bomb), bonkHeadScale(ctx) and bonkDamageFromHop(ctx).
import * as effective from '../effective.js';
import * as ko from '../ko.js';

/** "A 60 degree cone" is the full opening angle, so 30 degrees to each side. */
const CONE_COS = cosTurns(BONK.retargetConeDeg / 2 / 360);
const ROUNDING = 1e-9; // a target exactly on the edge of the range or cone counts as inside
const SAMPLE_RADII = 0.25; // the path of one tick is tested every quarter radius, like moveBody

/**
 * @typedef {object} Flight   kept in state.aux.bonk.flights, one per thrown bomb
 * @property {number} bombId
 * @property {number|null} byId   the thrower or launcher: gets the credit and is never bonked by this flight
 * @property {(number|null)[]} hitAt   the tick this bomb last bonked each player, by player id
 */

const radiusOf = (bomb) => (bomb.variant === 'mini' ? BOMB_MINI.radius : BOMB.radius[bomb.tier - 1]);

export function init(ctx) { ctx.state.aux.bonk = { flights: [] }; }

/** Forgets who threw a bomb and sets its hops back to 0. Harmless for a bomb that is not in flight. */
export function endFlight(ctx, bomb) {
  const { aux, bombs } = ctx.state;
  bomb.hops = 0;
  // Bombs that exploded in the air are dropped here too, so the list cannot grow.
  aux.bonk.flights = aux.bonk.flights.filter((f) => f.bombId !== bomb.id && bombs.some((b) => b.id === f.bombId));
}

/**
 * Lets a bomb bonk from now on. Sets no velocity, phase or owner.
 * @param {number|null} byId   who threw or launched it, which need not be its owner
 */
export function startFlight(ctx, bomb, byId) {
  endFlight(ctx, bomb);
  ctx.state.aux.bonk.flights.push({ bombId: bomb.id, byId, hitAt: ctx.state.players.map(() => null) });
}

/** True once a bomb has used all its hops. The next thing it touches sets it off. */
export const isSpent = (bomb) => bomb.hops >= BONK.maxHops;

/** True when a ball at (x, y, z) touches the top `PLAYER.headZone` metres of a player. */
function touchesHead(player, x, y, z, radius, headRadius) {
  const top = player.pos.y + PLAYER.height;
  const across = Math.max(0, len2(x - player.pos.x, z - player.pos.z) - headRadius);
  const up = Math.max(0, top - PLAYER.headZone - y, y - top);
  return len2(across, up) <= radius;
}

/** The first player whose head the bomb touched on its way from `from`. The lower id wins a tie. */
function findVictim(ctx, bomb, from, flight) {
  const { tick } = ctx.state;
  const able = ctx.standing().filter((p) => p.id !== flight.byId
    && (flight.hitAt[p.id] === null || tick - flight.hitAt[p.id] >= BONK.sameVictimCooldown));
  if (able.length === 0) return null;
  const radius = radiusOf(bomb);
  const headRadius = PLAYER.radius * effective.bonkHeadScale(ctx);
  const dx = bomb.pos.x - from.x;
  const dy = bomb.pos.y - from.y;
  const dz = bomb.pos.z - from.z;
  const steps = Math.max(1, Math.ceil(len2(len2(dx, dz), dy) / (SAMPLE_RADII * radius)));
  for (let i = 1; i <= steps; i++) {
    const t = i / steps;
    const hit = able.find((p) => touchesHead(p, from.x + dx * t, from.y + dy * t, from.z + dz * t, radius, headRadius));
    if (hit) return hit;
  }
  return null;
}

/**
 * Ticks until a bomb that springs up now has come back down to height `y`, or null if it never gets that high.
 * Exact for the way the sim moves a bomb: each tick first adds gravity to the speed, then the speed to the height.
 * After n ticks it has risen v * n - a * n * (n + 1), with v and a as below.
 */
function ticksToFallTo(y, bomb, gravity) {
  const v = BONK.hopUp * DT;
  const a = (gravity * DT * DT) / 2;
  const root = (v - a) * (v - a) - 4 * a * (y - bomb.pos.y);
  return root < 0 ? null : Math.max(1, Math.ceil((v - a + Math.sqrt(root)) / (2 * a)));
}

/**
 * The nearest standing rival of the thrower, other than the victim, inside the range and cone. Both are measured
 * across the ground from the bomb. Someone too high up for the hop to come down on is not a target.
 * @returns {{dx: number, dz: number, ticks: number}|null}
 */
function findTarget(ctx, bomb, victim, byId) {
  const { vel, pos } = bomb;
  const speed = len2(vel.x, vel.z);
  if (speed < 1e-4) return null; // falling straight down, so there is no direction of travel
  const team = byId === null ? null : ctx.state.players[byId].team;
  const gravity = effective.bombGravity(ctx, bomb);
  let best = null;
  let nearest = Infinity;
  for (const p of ctx.standing()) {
    if (p.id === victim.id || p.id === byId || p.team === team) continue;
    const dx = p.pos.x - pos.x;
    const dz = p.pos.z - pos.z;
    const distance = len2(dx, dz);
    if (distance >= nearest || distance > BONK.retargetRange + ROUNDING) continue;
    if (dx * vel.x + dz * vel.z < CONE_COS * distance * speed - ROUNDING) continue;
    const ticks = ticksToFallTo(p.pos.y + PLAYER.height + radiusOf(bomb), bomb, gravity);
    if (ticks === null) continue;
    nearest = distance;
    best = { dx, dz, ticks };
  }
  return best;
}

/**
 * The launch. Up is always BONK.hopUp. Across, the bomb keeps BONK.speedKeep of its speed. With a target it turns
 * towards it, and slows down if it has to so that it lands on the target's head instead of flying over. It never
 * speeds up, so it falls short of a target that is too far for its size and speed.
 */
function relaunch(ctx, bomb, victim, byId) {
  const { vel } = bomb;
  const target = findTarget(ctx, bomb, victim, byId);
  const kept = len2(vel.x, vel.z) * BONK.speedKeep;
  if (target === null) {
    vel.x *= BONK.speedKeep;
    vel.z *= BONK.speedKeep;
  } else {
    const seconds = target.ticks * DT;
    const needed = len2(target.dx, target.dz) / seconds;
    const scale = (needed > kept ? kept / needed : 1) / seconds;
    vel.x = target.dx * scale;
    vel.z = target.dz * scale;
  }
  vel.y = BONK.hopUp;
}

/** What a bonk costs the victim. Harmless between teammates when friendly fire is off. */
function punish(ctx, bomb, victim, byId) {
  if (byId !== null) {
    if (!ctx.rules.friendlyFire && ctx.state.players[byId].team === victim.team) return;
    ko.credit(ctx, victim, byId);
  }
  if (bomb.hops === 1) ko.stun(ctx, victim, BONK.stunTicks, byId);
  const hurts = bomb.hops >= effective.bonkDamageFromHop(ctx) || bomb.tier >= BONK.damageFromTier;
  if (hurts && bomb.variant !== 'mini') {
    ko.hurt(ctx, victim, { amount: 1, cause: 'bonk', byId, blastId: null, chainId: null });
  }
}

/**
 * Called by step.js for each bomb that is not carried, straight after bombs.move.
 * @param {object} ctx
 * @param {object} bomb
 * @param {{x: number, y: number, z: number}} from   where the bomb was before it moved
 */
export function touch(ctx, bomb, from) {
  const flight = ctx.state.aux.bonk.flights.find((f) => f.bombId === bomb.id);
  if (flight === undefined) return;
  if (bomb.phase !== 'airborne') { endFlight(ctx, bomb); return; }
  const victim = findVictim(ctx, bomb, from, flight);
  if (victim === null) return;
  if (isSpent(bomb)) { bomb.fuseTicks = 0; return; } // step.js explodes it later this tick
  flight.hitAt[victim.id] = ctx.state.tick;
  bomb.hops += 1;
  relaunch(ctx, bomb, victim, flight.byId);
  ctx.emit('head_bonk', { bombId: bomb.id, playerId: victim.id, byId: flight.byId, pos: bomb.pos, hops: bomb.hops });
  punish(ctx, bomb, victim, flight.byId);
}
