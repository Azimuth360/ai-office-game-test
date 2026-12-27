// Reachability checker for arena layouts. Opus-written and protected: report bugs, do not edit.
//
// It walks a player-sized body over a fine lattice using the contract's own rules (`blocksBody`,
// `rampHeightAt`, live solid boxes), so "reachable" means the sim can really walk there. Where the lattice or
// an unwritten rule leaves doubt, the checker says "blocked". A gap of 2 * radius + cell (0.95 m) is always
// found; one between 0.7 m and 0.95 m, or a diagonal squeeze between two corners, may be missed.
//
// Usual use:   assert.deepEqual(checkArenaReach(arena).errors, []);
// Lower level: buildWalkMap(arena, { removed: 'all' }), then spawnProblems(map), map.from(point), drawMap(map).
import { ARENA_RULES, ENUMS, PLAYER, PROPS } from '../../../src/contracts/constants.js';
import { len2 } from '../../../src/contracts/dmath.js';
import {
  blocksBody, boxDistanceXZ, liveSolidBoxes, rampHeightAt, validate,
} from '../../../src/contracts/types.js';

const EPS = 1e-9;
const STEP = PLAYER.stepHeight; // blocksBody fixes the step height, so it is not an option here
const SIM_STRIDE = PLAYER.radius / 4; // longest collision substep a sim body takes
const MAX_SLOPE = 0.6; // rise / run that always meets a ledge cleanly; from about 0.65 on, ramps start to fail
const ROUTE_KINDS = ['floor', 'bridge', 'crumble'];
const REMOVED = ['none', 'routes', 'cover', 'all'];

// Sixteen directions. The knight moves keep path lengths within 3% of straight lines.
const MOVES = [
  [1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1],
  [2, 1], [2, -1], [-2, 1], [-2, -1], [1, 2], [1, -2], [-1, 2], [-1, -2],
];

const fmt = (p) => `(${[p.x, p.y, p.z].map((v) => Math.round(v * 100) / 100).join(', ')})`;
const inXZ = (b, x, z) => x >= b.min.x && x <= b.max.x && z >= b.min.z && z <= b.max.z;
const slopeOf = (r) => (r.max.y - r.min.y) / (r.max[r.rise[1]] - r.min[r.rise[1]]);

/** Bridges and crumble ledges always count as collapsible, even if the data forgot the flag. */
const canFall = (s) => s.destructible || s.kind === 'bridge' || s.kind === 'crumble';

/**
 * Ids of the solids a removal takes away.
 * 'none' | 'routes' (floors, bridges, crumble ledges) | 'cover' (every other destructible) | 'all' |
 * a list of solid ids, as in StageDef.removedSolids. A wrong id throws, so a typo cannot pass a test.
 */
export function removedSolidIds(arena, removed = 'none') {
  if (typeof removed !== 'string') {
    const ids = [...removed];
    for (const id of ids) {
      const def = arena.solids.find((s) => s.id === id);
      if (!def) throw new RangeError(`reach: no solid ${id} in "${arena.id}"`);
      if (!canFall(def)) throw new RangeError(`reach: solid ${id} in "${arena.id}" is permanent`);
    }
    return ids;
  }
  if (!REMOVED.includes(removed)) throw new RangeError(`reach: unknown removal "${removed}"`);
  if (removed === 'none') return [];
  return arena.solids.filter((s) => canFall(s)
    && (removed === 'all' || ROUTE_KINDS.includes(s.kind) === (removed === 'routes'))).map((s) => s.id);
}

