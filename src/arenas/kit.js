// Small, deterministic layout helpers for showcase arenas.
// Every helper returns plain data. A builder assigns a unique id per entity list,
// keeping every arena id below the runtime id range (1000).
import { ENUMS } from '../contracts/constants.js';
import { len2, norm2 } from '../contracts/dmath.js';

/** Highest arena entity id allowed by the contract. */
export const MAX_ARENA_ID = 999;

/** Minimum free height a bridge deck needs below it unless the space is closed. */
export const BRIDGE_HEADROOM = 1.6;

const LISTS = ['solids', 'ramps', 'crates', 'hazards', 'props'];
const EPS = 1e-9;

/**
 * Creates a new arena builder. Its arrays collect entities created by the helpers
 * and its counters hand out ids below 1000, independently for every entity list.
 * @returns {{solids: object[], ramps: object[], crates: object[], hazards: object[], props: object[],
 *   nextId: Record<string, number>}}
 */
export function createBuilder() {
  return {
    solids: [],
    ramps: [],
    crates: [],
    hazards: [],
    props: [],
    nextId: { solids: 1, ramps: 1, crates: 1, hazards: 1, props: 1 },
  };
}

/** @param {object} builder @param {string} list @returns {number} */
function allocateId(builder, list) {
  if (!builder || !LISTS.includes(list) || !builder.nextId) {
    throw new TypeError(`arena builder: unknown list "${list}"`);
  }
  const id = builder.nextId[list];
  if (!Number.isInteger(id) || id < 1) {
    throw new RangeError(`arena builder: invalid ${list} id counter ${id}`);
  }
  if (id > MAX_ARENA_ID) {
    throw new RangeError(`arena builder: ${list} id overflow (${id} is not below ${MAX_ARENA_ID + 1})`);
  }
  builder.nextId[list] = id + 1;
  return id;
}

/** @param {number} v @param {string} label @returns {number} */
function finite(v, label) {
  if (typeof v !== 'number' || !Number.isFinite(v)) {
    throw new TypeError(`${label}: expected a finite number`);
  }
  return v;
}

/** @param {{x: number, y: number, z: number}} v @param {string} label @returns {{x: number, y: number, z: number}} */
function vec3(v, label) {
  if (!v || typeof v !== 'object') throw new TypeError(`${label}: expected { x, y, z }`);
  return { x: finite(v.x, `${label}.x`), y: finite(v.y, `${label}.y`), z: finite(v.z, `${label}.z`) };
}

/** @param {object} min @param {object} max @param {string} label */
function box(min, max, label) {
  const lo = vec3(min, `${label}.min`);
  const hi = vec3(max, `${label}.max`);
  for (const axis of ['x', 'y', 'z']) {
    if (!(lo[axis] < hi[axis])) {
      throw new RangeError(`${label}: min.${axis} (${lo[axis]}) must be below max.${axis} (${hi[axis]})`);
    }
  }
  return { min: lo, max: hi };
}

/** @param {object} item @returns {string} entity list name of a plain arena entity */
function entityList(item) {
  if (!item || typeof item !== 'object') throw new TypeError('mirror: expected an arena entity');
  if (typeof item.rise === 'string') return 'ramps';
  if (item.dir && typeof item.power === 'number') return 'hazards';
  if (typeof item.coverClass === 'string' && typeof item.destructible === 'boolean') return 'solids';
  if (item.pos) {
    if (typeof item.maxHp === 'number' && !Object.hasOwn(item, 'kind')) return 'crates';
    if (typeof item.kind === 'string' && !Object.hasOwn(item, 'maxHp')) return 'props';
  }
  throw new TypeError('mirror: unknown arena entity shape');
}

/** @param {object} builder @param {string} list @param {object} entity */
function store(builder, list, entity) {
  if (!builder || !Array.isArray(builder[list]) || !builder.nextId) {
    throw new TypeError('arena builder: pass a builder from createBuilder()');
  }
  builder[list].push(entity);
  return entity;
}

/** @param {object} a @param {object} b @returns {boolean} true when the boxes share a positive XZ area */
function xzOverlap(a, b) {
  return a.min.x < b.max.x - EPS && a.max.x > b.min.x + EPS
    && a.min.z < b.max.z - EPS && a.max.z > b.min.z + EPS;
}

/** @param {object} a @param {object} b @returns {boolean} true when the boxes share a positive volume */
function volumeOverlap(a, b) {
  return xzOverlap(a, b) && a.min.y < b.max.y - EPS && a.max.y > b.min.y + EPS;
}

