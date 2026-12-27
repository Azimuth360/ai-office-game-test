// S8 chaos mutators: the seeded warning schedule, the bag, and the eight timed effects.
import {
  BOMB, BOMB_MINI, BOMB_PHYSICS, CHAOS_SCHEDULE, DT, ENUMS, MUTATORS, MUTATOR_WARN_TICKS,
  PLAYER, PROPS,
} from '../../contracts/constants.js';
import { len2, norm2 } from '../../contracts/dmath.js';
import { boxDistanceXZ, groundHeightAt, solidBoxAt } from '../../contracts/types.js';
import { groundAt, syncWorld } from '../collision.js';
import * as effective from '../effective.js';

const EPSILON = 1e-9;
const BOSS_STAGE_DELAY_TICKS = 600;
const TILT_DIRECTIONS = Object.freeze([
  Object.freeze({ x: 1, z: 0 }),
  Object.freeze({ x: 0, z: 1 }),
  Object.freeze({ x: -1, z: 0 }),
  Object.freeze({ x: 0, z: -1 }),
]);

/** Plain-JSON private memory in state.aux.mutators. */
function freshAux() {
  return {
    bag: [],
    lastDrawn: null,
    freshBag: false,
    rainTimer: 0,
    drops: [],
    magnetPulled: [],
    tilt: null,
    copies: [],
    stickyId: null,
    ringLeftIdle: false,
  };
}

/** Repairs missing fields so the memory is always plain JSON. */
function auxOf(ctx) {
  const { aux } = ctx.state;
  if (!aux.mutators || typeof aux.mutators !== 'object' || Array.isArray(aux.mutators)) {
    aux.mutators = freshAux();
  }
  const memory = aux.mutators;
  if (!Array.isArray(memory.bag)) memory.bag = [];
  if (memory.lastDrawn !== null && typeof memory.lastDrawn !== 'string') memory.lastDrawn = null;
  if (typeof memory.freshBag !== 'boolean') memory.freshBag = false;
  if (typeof memory.rainTimer !== 'number' || !Number.isFinite(memory.rainTimer)) memory.rainTimer = 0;
  if (!Array.isArray(memory.drops)) memory.drops = [];
  if (!Array.isArray(memory.magnetPulled)) memory.magnetPulled = [];
  if (memory.tilt !== null && typeof memory.tilt !== 'object') memory.tilt = null;
  if (!Array.isArray(memory.copies)) memory.copies = [];
  if (memory.stickyId !== null && typeof memory.stickyId !== 'string') memory.stickyId = null;
  if (typeof memory.ringLeftIdle !== 'boolean') memory.ringLeftIdle = false;
  return memory;
}

/** True when the boss-stage rule (a boss, chaos 0 and a non-empty mutator list) is in force. */
function bossStageRuleOn(ctx) {
  if (ctx.rules.chaos !== 0) return false;
  if (!ctx.state.boss) return false;
  const wanted = Array.isArray(ctx.rules.mutators) ? ctx.rules.mutators : [];
  return wanted.some((id) => typeof id === 'string' && Object.hasOwn(MUTATORS, id));
}

/** The boss-stage rule's mutator list, in the rules' own order. */
function bossStageList(ctx) {
  const wanted = Array.isArray(ctx.rules.mutators) ? ctx.rules.mutators : [];
  return wanted.filter((id) => typeof id === 'string' && Object.hasOwn(MUTATORS, id));
}

/** Creates the extra boss-stage schedule memory on a fresh mutators aux. */
function freshBossMemory(memory) {
  memory.bossWakeTick = null;
  memory.bossSeenStage = 1;
  memory.bossEntryCount = 0;
  memory.bossDue = [];
}

/** Repairs the boss-stage schedule memory into plain JSON. */
function repairBossMemory(memory) {
  if (memory.bossWakeTick !== null && typeof memory.bossWakeTick !== 'number') memory.bossWakeTick = null;
  if (!Number.isInteger(memory.bossSeenStage) || memory.bossSeenStage < 1) memory.bossSeenStage = 1;
  if (!Number.isInteger(memory.bossEntryCount) || memory.bossEntryCount < 0) memory.bossEntryCount = 0;
  if (!Array.isArray(memory.bossDue)) memory.bossDue = [];
  memory.bossDue = memory.bossDue.filter((entry) => (
    entry && typeof entry === 'object' && typeof entry.id === 'string' && Number.isFinite(entry.dueTick)
  ));
}

