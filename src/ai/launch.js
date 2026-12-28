// OPUS PACK (B2). Protected: report a bug here, do not edit.
// Where things end up once something pushes them: bodies after a blast, and bombs in the air.
//
// The sim is the truth (src/sim/systems/shockwave.js, movement.js, bombs.js). This file repeats its rules on the walk
// grid's boxes, so that bots can ask "what if" thousands of times a second:
// - A blast pushes a body straight away from itself with knockbackSpeedAt, and 35% of that behind a solid.
// - In the air nobody steers. On the ground a body brakes with PLAYER.decel.
//
// `withEdgeRisk` turns this into danger: a cell from which a coming blast would throw a body into the void is as
// deadly as one inside the blast. Bots then leave edges by the same search that takes them out of blasts, and refuse
// to place a bomb that would throw themselves out.
//
// Not covered: two pushes at once, other bodies in the way, perks and assists, and where people walk meanwhile.
import { knockbackSpeedAt, shockwaveRadiusFor } from '../contracts/battle-rules.js';
import {
  BOMB, BOMB_MINI, BOMB_PHYSICS, DT, GRAVITY, PLAYER, SHOCKWAVE,
} from '../contracts/constants.js';
import { len2, norm2, rotate2 } from '../contracts/dmath.js';
import { boxDistanceXZ, segmentHitsBox } from '../contracts/types.js';
import { SAFE } from './danger.js';

const STEP_TICKS = 2; // flights are followed two ticks at a time
const EDGE_MARGIN = 0.4; // a body that stops closer than this to the void counts as lost
const MAX_FLIGHT = 240; // ticks
const MOVING_TICKS = 45; // how long before its blast a moving bomb begins to count at edges
const SUBSTEP_RADII = 0.25; // as in src/sim/collision.js

/**
 * @typedef {{x: number, y: number, z: number}} Vec3
 * @typedef {{pos: Vec3, radius: number, tier: number, variant: string}} BlastLike
 *   `radius` is the final blast radius, with fire-ups and chain growth in it
 * @typedef {{pos: Vec3, out: boolean, ticks: number}} Landing
 *   `out`: it fell into the void. `ticks`: until it lies still, or is gone
 */

/** True when a solid stands on the straight line between two points: the contract's rule on the current boxes. */
export const isShielded = (nav, a, b, solids = nav.occluders) => solids.some((s) => segmentHitsBox(a, b, s.min, s.max));

/** The nearest point of an upright body to a height, as the sim measures blasts. */
const nearestY = (feet, y) => Math.min(feet + PLAYER.height, Math.max(feet, y));

/** Distance from a blast to the nearest point of a body with its feet at `pos`. */
export function bodyDistance(blast, pos) {
  const across = Math.max(0, len2(pos.x - blast.pos.x, pos.z - blast.pos.z) - PLAYER.radius);
  return len2(across, nearestY(pos.y, blast.pos.y) - blast.pos.y);
}

/**
 * The velocity a blast adds to a body with its feet at `pos`, or null out of reach.
 * @param {object} nav
 * @param {BlastLike} blast
 * @param {Vec3} pos
 * @param {object[]} [solids]   only those that could stand in between, to save time
 * @returns {Vec3|null}
 */
export function knockOn(nav, blast, pos, solids = nav.occluders) {
  let speed = knockbackSpeedAt(blast.variant, blast.tier, blast.radius, bodyDistance(blast, pos));
  if (speed === 0) return null;
  const nearest = { x: pos.x, y: nearestY(pos.y, blast.pos.y), z: pos.z };
  if (isShielded(nav, blast.pos, nearest, solids)) speed *= SHOCKWAVE.occludedScale;
  const dir = norm2(pos.x - blast.pos.x, pos.z - blast.pos.z);
  return { x: dir.x * speed, y: Math.max(SHOCKWAVE.playerUpMin, speed * SHOCKWAVE.playerUpScale), z: dir.z * speed };
}

