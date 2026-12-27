// S5 bridges and crumble decks: blasts warn them, warnings count down, collapsed decks drop planks and restore.
import { BOMB, BOMB_MINI, BRIDGE, PLAYER } from '../../contracts/constants.js';
import { coverTierFor } from '../../contracts/battle-rules.js';
import { len2 } from '../../contracts/dmath.js';
import { boxDistanceXZ, isOccluded } from '../../contracts/types.js';
import * as effective from '../effective.js';
import { addDebris, scatterVelocity } from './cover.js';
import { creditFor } from './shockwave.js';

const distance3 = (a, b) => len2(len2(a.x - b.x, a.z - b.z), a.y - b.y);

/** Plain-JSON per-round memory in state.aux.bridges. */
function auxOf(ctx) {
  const { aux } = ctx.state;
  if (!aux.bridges || typeof aux.bridges !== 'object') aux.bridges = { warnings: [], restores: [] };
  if (!Array.isArray(aux.bridges.warnings)) aux.bridges.warnings = [];
  if (!Array.isArray(aux.bridges.restores)) aux.bridges.restores = [];
  return aux.bridges;
}

/**
 * @param {object} ctx
 * @returns {void}
 */
export function init(ctx) {
  ctx.state.aux.bridges = { warnings: [], restores: [] };
}

function boxCentre(box) {
  return {
    x: (box.min.x + box.max.x) / 2,
    y: (box.min.y + box.max.y) / 2,
    z: (box.min.z + box.max.z) / 2,
  };
}

function nearestPoint(box, from) {
  return {
    x: Math.min(Math.max(from.x, box.min.x), box.max.x),
    y: Math.min(Math.max(from.y, box.min.y), box.max.y),
    z: Math.min(Math.max(from.z, box.min.z), box.max.z),
  };
}

function solidDef(ctx, id) {
  return ctx.arena.solids.find((def) => def.id === id) ?? null;
}

const isDeck = (def) => def.destructible && (def.kind === 'bridge' || def.kind === 'crumble');

/**
 * Warns one deck, using the shared memory and events of blast hits.
 * @param {object} ctx
 * @param {object} solid
 * @param {object} def
 * @param {number} ticks
 * @param {number|null} byId
 * @param {object} aux
 * @returns {boolean}
 */
function warnSolid(ctx, solid, def, ticks, byId, aux) {
  if (!(ticks > 0)) return false;
  if (solid.stage !== 'intact' && solid.stage !== 'cracked' && solid.stage !== 'warning') return false;
  const record = aux.warnings.find((entry) => entry.solidId === solid.id) ?? null;
  if (solid.stage === 'warning' && record === null) return false; // the ring owns this warning
  const centre = boxCentre(def);
  if (solid.stage !== 'warning') {
    solid.stage = 'warning';
    solid.status = 'warning';
    solid.ticks = ticks;
    if (record === null) aux.warnings.push({ solidId: solid.id, byId });
    else record.byId = byId;
    ctx.emit('bridge_warned', { solidId: solid.id, pos: centre, ticks });
    ctx.emit('solid_changed', { solidId: solid.id, status: 'warning' });
    return true;
  }
  const previous = solid.ticks;
  const next = Math.min(previous, ticks);
  solid.stage = 'warning';
  solid.status = 'warning';
  solid.ticks = next;
  if (next < previous) {
    record.byId = byId;
    ctx.emit('bridge_warned', { solidId: solid.id, pos: centre, ticks: next });
    ctx.emit('solid_changed', { solidId: solid.id, status: 'warning' });
    return true;
  }
  return false;
}

/**
 * Starts or shortens a warning on one deck, with the same memory, events, collapse and restore as hit.
 * @param {object} ctx
 * @param {number} solidId
 * @param {number} ticks
 * @param {number|null} byId
 * @returns {boolean} true when a warning was started or shortened
 */
export function warnDeck(ctx, solidId, ticks, byId) {
  const solid = ctx.state.solids.find((candidate) => candidate.id === solidId) ?? null;
  if (!solid) return false;
  const def = solidDef(ctx, solidId);
  if (!def || !isDeck(def)) return false;
  const aux = auxOf(ctx);
  return warnSolid(ctx, solid, def, ticks, byId ?? null, aux);
}

/**
 * Phase 9: warns destructible decks reached by a blast, or shortens one of this module's warnings.
 * @param {object} ctx
 * @param {object} blast
 * @returns {void}
 */
