// Boss objective for crew bots: expose the boss, then hit it while open.
// Pure reads of the state; all bookkeeping lives in the bot's own memory object.
import {
  BOMB, BOMB_MINI, BOSS, BUTTON, PLAYER,
} from '../../contracts/constants.js';
import { len2, norm2, rotate2 } from '../../contracts/dmath.js';
import { isOccluded, rngNext } from '../../contracts/types.js';
import { statsFor } from '../../contracts/battle-rules.js';
import { REMOTE_TICKS, SAFE } from '../danger.js';
import { difficultyFor } from '../difficulty.js';
import { LINK } from '../nav.js';
import { bombFlight, inWall, isThrownOut } from '../launch.js';
import { findEscape, findPath } from '../search.js';
import { navWithBoss } from './danger.js';
import { ATTACK_TIMINGS, BOSS_ATTACK_HEIGHT, BOSS_RULES } from './table.js';

const COOK_FUSE = 55;
const GRAB_TICKS = 10; // a bomb that was not picked up in this time has been pushed out of reach
const SPOT_WALK = 5; // metres a bot walks at most to a place from which its throw pays
const SPOT_TRIES = 14;
const SPOT_TICKS = 24;
const FIRST_WAIT = 150; // ticks before a bot sets its first bomb, at most
const FULL_CREW = 4;
const BREATHER_SPREAD = 0.5; // a pause is up to this part longer or shorter
const BREATHER_SCALE = Object.freeze({ easy: 2, normal: 1, hard: 0.5 });
const OUT = -5; // the room that is left when a blast throws somebody off the arena
const EDGE_ROOM = 1.5; // metres from the void a bot likes to keep while bombs burn
const BESIDE = 2.6; // metres from the boss's middle at which a bomb set down reaches him
const MINI_WALK = 40; // ticks it may take to get there
const THROW_MIN = 4.4;
const THROW_MAX = 11;
const LAST_CHANCE = 36; // a bomb that burns in the hands has to go this many ticks before it is over
const DUMP_WAYS = 16;
const CARRY_PATIENCE = 900; // ticks a bot looks for a good throw. Then it takes the best there is, and starts afresh.
const TEAM_RADIUS = BOMB.blastRadius[1] + 0.8;
const ROUTE_TICKS = 30;
const ROUTE_COST = 80;
const BOSS_CELL_MARGIN = 0.08;
const BLAST_MARGIN = 0.3; // how far inside a blast the boss must be for a throw to count
const NOTICE_SHARE = 0.5; // he warns in a known rhythm: a bot notices that in this part of its reaction delay
const LEDGE_COST = 1.5; // metres a bot walks further rather than stop at a ledge
const DODGE_TURNS = Object.freeze([0, 1 / 16, -1 / 16, 1 / 8, -1 / 8, 3 / 16, -3 / 16]); // off the straight way out
const DODGE_STEP = 0.15;
const DODGE_SPARE = 0.12; // metres past the edge of the attack
const MATE_ESCAPE_SHARE = 0.25;
const TENDING = 1.2; // metres between a crewmate and the bomb it is waiting for
const ESCAPE_SHARE = 0.4; // the part of the fuse a thrower can count on for walking away

const WALK_CACHE = new WeakMap();

/** True when a cell can be walked into from another cell, not only dropped onto. */
function hasWalkAccess(nav, cell) {
  let entry = WALK_CACHE.get(nav);
  if (!entry || entry.version !== nav.version) {
    const has = new Uint8Array(nav.count);
    for (let a = 0; a < nav.count; a++) {
      if (!nav.open[a]) continue;
      for (let d = 0; d < 8; d++) {
        const slot = a * 8 + d;
        const b = nav.to[slot];
        if (b >= 0 && nav.kind[slot] === LINK.WALK) has[b] = 1;
      }
    }
    entry = { version: nav.version, has };
    WALK_CACHE.set(nav, entry);
  }
  return entry.has[cell] === 1;
}

const RIM_CACHE = new WeakMap();

/** Rough metres from each cell to the nearest rim, cached per nav version. */
function rimAwayMap(nav) {
  let entry = RIM_CACHE.get(nav);
  if (entry && entry.version === nav.version) return entry.away;
  const away = new Float32Array(nav.count).fill(Infinity);
  const queue = [];
  for (let cell = 0; cell < nav.count; cell++) {
    if (nav.open[cell] && nav.rim[cell]) {
      away[cell] = 0;
      queue.push(cell);
    }
  }
  for (let head = 0; head < queue.length; head++) {
    const cell = queue[head];
    nav.forEachNear(nav.x[cell], nav.z[cell], 0.75, (next) => {
      if (away[next] !== Infinity) return;
      away[next] = away[cell] + 0.35;
      queue.push(next);
    });
  }
  entry = { version: nav.version, away };
  RIM_CACHE.set(nav, entry);
  return away;
}

const isHot = (state) => state.mutators.some((m) => m.id === 'hotPotato');
const isStanding = (p) => Boolean(p && p.active && p.alive && p.hearts > 0);
const distXZ = (a, b) => len2(a.x - b.x, a.z - b.z);
const bombRadiusOf = (bomb) => (bomb.variant === 'mini' ? 0.21 : BOMB.radius[bomb.tier - 1]);

/** True while the boss attacks, from the moment a bot of this difficulty has noticed the warning. */
function seesAttack({ difficulty }, boss) {
  if (boss.phase === 'attack') return true;
  return boss.phase === 'telegraph' && boss.phaseTicks >= difficultyFor(difficulty).reaction * NOTICE_SHARE;
}

