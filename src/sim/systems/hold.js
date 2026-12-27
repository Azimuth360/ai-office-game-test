// S2 carrying and handling: grab, air catch, pump, overcook, throw, kick, bomb hop and drops.
import { ASSIST, BOMB, BOMB_MINI, BONK, BUTTON, PLAYER } from '../../contracts/constants.js';
import { statsFor } from '../../contracts/battle-rules.js';
import { cosTurns, len2, norm2 } from '../../contracts/dmath.js';
import { boxDistanceXZ } from '../../contracts/types.js';
import { ballShape, groundAt, moveBody, syncWorld } from '../collision.js';
import * as effective from '../effective.js';
import * as bonk from './bonk.js';

const EPSILON = 1e-9;

/** @returns {number} */
const radiusOf = (bomb) => (bomb.variant === 'mini' ? BOMB_MINI.radius : BOMB.radius[bomb.tier - 1]);

/** Plain-JSON per-round memory. `kicked` holds bombs that may slide without traction until they hit something. */
function auxOf(ctx) {
  const { aux } = ctx.state;
  if (!aux.hold || typeof aux.hold !== 'object') aux.hold = { kicked: [], pump: [] };
  if (!Array.isArray(aux.hold.kicked)) aux.hold.kicked = [];
  if (!Array.isArray(aux.hold.pump)) aux.hold.pump = [];
  return aux.hold;
}

/**
 * Creates the hold module's aux memory for a round.
 * @param {object} ctx
 * @returns {void}
 */
export function init(ctx) {
  ctx.state.aux.hold = { kicked: [], pump: [] };
}

/**
 * Forgets the fractional pump progress of a player's carried bomb.
 * @param {object} ctx
 * @param {object} player
 * @returns {void}
 */
function clearPump(ctx, player) {
  const aux = auxOf(ctx);
  aux.pump = aux.pump.filter((record) => record.playerId !== player.id);
}

/**
 * The pump fraction record for the bomb in a player's hands, replacing one left by another bomb.
 * @param {object} ctx
 * @param {object} player
 * @param {object} bomb
 * @returns {{playerId: number, bombId: number, fraction: number}}
 */
function pumpRecord(ctx, player, bomb) {
  const aux = auxOf(ctx);
  const existing = aux.pump.find((record) => record.playerId === player.id);
  if (existing && existing.bombId === bomb.id) return existing;
  aux.pump = aux.pump.filter((record) => record.playerId !== player.id);
  const record = { playerId: player.id, bombId: bomb.id, fraction: 0 };
  aux.pump.push(record);
  return record;
}

/**
 * True while a kicked bomb is still sliding and has not touched anything.
 * @param {object} ctx
 * @param {object} bomb
 * @returns {boolean}
 */
export function isKicked(ctx, bomb) {
  return auxOf(ctx).kicked.some((id) => id === bomb.id);
}

/**
 * Stops exempting a kicked bomb from traction.
 * @param {object} ctx
 * @param {object} bomb
 * @returns {void}
 */
export function clearKicked(ctx, bomb) {
  const aux = auxOf(ctx);
  aux.kicked = aux.kicked.filter((id) => id !== bomb.id);
}

/**
 * Starts exempting a kicked bomb from traction.
 * @param {object} ctx
 * @param {object} bomb
 * @returns {void}
 */
function markKicked(ctx, bomb) {
  const aux = auxOf(ctx);
  if (!aux.kicked.some((id) => id === bomb.id)) aux.kicked.push(bomb.id);
}

/**
 * The centre of a player's upright body.
 * @param {object} player
 * @returns {{x: number, y: number, z: number}}
 */
function carrierCentre(player) {
  return { x: player.pos.x, y: player.pos.y + PLAYER.height / 2, z: player.pos.z };
}

/**
 * Where a carried bomb sits above its carrier's head.
 * @param {object} player
 * @param {number} radius
 * @returns {{x: number, y: number, z: number}}
 */
function heldPoint(player, radius) {
  return { x: player.pos.x, y: player.pos.y + PLAYER.height + radius, z: player.pos.z };
}