/** Everything a body can stand on or bump into. `stand` marks usable tops, `floor` marks real ground. */
function collectBoxes(arena, removed, state) {
  if (state && removed !== 'none') throw new RangeError('reach: pass either state or removed, not both');
  const live = state ?? { solids: removedSolidIds(arena, removed).map((id) => ({ id, stage: 'gone' })) };
  const boxes = [];
  for (const def of arena.solids) {
    const [box] = liveSolidBoxes({ solids: [def] }, live);
    if (box) boxes.push({ min: box.min, max: box.max, stand: true, floor: ROUTE_KINDS.includes(def.kind) });
  }
  const looseGone = removed === 'cover' || removed === 'all';
  const crates = state ? state.crates.filter((c) => c.alive) : looseGone ? [] : arena.crates;
  for (const { pos } of crates) {
    boxes.push({
      min: { x: pos.x - 0.5, y: pos.y, z: pos.z - 0.5 }, max: { x: pos.x + 0.5, y: pos.y + 1, z: pos.z + 0.5 },
      stand: true, floor: false,
    });
  }
  // No contract says how props collide. Blocking walkers and never carrying them is the careful reading.
  const props = state ? state.props.filter((p) => p.status !== 'spent') : looseGone ? [] : arena.props;
  for (const { kind, pos } of props) {
    const { radius: r, height } = PROPS[kind];
    boxes.push({
      min: { x: pos.x - r, y: pos.y, z: pos.z - r }, max: { x: pos.x + r, y: pos.y + height, z: pos.z + r },
      stand: false, floor: false,
    });
  }
  return boxes;
}

/** Smallest-first queue of node indices, ordered by distance and then by index. */
function createQueue(dist) {
  const heap = [];
  const keys = [];
  const before = (a, b) => keys[a] < keys[b] || (keys[a] === keys[b] && heap[a] < heap[b]);
  const swap = (a, b) => { [heap[a], heap[b]] = [heap[b], heap[a]]; [keys[a], keys[b]] = [keys[b], keys[a]]; };
  return {
    push(node) {
      let i = heap.push(node) - 1;
      keys.push(dist[node]);
      while (i > 0) {
        const up = (i - 1) >> 1;
        if (!before(i, up)) break;
        swap(i, up);
        i = up;
      }
    },
    /** @returns {number} the next node, or -1 when empty. Outdated entries are skipped. */
    pop() {
      while (heap.length) {
        const node = heap[0];
        const key = keys[0];
        swap(0, heap.length - 1);
        heap.pop();
        keys.pop();
        for (let i = 0; ;) {
          let next = i;
          if (2 * i + 1 < heap.length && before(2 * i + 1, next)) next = 2 * i + 1;
          if (2 * i + 2 < heap.length && before(2 * i + 2, next)) next = 2 * i + 2;
          if (next === i) break;
          swap(i, next);
          i = next;
        }
        if (key === dist[node]) return node;
      }
      return -1;
    },
  };
}

/**
 * Builds the layered walk map of an arena. Spots are keyed by position and height, so the floor under a
 * bridge and the deck above it are separate places. Drops are one-way links. Voids are never crossed.
 *
 * @param {object} arena an ArenaDef
 * @param {object} [options]
 * @param {'none'|'routes'|'cover'|'all'|Iterable<number>} [options.removed] see `removedSolidIds`.
 *   'cover' and 'all' also clear crates and props. A list of ids leaves them in place.
 * @param {object|null} [options.state] a SimState instead of `removed`; toppled pillars count as lying down
 * @param {string[]} [options.avoid] hazard kinds a body may never touch, even when they are periodic
 * @param {number} [options.cell] lattice spacing in metres
 * @param {number} [options.radius] body radius
 * @param {number} [options.height] body height
 */
