// S6 character perks: kettle guard, lantern flare, lodestone, parasol drift, quick flick and demolition charge.
import { BOMB, BOMB_MINI, BUTTON, DT, PERKS, PLAYER } from '../../contracts/constants.js';
import { perkFor } from '../../contracts/battle-rules.js';
import { len2 } from '../../contracts/dmath.js';
import * as effective from '../effective.js';
import * as ko from '../ko.js';

const EPSILON = 1e-9;

/** Plain-JSON per-round perk memory in state.aux.perks. */
function auxOf(ctx) {
  const { aux } = ctx.state;
  if (!aux.perks || typeof aux.perks !== 'object') {
    aux.perks = {
      pulled: [], pulling: [], drift: [], launched: [], flare: [], flick: [], heldPump: [], pressedPump: [],
    };
  }
  const perks = aux.perks;
  for (const key of ['pulled', 'pulling', 'drift', 'launched', 'flare', 'flick', 'heldPump', 'pressedPump']) {
    if (!Array.isArray(perks[key])) perks[key] = [];
  }
  return perks;
}

/** The active perk id for a player, honouring Classic Stats. */
function perkOf(ctx, player) {
  return perkFor(player.charId, ctx.rules.classicStats);
}

/** Announces one perk use. */
function trigger(ctx, player, perkId, pos = player.pos) {
  ctx.emit('perk_triggered', {
    playerId: player.id, perkId, pos: { x: pos.x, y: pos.y, z: pos.z },
  });
}

const radiusOf = (bomb) => (bomb.variant === 'mini' ? BOMB_MINI.radius : BOMB.radius[bomb.tier - 1]);

/** True when a bomb sphere overlaps a player's upright body. */
function bombTouchesPlayer(bomb, player) {
  const horizontal = Math.max(0, len2(bomb.pos.x - player.pos.x, bomb.pos.z - player.pos.z) - PLAYER.radius);
  const top = player.pos.y + PLAYER.height;
  const vertical = Math.max(0, player.pos.y - bomb.pos.y, bomb.pos.y - top);
  return len2(horizontal, vertical) <= radiusOf(bomb) + EPSILON;
}

/** How many Mini bombs a player owns in the live state. */
function miniCount(ctx, player) {
  return ctx.state.bombs.filter((bomb) => bomb.ownerId === player.id && bomb.variant === 'mini').length;
}

/**
 * Creates the perks module's aux memory and round-start perk charges.
 * @param {object} ctx
 * @returns {void}
 */
export function init(ctx) {
  ctx.state.aux.perks = {
    pulled: [], pulling: [], drift: [], launched: [], flare: [], flick: [],
    heldPump: ctx.state.players.map(() => false),
    pressedPump: ctx.state.players.map(() => false),
  };
  for (const player of ctx.state.players) {
    player.perkCharges = 0;
    player.perkCooldown = 0;
    if (!player.active) continue;
    const perkId = perkOf(ctx, player);
    if (perkId && typeof PERKS[perkId]?.charges === 'number') {
      player.perkCharges = PERKS[perkId].charges;
    }
  }
}

/**
 * Phase 1: forgets launch and drift states that ended, and flick records for bombs no longer carried.
 * @param {object} ctx
 * @returns {void}
 */
export function tick(ctx) {
  const aux = auxOf(ctx);
  const { state } = ctx;
  aux.pulled = [];
  // A launch ends when the player stands again and is no faster than they can walk.
  aux.launched = aux.launched.filter((id) => {
    const player = state.players[id];
    return player && player.active && player.alive && player.hearts > 0
      && (!player.grounded || player.vel.y > 0
        || len2(player.vel.x, player.vel.z) > effective.speed(ctx, player) + EPSILON);
  });
  aux.drift = aux.drift.filter((entry) => {
    const player = state.players[entry.playerId];
    return player && player.active && player.alive && player.hearts > 0
      && !player.grounded && state.tick <= entry.untilTick;
  });
  aux.flick = aux.flick.filter((record) => {
    const player = state.players[record.playerId];
    return player && player.active && player.alive && player.hearts > 0 && player.carryingId !== null;
  });
}