/** Metres to walk in a direction until a body is out of a disc, more at a ledge, or null when something is in the way. */
function clearWayOut(ctx, dir, centre, reach) {
  const { me, nav, state, view } = ctx;
  const { boss } = state;
  let { y } = me.pos;
  for (let gone = DODGE_STEP; gone <= 2 * reach; gone += DODGE_STEP) {
    const x = me.pos.x + dir.x * gone;
    const z = me.pos.z + dir.z * gone;
    const ground = nav.groundAt(x, z, y);
    if (ground === null || y - ground > PLAYER.stepHeight) return null;
    y = ground;
    if (inWall(nav.walls, x, z, y, PLAYER.height, PLAYER.radius)) return null;
    const near = len2(x - boss.pos.x, z - boss.pos.z);
    if (near < BOSS.radius + PLAYER.radius && near < distXZ(me.pos, boss.pos)) return null;
    if (len2(x - centre.x, z - centre.z) > reach) {
      if (view.at(nav.cellAt({ x, y, z })) !== SAFE) return null;
      return gone + (nav.groundAt(x + dir.x, z + dir.z, y) === null ? LEDGE_COST : 0);
    }
  }
  return null;
}

/**
 * Walks out of a boss attack by the shortest straight way, as a person does. A path over the grid takes a few ticks
 * more, and wax leaves none to spare. Null when the bot stands outside, or when no straight way is clear.
 */
function dodge(ctx) {
  const { me, state: { boss } } = ctx;
  if (!seesAttack(ctx, boss)) return null;
  const timing = ATTACK_TIMINGS[boss.attack];
  const centre = boss.attack === 'waxSpit' ? boss.targetPos : boss.pos;
  if (!timing || !centre || Math.abs(me.pos.y - centre.y) > BOSS_ATTACK_HEIGHT) return null;
  const reach = timing.radius + PLAYER.radius + DODGE_SPARE;
  if (distXZ(me.pos, centre) > reach) return null;
  const out = norm2(me.pos.x - centre.x, me.pos.z - centre.z);
  let best = null;
  let bestWay = Infinity;
  for (const turns of DODGE_TURNS) {
    const dir = rotate2(out, turns);
    const way = clearWayOut(ctx, dir, centre, reach);
    if (way !== null && way < bestWay - 1e-9) { best = dir; bestWay = way; }
  }
  return best === null ? null : { moveX: best.x, moveZ: best.z, held: 0, pressed: 0 };
}

/** Lazily creates the per-bot boss-goal scratch memory. */
function ensureMemory(ctx) {
  const memory = ctx.memory;
  if (!memory.boss || typeof memory.boss !== 'object') {
    memory.boss = {
      route: null,
      routeUntil: 0,
      routeTarget: -1,
      routeVersion: -1,
      discard: [],
      sideTurns: rngNext(ctx.rngHolder),
      // Not all at once, and not the same way in every fight.
      restUntil: ctx.state.tick + Math.floor(rngNext(ctx.rngHolder) * FIRST_WAIT),
      spot: -1,
      spotUntil: 0,
      heldId: -1,
      heldSince: 0,
      phaseSeen: null,
      ringCell: -1,
      ringKey: '',
      ringUntil: 0,
      ringBossX: 0,
      ringBossZ: 0,
    };
  }
  return memory.boss;
}

/** Drops discard records for bombs that no longer exist. */
function tidyDiscard(state, mem) {
  if (mem.discard.length === 0) return;
  const ids = new Set(state.bombs.map((b) => b.id));
  mem.discard = mem.discard.filter((id) => ids.has(id));
}

/** All live bombs owned by this bot. */
function ownBombs(state, id) {
  return state.bombs.filter((bomb) => bomb.ownerId === id);
}

/** Adds a bomb id to the ignored set because the bot threw it and wants it to explode. */
function markDiscard(mem, id) {
  if (!mem.discard.includes(id)) mem.discard.push(id);
}

/** True when this bot is carrying a bomb or still owns a live one. */
export function bossHasWork(ctx) {
  const { state, me } = ctx;
  if (me.carryingId !== null && me.carryingId !== undefined) return true;
  return ownBombs(state, me.id).length > 0;
}

/** The bomb this bot placed under itself and is tending until it can grab it. */
function restingNear(ctx, mem) {
  const { state, me } = ctx;
  for (const bomb of state.bombs) {
    if (bomb.ownerId !== me.id || bomb.phase !== 'resting' || bomb.variant !== 'standard') continue;
    if (mem.discard.includes(bomb.id)) continue;
    const radius = bombRadiusOf(bomb);
    const cx = me.pos.x;
    const cy = me.pos.y + PLAYER.height / 2;
    const cz = me.pos.z;
    const d = len2(len2(bomb.pos.x - cx, bomb.pos.z - cz), bomb.pos.y - cy);
    if (d <= PLAYER.grabReach + radius + 0.06) return bomb;
  }
  return null;
}

/**
 * Called before the survival step: a bot cooking its own bomb must stay over it to grab
 * it before it goes off, unless some other danger arrives sooner.
 * @returns {object|null} a frame, or null when the normal decision order should run
 */
