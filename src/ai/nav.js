// OPUS PACK (B1). Protected: report a bug here, do not edit.
// The layered walk grid that every bot plans on.
//
// - A cell is a place to stand, keyed by lattice column and layer. The floor under a bridge, the deck above it and
//   the top of a crate are different cells.
// - Cell numbers never change. Every surface that could ever exist (standing or toppled pillars, crate tops) gets
//   its cells up front, and `open` says which ones can be stood on right now.
// - Everything here is a pure function of the arena and the state passed to `sync`. How it got there does not
//   matter, so two bots, two peers or a replay always see the same grid.
// - Collision follows src/sim/collision.js: `blocksBody` for walls, solid ramp sides, 0.3 m steps. In doubt, no link.
//
// Bombs and players are not in the grid. Resting bombs are in danger.js (`canStep`).
import { GRAVITY, PLAYER, PROPS, TICK_RATE } from '../contracts/constants.js';
import { len2 } from '../contracts/dmath.js';
import {
  blocksBody, boxDistanceXZ, rampHeightAt, solidBoxAt,
} from '../contracts/types.js';

export const CELL_SIZE = 0.5;

/** Link kinds. A risky drop could overshoot into a void or lava at a run. */
export const LINK = Object.freeze({ WALK: 0, DROP: 1, RISKY_DROP: 2 });

/** Every cell has eight link slots, one per direction, in this order. */
export const DIRECTIONS = Object.freeze([
  [1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1],
].map((d) => Object.freeze(d)));

const EPS = 1e-9;
const STEP = PLAYER.stepHeight;
const { radius: RADIUS, height: HEIGHT } = PLAYER;
const STRIDE = RADIUS / 4; // longest collision substep a body takes in the sim
const FOOTING = 0.1; // a cell keeps this far from edges, so rounding or a sloppy stop never drops a body off one
const SPARE = 0.01; // metres kept free between a standing body and a wall
const RIM_COST = 0.5; // metres added for stepping next to a void
const RISK_COST = 20; // metres added for a risky drop, so it is the last resort
const FASTEST_WALK = PLAYER.speed + PLAYER.speedPerUp * PLAYER.maxSpeedUps;

// Where a body cannot stand in the middle of a cell, these offsets are tried. Points then lie every sixth of a metre,
// so a straight gap of 0.9 m is always found, although the lattice is 0.5 m.
const N = CELL_SIZE / 3;
const NUDGES = [[0, 0], [N, 0], [-N, 0], [0, N], [0, -N], [N, N], [N, -N], [-N, N], [-N, -N]];
const NUDGE_LENGTH = N * Math.SQRT2;

const LONGEST_WALK = CELL_SIZE * Math.SQRT2 + 2 * NUDGE_LENGTH;
const TILE_MARGIN = LONGEST_WALK + RADIUS + 0.25;
const CELL_TOUCH = RADIUS + NUDGE_LENGTH + FOOTING + 0.05; // a changed box can alter cells this far away,
const LINK_TOUCH = LONGEST_WALK + RADIUS + 0.05; // and links this far away

const inXZ = (b, x, z) => x >= b.min.x && x <= b.max.x && z >= b.min.z && z <= b.max.z;
const slopeOf = (r) => (r.max.y - r.min.y) / (r.max[r.rise[1]] - r.min[r.rise[1]]);
const crateBox = ({ x, y, z }) => ({ min: { x: x - 0.5, y, z: z - 0.5 }, max: { x: x + 0.5, y: y + 1, z: z + 0.5 } });
const sameBox = (a, b) => ['x', 'y', 'z'].every((k) => a.min[k] === b.min[k] && a.max[k] === b.max[k]);
const fallSeconds = (height) => Math.sqrt((2 * height) / GRAVITY);

