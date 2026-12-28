// B1 choice order: survive, ring, pickups, attack, crates, roam.
import { BOMB, BOMB_MINI, BOSS, BUTTON, PLAYER } from '../contracts/constants.js';
import { CHARACTER_REGISTRY } from '../contracts/characters.js';
import { blastRadiusFor } from '../contracts/battle-rules.js';
import { len2 } from '../contracts/dmath.js';
import { rngNext } from '../contracts/types.js';
import { SAFE } from './danger.js';
import { bossChoose, bossCooking, bossHasWork } from './boss/goal.js';
import { inWall } from './launch.js';
import { pickupReach } from './personality.js';
import { LINK } from './nav.js';
import { findEscape, findPath, speedOf } from './search.js';
import { isJolted, scoreBlast } from './tactics.js';

export const APPROACH_RADIUS = 1.25;
export const CRATE_RADIUS = 1.3;
const BOSS_KEEP_OUT = 3.85; // metres: his slam and the radius of a player
const ROUTE_TICKS = 8; // how long a way is followed before it looks again
const ROAM_TICKS = 180; // longest time on the way to one random cell
const LEAVE_TICKS = 45; // a bot is well away from the bomb it placed after this long
const HOLD_TICKS = 150; // longest wait outside a danger zone
const THINK_TICKS = 2; // a bot decides every second tick
const FETCH_TICKS = 480; // longest walk after one power-up while a boss stands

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
  const { tactics } = ctx;
  const bossState = state.boss;
  const bossMode = Boolean(bossState && bossState.phase !== 'down');
  const bossApi = {
    press: (button) => ({ moveX: 0, moveZ: 0, held: button, pressed: button }),
    idle: idleFrame,
    moveFrame: (c, path, place) => moveFrame(c, path, place),
  };

  // 0. A bomb in the hands, or one it is about to pick up, comes before everything: it must not be forgotten.
  if (!bossMode) {
    const handled = tactics.carrying(ctx, walk) ?? tactics.cooking(ctx);
    if (handled !== null) return handled;
  } else {
    const cooking = bossCooking(ctx, bossApi);
    if (cooking !== null) return cooking;
  }

  // 1. Survive.
  if (view.at(start) !== SAFE) {
    const escape = findEscape(ws, nav, view, start, speed, 0);
    if (escape !== null) return moveFrame(ctx, escape.path, false);
    return idleFrame();
  }

  // A way it found a moment ago is still good. Searching costs more than everything else a bot does.
  const { memory } = ctx;
  if (!bossMode && memory.route !== null) {
    const i = state.tick < memory.routeUntil && memory.routeVersion === nav.version ? memory.route.indexOf(start) : -1;
    if (i >= 0 && i < memory.route.length - 1 && view.canStep(start, memory.route[i + 1])) {
      return walk(ctx, memory.route.slice(i));
    }
    memory.route = null;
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

  // Boss goal: the open window and any bomb this bot is already handling come before pickups.
  if (bossMode && (bossState.phase === 'exposed' || bossState.phase === 'telegraph'
    || bossState.phase === 'attack' || bossHasWork(ctx))) {
    const frame = bossChoose(ctx, bossApi);
    if (frame !== null) return frame;
  }

  // 3. Grab a near pickup.
  const pickups = state.pickups || [];
  if (pickups.length > 0) {
    const targets = new Map();
    const list = [];
    for (const pickup of pickups) {
      // What lies at the boss's feet is not worth a slam.
      if (bossMode && distXZ(pickup.pos.x, pickup.pos.z, bossState.pos.x, bossState.pos.z) < BOSS_KEEP_OUT) continue;
      // One that he frees and covers again and again would have a lone bot turn round for ever: it gives that one up.
      if (bossMode && (memory.fetched.get(pickup.id) ?? 0) > FETCH_TICKS) continue;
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
        goal, mode: 'cost', heuristic, maxCost: pickupReach(ctx.weights),
      });
      if (route !== null) {
        if (bossMode) {
          const { id } = targets.get(route.path[route.path.length - 1]);
          memory.fetched.set(id, (memory.fetched.get(id) ?? 0) + THINK_TICKS);
        }
        return walk(ctx, route.path);
      }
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
    const planned = tactics.choose(ctx, walk, tryPlace);
    if (planned !== null) return planned;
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
      if (route.path.length > 1) return walk(ctx, route.path);
      if (tryPlace(ctx)) return moveFrame(ctx, route.path, true);
    }
  }

  // Boss goal while the boss is closed and the bot is not handling a bomb: after pickups.
  if (bossMode) {
    const frame = bossChoose(ctx, bossApi);
    if (frame !== null) return frame;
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
      if (route.path.length > 1) return walk(ctx, route.path);
      if (tryPlace(ctx)) return moveFrame(ctx, route.path, true);
    }
  }

  // 6. Roam to a seeded random walkable cell, and stay with it until it is there or the way is closed.
  for (let attempt = 0; attempt < 4; attempt++) {
    const keep = attempt === 0 && state.tick < memory.roamUntil && memory.roam !== start && nav.open[memory.roam];
    let target = keep ? memory.roam : -1;
    for (let tries = 0; target < 0 && tries < 12; tries++) {
      const pick = Math.floor(rngNext(rngHolder) * nav.count);
      if (pick !== start && nav.open[pick]) { target = pick; break; }
    }
    if (target < 0) break;
    const goal = (cell) => cell === target;
    const heuristic = (cell) => distXZ(nav.x[cell], nav.z[cell], nav.x[target], nav.z[target]);
    const route = findPath(ws, nav, view, start, speed, {
      goal, mode: 'cost', heuristic,
    });
    if (route === null || route.path.length < 2) { memory.roamUntil = 0; continue; }
    if (!keep) { memory.roam = target; memory.roamUntil = state.tick + ROAM_TICKS; }
    return walk(ctx, route.path);
  }
  return idleFrame();
}

