// The three boss brains. Each reads the scaled BossDef given by the match and only
// reports a command; it never changes the state it is shown.
import { PLAYER } from '../../contracts/constants.js';
import { len2, norm2, rotate2 } from '../../contracts/dmath.js';
import { groundHeightAt, isOccluded, rngNext } from '../../contracts/types.js';
import { BOSS_ATTACK_HEIGHT, WAX_RANGE } from './table.js';

const TARGET_VARIATION = 1.8;
const TARGET_COUNT_WEIGHT = 0.15;
const STUCK_DETOUR_TICKS = 30;
const STUCK_STOP_TICKS = 60;
const STUCK_EPSILON = 0.025;
const FORCE_AFTER_SLAM_TICKS = 480;
const KILN_REACH_TIMEOUT = 360;
const DETOUR_TICKS = 90;
/** Ticks without anybody in reach before he attacks all the same. */
const PATIENCE = Object.freeze({ overwick: 150, grandwick: 300 });

const neutral = () => ({ moveX: 0, moveZ: 0, attack: null, targetPos: null });
const isStanding = (player) => Boolean(player && player.active && player.alive && player.hearts > 0);

/** First attack entry of a kind available at this stage, or null. */
function entryOf(def, kind, stage) {
  const entry = def.attacks.find((candidate) => candidate.kind === kind);
  if (!entry || entry.minStage > stage) return null;
  return entry;
}

/** Horizontal distance between two positions. */
const distXZ = (a, b) => len2(a.x - b.x, a.z - b.z);

/** True when a player is in the reach of slam or spin, with no cover in the way. */
function inRoundReach(state, arena, boss, entry, player) {
  if (!entry) return false;
  const up = Math.abs(player.pos.y - boss.pos.y);
  if (up > BOSS_ATTACK_HEIGHT) return false;
  if (distXZ(player.pos, boss.pos) > entry.radius + PLAYER.radius - 0.02) return false;
  const origin = { x: boss.pos.x, y: boss.pos.y + 1, z: boss.pos.z };
  const middle = {
    x: player.pos.x, y: player.pos.y + PLAYER.height / 2, z: player.pos.z,
  };
  return !isOccluded(arena, state, origin, middle);
}

/** How many standing players are close enough to be caught by a round attack. */
function countNear(state, boss, entry) {
  if (!entry) return 0;
  let count = 0;
  for (const player of state.players) {
    if (!isStanding(player)) continue;
    if (Math.abs(player.pos.y - boss.pos.y) > BOSS_ATTACK_HEIGHT) continue;
    if (distXZ(player.pos, boss.pos) <= entry.radius + PLAYER.radius) count += 1;
  }
  return count;
}

/** A seeded wax point 1 m beside where the target stands now, on a floor. */
function waxPoint(state, arena, mem, bossPos, target) {
  const base = rngNext(mem.rngHolder);
  for (let attempt = 0; attempt < 16; attempt++) {
    const turns = base + attempt / 16;
    const dir = rotate2({ x: 1, z: 0 }, turns);
    const x = target.pos.x + dir.x;
    const z = target.pos.z + dir.z;
    if (x < arena.boundsMin.x || x > arena.boundsMax.x || z < arena.boundsMin.z || z > arena.boundsMax.z) continue;
    // A point the sim would clamp back towards the boss is no good, unless the target itself stands at the limit.
    if (!waxInRange(bossPos, x, z) && distXZ(target.pos, bossPos) <= WAX_RANGE - 1.1) continue;
    const ground = groundHeightAt(arena, state, x, z, target.pos.y)
      ?? groundHeightAt(arena, state, x, z, Infinity);
    if (ground === null) continue;
    return { x, y: ground, z };
  }
  const dir = norm2(bossPos.x - target.pos.x, bossPos.z - target.pos.z);
  const x = target.pos.x + dir.x;
  const z = target.pos.z + dir.z;
  const ground = groundHeightAt(arena, state, x, z, target.pos.y)
    ?? groundHeightAt(arena, state, x, z, Infinity) ?? target.pos.y;
  return { x, y: ground, z };
}

/** True when the point is within the sim's wax range of the boss. */
function waxInRange(bossPos, x, z) {
  return len2(x - bossPos.x, z - bossPos.z) <= WAX_RANGE;
}