/**
 * @typedef {{x: number, y: number, z: number}} Vec3
 *
 * @typedef {object} Shape   something solid right now
 * @property {Vec3} min
 * @property {Vec3} max
 * @property {boolean} stand   its top can be stood on
 * @property {boolean} occludes   stops blasts: solids do, crates, props and ramps do not
 * @property {object|null} ramp   the RampDef, when it is one
 *
 * @typedef {object} Nav
 * @property {object} arena
 * @property {number} count   number of cells
 * @property {number} version   goes up whenever the grid changes. Only for "did it change?", never for decisions.
 * @property {Float64Array} x   standing point of each cell; may shift by up to 0.24 m when things break
 * @property {Float64Array} y   feet height
 * @property {Float64Array} z
 * @property {Uint8Array} open   1 where a body can stand now without touching a wall
 * @property {Uint8Array} rim   1 where one of the eight neighbours is a void or lava
 * @property {Int32Array} to   `to[cell * 8 + d]` is the cell reached in direction d, or -1
 * @property {Float64Array} len   metres of walking that link takes at PLAYER.speed, fall time included
 * @property {Float64Array} cost   len plus penalties for rims and risky drops; use it to choose, `len` for time
 * @property {Uint8Array} kind   a LINK
 * @property {Shape[]} walls   current boxes of all solids, crates and props
 * @property {Shape[]} occluders   the walls that stop a blast: solids only
 * @property {(state: object|null) => boolean} sync   call before reading; true if the grid changed
 * @property {(pos: Vec3) => number} cellAt   the cell a body at `pos` should plan from, or -1
 * @property {(x: number, z: number, fromY: number) => number|null} groundAt   the contract's groundHeightAt, fast
 * @property {(x: number, z: number, reach: number, visit: (cell: number) => void) => void} forEachNear
 *   open cells whose column lies within a square of half side `reach`, in cell order
 */

/**
 * Builds the grid for a pristine arena. Takes some tens of milliseconds on a 36 m arena, so share it: see
 * `mapsFor` in danger.js.
 * @param {object} arena   an ArenaDef
 * @returns {Nav}
 */
