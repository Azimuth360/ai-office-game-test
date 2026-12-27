// S7 boss runtime: phases, walking, attacks, exposure, stages and arena triggers.
import {
  BRIDGE, DT, MAX_PROPS, PLAYER, PROPS, SCORE,
} from '../../contracts/constants.js';
import { cosTurns, len2, norm2, sinTurns } from '../../contracts/dmath.js';
import {
  boxDistanceXZ, groundHeightAt, isOccluded, rampHeightAt, solidBoxAt,
} from '../../contracts/types.js';
import { blockerAt, moveBody } from '../collision.js';
import * as ko from '../ko.js';
import { warnDeck } from './bridges.js';
import { creditFor } from './shockwave.js';

const EPSILON = 1e-9;
const PROBE_OFFSET = 1.2;
const MAX_STEP_RISE = 0.8;
const SLEEP_WAKE_TICKS = 180;
const SLEEP_RANGE = 8;
const WAX_RANGE = 10;
const ATTACK_HEIGHT = 1.5;
const PUSH_LIFT = 4;
const BARREL_TRIES = 60;
const PLAYER_CLEARANCE = 4;
const BOSS_CLEARANCE = 3;
const PROP_CLEARANCE = 1;
const CRATE_HALF = 0.5;
const CRATE_HEIGHT = 1;
const START_RANGE = 4;
const START_CLEARANCE = 5;
const HEART_MIN_DISTANCE = 2;
const HEART_MAX_DISTANCE = 4;
const HEART_TRIES = 12;
const HEART_FALLBACK_DIRECTIONS = 24;
const HEART_FALLBACK_STEPS = 8;
const PROBE_POINTS = Object.freeze([
  [0, 0], [PROBE_OFFSET, 0], [-PROBE_OFFSET, 0], [0, PROBE_OFFSET], [0, -PROBE_OFFSET],
]);

/** Plain-JSON per-round memory in state.aux.boss. */
function makeAux() {
  return {
    attackHits: [],
    blasts: [],
    pendingExpose: false,
    pendingStage: false,
    wake: false,
    triggers: [],
    doubleGusts: false,
    lastEndTick: null,
  };
}

/** Creates or repairs state.aux.boss, only while a boss exists. */
function auxOf(ctx) {
  const { aux } = ctx.state;
  let memory = aux.boss;
  if (!memory || typeof memory !== 'object') {
    memory = makeAux();
    aux.boss = memory;
  }
  if (!Array.isArray(memory.attackHits)) memory.attackHits = [];
  if (!Array.isArray(memory.blasts)) memory.blasts = [];
  if (!Array.isArray(memory.triggers)) memory.triggers = [];
  if (typeof memory.pendingExpose !== 'boolean') memory.pendingExpose = false;
  if (typeof memory.pendingStage !== 'boolean') memory.pendingStage = false;
  if (typeof memory.wake !== 'boolean') memory.wake = false;
  if (typeof memory.doubleGusts !== 'boolean') memory.doubleGusts = false;
  if (memory.lastEndTick === undefined) memory.lastEndTick = null;
  return memory;
}

const distance3 = (a, b) => len2(len2(a.x - b.x, a.z - b.z), a.y - b.y);
const inXZ = (box, x, z) => x >= box.min.x && x <= box.max.x && z >= box.min.z && z <= box.max.z;

/**
 * @param {object} ctx
 * @returns {void}
 */
export function init(ctx) {
  const { boss } = ctx.state;
  if (!boss) return;
  ctx.state.aux.boss = makeAux();
  const def = ctx.config.boss;
  if (def && !canStand(ctx, def, boss.pos.x, boss.pos.z)) moveToRoomiestSpot(ctx, boss, def);
}

/** Copies a finite vec3, or returns null when any coordinate is broken. */
function cleanVec3(value) {
  if (!value || typeof value !== 'object') return null;
  if (!Number.isFinite(value.x) || !Number.isFinite(value.y) || !Number.isFinite(value.z)) return null;
  return { x: value.x, y: value.y, z: value.z };
}

/** Cleans a command so broken numbers never reach the state. */
function cleanCommand(command) {
  if (!command || typeof command !== 'object') {
    return { moveX: 0, moveZ: 0, attack: null, targetPos: null };
  }
  let moveX = Number.isFinite(command.moveX) ? command.moveX : 0;
  let moveZ = Number.isFinite(command.moveZ) ? command.moveZ : 0;
  const length = len2(moveX, moveZ);
  if (length > 1) {
    moveX /= length;
    moveZ /= length;
  }
  const attack = typeof command.attack === 'string' ? command.attack : null;
  return { moveX, moveZ, attack, targetPos: cleanVec3(command.targetPos) };
}