/**
 * Whether to place a bomb here: only if a trial finds a safe way out and it would not hit a teammate.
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
  // Two bombs on one spot do no more than one, and are twice as hard to get away from.
  const isHere = (p) => len2(distXZ(p.x, p.z, me.pos.x, me.pos.z), p.y - me.pos.y) < 1;
  if (state.bombs.some((b) => b.phase === 'resting' && isHere(b.pos))) return false;
  const tier = me.overchargeTicks > 0 ? 2 : 1;
  const variant = 'standard';
  const radius = blastRadiusFor({
    variant, tier, fireUps: Math.min(me.stats?.fire ?? 0, PLAYER.maxFireUps),
  });
  const centre = { x: me.pos.x, y: me.pos.y + BOMB.radius[tier - 1], z: me.pos.z };
  // Easy bots do not know that a blast next door throws a fresh bomb back at them.
  if (ctx.tactics?.limits.bonks && isJolted(danger, centre, state.tick + LEAVE_TICKS)) return false;
  const others = { ...state, players: state.players.filter((p) => p.id !== me.id) };
  const plan = { pos: centre, radius, tier, variant, ticks: BOMB.fuseTicks };
  if (scoreBlast({ nav, state: others, me, weights: ctx.weights }, plan).friends.length > 0) return false;
  const trial = danger.trial({ pos: centre, radius, tier, variant });
  const goal = (cell) => trial.at(cell) === SAFE;
  const route = findPath(ws, nav, trial, start, speed, {
    goal, mode: 'time', startTime: 0,
  });
  return route !== null;
}

/**
 * Walks along a path that is not an escape. It waits outside a cell that is about to explode: with one foot in, it
 * would turn round to survive, then try again, several times a second. It does not wait forever, because some hazards
 * never stop.
 */
function walk(ctx, path) {
  const { nav, view, start, state, memory } = ctx;
  if (path.length > 1 && view.at(path[1]) !== SAFE && view.at(start) === SAFE) {
    if (state.tick - memory.waitedAt > HOLD_TICKS) memory.waitSince = state.tick;
    memory.waitedAt = state.tick;
    if (state.tick - memory.waitSince < HOLD_TICKS) return idleFrame();
  }
  if (memory.route === null) {
    memory.route = path;
    memory.routeUntil = state.tick + ROUTE_TICKS;
    memory.routeVersion = nav.version; // a deck that falls makes a new grid
  }
  return moveFrame(ctx, path, false);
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
  const boss = state.boss;
  if (boss && boss.phase !== 'down') {
    const feet = me.pos.y;
    if (feet + PLAYER.height > boss.pos.y && feet < boss.pos.y + BOSS.height) {
      const step = 0.12;
      const nx = me.pos.x + dx * step;
      const nz = me.pos.z + dz * step;
      const cur = distXZ(me.pos.x, me.pos.z, boss.pos.x, boss.pos.z);
      const nextD = distXZ(nx, nz, boss.pos.x, boss.pos.z);
      const touching = BOSS.radius + PLAYER.radius + 0.04;
      if (nextD < touching && nextD < cur - 1e-6) return true;
    }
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
    const [x, z] = [me.pos.x + ax * step, me.pos.z + az * step];
    if (inWall(nav.walls, x, z, me.pos.y, PLAYER.height, PLAYER.radius - 0.01)) continue;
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
  // Quick characters plan at normal speed, so that an escape never depends on a bonus the rules may have turned off.
  const move = Math.min(1, character && character.stats ? character.stats.move : 1);
  return speedOf(me, state, move);
}