/**
 * A permanent floor platform. Terraces are plain stacked boxes; touching is fine,
 * overlapping volumes are not.
 * @param {object} builder
 * @param {{min: {x: number, y: number, z: number}, max: {x: number, y: number, z: number}}} spec
 * @returns {object} SolidDef with kind 'floor'
 */
export function terrace(builder, spec) {
  if (!spec || typeof spec !== 'object') throw new TypeError('terrace: expected { min, max }');
  const { min, max } = box(spec.min, spec.max, 'terrace');
  const solid = {
    id: allocateId(builder, 'solids'),
    kind: 'floor',
    min,
    max,
    destructible: false,
    coverClass: 'none',
    maxHp: 0,
    toppleable: false,
  };
  return store(builder, 'solids', solid);
}

/**
 * A permanent ramp. Its box spans the low and high ends; rise names the uphill axis.
 * Slope (rise / run) may not exceed 0.5.
 * @param {object} builder
 * @param {{min: object, max: object, rise: string, maxSlope?: number}} spec
 * @returns {object} RampDef
 */
export function ramp(builder, spec) {
  if (!spec || typeof spec !== 'object') throw new TypeError('ramp: expected { min, max, rise }');
  const { min, max } = box(spec.min, spec.max, 'ramp');
  if (typeof spec.rise !== 'string' || !ENUMS.RampRise.includes(spec.rise)) {
    throw new RangeError(`ramp: rise must be one of ${ENUMS.RampRise.join(', ')}`);
  }
  const axis = spec.rise[1];
  if (axis !== 'x' && axis !== 'z') {
    throw new RangeError(`ramp: rise "${spec.rise}" must name the x or z axis`);
  }
  const run = max[axis] - min[axis];
  if (!(run > 0)) throw new RangeError(`ramp: rise axis has no run`);
  const riseAmount = max.y - min.y;
  const maxSlope = spec.maxSlope ?? 0.5;
  if (typeof maxSlope !== 'number' || !Number.isFinite(maxSlope) || maxSlope <= 0) {
    throw new RangeError('ramp: maxSlope must be a positive finite number');
  }
  const slope = riseAmount / run;
  if (slope > maxSlope + EPS) {
    throw new RangeError(`ramp: rise / run ${slope} exceeds ${maxSlope}`);
  }
  const def = { id: allocateId(builder, 'ramps'), min, max, rise: spec.rise };
  return store(builder, 'ramps', def);
}

/**
 * Shared bridge/walkway deck builder. A deck is a destructible light-cover box.
 * It is refused when the highest solid under its footprint leaves less than
 * BRIDGE_HEADROOM of free height, unless `closed` is true or the deck is listed.
 */
function deck(builder, spec, label, kind) {
  if (!spec || typeof spec !== 'object') throw new TypeError(`${label}: expected { min, max, closed? }`);
  if (!builder || !Array.isArray(builder.solids) || !builder.nextId) {
    throw new TypeError(`${label}: pass a builder from createBuilder()`);
  }
  const { min, max } = box(spec.min, spec.max, label);
  const closed = spec.closed ?? false;
  if (typeof closed !== 'boolean') throw new TypeError(`${label}: closed must be a boolean`);
  const candidate = { min, max };
  let highest = null;
  for (const solid of builder.solids) {
    if (!xzOverlap(candidate, solid)) continue;
    if (volumeOverlap(candidate, solid)) {
      throw new RangeError(`${label}: deck overlaps solid ${solid.id}`);
    }
    if (solid.max.y <= min.y + EPS && (highest === null || solid.max.y > highest)) highest = solid.max.y;
  }
  if (highest !== null) {
    const clearance = min.y - highest;
    if (clearance < BRIDGE_HEADROOM - EPS && !closed) {
      throw new RangeError(
        `${label}: deck has only ${clearance} m of free height below it; need ${BRIDGE_HEADROOM} m `
        + '(pass closed: true when the space below is closed)',
      );
    }
  }
  const solid = {
    id: allocateId(builder, 'solids'),
    kind,
    min,
    max,
    destructible: true,
    coverClass: 'light',
    maxHp: 2,
    toppleable: false,
  };
  return store(builder, 'solids', solid);
}

/**
 * A destructible bridge deck joining two opposite sides. Refuses less than
 * 1.6 m of free height below the deck unless `closed: true`.
 * @param {object} builder
 * @param {{min: object, max: object, closed?: boolean}} spec
 * @returns {object} SolidDef with kind 'bridge'
 */