/** True when a body of this size and height cannot be at (x, z) because of a wall. */
export function inWall(walls, x, z, bottom, height, radius) {
  for (const { min, max } of walls) {
    if (x - max.x >= radius || min.x - x >= radius || z - max.z >= radius || min.z - z >= radius) continue;
    if (max.y <= bottom + PLAYER.stepHeight || min.y >= bottom + height) continue;
    if (boxDistanceXZ({ min, max }, x, z) < radius) return true;
  }
  return false;
}

/** The boxes with some part within `reach` metres of (x, z). */
const boxesNear = (boxes, x, z, reach) => boxes.filter((b) => boxDistanceXZ(b, x, z) <= reach);

/**
 * Follows a pushed body until it stands still. It counts as out when it stops within EDGE_MARGIN of the void too.
 * @param {object} nav
 * @param {Vec3} from   its feet
 * @param {Vec3} push   its whole velocity after the push
 * @param {object[]} [walls]   only those it could reach, to save time
 * @returns {Landing}
 */
export function bodyLanding(nav, from, push, walls = nav.walls) {
  const p = { ...from };
  const v = { ...push };
  const dt = STEP_TICKS * DT;
  for (let t = STEP_TICKS; t <= MAX_FLIGHT; t += STEP_TICKS) {
    if (v.x !== 0 && inWall(walls, p.x + v.x * dt, p.z, p.y, PLAYER.height, PLAYER.radius)) v.x = 0;
    if (v.z !== 0 && inWall(walls, p.x, p.z + v.z * dt, p.y, PLAYER.height, PLAYER.radius)) v.z = 0;
    p.x += v.x * dt;
    p.z += v.z * dt;
    v.y -= GRAVITY * dt;
    const ground = nav.groundAt(p.x, p.z, p.y);
    p.y += v.y * dt;
    if (p.y < nav.arena.killY) return { pos: p, out: true, ticks: t };
    if (ground === null || p.y > ground) continue;
    p.y = ground;
    const speed = len2(v.x, v.z);
    if (speed < 1e-6) return { pos: p, out: false, ticks: t };
    // Down. It slides on for v * v / 2a, and the last bit of the way must be there.
    const slide = (speed * speed) / (2 * PLAYER.decel);
    const ux = v.x / speed;
    const uz = v.z / speed;
    const parts = Math.max(1, Math.ceil((slide + EDGE_MARGIN) / 0.25));
    for (let i = 1; i <= parts; i++) {
      const s = ((slide + EDGE_MARGIN) * i) / parts;
      const x = p.x + ux * s;
      const z = p.z + uz * s;
      if (inWall(walls, x, z, p.y, PLAYER.height, PLAYER.radius)) break;
      if (nav.groundAt(x, z, p.y) === null) return { pos: { x, y: p.y, z }, out: true, ticks: t };
    }
    p.x += ux * slide;
    p.z += uz * slide;
    return { pos: p, out: false, ticks: t + Math.ceil((speed / PLAYER.decel) / DT) };
  }
  return { pos: p, out: false, ticks: MAX_FLIGHT };
}

/** Whether a blast throws a body standing at `pos` out of the arena. */
export function isThrownOut(nav, blast, pos) {
  const push = knockOn(nav, blast, pos);
  return push !== null && bodyLanding(nav, pos, push).out;
}

// ---- Bombs in the air ----

const sizeOf = (variant, tier) => (variant === 'mini' ? BOMB_MINI.radius : BOMB.radius[tier - 1]);
const bounceOf = (variant, tier) => (variant === 'mini' ? BOMB_MINI.restitution : BOMB_PHYSICS.restitution[tier - 1]);

/**
 * Turns a bomb round that would go deeper into a body. One that came down on the body may slide out of it, as in the sim:
 * a body never acts as a floor.
 */
function bounceOff({ min, max }, p, v, size, keep) {
  if (!inWall([{ min, max }], p.x + v.x * DT, p.z + v.z * DT, p.y - size, size * 2, size)) return;
  const dx = Math.max(min.x - p.x, p.x - max.x);
  const dz = Math.max(min.z - p.z, p.z - max.z);
  let nx = dx >= dz || dx > 0 ? (p.x * 2 < min.x + max.x ? -1 : 1) : 0;
  let nz = dx < dz || dz > 0 ? (p.z * 2 < min.z + max.z ? -1 : 1) : 0;
  if (dx > 0 && dz > 0) {
    const length = len2(dx, dz);
    nx *= dx / length;
    nz *= dz / length;
  }
  const into = -(v.x * nx + v.z * nz);
  if (into <= 0) return;
  v.x += nx * into * (1 + keep);
  v.z += nz * into * (1 + keep);
}

