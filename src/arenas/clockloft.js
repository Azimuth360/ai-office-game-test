// Clockloft Belfry: a 32 x 32 m bell loft with gear decks, escapement galleries
// and two collapsing bridges. Levels: 0 m nave floor, 1.5 m gear decks and 3.0 m escapements.
import { ARENA_NAMES, deepFreeze } from '../contracts/constants.js';
import {
  bridge, conveyor, crateRow, createBuilder, mirror, pillar, prop, ramp, terrace,
} from './kit.js';

const at = (x, y, z) => ({ x, y, z });

/**
 * Pairs of solids that are allowed to overlap in volume. Clockloft stacks and
 * abuts its decks without positive-volume overlaps, so the list stays empty.
 * @type {{a: number, b: number, reason: string}[]}
 */
export const ALLOWED_OVERLAPS = deepFreeze([]);

/**
 * Destructible bridge decks built with the kit's `closed: true` headroom
 * exemption. Clockloft's bridges have open floor beneath them, so this stays empty.
 * @type {number[]}
 */
export const CLOSED_DECKS = [];

/** Builds the frozen Clockloft Belfry ArenaDef. */
function buildClockloft() {
  const b = createBuilder();

  // 0 m nave floor over the whole 32 x 32 m footprint, centred on the origin.
  terrace(b, { min: at(-16, -1, -16), max: at(16, 0, 16) });

  // 1.5 m gear decks across the north and south sides.
  const gearDeck = terrace(b, { min: at(-9, 0, 5), max: at(9, 1.5, 9) });
  mirror(b, gearDeck, 'z');

  // 3.0 m escapement decks in the four corners, mirrored in x and z.
  const escapementDeck = terrace(b, { min: at(9, 0, 3), max: at(13, 3, 9) });
  mirror(b, escapementDeck, 'x');
  mirror(b, escapementDeck, 'z');
  mirror(b, escapementDeck, 'point');

  // Ramps from the gear decks up to each escapement deck, mirrored in x and z.
  const escapementRamp = ramp(b, {
    min: at(6, 1.5, 5.75), max: at(9, 3, 8.25), rise: '+x',
  });
  mirror(b, escapementRamp, 'x');
  mirror(b, escapementRamp, 'z');
  mirror(b, escapementRamp, 'point');

  // Ramps from the nave floor up to the gear decks, mirrored in x and z.
  const naveRamp = ramp(b, { min: at(3, 0, 2), max: at(5.5, 1.5, 5), rise: '+z' });
  mirror(b, naveRamp, 'x');
  mirror(b, naveRamp, 'z');
  mirror(b, naveRamp, 'point');

  // Porch ramps from the nave floor up to the gear decks on the z axis.
  const porchRamp = ramp(b, {
    min: at(-1.5, 0, 9), max: at(1.5, 1.5, 12), rise: '-z',
  });
  mirror(b, porchRamp, 'z');

  // Two collapsing bridges at 3.0 m joining north and south escapement decks.
  const eastBridge = bridge(b, {
    min: at(9.75, 2.85, -3), max: at(12.25, 3, 3),
  });
  mirror(b, eastBridge, 'x');

  // Four conveyors, 0.1 m high, power 2: two gear belts in the nave and two on the decks.
  conveyor(b, {
    min: at(-2.5, 0, -2), max: at(2.5, 0.1, -1),
    dir: at(1, 0, 0), power: 2, periodTicks: 0,
  });
  conveyor(b, {
    min: at(-2.5, 0, 1), max: at(2.5, 0.1, 2),
    dir: at(-1, 0, 0), power: 2, periodTicks: 0,
  });
  conveyor(b, {
    min: at(-5, 1.5, 6.25), max: at(5, 1.6, 7.75),
    dir: at(1, 0, 0), power: 2, periodTicks: 0,
  });
  conveyor(b, {
    min: at(-5, 1.5, -7.75), max: at(5, 1.6, -6.25),
    dir: at(-1, 0, 0), power: 2, periodTicks: 0,
  });

  // Four heavy pillars on the nave floor, one mirrored set with room around each.
  const heavyPillar = pillar(b, {
    min: at(10.25, 0, 10.6),
    max: at(11.05, 1.5, 11.4),
    form: 'heavy',
  });
  mirror(b, heavyPillar, 'x');
  mirror(b, heavyPillar, 'z');
  mirror(b, heavyPillar, 'point');

  // 28 crates: seven mirrored quartets, four plain and three banded.
  const crateSets = [
    { pos: at(11.85, 0, 9.8), maxHp: 2 },
    { pos: at(5.8, 0, 0.8), maxHp: 1 },
    { pos: at(7.5, 0, 4.2), maxHp: 1 },
    { pos: at(2.5, 1.5, 8.4), maxHp: 1 },
    { pos: at(4.5, 1.5, 5.6), maxHp: 1 },
    { pos: at(11.5, 3, 7.5), maxHp: 2 },
    { pos: at(10.5, 3, 4.5), maxHp: 2 },
  ];
  for (const set of crateSets) {
    const [first] = crateRow(b, {
      start: set.pos, count: 1, maxHp: set.maxHp, loot: null,
    });
    mirror(b, first, 'x');
    mirror(b, first, 'z');
    mirror(b, first, 'point');
  }

  // Loot on exactly 14 crates, covering every useful PickupKind and the best loot at 3.0 m.
  const lootPlan = [
    [0, 'bombUp'], [1, 'fireUp'], [2, 'speedUp'], [3, 'heart'],
    [4, 'bombUp'], [8, 'fireUp'],
    [12, 'speedUp'], [14, 'heart'],
    [16, 'kick'], [18, 'miniPack'],
    [20, 'megaCore'], [22, 'remote'],
    [24, 'kick'], [26, 'miniPack'],
  ];
  for (const [index, loot] of lootPlan) b.crates[index].loot = loot;

  // Four crystals on the nave floor, one mirrored set in pairs near (7, 0, +-1).
  const crystal = prop(b, { kind: 'crystal', pos: at(7, 0, 1) });
  mirror(b, crystal, 'x');
  mirror(b, crystal, 'z');
  mirror(b, crystal, 'point');

  return deepFreeze({
    id: 'clockloft',
    name: ARENA_NAMES.clockloft,
    boundsMin: at(-16.5, -1.5, -16.5),
    boundsMax: at(16.5, 8, 16.5),
    killY: -4,
    ringStartRadius: 21,
    spawns: [
      at(-13.5, 0, -13.5),
      at(13.5, 0, -13.5),
      at(13.5, 0, 13.5),
      at(-13.5, 0, 13.5),
    ],
    rivalSpawns: [
      at(14.5, 0, 0),
      at(-14.5, 0, 0),
      at(0, 0, -14),
      at(0, 0, 14),
    ],
    solids: b.solids,
    ramps: b.ramps,
    crates: b.crates,
    hazards: b.hazards,
    props: b.props,
  });
}

/** The finished Clockloft Belfry ArenaDef. */
export const clockloft = buildClockloft();
deepFreeze(CLOSED_DECKS);

export default clockloft;