export function bridge(builder, spec) {
  return deck(builder, spec, 'bridge', 'bridge');
}

/**
 * A destructible crumble walkway deck. Uses the same headroom rule as bridge.
 * @param {object} builder
 * @param {{min: object, max: object, closed?: boolean}} spec
 * @returns {object} SolidDef with kind 'crumble'
 */
export function walkway(builder, spec) {
  return deck(builder, spec, 'walkway', 'crumble');
}

/**
 * A pillar: 'heavy' is destructible, heavy cover, maxHp 3 and toppleable;
 * 'structural' is permanent, has no cover class, maxHp 0 and cannot topple.
 * @param {object} builder
 * @param {{min: object, max: object, form?: 'heavy'|'structural'}} spec
 * @returns {object} SolidDef with kind 'pillar'
 */
export function pillar(builder, spec) {
  if (!spec || typeof spec !== 'object') {
    throw new TypeError('pillar: expected { min, max, form? }');
  }
  const { min, max } = box(spec.min, spec.max, 'pillar');
  const form = spec.form ?? 'heavy';
  if (form !== 'heavy' && form !== 'structural') {
    throw new RangeError('pillar: form must be "heavy" or "structural"');
  }
  const heavy = form === 'heavy';
  const solid = {
    id: allocateId(builder, 'solids'),
    kind: 'pillar',
    min,
    max,
    destructible: heavy,
    coverClass: heavy ? 'heavy' : 'none',
    maxHp: heavy ? 3 : 0,
    toppleable: heavy,
  };
  return store(builder, 'solids', solid);
}

/**
 * A straight row of destructible crates, one metre cubes, spaced along x or z.
 * @param {object} builder
 * @param {{start: object, count: number, axis?: 'x'|'z', spacing?: number,
 *   maxHp?: number, loot?: string|null, loots?: (string|null)[]}} spec
 * @returns {object[]} CrateDefs in row order
 */
export function crateRow(builder, spec) {
  if (!spec || typeof spec !== 'object') {
    throw new TypeError('crateRow: expected { start, count, ... }');
  }
  const start = vec3(spec.start, 'crateRow.start');
  const count = spec.count ?? 1;
  if (!Number.isInteger(count) || count < 1) {
    throw new RangeError('crateRow: count must be a positive integer');
  }
  const axis = spec.axis ?? 'x';
  if (axis !== 'x' && axis !== 'z') throw new RangeError('crateRow: axis must be "x" or "z"');
  const spacing = spec.spacing ?? 2;
  if (typeof spacing !== 'number' || !Number.isFinite(spacing) || spacing < 1) {
    throw new RangeError('crateRow: spacing must be at least 1 m so crates do not overlap');
  }
  const maxHp = spec.maxHp ?? 1;
  if (!Number.isInteger(maxHp) || maxHp < 1) {
    throw new RangeError('crateRow: maxHp must be a positive integer');
  }
  const hasLoot = Object.hasOwn(spec, 'loot');
  const hasLoots = Object.hasOwn(spec, 'loots');
  if (hasLoot && hasLoots) throw new RangeError('crateRow: pass loot or loots, not both');
  const loots = hasLoots ? spec.loots : null;
  if (hasLoots) {
    if (!Array.isArray(loots) || loots.length !== count) {
      throw new RangeError('crateRow: loots must be an array with one entry per crate');
    }
    for (const loot of loots) checkLoot(loot, 'crateRow.loots');
  } else {
    checkLoot(spec.loot ?? null, 'crateRow.loot');
  }
  const out = [];
  for (let i = 0; i < count; i++) {
    const pos = {
      x: start.x + (axis === 'x' ? i * spacing : 0),
      y: start.y,
      z: start.z + (axis === 'z' ? i * spacing : 0),
    };
    const loot = hasLoots ? loots[i] : (spec.loot ?? null);
    const crate = {
      id: allocateId(builder, 'crates'),
      pos,
      loot,
      maxHp,
    };
    store(builder, 'crates', crate);
    out.push(crate);
  }
  return out;
}

/** @param {string|null} loot @param {string} label */
function checkLoot(loot, label) {
  if (loot === null) return;
  if (typeof loot !== 'string' || !ENUMS.PickupKind.includes(loot)) {
    throw new RangeError(`${label}: expected a PickupKind or null`);
  }
}

