// Minimal one-player graybox simulation implementing the frozen Sim contract.
// Scope: movement, ground following, basic collision, one tier-1 bomb, blast,
// crate breaking, hurt-and-respawn. No chains, mutators, ring, AI or bosses.
import { BLAST, BOMB, BUTTON, DT, PLAYER } from '../contracts/constants.js';
import {
  createInitialState, groundHeightAt, hashState, isOccluded, isSolidGone,
} from '../contracts/types.js';
import { shockwaveRadiusFor } from '../contracts/battle-rules.js';
import { makeEvent } from '../contracts/events.js';

/** @param {{x:number,y:number,z:number}} v @returns {{x:number,y:number,z:number}} */
const copyVec = (v) => ({ x: v.x, y: v.y, z: v.z });

/** @param {number} v @param {number} lo @param {number} hi */
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

/** Closest point on an axis-aligned box to `p`. */
function closestOnBox(p, min, max) {
  return {
    x: clamp(p.x, min.x, max.x),
    y: clamp(p.y, min.y, max.y),
    z: clamp(p.z, min.z, max.z),
  };
}

/** True when a sphere at `center` with `radius` touches or overlaps an AABB. */
function sphereHitsBox(center, radius, min, max) {
  const q = closestOnBox(center, min, max);
  const dx = center.x - q.x;
  const dy = center.y - q.y;
  const dz = center.z - q.z;
  return dx * dx + dy * dy + dz * dz <= radius * radius + 1e-9;
}

/**
 * True when a true sphere at `center` reaches a player's upright capsule
 * (radius PLAYER.radius, height PLAYER.height from the bottom-centre pos).
 */
function sphereHitsPlayer(center, radius, player) {
  const horizontal = Math.hypot(center.x - player.pos.x, center.z - player.pos.z);
  const reachXZ = Math.max(0, horizontal - PLAYER.radius);
  const bottom = player.pos.y;
  const top = bottom + PLAYER.height;
  const reachY = center.y < bottom ? bottom - center.y : center.y > top ? center.y - top : 0;
  return reachXZ * reachXZ + reachY * reachY <= radius * radius + 1e-9;
}

/**
 * Signed penetration depth of a circle in XZ into an axis-aligned rectangle.
 * Positive values are overlapping; zero or negative values are clear.
 */
function circleRectDepth(x, z, r, minX, maxX, minZ, maxZ) {
  const nx = clamp(x, minX, maxX);
  const nz = clamp(z, minZ, maxZ);
  return r - Math.hypot(x - nx, z - nz);
}

/**
 * Creates the graybox simulation.
 *
 * @param {object} config A valid SimConfig (validated via createInitialState).
 * @returns {object} A Sim implementation.
 */
