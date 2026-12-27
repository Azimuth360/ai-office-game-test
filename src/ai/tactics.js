// OPUS PACK (B2). Protected during B2: report a bug here, do not edit. B3 adds its boss goals to this file later.
// What a bot does on purpose: ring somebody out, bonk a head, light a barrel, launch a loose bomb, drop a bridge.
//
// How a decision is made:
// 1. `scoreBlast` plays one explosion forward: who is hurt, who is thrown out, which bombs and props it lights, which
//    loose bombs it launches and where those explode, and which decks it drops. Predictions come from launch.js.
// 2. `createTactics().choose` lists a few plays worth trying, scores each one and keeps the best for a while.
// 3. The bot then walks, places, grabs, pumps and throws. Before every bomb it checks that it can still get away.
//
// Rules that hold whatever the score says:
// - Hits on teammates and on the bot itself are subtracted, and count for more than the same hit on a rival.
// - Aim error and reaction delay are never switched off. The error is drawn once per throw from the bot's own seed.
// - Surviving goes first. Nothing here runs while the bot stands in danger, except letting go of a bomb.
import { blastRadiusFor, coverTierFor, knockbackSpeedAt, shockwaveRadiusFor } from '../contracts/battle-rules.js';
import {
  BOMB, BOMB_MINI, BOMB_PHYSICS, BONK, BRIDGE, BUTTON, CHAIN, PLAYER, PROPS, SHOCKWAVE,
} from '../contracts/constants.js';
import { cosTurns, len2, norm2, rotate2 } from '../contracts/dmath.js';
import { rngNext } from '../contracts/types.js';
import { SAFE } from './danger.js';
import { bodyDistance, bodyLanding, bombFlight, isShielded, knockOn } from './launch.js';
import { findPath } from './search.js';

/** Worth of each result, before personality. One heart is the unit. */
export const VALUES = Object.freeze({
  heart: 1, lastHeart: 2.5, ringOut: 3, bonk: 0.7, shove: 0.05, friendly: 1.5, self: 2,
});

/**
 * What each difficulty may do. Aim error is to each side, in degrees. Easy and normal bots plant their feet only for
 * their own bombs, so that a good hit still throws them out.
 */
export const TACTICS = Object.freeze({
  easy: Object.freeze({ aimErrorDeg: 25, maxTier: 1, bonks: false, chains: false, bracesForAll: false }),
  normal: Object.freeze({ aimErrorDeg: 10, maxTier: 2, bonks: true, chains: false, bracesForAll: false }),
  hard: Object.freeze({ aimErrorDeg: 3, maxTier: 3, bonks: true, chains: true, bracesForAll: true }),
});

const THINK_EVERY = 12; // ticks between two looks for a play
const COMMIT_TICKS = 150; // a play is dropped after this long
const CARRY_TICKS = 150; // a bomb is thrown after this long, wherever it goes
const TURN_TICKS = 20; // and turning towards the throw may take this much longer
const WORTH_IT = 0.3; // plays below this score are left to the basic attack
const MAX_BLASTS = 8; // a chain is followed this far
const SIGHT = 11; // metres; rivals farther away are not planned for
const GUESS_TICKS = 70; // somebody who can walk has half a chance to be elsewhere after this long
const COOK_TICKS = 75; // a bomb meant for throwing is picked up once this much fuse is left
const THROW_NEAR = 2.8;
const THROW_FAR = 7;

const isUp = (p) => p && p.active && p.alive && p.hearts > 0;
/** One bomb as a blast to score: where it will be, and in how many ticks. */
const blastOf = ({ blastRadius, tier, variant }, pos, ticks) => ({ pos, radius: blastRadius, tier, variant, ticks });
const bombSizeOf = (b) => (b.variant === 'mini' ? BOMB_MINI.radius : BOMB.radius[b.tier - 1]);
const massOf = (b) => (b.variant === 'mini' ? BOMB_MINI.mass : BOMB_PHYSICS.mass[b.tier - 1]);
const distance = (a, b) => len2(len2(a.x - b.x, a.z - b.z), a.y - b.y);
const flat = (a, b) => len2(a.x - b.x, a.z - b.z);