/**
 * A conveyor hazard box. Its direction is normalised to a unit vector in XZ.
 * @param {object} builder
 * @param {{min: object, max: object, dir: {x: number, z: number}, power?: number,
 *   periodTicks?: number, activeTicks?: number}} spec
 * @returns {object} HazardDef with kind 'conveyor'
 */
export function conveyor(builder, spec) {
  if (!spec || typeof spec !== 'object') {
    throw new TypeError('conveyor: expected { min, max, dir, power?, periodTicks? }');
  }
  const { min, max } = box(spec.min, spec.max, 'conveyor');
  const dir = vec3(spec.dir, 'conveyor.dir');
  if (len2(dir.x, dir.z) < 1e-4) {
    throw new RangeError('conveyor: dir must be a non-zero horizontal vector');
  }
  const unit = norm2(dir.x, dir.z);
  const power = spec.power ?? 2;
  if (typeof power !== 'number' || !Number.isFinite(power) || power <= 0) {
    throw new RangeError('conveyor: power must be a positive finite number');
  }
  const periodTicks = spec.periodTicks ?? 0;
  const activeTicks = spec.activeTicks ?? 0;
  if (!Number.isInteger(periodTicks) || periodTicks < 0) {
    throw new RangeError('conveyor: periodTicks must be a non-negative integer');
  }
  if (!Number.isInteger(activeTicks) || activeTicks < 0) {
    throw new RangeError('conveyor: activeTicks must be a non-negative integer');
  }
  if (periodTicks > 0 && activeTicks > periodTicks) {
    throw new RangeError('conveyor: activeTicks cannot exceed periodTicks');
  }
  const hazard = {
    id: allocateId(builder, 'hazards'),
    kind: 'conveyor',
    min,
    max,
    dir: { x: unit.x, y: 0, z: unit.z },
    power,
    periodTicks,
    activeTicks,
  };
  return store(builder, 'hazards', hazard);
}

/**
 * A non-conveyor hazard box: bouncePad, lava, tide or gust. The direction may
 * be zero (lava) or point straight up (bouncePad), and any non-zero direction
 * is normalised in 3D. Timing and power follow the conveyor validation rules.
 * @param {object} builder
 * @param {{kind: 'bouncePad'|'lava'|'tide'|'gust', min: object, max: object,
 *   dir: object, power?: number, periodTicks?: number, activeTicks?: number}} spec
 * @returns {object} HazardDef
 */
export function hazard(builder, spec) {
  if (!spec || typeof spec !== 'object') {
    throw new TypeError('hazard: expected { kind, min, max, dir, power?, periodTicks?, activeTicks? }');
  }
  const kinds = ['bouncePad', 'lava', 'tide', 'gust'];
  if (typeof spec.kind !== 'string' || !kinds.includes(spec.kind)) {
    throw new RangeError(`hazard: kind must be one of ${kinds.join(', ')}`);
  }
  const { min, max } = box(spec.min, spec.max, 'hazard');
  const dir = vec3(spec.dir, 'hazard.dir');
  const length = Math.sqrt(dir.x * dir.x + dir.y * dir.y + dir.z * dir.z);
  let unit = { x: 0, y: 0, z: 0 };
  if (length > 1e-9) {
    unit = { x: dir.x / length, y: dir.y / length, z: dir.z / length };
  }
  const power = spec.power ?? 2;
  if (typeof power !== 'number' || !Number.isFinite(power) || power <= 0) {
    throw new RangeError('hazard: power must be a positive finite number');
  }
  const periodTicks = spec.periodTicks ?? 0;
  const activeTicks = spec.activeTicks ?? 0;
  if (!Number.isInteger(periodTicks) || periodTicks < 0) {
    throw new RangeError('hazard: periodTicks must be a non-negative integer');
  }
  if (!Number.isInteger(activeTicks) || activeTicks < 0) {
    throw new RangeError('hazard: activeTicks must be a non-negative integer');
  }
  if (periodTicks > 0 && activeTicks > periodTicks) {
    throw new RangeError('hazard: activeTicks cannot exceed periodTicks');
  }
  const def = {
    id: allocateId(builder, 'hazards'),
    kind: spec.kind,
    min,
    max,
    dir: unit,
    power,
    periodTicks,
    activeTicks,
  };
  return store(builder, 'hazards', def);
}

/**
 * An explosive prop at a point.
 * @param {object} builder
 * @param {{kind?: string, pos: object}} spec
 * @returns {object} PropDef
 */