export function buildWalkMap(arena, {
  removed = 'none', state = null, avoid = ['lava'], cell = 0.25, radius = PLAYER.radius, height = PLAYER.height,
} = {}) {
  for (const [name, v] of [['cell', cell], ['radius', radius], ['height', height]]) {
    if (!(Number.isFinite(v) && v > 0)) throw new RangeError(`reach: ${name} must be a positive number`);
  }
  for (const kind of avoid) {
    if (!ENUMS.HazardKind.includes(kind)) throw new RangeError(`reach: unknown hazard kind "${kind}"`);
  }
  const boxes = collectBoxes(arena, removed, state);
  const deadly = arena.hazards.filter((h) => avoid.includes(h.kind));

  // Lattice points are multiples of `cell`, so a layout mirrored about the origin gets a mirrored lattice.
  const ix0 = Math.ceil((arena.boundsMin.x + radius) / cell - EPS);
  const iz0 = Math.ceil((arena.boundsMin.z + radius) / cell - EPS);
  const cols = Math.max(0, Math.floor((arena.boundsMax.x - radius) / cell + EPS) - ix0 + 1);
  const rows = Math.max(0, Math.floor((arena.boundsMax.z - radius) / cell + EPS) - iz0 + 1);
  const columnOf = (ix, iz) => (ix < ix0 || iz < iz0 || ix >= ix0 + cols || iz >= iz0 + rows
    ? -1 : (iz - iz0) * cols + ix - ix0);

  // Each 1 m tile knows every shape that can matter to a move starting inside it.
  const margin = radius + 3 * cell;
  const tiles = new Map();
  const near = (x, z) => {
    const tx = Math.floor(x);
    const tz = Math.floor(z);
    const key = `${tx},${tz}`;
    let tile = tiles.get(key);
    if (!tile) {
      const touches = (b) => b.min.x <= tx + 1 + margin && b.max.x >= tx - margin
        && b.min.z <= tz + 1 + margin && b.max.z >= tz - margin;
      tile = { boxes: boxes.filter(touches), ramps: arena.ramps.filter(touches), deadly: deadly.filter(touches) };
      tiles.set(key, tile);
    }
    return tile;
  };

  /** Highest surface within a step of the feet, or null. The contract's `groundHeightAt`, with crates always in. */
  const groundAt = (tile, x, z, feetY) => {
    const limit = feetY + STEP;
    let best = null;
    for (const b of tile.boxes) {
      if (b.stand && b.max.y <= limit && (best === null || b.max.y > best) && inXZ(b, x, z)) best = b.max.y;
    }
    for (const r of tile.ramps) {
      if (!inXZ(r, x, z)) continue;
      const y = rampHeightAt(r, x, z);
      if (y <= limit && (best === null || y > best)) best = y;
    }
    return best;
  };

  const inBody = (b, y) => b.max.y > y + STEP && b.min.y < y + height;

  /** A body centred here has headroom, is not inside a shape or the wedge under a ramp, and is not in a hazard. */
  const fits = (tile, x, z, y) => y > arena.killY
    && !tile.boxes.some((b) => inBody(b, y) && inXZ(b, x, z))
    && !tile.ramps.some((r) => r.min.y < y + height && inXZ(r, x, z) && rampHeightAt(r, x, z) > y + STEP)
    && !tile.deadly.some((h) => h.max.y > y && h.min.y < y + height && boxDistanceXZ(h, x, z) < radius);

  /** Feet height once a body released at y has fallen and stepped up as far as it will, or null. */
  const settle = (tile, x, z, y) => {
    let feet = groundAt(tile, x, z, y);
    for (let up = feet; up !== null; up = groundAt(tile, x, z, feet)) {
      if (up === feet) break;
      feet = up;
    }
    return feet !== null && fits(tile, x, z, feet) ? feet : null;
  };

  /**
   * How far a ramp's height changes over one sim substep. Both step-height tests keep this much in hand, so the
   * answer never depends on where a running player's steps happen to land.
   */
  const lagAt = (tile, x, z, y) => {
    let slope = 0;
    for (const r of tile.ramps) {
      if (inXZ(r, x, z) && Math.abs(rampHeightAt(r, x, z) - y) < EPS) slope = Math.max(slope, slopeOf(r));
    }
    return slope * SIM_STRIDE;
  };

  const stride = Math.min(radius / 4, SIM_STRIDE);
  const from = { x: 0, z: 0 };
  const to = { x: 0, z: 0 };
  const corner = { x: 0, z: 0 };

  /** A substep must work in one go and split by axis in either order, however the sim chooses to slide. */
  const blocked = (b, feetY, tall) => {
    if (b.max.y <= feetY + STEP || b.min.y >= feetY + tall) return false;
    if (from.x === to.x || from.z === to.z) return blocksBody(b, from, to, radius, feetY, tall);
    corner.x = to.x;
    corner.z = from.z;
    if (blocksBody(b, from, corner, radius, feetY, tall) || blocksBody(b, corner, to, radius, feetY, tall)) return true;
    corner.x = from.x;
    corner.z = to.z;
    return blocksBody(b, from, corner, radius, feetY, tall) || blocksBody(b, corner, to, radius, feetY, tall);
  };

  /** Walks a short straight line under contract collision. @returns {number|null} final feet height */
  const walk = (x0, z0, y0, x1, z1) => {
    const tile = near(x0, z0);
    const length = len2(x1 - x0, z1 - z0);
    let parts = 1;
    while (length / parts > stride) parts *= 2;
    let y = y0;
    from.x = x0;
    from.z = z0;
    for (let k = 1; k <= parts; k++) {
      to.x = x0 + ((x1 - x0) * k) / parts;
      to.z = z0 + ((z1 - z0) * k) / parts;
      const lag = lagAt(tile, from.x, from.z, y);
      for (const b of tile.boxes) if (blocked(b, y - lag, height + lag)) return null;
      const ground = groundAt(tile, to.x, to.z, y);
      if (ground === null || !fits(tile, to.x, to.z, ground)) return null;
      if (ground > y && ground + lagAt(tile, to.x, to.z, ground) > y + STEP) return null;
      y = ground;
      from.x = to.x;
      from.z = to.z;
    }
    return settle(tile, x1, z1, y);
  };

  // Nodes: every height a body can rest at, for every lattice column.
  const first = new Int32Array(cols * rows + 1);
  const nodes = []; // {x, y, z, clear, floor}
  for (let c = 0; c < cols * rows; c++) {
    first[c] = nodes.length;
    const x = (ix0 + (c % cols)) * cell;
    const z = (iz0 + Math.floor(c / cols)) * cell;
    const tile = near(x, z);
    const tops = tile.boxes.filter((b) => b.stand && inXZ(b, x, z)).map((b) => ({ y: b.max.y, floor: b.floor }));
    for (const r of tile.ramps) if (inXZ(r, x, z)) tops.push({ y: rampHeightAt(r, x, z), floor: true });
    for (const y of [...new Set(tops.map((t) => t.y))].sort((a, b) => a - b)) {
      if (settle(tile, x, z, y) !== y) continue;
      nodes.push({
        x, y, z,
        // A body that just dropped beside a wall may overlap it. It can leave, but nobody can walk in.
        clear: !tile.boxes.some((b) => inBody(b, y) && boxDistanceXZ(b, x, z) < radius - EPS),
        floor: tops.some((t) => t.floor && t.y === y),
      });
    }
  }
  first[cols * rows] = nodes.length;
  const nodeIn = (column, y) => {
    if (column < 0 || y === null) return -1;
    for (let i = first[column]; i < first[column + 1]; i++) if (Math.abs(nodes[i].y - y) < EPS) return i;
    return -1;
  };

  // Links, stored once forwards and once backwards.
  const links = nodes.map((n) => {
    const ix = Math.round(n.x / cell);
    const iz = Math.round(n.z / cell);
    const out = [];
    for (const [dx, dz] of MOVES) {
      const column = columnOf(ix + dx, iz + dz);
      if (column < 0 || first[column] === first[column + 1]) continue;
      const target = nodeIn(column, walk(n.x, n.z, n.y, (ix + dx) * cell, (iz + dz) * cell));
      if (target >= 0) out.push({ node: target, length: len2(dx, dz) * cell });
    }
    return out;
  });
  const backLinks = nodes.map(() => []);
  links.forEach((out, i) => { for (const l of out) backLinks[l.node].push(i); });

  /** Where a body released at a point comes to rest, or null over a void, inside a shape or out of bounds. */
  const restAt = (p) => {
    if (p.x < arena.boundsMin.x || p.x > arena.boundsMax.x || p.z < arena.boundsMin.z || p.z > arena.boundsMax.z) {
      return null;
    }
    const y = settle(near(p.x, p.z), p.x, p.z, p.y);
    return y === null ? null : { x: p.x, y, z: p.z };
  };

  /** Lattice nodes joined to a resting point by one short walk, outwards or inwards. */
  const joined = (rest, inwards) => {
    const out = [];
    const ix = Math.round(rest.x / cell);
    const iz = Math.round(rest.z / cell);
    for (let dz = -1; dz <= 1; dz++) {
      for (let dx = -1; dx <= 1; dx++) {
        const column = columnOf(ix + dx, iz + dz);
        if (column < 0) continue;
        const x = (ix + dx) * cell;
        const z = (iz + dz) * cell;
        const length = len2(x - rest.x, z - rest.z);
        if (!inwards) {
          const node = nodeIn(column, walk(rest.x, rest.z, rest.y, x, z));
          if (node >= 0) out.push({ node, length });
          continue;
        }
        for (let i = first[column]; i < first[column + 1]; i++) {
          const y = walk(x, z, nodes[i].y, rest.x, rest.z);
          if (y !== null && Math.abs(y - rest.y) < EPS) out.push({ node: i, length });
        }
      }
    }
    return out;
  };

  const map = {
    arena, boxes, cell, radius, height, nodes, links, restAt,

    /** True when a body can stand at exactly this point without touching anything. */
    isClear(p) {
      const rest = restAt(p);
      return rest !== null && Math.abs(rest.y - p.y) < 1e-6
        && !near(p.x, p.z).boxes.some((b) => inBody(b, rest.y) && boxDistanceXZ(b, p.x, p.z) < radius - EPS);
    },

    /**
     * Floods outwards from a point.
     * `dist[i]` is the walking distance to `map.nodes[i]`, Infinity when unreachable.
     */
    from(point) {
      const dist = new Float64Array(nodes.length).fill(Infinity);
      const queue = createQueue(dist);
      const relax = (node, d) => { if (d < dist[node]) { dist[node] = d; queue.push(node); } };
      const start = restAt(point);
      if (start) for (const l of joined(start, false)) relax(l.node, l.length);
      for (let i = queue.pop(); i >= 0; i = queue.pop()) for (const l of links[i]) relax(l.node, dist[i] + l.length);
      const distanceTo = (p) => {
        const rest = restAt(p);
        let best = Infinity;
        if (rest) for (const l of joined(rest, true)) best = Math.min(best, dist[l.node] + l.length);
        return best;
      };
      return { start, dist, distanceTo, reaches: (p) => distanceTo(p) < Infinity };
    },

    /** Marks every node that can walk or drop to at least one of the points. @returns {Uint8Array} */
    canReachAny(points) {
      const ok = new Uint8Array(nodes.length);
      const stack = [];
      const mark = (i) => { if (!ok[i]) { ok[i] = 1; stack.push(i); } };
      for (const p of points) {
        const rest = restAt(p);
        if (rest) for (const l of joined(rest, true)) mark(l.node);
      }
      while (stack.length) for (const i of backLinks[stack.pop()]) mark(i);
      return ok;
    },

    /** Index of the node nearest below a released body at a lattice position, or -1. */
    landingNode(p) {
      const rest = restAt(p);
      return rest === null ? -1 : nodeIn(columnOf(Math.round(p.x / cell), Math.round(p.z / cell)), rest.y);
    },
  };
  return map;
}

