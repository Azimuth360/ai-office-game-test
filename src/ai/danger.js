// OPUS PACK (B1). Protected during B1. B2 owns this file later and extends it through DANGER_SOURCES.
// When each cell of the walk grid becomes deadly.
//
// Time: every answer is in ticks from now. 12 means the hit lands at the end of the 12th step from this state, after
// that step's movement. A bot survives if it has left the cell by then. SAFE means nothing known will hit it.
//
// How it works:
// 1. Sources read the state and report charges (things that explode) and zones (places that turn deadly).
// 2. Charges light each other in time order, as chains do in the sim, which moves some forward and widens them.
// 3. Each charge paints the cells it can hit. Cover counts, by the contract's occlusion rule.
// The ring is worked out per question, because it covers most of the arena.
//
// In doubt, a cell is deadly: bodies may stand 0.25 m off its middle, and moving bombs cover where they may land.
// Everything is a pure function of the arena and the state. Work is reused only while its exact inputs are the same.
//
// Not covered: loss of cover to an earlier blast, bombs that a blast will launch, knockback, and body contact.
import {
  BOMB, BOMB_MINI, BOMB_PHYSICS, CHAIN, DT, GRAVITY, MUTATORS, PLAYER, PROPS, SUDDEN_DEATH,
} from '../contracts/constants.js';
import { len2 } from '../contracts/dmath.js';
import { boxDistanceXZ, segmentHitsBox } from '../contracts/types.js';
import { createNav } from './nav.js';

/** Later than any tick. */
export const SAFE = 0x7fffffff;

/** Someone else's remote bomb can go off at any time. Bots act as if it had this long left, always. */
export const REMOTE_TICKS = 30;

const MARGIN = 0.25; // how far from the middle of a cell a body may stand
const RASTER = 0.25;
const HEIGHT_SLACK = 0.15; // a ramp rises this much over MARGIN
const EPS = 1e-9;

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const distance = (a, b) => len2(len2(a.x - b.x, a.z - b.z), a.y - b.y);

/** Radius of a bomb's body. */
export const bombSize = (bomb) => (bomb.variant === 'mini' ? BOMB_MINI.radius : BOMB.radius[bomb.tier - 1]);

/**
 * @typedef {{x: number, y: number, z: number}} Vec3
 *
 * @typedef {object} Charge   a bomb or prop that will, or could, explode
 * @property {number} id   entity id; orders charges that go off on the same tick
 * @property {number} tick   state tick of its own detonation, or SAFE if only another blast sets it off
 * @property {Vec3[]} spots   where its centre may be by then; usually one
 * @property {number} radius   blast radius before chain scaling
 * @property {1|2|3} tier
 * @property {string} variant   a BombVariant
 * @property {number} size   radius of its body, for being lit
 * @property {number} lag   ticks from being lit to exploding
 *
 * @typedef {object} Zone   from `tick` on, standing in the box is deadly
 * @property {number} tick   a state tick
 * @property {Vec3} min   compared with the feet: a bridge deck is a flat box at its top
 * @property {Vec3} max
 * @property {number} [radius]   makes it a disc about the box's middle, widened by the body
 *
 * @typedef {object} Sink
 * @property {(charge: Charge) => void} charge
 * @property {(zone: Zone) => void} zone
 *
 * @typedef {(state: object, sink: Sink, nav: object) => void} DangerSource
 *   Reports what it sees in the state. Pure: no memory, no mutation, same state in, same reports out.
 *
 * @typedef {object} DangerView
 * @property {(cell: number) => number} at   ticks until the cell is deadly, never negative, or SAFE
 * @property {(pos: Vec3) => number} atPos   the same for a body standing exactly here, without margins
 * @property {(from: number, to: number) => boolean} canStep   false if a resting bomb blocks the step
 */

// ---- Sources ----

/**
 * A forecast shifts by a hair every tick. On a 0.25 m raster it stays put, so its cells need no new work. Heights
 * round up, never into the floor.
 */