/** Adds one due mutator for a boss stage that just began. */
function enqueueBossStage(memory, list, begunTick) {
  if (list.length === 0) return;
  const id = list[memory.bossEntryCount % list.length];
  memory.bossEntryCount += 1;
  memory.bossDue.push({ id, dueTick: begunTick + BOSS_STAGE_DELAY_TICKS });
}

/**
 * Observes the boss one tick late (mutators runs before boss): wake begins stage 1's timer, a stage change
 * begins the next stage's timer, and going down cancels every stage mutator that has not started yet.
 */
function trackBossStages(ctx, memory, list) {
  const { boss } = ctx.state;
  if (boss.phase === 'down') {
    memory.bossDue = [];
    if (ctx.state.nextMutator !== null) ctx.state.nextMutator = null;
    return;
  }
  if (memory.bossWakeTick === null && boss.phase !== 'sleep') {
    memory.bossWakeTick = ctx.state.tick - 1;
    enqueueBossStage(memory, list, memory.bossWakeTick);
  }
  if (boss.stage > memory.bossSeenStage) {
    for (let stage = memory.bossSeenStage + 1; stage <= boss.stage; stage++) {
      enqueueBossStage(memory, list, ctx.state.tick - 1);
    }
    memory.bossSeenStage = boss.stage;
  }
}

/** True while a mutator id is active. */
function active(ctx, id) {
  return ctx.state.mutators.some((entry) => entry.id === id);
}

/** Eligible mutator ids in ENUMS order. */
function eligiblePool(ctx) {
  const wanted = Array.isArray(ctx.rules.mutators) ? ctx.rules.mutators : [];
  return ENUMS.MutatorId.filter((id) => wanted.includes(id));
}

/**
 * Seeded Fisher-Yates shuffle of the eligible list.
 * @param {object} ctx
 * @param {string[]} pool
 * @returns {string[]}
 */
function shuffle(ctx, pool) {
  const bag = pool.slice();
  for (let i = bag.length - 1; i > 0; i--) {
    const j = Math.min(i, Math.floor(ctx.random() * (i + 1)));
    const swap = bag[i];
    bag[i] = bag[j];
    bag[j] = swap;
  }
  return bag;
}

/**
 * Refills the empty bag, avoiding an immediate repeat of the last drawn id.
 * @param {object} ctx
 * @param {object} memory
 * @param {string[]} pool
 * @returns {void}
 */
function refillBag(ctx, memory, pool) {
  const bag = shuffle(ctx, pool);
  if (bag.length >= 2 && memory.lastDrawn !== null && bag[0] === memory.lastDrawn) {
    const swap = bag[0];
    bag[0] = bag[1];
    bag[1] = swap;
  }
  memory.bag = bag;
  memory.freshBag = true;
}

/**
 * Takes the next non-active id from the bag. An active id goes back and the next is taken.
 * @param {object} ctx
 * @param {object} memory
 * @param {string[]} pool
 * @returns {string|null}
 */
function drawFromBag(ctx, memory, pool) {
  if (pool.length === 0) return null;
  for (let attempt = 0; attempt < pool.length; attempt++) {
    if (memory.bag.length === 0) refillBag(ctx, memory, pool);
    const id = memory.bag.shift();
    if (active(ctx, id)
      || (memory.freshBag && pool.length >= 2 && id === memory.lastDrawn)) {
      memory.bag.push(id);
      continue;
    }
    memory.freshBag = false;
    memory.lastDrawn = id;
    return id;
  }
  return null;
}

/** True when a scheduled start is due on this tick. */
function isStartTick(tick, schedule) {
  return tick >= schedule.first && (tick - schedule.first) % schedule.every === 0;
}

/** True on the tick the ring is about to leave idle in its later phase. */
function ringLeavesIdleNow(ctx) {
  if (!ctx.rules.suddenDeath) return false;
  const { state } = ctx;
  return state.ring.phase === 'idle' && state.roundTicksLeft <= effective.ringStartsAt(ctx);
}