/** The HP floor that ends the current stage: the next stage's HP, or 0 in stage 3. */
function stageMark(def, stage) {
  if (stage >= 3) return 0;
  const mark = def.stageHp[stage];
  return typeof mark === 'number' ? mark : 0;
}

/** Announces the current phase, attack, stage and target exactly once. */
function announce(ctx, boss) {
  ctx.emit('boss_changed', {
    phase: boss.phase,
    attack: boss.attack,
    stage: boss.stage,
    targetPos: boss.targetPos ? { ...boss.targetPos } : null,
  });
}

/** Changes phase, resets its timer and clears movement. */
function enterPhase(ctx, boss, phase, attack = null, targetPos = null) {
  boss.phase = phase;
  boss.phaseTicks = 0;
  boss.attack = attack;
  boss.targetPos = targetPos
    ? { x: targetPos.x, y: targetPos.y, z: targetPos.z }
    : null;
  boss.vel.x = 0;
  boss.vel.y = 0;
  boss.vel.z = 0;
  announce(ctx, boss);
}

/** Ground under (x, z) using only permanent solids and ramps. */
function permanentGround(ctx, x, z) {
  let best = null;
  for (const def of ctx.arena.solids) {
    if (def.destructible) continue;
    if (!inXZ(def, x, z)) continue;
    if (best === null || def.max.y > best) best = def.max.y;
  }
  for (const ramp of ctx.arena.ramps) {
    if (!inXZ(ramp, x, z)) continue;
    const y = rampHeightAt(ramp, x, z);
    if (best === null || y > best) best = y;
  }
  return best;
}

/**
 * The permanent ground height at (x, z) when the four probes round it are within `rise` of it, else null.
 * It depends on the place alone, so the boss can always walk back to where it came from.
 */
function soundGround(ctx, x, z, rise = MAX_STEP_RISE) {
  const centre = permanentGround(ctx, x, z);
  if (centre === null) return null;
  for (const [ox, oz] of PROBE_POINTS) {
    const ground = permanentGround(ctx, x + ox, z + oz);
    if (ground === null || Math.abs(ground - centre) > rise + EPSILON) return null;
  }
  return centre;
}

/** Sound ground no more than one step above or below the boss, else null. */
function safeStepGround(ctx, boss, x, z) {
  const ground = soundGround(ctx, x, z);
  if (ground === null || Math.abs(ground - boss.pos.y) > MAX_STEP_RISE + EPSILON) return null;
  return ground;
}

/** True when the whole body fits at (x, z) on sound ground, clear of permanent walls. */
function canStand(ctx, def, x, z) {
  const y = soundGround(ctx, x, z);
  if (y === null) return false;
  return !ctx.arena.solids.some((solid) => solid.max.y > y + PLAYER.stepHeight
    && solid.min.y < y + def.height && boxDistanceXZ(solid, x, z) < def.radius);
}

/**
 * For an arena whose centre is a bridge or a void: starts the boss at the flat whole-metre spot with the most
 * places to stand within 4 m, away from player spawns. Ties go to the spot nearest the centre, then to the
 * first in z and x order. With no such spot the boss stays where it is.
 */
function moveToRoomiestSpot(ctx, boss, def) {
  const { arena } = ctx;
  const spots = [];
  for (let z = Math.ceil(arena.boundsMin.z); z <= arena.boundsMax.z; z++) {
    for (let x = Math.ceil(arena.boundsMin.x); x <= arena.boundsMax.x; x++) {
      if (canStand(ctx, def, x, z)) spots.push({ x, y: permanentGround(ctx, x, z), z });
    }
  }
  const spawns = [...arena.spawns, ...arena.rivalSpawns];
  let best = null;
  for (const spot of spots) {
    if (soundGround(ctx, spot.x, spot.z, 0) === null) continue;
    if (spawns.some((spawn) => len2(spawn.x - spot.x, spawn.z - spot.z) < START_CLEARANCE)) continue;
    const room = spots.filter((other) => len2(other.x - spot.x, other.z - spot.z) <= START_RANGE
      && Math.abs(other.y - spot.y) <= MAX_STEP_RISE).length;
    const away = len2(spot.x, spot.z);
    if (best === null || room > best.room || (room === best.room && away < best.away - EPSILON)) {
      best = { spot, room, away };
    }
  }
  if (best !== null) boss.pos = { ...best.spot };
}