const forecast = (points) => points.map(({ x, y, z }) => ({
  x: Math.round(x / RASTER) * RASTER, y: Math.ceil(y / RASTER) * RASTER, z: Math.round(z / RASTER) * RASTER,
})).filter((p, i, all) => all.findIndex((q) => distance(p, q) === 0) === i);

const middle = (a, b) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, z: (a.z + b.z) / 2 });

/** Where a flying bomb may be when it goes off: its position then, or its landing, its last bounce and the middle. */
function flightSpots(bomb, ticks, gravity, nav) {
  const size = bombSize(bomb);
  const keep = bomb.variant === 'mini' ? BOMB_MINI.restitution : BOMB_PHYSICS.restitution[bomb.tier - 1];
  const p = { ...bomb.pos };
  const v = { ...bomb.vel };
  const inWall = (x, z) => nav.walls.some((b) => b.max.y > p.y - size + PLAYER.stepHeight && b.min.y < p.y + size
    && boxDistanceXZ(b, x, z) < size);
  let landing = null;
  const step = 2 * DT;
  for (let t = 0; t < ticks; t += 2) {
    if (inWall(p.x + v.x * step, p.z)) v.x *= -keep;
    if (inWall(p.x, p.z + v.z * step)) v.z *= -keep;
    p.x += v.x * step;
    p.z += v.z * step;
    v.y -= gravity * step;
    const ground = nav.groundAt(p.x, p.z, p.y - size);
    p.y += v.y * step;
    if (ground !== null && p.y - size <= ground) {
      p.y = ground + size;
      landing ??= { ...p };
      v.y = Math.abs(v.y) * keep;
      if (v.y < 1) break; // it settles below 1 m/s
    }
    if (p.y < nav.arena.killY) return [];
  }
  return forecast(landing === null ? [p] : [landing, middle(landing, p), p]);
}

/** A kicked bomb runs until something stops it. It may also slow down, so the way there counts too. */
function slideSpots(bomb, ticks, nav) {
  const size = bombSize(bomb);
  const speed = len2(bomb.vel.x, bomb.vel.z);
  const p = { ...bomb.pos };
  for (let gone = 0; gone < speed * ticks * DT; gone += size) {
    const x = p.x + (bomb.vel.x / speed) * size;
    const z = p.z + (bomb.vel.z / speed) * size;
    const ground = nav.groundAt(x, z, p.y - size);
    if (ground === null) break; // over the edge: close enough, and the next forecast is a flight
    if (nav.walls.some((b) => b.max.y > p.y - size + PLAYER.stepHeight && b.min.y < p.y + size
      && boxDistanceXZ(b, x, z) < size)) break;
    p.x = x;
    p.y = ground + size;
    p.z = z;
  }
  return forecast([bomb.pos, middle(bomb.pos, p), p]);
}

/** @type {DangerSource} Every bomb: resting, thrown, kicked, carried and remote. */
export function bombSource(state, sink, nav) {
  const active = (id) => state.mutators.some((m) => m.id === id);
  const gravity = GRAVITY * (active('moonBoots') ? MUTATORS.moonBoots.gravityScale : 1);
  const { ring } = state;
  for (const bomb of state.bombs) {
    // A fuse of 0 has waited for a free blast slot and goes next tick.
    let left = Math.max(1, bomb.fuseTicks);
    if (bomb.remote) left = Math.min(left, REMOTE_TICKS);
    if (bomb.phase === 'carried') {
      // Carrying stops the fuse, except under Hot Potato. Holding a Tier 3 for too long sets it off.
      if (!active('hotPotato')) left = SAFE;
      const pumpTicks = state.players[bomb.carrierId]?.pumpTicks ?? 0;
      if (pumpTicks >= BOMB.pumpTicks[2]) {
        left = Math.min(left, Math.max(1, BOMB.pumpTicks[2] + BOMB.overcookTicks - pumpTicks));
      }
    }
    if (ring.phase === 'warn' && len2(bomb.pos.x, bomb.pos.z) > ring.radius) left = Math.min(left, Math.max(1, ring.ticksLeft));
    const ticks = Math.min(left, BOMB.fuseTicks);
    let spots = [bomb.pos];
    if (bomb.phase === 'airborne') spots = flightSpots(bomb, ticks, gravity, nav);
    else if (bomb.phase === 'sliding' && len2(bomb.vel.x, bomb.vel.z) > 0.1) spots = slideSpots(bomb, ticks, nav);
    if (spots.length === 0) continue; // it falls out of the arena
    sink.charge({
      id: bomb.id, tick: left === SAFE ? SAFE : state.tick + left, spots, radius: bomb.blastRadius, tier: bomb.tier,
      variant: bomb.variant, size: bombSize(bomb), lag: CHAIN.staggerTicks,
    });
  }
}

