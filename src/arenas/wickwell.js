// Wickwell Yard: a 30 x 30 m scrapyard with a central pinwheel well tower.
// Levels: 0 m yard floor, 1.5 m banks and 3.0 m side decks and well tower.
import { ARENA_NAMES, deepFreeze } from '../contracts/constants.js';
import {
  bridge, crateRow, createBuilder, hazard, pillar, prop, ramp, terrace,
} from './kit.js';

const at = (x, y, z) => ({ x, y, z });

/** Negates a number without ever producing -0. */
const negate = (v) => (v === 0 ? 0 : -v);

/** Copies a box, normalising zero coordinates to positive zero. */
function copyBox(box) {
  return {
    min: { x: negate(negate(box.min.x)), y: box.min.y, z: negate(negate(box.min.z)) },
    max: { x: negate(negate(box.max.x)), y: box.max.y, z: negate(negate(box.max.z)) },
  };
}

/**
 * Turns an axis-aligned box one quarter turn about the origin: a box with
 * min (x0, y0, z0) and max (x1, y1, z1) becomes min (-z1, y0, x0) and
 * max (-z0, y1, x1). Zero coordinates are written as 0 - z so no -0 appears.
 * @param {{min: {x: number, y: number, z: number}, max: {x: number, y: number, z: number}}} box
 * @returns {{min: object, max: object}[]} the box and its three quarter turns
 */
export function quarterTurns(box) {
  const turn = (source) => ({
    min: { x: 0 - source.max.z, y: source.min.y, z: source.min.x },
    max: { x: 0 - source.min.z, y: source.max.y, z: source.max.x },
  });
  const first = copyBox(box);
  const second = turn(first);
  const third = turn(second);
  const fourth = turn(third);
  return [first, second, third, fourth];
}

/** Turns a point one quarter turn about the origin. */
function turnPoint(point) {
  return { x: 0 - point.z, y: point.y, z: point.x };
}

/** The four quarter turns of a point, in turning order. */
function quarterPoints(point) {
  const out = [{ ...point }];
  for (let i = 1; i < 4; i++) out.push(turnPoint(out[i - 1]));
  return out;
}

/** Rise after one quarter turn: '+x' -> '+z' -> '-x' -> '-z' -> '+x'. */
const RISE_TURN = deepFreeze({ '+x': '+z', '+z': '-x', '-x': '-z', '-z': '+x' });

/** The rise of a ramp after `turns` quarter turns. */
function turnRise(rise, turns) {
  let out = rise;
  for (let i = 0; i < turns; i++) out = RISE_TURN[out];
  return out;
}

/** Adds a terrace in all four quarter turns of its base box. */
function turnedTerrace(builder, box) {
  for (const turned of quarterTurns(box)) terrace(builder, turned);
}

/** Adds a ramp in all four quarter turns of its base box and rise. */
function turnedRamp(builder, box, rise) {
  const boxes = quarterTurns(box);
  for (let i = 0; i < boxes.length; i++) {
    ramp(builder, { min: boxes[i].min, max: boxes[i].max, rise: turnRise(rise, i) });
  }
}

/** Adds a bridge in all four quarter turns of its base box. */
function turnedBridge(builder, box) {
  for (const turned of quarterTurns(box)) bridge(builder, turned);
}

/**
 * Adds a quarter-turn set of crates at a base position, with per-turn loot.
 * @param {object} builder
 * @param {{x: number, y: number, z: number}} start base crate position
 * @param {number} maxHp crate hit points
 * @param {(string|null)[]} loots one loot entry per quarter turn
 */
function turnedCrates(builder, start, maxHp, loots) {
  const points = quarterPoints(start);
  for (let i = 0; i < points.length; i++) {
    crateRow(builder, { start: points[i], count: 1, maxHp, loot: loots[i] });
  }
}

/**
 * Pairs of solids that are allowed to overlap in volume. Wickwell's floors,
 * tower, decks and ramps meet without positive-volume overlaps.
 * @type {{a: number, b: number, reason: string}[]}
 */
export const ALLOWED_OVERLAPS = deepFreeze([]);

/**
 * Destructible decks built with the kit's `closed: true` headroom exemption.
 * The four rope bridges have open yard below, so none needs the exemption.
 * @type {number[]}
 */
export const CLOSED_DECKS = [];