export function bossCooking(ctx, api) {
  const { state, me } = ctx;
  const boss = state.boss;
  if (!boss || boss.phase === 'down') return null;
  const mem = ensureMemory(ctx);
  const carried = me.carryingId === null ? null : state.bombs.find((b) => b.id === me.carryingId);
  if (carried && burnsOut(ctx, carried)) return dump(ctx, api, boss, carried, mem);
  const out = dodge(ctx);
  if (out !== null) return out;
  if (seesAttack(ctx, boss)) {
    const timing = ATTACK_TIMINGS[boss.attack];
    const centre = boss.attack === 'waxSpit' ? boss.targetPos : boss.pos;
    if (timing && centre
      && distXZ(me.pos, centre) <= timing.radius + PLAYER.radius + 0.35) return null;
  }
  if (me.carryingId !== null) {
    if (!carried) return null;
    // Under Hot Potato the danger map marks the bot's own hands. Running from them is no use, throwing is.
    const rule = BOSS_RULES[boss.bossId];
    if (rule && isHot(state) && ctx.danger.at(ctx.start) >= carried.fuseTicks - 2) return carryingAction(ctx, api, boss, rule, carried, mem);
    return null;
  }
  tidyDiscard(state, mem);
  const bomb = restingNear(ctx, mem);
  if (bomb === null) return null;
  // The danger map gives every remote bomb a short time, also this bot's own, which nobody else can set off.
  const ownFuse = Math.max(0, bomb.remote ? Math.min(bomb.fuseTicks, REMOTE_TICKS) : bomb.fuseTicks);
  const raw = ctx.danger.at(ctx.start);
  if (ctx.view.at(ctx.start) !== SAFE && raw < ownFuse - 2) return null;
  if (bomb.fuseTicks <= COOK_FUSE - GRAB_TICKS) {
    markDiscard(mem, bomb.id);
    return null;
  }
  if (bomb.fuseTicks <= COOK_FUSE) return api.press(BUTTON.GRAB);
  return api.idle();
}

/** True when a cell at this height is inside the boss body cylinder. */
function bossBlocksCell(ctx, cell) {
  const { state, nav } = ctx;
  const boss = state.boss;
  if (!boss || boss.phase === 'down') return false;
  const y = nav.y[cell];
  if (y + PLAYER.height <= boss.pos.y || y >= boss.pos.y + BOSS.height) return false;
  const dx = nav.x[cell] - boss.pos.x;
  const dz = nav.z[cell] - boss.pos.z;
  const reach = BOSS.radius + PLAYER.radius + BOSS_CELL_MARGIN;
  return dx * dx + dz * dz <= reach * reach;
}

/** A danger view that also refuses steps into the solid boss body. */
function bossView(ctx) {
  const { view } = ctx;
  return {
    at: (cell) => view.at(cell),
    canStep: (a, b) => view.canStep(a, b) && !bossBlocksCell(ctx, b),
  };
}

/** Finds a standing cell in a ring round the boss, preferring this bot's side. */
function pickRingCell(ctx, boss, minD, maxD, vertical, mem) {
  const { nav, state, me } = ctx;
  let best = -1;
  let bestCost = Infinity;
  const angle = ((ctx.playerId ?? 0) / 4) + mem.sideTurns * 0.06;
  const want = rotate2({ x: 1, z: 0 }, angle);
  nav.forEachNear(boss.pos.x, boss.pos.z, maxD + 0.6, (cell) => {
    const y = nav.y[cell];
    if (Math.abs(y - boss.pos.y) > vertical) return;
    if (bossBlocksCell(ctx, cell)) return;
    if (!hasWalkAccess(nav, cell)) return;
    const dx = nav.x[cell] - boss.pos.x;
    const dz = nav.z[cell] - boss.pos.z;
    const d = len2(dx, dz);
    if (d < minD || d > maxD) return;
    const offset = norm2(dx, dz);
    const side = offset.x * want.x + offset.z * want.z;
    let cost = len2(nav.x[cell] - me.pos.x, nav.z[cell] - me.pos.z) + 1.6 * (1 - side);
    const rimAway = rimAwayMap(nav);
    const awayFromRim = rimAway[cell];
    if (Number.isFinite(awayFromRim)) cost += Math.max(0, 6.0 - awayFromRim) * 2.0;
    if (propNearLine(ctx, { x: nav.x[cell], z: nav.z[cell] }, { x: boss.pos.x, z: boss.pos.z })) cost += 6;
    for (const other of state.players) {
      if (!isStanding(other) || other.id === me.id || other.team !== me.team) continue;
      const od = distXZ(other.pos, { x: nav.x[cell], z: nav.z[cell] });
      if (od < 5.5) cost += (5.5 - od) * 1.8;
    }
    for (const prop of state.props) {
      if (prop.status === 'spent') continue;
      const pd = distXZ(prop.pos, { x: nav.x[cell], z: nav.z[cell] });
      if (pd < 4.8) cost += (4.8 - pd) * 3.0;
    }
    if (cost < bestCost - 1e-9 || (Math.abs(cost - bestCost) <= 1e-9 && (best < 0 || cell < best))) {
      bestCost = cost;
      best = cell;
    }
  });
  if (best >= 0) return best;
  // Fall back to the widest ring if the requested one is crowded out by geometry.
  nav.forEachNear(boss.pos.x, boss.pos.z, maxD + 2.5, (cell) => {
    if (Math.abs(nav.y[cell] - boss.pos.y) > Math.max(vertical, 2.5)) return;
    if (bossBlocksCell(ctx, cell)) return;
    if (!hasWalkAccess(nav, cell)) return;
    const d = distXZ({ x: nav.x[cell], z: nav.z[cell] }, boss.pos);
    if (d < 1.7 || d > maxD + 3.5) return;
    const cost = len2(nav.x[cell] - me.pos.x, nav.z[cell] - me.pos.z);
    if (cost < bestCost - 1e-9 || (Math.abs(cost - bestCost) <= 1e-9 && (best < 0 || cell < best))) {
      bestCost = cost;
      best = cell;
    }
  });
  return best;
}

/**
 * The rest of this bot's way to a cell, or to any other cell that will do when that one cannot be reached.
 * It is followed cell by cell from where the bot stands, as the other bot goals do it: skipping a cell cuts corners,
 * and beside a ramp a cut corner is a wall.
 * @returns {number[]|null}
 */