/** Party spawns, then rival spawns, with the names used in messages. */
const namedSpawns = (arena) => [
  ...arena.spawns.map((pos, i) => ({ pos, name: `spawn ${i}` })),
  ...arena.rivalSpawns.map((pos, i) => ({ pos, name: `rival spawn ${i}` })),
];

/** Core rule: every spawn is a clear standing place, and every spawn can walk to every other. */
function spawnReport(map) {
  const spawns = namedSpawns(map.arena);
  const errors = [];
  for (const s of spawns) {
    if (!map.isClear(s.pos)) errors.push(`${s.name} ${fmt(s.pos)} is not a clear standing place`);
  }
  const floods = spawns.map((s) => map.from(s.pos));
  spawns.forEach((a, i) => spawns.forEach((b, j) => {
    if (i !== j && !floods[i].reaches(b.pos)) errors.push(`${a.name} ${fmt(a.pos)} cannot walk to ${b.name} ${fmt(b.pos)}`);
  }));
  return { errors, floods };
}

/**
 * The spawn rule alone, for one map. Use it for special cases such as high tide:
 * `spawnProblems(buildWalkMap(arena, { avoid: ['lava', 'tide'] }))`.
 * @returns {string[]} empty when every spawn is clear and all spawns reach each other
 */
export const spawnProblems = (map) => spawnReport(map).errors;

