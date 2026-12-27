import test from 'node:test';
import assert from 'node:assert/strict';
import { ARENA_NAMES, PROPS } from '../../../src/contracts/constants.js';
import { len2 } from '../../../src/contracts/dmath.js';
import {
  createInputFrame, createMatchRules, createSlots, groundHeightAt, validate,
} from '../../../src/contracts/types.js';
import { validateEvent } from '../../../src/contracts/events.js';
import { createMatch } from '../../../src/modes/index.js';
import { createSim } from '../../../src/sim/index.js';
import { createBot } from '../../../src/ai/index.js';
import { getArena } from '../../../src/arenas/index.js';
import {
  ALLOWED_OVERLAPS, CLOSED_DECKS, quarterTurns, wickwell,
} from '../../../src/arenas/wickwell.js';
import { buildWalkMap, spawnProblems } from '../helpers/reach.js';
import { runArenaSuite } from '../helpers/suite.js';

const EPS = 1e-9;
const at = (x, y, z) => ({ x, y, z });

const suite = runArenaSuite(wickwell, {
  allowedOverlaps: ALLOWED_OVERLAPS,
  closedDecks: CLOSED_DECKS,
});

const floors = wickwell.solids.filter((s) => s.kind === 'floor');
const bridges = wickwell.solids.filter((s) => s.kind === 'bridge');
const pads = wickwell.hazards.filter((h) => h.kind === 'bouncePad');
const heavy = wickwell.solids.filter((s) => s.coverClass === 'heavy');
const towerBoxes = [
  [-4, 4, -1, 1],
  [-1.8, 4, 1, 1.8],
  [-1.8, 1, 1.8, 4],
  [-4, 1.8, -1.8, -1],
  [-1, 1.8, -4, -1.8],
];

const singleBridgeMaps = bridges.map((deck) => ({
  name: `bridge ${deck.id} gone`,
  map: buildWalkMap(wickwell, { removed: [deck.id] }),
}));
const noBridgesMap = buildWalkMap(wickwell, { removed: bridges.map((deck) => deck.id) });

/** Horizontal distance between a point and a box footprint. */
function pointBoxXZ(point, box) {
  const dx = Math.max(box.min.x - point.x, point.x - box.max.x, 0);
  const dz = Math.max(box.min.z - point.z, point.z - box.max.z, 0);
  return len2(dx, dz);
}

/** Horizontal gap between two boxes. */
function boxGapXZ(a, b) {
  const dx = Math.max(a.min.x - b.max.x, b.min.x - a.max.x, 0);
  const dz = Math.max(a.min.z - b.max.z, b.min.z - a.max.z, 0);
  return len2(dx, dz);
}

const xzOverlap = (a, b) => a.min.x < b.max.x - EPS && a.max.x > b.min.x + EPS
  && a.min.z < b.max.z - EPS && a.max.z > b.min.z + EPS;

const crateBox = (crate) => ({
  min: at(crate.pos.x - 0.5, crate.pos.y, crate.pos.z - 0.5),
  max: at(crate.pos.x + 0.5, crate.pos.y + 1, crate.pos.z + 0.5),
});

const propBox = (item) => {
  const { radius, height } = PROPS[item.kind];
  return {
    min: at(item.pos.x - radius, item.pos.y, item.pos.z - radius),
    max: at(item.pos.x + radius, item.pos.y + height, item.pos.z + radius),
  };
};

/** Turns a point one quarter turn about the origin without producing -0. */
const turnPoint = (point) => ({ x: 0 - point.z, y: point.y, z: point.x });

/** The four quarter turns of a point, in turning order. */
function quarterPoints(point) {
  const out = [{ ...point }];
  for (let i = 1; i < 4; i++) out.push(turnPoint(out[i - 1]));
  return out;
}

const fmt = (v) => v.toFixed(6);
const boxKey = (box) => `${fmt(box.min.x)},${fmt(box.min.y)},${fmt(box.min.z)}`
  + `|${fmt(box.max.x)},${fmt(box.max.y)},${fmt(box.max.z)}`;
const pointKey = (point) => `${fmt(point.x)},${fmt(point.y)},${fmt(point.z)}`;

