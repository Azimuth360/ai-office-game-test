// S4 curses: timed effects, passing by touch, butterfingers forced throws, and clearing on timeout or KO.
import { ENUMS, PLAYER } from '../../contracts/constants.js';
import { len2 } from '../../contracts/dmath.js';
import * as hold from './hold.js';

const CURSE_TOUCH_DISTANCE = 0.1; // gap between two player bodies that passes a curse
const CURSE_TRANSFER_COOLDOWN_TICKS = 60; // a giver cannot get the same curse back for this long
const BUTTERFINGERS_CARRY_TICKS = 45; // a carried bomb throws itself after this many ticks
const EPSILON = 1e-9;
const CURSE_KINDS = ENUMS.CurseKind;

/**
 * Plain-JSON per-round memory in state.aux.curses.
 * carried[id] is null or { bombId, sinceTick }; immune holds { playerId, kind, sinceTick };
 * appliedAt[id] is the tick the current curse was applied, so it does not tick down twice in one tick.
 * @param {object} ctx
 * @returns {object}
 */
function auxOf(ctx) {
  const { state } = ctx;
  if (!state.aux.curses || typeof state.aux.curses !== 'object') {
    state.aux.curses = {
      carried: state.players.map(() => null),
      immune: [],
      appliedAt: state.players.map(() => -1),
    };
  }
  const aux = state.aux.curses;
  if (!Array.isArray(aux.carried) || aux.carried.length !== state.players.length) {
    aux.carried = state.players.map((_, i) => aux.carried?.[i] ?? null);
  }
  if (!Array.isArray(aux.immune)) aux.immune = [];
  if (!Array.isArray(aux.appliedAt) || aux.appliedAt.length !== state.players.length) {
    aux.appliedAt = state.players.map((_, i) => aux.appliedAt?.[i] ?? -1);
  }
  return aux;
}

/**
 * Creates the curses module's aux memory for a round.
 * @param {object} ctx
 * @returns {void}
 */
export function init(ctx) {
  ctx.state.aux.curses = {
    carried: ctx.state.players.map(() => null),
    immune: [],
    appliedAt: ctx.state.players.map(() => -1),
  };
}

/**
 * A uniformly random CurseKind, using the state RNG.
 * @param {object} ctx
 * @returns {string}
 */
export function randomCurseKind(ctx) {
  const index = Math.min(CURSE_KINDS.length - 1, Math.floor(ctx.random() * CURSE_KINDS.length));
  return CURSE_KINDS[index];
}

/**
 * Gives a player a curse, replacing any current one, and announces it.
 * @param {object} ctx
 * @param {object} player
 * @param {string} kind   a CurseKind
 * @param {number} ticks  remaining ticks
 * @param {number|null} [fromId]   the player who passed it, or null
 * @returns {void}
 */
export function applyCurse(ctx, player, kind, ticks, fromId = null) {
  if (!player || !CURSE_KINDS.includes(kind)) return;
  const aux = auxOf(ctx);
  player.curse = { kind, ticksLeft: Math.max(0, Math.floor(ticks)) };
  aux.appliedAt[player.id] = ctx.state.tick;
  aux.carried[player.id] = null;
  ctx.emit('curse_changed', { playerId: player.id, fromId: fromId ?? null, kind });
}

/**
 * Removes a player's curse, resets their carried timer and announces the loss.
 * @param {object} ctx
 * @param {object} player
 * @returns {void}
 */
function clearCurse(ctx, player) {
  if (!player.curse) return;
  const aux = auxOf(ctx);
  player.curse = null;
  aux.carried[player.id] = null;
  ctx.emit('curse_changed', { playerId: player.id, fromId: null, kind: null });
}

/**
 * True when two upright player bodies are within CURSE_TOUCH_DISTANCE of each other.
 * @param {object} a
 * @param {object} b
 * @returns {boolean}
 */