/** Groups marked nodes into connected patches, largest first. */
function patches(map, marked) {
  const beside = map.nodes.map(() => []);
  map.links.forEach((out, i) => {
    if (marked[i]) for (const l of out) if (marked[l.node]) { beside[i].push(l.node); beside[l.node].push(i); }
  });
  const seen = new Uint8Array(map.nodes.length);
  const found = [];
  for (let i = 0; i < seen.length; i++) {
    if (!marked[i] || seen[i]) continue;
    const stack = [i];
    let size = 0;
    seen[i] = 1;
    while (stack.length) {
      size += 1;
      for (const j of beside[stack.pop()]) if (!seen[j]) { seen[j] = 1; stack.push(j); }
    }
    const { x, y, z } = map.nodes[i];
    found.push({ at: { x, y, z }, area: size * map.cell * map.cell });
  }
  return found.sort((a, b) => b.area - a.area);
}

const describe = (p) => `${fmt(p.at)}, about ${Math.round(p.area * 10) / 10} m2`;

/** Nodes any of the floods reached. */
const reachedBy = (map, floods) => Uint8Array.from(map.nodes, (_, i) => (floods.some((f) => f.dist[i] < Infinity) ? 1 : 0));

/**
 * Walking distance from each party spawn to the middle of the arena.
 * The goal is the reachable ground nearest to `center`, on any layer, so a pillar may stand in the middle.
 * @returns {{distances: number[], spread: number}} `spread` is longest / shortest - 1, Infinity if any fails
 */