export function hit(ctx, blast) {
  if (blast.variant === 'mini') return;
  const chain = ctx.state.chains.find((candidate) => candidate.id === blast.chainId);
  const count = chain ? chain.count : 1;
  const ticks = effective.bridgeWarnTicks(ctx, coverTierFor(effective.coverTier(ctx, blast), count));
  if (!(ticks > 0)) return;
  const aux = auxOf(ctx);
  const byId = creditFor(ctx, blast);
  for (const solid of ctx.state.solids) {
    const def = solidDef(ctx, solid.id);
    if (!def || !isDeck(def)) continue;
    const point = nearestPoint(def, blast.pos);
    if (distance3(blast.pos, point) > blast.radius) continue;
    if (isOccluded(ctx.arena, ctx.state, blast.pos, point)) continue;
    warnSolid(ctx, solid, def, ticks, byId, aux);
  }
}

function spawnPlanks(ctx, def) {
  const count = BRIDGE.debrisPerDeck;
  const axis = def.max.x - def.min.x >= def.max.z - def.min.z ? 'x' : 'z';
  const centre = boxCentre(def);
  for (let i = 0; i < count; i++) {
    const pos = { ...centre };
    pos[axis] = def.min[axis] + ((def.max[axis] - def.min[axis]) * (i + 0.5)) / count;
    addDebris(ctx, 'bridgePlank', pos, scatterVelocity(ctx));
  }
}

function collapse(ctx, solid, def, byId, aux) {
  const centre = boxCentre(def);
  solid.stage = 'gone';
  solid.status = 'gone';
  solid.hp = 0;
  solid.ticks = 0;
  ctx.emit('bridge_collapsed', { solidId: solid.id, pos: centre, byId });
  ctx.emit('solid_changed', { solidId: solid.id, status: 'gone' });
  spawnPlanks(ctx, def);
  if (ctx.rules.bridgeRestoreTicks > 0) {
    aux.restores.push({
      solidId: solid.id,
      byId,
      restoreAt: ctx.state.tick + ctx.rules.bridgeRestoreTicks,
    });
  }
}

function playerInside(box, player) {
  return boxDistanceXZ(box, player.pos.x, player.pos.z) < PLAYER.radius
    && player.pos.y < box.max.y && player.pos.y + PLAYER.height > box.min.y;
}

function bombInside(box, bomb) {
  const radius = bomb.variant === 'mini' ? BOMB_MINI.radius : BOMB.radius[bomb.tier - 1];
  return distance3(nearestPoint(box, bomb.pos), bomb.pos) <= radius;
}

function restoreBlocked(ctx, box) {
  if (ctx.standing().some((player) => playerInside(box, player))) return true;
  return ctx.state.bombs.some((bomb) => bombInside(box, bomb));
}

function restore(ctx, solid, def) {
  const centre = boxCentre(def);
  solid.stage = 'intact';
  solid.status = 'intact';
  solid.hp = def.maxHp;
  solid.ticks = 0;
  solid.toppleDir = null;
  ctx.emit('bridge_restored', { solidId: solid.id, pos: centre });
  ctx.emit('solid_changed', { solidId: solid.id, status: 'intact' });
}

/**
 * Phase 1: counts down only this module's warned decks and restores its collapsed ones when due.
 * @param {object} ctx
 * @returns {void}
 */
export function tick(ctx) {
  const { state } = ctx;
  const aux = auxOf(ctx);
  const warnings = [];
  for (const record of aux.warnings) {
    const solid = state.solids.find((candidate) => candidate.id === record.solidId);
    if (!solid || solid.stage !== 'warning' || solid.status !== 'warning') continue;
    solid.ticks = Math.max(0, solid.ticks - 1);
    if (solid.ticks > 0) {
      warnings.push(record);
      continue;
    }
    const def = solidDef(ctx, solid.id);
    if (def && isDeck(def)) collapse(ctx, solid, def, record.byId, aux);
  }
  aux.warnings = warnings;

  const restores = [];
  for (const record of aux.restores) {
    const solid = state.solids.find((candidate) => candidate.id === record.solidId);
    if (!solid || solid.stage !== 'gone' || solid.status !== 'gone') continue;
    if (state.tick < record.restoreAt) {
      restores.push(record);
      continue;
    }
    const def = solidDef(ctx, solid.id);
    if (!def || !isDeck(def)) continue;
    if (restoreBlocked(ctx, def)) {
      restores.push(record);
      continue;
    }
    restore(ctx, solid, def);
  }
  aux.restores = restores;
}