/** Breaks every live crate that touches the boss body at its current position. */
function breakCrates(ctx, boss, def) {
  const top = boss.pos.y + def.height;
  for (const crate of ctx.state.crates) {
    if (!crate.alive) continue;
    const box = {
      min: { x: crate.pos.x - CRATE_HALF, z: crate.pos.z - CRATE_HALF },
      max: { x: crate.pos.x + CRATE_HALF, z: crate.pos.z + CRATE_HALF },
    };
    if (boxDistanceXZ(box, boss.pos.x, boss.pos.z) > def.radius + 1e-3) continue;
    if (crate.pos.y >= top || crate.pos.y + CRATE_HEIGHT <= boss.pos.y) continue;
    crate.hp = 0;
    crate.alive = false;
    ctx.emit('crate_broken', { crateId: crate.id, pos: { ...crate.pos }, byId: null });
    ctx.hooks.onCrateBroken(crate, null);
  }
}

/** One hunt step: try the full move, then x alone, then z alone, all on permanent floors. */
function walkBoss(ctx, boss, def, command) {
  const speed = def.speed;
  const dx = command.moveX * speed * DT;
  const dz = command.moveZ * speed * DT;
  if (dx === 0 && dz === 0) {
    boss.vel.x = 0;
    boss.vel.y = 0;
    boss.vel.z = 0;
    return;
  }
  boss.vel.x = command.moveX * speed;
  boss.vel.y = 0;
  boss.vel.z = command.moveZ * speed;
  const shape = { radius: def.radius, height: def.height, foot: 0 };
  const attempts = [
    { x: dx, z: dz },
    { x: dx, z: 0 },
    { x: 0, z: dz },
  ];
  let accepted = null;
  for (const attempt of attempts) {
    if (attempt.x === 0 && attempt.z === 0) continue;
    const rawX = boss.pos.x + attempt.x;
    const rawZ = boss.pos.z + attempt.z;
    if (safeStepGround(ctx, boss, rawX, rawZ) === null) continue;
    const trial = {
      pos: { x: boss.pos.x, y: boss.pos.y, z: boss.pos.z },
      vel: { x: attempt.x / DT, y: 0, z: attempt.z / DT },
    };
    moveBody(ctx.world, ctx.state, trial, shape, {
      blockers: [], grounded: true,
    });
    const ground = safeStepGround(ctx, boss, trial.pos.x, trial.pos.z);
    if (ground === null) continue;
    accepted = {
      x: trial.pos.x, y: ground, z: trial.pos.z,
      velX: trial.vel.x, velZ: trial.vel.z,
    };
    break;
  }
  if (accepted === null) {
    boss.vel.x = 0;
    boss.vel.y = 0;
    boss.vel.z = 0;
  } else {
    boss.pos.x = accepted.x;
    boss.pos.y = accepted.y;
    boss.pos.z = accepted.z;
    boss.vel.x = accepted.velX;
    boss.vel.y = 0;
    boss.vel.z = accepted.velZ;
  }
  breakCrates(ctx, boss, def);
}

/** Finds the attack entry matching a kind, or null. */
function attackDefOf(def, kind) {
  if (!kind) return null;
  return def.attacks.find((entry) => entry.kind === kind) ?? null;
}

/** True when the attack gap has passed since the last attack or exposure ended. */
function attackReady(aux, def, tick) {
  if (aux.lastEndTick === null) return true;
  return tick - aux.lastEndTick >= def.attackGapTicks;
}

/** The waxSpit target point, clamped to range and bounds, on the ground there. */
function waxTarget(ctx, boss, command) {
  const arena = ctx.arena;
  let target = command.targetPos ? { ...command.targetPos } : null;
  if (target === null) {
    const standing = ctx.standing();
    let best = null;
    let bestDistance = Infinity;
    for (const player of standing) {
      const d = distance3(player.pos, boss.pos);
      if (d < bestDistance) {
        bestDistance = d;
        best = player;
      }
    }
    target = best
      ? { x: best.pos.x, y: best.pos.y, z: best.pos.z }
      : { x: boss.pos.x, y: boss.pos.y, z: boss.pos.z };
  }
  const dx = target.x - boss.pos.x;
  const dz = target.z - boss.pos.z;
  const away = len2(dx, dz);
  if (away > WAX_RANGE) {
    const scale = WAX_RANGE / away;
    target.x = boss.pos.x + dx * scale;
    target.z = boss.pos.z + dz * scale;
  }
  target.x = Math.min(arena.boundsMax.x, Math.max(arena.boundsMin.x, target.x));
  target.z = Math.min(arena.boundsMax.z, Math.max(arena.boundsMin.z, target.z));
  // The floor under the target first: the highest surface there may be a bridge over the player's head.
  const ground = groundHeightAt(arena, ctx.state, target.x, target.z, target.y)
    ?? groundHeightAt(arena, ctx.state, target.x, target.z, Infinity);
  if (ground === null) return { x: boss.pos.x, y: boss.pos.y, z: boss.pos.z };
  return { x: target.x, y: ground, z: target.z };
}