export function createNav(arena) {
  const ramps = arena.ramps.map((ramp) => ({ min: ramp.min, max: ramp.max, stand: true, occludes: false, ramp }));
  const lava = arena.hazards.filter((h) => h.kind === 'lava');

  // Lattice points are multiples of the cell size, so mirrored arenas get mirrored grids.
  const ix0 = Math.ceil((arena.boundsMin.x + RADIUS) / CELL_SIZE - EPS);
  const iz0 = Math.ceil((arena.boundsMin.z + RADIUS) / CELL_SIZE - EPS);
  const cols = Math.max(0, Math.floor((arena.boundsMax.x - RADIUS) / CELL_SIZE + EPS) - ix0 + 1);
  const rows = Math.max(0, Math.floor((arena.boundsMax.z - RADIUS) / CELL_SIZE + EPS) - iz0 + 1);
  const columnOf = (ix, iz) => (ix < ix0 || iz < iz0 || ix >= ix0 + cols || iz >= iz0 + rows
    ? -1 : (iz - iz0) * cols + ix - ix0);

  // ---- What is solid now ----

  /** Every solid thing in a state, by a key that lasts. `null` means the pristine arena. */
  function shapesIn(state) {
    const shapes = new Map();
    const add = (key, box, stand, occludes) => shapes.set(key, { min: box.min, max: box.max, stand, occludes, ramp: null });
    const solidStates = new Map((state ? state.solids : []).map((s) => [s.id, s]));
    for (const def of arena.solids) {
      const box = solidBoxAt(def, solidStates.get(def.id) ?? null);
      if (box !== null) add(`solid ${def.id}`, box, true, true);
    }
    for (const c of state ? state.crates : arena.crates) if (!state || c.alive) add(`crate ${c.id}`, crateBox(c.pos), true, false);
    for (const p of state ? state.props : arena.props) {
      if (state && p.status === 'spent') continue;
      const { radius: r, height } = PROPS[p.kind];
      const { x, y, z } = p.pos;
      add(`prop ${p.id}`, { min: { x: x - r, y, z: z - r }, max: { x: x + r, y: y + height, z: z + r } }, false, false);
    }
    return shapes;
  }

  let shapes = shapesIn(null);
  let solidNow = []; // the shapes and ramps as one list
  let seen = null; // the fields of the last state that shapesIn depends on

  // Each 1 m tile lists every shape that can matter to a move starting inside it.
  const tiles = new Map();
  function tileAt(x, z) {
    const tx = Math.floor(x);
    const tz = Math.floor(z);
    const key = (tx + 4096) * 8192 + tz + 4096;
    let tile = tiles.get(key);
    if (tile === undefined) {
      const touches = (b) => b.min.x <= tx + 1 + TILE_MARGIN && b.max.x >= tx - TILE_MARGIN
        && b.min.z <= tz + 1 + TILE_MARGIN && b.max.z >= tz - TILE_MARGIN;
      tile = { shapes: solidNow.filter(touches), lava: lava.filter(touches) };
      tiles.set(key, tile);
    }
    return tile;
  }

  const topAt = (s, x, z) => (s.ramp === null ? s.max.y : rampHeightAt(s.ramp, x, z));

  /** Highest surface at most one step above the feet, or null over a void. */
  function groundIn(tile, x, z, feet) {
    let best = null;
    for (const s of tile.shapes) {
      if (!s.stand || !inXZ(s, x, z)) continue;
      const top = topAt(s, x, z);
      if (top <= feet + STEP && (best === null || top > best)) best = top;
    }
    return best;
  }

  const inLava = (tile, x, z, feet) => tile.lava.some((h) => h.max.y > feet && h.min.y < feet + HEIGHT
    && boxDistanceXZ(h, x, z) < RADIUS);

  /** True when a shape is a wall, not a step or an overpass, for a body with these feet. */
  const isWall = (s, x, z, feet) => s.min.y < feet + HEIGHT && topAt(s, x, z) > feet + STEP;

  /** The body's centre is not inside anything, and it is not in lava. */
  const fits = (tile, x, z, feet) => feet > arena.killY && !inLava(tile, x, z, feet)
    && !tile.shapes.some((s) => inXZ(s, x, z) && isWall(s, x, z, feet));

  /** Nothing touches a body standing here, with a little to spare so that rounding cannot matter. */
  const isClear = (tile, x, z, feet) => fits(tile, x, z, feet)
    && !tile.shapes.some((s) => isWall(s, x, z, feet) && boxDistanceXZ(s, x, z) < RADIUS + SPARE);

  /** The surface goes on a little in every direction. */
  function hasFooting(tile, x, z, feet) {
    for (let d = 0; d < 4; d++) {
      const ground = groundIn(tile, x + DIRECTIONS[d][0] * FOOTING, z + DIRECTIONS[d][1] * FOOTING, feet);
      if (ground === null || ground < feet - FOOTING) return false;
    }
    return true;
  }

  // ---- Cells ----

  const first = new Int32Array(cols * rows + 1);
  const layerY = []; // height of the layer at the middle of the column
  const layerRamp = []; // the RampDef the layer lies on, or null
  {
    const surfaces = [...ramps];
    for (const def of arena.solids) {
      surfaces.push({ min: def.min, max: def.max, ramp: null });
      if (!def.toppleable) continue;
      for (const toppleDir of ['+x', '-x', '+z', '-z']) {
        surfaces.push({ ...solidBoxAt(def, { stage: 'toppled', toppleDir }), ramp: null });
      }
    }
    for (const c of arena.crates) surfaces.push({ ...crateBox(c.pos), ramp: null });
    const permanent = arena.solids.filter((s) => !s.destructible);
    for (let c = 0; c < cols * rows; c++) {
      first[c] = layerY.length;
      const x = (ix0 + (c % cols)) * CELL_SIZE;
      const z = (iz0 + Math.floor(c / cols)) * CELL_SIZE;
      const buried = (y) => permanent.some((s) => s.max.y > y + STEP && s.min.y < y + HEIGHT
        && boxDistanceXZ(s, x, z) < RADIUS - NUDGE_LENGTH);
      const layers = new Map(); // height -> ramp or null; a flat surface wins over a ramp of the same height
      for (const s of surfaces) {
        if (!inXZ(s, x, z)) continue;
        const y = topAt(s, x, z);
        if (y > arena.killY && !buried(y) && layers.get(y) !== null) layers.set(y, s.ramp);
      }
      for (const y of [...layers.keys()].sort((a, b) => a - b)) {
        layerY.push(y);
        layerRamp.push(layers.get(y));
      }
    }
    first[cols * rows] = layerY.length;
  }
  const count = layerY.length;
  const nav = {
    arena, count, version: 0, x: new Float64Array(count), y: new Float64Array(count), z: new Float64Array(count),
    open: new Uint8Array(count), rim: new Uint8Array(count), to: new Int32Array(count * 8).fill(-1),
    len: new Float64Array(count * 8), cost: new Float64Array(count * 8), kind: new Uint8Array(count * 8),
    walls: [], occluders: [], sync, cellAt, forEachNear,
    groundAt: (x, z, fromY) => groundIn(tileAt(x, z), x, z, fromY),
  };

  /** Finds where in its column a layer can be stood on now, if anywhere. */
  function settleCell(cell, x0, z0) {
    const ramp = layerRamp[cell];
    nav.open[cell] = 0;
    nav.x[cell] = x0;
    nav.y[cell] = layerY[cell];
    nav.z[cell] = z0;
    for (const [dx, dz] of NUDGES) {
      const x = x0 + dx;
      const z = z0 + dz;
      if (ramp !== null && !inXZ(ramp, x, z)) continue;
      const y = ramp === null ? layerY[cell] : rampHeightAt(ramp, x, z);
      const tile = tileAt(x, z);
      if (groundIn(tile, x, z, y) !== y || !isClear(tile, x, z, y) || !hasFooting(tile, x, z, y)) continue;
      nav.open[cell] = 1;
      nav.x[cell] = x;
      nav.y[cell] = y;
      nav.z[cell] = z;
      return;
    }
  }

  // ---- Walking ----

  const from = { x: 0, z: 0 };
  const to = { x: 0, z: 0 };
  const corner = { x: 0, z: 0 };
  const rampBox = { min: null, max: { x: 0, y: 0, z: 0 } };
  let fell = 0; // the longest fall in the last walk, in metres

  function blocks(s, a, b, feet, tall) {
    if (s.ramp === null) return blocksBody(s, a, b, RADIUS, feet, tall);
    // As in the sim, a ramp is a wall as tall as its surface at the nearest point.
    rampBox.min = s.min;
    rampBox.max.x = s.max.x;
    rampBox.max.y = rampHeightAt(s.ramp, b.x, b.z);
    rampBox.max.z = s.max.z;
    return blocksBody(rampBox, a, b, RADIUS, feet, tall);
  }

  /** A diagonal substep must also work one axis at a time, in either order, however the sim slides. */
  function substepBlocked(s, feet, tall) {
    if (s.min.y >= feet + tall || s.max.y <= feet + STEP) return false;
    if (from.x === to.x || from.z === to.z) return blocks(s, from, to, feet, tall);
    corner.x = to.x;
    corner.z = from.z;
    if (blocks(s, from, corner, feet, tall) || blocks(s, corner, to, feet, tall)) return true;
    corner.x = from.x;
    corner.z = to.z;
    return blocks(s, from, corner, feet, tall) || blocks(s, corner, to, feet, tall);
  }

  /** How far a ramp under the feet can carry a body up or down in one substep. Step tests keep this in hand. */
  function lagAt(tile, x, z, feet) {
    let slope = 0;
    for (const s of tile.shapes) {
      if (s.ramp !== null && inXZ(s, x, z) && Math.abs(topAt(s, x, z) - feet) < EPS) slope = Math.max(slope, slopeOf(s.ramp));
    }
    return slope * STRIDE;
  }

  /** Walks a short straight line. Sets `fell`. @returns {number|null} the final feet height */
  function walk(x0, z0, y0, x1, z1) {
    const tile = tileAt(x0, z0);
    const parts = Math.max(1, Math.ceil(len2(x1 - x0, z1 - z0) / STRIDE));
    let y = y0;
    fell = 0;
    from.x = x0;
    from.z = z0;
    for (let k = 1; k <= parts; k++) {
      to.x = k === parts ? x1 : x0 + ((x1 - x0) * k) / parts;
      to.z = k === parts ? z1 : z0 + ((z1 - z0) * k) / parts;
      const lag = lagAt(tile, from.x, from.z, y);
      for (const s of tile.shapes) if (substepBlocked(s, y - lag, HEIGHT + lag)) return null;
      const ground = groundIn(tile, to.x, to.z, y);
      if (ground === null || !fits(tile, to.x, to.z, ground)) return null;
      if (ground > y && ground + lagAt(tile, to.x, to.z, ground) > y + STEP) return null;
      if (y - ground > STEP) fell = Math.max(fell, y - ground);
      y = ground;
      from.x = to.x;
      from.z = to.z;
    }
    return y;
  }

  /** The common case, without substeps: both ends on one flat surface and nothing close enough to matter. */
  function plainFloor(tile, a, b) {
    const y = nav.y[a];
    if (nav.y[b] !== y) return false;
    const minX = Math.min(nav.x[a], nav.x[b]);
    const maxX = Math.max(nav.x[a], nav.x[b]);
    const minZ = Math.min(nav.z[a], nav.z[b]);
    const maxZ = Math.max(nav.z[a], nav.z[b]);
    let carried = false;
    for (const s of tile.shapes) {
      if (s.min.x >= maxX + RADIUS || s.max.x <= minX - RADIUS || s.min.z >= maxZ + RADIUS || s.max.z <= minZ - RADIUS) continue;
      if (s.max.y > y && s.min.y < y + HEIGHT) return false;
      if (s.ramp === null && s.stand && s.max.y === y
        && s.min.x <= minX && s.max.x >= maxX && s.min.z <= minZ && s.max.z >= maxZ) carried = true;
    }
    return carried && tile.lava.length === 0;
  }

  /** True when a body running off the edge at top speed could still be in the air over a void or lava. */
  function isRisky(a, b, fall) {
    const top = nav.y[a];
    const length = len2(nav.x[b] - nav.x[a], nav.z[b] - nav.z[a]);
    const ux = (nav.x[b] - nav.x[a]) / length;
    const uz = (nav.z[b] - nav.z[a]) / length;
    for (let s = 0; s <= FASTEST_WALK * fallSeconds(fall + top - arena.killY); s += CELL_SIZE / 2) {
      const x = nav.x[b] + ux * s;
      const z = nav.z[b] + uz * s;
      const tile = tileAt(x, z);
      if (tile.shapes.some((w) => inXZ(w, x, z) && isWall(w, x, z, top))) return false; // stopped by a wall
      const ground = groundIn(tile, x, z, top);
      if (ground === null || inLava(tile, x, z, ground)) return true;
      if (s >= FASTEST_WALK * fallSeconds(Math.max(0, top - ground))) return false; // landed by now
    }
    return true;
  }

  function linkCell(a, ix, iz) {
    nav.rim[a] = 0;
    for (let d = 0; d < 8; d++) {
      const slot = a * 8 + d;
      nav.to[slot] = -1;
      nav.kind[slot] = LINK.WALK;
      nav.len[slot] = 0;
      nav.cost[slot] = 0;
      if (!nav.open[a]) continue;
      const [dx, dz] = DIRECTIONS[d];
      const column = columnOf(ix + dx, iz + dz);
      const tile = tileAt(nav.x[a], nav.z[a]);
      // Highest layer first, so a deck is tried before the floor below it.
      for (let b = column < 0 ? -1 : first[column + 1] - 1; column >= 0 && b >= first[column]; b--) {
        if (!nav.open[b] || nav.y[b] > nav.y[a] + 2 * CELL_SIZE) continue;
        fell = 0;
        if (!plainFloor(tile, a, b) && walk(nav.x[a], nav.z[a], nav.y[a], nav.x[b], nav.z[b]) !== nav.y[b]) continue;
        nav.to[slot] = b;
        nav.kind[slot] = fell > 0 ? LINK.DROP : LINK.WALK;
        nav.len[slot] = len2(nav.x[b] - nav.x[a], nav.z[b] - nav.z[a]) + (fell > 0 ? fallSeconds(fell) * PLAYER.speed : 0);
        break;
      }
      if (nav.to[slot] < 0 && isPit((ix + dx) * CELL_SIZE, (iz + dz) * CELL_SIZE, nav.y[a])) nav.rim[a] = 1;
    }
  }

  function isPit(x, z, feet) {
    const tile = tileAt(x, z);
    if (tile.shapes.some((s) => inXZ(s, x, z) && isWall(s, x, z, feet))) return false;
    const ground = groundIn(tile, x, z, feet);
    return ground === null || inLava(tile, x, z, ground);
  }

  /** Risk and cost depend on more than the nearest cells, so they come last. */
  function priceCell(a) {
    for (let slot = a * 8; slot < a * 8 + 8; slot++) {
      const b = nav.to[slot];
      if (b < 0) continue;
      if (nav.kind[slot] !== LINK.WALK) {
        nav.kind[slot] = isRisky(a, b, nav.y[a] - nav.y[b]) ? LINK.RISKY_DROP : LINK.DROP;
      }
      nav.cost[slot] = nav.len[slot] + (nav.rim[b] ? RIM_COST : 0) + (nav.kind[slot] === LINK.RISKY_DROP ? RISK_COST : 0);
    }
  }

  // ---- Keeping up with the state ----

  const highest = Math.max(arena.killY, ...layerY);
  const longestFlight = FASTEST_WALK * fallSeconds(highest - arena.killY) + 2 * CELL_SIZE;

  /** Calls visit(column, ix, iz) for each column whose middle is within `reach` of one of the boxes. */
  function forEachColumn(boxes, reach, visit) {
    const marked = new Uint8Array(cols * rows);
    for (const b of boxes) {
      const x0 = Math.max(ix0, Math.ceil((b.min.x - reach) / CELL_SIZE));
      const x1 = Math.min(ix0 + cols - 1, Math.floor((b.max.x + reach) / CELL_SIZE));
      const z0 = Math.max(iz0, Math.ceil((b.min.z - reach) / CELL_SIZE));
      const z1 = Math.min(iz0 + rows - 1, Math.floor((b.max.z + reach) / CELL_SIZE));
      for (let iz = z0; iz <= z1; iz++) marked.fill(1, columnOf(x0, iz), columnOf(x0, iz) + Math.max(0, x1 - x0 + 1));
    }
    for (let c = 0; c < marked.length; c++) if (marked[c]) visit(c, ix0 + (c % cols), iz0 + Math.floor(c / cols));
  }

  function rebuild(changed) {
    nav.walls = [...shapes.values()];
    nav.occluders = nav.walls.filter((s) => s.occludes);
    solidNow = [...nav.walls, ...ramps];
    tiles.clear();
    forEachColumn(changed, CELL_TOUCH, (c, ix, iz) => {
      for (let i = first[c]; i < first[c + 1]; i++) settleCell(i, ix * CELL_SIZE, iz * CELL_SIZE);
    });
    forEachColumn(changed, LINK_TOUCH, (c, ix, iz) => { for (let i = first[c]; i < first[c + 1]; i++) linkCell(i, ix, iz); });
    forEachColumn(changed, LINK_TOUCH + longestFlight, (c) => { for (let i = first[c]; i < first[c + 1]; i++) priceCell(i); });
    nav.version += 1;
  }

  const sameSolid = (a, b) => a.id === b.id && a.stage === b.stage && a.toppleDir === b.toppleDir;
  const samePlace = (a, b) => a.id === b.id && a.x === b.pos.x && a.y === b.pos.y && a.z === b.pos.z;
  const isSeen = (state) => seen !== null && seen.solids.length === state.solids.length
    && seen.crates.length === state.crates.length && seen.props.length === state.props.length
    && state.solids.every((s, i) => sameSolid(seen.solids[i], s))
    && state.crates.every((c, i) => samePlace(seen.crates[i], c) && seen.crates[i].there === c.alive)
    && state.props.every((p, i) => samePlace(seen.props[i], p) && seen.props[i].there === (p.status !== 'spent'));

  function sync(state) {
    if (state ? isSeen(state) : seen === null) return false;
    seen = state && {
      solids: state.solids.map((s) => ({ id: s.id, stage: s.stage, toppleDir: s.toppleDir })),
      crates: state.crates.map((c) => ({ id: c.id, ...c.pos, there: c.alive })),
      props: state.props.map((p) => ({ id: p.id, ...p.pos, there: p.status !== 'spent' })),
    };
    const before = shapes;
    shapes = shapesIn(state);
    const changed = [];
    for (const [key, s] of before) if (!shapes.has(key) || !sameBox(s, shapes.get(key))) changed.push(s);
    for (const [key, s] of shapes) if (!before.has(key) || !sameBox(s, before.get(key))) changed.push(s);
    if (changed.length === 0) return false;
    rebuild(changed);
    return true;
  }

  // ---- Lookups ----

  function forEachNear(x, z, reach, visit) {
    const x0 = Math.max(ix0, Math.ceil((x - reach) / CELL_SIZE));
    const x1 = Math.min(ix0 + cols - 1, Math.floor((x + reach) / CELL_SIZE));
    const z0 = Math.max(iz0, Math.ceil((z - reach) / CELL_SIZE));
    const z1 = Math.min(iz0 + rows - 1, Math.floor((z + reach) / CELL_SIZE));
    if (x1 < x0) return;
    for (let iz = z0; iz <= z1; iz++) {
      const row = (iz - iz0) * cols - ix0;
      for (let i = first[row + x0]; i < first[row + x1 + 1]; i++) if (nav.open[i]) visit(i);
    }
  }

  /**
   * The nearest cell the body can walk straight to. In the air, that is judged from the ground below. When none can
   * be walked to, such as while falling into a void, it is the nearest cell not above the body, within 2 m.
   */
  function cellAt(pos) {
    const feet = groundIn(tileAt(pos.x, pos.z), pos.x, pos.z, pos.y) ?? pos.y;
    const near = [];
    for (const reach of [2 * CELL_SIZE, 4 * CELL_SIZE]) {
      near.length = 0;
      forEachNear(pos.x, pos.z, reach, (cell) => {
        if (nav.y[cell] > pos.y + 2 * CELL_SIZE) return;
        const away = len2(nav.x[cell] - pos.x, nav.z[cell] - pos.z);
        near.push({ cell, away, far: away + 4 * Math.abs(nav.y[cell] - feet) });
      });
      if (near.length > 0) break;
    }
    near.sort((a, b) => a.far - b.far || a.cell - b.cell);
    const walkable = near.find((n) => n.away <= LONGEST_WALK
      && walk(pos.x, pos.z, feet, nav.x[n.cell], nav.z[n.cell]) === nav.y[n.cell]);
    return (walkable ?? near[0])?.cell ?? -1;
  }

  rebuild([{ min: arena.boundsMin, max: arena.boundsMax }]);
  return nav;
}

/** Whole ticks a walk of `metres` takes at a speed in m/s. */
export const walkTicks = (metres, speed = PLAYER.speed) => Math.ceil((metres / speed) * TICK_RATE);