/**
 * Finds a bomb in the live state by id.
 * @param {object} ctx
 * @param {number} id
 * @returns {object|null}
 */
function bombOf(ctx, id) {
  return ctx.state.bombs.find((b) => b.id === id) ?? null;
}

/**
 * The nearest non-carried bomb within reach, or null. A tie goes to the lower id.
 * @param {object} ctx
 * @param {object} player
 * @returns {object|null}
 */
function findGrabTarget(ctx, player) {
  const centre = carrierCentre(player);
  let best = null;
  let bestDistance = Infinity;
  for (const bomb of ctx.state.bombs) {
    if (bomb.phase === 'carried') continue;
    const dx = bomb.pos.x - centre.x;
    const dy = bomb.pos.y - centre.y;
    const dz = bomb.pos.z - centre.z;
    const distance = len2(len2(dx, dz), dy);
    if (distance > PLAYER.grabReach + radiusOf(bomb) + EPSILON) continue;
    if (best === null || distance < bestDistance - EPSILON
      || (Math.abs(distance - bestDistance) <= EPSILON && bomb.id < best.id)) {
      best = bomb;
      bestDistance = distance;
    }
  }
  return best;
}

/**
 * A living rival inside the aim cone, as a unit horizontal direction, or null.
 * @param {object} ctx
 * @param {object} player
 * @returns {{x: number, z: number}|null}
 */
function aimDirection(ctx, player) {
  const facing = norm2(player.facing.x, player.facing.z);
  const assist = ASSIST[player.assist] ?? ASSIST.off;
  const limit = cosTurns(assist.aimAssistDeg / 360);
  let best = null;
  let bestDistance = Infinity;
  for (const rival of ctx.standing()) {
    if (rival.id === player.id || rival.team === player.team) continue;
    const dx = rival.pos.x - player.pos.x;
    const dz = rival.pos.z - player.pos.z;
    const distance = len2(dx, dz);
    if (distance < EPSILON) continue;
    const dot = (dx / distance) * facing.x + (dz / distance) * facing.z;
    if (dot < limit - EPSILON) continue;
    if (distance < bestDistance - EPSILON
      || (Math.abs(distance - bestDistance) <= EPSILON && (best === null || rival.id < best.id))) {
      best = { x: dx / distance, z: dz / distance, id: rival.id };
      bestDistance = distance;
    }
  }
  return best === null ? null : { x: best.x, z: best.z };
}

/**
 * Throw speed and arc for a bomb's size.
 * @param {object} ctx
 * @param {object} player
 * @param {object} bomb
 * @returns {{x: number, y: number, z: number}}
 */
function throwVelocity(ctx, player, bomb) {
  const force = statsFor(player.charId, ctx.rules.classicStats).throwForce;
  const aim = aimDirection(ctx, player);
  const dir = aim ?? norm2(player.facing.x, player.facing.z);
  const speed = (bomb.variant === 'mini' ? BOMB_MINI.throwSpeed : BOMB.throwSpeed[bomb.tier - 1]) * force;
  const up = (bomb.variant === 'mini' ? BOMB_MINI.throwUp : BOMB.throwUp[bomb.tier - 1]) * force;
  return { x: dir.x * speed, y: up, z: dir.z * speed };
}

/**
 * Takes a held bomb through the pump tiers, mega core and overcook.
 * @param {object} ctx
 * @param {object} player
 * @param {object} bomb
 * @param {object} input
 * @returns {void}
 */
