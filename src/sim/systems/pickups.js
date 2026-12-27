// S4 power-ups: crates drop their loot, standing players take it, and effects apply to their stats.
import { PLAYER } from '../../contracts/constants.js';
import { len2 } from '../../contracts/dmath.js';
import * as effective from '../effective.js';
import * as curses from './curses.js';

const PICKUP_RADIUS = 0.4; // metres around a pickup's position
const MINI_PACK_BOMBS = 5; // Mini bombs granted by a miniPack
const EPSILON = 1e-9;

/**
 * Creates the pickups module's aux memory for a round.
 * @param {object} ctx
 * @returns {void}
 */
export function init(ctx) {
  ctx.state.aux.pickups = {};
}

/**
 * The pickup touches a player's upright body when its centre is within the pickup radius of the
 * body segment from the feet to the head.
 * @param {object} player
 * @param {object} pickup
 * @returns {boolean}
 */
function touches(player, pickup) {
  const horizontal = len2(pickup.pos.x - player.pos.x, pickup.pos.z - player.pos.z);
  const feet = player.pos.y;
  const head = player.pos.y + PLAYER.height;
  const verticalGap = Math.max(0, feet - pickup.pos.y, pickup.pos.y - head);
  return len2(horizontal, verticalGap) <= PICKUP_RADIUS + EPSILON;
}

/**
 * Applies one pickup's effect to a player. A pickup is used up even when nothing changes.
 * @param {object} ctx
 * @param {object} player
 * @param {string} kind   a PickupKind
 * @returns {void}
 */
function grant(ctx, player, kind) {
  const { stats } = player;
  switch (kind) {
    case 'bombUp':
      stats.bombs = Math.min(stats.bombs + 1, PLAYER.maxBombs);
      break;
    case 'fireUp':
      stats.fire = Math.min(stats.fire + 1, PLAYER.maxFireUps);
      break;
    case 'speedUp':
      stats.speed = Math.min(stats.speed + 1, PLAYER.maxSpeedUps);
      break;
    case 'heart':
      player.hearts = Math.max(player.hearts, Math.min(player.hearts + 1, effective.maxHearts(ctx, player)));
      break;
    case 'kick':
      stats.kick = true;
      break;
    case 'remote':
      stats.remote = true;
      break;
    case 'megaCore':
      stats.megaCore = true;
      break;
    case 'miniPack':
      stats.mini = MINI_PACK_BOMBS;
      break;
    case 'hex':
      curses.applyCurse(ctx, player, curses.randomCurseKind(ctx), PLAYER.curseTicks);
      break;
    default:
      break;
  }
}

/**
 * Spawns the crate's loot as a pickup when the crate breaks.
 * @param {object} ctx
 * @param {object} crate   the live CrateState
 * @param {number|null} _byPlayerId
 * @returns {void}
 */
export function onCrateBroken(ctx, crate, _byPlayerId) {
  const def = ctx.arena.crates.find((c) => c.id === crate.id);
  if (!def || def.loot === null || def.loot === undefined) return;
  const pickup = {
    id: ctx.newId(),
    kind: def.loot,
    pos: { ...crate.pos },
    age: 0,
  };
  ctx.state.pickups.push(pickup);
  ctx.emit('pickup_spawned', { pickupId: pickup.id, kind: pickup.kind, pos: { ...pickup.pos } });
}

/**
 * Phase 10: ages pickups, gives each one to the nearest touching standing player (lower id on a tie),
 * and removes taken pickups.
 * @param {object} ctx
 * @returns {void}
 */
export function tick(ctx) {
  const { state } = ctx;
  if (state.pickups.length === 0) return;
  for (const pickup of state.pickups) pickup.age += 1;

  const remaining = [];
  for (const pickup of state.pickups) {
    let best = null;
    let bestDistance = Infinity;
    for (const player of ctx.standing()) {
      if (!touches(player, pickup)) continue;
      const distance = len2(pickup.pos.x - player.pos.x, pickup.pos.z - player.pos.z);
      if (best === null || distance < bestDistance - EPSILON
        || (Math.abs(distance - bestDistance) <= EPSILON && player.id < best.id)) {
        best = player;
        bestDistance = distance;
      }
    }
    if (best === null) {
      remaining.push(pickup);
      continue;
    }
    ctx.emit('pickup_taken', { pickupId: pickup.id, kind: pickup.kind, playerId: best.id });
    grant(ctx, best, pickup.kind);
  }
  state.pickups = remaining;
}
