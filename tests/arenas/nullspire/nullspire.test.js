import test from 'node:test';
import assert from 'node:assert/strict';
import { ARENA_NAMES, PROPS } from '../../../src/contracts/constants.js';
import { len2 } from '../../../src/contracts/dmath.js';
import {
  createInputFrame, createMatchRules, createSlots, groundHeightAt,
} from '../../../src/contracts/types.js';
import { createSim } from '../../../src/sim/index.js';
import { ALLOWED_OVERLAPS, CLOSED_DECKS, nullspire } from '../../../src/arenas/nullspire.js';
import { buildWalkMap, spawnProblems } from '../helpers/reach.js';
import { runArenaSuite } from '../helpers/suite.js';

const EPS = 1e-9;
const at = (x, y, z) => ({ x, y, z });

const suite = runArenaSuite(nullspire, {
  allowedOverlaps: ALLOWED_OVERLAPS,
  closedDecks: CLOSED_DECKS,
});

const floors = nullspire.solids.filter((s) => s.kind === 'floor');
const walkways = nullspire.solids.filter((s) => s.kind === 'crumble');
const gusts = nullspire.hazards.filter((h) => h.kind === 'gust');
const pads = nullspire.hazards.filter((h) => h.kind === 'bouncePad');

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

const singleWalkwayMaps = walkways.map((deck) => ({
  name: `walkway ${deck.id} gone`,
  map: buildWalkMap(nullspire, { removed: [deck.id] }),
}));
const noWalkwaysMap = buildWalkMap(nullspire, { removed: walkways.map((deck) => deck.id) });

test('nullspire metadata, footprint, bounds, kill plane and ring radius', () => {
  assert.equal(nullspire.id, 'nullspire');
  assert.equal(nullspire.name, ARENA_NAMES.nullspire);
  assert.equal(nullspire.name, 'Nullspire Citadel');

  const minX = Math.min(...floors.map((s) => s.min.x));
  const maxX = Math.max(...floors.map((s) => s.max.x));
  const minZ = Math.min(...floors.map((s) => s.min.z));
  const maxZ = Math.max(...floors.map((s) => s.max.z));
  assert.equal(minX, -16);
  assert.equal(maxX, 16);
  assert.equal(minZ, -16);
  assert.equal(maxZ, 16);
  assert.equal(maxX - minX, 32);
  assert.equal(maxZ - minZ, 32);
  assert.equal((minX + maxX) / 2, 0);
  assert.equal((minZ + maxZ) / 2, 0);
  assert.equal(floors.length, 11);

  assert.equal(nullspire.boundsMin.x, -16.5);
  assert.equal(nullspire.boundsMin.y, -3.5);
  assert.equal(nullspire.boundsMin.z, -16.5);
  assert.equal(nullspire.boundsMax.x, 16.5);
  assert.equal(nullspire.boundsMax.y, 10);
  assert.equal(nullspire.boundsMax.z, 16.5);
  assert.equal(nullspire.killY, -4);
  assert.equal(nullspire.ringStartRadius, 20);

  const lowestY = Math.min(
    ...nullspire.solids.map((s) => s.min.y),
    ...nullspire.ramps.map((r) => r.min.y),
    ...nullspire.hazards.map((h) => h.min.y),
  );
  const highestY = Math.max(
    ...nullspire.solids.map((s) => s.max.y),
    ...nullspire.ramps.map((r) => r.max.y),
    ...nullspire.crates.map((c) => c.pos.y + 1),
    ...nullspire.props.map((p) => p.pos.y + 1),
  );
  assert.ok(nullspire.boundsMin.y < lowestY);
  assert.ok(nullspire.boundsMax.y >= highestY + 4);
  assert.ok(nullspire.killY < nullspire.boundsMin.y);
  const minFloorTop = Math.min(...floors.map((s) => s.max.y));
  assert.ok(nullspire.killY <= minFloorTop - 3);

  for (const list of [nullspire.solids, nullspire.ramps, nullspire.hazards]) {
    for (const box of list) {
      assert.ok(box.min.x >= nullspire.boundsMin.x && box.max.x <= nullspire.boundsMax.x);
      assert.ok(box.min.y >= nullspire.boundsMin.y && box.max.y <= nullspire.boundsMax.y);
      assert.ok(box.min.z >= nullspire.boundsMin.z && box.max.z <= nullspire.boundsMax.z);
    }
  }
  for (const item of [...nullspire.crates, ...nullspire.props]) {
    assert.ok(item.pos.x >= nullspire.boundsMin.x && item.pos.x <= nullspire.boundsMax.x);
    assert.ok(item.pos.y >= nullspire.boundsMin.y && item.pos.y <= nullspire.boundsMax.y);
    assert.ok(item.pos.z >= nullspire.boundsMin.z && item.pos.z <= nullspire.boundsMax.z);
  }

  const spawns = [...nullspire.spawns, ...nullspire.rivalSpawns];
  const farthest = Math.max(...spawns.map((s) => len2(s.x, s.z)));
  assert.ok(nullspire.ringStartRadius >= farthest + 1);
});