/** True when a blast reaches the boss body cylinder from its centre. */
function blastReaches(ctx, boss, def, blast) {
  const pos = boss.pos;
  const dx = blast.pos.x - pos.x;
  const dz = blast.pos.z - pos.z;
  const radial = len2(dx, dz);
  const ny = Math.min(pos.y + def.height, Math.max(pos.y, blast.pos.y));
  let nx = blast.pos.x;
  let nz = blast.pos.z;
  if (radial > def.radius) {
    nx = pos.x + (dx / radial) * def.radius;
    nz = pos.z + (dz / radial) * def.radius;
  }
  const nearest = { x: nx, y: ny, z: nz };
  const distance = len2(len2(blast.pos.x - nx, blast.pos.z - nz), blast.pos.y - ny);
  if (distance > blast.radius) return false;
  const middle = { x: pos.x, y: pos.y + def.height / 2, z: pos.z };
  return !isOccluded(ctx.arena, ctx.state, blast.pos, middle);
}

/** True when a player is in the area of an active attack. */
function inAttackArea(ctx, boss, player, centre, attack) {
  const across = len2(player.pos.x - centre.x, player.pos.z - centre.z);
  const edge = Math.max(0, across - PLAYER.radius);
  if (edge > attack.radius) return false;
  if (Math.abs(player.pos.y - centre.y) > ATTACK_HEIGHT) return false;
  if (attack.kind === 'slam' || attack.kind === 'spin') {
    const origin = { x: boss.pos.x, y: boss.pos.y + 1, z: boss.pos.z };
    const middle = {
      x: player.pos.x, y: player.pos.y + PLAYER.height / 2, z: player.pos.z,
    };
    if (isOccluded(ctx.arena, ctx.state, origin, middle)) return false;
  }
  return true;
}

/** One active attack tick: hurt and push each standing player in the area once per attack. */
function attackTick(ctx, boss, attack, aux) {
  const centre = attack.kind === 'waxSpit' && boss.targetPos
    ? boss.targetPos
    : boss.pos;
  for (const player of ctx.standing()) {
    if (aux.attackHits.includes(player.id)) continue;
    if (!inAttackArea(ctx, boss, player, centre, attack)) continue;
    aux.attackHits.push(player.id);
    ko.hurt(ctx, player, {
      amount: 1, cause: 'boss', byId: null, blastId: null, chainId: null,
    });
    ko.credit(ctx, player, null);
    const dir = norm2(player.pos.x - centre.x, player.pos.z - centre.z);
    player.vel.x += dir.x * attack.knockback;
    player.vel.z += dir.z * attack.knockback;
    player.vel.y = Math.max(player.vel.y, PUSH_LIFT);
    player.grounded = false;
    if (player.stunTicks === 0) ctx.setAction(player, 'launched');
    ctx.hooks.onLaunch(player);
  }
}

/** Picks the intact bridge or crumble nearest the arena centre, lowest id on a tie, and warns it. */
function triggerWarnBridges(ctx) {
  const arena = ctx.arena;
  const centreX = (arena.boundsMin.x + arena.boundsMax.x) / 2;
  const centreZ = (arena.boundsMin.z + arena.boundsMax.z) / 2;
  let best = null;
  let bestDistance = Infinity;
  let bestId = Infinity;
  for (const solid of ctx.state.solids) {
    if (solid.stage !== 'intact') continue;
    const def = arena.solids.find((entry) => entry.id === solid.id);
    if (!def || !def.destructible) continue;
    if (def.kind !== 'bridge' && def.kind !== 'crumble') continue;
    const boxX = (def.min.x + def.max.x) / 2;
    const boxZ = (def.min.z + def.max.z) / 2;
    const distance = len2(boxX - centreX, boxZ - centreZ);
    if (best === null || distance < bestDistance - 1e-12
      || (Math.abs(distance - bestDistance) <= 1e-12 && solid.id < bestId)) {
      best = solid;
      bestDistance = distance;
      bestId = solid.id;
    }
  }
  if (best !== null) warnDeck(ctx, best.id, BRIDGE.warnTicks, null);
}

/** Permanent flat floor height at (x, z), or null. */
function permanentFloor(ctx, x, z) {
  let best = null;
  for (const def of ctx.arena.solids) {
    if (def.destructible || def.kind !== 'floor') continue;
    if (!inXZ(def, x, z)) continue;
    if (best === null || def.max.y > best) best = def.max.y;
  }
  return best;
}