const RISE_TURN = { '+x': '+z', '+z': '-x', '-x': '-z', '-z': '+x' };

/** The rise of a ramp after `turns` quarter turns. */
function turnRise(rise, turns) {
  let out = rise;
  for (let i = 0; i < turns; i++) out = RISE_TURN[out];
  return out;
}

/** True when `crate` sits on the central well tower footprint at 3 m. */
function onTower(crate) {
  return crate.pos.y === 3
    && towerBoxes.some(([x0, x1, z0, z1]) => crate.pos.x >= x0 && crate.pos.x <= x1
      && crate.pos.z >= z0 && crate.pos.z <= z1);
}

/** Sorts coordinates and drops near-duplicates. */
function uniqueSorted(values) {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted.filter((v, i) => i === 0 || Math.abs(v - sorted[i - 1]) > EPS);
}

/** Volume of a target box covered by a union of axis-aligned boxes. */
function coveredVolume(target, boxes) {
  const clipped = [];
  for (const box of boxes) {
    const min = {
      x: Math.max(target.min.x, box.min.x),
      y: Math.max(target.min.y, box.min.y),
      z: Math.max(target.min.z, box.min.z),
    };
    const max = {
      x: Math.min(target.max.x, box.max.x),
      y: Math.min(target.max.y, box.max.y),
      z: Math.min(target.max.z, box.max.z),
    };
    if (min.x < max.x - EPS && min.y < max.y - EPS && min.z < max.z - EPS) clipped.push({ min, max });
  }
  if (clipped.length === 0) return 0;
  const xs = uniqueSorted([target.min.x, target.max.x, ...clipped.flatMap((b) => [b.min.x, b.max.x])]);
  const ys = uniqueSorted([target.min.y, target.max.y, ...clipped.flatMap((b) => [b.min.y, b.max.y])]);
  const zs = uniqueSorted([target.min.z, target.max.z, ...clipped.flatMap((b) => [b.min.z, b.max.z])]);
  let volume = 0;
  for (let ix = 0; ix < xs.length - 1; ix++) {
    for (let iy = 0; iy < ys.length - 1; iy++) {
      for (let iz = 0; iz < zs.length - 1; iz++) {
        const cx = (xs[ix] + xs[ix + 1]) / 2;
        const cy = (ys[iy] + ys[iy + 1]) / 2;
        const cz = (zs[iz] + zs[iz + 1]) / 2;
        if (clipped.some((b) => cx > b.min.x && cx < b.max.x
          && cy > b.min.y && cy < b.max.y && cz > b.min.z && cz < b.max.z)) {
          volume += (xs[ix + 1] - xs[ix]) * (ys[iy + 1] - ys[iy]) * (zs[iz + 1] - zs[iz]);
        }
      }
    }
  }
  return volume;
}

/** True when the target volume is fully covered by the union of boxes. */
function boxCoveredBy(target, boxes) {
  const targetVolume = (target.max.x - target.min.x)
    * (target.max.y - target.min.y) * (target.max.z - target.min.z);
  return Math.abs(coveredVolume(target, boxes) - targetVolume) <= 1e-6;
}