test('nullspire has the exact crate, prop, pillar, walkway and hazard counts', () => {
  assert.equal(ALLOWED_OVERLAPS.length, 0);
  assert.deepEqual(CLOSED_DECKS, []);

  assert.equal(nullspire.crates.length, 22);
  assert.equal(nullspire.crates.filter((c) => c.maxHp === 1).length, 16);
  assert.equal(nullspire.crates.filter((c) => c.maxHp === 2).length, 6);
  const crateLevels = [...new Set(nullspire.crates.map((c) => c.pos.y))].sort((a, b) => a - b);
  assert.deepEqual(crateLevels, [0, 1.5, 3, 4.5]);
  assert.ok(nullspire.crates.filter((c) => c.maxHp === 2 && c.pos.y === 4.5).length >= 2);

  const looted = nullspire.crates.filter((c) => c.loot !== null);
  assert.equal(looted.length, 11);
  const useful = ['bombUp', 'fireUp', 'speedUp', 'heart', 'kick', 'remote', 'megaCore', 'miniPack'];
  assert.deepEqual([...new Set(looted.map((c) => c.loot))].sort(), [...useful].sort());
  assert.ok(looted.filter((c) => c.loot === 'megaCore').length <= 1);
  assert.ok(!looted.some((c) => c.loot === 'hex'));
  for (const crate of looted) {
    if (crate.loot !== 'megaCore' && crate.loot !== 'remote') continue;
    const onRim = crate.pos.y === 3
      && Math.abs(crate.pos.x) >= 13 && Math.abs(crate.pos.x) <= 16
      && Math.abs(crate.pos.z) >= 1.5 && Math.abs(crate.pos.z) <= 9.5;
    const onKeep = crate.pos.y === 4.5
      && Math.abs(crate.pos.x) <= 2.5 && Math.abs(crate.pos.z) <= 2.5;
    assert.ok(onRim || onKeep, `best loot at ${crate.pos.x},${crate.pos.y},${crate.pos.z} is off the rim and keep`);
  }

  assert.equal(nullspire.props.length, 4);
  assert.equal(nullspire.props.filter((p) => p.kind === 'mine').length, 2);
  assert.equal(nullspire.props.filter((p) => p.kind === 'crystal').length, 2);
  for (const item of nullspire.props) {
    if (item.kind === 'mine') assert.ok(item.pos.y === 0 || item.pos.y === 1.5 || item.pos.y === 3);
    if (item.kind === 'crystal') assert.ok(item.pos.y === 1.5 || item.pos.y === 4.5);
  }

  const heavy = nullspire.solids.filter((s) => s.coverClass === 'heavy');
  assert.equal(heavy.length, 6);
  for (const solid of heavy) {
    assert.equal(solid.kind, 'pillar');
    assert.equal(solid.destructible, true);
    assert.equal(solid.maxHp, 3);
    assert.equal(solid.toppleable, true);
    const dx = solid.max.x - solid.min.x;
    const dz = solid.max.z - solid.min.z;
    assert.ok(Math.abs(dx - 0.8) < EPS);
    assert.ok(Math.abs(dz - 0.8) < EPS);
    assert.ok(Math.abs((solid.max.y - solid.min.y) - 1.5) < EPS);
    for (const other of [...nullspire.solids, ...nullspire.ramps]) {
      if (other === solid) continue;
      if (other.max.y <= solid.min.y + EPS) continue; // decks and floors supporting it
      assert.ok(boxGapXZ(solid, other) >= 1.2 - EPS, `pillar ${solid.id} is crowded by ${other.id}`);
    }
    for (const crate of nullspire.crates) {
      if (solid.min.y === 3 && crate.pos.y === 3
        && Math.sign(crate.pos.x) === Math.sign((solid.min.x + solid.max.x) / 2)
        && Math.sign(crate.pos.z) === Math.sign((solid.min.z + solid.max.z) / 2)) continue;
      assert.ok(
        boxGapXZ(solid, crateBox(crate)) >= 1.2 - EPS,
        `pillar ${solid.id} is crowded by crate ${crate.id}`,
      );
    }
  }
  const galleryPillars = heavy.filter((s) => s.min.y === 1.5);
  const rimPillars = heavy.filter((s) => s.min.y === 3);
  assert.equal(galleryPillars.length, 4);
  assert.equal(rimPillars.length, 2);
  for (const solid of galleryPillars) {
    assert.ok(solid.min.x !== 0 && solid.max.x !== 0 && solid.min.z !== 0 && solid.max.z !== 0);
  }
  for (const solid of rimPillars) {
    const highSide = solid.min.z >= 6 - EPS && solid.max.z <= 9.3 + EPS;
    const lowSide = solid.min.z >= -9.3 - EPS && solid.max.z <= -6 + EPS;
    assert.ok(highSide || lowSide, `rim pillar ${solid.id} is not at the outer edge`);
  }
  const rimPillarX = rimPillars.reduce((sum, s) => sum + s.min.x + s.max.x, 0);
  const rimPillarZ = rimPillars.reduce((sum, s) => sum + s.min.z + s.max.z, 0);
  assert.ok(Math.abs(rimPillarX) < EPS && Math.abs(rimPillarZ) < EPS);

  assert.equal(walkways.length, 2);
  for (const deck of walkways) {
    assert.equal(deck.kind, 'crumble');
    assert.equal(deck.destructible, true);
    assert.equal(deck.coverClass, 'light');
    assert.equal(deck.maxHp, 2);
    assert.equal(deck.toppleable, false);
    assert.ok(Math.abs((deck.max.y - deck.min.y) - 0.15) < EPS);
    assert.equal(deck.min.y, 2.85);
    assert.equal(deck.max.y, 3);
    assert.equal(deck.min.z, -1.5);
    assert.equal(deck.max.z, 1.5);
    assert.equal(deck.max.x - deck.min.x, 2.5);
  }
  const eastWalkway = walkways.find((deck) => deck.min.x > 0);
  const westWalkway = walkways.find((deck) => deck.max.x < 0);
  assert.ok(eastWalkway && westWalkway);
  assert.equal(eastWalkway.min.x, 13.25);
  assert.equal(eastWalkway.max.x, 15.75);
  assert.equal(westWalkway.min.x, -15.75);
  assert.equal(westWalkway.max.x, -13.25);

  for (const solid of nullspire.solids) {
    if (solid.destructible) {
      assert.ok(solid.maxHp > 0, `destructible solid ${solid.id} needs HP`);
    } else {
      assert.equal(solid.maxHp, 0, `permanent solid ${solid.id} needs 0 HP`);
      assert.equal(solid.toppleable, false, `permanent solid ${solid.id} cannot topple`);
    }
  }

  assert.equal(gusts.length, 4);
  for (const gust of gusts) {
    assert.equal(gust.min.y, 3);
    assert.equal(gust.max.y, 5);
    assert.equal(gust.power, 4);
    assert.equal(gust.periodTicks, 480);
    assert.equal(gust.activeTicks, 90);
    assert.equal(gust.dir.y, 0);
    assert.equal(gust.dir.z, 0);
    assert.ok(Math.abs(Math.sqrt(gust.dir.x * gust.dir.x + gust.dir.z * gust.dir.z) - 1) < EPS);
    assert.ok((gust.min.x === 13 && gust.max.x === 16) || (gust.min.x === -16 && gust.max.x === -13));
    assert.ok(
      (gust.min.z === 2.5 && gust.max.z === 5) || (gust.min.z === -5 && gust.max.z === -2.5),
    );
  }

  assert.equal(pads.length, 4);
  for (const pad of pads) {
    assert.equal(pad.min.y, 0);
    assert.equal(pad.max.y, 0.1);
    assert.equal(pad.power, 9);
    assert.equal(pad.periodTicks, 0);
    assert.equal(pad.activeTicks, 0);
    assert.deepEqual(pad.dir, at(0, 1, 0));
    assert.ok(Math.abs((pad.max.x - pad.min.x) - 1.2) < EPS);
    assert.ok(Math.abs((pad.max.z - pad.min.z) - 1.2) < EPS);
    assert.ok(
      (pad.min.x === 2.4 && pad.max.x === 3.6) || (pad.min.x === -3.6 && pad.max.x === -2.4),
    );
    assert.ok(
      (pad.min.z === 9.5 && pad.max.z === 10.7) || (pad.min.z === -10.7 && pad.max.z === -9.5),
    );
  }
  assert.equal(nullspire.hazards.length, 8);
});