/** True when a barrel may stand at (x, z) according to every clearance rule. */
function barrelSpot(ctx, x, z) {
  const arena = ctx.arena;
  const base = ctx.state.boss;
  if (!(Number.isFinite(x) && Number.isFinite(z))) return null;
  if (x < arena.boundsMin.x || x > arena.boundsMax.x
    || z < arena.boundsMin.z || z > arena.boundsMax.z) return null;
  for (const ramp of arena.ramps) if (inXZ(ramp, x, z)) return null;
  const y = permanentFloor(ctx, x, z);
  if (y === null) return null;
  for (const player of ctx.standing()) {
    if (len2(player.pos.x - x, player.pos.z - z) < PLAYER_CLEARANCE + EPSILON) return null;
  }
  if (base && len2(base.pos.x - x, base.pos.z - z) < BOSS_CLEARANCE + EPSILON) return null;
  for (const def of arena.solids) {
    if (!def.destructible && def.kind === 'floor' && def.max.y <= y + EPSILON) continue;
    if (boxDistanceXZ(def, x, z) < PROP_CLEARANCE + EPSILON) return null;
  }
  for (const crate of ctx.state.crates) {
    const box = {
      min: { x: crate.pos.x - CRATE_HALF, z: crate.pos.z - CRATE_HALF },
      max: { x: crate.pos.x + CRATE_HALF, z: crate.pos.z + CRATE_HALF },
    };
    if (boxDistanceXZ(box, x, z) < PROP_CLEARANCE + EPSILON) return null;
  }
  for (const prop of ctx.state.props) {
    const def = PROPS[prop.kind];
    const radius = def ? def.radius : 0;
    if (len2(prop.pos.x - x, prop.pos.z - z) < PROP_CLEARANCE + radius + EPSILON) return null;
  }
  for (const hazard of arena.hazards) {
    if (boxDistanceXZ(hazard, x, z) < PROP_CLEARANCE + EPSILON) return null;
  }
  return { x, y, z };
}

/** Adds up to two armed barrels on legal permanent floor spots, using ctx.random for sampling. */
function triggerSpawnBarrels(ctx) {
  const { state, arena } = ctx;
  for (let count = 0; count < 2; count++) {
    if (state.props.length >= MAX_PROPS) break;
    for (let attempt = 0; attempt < BARREL_TRIES; attempt++) {
      const r1 = ctx.random();
      const r2 = ctx.random();
      const x = arena.boundsMin.x + (arena.boundsMax.x - arena.boundsMin.x) * r1;
      const z = arena.boundsMin.z + (arena.boundsMax.z - arena.boundsMin.z) * r2;
      const spot = barrelSpot(ctx, x, z);
      if (spot === null) continue;
      state.props.push({
        id: ctx.newId(),
        kind: 'barrel',
        pos: { x: spot.x, y: spot.y, z: spot.z },
        status: 'armed',
        ticks: 0,
      });
      break;
    }
  }
}

/** Fires every not-yet-fired trigger whose stage is this stage. */
function fireTriggers(ctx, boss, def, aux) {
  for (let index = 0; index < def.triggers.length; index++) {
    const trigger = def.triggers[index];
    if (!trigger || trigger.stage !== boss.stage) continue;
    if (aux.triggers.includes(index)) continue;
    aux.triggers.push(index);
    if (trigger.action === 'warnBridges') triggerWarnBridges(ctx);
    else if (trigger.action === 'spawnBarrels') triggerSpawnBarrels(ctx);
    else if (trigger.action === 'doubleGusts') aux.doubleGusts = true;
  }
}

/**
 * One Wick's heart rule: an arena with no crate that holds a heart, together with a boss, means
 * each broken boss stage drops one heart for the crew to fight over.
 * @param {object} ctx
 * @returns {boolean}
 */
export function dropsStageHearts(ctx) {
  if (!ctx || !ctx.state || !ctx.state.boss) return false;
  const crates = Array.isArray(ctx.arena?.crates) ? ctx.arena.crates : [];
  return !crates.some((crate) => crate && crate.loot === 'heart');
}

/**
 * Ground height under (x, z) within one step of `fromY`, ignoring crates and bridge decks.
 * @param {object} ctx
 * @param {number} x
 * @param {number} z
 * @param {number} fromY
 * @returns {number|null}
 */
function heartGroundAt(ctx, x, z, fromY) {
  const { arena, state } = ctx;
  const limit = fromY + PLAYER.stepHeight;
  const live = new Map(state.solids.map((solid) => [solid.id, solid]));
  let best = null;
  for (const def of arena.solids) {
    if (def.kind !== 'floor' || def.destructible) continue;
    const box = solidBoxAt(def, live.get(def.id) ?? null);
    if (box === null || !inXZ(box, x, z)) continue;
    if (box.max.y <= limit && (best === null || box.max.y > best)) best = box.max.y;
  }
  for (const ramp of arena.ramps) {
    if (!inXZ(ramp, x, z)) continue;
    const y = rampHeightAt(ramp, x, z);
    if (y <= limit && (best === null || y > best)) best = y;
  }
  return best;
}