/** @type {DangerSource} Barrels, crystals and mines: armed ones wait for a blast; primed ones count down. */
export function propSource(state, sink) {
  for (const p of state.props) {
    if (p.status === 'spent') continue;
    const def = PROPS[p.kind];
    if (!def) continue;
    const tick = p.status === 'primed' ? state.tick + Math.max(1, p.ticks) : SAFE;
    sink.charge({
      id: p.id, tick, spots: [{ x: p.pos.x, y: p.pos.y + def.height / 2, z: p.pos.z }],
      radius: def.blastRadius, tier: def.tier, variant: 'standard', size: def.radius, lag: def.primeTicks,
    });
    if (p.status === 'armed' && def.triggerRadius > 0) {
      sink.zone({ tick: 0, min: p.pos, max: p.pos, radius: def.triggerRadius });
    }
  }
}

/** @type {DangerSource} A warned bridge or crumble deck, deadly at its top from its collapse tick. */
export function bridgeSource(state, sink, nav) {
  for (const s of state.solids) {
    if (s.stage !== 'warning') continue;
    const def = nav.arena.solids.find((entry) => entry.id === s.id);
    if (!def || (def.kind !== 'bridge' && def.kind !== 'crumble')) continue;
    sink.zone({
      tick: state.tick + s.ticks,
      min: { x: def.min.x, y: def.max.y, z: def.min.z },
      max: { x: def.max.x, y: def.max.y, z: def.max.z },
    });
  }
}

/**
 * EXTENSION POINT. Everything that is dangerous is listed here.
 *
 * B2 adds props and bridges as two more functions:
 * - a prop is a charge. Armed: tick SAFE, lag PROPS[kind].primeTicks. Primed: tick from its own countdown.
 * - a warned bridge is a zone with y at the deck's top.
 * Chains, cover, painting, `at`, `atPos` and `trial` then work for them without another change.
 * B3 passes boss attacks through `mapsFor(arena, sources)` instead of editing this file.
 * @type {readonly DangerSource[]}
 */
export const DANGER_SOURCES = Object.freeze([bombSource]);

/**
 * What bots play with. `index.js` uses this list. New sources go here and not in DANGER_SOURCES, because
 * tests/ai/core/danger.test.js adds its own props and bridges to that one.
 * @type {readonly DangerSource[]}
 */
export const BOT_SOURCES = Object.freeze([...DANGER_SOURCES, propSource, bridgeSource]);

// ---- Hits ----

/** The point of a body's height nearest to a blast. */
const nearestHeight = (blastY, feet) => clamp(blastY, feet, feet + PLAYER.height);

/** False when the straight line from `a` to anything within `slack` sideways of `b` cannot enter the box. */
const mayBlock = ({ min, max }, a, b, slack) => (a.y < max.y || b.y < max.y) && (a.y > min.y || b.y > min.y)
  && (a.x < max.x || b.x - slack < max.x) && (a.x > min.x || b.x + slack > min.x)
  && (a.z < max.z || b.z - slack < max.z) && (a.z > min.z || b.z + slack > min.z);