/** Builds the frozen Wickwell Yard ArenaDef. */
function buildWickwell() {
  const b = createBuilder();

  // 0 m scrapyard floor over the whole 30 x 30 m footprint, centred on the origin.
  terrace(b, { min: at(-15, -1, -15), max: at(15, 0, 15) });

  // 3 m well tower: five stacked boxes forming a pinwheel, already quarter-turn symmetric.
  const tower = [
    [-4, 4, -1, 1],
    [-1.8, 4, 1, 1.8],
    [-1.8, 1, 1.8, 4],
    [-4, 1.8, -1.8, -1],
    [-1, 1.8, -4, -1.8],
  ];
  for (const [x0, x1, z0, z1] of tower) {
    terrace(b, { min: at(x0, 0, z0), max: at(x1, 3, z1) });
  }

  // Tower ramp (in the pinwheel notch), side deck, bank, deck ramp, bank ramp and rope bridge.
  turnedRamp(b, { min: at(1, 0, 1.8), max: at(7, 3, 4) }, '-x');
  turnedTerrace(b, { min: at(8.5, 0, -2.5), max: at(11.5, 3, 2.5) });
  turnedTerrace(b, { min: at(8.5, 0, 2.5), max: at(11.5, 1.5, 9) });
  turnedRamp(b, { min: at(8.5, 1.5, 2.5), max: at(11.5, 3, 5.5) }, '-z');
  turnedRamp(b, { min: at(5.5, 0, 6), max: at(8.5, 1.5, 8.5) }, '+x');
  turnedBridge(b, { min: at(4, 2.85, -1), max: at(8.5, 3, 1) });

  // 28 crates in seven quarter-turn sets: 20 plain (1 HP) and 8 banded (2 HP).
  // Loot sits on exactly 14 crates; best loot (megaCore and remote) is on the tower.
  turnedCrates(b, at(3, 3, 0.8), 2, ['megaCore', 'remote', 'heart', 'speedUp']);
  turnedCrates(b, at(-2.1, 0, -5.05), 1, ['kick', 'kick', 'kick', 'kick']);
  turnedCrates(b, at(10.6, 3, 1.6), 1, ['bombUp', 'fireUp', null, null]);
  turnedCrates(b, at(10.5, 1.5, 7.5), 2, ['miniPack', 'heart', null, null]);
  turnedCrates(b, at(-10.5, 0, 4.75), 1, ['speedUp', 'bombUp', null, null]);
  turnedCrates(b, at(-10.5, 0, 6.5), 1, [null, null, null, null]);
  turnedCrates(b, at(-10.5, 0, 8.25), 1, [null, null, null, null]);

  // Four heavy 0.8 x 0.8 x 1.5 m pillars on the 0 m floor, one quarter-turn set.
  for (const center of quarterPoints(at(-3.3, 0, -6.25))) {
    pillar(b, {
      min: at(center.x - 0.4, 0, center.z - 0.4),
      max: at(center.x + 0.4, 1.5, center.z + 0.4),
      form: 'heavy',
    });
  }

  // Four 1.2 x 1.2 x 0.1 m bounce pads on the 0 m floor against the 1.5 m banks.
  for (const pad of quarterTurns({ min: at(9.6, 0, 9), max: at(10.8, 0.1, 10.2) })) {
    hazard(b, {
      kind: 'bouncePad', min: pad.min, max: pad.max,
      dir: at(0, 1, 0), power: 9, periodTicks: 0, activeTicks: 0,
    });
  }

  // Set piece 1 props: one mine and one barrel per side, turned four times each.
  for (const pos of quarterPoints(at(6.25, 0, -1.4))) prop(b, { kind: 'mine', pos });
  for (const pos of quarterPoints(at(8, 0, -3.6))) prop(b, { kind: 'barrel', pos });

  const partySpawns = quarterPoints(at(-12.75, 0, -12.75));
  const rivalSpawns = quarterPoints(at(13.25, 0, 0)).map((p) => ({ x: p.x, y: 0, z: p.z }));

  return deepFreeze({
    id: 'wickwell',
    name: ARENA_NAMES.wickwell,
    boundsMin: at(-15.5, -1.5, -15.5),
    boundsMax: at(15.5, 8, 15.5),
    killY: -4,
    ringStartRadius: 20,
    spawns: partySpawns,
    rivalSpawns,
    solids: b.solids,
    ramps: b.ramps,
    crates: b.crates,
    hazards: b.hazards,
    props: b.props,
  });
}

/** The finished Wickwell Yard ArenaDef. */
export const wickwell = buildWickwell();
deepFreeze(CLOSED_DECKS);

export default wickwell;