/** True when a player body can stand at (x, y, z) clear of walls, crates, props, ramps and hazards. */
function heartSpotClear(ctx, x, y, z) {
  const { arena, state } = ctx;
  const live = new Map(state.solids.map((solid) => [solid.id, solid]));
  const boxes = [];
  for (const def of arena.solids) {
    const box = solidBoxAt(def, live.get(def.id) ?? null);
    if (box !== null) boxes.push(box);
  }
  for (const crate of state.crates) {
    if (!crate.alive) continue;
    boxes.push({
      min: { x: crate.pos.x - CRATE_HALF, y: crate.pos.y, z: crate.pos.z - CRATE_HALF },
      max: { x: crate.pos.x + CRATE_HALF, y: crate.pos.y + CRATE_HEIGHT, z: crate.pos.z + CRATE_HALF },
    });
  }
  for (const prop of state.props) {
    if (prop.status === 'spent') continue;
    const def = PROPS[prop.kind];
    if (!def) continue;
    boxes.push({
      min: { x: prop.pos.x - def.radius, y: prop.pos.y, z: prop.pos.z - def.radius },
      max: { x: prop.pos.x + def.radius, y: prop.pos.y + def.height, z: prop.pos.z + def.radius },
    });
  }
  const top = y + PLAYER.height;
  for (const box of boxes) {
    if (box.max.y <= y + PLAYER.stepHeight || box.min.y >= top) continue;
    if (boxDistanceXZ(box, x, z) < PLAYER.radius - EPSILON) return false;
  }
  for (const ramp of arena.ramps) {
    if (!inXZ(ramp, x, z)) continue;
    if (ramp.min.y < top && rampHeightAt(ramp, x, z) > y + PLAYER.stepHeight + EPSILON) return false;
  }
  for (const hazard of arena.hazards) {
    if (hazard.max.y <= y || hazard.min.y >= top) continue;
    if (boxDistanceXZ(hazard, x, z) < PLAYER.radius - EPSILON) return false;
  }
  return true;
}

/**
 * A legal heart spot at (x, z), 2 to 4 m from the boss, or null.
 * @param {object} ctx
 * @param {object} boss
 * @param {number} x
 * @param {number} z
 * @returns {{x: number, y: number, z: number}|null}
 */
function heartSpotAt(ctx, boss, x, z) {
  const { arena } = ctx;
  if (!Number.isFinite(x) || !Number.isFinite(z)) return null;
  if (x < arena.boundsMin.x || x > arena.boundsMax.x
    || z < arena.boundsMin.z || z > arena.boundsMax.z) return null;
  const dx = x - boss.pos.x;
  const dz = z - boss.pos.z;
  const horizontal = len2(dx, dz);
  if (horizontal < HEART_MIN_DISTANCE - EPSILON || horizontal > HEART_MAX_DISTANCE + EPSILON) return null;
  const y = heartGroundAt(ctx, x, z, boss.pos.y);
  if (y === null || !Number.isFinite(y)) return null;
  const distance = len2(horizontal, y - boss.pos.y);
  if (distance < HEART_MIN_DISTANCE - EPSILON || distance > HEART_MAX_DISTANCE + EPSILON) return null;
  if (!heartSpotClear(ctx, x, y, z)) return null;
  return { x, y, z };
}

/**
 * Picks a free heart spot: up to 12 seeded directions, nearest good one; then a deterministic
 * sweep of the 2-4 m ring for the nearest good one, else null.
 * @param {object} ctx
 * @param {object} boss
 * @returns {{x: number, y: number, z: number}|null}
 */