/** Chooses a standing target, keeps it until one attack, and avoids three in a row. */
function chooseTarget(state, boss, mem) {
  const standing = state.players.filter(isStanding);
  if (standing.length === 0) return null;
  // Never the same one three times running while another one stands.
  const [before, last] = mem.history;
  let pool = standing;
  if (standing.length > 1 && last !== undefined && last === before) pool = standing.filter((player) => player.id !== last);
  let best = null;
  let bestScore = Infinity;
  for (const player of pool) {
    const distance = distXZ(player.pos, boss.pos);
    const variation = rngNext(mem.rngHolder) * TARGET_VARIATION;
    const score = distance + variation + (mem.counts[player.id] ?? 0) * TARGET_COUNT_WEIGHT;
    if (score < bestScore - 1e-9 || (Math.abs(score - bestScore) <= 1e-9
      && (best === null || player.id < best.id))) {
      best = player;
      bestScore = score;
    }
  }
  return best === null ? null : best.id;
}

/** Updates the gap clock from observed phase changes. */
function observePhase(state, bossState, mem) {
  const tick = state.tick;
  if (mem.prevStage !== null && bossState.stage !== mem.prevStage) mem.lastAttackEndTick = tick;
  if (mem.prevPhase !== null && bossState.phase !== mem.prevPhase) {
    if (bossState.phase === 'hunt' && (mem.prevPhase === 'attack' || mem.prevPhase === 'exposed')) {
      mem.lastAttackEndTick = tick;
    }
  }
  mem.prevPhase = bossState.phase;
  mem.prevStage = bossState.stage;
}

/** True when the attack gap has passed, measured as the sim will at the next tick. */
function gapReady(state, def, mem) {
  if (mem.lastAttackEndTick === null) return true;
  return state.tick + 1 - mem.lastAttackEndTick >= def.attackGapTicks;
}

/** Records one attack and clears the target kept for it. */
function recordAttack(state, bossState, mem, kind) {
  const targetId = mem.targetId;
  if (targetId !== null && targetId !== undefined) {
    mem.history.push(targetId);
    if (mem.history.length > 2) mem.history.shift();
    mem.counts[targetId] = (mem.counts[targetId] ?? 0) + 1;
  }
  if (kind === 'slam') mem.lastSlamTick = state.tick;
  mem.lastKind = kind;
  mem.targetId = null;
  mem.stuckTicks = 0;
  mem.outOfReachTicks = 0;
  mem.lastPos = { x: bossState.pos.x, z: bossState.pos.z };
  mem.detourUntil = 0;
}

/**
 * Overwick and Grandwick choose alike: spin at a group, slam at somebody close, wax at somebody far. What makes them
 * two fights is their BossDef (when each attack unlocks), their patience and how they walk: see `think`.
 */
function chooseByReach(state, arena, bossState, entries, target, mem, gapOk, urgent) {
  const slam = entries.slam;
  const wax = entries.waxSpit;
  const spin = entries.spin;
  const distance = target ? distXZ(target.pos, bossState.pos) : Infinity;
  const slamReach = slam && target ? inRoundReach(state, arena, bossState, slam, target) : false;
  const inWax = wax && target && distance <= WAX_RANGE - 0.2;
  if (target) {
    if (slamReach || inWax || (spin && countNear(state, bossState, spin) >= 2)) mem.outOfReachTicks = 0;
    else mem.outOfReachTicks += 1;
  }
  if (spin && countNear(state, bossState, spin) >= 2 && target) {
    return { kind: 'spin', entry: spin, stop: spin.radius * 0.55 };
  }
  if (slamReach) return { kind: 'slam', entry: slam, stop: slam.radius + PLAYER.radius - 0.4 };
  if (inWax) return { kind: 'waxSpit', entry: wax, stop: Math.max(2.2, wax.radius + 0.7) };
  if (gapOk && (urgent || mem.outOfReachTicks >= PATIENCE[bossState.bossId])) {
    if (wax && target) return { kind: 'waxSpit', entry: wax, stop: Math.max(2.2, wax.radius + 0.7) };
    if (spin && target) return { kind: 'spin', entry: spin, stop: spin.radius * 0.55 };
    if (slam) return { kind: 'slam', entry: slam, stop: slam.radius + PLAYER.radius - 0.4 };
  }
  const stop = slam ? slam.radius + PLAYER.radius - 0.4 : (wax ? 2.5 : 2.2);
  return { kind: null, entry: null, stop };
}

