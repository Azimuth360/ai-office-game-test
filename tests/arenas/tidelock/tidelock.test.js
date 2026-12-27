import test from 'node:test';
import assert from 'node:assert/strict';
import { ARENA_NAMES } from '../../../src/contracts/constants.js';
import { len2 } from '../../../src/contracts/dmath.js';
import { ALLOWED_OVERLAPS, CLOSED_DECKS, tidelock } from '../../../src/arenas/tidelock.js';
import { buildWalkMap, spawnProblems } from '../helpers/reach.js';
import { runArenaSuite } from '../helpers/suite.js';

const EPS = 1e-9;
const at = (x, y, z) => ({ x, y, z });

const suite = runArenaSuite(tidelock, {
  allowedOverlaps: ALLOWED_OVERLAPS,
  closedDecks: CLOSED_DECKS,
});

const floors = tidelock.solids.filter((s) => s.kind === 'floor');
const bridges = tidelock.solids.filter((s) => s.kind === 'bridge');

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

const singleBridgeMaps = bridges.map((deck) => ({
  name: `bridge ${deck.id} gone`,
  map: buildWalkMap(tidelock, { removed: [deck.id] }),
}));
const noBridgesMap = buildWalkMap(tidelock, { removed: bridges.map((deck) => deck.id) });
const highTideMaps = ['none', 'all'].map((removed) => ({
  removed,
  map: buildWalkMap(tidelock, { avoid: ['lava', 'tide'], removed }),
}));

test('tidelock metadata, footprint, bounds, kill plane and ring radius', () => {
  assert.equal(tidelock.id, 'tidelock');
  assert.equal(tidelock.name, ARENA_NAMES.tidelock);
  assert.equal(tidelock.name, 'Tidelock Baths');

  const minX = Math.min(...floors.map((s) => s.min.x));
  const maxX = Math.max(...floors.map((s) => s.max.x));
  const minZ = Math.min(...floors.map((s) => s.min.z));
  const maxZ = Math.max(...floors.map((s) => s.max.z));
  assert.equal(minX, -17);
  assert.equal(maxX, 17);
  assert.equal(minZ, -15);
  assert.equal(maxZ, 15);
  assert.equal(maxX - minX, 34);
  assert.equal(maxZ - minZ, 30);
  assert.equal((minX + maxX) / 2, 0);
  assert.equal((minZ + maxZ) / 2, 0);

  assert.ok(tidelock.boundsMin.x <= minX - 0.5);
  assert.ok(tidelock.boundsMax.x >= maxX + 0.5);
  assert.ok(tidelock.boundsMin.z <= minZ - 0.5);
  assert.ok(tidelock.boundsMax.z >= maxZ + 0.5);
  assert.equal(tidelock.boundsMin.x, -17.5);
  assert.equal(tidelock.boundsMax.x, 17.5);
  assert.equal(tidelock.boundsMin.z, -15.5);
  assert.equal(tidelock.boundsMax.z, 15.5);

  const lowestY = Math.min(
    ...tidelock.solids.map((s) => s.min.y),
    ...tidelock.ramps.map((r) => r.min.y),
    ...tidelock.hazards.map((h) => h.min.y),
  );
  const highestY = Math.max(
    ...tidelock.solids.map((s) => s.max.y),
    ...tidelock.ramps.map((r) => r.max.y),
    ...tidelock.crates.map((c) => c.pos.y + 1),
    ...tidelock.props.map((p) => p.pos.y + 1),
  );
  assert.ok(tidelock.boundsMin.y < lowestY);
  assert.ok(tidelock.boundsMax.y >= highestY + 4);

  for (const list of [tidelock.solids, tidelock.ramps, tidelock.hazards]) {
    for (const box of list) {
      assert.ok(box.min.x >= tidelock.boundsMin.x && box.max.x <= tidelock.boundsMax.x);
      assert.ok(box.min.y >= tidelock.boundsMin.y && box.max.y <= tidelock.boundsMax.y);
      assert.ok(box.min.z >= tidelock.boundsMin.z && box.max.z <= tidelock.boundsMax.z);
    }
  }
  for (const item of [...tidelock.crates, ...tidelock.props]) {
    assert.ok(item.pos.x >= tidelock.boundsMin.x && item.pos.x <= tidelock.boundsMax.x);
    assert.ok(item.pos.y >= tidelock.boundsMin.y && item.pos.y <= tidelock.boundsMax.y);
    assert.ok(item.pos.z >= tidelock.boundsMin.z && item.pos.z <= tidelock.boundsMax.z);
  }

  const minFloorTop = Math.min(...floors.map((s) => s.max.y));
  assert.ok(tidelock.killY <= minFloorTop - 3);
  assert.ok(tidelock.killY < tidelock.boundsMin.y);

  const spawns = [...tidelock.spawns, ...tidelock.rivalSpawns];
  const farthest = Math.max(...spawns.map((s) => len2(s.x, s.z)));
  assert.ok(tidelock.ringStartRadius >= farthest + 1);
});