/** Radius of a bomb's ball body. */
const bombRadiusOf = (bomb) => (bomb.variant === 'mini' ? BOMB_MINI.radius : BOMB.radius[bomb.tier - 1]);

/** True when a bomb sphere overlaps an upright player body, as the lodestone tests it. */
function bombTouchesPlayer(bomb, player) {
  const horizontal = Math.max(0, len2(bomb.pos.x - player.pos.x, bomb.pos.z - player.pos.z) - PLAYER.radius);
  const top = player.pos.y + PLAYER.height;
  const vertical = Math.max(0, player.pos.y - bomb.pos.y, bomb.pos.y - top);
  return len2(horizontal, vertical) <= bombRadiusOf(bomb) + EPSILON;
}

/** True when a ground target point sits inside a live solid's volume or a crate footprint. */
function dropPointBlocked(ctx, x, y, z) {
  const { arena, state } = ctx;
  for (const crate of state.crates) {
    if (!crate.alive) continue;
    if (Math.abs(x - crate.pos.x) <= 0.5 && Math.abs(z - crate.pos.z) <= 0.5) return true;
  }
  for (const def of arena.solids) {
    const live = state.solids.find((entry) => entry.id === def.id) ?? null;
    const box = solidBoxAt(def, live);
    if (box === null) continue;
    if (x < box.min.x - EPSILON || x > box.max.x + EPSILON
      || z < box.min.z - EPSILON || z > box.max.z + EPSILON) continue;
    if (y < box.min.y - EPSILON || y > box.max.y + EPSILON) continue;
    if (def.kind === 'floor' && Math.abs(y - box.max.y) <= EPSILON) continue;
    return true;
  }
  return false;
}

/**
 * One seeded on-ground drop point inside the ring and arena bounds, or null after 12 tries.
 * @param {object} ctx
 * @returns {{x: number, y: number, z: number}|null}
 */
function pickDropPoint(ctx) {
  const { arena, state } = ctx;
  const ringRadius = state.ring.radius;
  for (let attempt = 0; attempt < 12; attempt++) {
    const x = arena.boundsMin.x + ctx.random() * (arena.boundsMax.x - arena.boundsMin.x);
    const z = arena.boundsMin.z + ctx.random() * (arena.boundsMax.z - arena.boundsMin.z);
    if (!(len2(x, z) < ringRadius)) continue;
    const y = groundHeightAt(arena, state, x, z, Infinity);
    if (y === null || !Number.isFinite(y)) continue;
    if (dropPointBlocked(ctx, x, y, z)) continue;
    return { x, y, z };
  }
  return null;
}

/**
 * Spawns one ownerless standard Tier 1 bomb above a due drop point.
 * @param {object} ctx
 * @param {{pos: {x: number, y: number, z: number}}} drop
 * @returns {void}
 */
function spawnDropBomb(ctx, drop) {
  const { state } = ctx;
  if (state.bombs.length >= BOMB_PHYSICS.maxActiveBombs) return;
  const { x, y, z } = drop.pos;
  const bomb = {
    id: ctx.newId(),
    ownerId: null,
    tier: 1,
    variant: 'standard',
    phase: 'airborne',
    pos: { x, y: y + MUTATORS.popcornRain.dropHeight, z },
    vel: { x: 0, y: 0, z: 0 },
    fuseTicks: BOMB.fuseTicks,
    blastRadius: BOMB.blastRadius[0],
    remote: false,
    carrierId: null,
    hops: 0,
  };
  state.bombs.push(bomb);
}

/**
 * Starts one mutator and records any memory it needs.
 * @param {object} ctx
 * @param {object} memory
 * @param {string} id
 * @returns {void}
 */
function startMutator(ctx, memory, id) {
  const def = MUTATORS[id];
  if (!def) return;
  ctx.state.mutators.push({ id, ticksLeft: def.ticks });
  if (id === 'popcornRain') memory.rainTimer = 0;
  if (id === 'tiltQuake') {
    const dirIndex = Math.min(TILT_DIRECTIONS.length - 1, Math.floor(ctx.random() * TILT_DIRECTIONS.length));
    memory.tilt = { dirIndex, timer: 0 };
  }
  ctx.emit('mutator_started', { mutatorId: id, ticks: def.ticks });
}