export function spawnFairness(map, { center = { x: 0, z: 0 }, floods = map.arena.spawns.map(map.from) } = {}) {
  const off = map.nodes.map((n, i) => (n.clear && floods.every((f) => f.dist[i] < Infinity)
    ? len2(n.x - center.x, n.z - center.z) : Infinity));
  const nearest = off.reduce((a, b) => Math.min(a, b), Infinity);
  if (nearest === Infinity) return { distances: floods.map(() => Infinity), spread: Infinity };
  const distances = floods.map((f) => off.reduce(
    (best, d, i) => (d <= nearest + map.cell && f.dist[i] < best ? f.dist[i] : best), Infinity,
  ));
  const shortest = Math.max(Math.min(...distances), map.cell); // a spawn on the goal itself must not divide by 0
  return { distances, spread: Math.max(0, Math.max(...distances) / shortest - 1) };
}

/** Node indices on top of a solid. */
const nodesOn = (map, s) => map.nodes.flatMap((n, i) => (Math.abs(n.y - s.max.y) < 1e-6 && inXZ(s, n.x, n.z) ? [i] : []));

/** True when a bridge can be walked on and off, both ways, through the middle half of two opposite sides. */
function bridgeJoins(map, deck) {
  const onDeck = new Set(nodesOn(map, deck));
  const sides = new Set();
  for (const i of onDeck) {
    for (const l of map.links[i]) {
      if (onDeck.has(l.node) || !map.links[l.node].some((back) => back.node === i)) continue;
      const exit = map.nodes[l.node];
      for (const [across, along] of [['x', 'z'], ['z', 'x']]) {
        const middle = (deck.min[along] + deck.max[along]) / 2;
        if (Math.abs(exit[along] - middle) > (deck.max[along] - deck.min[along]) / 4) continue;
        if (exit[across] < deck.min[across]) sides.add(`-${across}`);
        if (exit[across] > deck.max[across]) sides.add(`+${across}`);
      }
    }
  }
  return (sides.has('-x') && sides.has('+x')) || (sides.has('-z') && sides.has('+z'));
}

