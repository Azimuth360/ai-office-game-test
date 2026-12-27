// S4 sudden death: the shrinking ring, its gravity-free hazard damage, and ring-triggered collapses.
import { SUDDEN_DEATH } from '../../contracts/constants.js';
import { len2 } from '../../contracts/dmath.js';
import * as effective from '../effective.js';
import * as ko from '../ko.js';

const RING_DAMAGE_HEARTS = 1;

/**
 * Plain-JSON per-round memory in state.aux.ring.
 * solids holds the destructible solid ids this module warned and is counting down;
 * outside[id] is null or { ticks } for a player outside the ring.
 * @param {object} ctx
 * @returns {object}
 */
function auxOf(ctx) {
  const { state } = ctx;
  if (!state.aux.ring || typeof state.aux.ring !== 'object') state.aux.ring = { solids: [], outside: [] };
  const aux = state.aux.ring;
  if (!Array.isArray(aux.solids)) aux.solids = [];
  if (!Array.isArray(aux.outside) || aux.outside.length !== state.players.length) {
    aux.outside = state.players.map((_, i) => aux.outside?.[i] ?? null);
  }
  return aux;
}

/**
 * Creates the ring module's aux memory for a round.
 * @param {object} ctx
 * @returns {void}
 */
export function init(ctx) {
  ctx.state.aux.ring = {
    solids: [],
    outside: ctx.state.players.map(() => null),
  };
}

/**
 * The planned radius after step k of the six shrinking steps.
 * @param {object} ctx
 * @param {number} k   step number, 0 to SUDDEN_DEATH.steps
 * @returns {number}
 */
function radiusAfterStep(ctx, k) {
  const start = ctx.arena.ringStartRadius;
  const delta = start - SUDDEN_DEATH.finalRadius;
  return start - (delta * k) / SUDDEN_DEATH.steps;
}

/**
 * Emits ring_changed for the current part.
 * @param {object} ctx
 * @returns {void}
 */
function announce(ctx) {
  const ring = ctx.state.ring;
  ctx.emit('ring_changed', {
    phase: ring.phase, radius: ring.radius, nextRadius: ring.nextRadius, ticks: ring.ticksLeft,
  });
}

/**
 * Starts a warn part for the given step (1-based).

 * @param {object} ctx
 * @param {number} step
 * @returns {void}
 */
function beginWarn(ctx, step) {
  const ring = ctx.state.ring;
  ring.phase = 'warn';
  ring.step = step;
  ring.radius = radiusAfterStep(ctx, step - 1);
  ring.nextRadius = radiusAfterStep(ctx, step);
  ring.ticksLeft = SUDDEN_DEATH.warnTicks;
  announce(ctx);
}

/**
 * Starts a shrink part for the given step (1-based), triggers the shrink-begin effects, then announces it.
 * @param {object} ctx
 * @param {number} step
 * @returns {void}
 */
function beginShrink(ctx, step) {
  const ring = ctx.state.ring;
  ring.phase = 'shrink';
  ring.step = step;
  ring.radius = radiusAfterStep(ctx, step - 1);
  ring.nextRadius = radiusAfterStep(ctx, step);
  ring.ticksLeft = SUDDEN_DEATH.shrinkTicks;
  triggerShrink(ctx);
  announce(ctx);
}

/**
 * Starts the final hold part.
 * @param {object} ctx
 * @returns {void}
 */
function beginFinal(ctx) {
  const ring = ctx.state.ring;
  ring.phase = 'final';
  ring.step = SUDDEN_DEATH.steps;
  ring.radius = SUDDEN_DEATH.finalRadius;
  ring.nextRadius = SUDDEN_DEATH.finalRadius;
  ring.ticksLeft = Math.max(0, ctx.state.roundTicksLeft);
  announce(ctx);
  if (ctx.state.roundTicksLeft <= 0) beginCollapse(ctx);
}

/**
 * Starts the collapse from finalRadius to 0 over collapseTicks.
 * @param {object} ctx
 * @returns {void}
 */
function beginCollapse(ctx) {
  const ring = ctx.state.ring;
  ring.nextRadius = 0;
  ring.ticksLeft = SUDDEN_DEATH.collapseTicks;
  announce(ctx);
}

/**
 * The centre of a solid's box.
 * @param {object} def   a SolidDef
 * @returns {{x: number, y: number, z: number}}
 */
function solidCentre(def) {
  return {
    x: (def.min.x + def.max.x) / 2,
    y: (def.min.y + def.max.y) / 2,
    z: (def.min.z + def.max.z) / 2,
  };
}

/**
 * When a shrink begins: detonate bombs outside the current radius and warn destructible solids centred outside.
 * @param {object} ctx
 * @returns {void}
 */