function pickHeartSpot(ctx, boss) {
  let best = null;
  let bestDistance = Infinity;
  for (let attempt = 0; attempt < HEART_TRIES; attempt++) {
    const turns = ctx.random();
    const dir = { x: sinTurns(turns), z: cosTurns(turns) };
    const distance = HEART_MIN_DISTANCE + ctx.random() * (HEART_MAX_DISTANCE - HEART_MIN_DISTANCE);
    const spot = heartSpotAt(ctx, boss, boss.pos.x + dir.x * distance, boss.pos.z + dir.z * distance);
    if (spot === null) continue;
    const dx = spot.x - boss.pos.x;
    const dz = spot.z - boss.pos.z;
    const d2 = dx * dx + dz * dz;
    if (d2 < bestDistance - EPSILON) {
      best = spot;
      bestDistance = d2;
    }
  }
  if (best !== null) return best;
  for (let step = 0; step <= HEART_FALLBACK_STEPS; step++) {
    const radius = HEART_MIN_DISTANCE
      + ((HEART_MAX_DISTANCE - HEART_MIN_DISTANCE) * step) / HEART_FALLBACK_STEPS;
    for (let index = 0; index < HEART_FALLBACK_DIRECTIONS; index++) {
      const turns = index / HEART_FALLBACK_DIRECTIONS;
      const x = boss.pos.x + sinTurns(turns) * radius;
      const z = boss.pos.z + cosTurns(turns) * radius;
      const spot = heartSpotAt(ctx, boss, x, z);
      if (spot === null) continue;
      const dx = spot.x - boss.pos.x;
      const dz = spot.z - boss.pos.z;
      const d2 = dx * dx + dz * dz;
      if (d2 < bestDistance - EPSILON) {
        best = spot;
        bestDistance = d2;
      }
    }
  }
  return best;
}

/** Drops one heart pickup for a broken boss stage when the arena has no heart crates. */
function dropStageHeart(ctx, boss) {
  if (!dropsStageHearts(ctx)) return;
  const spot = pickHeartSpot(ctx, boss);
  if (spot === null) return;
  const pickup = {
    id: ctx.newId(),
    kind: 'heart',
    pos: { x: spot.x, y: spot.y, z: spot.z },
    age: 0,
  };
  ctx.state.pickups.push(pickup);
  ctx.emit('pickup_spawned', { pickupId: pickup.id, kind: pickup.kind, pos: { ...pickup.pos } });
}

/**
 * How hazards scale this tick: 2 for gusts and conveyors after doubleGusts fired and before the boss is down.
 * @param {object} ctx
 * @param {object} hazard
 * @returns {number}
 */
export function hazardScale(ctx, hazard) {
  const boss = ctx.state.boss;
  if (!boss) return 1;
  if (boss.phase === 'down') return 1;
  const memory = ctx.state.aux.boss;
  if (!memory || memory.doubleGusts !== true) return 1;
  if (!hazard || typeof hazard.kind !== 'string') return 1;
  return hazard.kind === 'gust' || hazard.kind === 'conveyor' ? 2 : 1;
}

/**
 * Phase 9: notes what a blast did to the boss and takes HP while it is exposed.
 * @param {object} ctx
 * @param {object} blast
 * @returns {void}
 */
export function hit(ctx, blast) {
  const { state } = ctx;
  const boss = state.boss;
  if (!boss) return;
  const def = ctx.config.boss;
  if (!def) return;
  if (boss.phase === 'down') return;
  if (!blast || !blast.pos) return;
  const aux = auxOf(ctx);
  const reaches = blastReaches(ctx, boss, def, blast);
  if (boss.phase === 'sleep') {
    if (reaches) aux.wake = true;
    return;
  }
  const attacking = boss.phase === 'hunt' || boss.phase === 'telegraph' || boss.phase === 'attack';
  if (attacking) {
    if (def.exposeRule !== 'blastTier') return;
    if (blast.variant !== 'standard') return;
    const threshold = def.exposeTier[boss.stage - 1];
    if (typeof threshold !== 'number' || blast.tier < threshold) return;
    if (reaches) aux.pendingExpose = true;
    return;
  }
  if (boss.phase !== 'exposed') return;
  if (!reaches) return;
  if (aux.blasts.includes(blast.id)) return;
  const mark = stageMark(def, boss.stage);
  if (boss.hp <= mark) return;
  const raw = blast.variant === 'standard' && blast.tier === 3 ? 2 : 1;
  const hp = Math.max(mark, boss.hp - raw);
  const damage = boss.hp - hp;
  if (damage <= 0) return;
  aux.blasts.push(blast.id);
  boss.hp = hp;
  const byId = creditFor(ctx, blast) ?? null;
  if (byId !== null) {
    const scorer = state.players[byId];
    if (scorer) scorer.points += SCORE.bossHit;
  }
  const middle = { x: boss.pos.x, y: boss.pos.y + def.height / 2, z: boss.pos.z };
  ctx.emit('boss_hit', { byId, damage, hp, pos: middle });
  if (hp <= mark) aux.pendingStage = true;
}

/**
 * Phase 11: advances the boss phase machine, walking, attacks, exposure timers, stages and triggers.
 * @param {object} ctx
 * @param {object|null} bossCommand
 * @returns {void}
 */