test('nullspire walkable floor levels are exactly 0, 1.5, 3.0 and 4.5 m', () => {
  const tops = [...new Set(floors.map((s) => s.max.y))].sort((a, b) => a - b);
  assert.deepEqual(tops, [0, 1.5, 3, 4.5]);
  const large = floors.filter((s) => (s.max.x - s.min.x) * (s.max.z - s.min.z) >= 6);
  assert.deepEqual([...new Set(large.map((s) => s.max.y))].sort((a, b) => a - b), [0, 1.5, 3, 4.5]);
  for (const y of [0, 1.5, 3, 4.5]) {
    assert.ok(large.some((s) => s.max.y === y), `needs a floor terrace at ${y} m`);
  }
  assert.ok(floors.some((s) => s.max.y === 4.5
    && s.min.x === -2.5 && s.max.x === 2.5 && s.min.z === -2.5 && s.max.z === 2.5));

  assert.equal(nullspire.ramps.length, 12);
  for (const r of nullspire.ramps) {
    const slope = (r.max.y - r.min.y) / (r.max[r.rise[1]] - r.min[r.rise[1]]);
    assert.ok(slope <= 0.5 + EPS, `ramp ${r.id} slope ${slope} exceeds 0.5`);
    const shortSide = r.rise[1] === 'x'
      ? (r.max.z - r.min.z) : (r.max.x - r.min.x);
    assert.ok(shortSide >= 2 - EPS, `ramp ${r.id} is narrower than 2 m`);
  }
  assert.equal(nullspire.ramps.filter((r) => r.min.y === 0 && r.max.y === 1.5).length, 4);
  assert.equal(nullspire.ramps.filter((r) => r.min.y === 1.5 && r.max.y === 3).length, 4);
  assert.equal(nullspire.ramps.filter((r) => r.min.y === 1.5 && r.max.y === 4.5).length, 4);
});