/** The chance that a body is still where it was, after some ticks. Stunned bodies start to move later. */
export const stayChance = (player, ticks) => GUESS_TICKS / (GUESS_TICKS + Math.max(0, ticks - player.stunTicks));

/**
 * True when a blast due by `tick` throws a loose bomb at `pos` about. That blast can be too far away to hurt anybody or
 * to light the bomb, and still send it up into the face of whoever stands over it.
 * @param {object} danger   from mapsFor
 * @param {{x: number, y: number, z: number}} pos
 * @param {number} tick
 * @param {number|null} [ownId]   the bomb at `pos`, which is not a danger to itself
 * @returns {boolean}
 */
export const isJolted = (danger, pos, tick, ownId = null) => danger.blasts().some((b) => b.id !== ownId && b.tick <= tick
  && b.spots.some((spot) => distance(spot, pos) <= shockwaveRadiusFor(b.variant, b.tier, b.radius)));

/**
 * @typedef {object} World   what a score depends on
 * @property {object} nav
 * @property {object} state
 * @property {object} me   the bot's PlayerState
 * @property {object} weights   an AiWeights
 * @property {(other: object) => number} [bias]   how much this bot wants to hit a rival; 1 is neutral
 *
 * @typedef {object} PlannedBlast
 * @property {{x: number, y: number, z: number}} pos   the blast centre
 * @property {number} radius   before chain growth
 * @property {1|2|3} tier
 * @property {string} variant
 * @property {number} ticks   from now until it goes off
 * @property {number} [chain]   links already in its chain
 *
 * @typedef {object} Verdict
 * @property {number} score   above 0 is good for this bot
 * @property {number[]} out   ids of rivals it throws out
 * @property {number[]} hurt   ids of rivals who lose a heart
 * @property {number[]} friends   ids of teammates it hurts or throws out, and the bot's own id
 * @property {number} launched   loose bombs it sends flying
 * @property {number} lit   bombs and props it sets off
 * @property {number[]} decks   ids of decks it drops
 */

/**
 * Plays one blast forward, with everything it sets off.
 * @param {World} world
 * @param {PlannedBlast} first
 * @returns {Verdict}
 */