/** The contract's occlusion rule on a list of boxes. */
function isCovered(boxes, a, b) {
  for (const s of boxes) if (mayBlock(s, a, b, 0) && segmentHitsBox(a, b, s.min, s.max)) return true;
  return false;
}

/**
 * True when a blast can see a body whose axis is at (x, z), at height y. The contract does not say which point of
 * the body to look at, so either the axis or the side facing the blast is enough.
 */
function sees(boxes, spot, x, y, z) {
  if (!isCovered(boxes, spot, { x, y, z })) return true;
  const d = len2(spot.x - x, spot.z - z);
  if (d <= PLAYER.radius) return !isCovered(boxes, spot, { x: spot.x, y, z: spot.z });
  const k = PLAYER.radius / d;
  return !isCovered(boxes, spot, { x: x + (spot.x - x) * k, y, z: z + (spot.z - z) * k });
}

/** Solids that could shade something within `reach` of a blast. */
const coverNear = (nav, spot, reach) => nav.occluders.filter((b) => boxDistanceXZ(b, spot.x, spot.z) < reach
  && b.min.y < spot.y + reach && b.max.y > spot.y - reach);

/** Open cells where some body, at most MARGIN off the middle, would be hit. */
function footprint(nav, spot, radius) {
  const cells = [];
  const reach = radius + PLAYER.radius + MARGIN;
  const boxes = coverNear(nav, spot, reach);
  nav.forEachNear(spot.x, spot.z, reach + MARGIN, (cell) => {
    const x = nav.x[cell];
    const y = nav.y[cell];
    const z = nav.z[cell];
    const across = Math.max(0, len2(spot.x - x, spot.z - z) - PLAYER.radius - MARGIN);
    const height = nearestHeight(spot.y, y);
    const up = Math.max(0, Math.abs(spot.y - height) - HEIGHT_SLACK);
    if (across * across + up * up > radius * radius + EPS) return;
    const cover = boxes.filter((b) => mayBlock(b, spot, { x, y: height, z }, MARGIN + PLAYER.radius));
    if (cover.length > 0) {
      // Cover is made of upright boxes, so the corners of a square see everything the disc inside it sees.
      const hidden = (dx, dz) => !sees(cover, spot, x + dx, height, z + dz);
      if (hidden(0, 0) && hidden(MARGIN, MARGIN) && hidden(-MARGIN, MARGIN) && hidden(MARGIN, -MARGIN)
        && hidden(-MARGIN, -MARGIN)) return;
    }
    cells.push(cell);
  });
  return cells;
}

/** The same test for one exact body. */
function hitsBody(nav, spot, radius, pos) {
  const across = Math.max(0, len2(spot.x - pos.x, spot.z - pos.z) - PLAYER.radius);
  const y = nearestHeight(spot.y, pos.y);
  if (across * across + (spot.y - y) * (spot.y - y) > radius * radius + EPS) return false;
  return sees(coverNear(nav, spot, radius + PLAYER.radius), spot, pos.x, y, pos.z);
}

function inZone(zone, x, y, z, slack) {
  if (y < zone.min.y - EPS || y > zone.max.y + EPS) return false;
  if (zone.radius === undefined) return x >= zone.min.x && x <= zone.max.x && z >= zone.min.z && z <= zone.max.z;
  return len2(x - (zone.min.x + zone.max.x) / 2, z - (zone.min.z + zone.max.z) / 2) < zone.radius + PLAYER.radius + slack;
}

// ---- Chains ----

/**
 * Lets charges light each other, earliest first, as the sim does.
 * @returns {{tick: number, spots: Vec3[], radius: number, id: number}[]} everything that will explode, in order
 */