test('nullspire crates, pillars and props avoid spawns, gusts, pads, walkways and ramps', () => {
  const spawns = [...nullspire.spawns, ...nullspire.rivalSpawns];
  const items = [
    ...nullspire.crates.map((crate) => ({ label: `crate ${crate.id}`, box: crateBox(crate) })),
    ...nullspire.solids.filter((s) => s.kind === 'pillar').map((solid) => ({
      label: `pillar ${solid.id}`, box: solid,
    })),
    ...nullspire.props.map((item) => ({ label: `prop ${item.id}`, box: propBox(item) })),
  ];
  for (const { label, box } of items) {
    for (const spawn of spawns) {
      assert.ok(pointBoxXZ(spawn, box) >= 1.5 - EPS, `${label} is within 1.5 m of a spawn`);
    }
    for (const gust of gusts) {
      assert.ok(!xzOverlap(box, gust), `${label} is inside a gust box`);
    }
    for (const pad of pads) {
      assert.ok(!xzOverlap(box, pad), `${label} stands on a bounce pad`);
    }
    for (const deck of walkways) {
      assert.ok(!xzOverlap(box, deck), `${label} is on a walkway`);
    }
    for (const r of nullspire.ramps) {
      assert.ok(!xzOverlap(box, r), `${label} is on ramp ${r.id}`);
    }
  }
  for (const item of nullspire.props) {
    const box = propBox(item);
    for (const r of nullspire.ramps) {
      assert.ok(boxGapXZ(box, r) >= 1.2 - EPS, `prop ${item.id} stands at the foot of ramp ${r.id}`);
    }
  }
});

