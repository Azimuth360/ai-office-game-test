// B1 choice order: survive, ring, pickups, attack, crates, roam.
import { BOMB, BOMB_MINI, BUTTON, PLAYER } from '../contracts/constants.js';
import { CHARACTER_REGISTRY } from '../contracts/characters.js';
import { blastRadiusFor } from '../contracts/battle-rules.js';
import { len2 } from '../contracts/dmath.js';
import { rngNext } from '../contracts/types.js';
import { SAFE } from './danger.js';
import { LINK } from './nav.js';
import { findEscape, findPath, speedOf } from './search.js';

export const APPROACH_RADIUS = 1.25;
export const CRATE_RADIUS = 1.3;

const distXZ = (ax, az, bx, bz) => len2(ax - bx, az - bz);

/**
 * Whether a cell is an approach spot for a target at `pos`.
 * @param {object} nav
 * @param {number} cell
 * @param {{x:number,y:number,z:number}} pos
 * @param {number} radius
 * @param {number} vertical
 * @returns {boolean}
 */
function nearTarget(nav, cell, pos, radius, vertical) {
  if (Math.abs(nav.y[cell] - pos.y) > vertical) return false;
  return distXZ(nav.x[cell], nav.z[cell], pos.x, pos.z) <= radius;
}

/**
 * Decides the frame for one acting think.
 * @param {object} ctx
 * @returns {{moveX:number, moveZ:number, held:number, pressed:number}}
 */
export function decide(ctx) {
  const { nav, danger, view, ws, state, me, start, speed, rngHolder } = ctx;
  if (start < 0) return idleFrame();

  // 1. Survive.
  if (view.at(start) !== SAFE) {
    const escape = findEscape(ws, nav, view, start, speed, 0);
    if (escape !== null) return moveFrame(ctx, escape.path, false);
    return idleFrame();
  }

  // 2. Get inside the ring in time.
  const ring = state.ring;
  if (ring && ring.phase !== 'idle') {
    const ringTicks = danger.ringAt(start);
    if (ringTicks !== SAFE) {
      const goal = (cell) => danger.ringAt(cell) === SAFE;
      let route = findPath(ws, nav, view, start, speed, { goal, mode: 'time' });
      if (route === null && ringTicks === 0) {
        route = findPath(ws, nav, view, start, speed, { goal, mode: 'time', ignoreDeadly: true });
      }
      if (route !== null && route.path.length > 1) return moveFrame(ctx, route.path, false);
    }
  }

  // 3. Grab a near pickup.
  const pickups = state.pickups || [];
  if (pickups.length > 0) {
    const targets = new Map();
    const list = [];
    for (const pickup of pickups) {
      const cell = nav.cellAt(pickup.pos);
      if (cell >= 0 && nav.open[cell]) {
        const existing = targets.get(cell);
        if (existing === undefined || pickup.id < existing.id) targets.set(cell, pickup);
        list.push(pickup);
      }
    }
    if (targets.size > 0) {
      const goal = (cell) => targets.has(cell);
      const heuristic = (cell) => {
        let best = Infinity;
        for (const p of list) {
          const d = distXZ(nav.x[cell], nav.z[cell], p.pos.x, p.pos.z);
          if (d < best) best = d;
        }
        return best;
      };
      const route = findPath(ws, nav, view, start, speed, {
        goal, mode: 'cost', heuristic,
      });
      if (route !== null) return moveFrame(ctx, route.path, false);
    }
  }

  // 4. Attack an opponent, never a teammate.
  const opponents = [];
  for (const other of state.players || []) {
    if (!other || other.id === me.id || !other.active || !other.alive || other.hearts <= 0) continue;
    if (other.team === me.team) continue;
    opponents.push(other);
  }
  if (opponents.length > 0) {
    const goal = (cell) => {
      for (const other of opponents) {
        if (nearTarget(nav, cell, other.pos, APPROACH_RADIUS, 0.85)) return true;
      }
      return false;
    };
    const heuristic = (cell) => {
      let best = Infinity;
      for (const other of opponents) {
        const d = distXZ(nav.x[cell], nav.z[cell], other.pos.x, other.pos.z) - APPROACH_RADIUS;
        if (d < best) best = d;
      }
      return best > 0 ? best : 0;
    };
    const route = findPath(ws, nav, view, start, speed, {
      goal, mode: 'cost', heuristic,
    });
    if (route !== null) {
      if (route.path.length > 1) return moveFrame(ctx, route.path, false);
      if (tryPlace(ctx)) return moveFrame(ctx, route.path, true);
    }
  }

  // 5. Break a crate.
  const crates = [];
  for (const crate of state.crates || []) {
    if (crate && crate.alive && crate.hp > 0) crates.push(crate);
  }
  if (crates.length > 0) {
    const goal = (cell) => {
      for (const crate of crates) {
        if (nearTarget(nav, cell, crate.pos, CRATE_RADIUS, 1.15)) return true;
      }
      return false;
    };
    const heuristic = (cell) => {
      let best = Infinity;
      for (const crate of crates) {
        const d = distXZ(nav.x[cell], nav.z[cell], crate.pos.x, crate.pos.z) - CRATE_RADIUS;
        if (d < best) best = d;
      }
      return best > 0 ? best : 0;
    };
    const route = findPath(ws, nav, view, start, speed, {
      goal, mode: 'cost', heuristic,
    });
    if (route !== null) {
      if (route.path.length > 1) return moveFrame(ctx, route.path, false);
      if (tryPlace(ctx)) return moveFrame(ctx, route.path, true);
    }
  }

  // 6. Roam to a seeded random walkable cell.
  for (let attempt = 0; attempt < 4; attempt++) {
    let target = -1;
    for (let tries = 0; tries < 12; tries++) {
      const pick = Math.floor(rngNext(rngHolder) * nav.count);
      if (pick !== start && nav.open[pick]) { target = pick; break; }
    }
    if (target < 0) break;
    const goal = (cell) => cell === target;
    const heuristic = (cell) => distXZ(nav.x[cell], nav.z[cell], nav.x[target], nav.z[target]);
    const route = findPath(ws, nav, view, start, speed, {
      goal, mode: 'cost', heuristic,
    });
    if (route !== null && route.path.length > 1) return moveFrame(ctx, route.path, false);
  }
  return idleFrame();
}

