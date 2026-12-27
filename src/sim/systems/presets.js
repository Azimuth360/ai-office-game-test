// S8 battle presets: one per match, filled in at init or read from the frozen table.
import { MAX_PROPS, PROPS, deepFreeze } from '../../contracts/constants.js';
import { len2 } from '../../contracts/dmath.js';
import { boxDistanceXZ, solidBoxAt } from '../../contracts/types.js';

const EPSILON = 1e-9;
const PLACEMENT_MARGIN = 1e-6;

/** Every preset number lives here. effective.js imports this table; this module never imports effective.js. */
export const PRESET_VALUES = deepFreeze({
  miniMayhem: { bombLimitBonus: 2 },
  megaOnly: { tier: 3 },
  lowGravThrows: { bombGravityScale: 0.45 },
  glassBridges: { tier1WarnTicks: 90 },
  chainOverdrive: { staggerTicks: 4, overchargeAt: 4 },
  suddenDeathStart: {},
  barrelParty: { fallbackBarrels: 4, spawnClearance: 3, obstacleClearance: 1, maxTries: 60 },
  popPop: { fuseScale: 0.6 },
});

/** Bottom-centre box of an existing prop. */
function propBox(prop, def) {
  return {
    min: { x: prop.pos.x - def.radius, y: prop.pos.y, z: prop.pos.z - def.radius },
    max: { x: prop.pos.x + def.radius, y: prop.pos.y + def.height, z: prop.pos.z + def.radius },
  };
}

/** Horizontal distance from (x, z) to the nearest point of a box footprint. */
function footprintDistance(box, x, z) {
  return boxDistanceXZ(box, x, z);
}

/**
 * True when a barrel can stand at (x, floorY, z) with all barrelParty clearances.
 * @param {object} ctx
 * @param {number} x
 * @param {number} floorY
 * @param {number} z
 * @returns {boolean}
 */
function barrelSpotValid(ctx, x, floorY, z) {
  const { arena, state } = ctx;
  const rule = PRESET_VALUES.barrelParty;
  const radius = PROPS.barrel.radius;
  if (x < arena.boundsMin.x || x > arena.boundsMax.x
    || z < arena.boundsMin.z || z > arena.boundsMax.z) return false;

  for (const spawn of [...arena.spawns, ...arena.rivalSpawns]) {
    const distance = len2(x - spawn.x, z - spawn.z);
    if (distance < rule.spawnClearance + PLACEMENT_MARGIN - EPSILON) return false;
  }

  const need = rule.obstacleClearance + radius + PLACEMENT_MARGIN;
  for (const def of arena.solids) {
    const live = state.solids.find((entry) => entry.id === def.id) ?? null;
    const box = solidBoxAt(def, live);
    if (box === null) continue;
    if (box.max.y <= floorY + EPSILON) continue;
    if (footprintDistance(box, x, z) < need) return false;
  }
  for (const crate of state.crates) {
    if (!crate.alive) continue;
    const box = {
      min: { x: crate.pos.x - 0.5, y: crate.pos.y, z: crate.pos.z - 0.5 },
      max: { x: crate.pos.x + 0.5, y: crate.pos.y + 1, z: crate.pos.z + 0.5 },
    };
    if (footprintDistance(box, x, z) < need) return false;
  }
  for (const prop of state.props) {
    if (prop.status === 'spent') continue;
    const def = PROPS[prop.kind];
    if (!def) continue;
    if (footprintDistance(propBox(prop, def), x, z) < need) return false;
  }
  for (const ramp of arena.ramps) {
    if (footprintDistance(ramp, x, z) < need) return false;
  }
  for (const hazard of arena.hazards) {
    if (footprintDistance(hazard, x, z) < need) return false;
  }
  return true;
}

/**
 * Barrel Party: adds as many barrels as the arena has (or four), on permanent flat floor.
 * @param {object} ctx
 * @returns {void}
 */
function addBarrels(ctx) {
  const { arena, state } = ctx;
  const rule = PRESET_VALUES.barrelParty;
  const existingBarrels = arena.props.filter((prop) => prop.kind === 'barrel').length;
  const wanted = existingBarrels > 0 ? existingBarrels : rule.fallbackBarrels;
  const room = Math.max(0, MAX_PROPS - state.props.length);
  const count = Math.min(wanted, room);
  if (count <= 0) return;
  const floors = arena.solids.filter((def) => def.kind === 'floor' && def.destructible !== true);
  if (floors.length === 0) return;
  const floorAreas = floors.map((floor) => (floor.max.x - floor.min.x) * (floor.max.z - floor.min.z));
  const totalArea = floorAreas.reduce((sum, area) => sum + area, 0);
  if (!(totalArea > 0)) return;

  for (let placed = 0; placed < count; placed++) {
    for (let attempt = 0; attempt < rule.maxTries; attempt++) {
      let target = ctx.random() * totalArea;
      let floorIndex = 0;
      while (floorIndex < floors.length - 1 && target >= floorAreas[floorIndex]) {
        target -= floorAreas[floorIndex];
        floorIndex += 1;
      }
      const floor = floors[floorIndex];
      const x = floor.min.x + ctx.random() * (floor.max.x - floor.min.x);
      const z = floor.min.z + ctx.random() * (floor.max.z - floor.min.z);
      const y = floor.max.y;
      if (!barrelSpotValid(ctx, x, floor.max.y, z)) continue;
      state.props.push({
        id: ctx.newId(),
        kind: 'barrel',
        pos: { x, y, z },
        status: 'armed',
        ticks: 0,
      });
      break;
    }
  }
}

/**
 * Creates preset-owned round state. Only Barrel Party changes the state.
 * @param {object} ctx
 * @returns {void}
 */
export function init(ctx) {
  if (ctx.rules.preset === 'barrelParty') addBarrels(ctx);
}

/**
 * Presets have no per-tick state; effects are computed fresh from rules.preset.
 * @param {object} ctx
 * @returns {void}
 */
export function tick(ctx) {}