function triggerShrink(ctx) {
  const ring = ctx.state.ring;
  const aux = auxOf(ctx);
  for (const bomb of ctx.state.bombs) {
    if (bomb.phase === 'carried') continue;
    if (len2(bomb.pos.x, bomb.pos.z) >= ring.radius) bomb.fuseTicks = 0;
  }
  for (const solid of ctx.state.solids) {
    if (solid.stage !== 'intact' && solid.stage !== 'cracked') continue;
    const def = ctx.arena.solids.find((s) => s.id === solid.id);
    if (!def || !def.destructible) continue;
    const centre = solidCentre(def);
    if (len2(centre.x, centre.z) < ring.radius) continue;
    solid.stage = 'warning';
    solid.status = 'warning';
    solid.ticks = SUDDEN_DEATH.solidWarnTicks;
    if (!aux.solids.includes(solid.id)) aux.solids.push(solid.id);
    ctx.emit('solid_changed', { solidId: solid.id, status: 'warning' });
    if (def.kind === 'bridge' || def.kind === 'crumble') {
      ctx.emit('bridge_warned', { solidId: solid.id, pos: centre, ticks: solid.ticks });
    }
  }
}

/**
 * Counts down only the solids this module warned and removes them when their warning ends.
 * @param {object} ctx
 * @returns {void}
 */
function tickWarnedSolids(ctx) {
  const aux = auxOf(ctx);
  if (aux.solids.length === 0) return;
  const keep = [];
  for (const id of aux.solids) {
    const solid = ctx.state.solids.find((s) => s.id === id);
    if (!solid || solid.status !== 'warning') continue;
    solid.ticks = Math.max(0, solid.ticks - 1);
    if (solid.ticks > 0) {
      keep.push(id);
      continue;
    }
    const def = ctx.arena.solids.find((s) => s.id === id);
    solid.stage = 'gone';
    solid.status = 'gone';
    ctx.emit('solid_changed', { solidId: solid.id, status: 'gone' });
    if (def && (def.kind === 'bridge' || def.kind === 'crumble')) {
      ctx.emit('bridge_collapsed', { solidId: solid.id, pos: solidCentre(def), byId: null });
    } else if (def) {
      ctx.emit('cover_shattered', { solidId: solid.id, pos: solidCentre(def), byId: null });
    }
  }
  aux.solids = keep;
}

/**
 * Ring damage ignores and preserves existing invulnerability, so the 60-tick rhythm is kept.
 * @param {object} ctx
 * @param {object} player
 * @returns {void}
 */
function ringHurt(ctx, player) {
  const oldInvuln = player.invulnTicks;
  player.invulnTicks = 0;
  ko.hurt(ctx, player, {
    amount: RING_DAMAGE_HEARTS, cause: 'ring', byId: null, blastId: null, chainId: null,
  });
  player.invulnTicks = oldInvuln;
}

/**
 * Outside the ring: graceTicks after first being outside, then 1 heart every damageEvery ticks.
 * Returning inside resets the grace.
 * @param {object} ctx
 * @returns {void}
 */
function handleOutside(ctx) {
  const { state } = ctx;
  const ring = state.ring;
  const aux = auxOf(ctx);
  for (const player of state.players) {
    const standing = player.active && player.alive && player.hearts > 0;
    if (!standing) {
      aux.outside[player.id] = null;
      continue;
    }
    const distance = len2(player.pos.x, player.pos.z);
    if (distance >= ring.radius) {
      let tracker = aux.outside[player.id];
      if (tracker === null || tracker === undefined) {
        tracker = { ticks: SUDDEN_DEATH.graceTicks };
        aux.outside[player.id] = tracker;
      } else {
        tracker.ticks -= 1;
        if (tracker.ticks <= 0) {
          ringHurt(ctx, player);
          tracker.ticks = SUDDEN_DEATH.damageEvery;
        }
      }
    } else {
      aux.outside[player.id] = null;
    }
  }
}

/**
 * Phase 12: advances the sudden-death ring and applies its damage and collapses.
 * @param {object} ctx
 * @returns {void}
 */
export function tick(ctx) {
  if (!ctx.rules.suddenDeath) return;
  const { state } = ctx;
  const ring = state.ring;

  tickWarnedSolids(ctx);

  if (ring.phase === 'idle') {
    if (state.roundTicksLeft > effective.ringStartsAt(ctx)) return;
    beginWarn(ctx, 1);
  } else if (ring.phase === 'warn') {
    ring.ticksLeft = Math.max(0, ring.ticksLeft - 1);
    if (ring.ticksLeft <= 0) beginShrink(ctx, ring.step);
  } else if (ring.phase === 'shrink') {
    ring.ticksLeft = Math.max(0, ring.ticksLeft - 1);
    if (ring.ticksLeft <= 0) {
      ring.radius = ring.nextRadius;
      if (ring.step < SUDDEN_DEATH.steps) beginWarn(ctx, ring.step + 1);
      else beginFinal(ctx);
    } else {
      const from = radiusAfterStep(ctx, ring.step - 1);
      const to = radiusAfterStep(ctx, ring.step);
      const elapsed = SUDDEN_DEATH.shrinkTicks - ring.ticksLeft;
      ring.radius = from + ((to - from) * elapsed) / SUDDEN_DEATH.shrinkTicks;
    }
  } else if (ring.phase === 'final') {
    if (ring.nextRadius === 0) {
      if (ring.ticksLeft > 0) {
        ring.ticksLeft -= 1;
        ring.radius = (SUDDEN_DEATH.finalRadius * ring.ticksLeft) / SUDDEN_DEATH.collapseTicks;
      }
    } else if (state.roundTicksLeft <= 0) {
      beginCollapse(ctx);
    } else {
      ring.ticksLeft = state.roundTicksLeft;
    }
  }

  if (ring.phase !== 'idle') handleOutside(ctx);
}