test('tidelock has the exact crate, prop, pillar, bridge and hazard counts', () => {
  assert.equal(ALLOWED_OVERLAPS.length, 0);
  assert.deepEqual(CLOSED_DECKS, bridges.map((deck) => deck.id));

  assert.equal(tidelock.crates.length, 24);
  assert.equal(tidelock.crates.filter((c) => c.maxHp === 1).length, 16);
  assert.equal(tidelock.crates.filter((c) => c.maxHp === 2).length, 8);
  const looted = tidelock.crates.filter((c) => c.loot !== null);
  assert.equal(looted.length, 12);
  const useful = ['bombUp', 'fireUp', 'speedUp', 'heart', 'kick', 'remote', 'megaCore', 'miniPack'];
  assert.deepEqual([...new Set(looted.map((c) => c.loot))].sort(), [...useful].sort());
  assert.ok(looted.filter((c) => c.loot === 'megaCore').length <= 1);
  assert.ok(!looted.some((c) => c.loot === 'hex'));

  assert.equal(tidelock.props.length, 5);
  assert.equal(tidelock.props.filter((p) => p.kind === 'crystal').length, 3);
  assert.equal(tidelock.props.filter((p) => p.kind === 'mine').length, 2);
  assert.equal(tidelock.props.filter((p) => p.kind === 'barrel').length, 0);
  for (const mine of tidelock.props.filter((p) => p.kind === 'mine')) {
    assert.equal(mine.pos.y, 0);
  }

  const heavy = tidelock.solids.filter((s) => s.coverClass === 'heavy');
  assert.equal(heavy.length, 4);
  for (const solid of heavy) {
    assert.equal(solid.kind, 'pillar');
    assert.equal(solid.destructible, true);
    assert.equal(solid.maxHp, 3);
    assert.equal(solid.toppleable, true);
    for (const other of [...tidelock.solids, ...tidelock.ramps]) {
      if (other === solid) continue;
      if (other.max.y <= solid.min.y + EPS) continue; // the supporting bank below
      assert.ok(boxGapXZ(solid, other) >= 1.2 - EPS, `heavy pillar ${solid.id} is crowded by ${other.id}`);
    }
  }

  assert.equal(bridges.length, 3);
  assert.equal(bridges.filter((deck) => deck.max.y === 1.5).length, 2);
  assert.equal(bridges.filter((deck) => deck.max.y === 3).length, 1);
  for (const deck of bridges) {
    assert.equal(deck.kind, 'bridge');
    assert.equal(deck.destructible, true);
    assert.equal(deck.coverClass, 'light');
    assert.equal(deck.maxHp, 2);
    assert.equal(deck.toppleable, false);
    assert.ok(Math.abs((deck.max.y - deck.min.y) - 0.15) < EPS);
  }

  for (const solid of tidelock.solids) {
    if (solid.destructible) {
      assert.ok(solid.maxHp > 0, `destructible solid ${solid.id} needs HP`);
    } else {
      assert.equal(solid.maxHp, 0, `permanent solid ${solid.id} needs 0 HP`);
      assert.equal(solid.toppleable, false, `permanent solid ${solid.id} cannot topple`);
    }
  }

  const tides = tidelock.hazards.filter((h) => h.kind === 'tide');
  assert.equal(tides.length, 2);
  for (const tide of tides) {
    assert.equal(tide.periodTicks, 1200);
    assert.equal(tide.activeTicks, 360);
    assert.equal(tide.power, 2);
    assert.equal(tide.min.y, 0);
    assert.equal(tide.max.y, 1);
    assert.ok(Math.abs(tide.dir.x) < EPS && Math.abs(tide.dir.y) < EPS);
    assert.ok(Math.abs(Math.abs(tide.dir.z) - 1) < EPS);
  }
  assert.ok(tides[0].dir.z === -tides[1].dir.z);

  const pads = tidelock.hazards.filter((h) => h.kind === 'bouncePad');
  assert.equal(pads.length, 4);
  for (const pad of pads) {
    assert.ok(Math.abs((pad.max.x - pad.min.x) - 1.2) < EPS);
    assert.ok(Math.abs((pad.max.z - pad.min.z) - 1.2) < EPS);
    assert.equal(pad.min.y, 0);
    assert.ok(Math.abs((pad.max.y - pad.min.y) - 0.1) < EPS);
    assert.deepEqual(pad.dir, at(0, 1, 0));
    assert.equal(pad.power, 9);
    assert.equal(pad.periodTicks, 0);
    assert.equal(pad.activeTicks, 0);
  }
  assert.equal(tidelock.hazards.length, 6);
});