function routeTo(ctx, targetCell, mem, willDo) {
  const { nav, ws, start, speed, state } = ctx;
  const sight = bossView(ctx);
  if (mem.route !== null && mem.routeTarget === targetCell && mem.routeVersion === nav.version
    && state.tick < mem.routeUntil) {
    const at = mem.route.indexOf(start);
    if (at >= 0 && at < mem.route.length - 1 && sight.canStep(start, mem.route[at + 1])) return mem.route.slice(at);
  }
  const route = findPath(ws, nav, sight, start, speed, {
    goal: (cell) => cell === targetCell,
    mode: 'cost',
    heuristic: (cell) => len2(nav.x[cell] - nav.x[targetCell], nav.z[cell] - nav.z[targetCell]),
    maxCost: ROUTE_COST,
  }) ?? findPath(ws, nav, sight, start, speed, { goal: willDo, mode: 'cost', maxCost: ROUTE_COST });
  if (route === null) return null;
  mem.route = route.path;
  mem.routeTarget = targetCell;
  mem.routeUntil = state.tick + ROUTE_TICKS;
  mem.routeVersion = nav.version;
  return route.path;
}

/** Walks towards a cell while a button is held. It stands still in front of a cell that is about to explode. */
function moveToCell(ctx, api, targetCell, mem, heldButton, willDo) {
  const stand = { moveX: 0, moveZ: 0, held: heldButton, pressed: 0 };
  if (ctx.start === targetCell) return stand;
  const path = routeTo(ctx, targetCell, mem, willDo);
  if (path === null) return null;
  if (path.length < 2 || ctx.view.at(path[1]) !== SAFE) return stand;
  const moved = api.moveFrame(ctx, path, false);
  moved.held |= heldButton;
  return moved;
}

/** Remaining ticks of the current exposed window. */
function exposureLeft(boss, rule) {
  const index = Math.min(2, Math.max(0, (boss.stage ?? 1) - 1));
  const total = rule.exposedTicks[index] ?? 0;
  return Math.max(0, total - (boss.phaseTicks ?? 0));
}

/** True when a thrown bomb's fuse ends before the current exposure does. */
function fuseFitsExposure(ctx, boss, rule, bomb) {
  const left = exposureLeft(boss, rule);
  const fuse = Math.max(bomb.fuseTicks, BOMB.minFuseAfterThrow);
  return fuse + 4 <= left;
}

/** Whether this bot may throw the carried bomb at the boss now. */
function shouldThrow(ctx, boss, rule, bomb) {
  const exposed = boss.phase === 'exposed';
  const index = Math.min(2, Math.max(0, (boss.stage ?? 1) - 1));
  if (rule.exposeRule === 'blastTier') {
    if (exposed) return fuseFitsExposure(ctx, boss, rule, bomb);
    if (boss.phase === 'sleep') return false;
    if (boss.phase === 'hunt' && len2(boss.vel?.x ?? 0, boss.vel?.z ?? 0) > 0.25) return false;
    const need = rule.exposeTier[index] ?? 1;
    return bomb.variant !== 'standard' || bomb.tier >= need;
  }
  if (!exposed) return false;
  return fuseFitsExposure(ctx, boss, rule, bomb);
}

/** Distance from a point to a horizontal segment. */
function pointSegmentDistance(px, pz, ax, az, bx, bz) {
  const dx = bx - ax;
  const dz = bz - az;
  const lengthSq = dx * dx + dz * dz;
  if (lengthSq < 1e-9) return len2(px - ax, pz - az);
  let t = ((px - ax) * dx + (pz - az) * dz) / lengthSq;
  t = Math.min(1, Math.max(0, t));
  return len2(px - (ax + dx * t), pz - (az + dz * t));
}

/** True when an armed prop stands on the way of a throw or beside the bot's spot. */
function propNearLine({ state }, from, to) {
  return state.props.some((prop) => prop.status !== 'spent'
    && pointSegmentDistance(prop.pos.x, prop.pos.z, from.x, from.z, to.x, to.z) < 1.15);
}

/** True when a teammate is close to the line from the bot to the aim point. */
function mateOnThrowLine(ctx, target) {
  const { state, me } = ctx;
  const dx = target.x - me.pos.x;
  const dz = target.z - me.pos.z;
  const length = len2(dx, dz);
  if (length < 0.5) return false;
  const ux = dx / length;
  const uz = dz / length;
  for (const other of state.players) {
    if (!isStanding(other) || other.id === me.id || other.team !== me.team) continue;
    const ox = other.pos.x - me.pos.x;
    const oz = other.pos.z - me.pos.z;
    const along = ox * ux + oz * uz;
    if (along <= 0.2 || along >= length + 0.4) continue;
    const sideways = Math.abs(ox * uz - oz * ux);
    if (sideways < 0.45) return true;
  }
  return false;
}

/** Where a throw aimed at `target` explodes after it has bounced off the boss, or null when it falls into the void. */
function predictedThrowEnd(ctx, bomb, target) {
  const tier = Math.min(3, Math.max(1, bomb.tier));
  const force = statsFor(ctx.me.charId, false).throwForce;
  const dir = norm2(target.x - ctx.me.pos.x, target.z - ctx.me.pos.z);
  const mini = bomb.variant === 'mini';
  const radius = mini ? BOMB_MINI.radius : BOMB.radius[tier - 1];
  const start = {
    x: ctx.me.pos.x,
    y: ctx.me.pos.y + PLAYER.height + radius,
    z: ctx.me.pos.z,
  };
  const speed = (mini ? BOMB_MINI.throwSpeed : BOMB.throwSpeed[tier - 1]) * force;
  const up = (mini ? BOMB_MINI.throwUp : BOMB.throwUp[tier - 1]) * force;
  const fuse = Math.max(bomb.fuseTicks, BOMB.minFuseAfterThrow);
  return bombFlight(navWithBoss(ctx.nav, ctx.state.boss), {
    pos: start,
    vel: { x: dir.x * speed, y: up, z: dir.z * speed },
    tier,
    variant: bomb.variant,
  }, fuse);
}