/**
 * Turns a Tier 1 standard bomb into a Mini bomb for quick flick.
 * @param {object} ctx
 * @param {object} player
 * @param {object} bomb
 * @returns {boolean}
 */
function flickToMini(ctx, player, bomb) {
  if (miniCount(ctx, player) >= PERKS.quickFlick.maxMini) return false;
  bomb.variant = 'mini';
  bomb.blastRadius = effective.blastRadius(ctx, player, bomb.tier, bomb.variant);
  player.pumpTicks = 0;
  trigger(ctx, player, 'quickFlick');
  return true;
}

/**
 * Phase 2: quick flick watches for a short pump tap on a carried Tier 1 standard bomb.
 * @param {object} ctx
 * @param {object} player
 * @param {object} input
 * @returns {void}
 */
export function act(ctx, player, input) {
  const aux = auxOf(ctx);
  const held = ((input && input.held ? input.held : 0) & BUTTON.PUMP) !== 0;
  // The press buffer shows one press for several ticks, so only the first of them is a new press.
  const pressed = ((input && input.pressed ? input.pressed : 0) & BUTTON.PUMP) !== 0;
  const pressEdge = (pressed && aux.pressedPump[player.id] !== true)
    || (held && aux.heldPump[player.id] !== true);
  aux.pressedPump[player.id] = pressed;
  aux.heldPump[player.id] = held;
  const carried = player.carryingId === null
    ? null
    : ctx.state.bombs.find((bomb) => bomb.id === player.carryingId) ?? null;
  const valid = carried !== null && carried.carrierId === player.id
    && carried.variant === 'standard' && carried.tier === 1;
  const index = aux.flick.findIndex((record) => record.playerId === player.id);
  let record = index === -1 ? null : aux.flick[index];

  if (record !== null) {
    if (!valid || carried.id !== record.bombId || perkOf(ctx, player) !== 'quickFlick') {
      aux.flick.splice(index, 1);
      record = null;
    } else if (held) {
      record.heldTicks += 1;
      if (record.heldTicks > PERKS.quickFlick.releaseWithinTicks) {
        aux.flick.splice(index, 1);
        record = null;
      } else {
        return;
      }
    } else {
      aux.flick.splice(index, 1);
      if (record.heldTicks <= PERKS.quickFlick.releaseWithinTicks) {
        flickToMini(ctx, player, carried);
      }
      return;
    }
  }

  if (record === null && valid && pressEdge && perkOf(ctx, player) === 'quickFlick'
    && miniCount(ctx, player) < PERKS.quickFlick.maxMini) {
    const next = { playerId: player.id, bombId: carried.id, heldTicks: held ? 1 : 0 };
    aux.flick.push(next);
  }
}

/**
 * Phase 4: lodestone pulls resting and sliding bombs, renewing the pulled ids for this tick.
 * @param {object} ctx
 * @returns {void}
 */
export function forces(ctx) {
  const aux = auxOf(ctx);
  aux.pulled = [];
  const pullers = [];
  for (const player of ctx.standing()) {
    if (perkOf(ctx, player) !== 'lodestone' || player.stunTicks > 0) continue;
    const centreY = player.pos.y + PLAYER.height / 2;
    const ids = [];
    for (const bomb of ctx.state.bombs) {
      if (bomb.phase !== 'resting' && bomb.phase !== 'sliding') continue;
      if (ctx.state.mutators.some((entry) => entry.id === 'magnetMayhem')
        && Array.isArray(ctx.state.aux.mutators?.magnetPulled)
        && ctx.state.aux.mutators.magnetPulled.includes(bomb.id)) continue;
      if (bombTouchesPlayer(bomb, player)) continue;
      const dx = player.pos.x - bomb.pos.x;
      const dy = centreY - bomb.pos.y;
      const dz = player.pos.z - bomb.pos.z;
      const distance = len2(len2(dx, dz), dy);
      if (distance > PERKS.lodestone.range + EPSILON) continue;
      const sideways = len2(dx, dz);
      if (sideways < EPSILON) continue;
      const step = PERKS.lodestone.accel * DT;
      bomb.vel.x += (dx / sideways) * step;
      bomb.vel.z += (dz / sideways) * step;
      ids.push(bomb.id);
      if (!aux.pulled.includes(bomb.id)) aux.pulled.push(bomb.id);
    }
    if (ids.length > 0) {
      if (!aux.pulling.includes(player.id)) trigger(ctx, player, 'lodestone');
      pullers.push(player.id);
    }
  }
  aux.pulling = pullers;
}