test('tidelock walkable floor levels are exactly 0, 1.5 and 3.0 m', () => {
  const tops = [...new Set(floors.map((s) => s.max.y))].sort((a, b) => a - b);
  assert.deepEqual(tops, [0, 1.5, 3]);
  const large = floors.filter((s) => (s.max.x - s.min.x) * (s.max.z - s.min.z) >= 6);
  assert.deepEqual([...new Set(large.map((s) => s.max.y))].sort((a, b) => a - b), [0, 1.5, 3]);
  for (const y of [0, 1.5, 3]) {
    assert.ok(large.some((s) => s.max.y === y), `needs a floor terrace at ${y} m`);
  }
  for (const r of tidelock.ramps) {
    const slope = (r.max.y - r.min.y) / (r.max[r.rise[1]] - r.min[r.rise[1]]);
    assert.ok(slope <= 0.5 + EPS, `ramp ${r.id} slope ${slope} exceeds 0.5`);
    const shortSide = r.rise[1] === 'x'
      ? (r.max.z - r.min.z) : (r.max.x - r.min.x);
    assert.ok(shortSide >= 2 - EPS, `ramp ${r.id} is narrower than 2 m`);
  }
  assert.ok(tidelock.ramps.some((r) => r.min.y === 0 && r.max.y === 1.5));
  assert.ok(tidelock.ramps.some((r) => r.min.y === 1.5 && r.max.y === 3));
});

test('tidelock hazards keep clear of spawns, ramps and the edge route', () => {
  const spawns = [...tidelock.spawns, ...tidelock.rivalSpawns];
  for (const h of tidelock.hazards) {
    for (const spawn of spawns) {
      assert.ok(pointBoxXZ(spawn, h) >= 1.5 - EPS, `hazard ${h.id} is too close to a spawn`);
    }
  }
  for (const pad of tidelock.hazards.filter((h) => h.kind === 'bouncePad')) {
    for (const r of tidelock.ramps) {
      const gap = len2(
        Math.max(r.min.x - pad.max.x, pad.min.x - r.max.x, 0),
        Math.max(r.min.z - pad.max.z, pad.min.z - r.max.z, 0),
      );
      assert.ok(gap >= 1, `bounce pad ${pad.id} is at the foot of ramp ${r.id}`);
    }
    const beside = floors.some((f) => f.max.y === 1.5 && boxGapXZ(pad, f) <= 0.01);
    assert.ok(beside, `bounce pad ${pad.id} is not beside a 1.5 m bank`);
  }
  const edgeRoutes = [
    { min: at(-17, 0, -15), max: at(-12.5, 0.1, 15) },
    { min: at(12.5, 0, -15), max: at(17, 0.1, 15) },
    { min: at(-17, 0, -15), max: at(17, 0.1, -10) },
    { min: at(-17, 0, 10), max: at(17, 0.1, 15) },
  ];
  for (const tide of tidelock.hazards.filter((h) => h.kind === 'tide')) {
    for (const route of edgeRoutes) {
      const overlaps = tide.min.x < route.max.x - EPS && tide.max.x > route.min.x + EPS
        && tide.min.z < route.max.z - EPS && tide.max.z > route.min.z + EPS;
      assert.ok(!overlaps, `tide ${tide.id} covers the edge route`);
    }
  }
});

test('tidelock spawns meet spacing, clearance, blast and fairness rules', () => {
  const spawns = tidelock.spawns;
  const rivals = tidelock.rivalSpawns;
  assert.equal(spawns.length, 4);
  assert.equal(rivals.length, 4);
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
    for (const loose of [...tidelock.crates, ...tidelock.props]) {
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
    for (const spawn of [...tidelock.spawns, ...tidelock.rivalSpawns]) {
      const flood = map.from(spawn);
      for (const y of levels) {
        const reached = map.nodes.some((node, i) => node.floor && node.clear
          && Math.abs(node.y - y) < EPS && flood.dist[i] < Infinity);
        assert.ok(reached, `${name}: spawn at ${spawn.x},${spawn.z} cannot reach ${y} m`);
      }
    }
  }
});

test('all spawns still reach each other at high tide with no bridges and all bridges gone', () => {
  for (const { removed, map } of highTideMaps) {
    assert.deepEqual(spawnProblems(map), [], `removed ${removed}`);
  }
});