/**
 * Attempts to place a bomb when the bot is at a target, only if a trial finds a safe escape.
 * @param {object} ctx
 * @returns {boolean}
 */
export function tryPlace(ctx) {
  const { nav, danger, ws, state, me, start, speed } = ctx;
  if (me.carryingId !== null && me.carryingId !== undefined) return false;
  const limit = Math.min(PLAYER.maxBombs, me.stats?.bombs ?? PLAYER.startBombs);
  let owned = 0;
  for (const bomb of state.bombs || []) if (bomb.ownerId === me.id) owned += 1;
  if (owned >= limit) return false;
  const tier = me.overchargeTicks > 0 ? 2 : 1;
  const variant = 'standard';
  const radius = blastRadiusFor({
    variant, tier, fireUps: Math.min(me.stats?.fire ?? 0, PLAYER.maxFireUps),
  });
  const centre = { x: me.pos.x, y: me.pos.y + BOMB.radius[tier - 1], z: me.pos.z };
  const trial = danger.trial({ pos: centre, radius, tier, variant });
  const goal = (cell) => trial.at(cell) === SAFE;
  const route = findPath(ws, nav, trial, start, speed, {
    goal, mode: 'time', startTime: 0,
  });
  return route !== null;
}

function moveFrame(ctx, path, place) {
  const { nav, state, me, start } = ctx;
  const next = path.length > 1 ? path[1] : path[0];
  if (next === undefined) return place ? pressFrame() : idleFrame();
  const button = place ? BUTTON.BOMB : 0;
  const steer = chooseDirection(nav, state, me, start, next);
  if (steer === null) return place ? pressFrame() : idleFrame();
  return { moveX: steer.x, moveZ: steer.z, held: button, pressed: button };
}

/** True when a short step along (dx, dz) would push the body deeper into a resting bomb. */
function stepBlocked(state, me, dx, dz) {
  const feet = me.pos.y;
  const step = 0.12;
  const nx = me.pos.x + dx * step;
  const nz = me.pos.z + dz * step;
  for (const bomb of state.bombs || []) {
    if (bomb.phase !== 'resting' && bomb.phase !== 'sliding') continue;
    const radius = bomb.variant === 'mini' ? BOMB_MINI.radius : BOMB.radius[bomb.tier - 1];
    if (bomb.pos.y + radius <= feet + PLAYER.stepHeight || bomb.pos.y - radius >= feet + PLAYER.height) continue;
    const cur = distXZ(me.pos.x, me.pos.z, bomb.pos.x, bomb.pos.z);
    const nextD = distXZ(nx, nz, bomb.pos.x, bomb.pos.z);
    const touching = radius + PLAYER.radius - 1e-4;
    if (nextD < touching && nextD < cur - 1e-6) return true;
  }
  return false;
}

