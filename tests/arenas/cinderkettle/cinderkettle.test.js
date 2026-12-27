import test from 'node:test';
import assert from 'node:assert/strict';
import { ARENA_NAMES } from '../../../src/contracts/constants.js';
import { len2 } from '../../../src/contracts/dmath.js';
import { groundHeightAt } from '../../../src/contracts/types.js';
import { ALLOWED_OVERLAPS, CLOSED_DECKS, cinderkettle } from '../../../src/arenas/cinderkettle.js';
import { buildWalkMap, spawnProblems } from '../helpers/reach.js';
import { runArenaSuite } from '../helpers/suite.js';

const EPS = 1e-9;
const at = (x, y, z) => ({ x, y, z });
const pit = { min: at(-6, -3, -4), max: at(6, -1, 4) };

const suite = runArenaSuite(cinderkettle, {
  allowedOverlaps: ALLOWED_OVERLAPS,
  closedDecks: CLOSED_DECKS,
});

const floors = cinderkettle.solids.filter((s) => s.kind === 'floor');
const bridges = cinderkettle.solids.filter((s) => s.kind === 'bridge');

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

const singleBridgeMaps = bridges.map((deck) => ({
  name: `bridge ${deck.id} gone`,
  map: buildWalkMap(cinderkettle, { removed: [deck.id] }),
}));
const noBridgesMap = buildWalkMap(cinderkettle, { removed: bridges.map((deck) => deck.id) });
const highTideMaps = ['none', 'all'].map((removed) => ({
  removed,
  map: buildWalkMap(cinderkettle, { avoid: ['lava', 'tide'], removed }),
}));

test('cinderkettle metadata, footprint, bounds, kill plane and ring radius', () => {
  assert.equal(cinderkettle.id, 'cinderkettle');
  assert.equal(cinderkettle.name, ARENA_NAMES.cinderkettle);
  assert.equal(cinderkettle.name, 'Cinderkettle Foundry');

  const minX = Math.min(...floors.map((s) => s.min.x));
  const maxX = Math.max(...floors.map((s) => s.max.x));
  const minZ = Math.min(...floors.map((s) => s.min.z));
  const maxZ = Math.max(...floors.map((s) => s.max.z));
  assert.equal(minX, -18);
  assert.equal(maxX, 18);
  assert.equal(minZ, -14);
  assert.equal(maxZ, 14);
  assert.equal(maxX - minX, 36);
  assert.equal(maxZ - minZ, 28);
  assert.equal((minX + maxX) / 2, 0);
  assert.equal((minZ + maxZ) / 2, 0);

  assert.equal(cinderkettle.boundsMin.x, -18.5);
  assert.equal(cinderkettle.boundsMax.x, 18.5);
  assert.equal(cinderkettle.boundsMin.z, -14.5);
  assert.equal(cinderkettle.boundsMax.z, 14.5);
  assert.equal(cinderkettle.killY, -4);
  const lowestY = Math.min(
    ...cinderkettle.solids.map((s) => s.min.y),
    ...cinderkettle.ramps.map((r) => r.min.y),
    ...cinderkettle.hazards.map((h) => h.min.y),
  );
  const highestY = Math.max(
    ...cinderkettle.solids.map((s) => s.max.y),
    ...cinderkettle.ramps.map((r) => r.max.y),
    ...cinderkettle.crates.map((c) => c.pos.y + 1),
    ...cinderkettle.props.map((p) => p.pos.y + 1),
  );
  assert.ok(cinderkettle.boundsMin.y < lowestY);
  assert.ok(cinderkettle.boundsMax.y >= highestY + 4);
  assert.ok(cinderkettle.killY < cinderkettle.boundsMin.y);
  const minFloorTop = Math.min(...floors.map((s) => s.max.y));
  assert.ok(cinderkettle.killY <= minFloorTop - 3);

  for (const list of [cinderkettle.solids, cinderkettle.ramps, cinderkettle.hazards]) {
    for (const box of list) {
      assert.ok(box.min.x >= cinderkettle.boundsMin.x && box.max.x <= cinderkettle.boundsMax.x);
      assert.ok(box.min.y >= cinderkettle.boundsMin.y && box.max.y <= cinderkettle.boundsMax.y);
      assert.ok(box.min.z >= cinderkettle.boundsMin.z && box.max.z <= cinderkettle.boundsMax.z);
    }
  }
  for (const item of [...cinderkettle.crates, ...cinderkettle.props]) {
    assert.ok(item.pos.x >= cinderkettle.boundsMin.x && item.pos.x <= cinderkettle.boundsMax.x);
    assert.ok(item.pos.y >= cinderkettle.boundsMin.y && item.pos.y <= cinderkettle.boundsMax.y);
    assert.ok(item.pos.z >= cinderkettle.boundsMin.z && item.pos.z <= cinderkettle.boundsMax.z);
  }

  const spawns = [...cinderkettle.spawns, ...cinderkettle.rivalSpawns];
  const farthest = Math.max(...spawns.map((s) => len2(s.x, s.z)));
  assert.ok(cinderkettle.ringStartRadius >= farthest + 1);
});