function pumpTick(ctx, player, bomb, input) {
  const held = ((input && input.held ? input.held : 0) & BUTTON.PUMP) !== 0;
  if (bomb.variant !== 'standard') {
    clearPump(ctx, player);
    if (player.action === 'pump') ctx.setAction(player, 'idle');
    return;
  }
  let pumping = false;
  if (held) {
    if (player.stats.megaCore === true) {
      player.stats.megaCore = false;
      player.pumpTicks = Math.max(player.pumpTicks, BOMB.pumpTicks[2]);
      clearPump(ctx, player);
    } else if (player.pumpTicks < BOMB.pumpTicks[2]) {
      const pump = statsFor(player.charId, ctx.rules.classicStats).pump;
      const record = pumpRecord(ctx, player, bomb);
      let total = record.fraction + pump;
      const whole = Math.floor(total + EPSILON);
      if (whole > 0) {
        const cap = BOMB.pumpTicks[2];
        if (player.pumpTicks + whole >= cap) {
          player.pumpTicks = cap;
          total = 0;
        } else {
          player.pumpTicks += whole;
          total -= whole;
        }
      }
      if (Math.abs(total) < EPSILON) total = 0;
      record.fraction = total;
    } else {
      player.pumpTicks += 1;
    }
    pumping = true;
  } else if (bomb.tier >= 3) {
    // A tier 3 bomb keeps cooking whether or not the pump is held.
    player.pumpTicks += 1;
  }
  if (pumping) ctx.setAction(player, 'pump');
  else if (player.action === 'pump') ctx.setAction(player, 'idle');

  let tier = bomb.tier;
  if (player.pumpTicks >= BOMB.pumpTicks[2]) tier = 3;
  else if (player.pumpTicks >= BOMB.pumpTicks[1]) tier = 2;
  if (tier > bomb.tier) {
    bomb.tier = tier;
    bomb.blastRadius = effective.blastRadius(ctx, player, bomb.tier, bomb.variant);
    ctx.hooks.onPump(player, bomb);
    ctx.emit('bomb_pumped', { bombId: bomb.id, playerId: player.id, tier: bomb.tier });
  }
  if (bomb.tier >= 3
    && player.pumpTicks >= BOMB.pumpTicks[2] + BOMB.overcookTicks) {
    bomb.fuseTicks = 0;
  }
}

/**
 * Grabs a bomb, ending any flight and turning an air catch into the catcher's bomb.
 * @param {object} ctx
 * @param {object} player
 * @param {object} bomb
 * @returns {void}
 */
function grabBomb(ctx, player, bomb) {
  const caughtInAir = bomb.phase === 'airborne';
  bonk.endFlight(ctx, bomb);
  clearKicked(ctx, bomb);
  clearPump(ctx, player);
  bomb.phase = 'carried';
  bomb.carrierId = player.id;
  bomb.vel.x = 0;
  bomb.vel.y = 0;
  bomb.vel.z = 0;
  if (caughtInAir) bomb.ownerId = player.id;
  player.carryingId = bomb.id;
  player.pumpTicks = bomb.variant === 'mini' ? 0 : BOMB.pumpTicks[bomb.tier - 1];
  bomb.pos = heldPoint(player, radiusOf(bomb));
  ctx.setAction(player, 'grab');
  ctx.emit('bomb_grabbed', { bombId: bomb.id, playerId: player.id });
}

/**
 * Sweeps the bomb out of the carrier's body, then launches it.
 * @param {object} ctx
 * @param {object} player
 * @param {object} bomb
 * @returns {void}
 */
function throwBomb(ctx, player, bomb) {
  const radius = radiusOf(bomb);
  const release = { x: bomb.pos.x, y: bomb.pos.y, z: bomb.pos.z };
  const centre = carrierCentre(player);
  bomb.pos = { x: centre.x, y: centre.y, z: centre.z };
  bomb.vel = {
    x: release.x - centre.x, y: release.y - centre.y, z: release.z - centre.z,
  };
  moveBody(ctx.world, ctx.state, bomb, ballShape(radius), {
    grounded: false,
    restitution: 0,
    blockers: ctx.blockers(bomb),
    ledgeGuard: false,
    dt: 1,
  });

  player.carryingId = null;
  player.pumpTicks = 0;
  clearPump(ctx, player);
  bomb.carrierId = null;
  bomb.phase = 'airborne';
  const velocity = throwVelocity(ctx, player, bomb);
  bomb.vel.x = velocity.x;
  bomb.vel.y = velocity.y;
  bomb.vel.z = velocity.z;
  bomb.fuseTicks = Math.max(bomb.fuseTicks, BOMB.minFuseAfterThrow);
  bonk.startFlight(ctx, bomb, player.id);
  ctx.hooks.onThrow(player, bomb);
  ctx.setAction(player, 'throw');
  ctx.emit('bomb_thrown', {
    bombId: bomb.id, playerId: player.id, pos: { ...bomb.pos }, vel: { ...bomb.vel },
  });
}