test('wickwell metadata, footprint, bounds, kill plane and ring radius', () => {
  assert.equal(wickwell.id, 'wickwell');
  assert.equal(wickwell.name, ARENA_NAMES.wickwell);
  assert.equal(wickwell.name, 'Wickwell Yard');

  const minX = Math.min(...floors.map((s) => s.min.x));
  const maxX = Math.max(...floors.map((s) => s.max.x));
  const minZ = Math.min(...floors.map((s) => s.min.z));
  const maxZ = Math.max(...floors.map((s) => s.max.z));
  assert.equal(minX, -15);
  assert.equal(maxX, 15);
  assert.equal(minZ, -15);
  assert.equal(maxZ, 15);
  assert.equal(maxX - minX, 30);
  assert.equal(maxZ - minZ, 30);
  assert.equal((minX + maxX) / 2, 0);
  assert.equal((minZ + maxZ) / 2, 0);

  assert.equal(wickwell.boundsMin.x, -15.5);
  assert.equal(wickwell.boundsMin.y, -1.5);
  assert.equal(wickwell.boundsMin.z, -15.5);
  assert.equal(wickwell.boundsMax.x, 15.5);
  assert.equal(wickwell.boundsMax.y, 8);
  assert.equal(wickwell.boundsMax.z, 15.5);
  assert.equal(wickwell.killY, -4);
  assert.equal(wickwell.ringStartRadius, 20);

  const lowestY = Math.min(
    ...wickwell.solids.map((s) => s.min.y),
    ...wickwell.ramps.map((r) => r.min.y),
    ...wickwell.hazards.map((h) => h.min.y),
  );
  const highestY = Math.max(
    ...wickwell.solids.map((s) => s.max.y),
    ...wickwell.ramps.map((r) => r.max.y),
    ...wickwell.crates.map((c) => c.pos.y + 1),
    ...wickwell.props.map((p) => p.pos.y + 1),
  );
  assert.ok(wickwell.boundsMin.y < lowestY);
  assert.ok(wickwell.boundsMax.y >= highestY + 4);
  assert.ok(wickwell.killY < wickwell.boundsMin.y);
  const minFloorTop = Math.min(...floors.map((s) => s.max.y));
  assert.ok(wickwell.killY <= minFloorTop - 3);

  for (const list of [wickwell.solids, wickwell.ramps, wickwell.hazards]) {
    for (const box of list) {
      assert.ok(box.min.x >= wickwell.boundsMin.x && box.max.x <= wickwell.boundsMax.x);
      assert.ok(box.min.y >= wickwell.boundsMin.y && box.max.y <= wickwell.boundsMax.y);
      assert.ok(box.min.z >= wickwell.boundsMin.z && box.max.z <= wickwell.boundsMax.z);
    }
  }
  for (const item of [...wickwell.crates, ...wickwell.props]) {
    assert.ok(item.pos.x >= wickwell.boundsMin.x && item.pos.x <= wickwell.boundsMax.x);
    assert.ok(item.pos.y >= wickwell.boundsMin.y && item.pos.y <= wickwell.boundsMax.y);
    assert.ok(item.pos.z >= wickwell.boundsMin.z && item.pos.z <= wickwell.boundsMax.z);
  }

  const spawns = [...wickwell.spawns, ...wickwell.rivalSpawns];
  const farthest = Math.max(...spawns.map((s) => len2(s.x, s.z)));
  assert.ok(wickwell.ringStartRadius >= farthest + 1);
});