test('cinderkettle has the exact crate, prop, bulkhead, bridge and hazard counts', () => {
  assert.equal(ALLOWED_OVERLAPS.length, 0);
  assert.deepEqual(CLOSED_DECKS, []);

  assert.equal(cinderkettle.crates.length, 20);
  assert.equal(cinderkettle.crates.filter((c) => c.maxHp === 1).length, 14);
  assert.equal(cinderkettle.crates.filter((c) => c.maxHp === 2).length, 6);
  const looted = cinderkettle.crates.filter((c) => c.loot !== null);
  assert.equal(looted.length, 10);
  const useful = ['bombUp', 'fireUp', 'speedUp', 'heart', 'kick', 'remote', 'megaCore', 'miniPack'];
  assert.deepEqual([...new Set(looted.map((c) => c.loot))].sort(), [...useful].sort());
  assert.ok(looted.filter((c) => c.loot === 'megaCore').length <= 1);
  assert.ok(!looted.some((c) => c.loot === 'hex'));

  assert.equal(cinderkettle.props.length, 4);
  assert.equal(cinderkettle.props.filter((p) => p.kind === 'barrel').length, 4);
  for (const barrel of cinderkettle.props) {
    for (const spawn of [...cinderkettle.spawns, ...cinderkettle.rivalSpawns]) {
      const d = len2(barrel.pos.x - spawn.x, barrel.pos.z - spawn.z);
      assert.ok(d >= 3.5 - EPS, `barrel ${barrel.id} is only ${d} m from a spawn`);
    }
  }

  const heavy = cinderkettle.solids.filter((s) => s.coverClass === 'heavy');
  assert.equal(heavy.length, 8);
  for (const solid of heavy) {
    assert.equal(solid.kind, 'pillar');
    assert.equal(solid.destructible, true);
    assert.equal(solid.maxHp, 3);
    assert.equal(solid.toppleable, true);
    const dx = solid.max.x - solid.min.x;
    const dz = solid.max.z - solid.min.z;
    assert.ok(Math.abs(Math.max(dx, dz) - 2) < 0.25);
    assert.ok(Math.abs(Math.min(dx, dz) - 0.6) < 0.15);
    assert.ok(Math.abs((solid.max.y - solid.min.y) - 1.5) < EPS);
    for (const other of [...cinderkettle.solids, ...cinderkettle.ramps]) {
      if (other === solid) continue;
      if (other.max.y <= solid.min.y + EPS) continue; // decks and floors supporting it
      assert.ok(boxGapXZ(solid, other) >= 1.2 - EPS, `bulkhead ${solid.id} is crowded by ${other.id}`);
    }
    for (const crate of cinderkettle.crates) {
      if (crate.pos.y === 1.5 && Math.abs(Math.abs(crate.pos.x) - 11.5) < EPS
        && Math.abs(Math.abs(crate.pos.z) - 9.2) < EPS) continue; // shielded wall crates sit close on purpose
      const crateBox = {
        min: at(crate.pos.x - 0.5, crate.pos.y, crate.pos.z - 0.5),
        max: at(crate.pos.x + 0.5, crate.pos.y + 1, crate.pos.z + 0.5),
      };
      assert.ok(boxGapXZ(solid, crateBox) >= 1.2 - EPS, `bulkhead ${solid.id} is crowded by crate ${crate.id}`);
    }
  }

  assert.equal(bridges.length, 2);
  const lowBridge = bridges.find((deck) => deck.max.y === 0);
  const highBridge = bridges.find((deck) => deck.max.y === 3);
  assert.ok(lowBridge && highBridge);
  for (const deck of bridges) {
    assert.equal(deck.kind, 'bridge');
    assert.equal(deck.destructible, true);
    assert.equal(deck.coverClass, 'light');
    assert.equal(deck.maxHp, 2);
    assert.equal(deck.toppleable, false);
    assert.ok(Math.abs((deck.max.y - deck.min.y) - 0.15) < EPS);
    const dx = deck.max.x - deck.min.x;
    const dz = deck.max.z - deck.min.z;
    assert.ok(Math.min(dx, dz) >= 2.5 - EPS && Math.min(dx, dz) <= 3 + EPS);
  }
  assert.ok(Math.abs((highBridge.min.y - lowBridge.max.y) - 2.85) < EPS);
  assert.ok(highBridge.min.y - lowBridge.max.y > 1.6);

  for (const solid of cinderkettle.solids) {
    if (solid.destructible) {
      assert.ok(solid.maxHp > 0, `destructible solid ${solid.id} needs HP`);
    } else {
      assert.equal(solid.maxHp, 0, `permanent solid ${solid.id} needs 0 HP`);
      assert.equal(solid.toppleable, false, `permanent solid ${solid.id} cannot topple`);
    }
  }

  const lavas = cinderkettle.hazards.filter((h) => h.kind === 'lava');
  assert.equal(lavas.length, 1);
  const lava = lavas[0];
  assert.equal(lava.min.x, pit.min.x);
  assert.equal(lava.max.x, pit.max.x);
  assert.equal(lava.min.z, pit.min.z);
  assert.equal(lava.max.z, pit.max.z);
  assert.equal(lava.min.y, -3);
  assert.equal(lava.max.y, -1);
  assert.deepEqual(lava.dir, at(0, 0, 0));
  assert.equal(lava.power, 1);
  assert.equal(lava.periodTicks, 0);
  assert.equal(lava.activeTicks, 0);

  const gusts = cinderkettle.hazards.filter((h) => h.kind === 'gust');
  assert.equal(gusts.length, 4);
  for (const gust of gusts) {
    assert.equal(gust.min.y, 0);
    assert.equal(gust.max.y, 2);
    assert.equal(gust.power, 4);
    assert.equal(gust.periodTicks, 480);
    assert.equal(gust.activeTicks, 90);
    assert.equal(gust.dir.y, 0);
    assert.ok(Math.abs(Math.sqrt(gust.dir.x * gust.dir.x + gust.dir.z * gust.dir.z) - 1) < EPS);
    const cx = (gust.min.x + gust.max.x) / 2;
    const cz = (gust.min.z + gust.max.z) / 2;
    assert.ok(gust.dir.x * cx + gust.dir.z * cz > 0, `gust ${gust.id} does not blow away from the pit`);
    assert.ok(gust.min.x === pit.max.x || gust.max.x === pit.min.x);
  }
  assert.equal(cinderkettle.hazards.length, 5);
});

