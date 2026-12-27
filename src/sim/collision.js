// OPUS PACK (S1). Protected: report a bug here, do not edit.
// The one way a player, bomb or debris piece changes position. Pure and deterministic.
//
// Rules, all from contracts v2:
// - Walls: `blocksBody` is the only wall test. It lets an overlapping body move out but never deeper.
// - Floors: `groundHeightAt` is the only floor test, taken under the body's centre.
// - A move is cut into at most 8 substeps of about a quarter radius. Each substep slides in XZ, then resolves Y.
// - Falling and rising are swept: a floor or ceiling between the old and new height is never skipped.
import { DT, PLAYER, SHOCKWAVE } from '../contracts/constants.js';
import { len2 } from '../contracts/dmath.js';
import {
  blocksBody, boxDistanceXZ, groundHeightAt, rampHeightAt, solidBoxAt,
} from '../contracts/types.js';

export const MAX_SUBSTEPS = 8;
/** A floor bounce slower than this (m/s) comes to rest. */
export const SETTLE_SPEED = 1;

const SUBSTEP_RADII = 0.25;
const MAX_SLIDES = 6;
const SKIN = 1e-4; // gap kept to walls and ceilings, so rounding never counts as contact
const ROUNDING = 1e-9; // metres
const NO_BLOCKERS = Object.freeze([]);

/**
 * @typedef {{x: number, y: number, z: number}} Vec3
 *
 * @typedef {object} Shape   an upright cylinder
 * @property {number} radius
 * @property {number} height
 * @property {number} foot   how far `pos` sits above the lowest point: 0 for players, the radius for balls
 *
 * @typedef {object} Blocker   something solid that is not part of the arena: a resting bomb, a prop, the boss
 * @property {number} id
 * @property {string} surface   a Surface, reported back in contacts
 * @property {Vec3} min
 * @property {Vec3} max
 *
 * @typedef {object} Contact   what a move touched, at most one entry per obstacle and side
 * @property {'solid'|'crate'|'ramp'|'blocker'} kind   ramps are floors and side walls
 * @property {number|null} id   null for floors, which may be shared by several solids
 * @property {string} surface   a Surface, ready for `bomb_bounced`
 * @property {'wall'|'floor'|'ceiling'} side
 * @property {number} nx   horizontal unit normal, pointing at the body; 0, 0 for floors and ceilings
 * @property {number} nz
 * @property {number} speed   speed into the surface in m/s, before any bounce
 *
 * @typedef {object} MoveOptions
 * @property {boolean} [grounded]   the body stood on something when the tick began
 * @property {number} [restitution]   share of speed kept on impact; 0 slides, above 0 bounces
 * @property {Blocker[]} [blockers]   extra walls. They never act as floors.
 * @property {boolean} [ledgeGuard]   refuse to walk off into a void. Pass it for walking, not for knockback.
 * @property {number} [dt]   seconds, normally one tick
 *
 * @typedef {object} MoveResult
 * @property {boolean} grounded   the caller stores this; moveBody does not
 * @property {Contact[]} contacts   in the order they happened
 */

export const PLAYER_SHAPE = Object.freeze({ radius: PLAYER.radius, height: PLAYER.height, foot: 0 });

/** Shape of a bomb or debris piece, whose `pos` is its centre. @returns {Shape} */
export const ballShape = (radius) => ({ radius, height: radius * 2, foot: radius });

/** Blocker for an upright body standing at `base` (its bottom centre). @returns {Blocker} */
export const blockerAt = (id, surface, base, radius, height) => ({
  id, surface,
  min: { x: base.x - radius, y: base.y, z: base.z - radius },
  max: { x: base.x + radius, y: base.y + height, z: base.z + radius },
});

const crateBox = (c) => ({
  kind: 'crate', id: c.id, surface: 'crate', crate: c,
  min: { x: c.pos.x - 0.5, y: c.pos.y, z: c.pos.z - 0.5 },
  max: { x: c.pos.x + 0.5, y: c.pos.y + 1, z: c.pos.z + 0.5 },
});

/**
 * Cached collision boxes for one arena. This is derived data, never part of the state or its hash.
 * `syncWorld` keeps it right, and every query here calls that, so no system has to report changes.
 */