test('wickwell has the exact crate, prop, pillar, bridge and hazard counts', () => {
  assert.equal(ALLOWED_OVERLAPS.length, 0);
  assert.deepEqual(CLOSED_DECKS, []);

  assert.equal(wickwell.crates.length, 28);
  assert.equal(wickwell.crates.filter((c) => c.maxHp === 1).length, 20);
  assert.equal(wickwell.crates.filter((c) => c.maxHp === 2).length, 8);

  assert.equal(wickwell.props.length, 8);
  assert.equal(wickwell.props.filter((p) => p.kind === 'mine').length, 4);
  assert.equal(wickwell.props.filter((p) => p.kind === 'barrel').length, 4);
  assert.equal(wickwell.props.filter((p) => p.kind === 'crystal').length, 0);
  for (const item of wickwell.props) assert.equal(item.pos.y, 0);

  assert.equal(heavy.length, 4);
  for (const solid of heavy) {
    assert.equal(solid.kind, 'pillar');
    assert.equal(solid.destructible, true);
    assert.equal(solid.maxHp, 3);
    assert.equal(solid.toppleable, true);
    assert.equal(solid.min.y, 0);
    assert.equal(solid.max.y, 1.5);
    assert.ok(Math.abs((solid.max.x - solid.min.x) - 0.8) < EPS);
    assert.ok(Math.abs((solid.max.z - solid.min.z) - 0.8) < EPS);
  }

  assert.equal(bridges.length, 4);
  for (const deck of bridges) {
    assert.equal(deck.kind, 'bridge');
    assert.equal(deck.destructible, true);
    assert.equal(deck.coverClass, 'light');
    assert.equal(deck.maxHp, 2);
    assert.equal(deck.toppleable, false);
    assert.equal(deck.min.y, 2.85);
    assert.equal(deck.max.y, 3);
    assert.ok(Math.abs((deck.max.y - deck.min.y) - 0.15) < EPS);
    assert.ok(Math.min(deck.max.x - deck.min.x, deck.max.z - deck.min.z) >= 2 - EPS);
  }

  for (const solid of wickwell.solids) {
    if (solid.destructible) {
      assert.ok(solid.maxHp > 0, `destructible solid ${solid.id} needs HP`);
    } else {
      assert.equal(solid.maxHp, 0, `permanent solid ${solid.id} needs 0 HP`);
      assert.equal(solid.toppleable, false, `permanent solid ${solid.id} cannot topple`);
    }
  }

  assert.equal(pads.length, 4);
  for (const pad of pads) {
    assert.equal(pad.kind, 'bouncePad');
    assert.ok(Math.abs((pad.max.x - pad.min.x) - 1.2) < EPS);
    assert.ok(Math.abs((pad.max.z - pad.min.z) - 1.2) < EPS);
    assert.equal(pad.min.y, 0);
    assert.ok(Math.abs((pad.max.y - pad.min.y) - 0.1) < EPS);
    assert.deepEqual(pad.dir, at(0, 1, 0));
    assert.equal(pad.power, 9);
    assert.equal(pad.periodTicks, 0);
    assert.equal(pad.activeTicks, 0);
  }
  assert.equal(wickwell.hazards.length, 4);
});

test('wickwell crates cover every level and loot follows the Tidelock rules', () => {
  const crateLevels = [...new Set(wickwell.crates.map((c) => c.pos.y))].sort((a, b) => a - b);
  assert.deepEqual(crateLevels, [0, 1.5, 3]);
  assert.ok(wickwell.crates.some((c) => c.pos.y === 0));
  assert.ok(wickwell.crates.some((c) => c.pos.y === 1.5));
  assert.ok(wickwell.crates.some((c) => c.pos.y === 3 && onTower(c)));
  assert.ok(wickwell.crates.some((c) => c.pos.y === 3 && !onTower(c)));
  for (const crate of wickwell.crates) {
    assert.equal(
      groundHeightAt(wickwell, null, crate.pos.x, crate.pos.z, crate.pos.y),
      crate.pos.y,
      `crate ${crate.id} has no floor at ${crate.pos.x},${crate.pos.y},${crate.pos.z}`,
    );
  }

  const looted = wickwell.crates.filter((c) => c.loot !== null);
  assert.equal(looted.length, 14);
  const useful = ['bombUp', 'fireUp', 'speedUp', 'heart', 'kick', 'remote', 'megaCore', 'miniPack'];
  assert.deepEqual([...new Set(looted.map((c) => c.loot))].sort(), [...useful].sort());
  assert.ok(looted.filter((c) => c.loot === 'megaCore').length <= 1);
  assert.ok(!looted.some((c) => c.loot === 'hex'));

  const towerCrates = wickwell.crates.filter(onTower);
  const towerLoot = towerCrates.map((c) => c.loot);
  assert.ok(towerLoot.includes('megaCore'), 'megaCore loot is on the tower');
  assert.ok(towerLoot.includes('remote'), 'remote loot is on the tower');
  for (const crate of looted) {
    if (crate.loot !== 'megaCore' && crate.loot !== 'remote') continue;
    assert.ok(onTower(crate), `best loot at ${crate.pos.x},${crate.pos.y},${crate.pos.z} is not on the tower`);
  }
});