function nearestBombClearance(state, me, x, z) {
  let best = Infinity;
  for (const bomb of state.bombs || []) {
    if (bomb.phase !== 'resting' && bomb.phase !== 'sliding') continue;
    const radius = bomb.variant === 'mini' ? BOMB_MINI.radius : BOMB.radius[bomb.tier - 1];
    if (bomb.pos.y + radius <= me.pos.y + PLAYER.stepHeight
      || bomb.pos.y - radius >= me.pos.y + PLAYER.height) continue;
    const d = distXZ(x, z, bomb.pos.x, bomb.pos.z) - radius - PLAYER.radius;
    if (d < best) best = d;
  }
  return best;
}

function chooseDirection(nav, state, me, start, target) {
  let dx = nav.x[target] - me.pos.x;
  let dz = nav.z[target] - me.pos.z;
  const d = len2(dx, dz);
  if (d < 1e-6) return null;
  dx /= d;
  dz /= d;
  if (!stepBlocked(state, me, dx, dz)) return { x: dx, z: dz };

  // Slide around resting bombs: try perpendicular and blended headings, preferring progress.
  const step = 0.12;
  const candidates = [];
  const add = (ax, az) => {
    const l = len2(ax, az);
    if (l < 1e-6) return;
    candidates.push([ax / l, az / l]);
  };
  const pr = [dz, -dx];
  const pl = [-dz, dx];
  add(pr[0], pr[1]);
  add(pl[0], pl[1]);
  add(dx + pr[0] * 0.5, dz + pr[1] * 0.5);
  add(dx + pl[0] * 0.5, dz + pl[1] * 0.5);
  add(pr[0] + dx * 0.5, pr[1] + dz * 0.5);
  add(pl[0] + dx * 0.5, pl[1] + dz * 0.5);
  add(dx * 0.4 + pr[0], dz * 0.4 + pr[1]);
  add(dx * 0.4 + pl[0], dz * 0.4 + pl[1]);
  let best = null;
  let bestProgress = -Infinity;
  let bestClear = -Infinity;
  for (const [ax, az] of candidates) {
    if (stepBlocked(state, me, ax, az)) continue;
    const progress = ax * dx + az * dz;
    const px = me.pos.x + ax * step;
    const pz = me.pos.z + az * step;
    const clear = nearestBombClearance(state, me, px, pz);
    if (progress > bestProgress + 1e-9
      || (Math.abs(progress - bestProgress) <= 1e-9 && clear > bestClear + 1e-9)) {
      bestProgress = progress;
      bestClear = clear;
      best = { x: ax, z: az };
    }
  }
  if (best !== null) return best;

  if (start < 0) return null;
  let cell = -1;
  let score = Infinity;
  for (let dir = 0; dir < 8; dir++) {
    const slot = start * 8 + dir;
    const next = nav.to[slot];
    if (next < 0 || nav.kind[slot] === LINK.RISKY_DROP) continue;
    let ax = nav.x[next] - me.pos.x;
    let az = nav.z[next] - me.pos.z;
    const ad = len2(ax, az);
    if (ad < 1e-6) continue;
    ax /= ad;
    az /= ad;
    if (stepBlocked(state, me, ax, az)) continue;
    const s = distXZ(nav.x[next], nav.z[next], nav.x[target], nav.z[target]);
    if (s < score || (s === score && (cell < 0 || next < cell))) {
      score = s;
      cell = next;
    }
  }
  if (cell >= 0) {
    let ax = nav.x[cell] - me.pos.x;
    let az = nav.z[cell] - me.pos.z;
    const ad = len2(ax, az);
    return ad < 1e-6 ? null : { x: ax / ad, z: az / ad };
  }
  return null;
}

function pressFrame() {
  return { moveX: 0, moveZ: 0, held: BUTTON.BOMB, pressed: BUTTON.BOMB };
}

function idleFrame() {
  return { moveX: 0, moveZ: 0, held: 0, pressed: 0 };
}

/**
 * Speed used for all planning this think.
 * @param {object} me
 * @param {object} state
 * @returns {number}
 */
export function botSpeed(me, state) {
  const character = CHARACTER_REGISTRY[me.charId];
  const move = character && character.stats ? character.stats.move : 1;
  return speedOf(me, state, move);
}