/**
 * The full suite for a showcase arena.
 *
 * Passes: `intact` (everything present), `destroyed` (every destructible solid, crate and prop gone), and
 * `openCover` (cover, crates and props gone, bridges standing), the kindest state, used to judge loot and floors.
 *
 * @param {object} arena an ArenaDef
 * @param {object} [options] `avoid`, `cell`, `radius` and `height` go to `buildWalkMap`, plus:
 * @param {number} [options.maxSpread] fairness limit, measured intact
 * @param {{x: number, z: number}} [options.center] the middle used for fairness
 * @param {number} [options.minCoverage] share of the ground each party spawn must reach in both passes
 * @param {boolean} [options.allowTraps] report places with no way back to a spawn as warnings only
 * @param {number[]} [options.ignoreSolids] ids of floors or bridges that are meant to be unreachable or dead ends
 * @returns {{ok: boolean, errors: string[], warnings: string[], fairness: object, coverage: object, maps: object}}
 */
export function checkArenaReach(arena, {
  maxSpread = 0.15, center = { x: 0, z: 0 }, minCoverage = 0.35, allowTraps = false, ignoreSolids = [], ...mapOptions
} = {}) {
  const shape = validate('ArenaDef', arena);
  if (shape.length) {
    return { ok: false, errors: shape.map((e) => `schema: ${e}`), warnings: [], fairness: null, coverage: null, maps: null };
  }
  for (const key of ['removed', 'state']) {
    if (key in mapOptions) throw new RangeError(`reach: checkArenaReach sets "${key}" itself; use buildWalkMap`);
  }
  const errors = [];
  const warnings = [];
  const maps = {
    intact: buildWalkMap(arena, { ...mapOptions, removed: 'none' }),
    openCover: buildWalkMap(arena, { ...mapOptions, removed: 'cover' }),
    destroyed: buildWalkMap(arena, { ...mapOptions, removed: 'all' }),
  };
  const allSpawns = namedSpawns(arena).map((s) => s.pos);
  const party = arena.spawns.length;
  const coverage = {};
  const reached = {};
  let fairness = null;

  // Every spawn reaches every other, and enough of the ground, in both required passes.
  for (const pass of ['intact', 'destroyed']) {
    const map = maps[pass];
    const { errors: found, floods } = spawnReport(map);
    errors.push(...found.map((e) => `${pass}: ${e}`));
    reached[pass] = reachedBy(map, floods);
    const ground = map.nodes.flatMap((n, i) => (n.floor && n.clear ? [i] : []));
    coverage[pass] = ground.length === 0 ? 0 : Math.min(...floods.slice(0, party)
      .map((f) => ground.filter((i) => f.dist[i] < Infinity).length / ground.length));
    if (coverage[pass] < minCoverage) {
      errors.push(`${pass}: a spawn reaches only ${Math.round(coverage[pass] * 100)}% of the ground, need ${Math.round(minCoverage * 100)}%`);
    }
    if (pass === 'intact') fairness = spawnFairness(map, { center, floods: floods.slice(0, party) });
  }
  reached.openCover = reachedBy(maps.openCover, allSpawns.map(maps.openCover.from));
  if (fairness.spread > maxSpread) {
    errors.push(`intact: walking distances to the centre are uneven: ${fairness.distances.map((d) => Math.round(d * 10) / 10).join(', ')} m`);
  }

  // Nobody gets stuck: not by walking or dropping, and not when the floor or cover under them disappears.
  const visited = Object.keys(maps).flatMap((k) => maps[k].nodes.filter((_, i) => reached[k][i]));
  for (const pass of ['intact', 'destroyed']) {
    const map = maps[pass];
    const home = map.canReachAny(allSpawns);
    const stuck = new Uint8Array(map.nodes.length);
    reached[pass].forEach((r, i) => { if (r && !home[i]) stuck[i] = 1; });
    if (pass === 'destroyed') {
      for (const p of visited) {
        const i = map.landingNode(p);
        if (i >= 0 && !home[i]) stuck[i] = 1;
      }
    }
    for (const p of patches(map, stuck)) {
      (allowTraps ? warnings : errors).push(`${pass}: no way back to any spawn from ${describe(p)}`);
    }
  }

  for (const r of arena.ramps) {
    if (slopeOf(r) > MAX_SLOPE + EPS) {
      warnings.push(`ramp ${r.id} is steep: rise / run is ${Math.round(slopeOf(r) * 100) / 100}, keep it at ${MAX_SLOPE} or less`);
    }
  }

  // Ground that no spawn reaches, even with all cover cleared away.
  const best = maps.openCover;
  const seen = Uint8Array.from(reached.openCover);
  maps.intact.nodes.forEach((n, i) => {
    const j = reached.intact[i] ? best.landingNode(n) : -1;
    if (j >= 0) seen[j] = 1;
  });
  const skipped = new Set(arena.solids.filter((s) => ignoreSolids.includes(s.id)).flatMap((s) => nodesOn(best, s)));
  const lost = Uint8Array.from(best.nodes, (n, i) => (n.floor && n.clear && !seen[i] && !skipped.has(i) ? 1 : 0));
  for (const p of patches(best, lost)) {
    (p.area >= ARENA_RULES.minLevelArea ? errors : warnings).push(`no spawn can ever reach the ground at ${describe(p)}`);
  }
  for (const s of arena.solids) {
    if (!ROUTE_KINDS.includes(s.kind) || ignoreSolids.includes(s.id)) continue;
    const top = nodesOn(best, s);
    const label = `${s.kind} ${s.id}`;
    if (top.length === 0) {
      if (s.kind !== 'floor') errors.push(`${label} has no walkable top`);
    } else if (!top.some((i) => seen[i])) errors.push(`${label} (top at ${s.max.y} m) cannot be reached`);
    else if (s.kind === 'bridge' && !bridgeJoins(best, s)) errors.push(`${label} is a dead end: it does not join on two opposite sides`);
  }

  // Every crate's loot can be collected at some point.
  for (const c of arena.crates) {
    const rest = best.restAt(c.pos);
    if (rest === null) errors.push(`crate ${c.id} ${fmt(c.pos)} has no usable floor under it`);
    else if (!best.nodes.some((n, i) => seen[i] && Math.abs(n.y - rest.y) <= STEP
      && len2(n.x - rest.x, n.z - rest.z) <= 0.5)) errors.push(`crate ${c.id} ${fmt(c.pos)}: its loot can never be reached`);
  }
  return { ok: errors.length === 0, errors, warnings, fairness, coverage, maps };
}