test('wickwell walkable floor levels are exactly 0, 1.5 and 3.0 m', () => {
  const tops = [...new Set(floors.map((s) => s.max.y))].sort((a, b) => a - b);
  assert.deepEqual(tops, [0, 1.5, 3]);
  const large = floors.filter((s) => (s.max.x - s.min.x) * (s.max.z - s.min.z) >= 6);
  assert.deepEqual([...new Set(large.map((s) => s.max.y))].sort((a, b) => a - b), [0, 1.5, 3]);
  for (const y of [0, 1.5, 3]) {
    assert.ok(large.some((s) => s.max.y === y), `needs a floor terrace at ${y} m`);
  }

  assert.equal(wickwell.ramps.length, 12);
  for (const r of wickwell.ramps) {
    const slope = (r.max.y - r.min.y) / (r.max[r.rise[1]] - r.min[r.rise[1]]);
    assert.ok(slope <= 0.5 + EPS, `ramp ${r.id} slope ${slope} exceeds 0.5`);
    const shortSide = r.rise[1] === 'x'
      ? (r.max.z - r.min.z) : (r.max.x - r.min.x);
    assert.ok(shortSide >= 2 - EPS, `ramp ${r.id} is narrower than 2 m`);
  }
  assert.equal(wickwell.ramps.filter((r) => r.min.y === 0 && r.max.y === 3).length, 4);
  assert.equal(wickwell.ramps.filter((r) => r.min.y === 0 && r.max.y === 1.5).length, 4);
  assert.equal(wickwell.ramps.filter((r) => r.min.y === 1.5 && r.max.y === 3).length, 4);
});

test('wickwell repeats every quarter turn and quarterTurns avoids negative zero', () => {
  const sample = { min: at(2, -1, 0), max: at(4, 1, 2) };
  const sampleTurns = quarterTurns(sample);
  assert.equal(sampleTurns.length, 4);
  assert.deepEqual(sampleTurns[0], sample);
  assert.deepEqual(sampleTurns[1], { min: at(-2, -1, 2), max: at(0, 1, 4) });
  for (const box of sampleTurns) {
    for (const point of [box.min, box.max]) {
      for (const value of [point.x, point.y, point.z]) {
        assert.ok(!Object.is(value, -0), 'quarterTurns produced -0');
      }
    }
  }
  const rotatedBack = quarterTurns(sampleTurns[3])[1];
  assert.deepEqual(rotatedBack, sample);

  const solidBoxes = wickwell.solids.map((s) => ({
    min: { ...s.min }, max: { ...s.max },
  }));
  const solidKeys = new Set(solidBoxes.map(boxKey));
  for (const solid of wickwell.solids) {
    for (const turn of quarterTurns(solid)) {
      if (solidKeys.has(boxKey(turn))) continue;
      assert.ok(
        boxCoveredBy(turn, solidBoxes),
        `solid ${solid.id} turn ${boxKey(turn)} is not covered by the arena solids`,
      );
    }
  }

  const rampKeys = new Set(wickwell.ramps.map((r) => `${boxKey(r)}|${r.rise}`));
  for (const ramp of wickwell.ramps) {
    const turns = quarterTurns(ramp);
    for (let i = 0; i < 4; i++) {
      assert.ok(
        rampKeys.has(`${boxKey(turns[i])}|${turnRise(ramp.rise, i)}`),
        `ramp ${ramp.id} turn ${i} is missing`,
      );
    }
  }

  const crateKeys = new Set(wickwell.crates.map((c) => `${pointKey(c.pos)}|${c.maxHp}`));
  for (const crate of wickwell.crates) {
    for (const point of quarterPoints(crate.pos)) {
      assert.ok(
        crateKeys.has(`${pointKey(point)}|${crate.maxHp}`),
        `crate ${crate.id} turn at ${pointKey(point)} is missing`,
      );
    }
  }

  const propKeys = new Set(wickwell.props.map((p) => `${p.kind}|${pointKey(p.pos)}`));
  for (const item of wickwell.props) {
    for (const point of quarterPoints(item.pos)) {
      assert.ok(
        propKeys.has(`${item.kind}|${pointKey(point)}`),
        `prop ${item.id} turn at ${pointKey(point)} is missing`,
      );
    }
  }

  const hazardKey = (h, box) => {
    const dir = turnPoint(h.dir);
    return `${boxKey(box)}|${h.kind}|${pointKey(dir)}|${h.power}|${h.periodTicks}|${h.activeTicks}`;
  };
  const hazardKeys = new Set(wickwell.hazards.map((h) => hazardKey(h, h)));
  for (const hazard of wickwell.hazards) {
    for (const turn of quarterTurns(hazard)) {
      assert.ok(
        hazardKeys.has(hazardKey(hazard, turn)),
        `hazard ${hazard.id} turn ${boxKey(turn)} is missing`,
      );
    }
  }
});