/** True when a blast at this place reaches the boss, by the sim's own measure. */
function reachesBoss(ctx, boss, at, radius) {
  const across = Math.max(0, distXZ(at, boss.pos) - BOSS.radius);
  const up = at.y - Math.min(boss.pos.y + BOSS.height, Math.max(boss.pos.y, at.y));
  if (len2(across, up) > radius - BLAST_MARGIN) return false;
  const middle = { x: boss.pos.x, y: boss.pos.y + BOSS.height / 2, z: boss.pos.z };
  return !isOccluded(ctx.nav.arena, ctx.state, at, middle);
}

/** True when a crewmate stands over a bomb of its own until it can pick it up: it will not walk away. */
const isTending = (state, mate) => state.bombs.some((bomb) => bomb.ownerId === mate.id && bomb.phase === 'resting'
  && distXZ(bomb.pos, mate.pos) < TENDING);

/** Metres between the edge of a blast and the nearest of the crew, who all have part of the fuse to walk away. */
function spareRoom(ctx, bomb, at, radius) {
  const seconds = Math.max(bomb.fuseTicks, BOMB.minFuseAfterThrow) / 60;
  const safe = radius + PLAYER.radius + 0.45;
  const blast = { pos: at, radius, tier: bomb.tier, variant: bomb.variant };
  let least = Infinity;
  for (const other of ctx.state.players) {
    if (!isStanding(other) || (other.id !== ctx.me.id && other.team !== ctx.me.team)) continue;
    let share = ESCAPE_SHARE;
    if (other.id !== ctx.me.id) share = isTending(ctx.state, other) ? 0 : MATE_ESCAPE_SHARE;
    const walk = seconds * PLAYER.speed * share;
    least = Math.min(least, distXZ(other.pos, at) + walk - safe);
    // The push reaches further than the blast, and on a narrow way it is what kills.
    const away = norm2(other.pos.x - at.x, other.pos.z - at.z);
    const fled = { x: other.pos.x + away.x * walk, y: other.pos.y, z: other.pos.z + away.z * walk };
    if (isThrownOut(ctx.nav, blast, other.pos)
      || (ctx.nav.groundAt(fled.x, fled.z, fled.y) !== null && isThrownOut(ctx.nav, blast, fled))) least = Math.min(least, OUT);
  }
  return least;
}

/**
 * Ticks until the next bomb. The crew shares one rhythm: the fewer still stand, the sooner it is this bot's turn.
 * Every pause differs a little, so that the crew does not act as one.
 */
function breather({ state, me, difficulty, rngHolder }) {
  const crew = state.players.filter((p) => isStanding(p) && p.team === me.team).length;
  const pause = (BOSS_RULES[state.boss.bossId].breather * (BREATHER_SCALE[difficulty] ?? 1) * crew) / FULL_CREW;
  return Math.round(pause * (1 + BREATHER_SPREAD * (2 * rngNext(rngHolder) - 1)));
}

/** Throws in a direction: it turns first, because a throw goes where the player faces. */
function throwTo(ctx, api, bomb, mem, dir) {
  const facing = ctx.me.facing ?? { x: 1, z: 0 };
  if (facing.x * dir.x + facing.z * dir.z < 0.995) {
    return { moveX: dir.x * 0.25, moveZ: dir.z * 0.25, held: 0, pressed: 0 };
  }
  markDiscard(mem, bomb.id);
  mem.restUntil = ctx.state.tick + breather(ctx);
  return api.press(BUTTON.BOMB);
}

/** Gets rid of a bomb that would go off in the hands: where it hurts nobody, at the boss when that is as good. */
function dump(ctx, api, boss, bomb, mem) {
  const radius = bomb.blastRadius ?? BOMB.blastRadius[Math.min(3, Math.max(1, bomb.tier)) - 1];
  const at = norm2(boss.pos.x - ctx.me.pos.x, boss.pos.z - ctx.me.pos.z);
  let best = at;
  let bestScore = -Infinity;
  for (let way = 0; way < DUMP_WAYS; way++) {
    const dir = rotate2(at, way / DUMP_WAYS);
    const end = predictedThrowEnd(ctx, bomb, { x: ctx.me.pos.x + dir.x, z: ctx.me.pos.z + dir.z });
    // Over the edge nobody is hurt.
    const score = end === null ? 0
      : Math.min(0, spareRoom(ctx, bomb, end, radius)) + (reachesBoss(ctx, boss, end, radius) ? 0.5 : 0);
    if (score > bestScore + 1e-9) { best = dir; bestScore = score; }
  }
  return throwTo(ctx, api, bomb, mem, best);
}

/** True when the bomb in the hands is about to go off there. */
function burnsOut(ctx, bomb) {
  if (isHot(ctx.state) && bomb.fuseTicks <= LAST_CHANCE) return true;
  return bomb.tier >= 3 && ctx.me.pumpTicks >= BOMB.pumpTicks[2] + BOMB.overcookTicks - LAST_CHANCE;
}

/**
 * True when the throw is worth it: the blast reaches the boss, no crewmate stands in it, and the thrower has the
 * time to walk out of it.
 */
function throwPays(ctx, boss, bomb, target) {
  const end = predictedThrowEnd(ctx, bomb, target);
  if (end === null) return false;
  const radius = bomb.blastRadius ?? BOMB.blastRadius[Math.min(3, Math.max(1, bomb.tier)) - 1];
  if (!reachesBoss(ctx, boss, end, radius)) return false;
  return spareRoom(ctx, bomb, end, radius) >= 0;
}