function resolveChains(charges, state, nav) {
  const waiting = charges.map((c) => ({ ...c, chain: null }));
  const lights = (spots, radius, other) => spots.some((a) => other.spots.some((b) => distance(a, b) <= radius + other.size
    && !isCovered(nav.occluders, a, b)));

  // The sim has already lit what past blasts reached, so the state's fuses are right. What it does not say is which
  // chain a lit bomb is in, and the chain's length widens the blast.
  const chains = new Map(state.chains.map((c) => [c.id, { count: c.count }]));
  for (const blast of state.blasts) {
    if (!chains.has(blast.chainId)) chains.set(blast.chainId, { count: 1 });
    for (const c of waiting) {
      if (c.tick <= state.tick - blast.age + c.lag && lights([blast.pos], blast.radius, c)) c.chain ??= chains.get(blast.chainId);
    }
  }

  const done = [];
  while (waiting.length > 0) {
    let next = 0;
    waiting.forEach((c, i) => {
      if (c.tick < waiting[next].tick || (c.tick === waiting[next].tick && c.id < waiting[next].id)) next = i;
    });
    const [c] = waiting.splice(next, 1);
    if (c.tick === SAFE) break;
    c.tick = Math.max(c.tick, state.tick + 1);
    c.chain ??= { count: 0 };
    c.chain.count += 1;
    const scale = Math.min(1 + CHAIN.radiusPerLink * (c.chain.count - 1), CHAIN.maxRadiusScale);
    const cap = c.variant === 'mini' ? BOMB_MINI.maxBlastRadius : BOMB_PHYSICS.maxBlastRadius;
    c.radius = Math.max(c.radius, Math.min(c.radius * scale, cap));
    done.push(c);
    for (const other of waiting) {
      if (other.tick <= c.tick || !lights(c.spots, c.radius, other)) continue;
      other.tick = Math.min(other.tick, c.tick + other.lag);
      other.chain ??= c.chain;
    }
  }
  return done;
}

// ---- The ring ----

/** Absolute tick at which the ring's edge passes a point this far from the middle, or SAFE if it is not due to. */
function ringPasses(state, away) {
  const { phase, radius, nextRadius, ticksLeft } = state.ring;
  if (phase === 'idle') return SAFE;
  if (away >= radius) return state.tick;
  let start = state.tick;
  let duration = ticksLeft;
  let end = nextRadius;
  if (phase === 'warn') {
    start += ticksLeft;
    duration = SUDDEN_DEATH.shrinkTicks;
  } else if (phase === 'final' && state.roundTicksLeft > 0) { // holds until the clock runs out, then closes
    start += state.roundTicksLeft;
    duration = SUDDEN_DEATH.collapseTicks;
    end = 0;
  } else if (phase === 'final') end = 0;
  if (away <= end) return SAFE;
  return start + Math.floor((duration * (radius - away)) / (radius - end));
}

// ---- The map ----

/**
 * @param {object} nav   from createNav
 * @param {readonly DangerSource[]} [sources]
 */