/**
 * Phase 2 for one standing player: grabs, throws, pumps and overcooks.
 * @param {object} ctx
 * @param {object} player
 * @param {object} input
 * @returns {void}
 */
export function act(ctx, player, input) {
  const carried = player.carryingId === null ? null : bombOf(ctx, player.carryingId);
  if (carried !== null && carried.carrierId === player.id) {
    if (ctx.pressed(player, BUTTON.BOMB) && ctx.consume(player, BUTTON.BOMB)) {
      throwBomb(ctx, player, carried);
      return;
    }
    pumpTick(ctx, player, carried, input);
    return;
  }
  clearPump(ctx, player);
  if (player.carryingId === null && ctx.pressed(player, BUTTON.GRAB)) {
    const target = findGrabTarget(ctx, player);
    if (target !== null && ctx.consume(player, BUTTON.GRAB)) grabBomb(ctx, player, target);
  }
}

/**
 * Throws the bomb a player is carrying without a button press, for butterfingers.
 * @param {object} ctx
 * @param {object} player
 * @returns {void}
 */
export function forceThrow(ctx, player) {
  if (player.carryingId === null) return;
  const bomb = bombOf(ctx, player.carryingId);
  if (bomb === null || bomb.carrierId !== player.id) return;
  throwBomb(ctx, player, bomb);
}

/**
 * True when a ball centred at (x, y, z) overlaps any arena solid, crate or ramp.
 * @param {object} ctx
 * @param {number} x
 * @param {number} y
 * @param {number} z
 * @param {number} radius
 * @returns {boolean}
 */
function overlapsWorld(ctx, x, y, z, radius) {
  syncWorld(ctx.world, ctx.state);
  const boxes = [...ctx.world.solids, ...ctx.world.crates, ...ctx.world.ramps];
  for (const box of boxes) {
    if (box.max.y <= y - radius + EPSILON || box.min.y >= y + radius - EPSILON) continue;
    if (boxDistanceXZ(box, x, z) < radius - EPSILON) return true;
  }
  return false;
}

/**
 * A free place to drop a carried bomb: above the head first, then beside on the ground.
 * @param {object} ctx
 * @param {object} player
 * @param {number} radius
 * @returns {{x: number, y: number, z: number, grounded: boolean}}
 */
function freeDropSpot(ctx, player, radius) {
  const above = heldPoint(player, radius);
  if (!overlapsWorld(ctx, above.x, above.y, above.z, radius)) {
    return { x: above.x, y: above.y, z: above.z, grounded: false };
  }
  const facing = norm2(player.facing.x, player.facing.z);
  const raw = [
    [-facing.x, -facing.z], [facing.x, facing.z],
    [-facing.z, facing.x], [facing.z, -facing.x],
    [-facing.x - facing.z, -facing.z + facing.x],
    [-facing.x + facing.z, -facing.z - facing.x],
    [facing.x - facing.z, facing.z + facing.x],
    [facing.x + facing.z, facing.z - facing.x],
  ];
  const first = PLAYER.radius + radius + 0.05;
  const distances = [first, first * 2];
  for (const distance of distances) {
    for (const [dx, dz] of raw) {
      const dir = norm2(dx, dz);
      const x = player.pos.x + dir.x * distance;
      const z = player.pos.z + dir.z * distance;
      const ground = groundAt(ctx.world, ctx.state, x, z, player.pos.y);
      if (ground === null) continue;
      const y = ground + radius;
      if (!overlapsWorld(ctx, x, y, z, radius)) return { x, y, z, grounded: true };
    }
  }
  return { x: above.x, y: above.y, z: above.z, grounded: false };
}

/**
 * Drops a carried bomb without giving it a flight.
 * @param {object} ctx
 * @param {object} player
 * @returns {void}
 */
