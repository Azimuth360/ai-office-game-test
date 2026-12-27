// S1 player movement: ground acceleration and traction, gravity, facing, action, footsteps and taunt.
import { BUTTON, DT, TICK_RATE } from '../contracts/constants.js';
import { len2, norm2 } from '../contracts/dmath.js';
import { PLAYER_SHAPE, moveBody } from './collision.js';
import * as effective from './effective.js';

const EPSILON = 1e-9;
const FOOTSTEP_EVERY = Math.max(1, Math.floor(TICK_RATE / 4));
const ONE_SHOT_TICKS = 12;
const ONE_SHOT_ACTIONS = ['place', 'grab', 'throw', 'kick', 'cheer'];

/**
 * Advances one standing player for one tick.
 * @param {object} ctx
 * @param {object} player   live PlayerState
 * @param {object} input    InputFrame (moveX, moveZ, held, pressed)
 * @returns {{grounded: boolean, contacts: object[]}} the moveBody result
 */
export function move(ctx, player, input) {
  const stunned = player.stunTicks > 0;
  let moveX = input && Number.isFinite(input.moveX) ? input.moveX : 0;
  let moveZ = input && Number.isFinite(input.moveZ) ? input.moveZ : 0;
  const rawLen = len2(moveX, moveZ);
  if (rawLen > 1) {
    moveX /= rawLen;
    moveZ /= rawLen;
  }
  const inputLen = len2(moveX, moveZ);
  const moving = !stunned && inputLen > EPSILON;

  if (moving) {
    const dir = norm2(moveX, moveZ);
    player.facing = { x: dir.x, z: dir.z };
  }

  if (player.grounded) {
    const maxSpeed = effective.speed(ctx, player);
    const targetX = moving ? moveX * maxSpeed : 0;
    const targetZ = moving ? moveZ * maxSpeed : 0;
    const currentSpeed = len2(player.vel.x, player.vel.z);
    if (moving) {
      const accel = effective.acceleration(ctx, player) * DT;
      const dvx = targetX - player.vel.x;
      const dvz = targetZ - player.vel.z;
      const dvLen = len2(dvx, dvz);
      if (dvLen <= accel) {
        player.vel.x = targetX;
        player.vel.z = targetZ;
      } else if (dvLen > EPSILON) {
        player.vel.x += (dvx / dvLen) * accel;
        player.vel.z += (dvz / dvLen) * accel;
      }
    } else {
      const drop = effective.traction(ctx, player) * DT;
      if (currentSpeed <= drop) {
        player.vel.x = 0;
        player.vel.z = 0;
      } else if (currentSpeed > EPSILON) {
        const keep = (currentSpeed - drop) / currentSpeed;
        player.vel.x *= keep;
        player.vel.z *= keep;
      }
    }
  }

  // moveBody adds no gravity. A grounded body is snapped back and has vel.y cleared by the sweep.
  player.vel.y -= effective.gravity(ctx, player) * DT;

  const wasLaunched = player.action === 'launched';
  const result = moveBody(ctx.world, ctx.state, player, PLAYER_SHAPE, {
    grounded: player.grounded,
    blockers: ctx.blockers(player),
    ledgeGuard: effective.ledgeGuard(ctx, player),
  });
  player.grounded = result.grounded;

  let action = 'idle';
  if (player.action === 'ko') action = 'ko';
  else if (stunned) action = 'stunned';
  else if (wasLaunched && !result.grounded) action = 'launched';
  else if (player.action === 'pump' && player.carryingId !== null && player.pumpTicks > 0) action = 'pump';
  else if (ONE_SHOT_ACTIONS.includes(player.action) && player.actionTicks < ONE_SHOT_TICKS) {
    action = player.action;
  } else if (moving) action = 'run';
  ctx.setAction(player, action);

  const walkingNow = len2(player.vel.x, player.vel.z) > EPSILON;
  const canFootstep = action !== 'stunned' && action !== 'ko' && action !== 'launched';
  if (result.grounded && moving && walkingNow && canFootstep
    && player.actionTicks % FOOTSTEP_EVERY === 0) {
    ctx.emit('footstep', { playerId: player.id, pos: { ...player.pos } });
  }

  if (!stunned && ctx.pressed(player, BUTTON.TAUNT) && ctx.consume(player, BUTTON.TAUNT)) {
    ctx.emit('taunt', { playerId: player.id });
  }

  return result;
}