test('wickwell crates, pillars and props avoid spawns, pads, bridges and ramps', () => {
  const spawns = [...wickwell.spawns, ...wickwell.rivalSpawns];
  const items = [
    ...wickwell.crates.map((crate) => ({ label: `crate ${crate.id}`, box: crateBox(crate) })),
    ...heavy.map((solid) => ({ label: `pillar ${solid.id}`, box: solid })),
    ...wickwell.props.map((item) => ({ label: `prop ${item.id}`, box: propBox(item) })),
  ];
  for (const { label, box } of items) {
    for (const spawn of spawns) {
      assert.ok(pointBoxXZ(spawn, box) >= 1.5 - EPS, `${label} is within 1.5 m of a spawn`);
    }
    for (const pad of pads) {
      assert.ok(!xzOverlap(box, pad), `${label} stands on a bounce pad`);
    }
    for (const deck of bridges) {
      assert.ok(!xzOverlap(box, deck), `${label} is on a bridge`);
    }
    for (const ramp of wickwell.ramps) {
      assert.ok(!xzOverlap(box, ramp), `${label} is on ramp ${ramp.id}`);
    }
  }
});

test('wickwell pillars leave room around them and pads sit clear beside 1.5 m banks', () => {
  for (const solid of heavy) {
    for (const other of [...wickwell.solids, ...wickwell.ramps]) {
      if (other === solid) continue;
      if (other.max.y <= solid.min.y + EPS) continue; // the supporting floor below
      assert.ok(boxGapXZ(solid, other) >= 1.2 - EPS, `pillar ${solid.id} is crowded by ${other.id}`);
    }
    for (const crate of wickwell.crates) {
      if (crate.loot === 'kick') continue; // shielded set piece crates sit close on purpose
      assert.ok(
        boxGapXZ(solid, crateBox(crate)) >= 1.2 - EPS,
        `pillar ${solid.id} is crowded by crate ${crate.id}`,
      );
    }
  }

  const spawns = [...wickwell.spawns, ...wickwell.rivalSpawns];
  for (const pad of pads) {
    for (const spawn of spawns) {
      assert.ok(pointBoxXZ(spawn, pad) >= 1.5 - EPS, `pad ${pad.id} is too close to a spawn`);
    }
    for (const ramp of wickwell.ramps) {
      const gap = len2(
        Math.max(ramp.min.x - pad.max.x, pad.min.x - ramp.max.x, 0),
        Math.max(ramp.min.z - pad.max.z, pad.min.z - ramp.max.z, 0),
      );
      assert.ok(gap >= 1 - EPS, `pad ${pad.id} is at the foot of ramp ${ramp.id}`);
    }
    assert.ok(
      floors.some((floor) => floor.max.y === 1.5 && boxGapXZ(pad, floor) <= 0.01),
      `pad ${pad.id} is not beside a 1.5 m bank`,
    );
  }
});

test('wickwell outer lane stays clear on all four sides', () => {
  const lane = { min: at(11.5, 0, -15), max: at(15, 0.2, 15) };
  const lanes = quarterTurns(lane);
  const blockers = [
    ...wickwell.solids.filter((s) => !(s.kind === 'floor' && s.min.y === -1)),
    ...wickwell.ramps,
    ...wickwell.hazards,
    ...wickwell.crates.map(crateBox),
    ...heavy.map((solid) => ({ min: solid.min, max: solid.max })),
    ...wickwell.props.map(propBox),
  ];
  for (const strip of lanes) {
    for (const blocker of blockers) {
      assert.ok(!xzOverlap(strip, blocker), 'a blocker narrows the outer lane');
    }
  }
});