/**
 * Flies a bomb tick by tick as the sim does, without heads in the way.
 * @param {object} nav
 * @param {{pos: Vec3, vel: Vec3, tier: number, variant: string}} bomb
 * @param {number} ticks   how long to follow it, usually its fuse
 * @param {(pos: Vec3, tick: number) => boolean} [visit]   called for every tick in the air. Return true to stop
 * @returns {Vec3|null} where it is at the end, or null once it has fallen into the void
 */
export function bombFlight(nav, bomb, ticks, visit = null) {
  const size = sizeOf(bomb.variant, bomb.tier);
  const keep = bounceOf(bomb.variant, bomb.tier);
  const p = { ...bomb.pos };
  const v = { ...bomb.vel };
  const { body = null } = nav;
  const walls = body === null ? nav.walls : nav.walls.filter((wall) => wall !== body);
  let flying = true;
  for (let t = 1; t <= ticks; t++) {
    if (flying) v.y -= GRAVITY * DT;
    else {
      const speed = len2(v.x, v.z);
      const left = speed - PLAYER.decel * DT;
      if (left <= 0) return p;
      v.x *= left / speed;
      v.z *= left / speed;
    }
    if (body !== null) bounceOff(body, p, v, size, keep);
    if (v.x !== 0 && inWall(walls, p.x + v.x * DT, p.z, p.y - size, size * 2, size)) v.x *= -keep;
    if (v.z !== 0 && inWall(walls, p.x, p.z + v.z * DT, p.y - size, size * 2, size)) v.z *= -keep;
    p.x += v.x * DT;
    p.z += v.z * DT;
    const ground = nav.groundAt(p.x, p.z, p.y - size);
    if (!flying) {
      if (ground !== null && p.y - size - ground <= PLAYER.stepHeight) { p.y = ground + size; continue; }
      flying = true;
      v.y = 0;
    }
    // The sim cuts a fast tick into parts, and a bounce only takes the rest of its own part. That sets how high it goes.
    const parts = Math.max(1, Math.ceil((len2(len2(v.x, v.z), v.y) * DT) / (SUBSTEP_RADII * size)));
    for (let i = 0; i < parts; i++) {
      p.y += (v.y * DT) / parts;
      if (ground === null || p.y - size > ground || v.y > 0) continue;
      p.y = ground + size;
      v.y = -v.y * keep;
      if (v.y < 1) { v.y = 0; flying = false; }
    }
    if (p.y < nav.arena.killY) return null;
    if (flying && visit !== null && visit(p, t)) return p;
  }
  return p;
}

// ---- Danger at edges ----

/** Metres a push can carry a body at most, from a height above the lowest floor. */
function farthest(speed, height) {
  const up = Math.max(SHOCKWAVE.playerUpMin, speed * SHOCKWAVE.playerUpScale);
  const seconds = (up + Math.sqrt(up * up + 2 * GRAVITY * Math.max(0, height))) / GRAVITY;
  return speed * seconds + (speed * speed) / (2 * PLAYER.decel) + EDGE_MARGIN;
}

/** For each cell, about how far the nearest void is: metres over the grid, by a flood from every rim cell. */
function voidDistances(nav) {
  const away = new Float64Array(nav.count).fill(Infinity);
  const queue = [];
  for (let cell = 0; cell < nav.count; cell++) if (nav.open[cell] && nav.rim[cell]) { away[cell] = 0; queue.push(cell); }
  for (let head = 0; head < queue.length; head++) {
    const cell = queue[head];
    nav.forEachNear(nav.x[cell], nav.z[cell], 0.75, (next) => {
      // A straight step is 0.5 m; a flood by rings never overestimates by more than the diagonal, so allow for it.
      if (away[next] === Infinity) { away[next] = away[cell] + 0.35; queue.push(next); }
    });
  }
  return away;
}