export function createWorld(arena) {
  return {
    arena, seenSolids: null, seenCrates: null, solids: [], crates: [],
    ramps: arena.ramps.map((ramp) => ({ kind: 'ramp', id: ramp.id, surface: 'wall', ramp, min: ramp.min, max: ramp.max })),
  };
}

const sameSolids = (seen, now) => seen !== null && seen.length === now.length
  && now.every((s, i) => s.id === seen[i].id && s.stage === seen[i].stage && s.toppleDir === seen[i].toppleDir);
const sameCrates = (seen, now) => seen !== null && seen.length === now.length
  && now.every((c, i) => c.id === seen[i].id && c.alive === seen[i].alive
    && c.pos.x === seen[i].x && c.pos.y === seen[i].y && c.pos.z === seen[i].z);

/** Rebuilds the cached boxes if a solid or crate changed since the last call. */
export function syncWorld(world, state) {
  if (!sameSolids(world.seenSolids, state.solids)) {
    world.seenSolids = state.solids.map((s) => ({ id: s.id, stage: s.stage, toppleDir: s.toppleDir }));
    const byId = new Map(state.solids.map((s) => [s.id, s]));
    world.solids = [];
    for (const def of world.arena.solids) {
      const box = solidBoxAt(def, byId.get(def.id) ?? null);
      if (box !== null) world.solids.push({ kind: 'solid', id: def.id, surface: 'wall', min: box.min, max: box.max });
    }
  }
  if (!sameCrates(world.seenCrates, state.crates)) {
    world.seenCrates = state.crates.map((c) => ({ id: c.id, alive: c.alive, x: c.pos.x, y: c.pos.y, z: c.pos.z }));
    world.crates = state.crates.filter((c) => c.alive).map(crateBox);
  }
}

const inXZ = (b, x, z) => x >= b.min.x && x <= b.max.x && z >= b.min.z && z <= b.max.z;

/** Everything a body could touch if it stays within `reach` of (x, z). */
function gather(world, x, z, reach, blockers) {
  const close = (b) => b.min.x - reach <= x && b.max.x + reach >= x && b.min.z - reach <= z && b.max.z + reach >= z;
  const solids = world.solids.filter(close);
  const crates = world.crates.filter(close);
  const ramps = world.ramps.filter(close);
  return {
    crates, ramps,
    walls: [...solids, ...crates, ...ramps, ...blockers.filter(close)],
    lids: [...solids, ...crates, ...ramps],
    // Lets the contract's own groundHeightAt run on the short list. Toppled and gone solids are already resolved.
    arenaView: { solids, ramps: ramps.map((r) => r.ramp) },
    stateView: { solids: [], crates: crates.map((c) => c.crate) },
  };
}

const groundIn = (near, x, z, fromY) => groundHeightAt(near.arenaView, near.stateView, x, z, fromY);

/** Same answer as the contract's groundHeightAt, from the cached boxes. */
export function groundAt(world, state, x, z, fromY) {
  syncWorld(world, state);
  return groundIn(gather(world, x, z, 0, NO_BLOCKERS), x, z, fromY);
}

/**
 * Feet height used for wall and floor tests. A wide ball rests against the ramp ahead of its centre, so near the
 * top of a ramp the ledge it is rolling onto counts as reachable. For a player this changes nothing on a slope
 * gentler than 0.3 / 0.35.
 */
function reachFeet(near, x, z, feet, radius) {
  let best = feet;
  for (const { ramp } of near.ramps) {
    if (!inXZ(ramp, x, z) || rampHeightAt(ramp, x, z) > feet + PLAYER.stepHeight) continue;
    const r = radius + 2 * SKIN; // the ledge is met while still a skin away from it
    const ahead = Math.max(rampHeightAt(ramp, x - r, z - r), rampHeightAt(ramp, x + r, z + r));
    best = Math.max(best, ahead - PLAYER.stepHeight + ROUNDING);
  }
  return best;
}

/** A ramp blocks like a box as tall as its surface at the nearest point, so its sides and high end are walls. */
const wallBox = (wall, to) => (wall.kind === 'ramp'
  ? { min: wall.min, max: { x: wall.max.x, y: rampHeightAt(wall.ramp, to.x, to.z), z: wall.max.z } } : wall);