test('wickwell spawns meet spacing, clearance, blast and fairness rules', () => {
  const spawns = wickwell.spawns;
  const rivals = wickwell.rivalSpawns;
  assert.equal(spawns.length, 4);
  assert.equal(rivals.length, 4);
  assert.deepEqual(spawns, quarterPoints(at(-12.75, 0, -12.75)));
  assert.deepEqual(rivals, quarterPoints(at(13.25, 0, 0)));
  assert.ok(!Object.is(rivals[1].x, -0), 'quarter-turn rival spawn has no -0');
  for (let i = 0; i < spawns.length; i++) {
    for (let j = i + 1; j < spawns.length; j++) {
      const d = len2(spawns[i].x - spawns[j].x, spawns[i].z - spawns[j].z);
      assert.ok(d >= 18, `spawns ${i} and ${j} are only ${d} m apart`);
    }
  }
  for (let i = 0; i < rivals.length; i++) {
    for (let j = 0; j < spawns.length; j++) {
      const d = len2(rivals[i].x - spawns[j].x, rivals[i].z - spawns[j].z);
      assert.ok(d >= 8, `rival spawn ${i} is only ${d} m from spawn ${j}`);
    }
  }
  for (const spawn of [...spawns, ...rivals]) {
    for (const loose of [...wickwell.crates, ...wickwell.props]) {
      const d = len2(loose.pos.x - spawn.x, loose.pos.z - spawn.z);
      assert.ok(d >= 1.5, `loose item at ${loose.pos.x},${loose.pos.z} is ${d} m from a spawn`);
    }
  }
  assert.ok(suite.reach.fairness);
  assert.ok(suite.reach.fairness.spread <= 0.15);
  assert.equal(suite.reach.fairness.distances.length, 4);
  assert.ok(suite.reach.fairness.distances.every((d) => Number.isFinite(d)));
});

test('all spawns still reach each other and every level with any bridge or all bridges gone', () => {
  const levels = [0, 1.5, 3];
  const cases = [...singleBridgeMaps, { name: 'all bridges gone', map: noBridgesMap }];
  for (const { name, map } of cases) {
    assert.deepEqual(spawnProblems(map), [], name);
    for (const spawn of [...wickwell.spawns, ...wickwell.rivalSpawns]) {
      const flood = map.from(spawn);
      for (const y of levels) {
        const reached = map.nodes.some((node, i) => node.floor && node.clear
          && Math.abs(node.y - y) < EPS && flood.dist[i] < Infinity);
        assert.ok(reached, `${name}: spawn at ${spawn.x},${spawn.z} cannot reach ${y} m`);
      }
    }
  }
});

test('one all-bot match on Wickwell ends with a valid MatchResult', () => {
  const config = {
    mode: 'battle',
    teamMode: 'ffa',
    arenaId: 'wickwell',
    seed: 0x51a7c0de,
    slots: createSlots(['bot', 'bot', 'bot', 'bot'], 'normal'),
    roundsToWin: 1,
    campaignId: null,
    stage: 0,
    rules: createMatchRules({ chaos: 0 }),
  };
  assert.deepEqual(validate('MatchConfig', config), []);
  const match = createMatch(config, { createSim, createBot, getArena });
  const idle = Array.from({ length: 8 }, () => createInputFrame());
  let setupTicks = 0;
  while (match.getView().phase !== 'playing' && !match.getResult() && setupTicks < 1000) {
    match.update(idle);
    setupTicks += 1;
  }
  assert.equal(match.getView().phase, 'playing', 'wickwell reached playing');
  let updates = 0;
  while (!match.getResult() && updates < 100000) {
    const events = match.update(idle);
    updates += 1;
    for (const event of events) {
      assert.deepEqual(validateEvent(event), [], `invalid event ${JSON.stringify(event)}`);
    }
  }
  const result = match.getResult();
  assert.ok(result, 'wickwell all-bot match ends');
  assert.deepEqual(validate('MatchResult', result), []);
  assert.deepEqual(validate('MatchView', match.getView()), []);
  assert.equal(match.getView().phase, 'matchEnd');
  assert.equal(result.mode, 'battle');
  assert.ok(result.ticks > 0);
  assert.equal(result.players.length, 4);
  match.dispose();
});