/**
 * Text plan of a map for debugging, one character per `every` lattice points (1 m by default). North is -z.
 * Digit: height in whole metres of the highest place reached. `x`: standable but not reached.
 * `#`: solid, no room to stand. Space: void. `maxY` hides upper layers, to look under bridges.
 */
export function drawMap(map, { from = map.arena.spawns[0], maxY = Infinity, every = Math.max(1, Math.round(1 / map.cell)) } = {}) {
  const { dist } = map.from(from);
  const { boundsMin, boundsMax } = map.arena;
  const best = new Map();
  map.nodes.forEach((n, i) => {
    if (n.y > maxY) return;
    const key = `${Math.round(n.x / map.cell)},${Math.round(n.z / map.cell)}`;
    const mark = dist[i] < Infinity ? String(Math.min(9, Math.max(0, Math.floor(n.y + EPS)))) : 'x';
    if (mark !== 'x' || !best.has(key)) best.set(key, mark); // nodes in a column are sorted upwards
  });
  const first = (v) => Math.ceil(v / map.cell / every) * every;
  const lines = [];
  for (let iz = first(boundsMin.z); iz * map.cell <= boundsMax.z; iz += every) {
    let line = '';
    for (let ix = first(boundsMin.x); ix * map.cell <= boundsMax.x; ix += every) {
      const covered = map.boxes.some((b) => inXZ(b, ix * map.cell, iz * map.cell));
      line += best.get(`${ix},${iz}`) ?? (covered ? '#' : ' ');
    }
    lines.push(line);
  }
  return lines.join('\n');
}