/** Distance a thrower must keep from the boss so a blast on its body cannot hit the thrower. */
function safeThrowMin(bomb, desiredTier) {
  const radius = Math.max(
    bomb?.blastRadius ?? 0,
    BOMB.blastRadius[Math.min(3, Math.max(1, desiredTier ?? 1)) - 1],
  );
  return Math.min(THROW_MIN, BOSS.radius + radius + PLAYER.radius + 0.3);
}

/** Aim point for a throw: the boss now, with a small lead while it walks. */
function aimPoint(ctx, boss, bomb) {
  if (boss.phase !== 'hunt') return { x: boss.pos.x, z: boss.pos.z };
  const dx = boss.pos.x - ctx.me.pos.x;
  const dz = boss.pos.z - ctx.me.pos.z;
  const distance = len2(dx, dz);
  const tier = Math.min(3, Math.max(1, bomb.tier));
  const seconds = Math.min(0.8, distance / Math.max(1, BOMB.throwSpeed[tier - 1]));
  const leadX = (boss.vel?.x ?? 0) * seconds;
  const leadZ = (boss.vel?.z ?? 0) * seconds;
  const clamp = 1.5;
  const length = len2(leadX, leadZ);
  const k = length > clamp ? clamp / length : 1;
  return { x: boss.pos.x + leadX * k, z: boss.pos.z + leadZ * k };
}

/** True when a throw from here is allowed and pays, once the bomb has the tier it needs. */
function throwReady(ctx, boss, bomb, desiredTier) {
  const target = aimPoint(ctx, boss, bomb);
  const distance = distXZ(ctx.me.pos, target);
  if (distance < safeThrowMin(bomb, desiredTier) - 0.08 || distance > THROW_MAX) return false;
  return !mateOnThrowLine(ctx, target) && throwPays(ctx, boss, bomb, target) && !propNearLine(ctx, ctx.me.pos, target);
}

/** Turns, then throws, if the boss can be hit from here. */
function tryThrow(ctx, api, boss, rule, bomb, mem) {
  if (!shouldThrow(ctx, boss, rule, bomb) || !throwReady(ctx, boss, bomb, bomb.tier)) return null;
  const target = aimPoint(ctx, boss, bomb);
  return throwTo(ctx, api, bomb, mem, norm2(target.x - ctx.me.pos.x, target.z - ctx.me.pos.z));
}

/** The nearest of a few places round this bot from which a throw at the boss pays now, or -1. It is kept for a moment. */
function throwingSpot(ctx, boss, bomb, mem) {
  const { nav, me, state } = ctx;
  if (state.tick < mem.spotUntil) return mem.spot;
  const near = [];
  nav.forEachNear(me.pos.x, me.pos.z, SPOT_WALK, (cell) => {
    if (Math.abs(nav.y[cell] - me.pos.y) > PLAYER.stepHeight || !hasWalkAccess(nav, cell)) return;
    if (rimAwayMap(nav)[cell] < EDGE_ROOM || ctx.view.at(cell) !== SAFE) return;
    const far = distXZ({ x: nav.x[cell], z: nav.z[cell] }, boss.pos);
    if (far < THROW_MIN || far > THROW_MAX) return;
    near.push({ cell, walk: len2(nav.x[cell] - me.pos.x, nav.z[cell] - me.pos.z) });
  });
  near.sort((a, b) => a.walk - b.walk || a.cell - b.cell);
  mem.spot = -1;
  mem.spotUntil = state.tick + SPOT_TICKS;
  for (let i = 1; i <= SPOT_TRIES && mem.spot < 0 && near.length > 0; i++) {
    // More of the near ones than of the far ones.
    const { cell } = near[Math.floor((near.length - 1) * (i / SPOT_TRIES) * (i / SPOT_TRIES))];
    const there = { ...ctx, me: { ...me, pos: { x: nav.x[cell], y: nav.y[cell], z: nav.z[cell] } } };
    if (throwReady(there, boss, bomb, bomb.tier)) mem.spot = cell;
  }
  return mem.spot;
}

/** The ring a carrying or waiting bot wants round the boss for its current action. */
function desiredRing(ctx, boss, rule, bomb, desiredTier) {
  // While he is open the crew's bombs land beside him: no place to wait.
  const safeMin = bomb || (boss.phase === 'exposed') ? safeThrowMin(bomb, desiredTier) : 2.25;
  if (seesAttack(ctx, boss)) {
    const timing = ATTACK_TIMINGS[boss.attack] ?? ATTACK_TIMINGS.slam;
    const safeOut = timing.radius + PLAYER.radius + 0.6;
    const min = Math.max(bomb ? safeMin : 2.2, safeOut);
    return { min, max: min + 2.6, vertical: bomb ? 2.0 : 1.6 };
  }
  if (rule.exposeRule === 'afterSlam' && boss.phase !== 'exposed') {
    return { min: 2.25, max: 3.35, vertical: 2.0 };
  }
  return { min: safeMin, max: safeMin + 2.6, vertical: 2.0 };
}

