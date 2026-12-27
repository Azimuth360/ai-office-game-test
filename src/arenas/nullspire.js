// Nullspire Citadel: a 32 x 32 m citadel around a central keep and two open rim notches.
// Levels: 0 m base, 1.5 m gallery, 3.0 m rim and 4.5 m keep top.
import { ARENA_NAMES, deepFreeze } from '../contracts/constants.js';
import {
  crateRow, createBuilder, hazard, mirror, pillar, prop, ramp, terrace, walkway,
} from './kit.js';

const at = (x, y, z) => ({ x, y, z });

/**
 * Pairs of solids that are allowed to overlap in volume. Nullspire stacks its
 * terraces without any positive-volume overlaps, so the list is empty.
 * @type {{a: number, b: number, reason: string}[]}
 */
export const ALLOWED_OVERLAPS = deepFreeze([]);

/**
 * Decks built with the kit's `closed: true` headroom exemption. The two rim
 * walkways cross the open notches, where no solid sits below them.
 * @type {number[]}
 */
export const CLOSED_DECKS = [];

/** Builds the frozen Nullspire Citadel ArenaDef. */
function buildNullspire() {
  const b = createBuilder();

  // 0 m base floor: a central block plus four rim-foot strips leaving two open
  // notches on the east and west edges at z -1.5 to 1.5.
  terrace(b, { min: at(-13, -1, -16), max: at(13, 0, 16) });
  terrace(b, { min: at(13, -1, 1.5), max: at(16, 0, 16) });
  terrace(b, { min: at(13, -1, -16), max: at(16, 0, -1.5) });
  terrace(b, { min: at(-16, -1, 1.5), max: at(-13, 0, 16) });
  terrace(b, { min: at(-16, -1, -16), max: at(-13, 0, -1.5) });

  // 1.5 m gallery around the keep.
  terrace(b, { min: at(-13, 0, -9.5), max: at(13, 1.5, 9.5) });

  // 4.5 m keep top.
  terrace(b, { min: at(-2.5, 1.5, -2.5), max: at(2.5, 4.5, 2.5) });

  // 3.0 m rim halves on the east and west edges.
  terrace(b, { min: at(13, 0, 1.5), max: at(16, 3, 9.5) });
  terrace(b, { min: at(13, 0, -9.5), max: at(16, 3, -1.5) });
  terrace(b, { min: at(-16, 0, 1.5), max: at(-13, 3, 9.5) });
  terrace(b, { min: at(-16, 0, -9.5), max: at(-13, 3, -1.5) });

  // Four keep ramps from the gallery up to the keep top.
  const eastKeepRamp = ramp(b, {
    min: at(2.5, 1.5, -1.2), max: at(8.5, 4.5, 1.2), rise: '-x',
  });
  mirror(b, eastKeepRamp, 'x');
  const northKeepRamp = ramp(b, {
    min: at(-1.2, 1.5, 2.5), max: at(1.2, 4.5, 8.5), rise: '-z',
  });
  mirror(b, northKeepRamp, 'z');

  // Four rim ramps from the gallery up to the rim.
  const eastRimRamp = ramp(b, {
    min: at(10, 1.5, 5), max: at(13, 3, 7.5), rise: '+x',
  });
  mirror(b, eastRimRamp, 'x');
  mirror(b, eastRimRamp, 'z');
  mirror(b, eastRimRamp, 'point');

  // Four outer ramps from the base floor up to the gallery.
  const northOuterRamp = ramp(b, {
    min: at(5, 0, 9.5), max: at(7.5, 1.5, 12.5), rise: '-z',
  });
  mirror(b, northOuterRamp, 'x');
  mirror(b, northOuterRamp, 'z');
  mirror(b, northOuterRamp, 'point');

  // Two crumble walkways over the open notches, joining the rim halves at 3.0 m.
  const eastWalkway = walkway(b, {
    min: at(13.25, 2.85, -1.5), max: at(15.75, 3, 1.5),
  });
  mirror(b, eastWalkway, 'x');

  // 22 crates: five point-mirrored quartets plus one mirrored pair on the keep top.
  // The first four quartets are plain; the rim quartet and keep-top pair are banded.
  const quartets = [
    at(10.5, 0, 14.5),
    at(10, 0, 11),
    at(9, 1.5, 9),
    at(11.5, 1.5, 8.5),
    at(13.5, 3, 8.6),
  ];
  for (const start of quartets) {
    const [first] = crateRow(b, { start, count: 1, maxHp: 1, loot: null });
    mirror(b, first, 'x');
    mirror(b, first, 'z');
    mirror(b, first, 'point');
  }
  const [keepCrate] = crateRow(b, {
    start: at(1.5, 4.5, 1.5), count: 1, maxHp: 2, loot: null,
  });
  mirror(b, keepCrate, 'point');
  // Six banded crates: the four on the rim and the two on the keep top.
  for (let i = 16; i < b.crates.length; i++) b.crates[i].maxHp = 2;

  // Loot on exactly 11 crates: all eight useful PickupKinds, one megaCore and no hex.
  const lootPlan = [
    [16, 'remote'], [17, 'bombUp'], [18, 'fireUp'], [19, 'speedUp'],
    [8, 'heart'], [9, 'kick'], [10, 'miniPack'], [11, 'heart'],
    [20, 'megaCore'], [21, 'bombUp'], [2, 'speedUp'],
  ];
  for (const [index, loot] of lootPlan) b.crates[index].loot = loot;

  // Four heavy pillars on the gallery, one in each quarter between the keep ramps.
  const galleryPillar = pillar(b, {
    min: at(5.6, 1.5, 5.6), max: at(6.4, 3, 6.4), form: 'heavy',
  });
  mirror(b, galleryPillar, 'x');
  mirror(b, galleryPillar, 'z');
  mirror(b, galleryPillar, 'point');

  // Two heavy pillars on opposite rim halves, set in for the wall set piece.
  const rimPillar = pillar(b, {
    min: at(14.3, 3, 6.4), max: at(15.1, 4.5, 7.2), form: 'heavy',
  });
  mirror(b, rimPillar, 'point');

  // Two mines on the rim beside the walkways and two crystals on the gallery, point-mirrored.
  const mine = prop(b, { kind: 'mine', pos: at(15, 3, 2) });
  mirror(b, mine, 'point');
  const crystal = prop(b, { kind: 'crystal', pos: at(8, 1.5, 3) });
  mirror(b, crystal, 'point');

  // Four rim gusts, one over each rim half, blowing outward toward the edge.
  const rimGust = hazard(b, {
    kind: 'gust',
    min: at(13, 3, 2.5), max: at(16, 5, 5),
    dir: at(1, 0, 0), power: 4, periodTicks: 480, activeTicks: 90,
  });
  mirror(b, rimGust, 'x');
  mirror(b, rimGust, 'z');
  mirror(b, rimGust, 'point');

  // Four bounce pads on the 0 m floor against the gallery's north and south walls.
  const galleryPad = hazard(b, {
    kind: 'bouncePad',
    min: at(2.4, 0, 9.5), max: at(3.6, 0.1, 10.7),
    dir: at(0, 1, 0), power: 9, periodTicks: 0, activeTicks: 0,
  });
  mirror(b, galleryPad, 'x');
  mirror(b, galleryPad, 'z');
  mirror(b, galleryPad, 'point');

  return deepFreeze({
    id: 'nullspire',
    name: ARENA_NAMES.nullspire,
    boundsMin: at(-16.5, -3.5, -16.5),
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
      at(11.5, 1.5, 0),
      at(-11.5, 1.5, 0),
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

/** The finished Nullspire Citadel ArenaDef. */
export const nullspire = buildNullspire();
deepFreeze(CLOSED_DECKS);

export default nullspire;
