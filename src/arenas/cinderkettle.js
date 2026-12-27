// Cinderkettle Foundry: a 36 x 28 m foundry around a central 12 x 8 m lava pit.
// Levels: 0 m lower ring, 1.5 m decks and 3.0 m catwalk loop pieces.
import { ARENA_NAMES, deepFreeze } from '../contracts/constants.js';
import {
  bridge, crateRow, createBuilder, hazard, mirror, pillar, prop, ramp, terrace,
} from './kit.js';

const at = (x, y, z) => ({ x, y, z });

/**
 * Pairs of solids that are allowed to overlap in volume. Cinderkettle stacks
 * its decks and catwalks around the pit without positive-volume overlaps.
 * @type {{a: number, b: number, reason: string}[]}
 */
export const ALLOWED_OVERLAPS = deepFreeze([]);

/**
 * Destructible decks built with the kit's `closed: true` headroom exemption.
 * The two bridges cross the pit at 0 m and 3.0 m, over 1.6 m apart, so none
 * needs the exemption.
 * @type {number[]}
 */
export const CLOSED_DECKS = [];

/** Builds the frozen Cinderkettle Foundry ArenaDef. */
function buildCinderkettle() {
  const b = createBuilder();

  // The 0 m lower ring: four separate floor boxes around a 12 x 8 m open pit.
  terrace(b, { min: at(-18, -1, -14), max: at(18, 0, -4) });
  terrace(b, { min: at(-18, -1, 4), max: at(18, 0, 14) });
  terrace(b, { min: at(-18, -1, -4), max: at(-6, 0, 4) });
  terrace(b, { min: at(6, -1, -4), max: at(18, 0, 4) });

  // 1.5 m decks. East and west decks leave a 3 m passage for the 0 m ring.
  terrace(b, { min: at(-12, 0, 4), max: at(12, 1.5, 10) });
  terrace(b, { min: at(-12, 0, -10), max: at(12, 1.5, -4) });
  terrace(b, { min: at(10, 0, 1.5), max: at(16, 1.5, 4) });
  terrace(b, { min: at(10, 0, -4), max: at(16, 1.5, -1.5) });
  terrace(b, { min: at(-16, 0, 1.5), max: at(-10, 1.5, 4) });
  terrace(b, { min: at(-16, 0, -4), max: at(-10, 1.5, -1.5) });

  // 3.0 m catwalk loop pieces, each standing on the 1.5 m decks below.
  terrace(b, { min: at(-10, 1.5, 4), max: at(10, 3, 6) });
  terrace(b, { min: at(-10, 1.5, -6), max: at(10, 3, -4) });
  terrace(b, { min: at(10, 1.5, -6), max: at(12, 3, 6) });
  terrace(b, { min: at(-12, 1.5, -6), max: at(-10, 3, 6) });

  // Permanent 0 -> 1.5 m ramps from the outer ring up onto the decks.
  ramp(b, { min: at(-1.5, 0, 10), max: at(1.5, 1.5, 13), rise: '-z' });
  ramp(b, { min: at(-1.5, 0, -13), max: at(1.5, 1.5, -10), rise: '+z' });
  ramp(b, { min: at(13, 0, 4), max: at(16, 1.5, 7), rise: '-z' });
  ramp(b, { min: at(13, 0, -7), max: at(16, 1.5, -4), rise: '+z' });
  ramp(b, { min: at(-16, 0, 4), max: at(-13, 1.5, 7), rise: '-z' });
  ramp(b, { min: at(-16, 0, -7), max: at(-13, 1.5, -4), rise: '+z' });

  // Permanent 1.5 -> 3.0 m ramps from the decks up onto the catwalk loop.
  ramp(b, { min: at(-1.5, 1.5, 6), max: at(1.5, 3, 9), rise: '-z' });
  ramp(b, { min: at(-1.5, 1.5, -9), max: at(1.5, 3, -6), rise: '+z' });

  // Two crossing bridges over the pit: along x at 0 m and along z at 3.0 m.
  bridge(b, { min: at(-6, -0.15, -1.3), max: at(6, 0, 1.3) });
  bridge(b, { min: at(-1.3, 2.85, -4), max: at(1.3, 3, 4) });

  // Eight heavy bulkheads on the north/south 1.5 m decks.
  for (const [x, z] of [
    [4, 8], [-4, 8], [4, -8], [-4, -8],
    [9.5, 8], [-9.5, 8], [9.5, -8], [-9.5, -8],
  ]) {
    pillar(b, {
      min: at(x - 1, 1.5, z - 0.3),
      max: at(x + 1, 3, z + 0.3),
      form: 'heavy',
    });
  }

  // 20 crates: five point-mirrored quartets; the first six crates are banded.
  const quartets = [
    at(4, 0, 12.5),
    at(9, 0, 12.5),
    at(11.5, 1.5, 9.2),
    at(14, 1.5, 2.75),
    at(6.75, 1.5, 8),
  ];
  for (const start of quartets) {
    const [first] = crateRow(b, { start, count: 1, maxHp: 1, loot: null });
    mirror(b, first, 'x');
    mirror(b, first, 'z');
    mirror(b, first, 'point');
  }
  for (const index of [0, 1, 2, 3, 4, 5]) b.crates[index].maxHp = 2;

  // Loot on exactly half the crates, covering every useful PickupKind once or twice.
  const lootPlan = [
    'bombUp', 'fireUp', 'speedUp', 'heart', 'kick',
    'remote', 'miniPack', 'megaCore', 'bombUp', 'fireUp',
  ];
  for (let i = 0; i < lootPlan.length; i++) b.crates[i * 2].loot = lootPlan[i];

  // Two barrels on each side of the low bridge, at least 3.5 m from every spawn.
  for (const [x, z] of [[7.5, 0], [10.5, 0], [-7.5, 0], [-10.5, 0]]) {
    prop(b, { kind: 'barrel', pos: at(x, 0, z) });
  }

  // Lava fills the open pit from y -3 to -1.
  hazard(b, {
    kind: 'lava',
    min: at(-6, -3, -4), max: at(6, -1, 4),
    dir: at(0, 0, 0), power: 1, periodTicks: 0, activeTicks: 0,
  });

  // Four steam gusts across the pit-side ring corridors, blowing away from the pit.
  hazard(b, {
    kind: 'gust',
    min: at(6, 0, -4), max: at(10, 2, 0),
    dir: at(1, 0, 0), power: 4, periodTicks: 480, activeTicks: 90,
  });
  hazard(b, {
    kind: 'gust',
    min: at(6, 0, 0), max: at(10, 2, 4),
    dir: at(1, 0, 0), power: 4, periodTicks: 480, activeTicks: 90,
  });
  hazard(b, {
    kind: 'gust',
    min: at(-10, 0, -4), max: at(-6, 2, 0),
    dir: at(-1, 0, 0), power: 4, periodTicks: 480, activeTicks: 90,
  });
  hazard(b, {
    kind: 'gust',
    min: at(-10, 0, 0), max: at(-6, 2, 4),
    dir: at(-1, 0, 0), power: 4, periodTicks: 480, activeTicks: 90,
  });

  return deepFreeze({
    id: 'cinderkettle',
    name: ARENA_NAMES.cinderkettle,
    boundsMin: at(-18.5, -3.5, -14.5),
    boundsMax: at(18.5, 8, 14.5),
    killY: -4,
    ringStartRadius: 20,
    spawns: [
      at(-15, 0, -11),
      at(15, 0, -11),
      at(15, 0, 11),
      at(-15, 0, 11),
    ],
    rivalSpawns: [
      at(17, 0, 0),
      at(-17, 0, 0),
      at(0, 0, -13.5),
      at(0, 0, 13.5),
    ],
    solids: b.solids,
    ramps: b.ramps,
    crates: b.crates,
    hazards: b.hazards,
    props: b.props,
  });
}

/** The finished Cinderkettle Foundry ArenaDef. */
export const cinderkettle = buildCinderkettle();
deepFreeze(CLOSED_DECKS);

export default cinderkettle;