function bodiesTouch(a, b) {
  const horizontalGap = Math.max(0, len2(a.pos.x - b.pos.x, a.pos.z - b.pos.z) - 2 * PLAYER.radius);
  const aTop = a.pos.y + PLAYER.height;
  const bTop = b.pos.y + PLAYER.height;
  const verticalGap = Math.max(0, Math.max(a.pos.y, b.pos.y) - Math.min(aTop, bTop));
  return len2(horizontalGap, verticalGap) <= CURSE_TOUCH_DISTANCE + EPSILON;
}

/**
 * The lowest-id living rival that this player can pass their curse to, or null.
 * @param {object} ctx
 * @param {object} player
 * @param {string} kind
 * @returns {object|null}
 */
function findReceiver(ctx, player, kind) {
  const aux = auxOf(ctx);
  const tick = ctx.state.tick;
  for (const rival of ctx.standing()) {
    if (rival.id === player.id || rival.team === player.team) continue;
    if (rival.curse !== null) continue;
    if (!bodiesTouch(player, rival)) continue;
    const blocked = aux.immune.some((entry) => entry.playerId === rival.id && entry.kind === kind
      && tick - entry.sinceTick < CURSE_TRANSFER_COOLDOWN_TICKS);
    if (blocked) continue;
    return rival;
  }
  return null;
}

/**
 * Phase 10: ticks curses down, spreads them by touch, and lets butterfingers throw carried bombs.
 * @param {object} ctx
 * @returns {void}
 */
export function tick(ctx) {
  const { state } = ctx;
  const aux = auxOf(ctx);
  const tick = state.tick;
  aux.immune = aux.immune.filter((entry) => tick - entry.sinceTick < CURSE_TRANSFER_COOLDOWN_TICKS);

  // Time out curses. A curse applied during this tick starts counting down next tick.
  for (const player of state.players) {
    if (player.curse === null) continue;
    if (aux.appliedAt[player.id] !== tick) {
      player.curse.ticksLeft = Math.max(0, player.curse.ticksLeft - 1);
    }
    if (player.curse.ticksLeft <= 0) clearCurse(ctx, player);
  }

  // Pass a curse to a touching living rival; the giver is cleared and cannot get it back for 60 ticks.
  for (const player of state.players) {
    if (player.curse === null || !player.active || !player.alive || player.hearts <= 0) continue;
    if (aux.appliedAt[player.id] === tick) continue;
    const kind = player.curse.kind;
    const rival = findReceiver(ctx, player, kind);
    if (rival === null) continue;
    const remaining = player.curse.ticksLeft;
    player.curse = null;
    aux.carried[player.id] = null;
    aux.immune.push({ playerId: player.id, kind, sinceTick: tick });
    rival.curse = { kind, ticksLeft: remaining };
    aux.appliedAt[rival.id] = tick;
    aux.carried[rival.id] = null;
    ctx.emit('curse_changed', { playerId: rival.id, fromId: player.id, kind });
    ctx.emit('curse_changed', { playerId: player.id, fromId: null, kind: null });
  }

  // Butterfingers throws a carried bomb after it has been carried for 45 ticks.
  for (const player of ctx.standing()) {
    if (player.curse === null || player.curse.kind !== 'butterfingers') {
      aux.carried[player.id] = null;
      continue;
    }
    if (player.carryingId === null) {
      aux.carried[player.id] = null;
      continue;
    }
    const bomb = state.bombs.find((b) => b.id === player.carryingId && b.carrierId === player.id);
    if (!bomb) {
      aux.carried[player.id] = null;
      continue;
    }
    let record = aux.carried[player.id];
    if (!record || record.bombId !== bomb.id) {
      record = { bombId: bomb.id, sinceTick: tick };
      aux.carried[player.id] = record;
    }
    if (tick - record.sinceTick >= BUTTERFINGERS_CARRY_TICKS) {
      aux.carried[player.id] = null;
      hold.forceThrow(ctx, player);
    }
  }
}

/**
 * Phase 13 hook: KO clears any curse.
 * @param {object} ctx
 * @param {object} player
 * @returns {void}
 */
export function onKo(ctx, player) {
  clearCurse(ctx, player);
  const aux = auxOf(ctx);
  aux.carried[player.id] = null;
}