test('cinderkettle walkable floor levels are exactly 0, 1.5 and 3.0 m', () => {
  const tops = [...new Set(floors.map((s) => s.max.y))].sort((a, b) => a - b);
  assert.deepEqual(tops, [0, 1.5, 3]);
  const large = floors.filter((s) => (s.max.x - s.min.x) * (s.max.z - s.min.z) >= 6);
  assert.deepEqual([...new Set(large.map((s) => s.max.y))].sort((a, b) => a - b), [0, 1.5, 3]);
  for (const y of [0, 1.5, 3]) {
    assert.ok(large.some((s) => s.max.y === y), `needs a floor terrace at ${y} m`);
  }
  for (const r of cinderkettle.ramps) {
    const slope = (r.max.y - r.min.y) / (r.max[r.rise[1]] - r.min[r.rise[1]]);
    assert.ok(slope <= 0.5 + EPS, `ramp ${r.id} slope ${slope} exceeds 0.5`);
    const shortSide = r.rise[1] === 'x'
      ? (r.max.z - r.min.z) : (r.max.x - r.min.x);
    assert.ok(shortSide >= 2 - EPS, `ramp ${r.id} is narrower than 2 m`);
  }
  assert.ok(cinderkettle.ramps.some((r) => r.min.y === 0 && r.max.y === 1.5));
  assert.ok(cinderkettle.ramps.some((r) => r.min.y === 1.5 && r.max.y === 3));
});