export function scoreBlast(world, first) {
  const { nav, state, me, weights } = world;
  const bias = world.bias ?? (() => 1);
  const verdict = { score: 0, out: [], hurt: [], friends: [], launched: 0, lit: 0, decks: [] };
  const queue = [{ ...first, chain: (first.chain ?? 0) + 1 }];
  const used = new Set();
  const hurtOnce = new Set();
  const outOnce = new Set();

  /** Adds a result for one player: good for rivals, bad for friends and worst for oneself. */
  const count = (player, value, ticks, list) => {
    const worth = value * stayChance(player, ticks);
    if (player.id === me.id) verdict.score -= worth * VALUES.self * (0.4 + weights.caution);
    else if (player.team === me.team) verdict.score -= worth * VALUES.friendly;
    else { verdict.score += worth * bias(player); if (list && !list.includes(player.id)) list.push(player.id); return; }
    if (list && !verdict.friends.includes(player.id)) verdict.friends.push(player.id);
  };

  for (let i = 0; i < queue.length && i < MAX_BLASTS; i++) {
    const { pos, tier, variant, ticks, chain } = queue[i];
    const growth = Math.min(1 + CHAIN.radiusPerLink * (chain - 1), CHAIN.maxRadiusScale);
    const cap = variant === 'mini' ? BOMB_MINI.maxBlastRadius : BOMB_PHYSICS.maxBlastRadius;
    const radius = Math.min(queue[i].radius * growth, cap);
    const blast = { pos, radius, tier, variant };
    const reach = shockwaveRadiusFor(variant, tier, radius);

    for (const p of state.players) {
      if (!isUp(p)) continue;
      const away = bodyDistance(blast, p.pos);
      if (away > reach) continue;
      const head = { x: p.pos.x, y: p.pos.y + PLAYER.height - PLAYER.headZone, z: p.pos.z };
      if (away <= radius && !hurtOnce.has(p.id) && p.invulnTicks <= ticks && !isShielded(nav, pos, head)) {
        hurtOnce.add(p.id);
        const loss = tier === 3 && away <= radius * 0.4 ? 2 : 1;
        count(p, loss >= p.hearts ? VALUES.lastHeart : VALUES.heart * loss, ticks, verdict.hurt);
      }
      const push = knockOn(nav, blast, p.pos);
      if (push === null || outOnce.has(p.id)) continue;
      if (bodyLanding(nav, p.pos, push).out) {
        outOnce.add(p.id);
        count(p, VALUES.ringOut * (0.5 + weights.ringOuts), ticks, verdict.out);
      } else count(p, VALUES.shove, ticks, null);
    }

    for (const b of state.bombs) {
      if (used.has(b.id) || b.phase === 'carried' || b.phase === 'airborne' || b.fuseTicks <= ticks) continue;
      const away = distance(b.pos, pos);
      if (away > reach || isShielded(nav, pos, b.pos)) continue;
      used.add(b.id);
      if (away <= radius) {
        verdict.lit += 1;
        queue.push({ ...blastOf(b, b.pos, ticks + CHAIN.staggerTicks), chain });
        continue;
      }
      // In the ring outside the blast it flies, keeps its fuse, and starts a chain of its own.
      const speed = Math.min(SHOCKWAVE.bombMaxSpeed, knockbackSpeedAt(variant, tier, radius, away) / massOf(b));
      const dir = norm2(b.pos.x - pos.x, b.pos.z - pos.z);
      const vel = { x: dir.x * speed, y: Math.max(SHOCKWAVE.bombUpMin, speed * SHOCKWAVE.bombUpScale), z: dir.z * speed };
      const left = b.fuseTicks - ticks;
      const flight = flyAt(world, { pos: b.pos, vel, tier: b.tier, variant: b.variant }, left);
      if (flight.victim !== null) count(flight.victim, VALUES.bonk, ticks + flight.ticks, null);
      if (flight.end === null) continue;
      verdict.launched += 1;
      queue.push({ ...blastOf(b, flight.end, b.fuseTicks), chain: 1 });
    }

    for (const prop of state.props) {
      if (used.has(prop.id) || prop.status !== 'armed') continue;
      const kind = PROPS[prop.kind];
      const centre = { x: prop.pos.x, y: prop.pos.y + kind.height / 2, z: prop.pos.z };
      if (distance(centre, pos) > radius || isShielded(nav, pos, centre)) continue;
      used.add(prop.id);
      verdict.lit += 1;
      const { blastRadius, tier: propTier } = kind;
      queue.push({ ...blastOf({ blastRadius, tier: propTier, variant: 'standard' }, centre, ticks + kind.primeTicks), chain });
    }

    if (variant !== 'mini') dropDecks(world, blast, ticks, coverTierFor(tier, chain), used, verdict, outOnce, count);
  }
  return verdict;
}

/** Decks in reach that fall, and whoever would fall with them because there is only void below. */
function dropDecks({ nav, state }, blast, ticks, tier, used, verdict, outOnce, count) {
  if (tier < BRIDGE.warnTier) return;
  const wait = tier >= BRIDGE.urgentTier ? BRIDGE.urgentTicks : BRIDGE.warnTicks;
  for (const def of nav.arena.solids) {
    if ((def.kind !== 'bridge' && def.kind !== 'crumble') || !def.destructible || used.has(`deck ${def.id}`)) continue;
    const now = state.solids.find((s) => s.id === def.id);
    if (!now || (now.stage !== 'intact' && now.stage !== 'cracked')) continue;
    const near = {
      x: Math.min(def.max.x, Math.max(def.min.x, blast.pos.x)),
      y: Math.min(def.max.y, Math.max(def.min.y, blast.pos.y)),
      z: Math.min(def.max.z, Math.max(def.min.z, blast.pos.z)),
    };
    if (distance(near, blast.pos) > blast.radius) continue;
    used.add(`deck ${def.id}`);
    verdict.decks.push(def.id);
    for (const p of state.players) {
      if (!isUp(p) || outOnce.has(p.id) || !isOnDeck(def, p.pos)) continue;
      if (nav.groundAt(p.pos.x, p.pos.z, def.min.y - PLAYER.stepHeight - 0.01) !== null) continue; // a drop, not a fall
      outOnce.add(p.id);
      count(p, VALUES.ringOut, ticks + wait, verdict.out);
    }
  }
}