/**
 * Before-hurt hook: kettle guard spends a charge to block a blast, stun its owner and take no hearts.
 * @param {object} ctx
 * @param {object} player
 * @param {object} hit
 * @returns {number}
 */
export function beforeHurt(ctx, player, hit) {
  if (perkOf(ctx, player) !== 'kettleGuard') return hit.amount;
  if (!(hit.amount > 0) || hit.cause !== 'blast') return hit.amount;
  if (!(player.perkCharges > 0)) return hit.amount;
  player.perkCharges -= 1;
  ko.stun(ctx, player, PERKS.kettleGuard.stunTicks, hit.byId ?? null);
  trigger(ctx, player, 'kettleGuard');
  return 0;
}

/**
 * Throw hook: lantern flare scales the next throw in all directions and uses the flare up.
 * @param {object} ctx
 * @param {object} player
 * @param {object} bomb
 * @returns {void}
 */
export function onThrow(ctx, player, bomb) {
  const aux = auxOf(ctx);
  if (!aux.flare.includes(player.id)) return;
  aux.flare = aux.flare.filter((id) => id !== player.id);
  if (perkOf(ctx, player) !== 'lanternFlare') return;
  const scale = PERKS.lanternFlare.throwScale;
  bomb.vel.x *= scale;
  bomb.vel.y *= scale;
  bomb.vel.z *= scale;
  trigger(ctx, player, 'lanternFlare');
}

/**
 * Pump hook: raising a bomb to Tier 3 arms lantern flare for the next throw.
 * @param {object} ctx
 * @param {object} player
 * @param {object} bomb
 * @returns {void}
 */
export function onPump(ctx, player, bomb) {
  if (perkOf(ctx, player) !== 'lanternFlare') return;
  if (bomb.tier !== 3) return;
  const aux = auxOf(ctx);
  if (!aux.flare.includes(player.id)) aux.flare.push(player.id);
}

/**
 * Launch hook: records the launch and starts parasol drift when its cooldown is ready.
 * @param {object} ctx
 * @param {object} player
 * @returns {void}
 */
export function onLaunch(ctx, player) {
  const aux = auxOf(ctx);
  if (!player.active || !player.alive || player.hearts <= 0) return;
  if (!aux.launched.includes(player.id)) aux.launched.push(player.id);
  if (perkOf(ctx, player) !== 'parasolDrift') return;
  if (player.perkCooldown !== 0) return;
  player.perkCooldown = PERKS.parasolDrift.cooldownTicks;
  aux.drift = aux.drift.filter((entry) => entry.playerId !== player.id);
  aux.drift.push({ playerId: player.id, untilTick: ctx.state.tick + PERKS.parasolDrift.maxTicks });
  trigger(ctx, player, 'parasolDrift');
}

/**
 * Blast hook: demolition charge announces each boosted standard Tier 2 blast once.
 * @param {object} ctx
 * @param {object} blast
 * @returns {void}
 */
export function onBlast(ctx, blast) {
  if (blast.variant !== 'standard' || blast.tier !== PERKS.demolitionCharge.fromTier) return;
  const ownerId = blast.ownerId;
  if (typeof ownerId !== 'number') return;
  const owner = ctx.state.players[ownerId];
  if (!owner || perkOf(ctx, owner) !== 'demolitionCharge') return;
  trigger(ctx, owner, 'demolitionCharge');
}