const NO_CELLS = Object.freeze([]);
const wrapped = new WeakMap(); // danger -> the wrapper around it

/**
 * The danger map plus the edges a blast throws people over. It has the same functions as the map it wraps, so all the
 * code that reads danger works with either. One wrapper is shared by all bots of an arena, as the map is.
 * @param {object} nav   from mapsFor
 * @param {object} danger   from mapsFor
 */
export function withEdgeRisk(nav, danger) {
  if (wrapped.has(danger)) return wrapped.get(danger);
  let version = -1;
  let away = null;
  let lowest = 0;
  let highest = 0;
  let known = []; // { x, y, z, radius, tier, variant, cells } per spot, kept while the same blast is on the map
  let shown = []; // the ticks of those spots, in the same order
  const deadly = new Float64Array(nav.count).fill(SAFE); // state ticks
  let marked = []; // the cells in it that are not SAFE
  let tick = 0;

  /** The cells whose bodies this blast throws out. A body may stand a little nearer to the edge than its cell. */
  function cellsThrown(blast) {
    const cells = [];
    const reach = shockwaveRadiusFor(blast.variant, blast.tier, blast.radius) + PLAYER.radius;
    const { x, z } = blast.pos;
    const top = knockbackSpeedAt(blast.variant, blast.tier, blast.radius, 0);
    const solids = boxesNear(nav.occluders, x, z, reach);
    const walls = boxesNear(nav.walls, x, z, reach + farthest(top, highest - lowest) + 1);
    nav.forEachNear(x, z, reach, (cell) => {
      const pos = { x: nav.x[cell], y: nav.y[cell], z: nav.z[cell] };
      const speed = knockbackSpeedAt(blast.variant, blast.tier, blast.radius, bodyDistance(blast, pos));
      if (speed === 0 || away[cell] > farthest(speed, pos.y - lowest)) return;
      if (bodyLanding(nav, pos, knockOn(nav, blast, pos, solids), walls).out) cells.push(cell);
    });
    return cells;
  }

  function refreshGrid() {
    if (version === nav.version) return;
    version = nav.version;
    away = voidDistances(nav);
    lowest = Infinity;
    highest = -Infinity;
    for (let cell = 0; cell < nav.count; cell++) {
      if (!nav.open[cell]) continue;
      if (nav.y[cell] < lowest) lowest = nav.y[cell];
      if (nav.y[cell] > highest) highest = nav.y[cell];
    }
    known = [];
    shown = [];
    for (const cell of marked) deadly[cell] = SAFE;
    marked = [];
  }

  const isSame = (k, b, s) => k !== undefined && k.x === s.x && k.y === s.y && k.z === s.z
    && k.radius === b.radius && k.tier === b.tier && k.variant === b.variant;

  function update(state) {
    danger.update(state);
    refreshGrid();
    tick = state.tick;
    const ticks = [];
    const now = [];
    let changed = false;
    for (const b of danger.blasts()) {
      // A bomb still on its way is only guessed at, and the guess changes all the time. It can wait.
      if (b.spots.length > 1 && b.tick - tick > MOVING_TICKS) continue;
      for (const spot of b.spots) {
        const i = now.length;
        let entry = known[i];
        if (!isSame(entry, b, spot)) {
          changed = true;
          const { radius, tier, variant } = b;
          entry = known.find((k) => isSame(k, b, spot))
            ?? { ...spot, radius, tier, variant, cells: cellsThrown({ pos: spot, radius, tier, variant }) };
        }
        now.push(entry);
        ticks.push(b.tick);
      }
    }
    if (!changed && shown.length === ticks.length && ticks.every((t, i) => t === shown[i])) return api;
    known = now;
    shown = ticks;
    for (const cell of marked) deadly[cell] = SAFE;
    marked = [];
    now.forEach((entry, i) => {
      for (const cell of entry.cells) {
        if (deadly[cell] === SAFE) marked.push(cell);
        if (ticks[i] < deadly[cell]) deadly[cell] = ticks[i];
      }
    });
    return api;
  }

  /** Ticks until a coming blast throws a body on this cell into the void, or SAFE. */
  const thrownAt = (cell) => (deadly[cell] === SAFE || deadly[cell] === undefined ? SAFE : Math.max(0, deadly[cell] - tick));

  const api = {
    ...danger,
    update,
    thrownAt,
    at: (cell) => Math.min(danger.at(cell), thrownAt(cell)),
    trial(bomb) {
      const trial = danger.trial(bomb);
      const { tier = 1, variant = 'standard' } = bomb;
      const cells = new Set(away === null ? NO_CELLS : cellsThrown({ pos: bomb.pos, radius: bomb.radius, tier, variant }));
      return {
        ...trial,
        at: (cell) => Math.min(trial.at(cell), thrownAt(cell), cells.has(cell) ? trial.blastIn : SAFE),
      };
    },
  };
  wrapped.set(danger, api);
  return api;
}