const isOnDeck = ({ min, max }, pos) => pos.x >= min.x && pos.x <= max.x && pos.z >= min.z && pos.z <= max.z
  && Math.abs(pos.y - max.y) <= PLAYER.stepHeight;

/**
 * Flies a bomb and finds the first head it touches on the way, other than the bot's own.
 * @returns {{end: object|null, victim: object|null, ticks: number}}
 */
function flyAt({ nav, state, me }, bomb, fuse) {
  const size = bombSizeOf(bomb);
  let victim = null;
  let ticks = 0;
  const end = bombFlight(nav, bomb, fuse, (p, t) => {
    for (const other of state.players) {
      if (!isUp(other) || other.id === me.id) continue;
      const top = other.pos.y + PLAYER.height;
      const across = Math.max(0, len2(p.x - other.pos.x, p.z - other.pos.z) - PLAYER.radius);
      const up = Math.max(0, top - PLAYER.headZone - p.y, p.y - top);
      if (len2(across, up) > size) continue;
      victim = other;
      ticks = t;
      return true;
    }
    return false;
  });
  return { end, victim, ticks };
}

/** Where the sim's aim assist turns a throw: at the nearest rival inside the cone. */
function assisted({ state, me }, dir) {
  const limit = cosTurns(BOMB.aimAssistDeg / 360);
  let best = dir;
  let near = Infinity;
  for (const p of state.players) {
    if (!isUp(p) || p.id === me.id || p.team === me.team) continue;
    const away = flat(p.pos, me.pos);
    const to = norm2(p.pos.x - me.pos.x, p.pos.z - me.pos.z);
    if (away >= near || to.x * dir.x + to.z * dir.z < limit) continue;
    near = away;
    best = to;
  }
  return best;
}

/** The velocity a throw gives a bomb. */
function throwVelocity(bomb, dir) {
  const speed = bomb.variant === 'mini' ? BOMB_MINI.throwSpeed : BOMB.throwSpeed[bomb.tier - 1];
  const up = bomb.variant === 'mini' ? BOMB_MINI.throwUp : BOMB.throwUp[bomb.tier - 1];
  return { x: dir.x * speed, y: up, z: dir.z * speed };
}

/**
 * Scores throwing the bomb the bot carries, or would carry, in a direction from where it stands.
 * @param {World} world
 * @param {object} bomb   BombState or the same fields
 * @param {{x: number, z: number}} dir   unit vector
 * @returns {Verdict & {victimId: number|null}}
 */
export function scoreThrow(world, bomb, dir) {
  const { me } = world;
  const velocity = throwVelocity(bomb, assisted(world, dir));
  const start = { x: me.pos.x, y: me.pos.y + PLAYER.height + bombSizeOf(bomb), z: me.pos.z };
  const fuse = Math.max(bomb.fuseTicks, BOMB.minFuseAfterThrow);
  const flight = flyAt(world, { pos: start, vel: velocity, tier: bomb.tier, variant: bomb.variant }, fuse);
  const victim = flight.victim;
  let end = flight.end;
  let bonus = 0;
  if (victim !== null) {
    const friend = victim.team === me.team;
    const hurts = bomb.tier >= BONK.damageFromTier && bomb.variant !== 'mini';
    const worth = (VALUES.bonk + (hurts ? VALUES.heart : 0)) * stayChance(victim, flight.ticks);
    bonus = friend ? -worth * VALUES.friendly : worth * (world.bias?.(victim) ?? 1);
    // It hops on over the victim. Nobody can say where to after that, so only the first hop is followed.
    end = bombFlight(world.nav, {
      pos: flight.end, vel: { x: velocity.x * BONK.speedKeep, y: BONK.hopUp, z: velocity.z * BONK.speedKeep },
      tier: bomb.tier, variant: bomb.variant,
    }, Math.max(1, fuse - flight.ticks));
  }
  const nothing = { score: 0, out: [], hurt: [], friends: [], launched: 0, lit: 0, decks: [] };
  const verdict = end === null ? nothing : scoreBlast(world, blastOf(bomb, end, fuse));
  return { ...verdict, score: verdict.score + bonus, victimId: victim?.id ?? null };
}

