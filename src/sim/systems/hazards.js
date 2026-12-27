// S4 arena hazards: conveyor belts, tides, gusts, bounce pads and lava.
// Hazards only add to velocity; they never set a position.
import { BOMB, BOMB_MINI, DEBRIS, DT } from '../../contracts/constants.js';
import { len2, norm2 } from '../../contracts/dmath.js';
import * as effective from '../effective.js';
import * as ko from '../ko.js';
import { hazardScale } from './boss.js';
import * as hold from './hold.js';

const EPSILON = 1e-9;
const GUST_AIR_MAX_ADD = 0.5; // most a gust adds to an airborne body in one tick
const PAD_STEER_ACCEL = 20; // m/s^2 of air steering allowed after a bounce pad launch

/**
 * Creates the hazards module's aux memory for a round.
 * @param {object} ctx
 * @returns {void}
 */
export function init(ctx) {
  ctx.state.aux.hazards = { padLaunched: [] };
}

/**
 * True when a hazard is active on this exact tick. Never a counter.
 * @param {object} hazard   a HazardDef
 * @param {number} tick
 * @returns {boolean}
 */
function isActive(hazard, tick) {
  return hazard.periodTicks === 0 || tick % hazard.periodTicks < hazard.activeTicks;
}

/**
 * True when a body's feet point is inside the hazard box.
 * @param {object} hazard
 * @param {number} x
 * @param {number} feetY
 * @param {number} z
 * @returns {boolean}
 */
function feetInBox(hazard, x, feetY, z) {
  return x >= hazard.min.x - EPSILON && x <= hazard.max.x + EPSILON
    && z >= hazard.min.z - EPSILON && z <= hazard.max.z + EPSILON
    && feetY >= hazard.min.y - EPSILON && feetY <= hazard.max.y + EPSILON;
}

/** Radius of a bomb's ball body. @param {object} bomb @returns {number} */
const bombRadius = (bomb) => (bomb.variant === 'mini' ? BOMB_MINI.radius : BOMB.radius[bomb.tier - 1]);

/** True for a bomb that is sitting or sliding on a surface. @param {object} bomb @returns {boolean} */
const bombGrounded = (bomb) => bomb.phase === 'resting' || bomb.phase === 'sliding';

/**
 * The walking velocity a player's input asks for, as movement.js computes it.
 * @param {object} ctx
 * @param {object} player
 * @returns {{x: number, z: number, moving: boolean}}
 */
function walkingTarget(ctx, player) {
  if (player.stunTicks > 0) return { x: 0, z: 0, moving: false };
  const input = ctx.inputs[player.id];
  let moveX = input && Number.isFinite(input.moveX) ? input.moveX : 0;
  let moveZ = input && Number.isFinite(input.moveZ) ? input.moveZ : 0;
  const rawLen = len2(moveX, moveZ);
  if (rawLen > 1) {
    moveX /= rawLen;
    moveZ /= rawLen;
  }
  if (len2(moveX, moveZ) <= EPSILON) return { x: 0, z: 0, moving: false };
  const speed = effective.speed(ctx, player);
  return { x: moveX * speed, z: moveZ * speed, moving: true };
}

/**
 * Adds the belt/gust force to a grounded body's velocity.
 * @param {object} body
 * @param {{x: number, z: number}} target   walking target, or zero
 * @param {number} grip   metres per second that movement takes off this tick
 * @param {{x: number, z: number}} dir   unit horizontal hazard direction
 * @param {number} power
 * @returns {void}
 */
function addBelt(body, target, grip, dir, power) {
  const along = (body.vel.x - target.x) * dir.x + (body.vel.z - target.z) * dir.z;
  const cap = power + grip;
  const add = Math.min(cap, Math.max(0, cap - along));
  body.vel.x += dir.x * add;
  body.vel.z += dir.z * add;
}