/**
 * Creates the mutators module's private memory when chaos can schedule events.
 * @param {object} ctx
 * @returns {void}
 */
export function init(ctx) {
  const schedule = CHAOS_SCHEDULE[ctx.rules.chaos];
  const bossRule = bossStageRuleOn(ctx);
  if ((schedule && schedule.slots > 0) || bossRule) {
    ctx.state.aux.mutators = freshAux();
    if (bossRule) freshBossMemory(ctx.state.aux.mutators);
  }
}

/**
 * Phase 1: advances warnings, active timers, the bag, Popcorn Rain and pending drops.
 * @param {object} ctx
 * @returns {void}
 */
export function tick(ctx) {
  const schedule = CHAOS_SCHEDULE[ctx.rules.chaos];
  const hasSchedule = Boolean(schedule && schedule.slots > 0 && schedule.every > 0);
  const bossRule = bossStageRuleOn(ctx);
  const existing = ctx.state.aux.mutators;
  const hasPending = Boolean(existing && typeof existing === 'object'
    && Array.isArray(existing.drops) && existing.drops.length > 0);
  const hasActive = ctx.state.mutators.length > 0 || ctx.state.nextMutator !== null || hasPending;
  if (!hasSchedule && !hasActive && !bossRule) return;
  const { state } = ctx;
  const memory = auxOf(ctx);
  if (bossRule) {
    repairBossMemory(memory);
    trackBossStages(ctx, memory, bossStageList(ctx));
  }

  if (ctx.rules.chaos === 3 && !memory.ringLeftIdle) {
    if (state.ring.phase !== 'idle') {
      memory.ringLeftIdle = true;
      if (state.mutators.length > 0) memory.stickyId = state.mutators[state.mutators.length - 1].id;
    } else if (ringLeavesIdleNow(ctx) && state.mutators.length > 0) {
      memory.ringLeftIdle = true;
      memory.stickyId = state.mutators[state.mutators.length - 1].id;
    }
  }

  // Active timers start counting down on the tick after their start.
  const kept = [];
  const ended = [];
  for (const entry of state.mutators) {
    if (entry.id === memory.stickyId) {
      entry.ticksLeft = Math.max(1, entry.ticksLeft - 1);
      kept.push(entry);
      continue;
    }
    if (entry.ticksLeft > 0) entry.ticksLeft -= 1;
    if (entry.ticksLeft <= 0) ended.push(entry.id);
    else kept.push(entry);
  }
  state.mutators = kept;
  for (const id of ended) {
    if (id === 'tiltQuake' && memory.tilt !== null) memory.tilt = null;
    ctx.emit('mutator_ended', { mutatorId: id });
  }

  // Warned drops keep falling even after the rain mutator has ended.
  for (const drop of memory.drops) {
    if (drop.ticksLeft > 0) drop.ticksLeft -= 1;
  }
  const falling = memory.drops.filter((drop) => drop.ticksLeft <= 0);
  memory.drops = memory.drops.filter((drop) => drop.ticksLeft > 0);
  for (const drop of falling) spawnDropBomb(ctx, drop);

  // Popcorn Rain warns on every everyTicks active tick after its start.
  if (active(ctx, 'popcornRain')) {
    memory.rainTimer += 1;
    if (memory.rainTimer >= MUTATORS.popcornRain.everyTicks) {
      memory.rainTimer = 0;
      const point = pickDropPoint(ctx);
      if (point !== null) {
        const pos = { x: point.x, y: point.y, z: point.z };
        const ticks = MUTATORS.popcornRain.telegraphTicks;
        memory.drops.push({ pos: { x: pos.x, y: pos.y, z: pos.z }, ticksLeft: ticks });
        ctx.emit('drop_warned', { pos: { x: pos.x, y: pos.y, z: pos.z }, ticks });
      }
    }
  }

  // Pending start countdown, then the start on its due tick.
  if (state.nextMutator !== null) {
    if (state.nextMutator.ticksLeft > 0) state.nextMutator.ticksLeft -= 1;
    if (state.nextMutator.ticksLeft <= 0) {
      const pending = state.nextMutator;
      const slots = hasSchedule ? schedule.slots : bossRule ? 1 : 0;
      const canStart = state.mutators.length < slots && !active(ctx, pending.id);
      if (canStart) {
        state.nextMutator = null;
        startMutator(ctx, memory, pending.id);
      } else if (!bossRule) {
        state.nextMutator = null;
      }
    }
  }

  // Draw a start 120 ticks ahead unless all slots are certain to stay full.
  const dueTick = state.tick + MUTATOR_WARN_TICKS;
  if (hasSchedule && state.nextMutator === null && isStartTick(dueTick, schedule)) {
    const pool = eligiblePool(ctx);
    if (pool.length > 0) {
      let occupied = 0;
      for (const entry of state.mutators) {
        if (entry.id === memory.stickyId || entry.ticksLeft > MUTATOR_WARN_TICKS) occupied += 1;
      }
      if (occupied < schedule.slots) {
        const id = drawFromBag(ctx, memory, pool);
        if (id !== null) {
          state.nextMutator = { id, ticksLeft: MUTATOR_WARN_TICKS };
          ctx.emit('mutator_warned', { mutatorId: id, ticks: MUTATOR_WARN_TICKS });
        }
      }
    }
  }

  // Boss-stage rule: one mutator per boss stage, warned with the same lead as chaos.
  if (bossRule && state.nextMutator === null && memory.bossDue.length > 0) {
    const head = memory.bossDue[0];
    if (head.dueTick <= state.tick + MUTATOR_WARN_TICKS) {
      let occupied = 0;
      for (const entry of state.mutators) {
        if (entry.ticksLeft > MUTATOR_WARN_TICKS) occupied += 1;
      }
      if (occupied < 1) {
        memory.bossDue.shift();
        state.nextMutator = { id: head.id, ticksLeft: MUTATOR_WARN_TICKS };
        ctx.emit('mutator_warned', { mutatorId: head.id, ticks: MUTATOR_WARN_TICKS });
      }
    }
  }

  memory.copies = memory.copies.filter((copy) => state.bombs.some((bomb) => bomb.id === copy.bombId));
}