const idle = () => ({ moveX: 0, moveZ: 0, held: 0, pressed: 0 });

/**
 * The tactical side of one bot. It remembers its current play and nothing else about the past.
 * @param {{difficulty: string, seed: number}} options
 */
export function createTactics({ difficulty, seed }) {
  const limits = TACTICS[difficulty] ?? TACTICS.normal;
  // Its own stream, so that throwing never changes where the bot roams.
  const holder = { rng: ((seed ?? 0) ^ 0x5bd1e995) >>> 0 };
  let play = null; // { kind, cell, targetId, until, score }
  let nextLook = 0;
  let carry = null; // { bombId, since, error, tier }

  /** The bomb this player would place now. */
  function ownBomb(me) {
    const mini = (me.stats?.mini ?? 0) > 0;
    const tier = !mini && me.overchargeTicks > 0 ? 2 : 1;
    const variant = mini ? 'mini' : 'standard';
    const radius = blastRadiusFor({ variant, tier, fireUps: Math.min(me.stats?.fire ?? 0, PLAYER.maxFireUps) });
    return { tier, variant, blastRadius: radius, fuseTicks: mini ? BOMB_MINI.fuseTicks : BOMB.fuseTicks };
  }

  const canPlace = (ctx) => {
    const { me, state } = ctx;
    if (me.carryingId !== null) return false;
    const limit = Math.min(PLAYER.maxBombs, me.stats?.bombs ?? PLAYER.startBombs);
    return state.bombs.filter((b) => b.ownerId === me.id).length < limit;
  };

  const rivalsOf = ({ state, me }) => state.players.filter((p) => isUp(p) && p.id !== me.id && p.team !== me.team
    && flat(p.pos, me.pos) <= SIGHT);

  /** Cells from which a bomb could do something to this rival. A handful, so that scoring them stays cheap. */
  function spotsFor(ctx, rival, bomb) {
    const { nav, state } = ctx;
    const spots = [];
    const add = (kind, x, y, z) => {
      const cell = nav.cellAt({ x, y, z });
      if (cell >= 0 && nav.open[cell] && flat({ x: nav.x[cell], z: nav.z[cell] }, { x, z }) <= 0.75
        && !spots.some((s) => s.cell === cell)) spots.push({ kind, cell });
    };
    // Between the rival and solid ground, so that the push goes over the edge.
    const at = nav.cellAt(rival.pos);
    if (at >= 0) {
      for (let d = 0; d < 8; d++) {
        const dir = rotate2({ x: 1, z: 0 }, d / 8);
        const push = blastOf(bomb, { x: rival.pos.x + dir.x, y: rival.pos.y + 0.3, z: rival.pos.z + dir.z }, 0);
        const v = knockOn(nav, push, rival.pos);
        if (v !== null && bodyLanding(nav, rival.pos, v).out) add('ringOut', push.pos.x, rival.pos.y, push.pos.z);
      }
    }
    if (!limits.chains) return spots;
    const ring = (shockwaveRadiusFor(bomb.variant, bomb.tier, bomb.blastRadius) + bomb.blastRadius) / 2;
    for (const b of state.bombs) {
      if (b.phase !== 'resting' || flat(b.pos, rival.pos) > 8 || b.fuseTicks <= bomb.fuseTicks) continue;
      const dir = norm2(b.pos.x - rival.pos.x, b.pos.z - rival.pos.z);
      add('launch', b.pos.x + dir.x * ring, b.pos.y - bombSizeOf(b), b.pos.z + dir.z * ring);
    }
    return spots;
  }

  /** Spots beside props that would catch a rival. Everyone may use these: a barrel is hard to miss. */
  function propSpots(ctx, rival, bomb) {
    const { nav, state } = ctx;
    const spots = [];
    for (const prop of state.props) {
      if (prop.status !== 'armed' || prop.kind === 'mine') continue;
      const { tier, blastRadius } = PROPS[prop.kind];
      if (flat(prop.pos, rival.pos) > shockwaveRadiusFor('standard', tier, blastRadius)) continue;
      const dir = norm2(prop.pos.x - rival.pos.x, prop.pos.z - rival.pos.z);
      const step = Math.min(1.5, bomb.blastRadius * 0.7);
      const cell = nav.cellAt({ x: prop.pos.x + dir.x * step, y: prop.pos.y, z: prop.pos.z + dir.z * step });
      if (cell >= 0 && nav.open[cell]) spots.push({ kind: 'barrel', cell });
    }
    return spots;
  }

  const worldOf = (ctx) => ({ nav: ctx.nav, state: ctx.state, me: ctx.me, weights: ctx.weights, bias: ctx.bias });

  /** Personality, times how sure and how near it is. */
  function wish(ctx, kind, score, metres) {
    const w = ctx.weights;
    const taste = kind === 'throw' ? 0.5 + w.throwing : kind === 'ringOut' ? 0.5 + w.ringOuts : 0.5 + w.chains;
    return (score * taste * (0.5 + w.aggression)) / (1 + metres / 6);
  }

  function look(ctx) {
    const { nav, state, me } = ctx;
    const bomb = ownBomb(me);
    const world = worldOf(ctx);
    const until = state.tick + COMMIT_TICKS;
    let best = null;
    const offer = (candidate) => {
      if (candidate.score >= WORTH_IT && (best === null || candidate.score > best.score + 1e-9)) best = candidate;
    };
    for (const rival of rivalsOf(ctx)) {
      const spots = spotsFor(ctx, rival, bomb).concat(propSpots(ctx, rival, bomb));
      for (const { kind, cell } of spots) {
        const pos = { x: nav.x[cell], y: nav.y[cell] + BOMB.radius[bomb.tier - 1], z: nav.z[cell] };
        // The bot will have left by the time it goes off, so it does not count itself here. `tryPlace` checks that.
        const others = { ...state, players: state.players.filter((p) => p.id !== me.id) };
        const { score } = scoreBlast({ ...world, state: others }, blastOf(bomb, pos, bomb.fuseTicks));
        offer({ kind, cell, targetId: rival.id, score: wish(ctx, kind, score, flat(me.pos, pos)), until });
      }
      if (!limits.bonks) continue;
      const far = flat(me.pos, rival.pos);
      if (far > THROW_FAR + 2 || Math.abs(rival.pos.y - me.pos.y) > 2) continue;
      const dir = norm2(rival.pos.x - me.pos.x, rival.pos.z - me.pos.z);
      const { score } = scoreThrow(world, { ...bomb, fuseTicks: COOK_TICKS }, dir);
      // A throw that misses from here may hit from the right distance, so a clear way has some worth by itself. A
      // pumped bomb need not even hit, when it drops the deck the rival stands on.
      const drops = limits.maxTier >= BRIDGE.warnTier && isOverVoid(ctx, rival);
      const hope = Math.max(score, inRange(ctx, me.pos, rival) ? (drops ? VALUES.ringOut : 0.5) : 0);
      offer({ kind: 'throw', cell: -1, targetId: rival.id, score: wish(ctx, 'throw', hope, Math.abs(far - 4.6)), until });
    }
    return best;
  }

  const press = (button) => ({ moveX: 0, moveZ: 0, held: button, pressed: button });

  /** Stands over its bomb until the fuse is short, then picks it up. Picking it up stops the fuse. */
  function cook(ctx) {
    const { state, me } = ctx;
    const middle = { x: me.pos.x, y: me.pos.y + PLAYER.height / 2, z: me.pos.z };
    const bomb = state.bombs.find((b) => b.ownerId === me.id && b.phase === 'resting' && !b.remote
      && distance(b.pos, middle) <= PLAYER.grabReach + bombSizeOf(b) - 0.05);
    if (bomb === undefined) return null;
    const first = ctx.danger.blasts().find((b) => b.id === bomb.id);
    const left = first ? first.tick - state.tick : bomb.fuseTicks;
    if (left <= 8) return null;
    const threat = ctx.start >= 0 ? ctx.view.at(ctx.start) : 0;
    if (threat < left - 2) return null; // something else goes off first
    // It takes the bomb early when a blast would knock it about first.
    const early = isJolted(ctx.danger, bomb.pos, state.tick + left, bomb.id);
    return early || left <= COOK_TICKS || left < bomb.fuseTicks ? press(BUTTON.GRAB) : idle();
  }

  /** The best way to throw what it holds: at each rival, with a lead for how it walks. If it must, any way at all. */
  function bestThrow(ctx, bomb, must) {
    const { me } = ctx;
    const world = worldOf(ctx);
    let best = null;
    const offer = (dir) => {
      const { score } = scoreThrow(world, bomb, dir);
      if (best === null || score > best.score) best = { dir, score };
    };
    for (const rival of rivalsOf(ctx)) {
      const seconds = flat(rival.pos, me.pos) / BOMB.throwSpeed[bomb.tier - 1];
      offer(norm2(rival.pos.x + rival.vel.x * seconds - me.pos.x, rival.pos.z + rival.vel.z * seconds - me.pos.z));
    }
    if (must && (best === null || best.score <= 0)) for (let d = 0; d < 8; d++) offer(rotate2({ x: 1, z: 0 }, d / 8));
    return best;
  }

  /** From here the bomb would fly over open floor to this rival, not into a wall. */
  function inRange({ nav }, from, rival) {
    const far = flat(from, rival.pos);
    if (far < 3.8 || far > 5.4 || Math.abs(from.y - rival.pos.y) > 1.6) return false;
    const up = PLAYER.height + 0.5;
    const over = (p) => ({ x: p.x, y: p.y + up, z: p.z });
    return !isShielded(nav, over(from), over(rival.pos));
  }

  /** True on a deck that a bigger bomb would drop, with nothing but void below it. */
  const isOverVoid = ({ nav, state }, player) => nav.arena.solids.some((def) => def.destructible
    && (def.kind === 'bridge' || def.kind === 'crumble') && isOnDeck(def, player.pos)
    && ['intact', 'cracked'].includes(state.solids.find((s) => s.id === def.id)?.stage)
    && nav.groundAt(player.pos.x, player.pos.z, def.min.y - PLAYER.stepHeight - 0.01) === null);

  /** Pumps to drop a deck under a rival, or as far as the difficulty and the character like. */
  function wantedTier(ctx) {
    if (limits.maxTier >= BRIDGE.warnTier && rivalsOf(ctx).some((p) => isOverVoid(ctx, p))) return BRIDGE.warnTier;
    if (ctx.weights.pumping < 0.35 || limits.maxTier === 1) return 1;
    return limits.maxTier === 3 && ctx.weights.pumping >= 0.8 ? 3 : 2;
  }

  /**
   * Throws where it faces, so it turns first: a short push on the stick, then the button. Right at an edge the guard
   * in index.js may not let it turn, so after a while it throws as it stands.
   */
  function letGo({ me, state }, dir) {
    const tooLate = state.tick - carry.since >= CARRY_TICKS + TURN_TICKS;
    if (tooLate || me.facing.x * dir.x + me.facing.z * dir.z > 0.9998) return press(BUTTON.BOMB);
    return { moveX: dir.x * 0.2, moveZ: dir.z * 0.2, held: 0, pressed: 0 };
  }

  return {
    /** The play it follows now, for tests and tuning. Read only. */
    get play() { return play; },
    limits,

    /**
     * While it carries a bomb. Goes before everything else, because a carried bomb must not be forgotten.
     * @returns {object|null} an InputFrame, or null when its hands are empty
     */
    carrying(ctx, moveAlong) {
      const { nav, state, me, view, ws, start, speed } = ctx;
      if (me.carryingId === null) { carry = null; return null; }
      const bomb = state.bombs.find((b) => b.id === me.carryingId);
      if (bomb === undefined) { carry = null; return null; }
      if (carry === null || carry.bombId !== bomb.id) {
        const error = ((rngNext(holder) * 2 - 1) * limits.aimErrorDeg) / 360; // in turns
        carry = { bombId: bomb.id, since: state.tick, error, tier: wantedTier(ctx) };
      }
      const inDanger = start >= 0 && view.at(start) !== SAFE;
      const late = state.tick - carry.since >= CARRY_TICKS || me.pumpTicks >= BOMB.pumpTicks[2] + BOMB.overcookTicks / 2;
      const rivals = rivalsOf(ctx);
      const best = bestThrow(ctx, bomb, late || inDanger);
      const near = Math.min(Infinity, ...rivals.map((p) => flat(p.pos, me.pos)));
      const pumping = bomb.variant === 'standard' && bomb.tier < carry.tier && !inDanger && !late && near > THROW_NEAR;
      if (best !== null && !pumping && (best.score >= WORTH_IT || late || inDanger)) {
        return letGo(ctx, rotate2(best.dir, carry.error));
      }
      const held = pumping ? BUTTON.PUMP : 0;
      const goal = (cell) => rivals.some((p) => inRange(ctx, { x: nav.x[cell], y: nav.y[cell], z: nav.z[cell] }, p));
      const route = goal(start) ? null : findPath(ws, nav, view, start, speed, { goal, mode: 'cost', maxCost: 14 });
      const frame = route === null ? idle() : moveAlong(ctx, route.path);
      frame.held |= held;
      return frame;
    },

    /** The frame for a bot that stands over a bomb it is about to pick up, or null. It must not run from that bomb. */
    cooking(ctx) {
      if (play === null || play.kind !== 'throw' || ctx.me.carryingId !== null || ctx.state.tick >= play.until) return null;
      const target = ctx.state.players[play.targetId];
      if (!isUp(target) || flat(target.pos, ctx.me.pos) > SIGHT) return null;
      return cook(ctx);
    },

    /**
     * Follows its play, or looks for a new one.
     * @param {object} ctx   as `decide` gets it
     * @param {(ctx: object, path: number[]) => object} moveAlong   walks along a path
     * @param {(ctx: object) => boolean} mayPlace   true when it can get away from a bomb placed here
     * @returns {object|null} an InputFrame, or null to leave it to the basic attack
     */
    choose(ctx, moveAlong, mayPlace) {
      const { nav, state, me, view, ws, start, speed } = ctx;
      if (play !== null && (state.tick >= play.until || !isUp(state.players[play.targetId]))) play = null;
      if (!canPlace(ctx)) return null;
      if (state.tick >= nextLook) {
        nextLook = state.tick + THINK_EVERY;
        const found = look(ctx);
        // It changes its mind only for something clearly better, or when the old play has lost its point.
        if (found === null) play = null;
        else if (play === null || play.targetId !== found.targetId || play.kind !== found.kind || play.cell !== found.cell) {
          if (play === null || found.score > play.score * 1.3) play = found;
        } else play.score = found.score;
      }
      if (play === null) return null;
      if (play.kind === 'throw') {
        const rival = state.players[play.targetId];
        const far = flat(me.pos, rival.pos);
        if (far >= THROW_NEAR && far <= THROW_FAR) return mayPlace(ctx) ? press(BUTTON.BOMB) : null;
        return null;
      }
      if (start === play.cell) {
        const go = mayPlace(ctx);
        play = null;
        return go ? press(BUTTON.BOMB) : null;
      }
      const { cell } = play;
      const route = findPath(ws, nav, view, start, speed, {
        goal: (c) => c === cell, mode: 'cost', maxCost: 14,
        heuristic: (c) => len2(nav.x[c] - nav.x[cell], nav.z[c] - nav.z[cell]),
      });
      if (route === null || route.path.length < 2) { play = null; return null; }
      return moveAlong(ctx, route.path);
    },
  };
}