/**
 * Adds the airborne gust force to a body's velocity.
 * @param {object} body
 * @param {object} hazard
 * @param {number} power
 * @returns {void}
 */
function addAirGust(body, hazard, power) {
  const dir = hazard.dir;
  const along = body.vel.x * dir.x + body.vel.y * dir.y + body.vel.z * dir.z;
  const add = Math.min(GUST_AIR_MAX_ADD, Math.max(0, power - along));
  body.vel.x += dir.x * add;
  body.vel.y += dir.y * add;
  body.vel.z += dir.z * add;
}

/**
 * Marks a player as launched by a bounce pad, so air steering follows until landing.
 * @param {object} ctx
 * @param {number} playerId
 * @returns {void}
 */
function markPadLaunched(ctx, playerId) {
  const { aux } = ctx.state;
  if (!aux.hazards || !Array.isArray(aux.hazards.padLaunched)) aux.hazards = { padLaunched: [] };
  if (!aux.hazards.padLaunched.includes(playerId)) aux.hazards.padLaunched.push(playerId);
}

/**
 * Pulls pad-launched airborne players' horizontal velocity toward their walking target.
 * @param {object} ctx
 * @returns {void}
 */
function steerPadLaunchers(ctx) {
  const { aux, players } = ctx.state;
  if (!aux.hazards || !Array.isArray(aux.hazards.padLaunched)) return;
  const keep = [];
  const maxStep = PAD_STEER_ACCEL * DT;
  for (const id of aux.hazards.padLaunched) {
    const player = players[id];
    if (!player || !player.active || !player.alive || player.hearts <= 0 || player.grounded) continue;
    const target = walkingTarget(ctx, player);
    const dvx = target.x - player.vel.x;
    const dvz = target.z - player.vel.z;
    const dvLen = len2(dvx, dvz);
    if (dvLen <= maxStep) {
      player.vel.x = target.x;
      player.vel.z = target.z;
    } else if (dvLen > EPSILON) {
      player.vel.x += (dvx / dvLen) * maxStep;
      player.vel.z += (dvz / dvLen) * maxStep;
    }
    keep.push(id);
  }
  aux.hazards.padLaunched = keep;
}

/**
 * Applies one active hazard to every standing player, loose bomb and debris piece it touches.
 * @param {object} ctx
 * @param {object} hazard
 * @returns {void}
 */