export function createGrayboxSim(config) {
  const state = createInitialState(config);
  const arena = config.arena;

  /** Picks the one active player; falls back to slot 0 for fixtures. */
  function controlledPlayer() {
    return state.players.find((p) => p.active) ?? state.players[0];
  }

  /**
   * Horizontal collision against solids and crates at a candidate position.
   * A body that already overlaps an obstacle may move as long as it does not
   * push deeper into it, so dropping beside a platform never becomes a trap.
   */
  function blockedAt(x, z, y, fromX, fromZ) {
    const r = PLAYER.radius;
    const bodyTop = y + PLAYER.height;
    const stepTop = y + PLAYER.stepHeight;
    const overlapsY = (minY, maxY) => maxY > stepTop + 1e-9 && minY < bodyTop - 1e-9;
    const blocks = (minX, maxX, minZ, maxZ) => {
      const depth = circleRectDepth(x, z, r, minX, maxX, minZ, maxZ);
      if (depth <= 1e-9) return false;
      const was = circleRectDepth(fromX, fromZ, r, minX, maxX, minZ, maxZ);
      return depth > was + 1e-9;
    };
    for (const s of arena.solids) {
      if (isSolidGone(state, s.id)) continue;
      if (!overlapsY(s.min.y, s.max.y)) continue;
      if (blocks(s.min.x, s.max.x, s.min.z, s.max.z)) return true;
    }
    for (const c of state.crates) {
      if (!c.alive) continue;
      if (!overlapsY(c.pos.y, c.pos.y + 1)) continue;
      if (blocks(c.pos.x - 0.5, c.pos.x + 0.5, c.pos.z - 0.5, c.pos.z + 0.5)) return true;
    }
    return false;
  }

  /** Tries to move one horizontal axis, keeping the player on ground and in bounds. */
  function moveAxis(player, axis, delta) {
    if (delta === 0) return;
    const r = PLAYER.radius;
    let nx = player.pos.x;
    let nz = player.pos.z;
    if (axis === 'x') nx = clamp(nx + delta, arena.boundsMin.x + r, arena.boundsMax.x - r);
    else nz = clamp(nz + delta, arena.boundsMin.z + r, arena.boundsMax.z - r);
    if (nx === player.pos.x && nz === player.pos.z) return;
    if (blockedAt(nx, nz, player.pos.y, player.pos.x, player.pos.z)) return;
    const ground = groundHeightAt(arena, state, nx, nz, player.pos.y);
    if (ground === null) return; // do not walk off a void
    player.pos.x = nx;
    player.pos.z = nz;
    player.pos.y = ground;
  }

  /** Moves a player according to a valid InputFrame, sliding on blocked axes. */
  function movePlayer(player, input) {
    let mx = input ? input.moveX : 0;
    let mz = input ? input.moveZ : 0;
    if (!Number.isFinite(mx)) mx = 0;
    if (!Number.isFinite(mz)) mz = 0;
    let len = Math.hypot(mx, mz);
    if (len > 1) {
      mx /= len;
      mz /= len;
      len = 1;
    }
    const startX = player.pos.x;
    const startZ = player.pos.z;
    const scale = PLAYER.speed * DT;
    moveAxis(player, 'x', mx * scale);
    moveAxis(player, 'z', mz * scale);
    const movedX = player.pos.x - startX;
    const movedZ = player.pos.z - startZ;

    player.vel.x = movedX / DT;
    player.vel.y = 0;
    player.vel.z = movedZ / DT;
    if (len > 0) {
      player.facing.x = mx / len;
      player.facing.z = mz / len;
    }
    const moved = Math.hypot(movedX, movedZ) > 1e-9;
    player.action = moved ? 'run' : 'idle';
    player.actionTicks = moved ? player.actionTicks + 1 : 0;
    player.grounded = true;
  }

  /** Returns a hurt player to their spawn with temporary invulnerability. */
  function respawn(player) {
    const spawn = arena.spawns[player.id] ?? arena.spawns[0];
    const len = Math.hypot(spawn.x, spawn.z) || 1;
    player.pos = copyVec(spawn);
    player.vel = { x: 0, y: 0, z: 0 };
    player.facing = { x: -spawn.x / len, z: -spawn.z / len };
    player.grounded = true;
    player.action = 'idle';
    player.actionTicks = 0;
    player.invulnTicks = PLAYER.invulnTicks;
    player.carryingId = null;
    player.pumpTicks = 0;
  }

  /** Damages crates and players reached by one blast. */
  function resolveBlast(blast, bomb, tick, events) {
    for (const crate of state.crates) {
      if (!crate.alive) continue;
      const min = { x: crate.pos.x - 0.5, y: crate.pos.y, z: crate.pos.z - 0.5 };
      const max = { x: crate.pos.x + 0.5, y: crate.pos.y + 1, z: crate.pos.z + 0.5 };
      if (!sphereHitsBox(bomb.pos, blast.radius, min, max)) continue;
      const center = { x: crate.pos.x, y: crate.pos.y + 0.5, z: crate.pos.z };
      if (isOccluded(arena, state, bomb.pos, center)) continue;
      crate.alive = false;
      events.push(makeEvent('crate_broken', tick, {
        crateId: crate.id, pos: copyVec(crate.pos), byId: bomb.ownerId,
      }));
    }

    for (const player of state.players) {
      if (!player.active || !player.alive || player.invulnTicks > 0) continue;
      if (!sphereHitsPlayer(bomb.pos, blast.radius, player)) continue;
      const probe = {
        x: player.pos.x,
        y: clamp(bomb.pos.y, player.pos.y, player.pos.y + PLAYER.height),
        z: player.pos.z,
      };
      if (isOccluded(arena, state, bomb.pos, probe)) continue;
      const hurtPos = copyVec(player.pos);
      player.hearts = Math.max(0, player.hearts - 1);
      events.push(makeEvent('player_hurt', tick, {
        playerId: player.id, byId: bomb.ownerId, cause: 'blast', hearts: player.hearts, pos: hurtPos,
      }));
      respawn(player);
    }
  }

  /**
   * Advances exactly one tick.
   *
   * @param {(object|null)[]} [inputs] Four InputFrames (null means neutral).
   * @returns {object[]} Events emitted during this tick; their tick equals getState().tick.
   */
  function step(inputs = []) {
    state.tick += 1;
    const tick = state.tick;
    if (state.roundTicksLeft > 0) state.roundTicksLeft -= 1;
    const events = [];
    const bombsAtStart = new Set(state.bombs.map((b) => b.id));

    for (const player of state.players) {
      if (!player.active) continue;
      if (player.invulnTicks > 0) player.invulnTicks -= 1;
      if (player.stunTicks > 0) player.stunTicks -= 1;
    }

    // Age and retire active blasts.
    for (const blast of state.blasts) blast.age += 1;
    state.blasts = state.blasts.filter((blast) => blast.age < BLAST.ttlTicks);

    const player = controlledPlayer();
    if (player && player.active && player.alive) {
      const input = Array.isArray(inputs) ? inputs[player.id] ?? null : null;
      const pressed = input && Number.isInteger(input.pressed) ? input.pressed : 0;
      if (pressed & BUTTON.BOMB) {
        events.push(makeEvent('input_consumed', tick, { playerId: player.id, button: BUTTON.BOMB }));
        const owned = state.bombs.filter((b) => b.ownerId === player.id).length;
        if (owned < player.stats.bombs) {
          const id = state.nextId++;
          const bomb = {
            id, ownerId: player.id, tier: 1, variant: 'standard', phase: 'resting',
            pos: { x: player.pos.x, y: player.pos.y + BOMB.radius[0], z: player.pos.z },
            vel: { x: 0, y: 0, z: 0 },
            fuseTicks: BOMB.fuseTicks, blastRadius: BOMB.blastRadius[0],
            remote: false, carrierId: null, hops: 0,
          };
          state.bombs.push(bomb);
          events.push(makeEvent('bomb_placed', tick, {
            bombId: id, ownerId: player.id, pos: copyVec(bomb.pos), tier: bomb.tier,
            variant: bomb.variant,
          }));
        }
      }
      movePlayer(player, input);
    }

    // Only bombs that existed before this tick lose fuse time.
    const due = [];
    for (const bomb of state.bombs) {
      if (!bombsAtStart.has(bomb.id)) continue;
      bomb.fuseTicks = Math.max(0, bomb.fuseTicks - 1);
      if (bomb.fuseTicks === 0) due.push(bomb);
    }
    due.sort((a, b) => a.id - b.id);

    for (const bomb of due) {
      const index = state.bombs.findIndex((b) => b.id === bomb.id);
      if (index >= 0) state.bombs.splice(index, 1);
      const chainId = state.nextId++;
      const blastId = state.nextId++;
      const blast = {
        id: blastId, ownerId: bomb.ownerId, tier: bomb.tier, variant: bomb.variant,
        pos: copyVec(bomb.pos), radius: bomb.blastRadius,
        shockwaveRadius: shockwaveRadiusFor(bomb.variant, bomb.tier, bomb.blastRadius),
        age: 0, chainId,
      };
      state.blasts.push(blast);
      events.push(makeEvent('blast', tick, {
        blastId, bombId: bomb.id, propId: null, ownerId: bomb.ownerId, pos: copyVec(bomb.pos),
        radius: blast.radius, shockwaveRadius: blast.shockwaveRadius,
        tier: bomb.tier, variant: bomb.variant, chainId, chainIndex: 1, multiplier: 1,
      }));
      resolveBlast(blast, bomb, tick, events);
    }

    return events;
  }

  /** @returns {object} the live SimState (read-only to callers) */
  function getState() {
    return state;
  }

  /** @returns {object} an independent deep copy of the state */
  function snapshot() {
    return structuredClone(state);
  }

  /** @returns {string} FNV-1a hash of the canonical state, eight hex characters */
  function hash() {
    return hashState(state);
  }

  return { step, getState, snapshot, hash };
}