/** Moves toward the useful ring and optionally pumps the carried bomb. */
function approach(ctx, api, boss, mem, heldButton, ring) {
  const { nav, state } = ctx;
  const key = `${Math.round(ring.min * 10)}|${Math.round(ring.max * 10)}|${ring.vertical}`;
  let targetCell = mem.ringCell;
  const moved = len2(boss.pos.x - mem.ringBossX, boss.pos.z - mem.ringBossZ);
  let stale = targetCell < 0 || mem.ringKey !== key || state.tick >= mem.ringUntil
    || moved > 3.0 || !nav.open[targetCell] || bossBlocksCell(ctx, targetCell)
    || Math.abs(nav.y[targetCell] - boss.pos.y) > ring.vertical + 0.2;
  if (!stale && targetCell >= 0) {
    const d = distXZ({ x: nav.x[targetCell], z: nav.z[targetCell] }, boss.pos);
    if (d < ring.min - 0.4 || d > ring.max + 0.4) stale = true;
    const mine = distXZ(ctx.me.pos, boss.pos);
    if (mine < ring.min - 0.45) stale = true;
  }
  if (stale) {
    targetCell = pickRingCell(ctx, boss, ring.min, ring.max, ring.vertical, mem);
    mem.ringCell = targetCell;
    mem.ringKey = key;
    mem.ringUntil = state.tick + 60;
    mem.ringBossX = boss.pos.x;
    mem.ringBossZ = boss.pos.z;
  }
  if (targetCell < 0) {
    if (heldButton === 0) return api.idle();
    return { moveX: 0, moveZ: 0, held: heldButton, pressed: 0 };
  }
  const willDo = (cell) => {
    const d = distXZ({ x: nav.x[cell], z: nav.z[cell] }, boss.pos);
    return d >= ring.min && d <= ring.max && Math.abs(nav.y[cell] - boss.pos.y) <= ring.vertical
      && !bossBlocksCell(ctx, cell);
  };
  const frame = moveToCell(ctx, api, targetCell, mem, heldButton, willDo);
  if (frame !== null) return frame;
  mem.ringCell = -1;
  mem.route = null;
  return { moveX: 0, moveZ: 0, held: heldButton, pressed: 0 };
}

/**
 * True when a bot has carried this bomb for too long: where it and the boss stand now, no throw will ever pay. It waits
 * for the next opening, but not for ever, because he may never open again.
 */
function outOfPatience(ctx, boss, bomb, mem) {
  if (mem.heldId !== bomb.id) { mem.heldId = bomb.id; mem.heldSince = ctx.state.tick; }
  const held = ctx.state.tick - mem.heldSince;
  return held > 2 * CARRY_PATIENCE || (held > CARRY_PATIENCE && boss.phase === 'exposed');
}

/** Handles a bot carrying a bomb. */
function carryingAction(ctx, api, boss, rule, bomb, mem) {
  const exposed = boss.phase === 'exposed';
  const index = Math.min(2, Math.max(0, (boss.stage ?? 1) - 1));
  let desiredTier = 1;
  if (!exposed) {
    if (rule.exposeRule === 'blastTier') desiredTier = rule.exposeTier[index] ?? 1;
    else desiredTier = 2;
  }
  const thrown = tryThrow(ctx, api, boss, rule, bomb, mem);
  if (thrown !== null) return thrown;
  if (outOfPatience(ctx, boss, bomb, mem)) return dump(ctx, api, boss, bomb, mem);
  if (shouldThrow(ctx, boss, rule, bomb) && !throwReady(ctx, boss, bomb, bomb.tier)) {
    const spot = throwingSpot(ctx, boss, bomb, mem);
    const step = spot < 0 ? null : moveToCell(ctx, api, spot, mem, 0, (cell) => cell === spot);
    if (step !== null) return step;
  }
  let canPump = !exposed && bomb.variant === 'standard' && bomb.tier < desiredTier;
  if (canPump && bomb.tier === 2 && desiredTier >= 3) {
    const steady = boss.phase !== 'hunt' || len2(boss.vel?.x ?? 0, boss.vel?.z ?? 0) <= 0.25;
    canPump = steady && throwReady(ctx, boss, bomb, desiredTier);
  }
  const held = canPump ? BUTTON.PUMP : 0;
  return approach(ctx, api, boss, mem, held, desiredRing(ctx, boss, rule, bomb, desiredTier));
}

/** True when a place is far enough from every live bomb of this bot. */
function safeFromOwnBombs(ctx, own, pos) {
  for (const bomb of own) {
    const radius = bomb.blastRadius ?? BOMB.blastRadius[Math.min(3, Math.max(1, bomb.tier)) - 1];
    if (distXZ(pos, bomb.pos) < radius + PLAYER.radius + 0.7) return false;
  }
  return true;
}

/** Handles a bot with no carried bomb but with one of its bombs still live. */
function waitingAction(ctx, api, boss, rule, mem) {
  const { state, me, nav, ws, start, speed, view } = ctx;
  const own = ownBombs(state, me.id).filter((bomb) => bomb.phase !== 'carried');
  if (own.length === 0) return null;
  if (safeFromOwnBombs(ctx, own, me.pos) && rimAwayMap(nav)[start] >= EDGE_ROOM) return api.idle();
  const cached = mem.route;
  let path = null;
  if (cached !== null && mem.routeTarget === -2 && mem.routeVersion === nav.version
    && state.tick < mem.routeUntil) {
    const at = cached.indexOf(start);
    if (at >= 0 && at < cached.length - 1) path = cached.slice(at);
  }
  if (path === null) {
    const viewBoss = bossView(ctx);
    const clear = (cell) => viewBoss.at(cell) === SAFE && !bossBlocksCell(ctx, cell)
      && safeFromOwnBombs(ctx, own, { x: nav.x[cell], y: nav.y[cell], z: nav.z[cell] });
    const rims = rimAwayMap(nav);
    // Away from the edge if there is such a place: the next push may come from a crewmate's bomb.
    const route = findPath(ws, nav, viewBoss, start, speed, {
      goal: (cell) => rims[cell] >= EDGE_ROOM && clear(cell), mode: 'cost', maxCost: 12,
    }) ?? findPath(ws, nav, viewBoss, start, speed, { goal: clear, mode: 'cost', maxCost: 30 });
    if (route === null) return api.idle();
    mem.route = route.path;
    mem.routeTarget = -2;
    mem.routeUntil = state.tick + 6;
    mem.routeVersion = nav.version;
    path = route.path;
  }
  if (path.length < 2) return api.idle();
  return api.moveFrame(ctx, path, false);
}