function applyHazard(ctx, hazard) {
  const players = ctx.standing();
  const bombs = ctx.state.bombs;
  const debris = ctx.state.debris;
  const horizontalDir = norm2(hazard.dir.x, hazard.dir.z);

  if (hazard.kind === 'conveyor' || hazard.kind === 'tide') {
    const power = hazard.kind === 'conveyor' ? hazard.power * hazardScale(ctx, hazard) : hazard.power;
    for (const player of players) {
      if (!player.grounded || !feetInBox(hazard, player.pos.x, player.pos.y, player.pos.z)) continue;
      const target = walkingTarget(ctx, player);
      const grip = (target.moving ? effective.acceleration(ctx, player) : effective.traction(ctx, player)) * DT;
      addBelt(player, target, grip, horizontalDir, power);
    }
    for (const bomb of bombs) {
      if (bomb.phase === 'carried' || !bombGrounded(bomb) || hold.isKicked(ctx, bomb)) continue;
      const feet = bomb.pos.y - bombRadius(bomb);
      if (!feetInBox(hazard, bomb.pos.x, feet, bomb.pos.z)) continue;
      addBelt(bomb, { x: 0, z: 0 }, effective.traction(ctx, bomb) * DT, horizontalDir, power);
    }
    for (const piece of debris) {
      if (!piece.grounded) continue;
      const feet = piece.pos.y - DEBRIS.radius;
      if (!feetInBox(hazard, piece.pos.x, feet, piece.pos.z)) continue;
      addBelt(piece, { x: 0, z: 0 }, effective.traction(ctx, piece) * DT, horizontalDir, power);
    }
    return;
  }

  if (hazard.kind === 'gust') {
    const power = hazard.power * hazardScale(ctx, hazard);
    for (const player of players) {
      if (!feetInBox(hazard, player.pos.x, player.pos.y, player.pos.z)) continue;
      if (player.grounded) {
        const target = walkingTarget(ctx, player);
        const grip = (target.moving ? effective.acceleration(ctx, player) : effective.traction(ctx, player)) * DT;
        addBelt(player, target, grip, horizontalDir, power);
      } else {
        addAirGust(player, hazard, power);
      }
    }
    for (const bomb of bombs) {
      if (bomb.phase === 'carried') continue;
      const feet = bomb.pos.y - bombRadius(bomb);
      if (!feetInBox(hazard, bomb.pos.x, feet, bomb.pos.z)) continue;
      if (bombGrounded(bomb)) {
        addBelt(bomb, { x: 0, z: 0 }, effective.traction(ctx, bomb) * DT, horizontalDir, power);
      } else {
        addAirGust(bomb, hazard, power);
      }
    }
    for (const piece of debris) {
      const feet = piece.pos.y - DEBRIS.radius;
      if (!feetInBox(hazard, piece.pos.x, feet, piece.pos.z)) continue;
      if (piece.grounded) {
        addBelt(piece, { x: 0, z: 0 }, effective.traction(ctx, piece) * DT, horizontalDir, power);
      } else {
        addAirGust(piece, hazard, power);
      }
    }
    return;
  }

  if (hazard.kind === 'bouncePad') {
    for (const player of players) {
      if (!player.grounded || !feetInBox(hazard, player.pos.x, player.pos.y, player.pos.z)) continue;
      player.vel.y = Math.max(player.vel.y, hazard.power);
      player.grounded = false;
      ctx.setAction(player, 'launched');
      ctx.hooks.onLaunch(player);
      ctx.emit('player_launched', { playerId: player.id, pos: { ...player.pos }, surface: 'floor' });
      markPadLaunched(ctx, player.id);
    }
    for (const bomb of bombs) {
      if (bomb.phase === 'carried' || !bombGrounded(bomb)) continue;
      const feet = bomb.pos.y - bombRadius(bomb);
      if (!feetInBox(hazard, bomb.pos.x, feet, bomb.pos.z)) continue;
      bomb.vel.y = Math.max(bomb.vel.y, hazard.power);
      bomb.phase = 'airborne';
    }
    for (const piece of debris) {
      if (!piece.grounded) continue;
      const feet = piece.pos.y - DEBRIS.radius;
      if (!feetInBox(hazard, piece.pos.x, feet, piece.pos.z)) continue;
      piece.vel.y = Math.max(piece.vel.y, hazard.power);
      piece.grounded = false;
    }
    return;
  }

  if (hazard.kind === 'lava') {
    for (const player of players) {
      if (!feetInBox(hazard, player.pos.x, player.pos.y, player.pos.z)) continue;
      ko.hurt(ctx, player, {
        amount: hazard.power, cause: 'hazard', byId: null, blastId: null, chainId: null,
      });
    }
    for (const bomb of bombs) {
      if (bomb.phase === 'carried') continue;
      const feet = bomb.pos.y - bombRadius(bomb);
      if (!feetInBox(hazard, bomb.pos.x, feet, bomb.pos.z)) continue;
      bomb.fuseTicks = 0;
    }
  }
}

/**
 * Phase 4: applies every active hazard, then steers players still airborne from a bounce pad.
 * @param {object} ctx
 * @returns {void}
 */
export function tick(ctx) {
  const tickNow = ctx.state.tick;
  for (const hazard of ctx.arena.hazards) {
    if (!isActive(hazard, tickNow)) continue;
    applyHazard(ctx, hazard);
  }
  steerPadLaunchers(ctx);
}