test('nullspire spawns meet spacing, clearance, blast and fairness rules', () => {
  const spawns = nullspire.spawns;
  const rivals = nullspire.rivalSpawns;
  assert.equal(spawns.length, 4);
  assert.equal(rivals.length, 4);
  assert.deepEqual(spawns, [at(-13, 0, -13), at(13, 0, -13), at(13, 0, 13), at(-13, 0, 13)]);
  assert.deepEqual(rivals, [at(11.5, 1.5, 0), at(-11.5, 1.5, 0), at(0, 0, -13.5), at(0, 0, 13.5)]);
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
    for (const loose of [...nullspire.crates, ...nullspire.props]) {
      const d = len2(loose.pos.x - spawn.x, loose.pos.z - spawn.z);
      assert.ok(d >= 1.5, `loose item at ${loose.pos.x},${loose.pos.z} is ${d} m from a spawn`);
    }
  }
  assert.ok(suite.reach.fairness);
  assert.ok(suite.reach.fairness.spread <= 0.15);
  assert.equal(suite.reach.fairness.distances.length, 4);
  assert.ok(suite.reach.fairness.distances.every((d) => Number.isFinite(d)));
});

test('all spawns reach each other and every level with either or both walkways gone', () => {
  const levels = [0, 1.5, 3, 4.5];
  const cases = [...singleWalkwayMaps, { name: 'both walkways gone', map: noWalkwaysMap }];
  for (const { name, map } of cases) {
    assert.deepEqual(spawnProblems(map), [], name);
    for (const spawn of [...nullspire.spawns, ...nullspire.rivalSpawns]) {
      const flood = map.from(spawn);
      for (const y of levels) {
        const reached = map.nodes.some((node, i) => node.floor && node.clear
          && Math.abs(node.y - y) < EPS && flood.dist[i] < Infinity);
        assert.ok(reached, `${name}: spawn at ${spawn.x},${spawn.z} cannot reach ${y} m`);
      }
    }
  }
});

