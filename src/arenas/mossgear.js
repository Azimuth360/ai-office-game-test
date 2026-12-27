// Mossgear Terrace: a 32 x 32 m stepped garden arena around a central gear plaza.
// Levels: 0 m plaza, 1.5 m terraces, 3.0 m upper terraces and the 4.5 m gear overlook.
import { ARENA_NAMES, deepFreeze } from '../contracts/constants.js';
import {
  bridge, conveyor, crateRow, createBuilder, mirror, pillar, prop, ramp, terrace, walkway,
} from './kit.js';

const at = (x, y, z) => ({ x, y, z });

/**
 * Pairs of solids that are allowed to overlap in volume. Mossgear stacks and
 * abuts its terraces without any positive-volume overlaps, so the list is empty.
 * @type {{a: number, b: number, reason: string}[]}
 */
export const ALLOWED_OVERLAPS = deepFreeze([]);

/**
 * Decks built with the kit's `closed: true` headroom exemption. The crumble
 * walkway crosses above the 3.0 m bridge deck, leaving 1.35 m of space there.
 * @type {number[]}
 */
export const CLOSED_DECKS = [];

/** Builds the frozen Mossgear Terrace ArenaDef. */
function buildMossgear() {
  const b = createBuilder();

  // Base floor: full 32 x 32 m footprint centred on the origin.
  terrace(b, { min: at(-16, -1, -16), max: at(16, 0, 16) });

  // Level 1.5 m garden wings. A 1.2 m trench runs through each, so that a pillar falling out of it makes a bridge.
  for (const side of [1, -1]) {
    const wing = (x0, x1, z0, z1, top) => terrace(b, {
      min: at(Math.min(side * x0, side * x1), 0, z0),
      max: at(Math.max(side * x0, side * x1), top, z1),
    });
    wing(6, 7.2, -4, 4, 1.5);
    wing(7.2, 8, -4, 4, 1.2);
    wing(8, 12, -4, 4, 1.5);
  }

  // Level 1.5 m north/south strips.
  terrace(b, { min: at(-9, 0, 6), max: at(9, 1.5, 12) });
  terrace(b, { min: at(-9, 0, -12), max: at(9, 1.5, -6) });

  // Level 3.0 m upper terraces stacked on the north/south wings.
  terrace(b, { min: at(-5, 1.5, 9), max: at(5, 3, 12) });
  terrace(b, { min: at(-5, 1.5, -12), max: at(5, 3, -9) });

  // Level 4.5 m gear overlook at the north edge.
  terrace(b, { min: at(-6, 0, 12), max: at(6, 4.5, 16) });

  // The bridge spans the central plaza at 3.0 m, joining the 1.5 -> 3.0 routes.
  bridge(b, { min: at(-6, 2.8, -1.5), max: at(6, 3, 1.5) });

  // The crumble walkway crosses above the bridge at 4.5 m, joining 3.0 to 4.5.
  const walkwayDeck = walkway(b, {
    min: at(-1.5, 4.35, -6),
    max: at(1.5, 4.5, 6),
    closed: true,
  });
  CLOSED_DECKS.push(walkwayDeck.id);

  // Four heavy pillars standing in the wing recesses, ready to fall across the gap.
  for (const [x, z] of [[7.6, 2.8], [7.6, -2.8], [-7.6, 2.8], [-7.6, -2.8]]) {
    pillar(b, {
      min: at(x - 0.4, 1.2, z - 0.4),
      max: at(x + 0.4, 4.2, z + 0.4),
      form: 'heavy',
    });
  }

  // Permanent outer ramps from the 0 m ring up to the 1.5 m terraces.
  ramp(b, { min: at(12, 0, 1), max: at(15.6, 1.5, 3), rise: '-x' });
  ramp(b, { min: at(12, 0, -3), max: at(15.6, 1.5, -1), rise: '-x' });
  ramp(b, { min: at(-15.6, 0, 1), max: at(-12, 1.5, 3), rise: '+x' });
  ramp(b, { min: at(-15.6, 0, -3), max: at(-12, 1.5, -1), rise: '+x' });
  ramp(b, { min: at(6.8, 0, 12), max: at(8.8, 1.5, 15.6), rise: '-z' });
  ramp(b, { min: at(-8.8, 0, 12), max: at(-6.8, 1.5, 15.6), rise: '-z' });
  ramp(b, { min: at(6.8, 0, -15.6), max: at(8.8, 1.5, -12), rise: '+z' });
  ramp(b, { min: at(-8.8, 0, -15.6), max: at(-6.8, 1.5, -12), rise: '+z' });

  // Ramps carrying the bridge deck down to the 1.5 m east/west terraces.
  ramp(b, { min: at(-9.6, 1.5, -1.5), max: at(-6, 3, 1.5), rise: '+x' });
  ramp(b, { min: at(6, 1.5, -1.5), max: at(9.6, 3, 1.5), rise: '-x' });

  // Permanent ramps from the 1.5 m north/south terraces up to 3.0 m.
  ramp(b, { min: at(2, 1.5, 6), max: at(5, 3, 9), rise: '+z' });
  ramp(b, { min: at(-5, 1.5, 6), max: at(-2, 3, 9), rise: '+z' });
  ramp(b, { min: at(2, 1.5, -9), max: at(5, 3, -6), rise: '-z' });
  ramp(b, { min: at(-5, 1.5, -9), max: at(-2, 3, -6), rise: '-z' });

  // Ramps carrying the crumble walkway down to the 3.0 m north/south terraces.
  ramp(b, { min: at(-1.5, 3, 6), max: at(1.5, 4.5, 9), rise: '-z' });
  ramp(b, { min: at(-1.5, 3, -9), max: at(1.5, 4.5, -6), rise: '+z' });

  // Permanent ramp from the north 3.0 m terrace up to the 4.5 m overlook.
  ramp(b, { min: at(-1.5, 3, 9), max: at(1.5, 4.5, 12), rise: '+z' });

  // Conveyor ring on level 0, a square loop around the central gear plaza.
  conveyor(b, { min: at(-3, 0, -3), max: at(3, 0.1, -2), dir: at(1, 0, 0), power: 2, periodTicks: 0 });
  conveyor(b, { min: at(2, 0, -2), max: at(3, 0.1, 2), dir: at(0, 0, 1), power: 2, periodTicks: 0 });
  conveyor(b, { min: at(-3, 0, 2), max: at(3, 0.1, 3), dir: at(-1, 0, 0), power: 2, periodTicks: 0 });
  conveyor(b, { min: at(-3, 0, -2), max: at(-2, 0.1, 2), dir: at(0, 0, -1), power: 2, periodTicks: 0 });

  // 24 crates: six point-symmetric quartets, two crates of each quartet carry loot.
  const quartets = [
    at(7.2, 1.5, 7.5),
    at(7.2, 1.5, 10.2),
    at(3.25, 3, 11),
    at(14, 0, 9.4),
    at(14, 0, 7.1),
    at(11, 0, 14.5),
  ];
  for (const start of quartets) {
    const [northEast] = crateRow(b, { start, count: 1, maxHp: 1, loot: null });
    mirror(b, northEast, 'x');
    mirror(b, northEast, 'z');
    mirror(b, northEast, 'point');
  }
  // Six crates have 2 HP: the four on the 3.0 m terraces plus two on the north 1.5 m terrace.
  for (const crate of b.crates) {
    if (crate.pos.y === 3 || (crate.pos.y === 1.5 && crate.pos.x > 0 && crate.pos.z > 0)) {
      crate.maxHp = 2;
    }
  }
  // Loot on exactly half of the crates, covering every useful PickupKind once or twice.
  const lootPlan = [
    'bombUp', 'fireUp', 'speedUp', 'heart', 'kick', 'remote',
    'miniPack', 'megaCore', 'bombUp', 'fireUp', 'speedUp', 'heart',
  ];
  for (let i = 0; i < lootPlan.length; i++) b.crates[i * 2].loot = lootPlan[i];

  // Three barrels in a line south of the bridge, clear of every spawn.
  for (const x of [-3, 0, 3]) prop(b, { kind: 'barrel', pos: at(x, 0, 3.5) });

  return deepFreeze({
    id: 'mossgear',
    name: ARENA_NAMES.mossgear,
    boundsMin: at(-16.5, -1.5, -16.5),
    boundsMax: at(16.5, 10, 16.5),
    killY: -4,
    ringStartRadius: 20,
    spawns: [
      at(-13, 0, -13),
      at(13, 0, -13),
      at(13, 0, 13),
      at(-13, 0, 13),
    ],
    rivalSpawns: [
      at(13, 0, 0),
      at(-13, 0, 0),
      at(0, 0, -13),
      at(0, 4.5, 13),
    ],
    solids: b.solids,
    ramps: b.ramps,
    crates: b.crates,
    hazards: b.hazards,
    props: b.props,
  });
}

/** The finished Mossgear Terrace ArenaDef. */
export const mossgear = buildMossgear();
deepFreeze(CLOSED_DECKS);

export default mossgear;