/** True when the nearest part of a box is a corner, seen from (x, z). */
const facesCorner = (box, x, z) => (x < box.min.x || x > box.max.x) && (z < box.min.z || z > box.max.z);

/**
 * The wall to resolve next, or null when the way is clear: the one this move would sink into most, with flat sides
 * before corners. Where two boxes form one flat wall, the corner hidden in the seam would otherwise catch the body.
 */
function blockingWall(near, from, to, shape, feet) {
  let worst = null;
  let least = Infinity;
  let worstIsCorner = true;
  for (const wall of near.walls) {
    if (!blocksBody(wallBox(wall, to), from, to, shape.radius, feet, shape.height)) continue;
    const d = boxDistanceXZ(wall, to.x, to.z);
    const isCorner = facesCorner(wall, from.x, from.z);
    if (worst === null || (isCorner === worstIsCorner ? d < least : worstIsCorner)) {
      least = d;
      worst = wall;
      worstIsCorner = isCorner;
    }
  }
  return worst;
}

/** Unit direction in which boxDistanceXZ grows fastest at (x, z). */
function outward(box, x, z) {
  const dx = Math.max(box.min.x - x, x - box.max.x);
  const dz = Math.max(box.min.z - z, z - box.max.z);
  const sx = x * 2 < box.min.x + box.max.x ? -1 : 1;
  const sz = z * 2 < box.min.z + box.max.z ? -1 : 1;
  if (dx > 0 && dz > 0) {
    const l = len2(dx, dz);
    return { x: (sx * dx) / l, z: (sz * dz) / l };
  }
  return dx >= dz ? { x: sx, z: 0 } : { x: 0, z: sz };
}

/**
 * Trims a horizontal move so it touches walls without entering them.
 * Distance to a box is convex, so removing the part of the move that goes past contact along the normal can
 * never leave the body closer than contact. That holds on flat sides, on corners and when already overlapping.
 */
function slide(near, from, dx, dz, shape, feet, onWall) {
  const to = { x: from.x + dx, z: from.z + dz };
  for (let i = 0; i < MAX_SLIDES; i++) {
    const wall = blockingWall(near, from, to, shape, feet);
    if (wall === null) return to;
    const n = outward(wall, from.x, from.z);
    const gap = Math.max(0, boxDistanceXZ(wall, from.x, from.z) - shape.radius - SKIN);
    const excess = -((to.x - from.x) * n.x + (to.z - from.z) * n.z) - gap;
    if (excess <= 0) break;
    to.x += n.x * excess;
    to.z += n.z * excess;
    onWall(wall, n);
  }
  return blockingWall(near, from, to, shape, feet) === null ? to : { x: from.x, z: from.z };
}

/** Lowest underside above the body's head at (x, z). */
function ceilingAt(near, x, z, head) {
  let lowest = Infinity;
  let lid = null;
  for (const b of near.lids) {
    if (b.min.y >= head - SKIN && b.min.y < lowest && inXZ(b, x, z)) { lowest = b.min.y; lid = b; }
  }
  return { y: lowest, lid };
}

/** Limits horizontal speed to SHOCKWAVE.maxSpeed. Vertical speed is left alone. */
export function clampSpeed(vel) {
  const speed = len2(vel.x, vel.z);
  if (speed <= SHOCKWAVE.maxSpeed) return;
  const k = SHOCKWAVE.maxSpeed / speed;
  vel.x *= k;
  vel.z *= k;
}

function addContact(contacts, contact) {
  const old = contacts.find((c) => c.kind === contact.kind && c.id === contact.id && c.side === contact.side);
  if (old) old.speed = Math.max(old.speed, contact.speed);
  else contacts.push(contact);
}

/**
 * Moves `body` by its velocity for one tick. Changes `body.pos` and `body.vel` in place and nothing else.
 *
 * The caller applies acceleration, friction and gravity first. Set `vel.y` above 0 to lift a grounded body off.
 * With restitution 0 the body keeps its speed along a wall and loses the part into it.
 *
 * @param {object} world   from createWorld
 * @param {object} state   the live SimState
 * @param {{pos: Vec3, vel: Vec3}} body
 * @param {Shape} shape
 * @param {MoveOptions} [options]
 * @returns {MoveResult}
 */