test('both notches stay open except for their walkways', () => {
  const notches = [
    { label: 'east', min: at(13, -10, -1.5), max: at(16, 10, 1.5) },
    { label: 'west', min: at(-16, -10, -1.5), max: at(-13, 10, 1.5) },
  ];
  for (const notch of notches) {
    const solidsIn = nullspire.solids.filter((s) => xzOverlap(s, notch));
    assert.equal(solidsIn.length, 1, `${notch.label} notch has ${solidsIn.length} solids`);
    assert.equal(solidsIn[0].kind, 'crumble');
    assert.ok(walkways.includes(solidsIn[0]));
    assert.deepEqual(nullspire.ramps.filter((r) => xzOverlap(r, notch)), []);
    assert.deepEqual(floors.filter((s) => xzOverlap(s, notch)), []);
    const xs = notch.min.x > 0 ? [13.1, 14, 15.9] : [-15.9, -14, -13.1];
    for (const x of xs) {
      assert.equal(groundHeightAt(nullspire, null, x, 0, 0), null,
        `${notch.label} notch at ${x},0 has a floor below`);
    }
    for (const x of [notch.min.x + 0.1, notch.max.x - 0.1]) {
      assert.equal(groundHeightAt(nullspire, null, x, 0, Infinity), null,
        `${notch.label} notch edge at ${x},0 has ground`);
    }
  }
});

test('nullspire gusts point outward and every hazard keeps clear of spawns', () => {
  const spawns = [...nullspire.spawns, ...nullspire.rivalSpawns];
  for (const h of nullspire.hazards) {
    for (const spawn of spawns) {
      assert.ok(pointBoxXZ(spawn, h) >= 1.5 - EPS, `hazard ${h.id} is too close to a spawn`);
    }
  }
  for (const gust of gusts) {
    const cx = (gust.min.x + gust.max.x) / 2;
    assert.ok(gust.dir.x * cx > 0, `gust ${gust.id} does not point outward`);
    if (cx > 0) assert.ok(gust.dir.x > 0.999);
    else assert.ok(gust.dir.x < -0.999);
    for (const spawn of spawns) {
      assert.ok(pointBoxXZ(spawn, gust) > 1, `gust ${gust.id} touches a spawn`);
    }
  }
});

test('real sim: every spawn is stable for 60 ticks and a step into a notch rings out', () => {
  const spawns = [...nullspire.spawns, ...nullspire.rivalSpawns];
  const slots = createSlots(['human', 'human', 'human', 'human', 'human', 'human', 'human', 'human']);
  const rules = createMatchRules({ chaos: 0, startHearts: 3 });
  const sim = createSim({ seed: 0x51a7c0de, arena: nullspire, slots, rules, boss: null });
  const state = sim.getState();
  assert.equal(state.players.length, 8);
  for (let i = 0; i < 8; i++) {
    assert.deepEqual(state.players[i].pos, spawns[i]);
  }
  const neutral = Array.from({ length: 8 }, () => createInputFrame());
  for (let tick = 0; tick < 60; tick++) sim.step(neutral);
  for (let i = 0; i < 8; i++) {
    const player = state.players[i];
    assert.equal(player.alive, true, `spawn ${i} did not survive 60 idle ticks`);
    assert.ok(Math.abs(player.pos.y - spawns[i].y) < 1e-6,
      `spawn ${i} changed height from ${spawns[i].y} to ${player.pos.y}`);
  }

  for (const [name, x, moveX] of [['east', 12, 1], ['west', -12, -1]]) {
    const lone = createSim({
      seed: 0x51a7c0de,
      arena: nullspire,
      slots: createSlots(['human']),
      rules,
      boss: null,
    });
    const loneState = lone.getState();
    const player = loneState.players[0];
    player.pos = at(x, 1.5, 0);
    player.vel = at(0, 0, 0);
    player.grounded = true;
    const frames = Array.from({ length: 8 }, () => createInputFrame());
    frames[0] = createInputFrame({ moveX, moveZ: 0 });
    let koEvent = null;
    for (let tick = 0; tick < 180 && koEvent === null; tick++) {
      const events = lone.step(frames);
      koEvent = events.find((event) => event.type === 'player_ko' && event.playerId === 0) ?? null;
    }
    assert.ok(koEvent, `${name} notch walk did not ring out`);
    assert.equal(koEvent.cause, 'ringOut');
    assert.equal(player.alive, false);
    assert.ok(player.pos.y < nullspire.killY);
  }
});