/**
 * Phase 4: Magnet Mayhem and Tilt Quake add sideways acceleration to loose bodies.
 * @param {object} ctx
 * @returns {void}
 */
export function forces(ctx) {
  const { state } = ctx;
  const magnet = active(ctx, 'magnetMayhem');
  const tilt = active(ctx, 'tiltQuake');
  if (!magnet && !tilt) {
    const existing = state.aux.mutators;
    if (existing && typeof existing === 'object' && Array.isArray(existing.magnetPulled)) {
      existing.magnetPulled = [];
    }
    return;
  }
  const memory = auxOf(ctx);
  memory.magnetPulled = [];
  if (magnet) {
    const standing = ctx.standing();
    const step = MUTATORS.magnetMayhem.accel * DT;
    for (const bomb of state.bombs) {
      if (bomb.phase === 'carried') continue;
      let best = null;
      let bestDistance = Infinity;
      for (const player of standing) {
        const dx = player.pos.x - bomb.pos.x;
        const dz = player.pos.z - bomb.pos.z;
        const sideways = len2(dx, dz);
        const dy = (player.pos.y + PLAYER.height / 2) - bomb.pos.y;
        const distance = len2(sideways, dy);
        if (distance < bestDistance - EPSILON
          || (Math.abs(distance - bestDistance) <= EPSILON && (best === null || player.id < best.id))) {
          best = { dx, dz, sideways, player };
          bestDistance = distance;
        }
      }
      if (best === null) continue;
      if (best.sideways <= EPSILON) continue;
      if (bombTouchesPlayer(bomb, best.player)) continue;
      bomb.vel.x += (best.dx / best.sideways) * step;
      bomb.vel.z += (best.dz / best.sideways) * step;
      memory.magnetPulled.push(bomb.id);
    }
  }
  if (tilt) {
    if (memory.tilt === null || typeof memory.tilt !== 'object') {
      const dirIndex = Math.min(TILT_DIRECTIONS.length - 1, Math.floor(ctx.random() * TILT_DIRECTIONS.length));
      memory.tilt = { dirIndex, timer: 0 };
    }
    if (!Number.isInteger(memory.tilt.dirIndex)) memory.tilt.dirIndex = 0;
    if (!Number.isFinite(memory.tilt.timer) || memory.tilt.timer < 0) memory.tilt.timer = 0;
    const dir = TILT_DIRECTIONS[memory.tilt.dirIndex % TILT_DIRECTIONS.length];
    const step = MUTATORS.tiltQuake.accel * DT;
    for (const bomb of state.bombs) {
      if (bomb.phase === 'carried') continue;
      bomb.vel.x += dir.x * step;
      bomb.vel.z += dir.z * step;
    }
    for (const piece of state.debris) {
      piece.vel.x += dir.x * step;
      piece.vel.z += dir.z * step;
    }
    for (const player of ctx.standing()) {
      if (player.grounded) continue;
      player.vel.x += dir.x * step;
      player.vel.z += dir.z * step;
    }
    memory.tilt.timer += 1;
    if (memory.tilt.timer >= MUTATORS.tiltQuake.turnTicks) {
      memory.tilt.timer -= MUTATORS.tiltQuake.turnTicks;
      memory.tilt.dirIndex = (memory.tilt.dirIndex + 1) % TILT_DIRECTIONS.length;
    }
  }
}