/** Walks to the nearest place where a bomb would not catch a crewmate. */
function awayFromMates(ctx, api) {
  const { nav, ws, start, speed, state, me } = ctx;
  const mates = state.players.filter((p) => isStanding(p) && p.id !== me.id && p.team === me.team);
  const clear = (cell) => mates.every((p) => len2(nav.x[cell] - p.pos.x, nav.z[cell] - p.pos.z) >= TEAM_RADIUS);
  const route = findPath(ws, nav, bossView(ctx), start, speed, { goal: clear, mode: 'cost', maxCost: 30 });
  if (route === null || route.path.length < 2 || ctx.view.at(route.path[1]) !== SAFE) return api.idle();
  return api.moveFrame(ctx, route.path, false);
}

/** True when a crewmate is close enough that a placed bomb could hurt them. */
const mateNearPlacement = ({ state, me }) => state.players.some((other) => isStanding(other) && other.id !== me.id
  && other.team === me.team && distXZ(other.pos, me.pos) < TEAM_RADIUS);

/** Leaves a telegraphed or active boss attack area at once. */
function escapeAttack(ctx, api) {
  const { state, me, nav, ws, start, speed } = ctx;
  const boss = state.boss;
  if (!boss || !seesAttack(ctx, boss)) return null;
  const timing = ATTACK_TIMINGS[boss.attack];
  if (!timing) return null;
  const centre = boss.attack === 'waxSpit' ? boss.targetPos : boss.pos;
  if (!centre) return null;
  const dx = me.pos.x - centre.x;
  const dz = me.pos.z - centre.z;
  if (len2(dx, dz) > timing.radius + PLAYER.radius + 0.35) return null;
  const baseView = bossView(ctx);
  const safe = timing.radius + PLAYER.radius + 0.4;
  const attackView = {
    at: (cell) => (distXZ({ x: nav.x[cell], z: nav.z[cell] }, centre) <= safe ? 0 : baseView.at(cell)),
    canStep: (a, b) => baseView.canStep(a, b),
  };
  const route = findEscape(ws, nav, attackView, start, speed, 0);
  return route !== null && route.path.length > 1 ? api.moveFrame(ctx, route.path, false) : api.idle();
}

/**
 * A Mini Bomb never opens the boss, and thrown it bounces too far off him. It is set down beside him while he is open.
 */
function miniAction(ctx, api, boss, rule, mem) {
  // When nobody is left who could open him, the Minis are in the way: they are used up.
  if (boss.phase === 'hunt' && rule.exposeRule === 'blastTier' && !mateNearPlacement(ctx)
    && ctx.state.players.every((p) => !isStanding(p) || p.team !== ctx.me.team || (p.stats?.mini ?? 0) > 0)) {
    return api.press(BUTTON.BOMB);
  }
  const beside = { min: 0, max: BESIDE, vertical: 0.6 };
  const near = distXZ(ctx.me.pos, boss.pos) <= BESIDE && Math.abs(ctx.me.pos.y - boss.pos.y) <= beside.vertical;
  if (boss.phase !== 'exposed' || exposureLeft(boss, rule) < BOMB_MINI.fuseTicks + (near ? 4 : MINI_WALK)) {
    return approach(ctx, api, boss, mem, 0, desiredRing(ctx, boss, rule, null, 1));
  }
  return near ? api.press(BUTTON.BOMB) : approach(ctx, api, boss, mem, 0, beside);
}

/** True when the boss is open and no crewmate has a bomb to use it: then there is no time to rest. */
const openForNobody = ({ state, me }, boss) => boss.phase === 'exposed'
  && !state.bombs.some((bomb) => bomb.ownerId !== me.id && state.players[bomb.ownerId]?.team === me.team);

/**
 * Main boss-goal decision for one bot. Returns an InputFrame, or null when the
 * normal non-boss fallbacks (pickups, crates, roaming) may run.
 */
export function bossChoose(ctx, api) {
  const { state, me } = ctx;
  const boss = state.boss;
  if (!boss || boss.phase === 'down') return null;
  const rule = BOSS_RULES[boss.bossId];
  if (!rule) return null;
  const mem = ensureMemory(ctx);
  const escaped = escapeAttack(ctx, api);
  if (escaped !== null) return escaped;
  tidyDiscard(state, mem);
  if (me.carryingId !== null && me.carryingId !== undefined) {
    const bomb = state.bombs.find((b) => b.id === me.carryingId);
    if (bomb) return carryingAction(ctx, api, boss, rule, bomb, mem);
    return null;
  }
  const own = ownBombs(state, me.id);
  if (own.length > 0) return waitingAction(ctx, api, boss, rule, mem);
  if ((me.stats?.mini ?? 0) > 0) return miniAction(ctx, api, boss, rule, mem);
  if (state.tick < mem.restUntil && !openForNobody(ctx, boss)) return approach(ctx, api, boss, mem, 0, desiredRing(ctx, boss, rule, null, 1));
  if (mateNearPlacement(ctx)) return awayFromMates(ctx, api);
  // A bomb that cooks beside him goes off with the first one a crewmate throws.
  if (distXZ(me.pos, boss.pos) < THROW_MIN - 0.4) {
    return approach(ctx, api, boss, mem, 0, { min: THROW_MIN, max: THROW_MIN + 2.6, vertical: 2 });
  }
  return api.press(BUTTON.BOMB);
}
