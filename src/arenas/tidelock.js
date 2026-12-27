// Tidelock Baths: a 34 x 30 m tiled bathhouse split by two sunken canals.
// Levels: 0 m bath floor and canals, 1.5 m tiled banks and 3.0 m marble galleries.
import { ARENA_NAMES, deepFreeze } from '../contracts/constants.js';
import {
  bridge, crateRow, createBuilder, hazard, mirror, pillar, prop, ramp, terrace,
} from './kit.js';

const at = (x, y, z) => ({ x, y, z });

/**
 * Pairs of solids that are allowed to overlap in volume. Tidelock stacks its
 * banks and galleries on the bath floor without positive-volume overlaps.
 * @type {{a: number, b: number, reason: string}[]}
 */
export const ALLOWED_OVERLAPS = deepFreeze([]);

/**
 * Destructible bridge decks built with the kit's `closed: true` headroom
 * exemption. Their 0.15 m decks sit over a lower surface with 1.35 m below.
 * @type {number[]}
 */
export const CLOSED_DECKS = [];

/** Builds the frozen Tidelock Baths ArenaDef. */
function buildTidelock() {
  const b = createBuilder();

  // 0 m bath floor over the whole 34 x 30 m footprint, centred on the origin.
  terrace(b, { min: at(-17, -1, -15), max: at(17, 0, 15) });

  // 1.5 m tiled banks flanking two long canals along z (x in [-9,-5] and [5,9]).
  terrace(b, { min: at(-12.5, 0, -7), max: at(-9, 1.5, 7) });
  terrace(b, { min: at(-5, 0, -10), max: at(5, 1.5, 10) });
  terrace(b, { min: at(9, 0, -7), max: at(12.5, 1.5, 7) });

  // Two 3.0 m marble galleries on the central bank, separated by a 1.5 m gap.
  terrace(b, { min: at(-2.5, 1.5, 2), max: at(2.5, 3, 5) });
  terrace(b, { min: at(-2.5, 1.5, -5), max: at(2.5, 3, -2) });

  // Permanent ramps from the 0 m perimeter up to the outer 1.5 m banks.
  ramp(b, { min: at(9.5, 0, 7), max: at(12, 1.5, 10), rise: '-z' });
  ramp(b, { min: at(-12, 0, 7), max: at(-9.5, 1.5, 10), rise: '-z' });
  ramp(b, { min: at(9.5, 0, -10), max: at(12, 1.5, -7), rise: '+z' });
  ramp(b, { min: at(-12, 0, -10), max: at(-9.5, 1.5, -7), rise: '+z' });

  // Permanent ramps from the 0 m team area up to the central 1.5 m bank.
  ramp(b, { min: at(-1.5, 0, 10), max: at(1.5, 1.5, 13), rise: '-z' });
  ramp(b, { min: at(-1.5, 0, -13), max: at(1.5, 1.5, -10), rise: '+z' });

  // Permanent ramps from the central bank up to each 3.0 m gallery.
  ramp(b, { min: at(-1.5, 1.5, 5), max: at(1.5, 3, 8), rise: '-z' });
  ramp(b, { min: at(-1.5, 1.5, -8), max: at(1.5, 3, -5), rise: '+z' });

  // Two bank-to-bank bridges at 1.5 m across the canals, deck 0.15 m thick.
  const leftBridge = bridge(b, {
    min: at(-9, 1.35, -1.25), max: at(-5, 1.5, 1.25), closed: true,
  });
  CLOSED_DECKS.push(leftBridge.id);
  const rightBridge = mirror(b, leftBridge, 'x');
  CLOSED_DECKS.push(rightBridge.id);

  // One 3.0 m bridge from gallery to gallery across the central gap.
  const galleryBridge = bridge(b, {
    min: at(-1.25, 2.85, -2), max: at(1.25, 3, 2), closed: true,
  });
  CLOSED_DECKS.push(galleryBridge.id);

  // Four heavy pillars on the outer banks, each with 1.2 m free around it.
  for (const [x, z] of [[10.75, 2.2], [-10.75, 2.2], [10.75, -2.2], [-10.75, -2.2]]) {
    pillar(b, {
      min: at(x - 0.4, 1.5, z - 0.4),
      max: at(x + 0.4, 3, z + 0.4),
      form: 'heavy',
    });
  }

  // 24 crates: six point-mirrored quartets; two quartets are banded (8 crates).
  const quartets = [
    at(10.5, 1.5, 5),
    at(3.5, 1.5, 3),
    at(9.55, 1.5, 3.4),
    at(1.5, 3, 3.5),
    at(14, 0, 6),
    at(5, 0, 13),
  ];
  for (const start of quartets) {
    const [first] = crateRow(b, { start, count: 1, maxHp: 1, loot: null });
    mirror(b, first, 'x');
    mirror(b, first, 'z');
    mirror(b, first, 'point');
  }
  for (const index of [4, 5, 6, 7, 12, 13, 14, 15]) b.crates[index].maxHp = 2;

  // Loot on exactly half the crates, covering every useful PickupKind once or twice.
  const lootPlan = [
    'bombUp', 'fireUp', 'speedUp', 'heart', 'kick', 'remote',
    'miniPack', 'megaCore', 'bombUp', 'fireUp', 'speedUp', 'heart',
  ];
  for (let i = 0; i < lootPlan.length; i++) b.crates[i * 2].loot = lootPlan[i];

  // Three crystals on the galleries and central bank, two mines in the canals.
  prop(b, { kind: 'crystal', pos: at(0, 3, 3.5) });
  prop(b, { kind: 'crystal', pos: at(0, 3, -3.5) });
  prop(b, { kind: 'crystal', pos: at(0, 1.5, 0) });
  prop(b, { kind: 'mine', pos: at(-7, 0, 0) });
  prop(b, { kind: 'mine', pos: at(7, 0, 0) });

  // Tide hazards fill the two canals at opposite directions, 360 of every 1200 ticks.
  hazard(b, {
    kind: 'tide',
    min: at(-9, 0, -7), max: at(-5, 1, 7),
    dir: at(0, 0, 1), power: 2, periodTicks: 1200, activeTicks: 360,
  });
  hazard(b, {
    kind: 'tide',
    min: at(5, 0, -7), max: at(9, 1, 7),
    dir: at(0, 0, -1), power: 2, periodTicks: 1200, activeTicks: 360,
  });

  // Four bounce pads on the 0 m floor beside the outer 1.5 m banks.
  for (const [x0, z0] of [[12.5, 2.4], [-13.7, 2.4], [12.5, -3.6], [-13.7, -3.6]]) {
    hazard(b, {
      kind: 'bouncePad',
      min: at(x0, 0, z0), max: at(x0 + 1.2, 0.1, z0 + 1.2),
      dir: at(0, 1, 0), power: 9, periodTicks: 0, activeTicks: 0,
    });
  }

  return deepFreeze({
    id: 'tidelock',
    name: ARENA_NAMES.tidelock,
    boundsMin: at(-17.5, -1.5, -15.5),
    boundsMax: at(17.5, 8, 15.5),
    killY: -4,
    ringStartRadius: 21,
    spawns: [
      at(-14.5, 0, -12.5),
      at(14.5, 0, -12.5),
      at(14.5, 0, 12.5),
      at(-14.5, 0, 12.5),
    ],
    rivalSpawns: [
      at(15, 0, 0),
      at(-15, 0, 0),
      at(0, 0, -13),
      at(0, 0, 13),
    ],
    solids: b.solids,
    ramps: b.ramps,
    crates: b.crates,
    hazards: b.hazards,
    props: b.props,
  });
}

/** The finished Tidelock Baths ArenaDef. */
export const tidelock = buildTidelock();
deepFreeze(CLOSED_DECKS);

export default tidelock;