export function moveBody(world, state, body, shape, options = {}) {
  const { restitution = 0, blockers = NO_BLOCKERS, ledgeGuard = false, dt = DT } = options;
  const { pos, vel } = body;
  const { radius, height } = shape;
  let grounded = options.grounded === true && vel.y <= 0;
  syncWorld(world, state);
  clampSpeed(vel);

  const across = len2(vel.x, vel.z) * dt;
  const steps = Math.min(MAX_SUBSTEPS, Math.max(1, Math.ceil(len2(across, vel.y * dt) / (SUBSTEP_RADII * radius))));
  const h = dt / steps;
  const near = gather(world, pos.x, pos.z, across + radius + SKIN, blockers);
  const contacts = [];
  let feet = pos.y - shape.foot;

  const onWall = (wall, n) => {
    const into = -(vel.x * n.x + vel.z * n.z);
    if (into <= 0) return;
    vel.x += n.x * into * (1 + restitution);
    vel.z += n.z * into * (1 + restitution);
    addContact(contacts, {
      kind: wall.kind ?? 'blocker', id: wall.id, surface: wall.surface, side: 'wall', nx: n.x, nz: n.z, speed: into,
    });
  };

  /** False where the body would have no headroom, or no ground at all under a ledge guard. */
  const canStand = (to, reach) => {
    const ground = groundIn(near, to.x, to.z, reach);
    if (ground === null) return !(ledgeGuard && grounded);
    return ground <= feet || ground + height <= ceilingAt(near, to.x, to.z, feet + height).y;
  };

  for (let i = 0; i < steps; i++) {
    const reach = reachFeet(near, pos.x, pos.z, feet, radius);

    // Across
    if (vel.x !== 0 || vel.z !== 0) {
      let to = slide(near, pos, vel.x * h, vel.z * h, shape, reach, onWall);
      if (!canStand(to, reach)) {
        // Refused: keep whichever axis still works, so a guarded player slides along the edge.
        const oneAxis = [{ x: to.x, z: pos.z }, { x: pos.x, z: to.z }];
        to = oneAxis.find((t) => (t.x !== pos.x || t.z !== pos.z)
          && blockingWall(near, pos, t, shape, reach) === null && canStand(t, reach)) ?? { x: pos.x, z: pos.z };
        if (to.x === pos.x) vel.x = 0;
        if (to.z === pos.z) vel.z = 0;
      }
      pos.x = to.x;
      pos.z = to.z;
    }

    // Down and up
    const ground = groundIn(near, pos.x, pos.z, reach);
    if (grounded) {
      if (ground !== null && feet - ground <= PLAYER.stepHeight) {
        feet = ground;
        vel.y = 0;
        continue;
      }
      grounded = false; // walked off an edge
    }
    let next = feet + vel.y * h;
    if (vel.y > 0) {
      const { y, lid } = ceilingAt(near, pos.x, pos.z, feet + height);
      if (next + height > y - SKIN) {
        next = Math.min(next, Math.max(feet, y - SKIN - height));
        addContact(contacts, {
          kind: lid.kind, id: lid.id, surface: lid.surface, side: 'ceiling', nx: 0, nz: 0, speed: vel.y,
        });
        vel.y = restitution > 0 ? -vel.y * restitution : 0;
      }
    }
    if (ground !== null && next <= ground) {
      next = ground;
      if (vel.y <= 0) {
        const impact = 0 - vel.y; // not -vel.y, which would give -0
        const crate = near.crates.find((c) => c.max.y === ground && inXZ(c, pos.x, pos.z));
        addContact(contacts, {
          kind: crate ? 'crate' : 'solid', id: crate ? crate.id : null, surface: crate ? 'crate' : 'floor',
          side: 'floor', nx: 0, nz: 0, speed: impact,
        });
        grounded = impact * restitution < SETTLE_SPEED;
        vel.y = grounded ? 0 : impact * restitution;
      }
    }
    feet = next;
  }

  pos.y = feet + shape.foot;
  return { grounded, contacts };
}