// ---- The last word on every step ----

const BRACE_TICKS = 14; // how long before a blast a bot starts to watch how it moves

/**
 * Remembers since when a bot has known about each blast, so that the brace is no faster than its reaction delay.
 * A bomb that was launched, or that will go off at another time than it seemed, counts as new.
 * @param {number} reaction   ticks
 * @returns {(state: object, blasts: object[]) => object[]} the blasts it has known for long enough
 */
export function createNotice(reaction) {
  let known = new Map(); // id -> { since, tick, x, z }
  return (state, blasts) => {
    const now = new Map();
    const noticed = [];
    for (const b of blasts) {
      const { x, z } = b.spots[0];
      const old = known.get(b.id);
      const same = old !== undefined && Math.abs(old.tick - b.tick) <= 2 && len2(old.x - x, old.z - z) <= 1;
      const since = same ? old.since : state.tick;
      if (!now.has(b.id)) now.set(b.id, { since, tick: b.tick, x, z });
      if (state.tick - since >= reaction) noticed.push(b);
    }
    known = now;
    return noticed;
  };
}

/**
 * A push adds to the speed a body already has. So a bot that runs towards an edge when a blast goes off flies farther
 * than one that stands still, and this looks at that: it finds a stick direction with which the coming blast does not
 * throw it out, and prefers the one it was given.
 * @param {object} nav
 * @param {object[]} blasts   the blasts it knows about, from createNotice
 * @param {object} state
 * @param {object} me   the live PlayerState
 * @param {{x: number, z: number}} stick
 * @param {number} speed   walking speed in m/s
 * @returns {{x: number, z: number}} the same object when it is fine, or when nothing helps
 */
export function brace(nav, blasts, state, me, stick, speed) {
  if (!me.grounded || me.stunTicks > 0) return stick;
  const near = [];
  for (const b of blasts) {
    const ticks = b.tick - state.tick;
    if (ticks > BRACE_TICKS) continue;
    const { radius, tier, variant } = b;
    const reach = shockwaveRadiusFor(variant, tier, radius);
    for (const pos of b.spots) {
      if (bodyDistance({ pos }, me.pos) > reach + 0.5) continue;
      near.push({ pos, radius, tier, variant, ticks: Math.max(1, ticks) });
    }
  }
  if (near.length === 0) return stick;
  const walls = boxesNear(nav.walls, me.pos.x, me.pos.z, 12);

  /** 0 fine, 1 hurt, 2 thrown out. */
  const outcome = (s) => {
    let worst = 0;
    for (const blast of near) {
      const wantX = s.x * speed - me.vel.x;
      const wantZ = s.z * speed - me.vel.z;
      const change = len2(wantX, wantZ);
      const k = Math.min(1, (PLAYER.decel * DT * blast.ticks) / Math.max(change, 1e-9));
      const v = { x: me.vel.x + wantX * k, z: me.vel.z + wantZ * k };
      const seconds = blast.ticks * DT;
      const pos = { ...me.pos };
      pos.x += ((me.vel.x + v.x) / 2) * seconds;
      pos.z += ((me.vel.z + v.z) / 2) * seconds;
      if (inWall(walls, pos.x, pos.z, pos.y, PLAYER.height, PLAYER.radius)) { pos.x = me.pos.x; pos.z = me.pos.z; }
      if (nav.groundAt(pos.x, pos.z, pos.y) === null) return 2;
      const push = knockOn(nav, blast, pos);
      if (push === null) continue;
      if (bodyLanding(nav, pos, { x: v.x + push.x, y: push.y, z: v.z + push.z }, walls).out) return 2;
      if (bodyDistance(blast, pos) <= blast.radius) worst = 1;
    }
    return worst;
  };

  let best = stick;
  let least = outcome(stick);
  if (least < 2) return stick;
  const options = [{ x: 0, z: 0 }];
  for (let d = 0; d < 8; d++) options.push(rotate2({ x: 1, z: 0 }, d / 8));
  for (const s of options) {
    const now = outcome(s);
    if (now < least) { least = now; best = s; }
  }
  return best;
}