/** The attack decision for Kilnmaw: slam keeps the expose cycle going. */
function chooseKilnmaw(state, arena, bossState, entries, target, mem, gapOk, urgent) {
  const slam = entries.slam;
  const spin = entries.spin;
  const wax = entries.waxSpit;
  const distance = target ? distXZ(target.pos, bossState.pos) : Infinity;
  const reachNow = slam && target ? inRoundReach(state, arena, bossState, slam, target) : false;
  if (target) {
    if (reachNow) mem.outOfReachTicks = 0;
    else mem.outOfReachTicks += 1;
  }
  const base = mem.lastSlamTick ?? mem.firstStandTick;
  const sinceSlam = base === null || base === undefined ? 0 : state.tick - base;
  const deadline = sinceSlam >= FORCE_AFTER_SLAM_TICKS || (mem.lastSlamTick === null
    && sinceSlam >= KILN_REACH_TIMEOUT);
  // He opens only after a slam, so never two other attacks in a row.
  const nonSlamAllowed = mem.lastKind === 'slam';
  if (gapOk && slam && target) {
    if (urgent || mem.outOfReachTicks >= KILN_REACH_TIMEOUT || deadline) {
      return { kind: 'slam', entry: slam, stop: slam.radius + PLAYER.radius - 0.4 };
    }
    if (nonSlamAllowed && spin && countNear(state, bossState, spin) >= 2) {
      return { kind: 'spin', entry: spin, stop: spin.radius * 0.55 };
    }
    if (nonSlamAllowed && wax && distance <= WAX_RANGE - 0.2 && !reachNow) {
      return { kind: 'waxSpit', entry: wax, stop: Math.max(2.2, wax.radius + 0.7) };
    }
    if (reachNow) return { kind: 'slam', entry: slam, stop: slam.radius + PLAYER.radius - 0.4 };
  }
  const stop = slam ? slam.radius + PLAYER.radius - 0.4 : 2.5;
  return { kind: null, entry: null, stop };
}

/** Dispatches to the boss personality. */
function chooseAttack(bossId, ...rest) {
  return bossId === 'kilnmaw' ? chooseKilnmaw(...rest) : chooseByReach(...rest);
}

/** Builds the command that starts an attack. */
function attackCommand(state, arena, bossState, def, kind, entry, target, mem) {
  let targetPos = null;
  if (kind === 'waxSpit') {
    if (!target) return null;
    targetPos = waxPoint(state, arena, mem, bossState.pos, target);
    if (targetPos === null) return null;
  }
  recordAttack(state, bossState, mem, kind);
  return {
    moveX: 0, moveZ: 0,
    attack: entry ? kind : null,
    targetPos,
  };
}

/** Updates the no-progress tracker and returns the command's movement multiplier. */
function stuckState(state, bossState, mem, desiredMoving) {
  if (bossState.phase !== 'hunt') {
    mem.stuckTicks = 0;
    mem.lastPos = { x: bossState.pos.x, z: bossState.pos.z };
    mem.detourUntil = 0;
    return;
  }
  if (mem.lastPos === null) {
    mem.lastPos = { x: bossState.pos.x, z: bossState.pos.z };
    mem.stuckTicks = 0;
    return;
  }
  const moved = len2(bossState.pos.x - mem.lastPos.x, bossState.pos.z - mem.lastPos.z);
  if (moved > STUCK_EPSILON) {
    mem.stuckTicks = 0;
    mem.lastPos = { x: bossState.pos.x, z: bossState.pos.z };
  } else if (desiredMoving) {
    mem.stuckTicks += 1;
  } else {
    mem.stuckTicks = 0;
    mem.lastPos = { x: bossState.pos.x, z: bossState.pos.z };
  }
}