export function prop(builder, spec) {
  if (!spec || typeof spec !== 'object') throw new TypeError('prop: expected { kind, pos }');
  const kind = spec.kind ?? 'barrel';
  if (typeof kind !== 'string' || !ENUMS.PropKind.includes(kind)) {
    throw new RangeError(`prop: kind must be one of ${ENUMS.PropKind.join(', ')}`);
  }
  const pos = vec3(spec.pos, 'prop.pos');
  const def = { id: allocateId(builder, 'props'), kind, pos };
  return store(builder, 'props', def);
}

/** @param {number} v @returns {number} negation without producing -0 */
const negate = (v) => (v === 0 ? 0 : -v);

/** @param {object} boxDef @param {'point'|'x'|'z'} mode */
function mirrorBox(boxDef, mode) {
  const out = { min: { ...boxDef.min }, max: { ...boxDef.max } };
  if (mode === 'x' || mode === 'point') {
    out.min.x = negate(boxDef.max.x);
    out.max.x = negate(boxDef.min.x);
  }
  if (mode === 'z' || mode === 'point') {
    out.min.z = negate(boxDef.max.z);
    out.max.z = negate(boxDef.min.z);
  }
  return out;
}

/** @param {{x: number, y: number, z: number}} pos @param {'point'|'x'|'z'} mode */
function mirrorPos(pos, mode) {
  return {
    x: mode === 'x' || mode === 'point' ? negate(pos.x) : pos.x,
    y: pos.y,
    z: mode === 'z' || mode === 'point' ? negate(pos.z) : pos.z,
  };
}

/** @param {string} rise @param {string} axis */
function flipRiseAxis(rise, axis) {
  if (rise[1] !== axis) return rise;
  return rise[0] === '+' ? `-${axis}` : `+${axis}`;
}

/** @param {string} rise @param {'point'|'x'|'z'} mode */
function mirrorRise(rise, mode) {
  let out = rise;
  if (mode === 'x' || mode === 'point') out = flipRiseAxis(out, 'x');
  if (mode === 'z' || mode === 'point') out = flipRiseAxis(out, 'z');
  return out;
}

/** @param {object} item @param {'point'|'x'|'z'} mode @returns {object} unregistered mirrored copy */
function mirrorEntity(item, mode, builder) {
  const list = entityList(item);
  const id = allocateId(builder, list);
  if (list === 'solids') {
    const bounds = mirrorBox(item, mode);
    return {
      id, kind: item.kind, min: bounds.min, max: bounds.max,
      destructible: item.destructible, coverClass: item.coverClass,
      maxHp: item.maxHp, toppleable: item.toppleable,
    };
  }
  if (list === 'ramps') {
    const bounds = mirrorBox(item, mode);
    return { id, min: bounds.min, max: bounds.max, rise: mirrorRise(item.rise, mode) };
  }
  if (list === 'hazards') {
    const bounds = mirrorBox(item, mode);
    return {
      id, kind: item.kind, min: bounds.min, max: bounds.max,
      dir: {
        x: mode === 'x' || mode === 'point' ? negate(item.dir.x) : item.dir.x,
        y: item.dir.y,
        z: mode === 'z' || mode === 'point' ? negate(item.dir.z) : item.dir.z,
      },
      power: item.power, periodTicks: item.periodTicks, activeTicks: item.activeTicks,
    };
  }
  if (list === 'crates') {
    return { id, pos: mirrorPos(item.pos, mode), loot: item.loot, maxHp: item.maxHp };
  }
  return { id, kind: item.kind, pos: mirrorPos(item.pos, mode) };
}

/**
 * Mirrors one entity or a list of entities: `x` negates x, `z` negates z and
 * `point` negates both through the centre. Copies get fresh ids and are added
 * to the builder; the originals are left untouched.
 * @param {object} builder
 * @param {object|object[]} items
 * @param {'point'|'x'|'z'} mode
 * @returns {object|object[]} the mirrored copy or copies
 */
export function mirror(builder, items, mode) {
  if (mode !== 'point' && mode !== 'x' && mode !== 'z') {
    throw new RangeError('mirror: mode must be "point", "x" or "z"');
  }
  if (!builder || !builder.nextId) {
    throw new TypeError('mirror: pass a builder from createBuilder()');
  }
  const single = !Array.isArray(items);
  const source = single ? [items] : items;
  const copies = source.map((item) => {
    const copy = mirrorEntity(item, mode, builder);
    store(builder, entityList(copy), copy);
    return copy;
  });
  return single ? copies[0] : copies;
}