/** Slower first, then turning away, then stopping hard. Turns are in turns: 0.125 is 45 degrees. */
const TRIES = Object.freeze([
  [0, 1], [0, 0.5], [0.0625, 1], [-0.0625, 1], [0.125, 1], [-0.125, 1], [0.1875, 1], [-0.1875, 1],
  [0.25, 1], [-0.25, 1], [0.375, 1], [-0.375, 1], [0.5, 1],
]);

/** What the floor or the wind adds to a standing body here, in m/s. */
function driftAt(arena, tick, pos) {
  let x = 0;
  let z = 0;
  for (const h of arena.hazards) {
    if (h.kind !== 'gust' && h.kind !== 'tide' && h.kind !== 'conveyor') continue;
    if (h.periodTicks !== 0 && tick % h.periodTicks >= h.activeTicks) continue;
    if (['x', 'y', 'z'].some((k) => pos[k] < h.min[k] || pos[k] > h.max[k])) continue;
    const dir = norm2(h.dir.x, h.dir.z);
    x += dir.x * h.power;
    z += dir.z * h.power;
  }
  return { x, z };
}

/**
 * Changes a stick direction that would take the body over an edge before it could stop. The path finder only looks at
 * cells; this looks at where the body really is and how fast it moves. A drop onto a lower floor is allowed.
 * @param {object} nav
 * @param {object} state
 * @param {object} me   the live PlayerState
 * @param {{x: number, z: number}} stick
 * @param {number} speed   walking speed in m/s
 * @returns {{x: number, z: number}} the same object when it is fine
 */
export function keepFooting(nav, state, me, stick, speed) {
  if (!me.grounded || nav.groundAt(me.pos.x, me.pos.z, me.pos.y) === null) return stick;
  const drift = driftAt(nav.arena, state.tick, me.pos);
  const gain = PLAYER.accel * DT * STEP_TICKS;

  /** Two ticks on this stick, then letting go. */
  const holds = (sx, sz) => {
    let vx = me.vel.x;
    let vz = me.vel.z;
    const wantX = sx * speed - vx;
    const wantZ = sz * speed - vz;
    const change = len2(wantX, wantZ);
    const k = change > gain ? gain / change : 1;
    vx += wantX * k;
    vz += wantZ * k;
    const v = len2(vx, vz);
    const brake = v / (2 * PLAYER.decel);
    const ahead = STEP_TICKS * DT + brake;
    const x = vx * ahead + drift.x * STEP_TICKS * 2 * DT;
    const z = vz * ahead + drift.z * STEP_TICKS * 2 * DT;
    return nav.groundAt(me.pos.x + x, me.pos.z + z, me.pos.y) !== null
      && nav.groundAt(me.pos.x + x / 2, me.pos.z + z / 2, me.pos.y) !== null;
  };

  if (holds(stick.x, stick.z)) return stick;
  const heading = len2(stick.x, stick.z) > 1e-6 ? stick : norm2(-me.vel.x - drift.x, -me.vel.z - drift.z);
  for (const [turn, length] of TRIES) {
    const s = rotate2(heading, turn);
    if (holds(s.x * length, s.z * length)) return { x: s.x * length, z: s.z * length };
  }
  return norm2(-me.vel.x - drift.x, -me.vel.z - drift.z);
}