/** Creates one boss brain for a scaled BossDef, or a neutral one when boss is null. */
export function createBossBrain({ seed = 0, arena, boss = null } = {}) {
  if (!boss || !arena) {
    return {
      /** @param {object} _state @returns {object} */
      think(_state) { return neutral(); },
    };
  }
  const mem = {
    rngHolder: { rng: (seed ?? 0) >>> 0 },
    targetId: null,
    history: [],
    counts: [0, 0, 0, 0, 0, 0, 0, 0],
    prevPhase: null,
    prevStage: null,
    lastAttackEndTick: null,
    lastPos: null,
    stuckTicks: 0,
    detourUntil: 0,
    detourSign: 1,
    detourTurns: 0.25,
    outOfReachTicks: 0,
    lastSlamTick: null,
    lastKind: null,
    firstStandTick: null,
  };
  let def = boss;

  return {
    /**
     * @param {object} state
     * @returns {{moveX: number, moveZ: number, attack: string|null, targetPos: object|null}}
     */
    think(state) {
      if (!state || !state.boss) return neutral();
      const bossState = state.boss;
      if (bossState.phase === 'down') {
        observePhase(state, bossState, mem);
        return neutral();
      }
      observePhase(state, bossState, mem);
      if (bossState.phase !== 'hunt') {
        stuckState(state, bossState, mem, false);
        return neutral();
      }
      const gapOk = gapReady(state, def, mem);
      let target = null;
      if (mem.targetId !== null && mem.targetId !== undefined) {
        const kept = state.players[mem.targetId];
        if (isStanding(kept)) target = kept;
        else mem.targetId = null;
      }
      if (target === null) {
        const id = chooseTarget(state, bossState, mem);
        if (id === null) {
          mem.targetId = null;
          stuckState(state, bossState, mem, false);
          return neutral();
        }
        mem.targetId = id;
        target = state.players[id];
      }
      if (mem.firstStandTick === null) mem.firstStandTick = state.tick;

      const entries = {
        slam: entryOf(def, 'slam', bossState.stage),
        waxSpit: entryOf(def, 'waxSpit', bossState.stage),
        spin: entryOf(def, 'spin', bossState.stage),
      };
      const desired = chooseAttack(bossState.bossId, state, arena, bossState, entries, target, mem, gapOk, false);

      const dx = target.pos.x - bossState.pos.x;
      const dz = target.pos.z - bossState.pos.z;
      const distance = len2(dx, dz);
      const stop = desired.stop;
      let moveX = 0;
      let moveZ = 0;
      if (distance > stop + 0.05) {
        const dir = norm2(dx, dz);
        moveX = dir.x;
        moveZ = dir.z;
      } else if (bossState.bossId === 'grandwick' && distance > 0.2) {
        const dir = norm2(dx, dz);
        const side = mem.counts[target.id] % 2 === 0 ? 1 : -1;
        const tangent = rotate2(dir, side * 0.25);
        moveX = tangent.x;
        moveZ = tangent.z;
      }
      const desiredMoving = moveX !== 0 || moveZ !== 0;
      stuckState(state, bossState, mem, desiredMoving);
      const urgent = mem.stuckTicks >= STUCK_STOP_TICKS;

      let attackChoice = desired;
      if (gapOk && urgent && !desired.kind) {
        const extra = chooseAttack(bossState.bossId, state, arena, bossState, entries, target, mem, gapOk, true);
        if (extra.kind) attackChoice = extra;
      }
      if (gapOk && attackChoice.kind && attackChoice.entry) {
        const command = attackCommand(state, arena, bossState, def, attackChoice.kind, attackChoice.entry, target, mem);
        if (command !== null) return command;
      }
      if (urgent) return neutral();

      if (mem.detourUntil > 0 && state.tick < mem.detourUntil && desiredMoving) {
        const turned = rotate2({ x: moveX, z: moveZ }, mem.detourTurns);
        moveX = turned.x;
        moveZ = turned.z;
      } else if (mem.stuckTicks >= STUCK_DETOUR_TICKS && desiredMoving) {
        mem.detourSign = -mem.detourSign;
        mem.detourTurns = mem.detourSign * 0.25;
        mem.detourUntil = state.tick + DETOUR_TICKS;
        const turned = rotate2({ x: moveX, z: moveZ }, mem.detourTurns);
        moveX = turned.x;
        moveZ = turned.z;
      }
      return { moveX, moveZ, attack: null, targetPos: null };
    },
  };
}