export function createDanger(nav, sources = DANGER_SOURCES) {
  let state = null;
  let facts = []; // every number the current map was painted from
  let paintedVersion = -1;
  let reported = { charges: [], zones: [] };
  let footprints = new Map(); // cells per blast, reused while the same blast stays on the map

  const collect = () => {
    const found = { charges: [], zones: [] };
    const sink = { charge: (c) => found.charges.push(c), zone: (z) => found.zones.push(z) };
    for (const source of sources) source(state, sink, nav);
    return found;
  };

  /** Bombs a body bumps into. Like every wall, they let an overlapping body out but not further in. */
  const isObstacle = (b) => b.phase === 'resting' || b.phase === 'sliding';
  const obstaclesIn = (bombs) => bombs.filter(isObstacle).map((b) => {
    const r = bombSize(b);
    return { min: { x: b.pos.x - r, y: b.pos.y - r, z: b.pos.z - r }, max: { x: b.pos.x + r, y: b.pos.y + r, z: b.pos.z + r } };
  });

  function factsOf({ charges, zones }) {
    const list = [];
    for (const c of charges) {
      list.push(c.id, c.tick, c.radius, c.tier, c.size, c.lag, c.variant === 'mini' ? 1 : 0, c.spots.length);
      for (const s of c.spots) list.push(s.x, s.y, s.z);
    }
    list.push(-1);
    for (const z of zones) list.push(z.tick, z.min.x, z.min.y, z.min.z, z.max.x, z.max.y, z.max.z, z.radius ?? -1);
    list.push(-1);
    for (const b of state.bombs) if (isObstacle(b)) list.push(b.id, b.pos.x, b.pos.y, b.pos.z);
    list.push(-1);
    for (const b of state.blasts) list.push(b.id, b.chainId, b.radius, state.tick - b.age, b.pos.x, b.pos.y, b.pos.z);
    for (const c of state.chains) list.push(c.id, c.count);
    return list;
  }

  /** One painted map. The live map and the trial map are two of these. */
  function createLayer() {
    const deadly = new Int32Array(nav.count).fill(SAFE); // absolute ticks
    let touched = [];
    let blasts = [];
    let zones = [];
    let obstacles = [];
    const crowded = new Uint8Array(nav.count); // 1 where an obstacle is in reach, so most steps skip the exact test
    let crowdedCells = [];

    const mark = (cell, tick) => {
      if (deadly[cell] === SAFE) touched.push(cell);
      if (tick < deadly[cell]) deadly[cell] = tick;
    };
    const ticksTo = (tick) => (tick === SAFE ? SAFE : Math.max(0, tick - state.tick));
    const withRing = (tick, x, z, slack) => {
      const passes = ringPasses(state, len2(x, z) + slack);
      return Math.min(tick, passes === SAFE ? SAFE : passes + SUDDEN_DEATH.graceTicks);
    };

    /** @type {DangerView} */
    const view = {
      at: (cell) => ticksTo(withRing(deadly[cell], nav.x[cell], nav.z[cell], MARGIN)),
      atPos(pos) {
        let tick = SAFE;
        for (const z of zones) if (z.tick < tick && inZone(z, pos.x, pos.y, pos.z, 0)) tick = z.tick;
        for (const b of blasts) if (b.tick < tick && b.spots.some((s) => hitsBody(nav, s, b.radius, pos))) tick = b.tick;
        return ticksTo(withRing(tick, pos.x, pos.z, 0));
      },
      canStep(from, to) {
        if (!crowded[to]) return true;
        const feet = nav.y[from];
        for (const o of obstacles) {
          if (o.max.y <= feet + PLAYER.stepHeight || o.min.y >= feet + PLAYER.height) continue;
          const next = boxDistanceXZ(o, nav.x[to], nav.z[to]);
          if (next < PLAYER.radius && next < boxDistanceXZ(o, nav.x[from], nav.z[from])) return false;
        }
        return true;
      },
    };
    return {
      view,
      blasts: () => blasts,
      paint(charges, newZones, bombs, cellsHit) {
        for (const cell of touched) deadly[cell] = SAFE;
        touched = [];
        zones = newZones;
        for (const cell of crowdedCells) crowded[cell] = 0;
        crowdedCells = [];
        obstacles = obstaclesIn(bombs);
        for (const o of obstacles) {
          const half = (o.max.x - o.min.x) / 2;
          nav.forEachNear(o.min.x + half, o.min.z + half, half + PLAYER.radius + MARGIN, (cell) => {
            crowded[cell] = 1;
            crowdedCells.push(cell);
          });
        }
        blasts = resolveChains(charges, state, nav);
        for (const b of blasts) for (const spot of b.spots) for (const cell of cellsHit(spot, b.radius)) mark(cell, b.tick);
        for (const zone of zones) {
          const x = (zone.min.x + zone.max.x) / 2;
          const z = (zone.min.z + zone.max.z) / 2;
          const reach = zone.radius === undefined ? Math.max(zone.max.x - x, zone.max.z - z) : zone.radius + PLAYER.radius + MARGIN;
          nav.forEachNear(x, z, reach + MARGIN, (cell) => {
            if (inZone(zone, nav.x[cell], nav.y[cell], nav.z[cell], MARGIN)) mark(cell, zone.tick);
          });
        }
      },
    };
  }

  const keyOf = (spot, radius) => `${spot.x},${spot.y},${spot.z},${radius}`;
  const live = createLayer();
  let trialLayer = null;

  const danger = {
    nav,
    ...live.view,

    /**
     * Brings the grid and the map up to date. Call it first in every think. It costs next to nothing when another
     * bot has already done so this tick, and little while no threat changes.
     * @param {object} next   the live SimState. It is only read, never changed.
     */
    update(next) {
      nav.sync(next);
      state = next;
      reported = collect();
      const now = factsOf(reported);
      if (paintedVersion === nav.version && now.length === facts.length && now.every((v, i) => v === facts[i])) return danger;
      const known = paintedVersion === nav.version ? footprints : new Map();
      footprints = new Map(); // only what is still on the map
      facts = now;
      paintedVersion = nav.version;
      live.paint(reported.charges, reported.zones, state.bombs, (spot, radius) => {
        const key = keyOf(spot, radius);
        let cells = footprints.get(key);
        if (cells === undefined) {
          cells = known.get(key) ?? footprint(nav, spot, radius);
          footprints.set(key, cells);
        }
        return cells;
      });
      return danger;
    },

    /** Ticks until the ring's edge passes a cell: 0 when it is outside already, SAFE when no announced step reaches it. */
    ringAt: (cell) => {
      const tick = ringPasses(state, len2(nav.x[cell], nav.z[cell]) + MARGIN);
      return tick === SAFE ? SAFE : tick - state.tick;
    },

    /** What will explode, in order: `{ id, tick, spots, radius, tier, variant }`, with chains worked in. Read only. */
    blasts: live.blasts,

    /**
     * The map as it would be with one more bomb, to check for a way out before placing or throwing it.
     * The view is reused: it holds until the next `trial` or `update`.
     * @param {{pos: Vec3, radius: number, tier?: 1|2|3, variant?: string, fuseTicks?: number}} bomb
     *   `pos` is the bomb's centre, `radius` its blast radius from `blastRadiusFor`
     * @returns {DangerView & {blastIn: number}} `blastIn` is when that bomb goes off, sooner if something lights it
     */
    trial({ pos, radius, tier = 1, variant = 'standard', fuseTicks = variant === 'mini' ? BOMB_MINI.fuseTicks : BOMB.fuseTicks }) {
      trialLayer ??= createLayer();
      const extra = { id: state.nextId, phase: 'resting', pos, tier, variant };
      const charge = {
        id: extra.id, tick: state.tick + fuseTicks, spots: [pos], radius, tier, variant, size: bombSize(extra),
        lag: CHAIN.staggerTicks,
      };
      trialLayer.paint([...reported.charges, charge], reported.zones, [...state.bombs, extra],
        (spot, r) => footprints.get(keyOf(spot, r)) ?? footprint(nav, spot, r));
      const { tick } = trialLayer.blasts().find((b) => b.id === extra.id);
      return { ...trialLayer.view, blastIn: tick - state.tick };
    },
  };
  return danger;
}

const shared = new WeakMap(); // arena -> sources -> { nav, danger }

/**
 * The grid and danger map for an arena, built once and shared by every bot on it. Sharing is safe because `update`
 * makes both depend on nothing but the state it is given: never keep an answer from one think to the next.
 * @param {object} arena   an ArenaDef; the same object must be passed each time to share
 * @param {readonly DangerSource[]} [sources]   one constant list, not a new array per call
 */
export function mapsFor(arena, sources = DANGER_SOURCES) {
  let bySources = shared.get(arena);
  if (bySources === undefined) shared.set(arena, bySources = new Map());
  let maps = bySources.get(sources);
  if (maps === undefined) {
    const nav = createNav(arena);
    maps = { nav, danger: createDanger(nav, sources) };
    bySources.set(sources, maps);
  }
  return maps;
}