/** True when a bomb ball at (x, y, z) overlaps a live solid, crate or prop. */
function spotBlocked(ctx, x, y, z, radius) {
  const { state } = ctx;
  syncWorld(ctx.world, state);
  const boxes = [...ctx.world.solids, ...ctx.world.crates];
  for (const box of boxes) {
    if (box.max.y <= y - radius + EPSILON || box.min.y >= y + radius - EPSILON) continue;
    if (boxDistanceXZ(box, x, z) < radius - EPSILON) return true;
  }
  for (const prop of state.props) {
    if (prop.status === 'spent') continue;
    const def = PROPS[prop.kind];
    if (!def) continue;
    if (prop.pos.y + def.height <= y - radius + EPSILON || prop.pos.y >= y + radius - EPSILON) continue;
    const box = {
      min: { x: prop.pos.x - def.radius, y: prop.pos.y, z: prop.pos.z - def.radius },
      max: { x: prop.pos.x + def.radius, y: prop.pos.y + def.height, z: prop.pos.z + def.radius },
    };
    if (boxDistanceXZ(box, x, z) < radius - EPSILON) return true;
  }
  return false;
}

/**
 * Hook after a bomb is placed: Twin Fuse pops a free copy behind the player.
 * @param {object} ctx
 * @param {object} player
 * @param {object} bomb
 * @returns {void}
 */
export function onPlace(ctx, player, bomb) {
  const { state } = ctx;
  if (!active(ctx, 'twinFuse')) return;
  if (state.bombs.length >= BOMB_PHYSICS.maxActiveBombs) return;
  const def = MUTATORS.twinFuse;
  const facing = norm2(player.facing.x, player.facing.z);
  const x = player.pos.x - facing.x * def.offset;
  const z = player.pos.z - facing.z * def.offset;
  const ground = groundAt(ctx.world, state, x, z, player.pos.y);
  if (ground === null || Math.abs(ground - player.pos.y) > PLAYER.stepHeight + EPSILON) return;
  const radius = bombRadiusOf(bomb);
  const y = ground + radius;
  if (spotBlocked(ctx, x, y, z, radius)) return;

  const id = ctx.newId();
  const copy = {
    id,
    ownerId: bomb.ownerId,
    tier: bomb.tier,
    variant: bomb.variant,
    phase: 'resting',
    pos: { x, y, z },
    vel: { x: 0, y: 0, z: 0 },
    fuseTicks: bomb.fuseTicks,
    blastRadius: bomb.blastRadius,
    remote: bomb.remote,
    carrierId: null,
    hops: 0,
  };
  state.bombs.push(copy);
  auxOf(ctx).copies.push({ bombId: id, playerId: player.id });
  ctx.emit('bomb_placed', {
    bombId: copy.id,
    ownerId: copy.ownerId,
    pos: { x: copy.pos.x, y: copy.pos.y, z: copy.pos.z },
    tier: copy.tier,
    variant: copy.variant,
  });
}