export function tick(ctx, bossCommand) {
  const { state } = ctx;
  const boss = state.boss;
  if (!boss) return;
  const def = ctx.config.boss;
  if (!def) return;
  if (boss.phase === 'down') return;
  const aux = auxOf(ctx);
  const mark = stageMark(def, boss.stage);
  if (!aux.pendingStage && boss.phase === 'exposed' && boss.hp <= mark) aux.pendingStage = true;

  if (aux.pendingStage) {
    aux.pendingStage = false;
    aux.pendingExpose = false;
    aux.attackHits = [];
    aux.lastEndTick = state.tick;
    if (boss.stage >= 3) {
      boss.hp = 0;
      enterPhase(ctx, boss, 'down', null, null);
      dropStageHeart(ctx, boss);
    } else {
      boss.stage += 1;
      enterPhase(ctx, boss, 'hunt', null, null);
      fireTriggers(ctx, boss, def, aux);
      dropStageHeart(ctx, boss);
    }
    return;
  }

  if (aux.pendingExpose) {
    aux.pendingExpose = false;
    if (boss.phase === 'hunt' || boss.phase === 'telegraph' || boss.phase === 'attack') {
      aux.attackHits = [];
      enterPhase(ctx, boss, 'exposed', null, null);
      return;
    }
  }

  boss.phaseTicks += 1;
  if (boss.phase === 'sleep') {
    const blastWake = aux.wake === true;
    aux.wake = false;
    const nearPlayer = ctx.standing().some((player) => (
      len2(player.pos.x - boss.pos.x, player.pos.z - boss.pos.z) <= SLEEP_RANGE
    ));
    if (blastWake || nearPlayer || boss.phaseTicks >= SLEEP_WAKE_TICKS) {
      enterPhase(ctx, boss, 'hunt', null, null);
    }
    fireTriggers(ctx, boss, def, aux);
    return;
  }

  if (boss.phase === 'hunt') {
    const command = cleanCommand(bossCommand);
    if (command.moveX !== 0 || command.moveZ !== 0) {
      boss.facing = norm2(command.moveX, command.moveZ);
      walkBoss(ctx, boss, def, command);
    } else {
      boss.vel.x = 0;
      boss.vel.y = 0;
      boss.vel.z = 0;
    }
    if (command.attack !== null) {
      const attack = attackDefOf(def, command.attack);
      if (attack && attack.minStage <= boss.stage && attackReady(aux, def, state.tick)) {
        const target = attack.kind === 'waxSpit' ? waxTarget(ctx, boss, command) : null;
        aux.attackHits = [];
        enterPhase(ctx, boss, 'telegraph', attack.kind, target);
        if (target !== null) {
          boss.facing = norm2(target.x - boss.pos.x, target.z - boss.pos.z);
        }
      }
    }
    fireTriggers(ctx, boss, def, aux);
    return;
  }

  if (boss.phase === 'telegraph') {
    const attack = attackDefOf(def, boss.attack);
    if (!attack || boss.phaseTicks >= attack.telegraphTicks) {
      if (!attack) {
        enterPhase(ctx, boss, 'hunt', null, null);
      } else {
        enterPhase(ctx, boss, 'attack', attack.kind, boss.targetPos);
        aux.attackHits = [];
      }
    }
    fireTriggers(ctx, boss, def, aux);
    return;
  }

  if (boss.phase === 'attack') {
    const attack = attackDefOf(def, boss.attack);
    if (attack) {
      attackTick(ctx, boss, attack, aux);
      if (boss.phaseTicks >= attack.activeTicks) {
        aux.attackHits = [];
        aux.lastEndTick = state.tick;
        if (def.exposeRule === 'afterSlam' && attack.kind === 'slam') {
          enterPhase(ctx, boss, 'exposed', null, null);
        } else {
          enterPhase(ctx, boss, 'hunt', null, null);
        }
      }
    } else {
      aux.attackHits = [];
      enterPhase(ctx, boss, 'hunt', null, null);
    }
    fireTriggers(ctx, boss, def, aux);
    return;
  }

  if (boss.phase === 'exposed') {
    const ticks = def.exposedTicks[boss.stage - 1] ?? 0;
    if (boss.phaseTicks >= ticks) {
      aux.lastEndTick = state.tick;
      enterPhase(ctx, boss, 'hunt', null, null);
    }
    fireTriggers(ctx, boss, def, aux);
  }
}

/**
 * A single blocking box for players, bombs and debris; never for the boss itself and never while down.
 * @param {object} ctx
 * @param {object} body
 * @returns {object[]}
 */
export function blockers(ctx, body) {
  const { state } = ctx;
  const boss = state.boss;
  if (!boss) return [];
  const def = ctx.config.boss;
  if (!def) return [];
  if (boss.phase === 'down') return [];
  if (body === boss) return [];
  if (body && typeof body === 'object' && body.bossId !== undefined) return [];
  return [blockerAt(0, 'boss', boss.pos, def.radius, def.height)];
}