test('cinderkettle pit is an open hole with only the two bridges crossing it', () => {
  assert.deepEqual(
    cinderkettle.solids.filter((s) => xzOverlap(s, pit)).map((s) => s.kind).sort(),
    ['bridge', 'bridge'],
  );
  for (const r of cinderkettle.ramps) {
    assert.ok(!xzOverlap(r, pit), `ramp ${r.id} lies inside the pit`);
  }
  for (const floor of floors) {
    assert.ok(!xzOverlap(floor, pit), `floor ${floor.id} covers the pit`);
  }
  for (const [x, z] of [[4, 2], [-4, 2], [4, -2], [-4, -2]]) {
    assert.equal(groundHeightAt(cinderkettle, null, x, z, Infinity), null, `pit point ${x},${z} has ground`);
  }
  assert.ok(!cinderkettle.hazards.some((h) => h.kind === 'lava' && h.max.y > 0));
});

test('cinderkettle hazards keep clear of spawns and gusts miss every spawn', () => {
  const spawns = [...cinderkettle.spawns, ...cinderkettle.rivalSpawns];
  for (const h of cinderkettle.hazards) {
    for (const spawn of spawns) {
      assert.ok(pointBoxXZ(spawn, h) >= 1.5 - EPS, `hazard ${h.id} is too close to a spawn`);
    }
  }
  const edge = cinderkettle.hazards.filter((h) => h.kind === 'gust');
  for (const gust of edge) {
    for (const spawn of spawns) {
      assert.ok(pointBoxXZ(spawn, gust) > 1, `gust ${gust.id} touches a spawn`);
    }
  }
});

test('cinderkettle spawns meet spacing, clearance, blast and fairness rules', () => {
  const spawns = cinderkettle.spawns;
  const rivals = cinderkettle.rivalSpawns;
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
    for (const loose of [...cinderkettle.crates, ...cinderkettle.props]) {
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
    for (const spawn of [...cinderkettle.spawns, ...cinderkettle.rivalSpawns]) {
      const flood = map.from(spawn);
      for (const y of levels) {
        const reached = map.nodes.some((node, i) => node.floor && node.clear
          && Math.abs(node.y - y) < EPS && flood.dist[i] < Infinity);
        assert.ok(reached, `${name}: spawn at ${spawn.x},${spawn.z} cannot reach ${y} m`);
      }
    }
  }
});

test('all spawns still reach each other with lava avoided and no bridges and all bridges gone', () => {
  for (const { removed, map } of highTideMaps) {
    assert.deepEqual(spawnProblems(map), [], `removed ${removed}`);
  }
});