function dropCarried(ctx, player) {
  if (player.carryingId === null) return;
  const bomb = bombOf(ctx, player.carryingId);
  player.carryingId = null;
  player.pumpTicks = 0;
  clearPump(ctx, player);
  if (bomb === null || bomb.carrierId !== player.id) return;
  bomb.carrierId = null;
  bonk.endFlight(ctx, bomb);
  const spot = freeDropSpot(ctx, player, radiusOf(bomb));
  bomb.pos.x = spot.x;
  bomb.pos.y = spot.y;
  bomb.pos.z = spot.z;
  bomb.vel.x = 0;
  bomb.vel.y = 0;
  bomb.vel.z = 0;
  bomb.phase = spot.grounded ? 'resting' : 'airborne';
}

/**
 * Kicks resting bombs the walking player ran into.
 * @param {object} ctx
 * @param {object} player
 * @param {object} moved
 * @returns {void}
 */
function kickContacts(ctx, player, moved) {
  if (player.stats.kick !== true || player.stunTicks > 0 || !player.grounded) return;
  if (player.action === 'idle' || player.action === 'launched'
    || player.action === 'stunned' || player.action === 'ko') return;
  const dir = norm2(player.facing.x, player.facing.z);
  const seen = [];
  let kicked = false;
  for (const contact of moved.contacts) {
    if (contact.kind !== 'blocker' || contact.side !== 'wall' || contact.speed <= EPSILON) continue;
    if (seen.includes(contact.id)) continue;
    seen.push(contact.id);
    const bomb = bombOf(ctx, contact.id);
    if (bomb === null || bomb.phase !== 'resting') continue;
    bomb.phase = 'sliding';
    bomb.vel.x = dir.x * BOMB.kickSpeed;
    bomb.vel.y = 0;
    bomb.vel.z = dir.z * BOMB.kickSpeed;
    markKicked(ctx, bomb);
    ctx.emit('bomb_kicked', { bombId: bomb.id, playerId: player.id, pos: { ...bomb.pos } });
    kicked = true;
  }
  if (kicked) ctx.setAction(player, 'kick');
}

/**
 * Bounces a player who lands on top of a resting bomb, leaving the bomb untouched.
 * @param {object} ctx
 * @param {object} player
 * @param {object} from
 * @returns {void}
 */
function bombHop(ctx, player, from) {
  for (const bomb of ctx.state.bombs) {
    if (bomb.phase !== 'resting') continue;
    const radius = radiusOf(bomb);
    const top = bomb.pos.y + radius;
    if (from.y < top - EPSILON || player.pos.y > top + EPSILON) continue;
    if (player.vel.y > 0) continue;
    if (len2(player.pos.x - bomb.pos.x, player.pos.z - bomb.pos.z) > radius + PLAYER.radius + EPSILON) {
      continue;
    }
    if (player.pos.y < top) player.pos.y = top;
    player.vel.y = BONK.hopUp;
    player.grounded = false;
    ctx.setAction(player, 'launched');
    return;
  }
}

/**
 * Phase 3 after movement: the carried bomb follows, then walking kicks and bomb hops.
 * @param {object} ctx
 * @param {object} player
 * @param {object} from
 * @param {object} moved
 * @returns {void}
 */
export function afterMove(ctx, player, from, moved) {
  if (player.carryingId !== null) {
    const bomb = bombOf(ctx, player.carryingId);
    if (bomb !== null) {
      const point = heldPoint(player, radiusOf(bomb));
      bomb.pos.x = point.x;
      bomb.pos.y = point.y;
      bomb.pos.z = point.z;
      bomb.vel.x = 0;
      bomb.vel.y = 0;
      bomb.vel.z = 0;
    }
  }
  kickContacts(ctx, player, moved);
  bombHop(ctx, player, from);
}

/**
 * Drops the carried bomb when the player is stunned.
 * @param {object} ctx
 * @param {object} player
 * @returns {void}
 */
export function onStun(ctx, player) {
  dropCarried(ctx, player);
}

/**
 * Drops the carried bomb when the player is KO'd.
 * @param {object} ctx
 * @param {object} player
 * @returns {void}
 */
export function onKo(ctx, player) {
  dropCarried(ctx, player);
}
