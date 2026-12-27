import test from 'node:test';
import assert from 'node:assert/strict';
import { ARENA_NAMES } from '../../../src/contracts/constants.js';
import { len2 } from '../../../src/contracts/dmath.js';
import { ALLOWED_OVERLAPS, CLOSED_DECKS, mossgear } from '../../../src/arenas/mossgear.js';
import { buildWalkMap, spawnProblems } from '../helpers/reach.js';
import { runArenaSuite } from '../helpers/suite.js';

const EPS = 1e-9;

const suite = runArenaSuite(mossgear, {
  allowedOverlaps: ALLOWED_OVERLAPS,
  closedDecks: CLOSED_DECKS,
});

const floors = mossgear.solids.filter((s) => s.kind === 'floor');
const bridge = mossgear.solids.find((s) => s.kind === 'bridge');
const walkway = mossgear.solids.find((s) => s.kind === 'crumble');

test('mossgear metadata, footprint, bounds, kill plane and ring radius', () => {
  assert.equal(mossgear.id, 'mossgear');
  assert.equal(mossgear.name, ARENA_NAMES.mossgear);
  assert.equal(mossgear.name, 'Mossgear Terrace');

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

  assert.ok(mossgear.boundsMin.x <= minX - 0.35);
  assert.ok(mossgear.boundsMax.x >= maxX + 0.35);
  assert.ok(mossgear.boundsMin.z <= minZ - 0.35);
  assert.ok(mossgear.boundsMax.z >= maxZ + 0.35);
  const lowestY = Math.min(
    ...mossgear.solids.map((s) => s.min.y),
    ...mossgear.ramps.map((r) => r.min.y),
  );
  const highestY = Math.max(
    ...mossgear.solids.map((s) => s.max.y),
    ...mossgear.ramps.map((r) => r.max.y),
    ...mossgear.crates.map((c) => c.pos.y + 1),
    ...mossgear.props.map((p) => p.pos.y + 1),
  );
  assert.ok(mossgear.boundsMin.y < lowestY);
  assert.ok(mossgear.boundsMax.y >= highestY + 2);

  for (const list of [mossgear.solids, mossgear.ramps, mossgear.hazards]) {
    for (const box of list) {
      assert.ok(box.min.x >= mossgear.boundsMin.x && box.max.x <= mossgear.boundsMax.x);
      assert.ok(box.min.y >= mossgear.boundsMin.y && box.max.y <= mossgear.boundsMax.y);
      assert.ok(box.min.z >= mossgear.boundsMin.z && box.max.z <= mossgear.boundsMax.z);
    }
  }
  for (const item of [...mossgear.crates, ...mossgear.props]) {
    assert.ok(item.pos.x >= mossgear.boundsMin.x && item.pos.x <= mossgear.boundsMax.x);
    assert.ok(item.pos.y >= mossgear.boundsMin.y && item.pos.y <= mossgear.boundsMax.y);
    assert.ok(item.pos.z >= mossgear.boundsMin.z && item.pos.z <= mossgear.boundsMax.z);
  }

  const minFloorTop = Math.min(...floors.map((s) => s.max.y));
  assert.ok(mossgear.killY <= minFloorTop - 3);
  assert.ok(mossgear.killY < mossgear.boundsMin.y);

  const spawns = [...mossgear.spawns, ...mossgear.rivalSpawns];
  const farthest = Math.max(...spawns.map((s) => len2(s.x, s.z)));
  assert.ok(mossgear.ringStartRadius >= farthest + 1);
});

test('mossgear has the exact crate, barrel, pillar, bridge and walkway counts', () => {
  assert.equal(ALLOWED_OVERLAPS.length, 0);
  assert.deepEqual(CLOSED_DECKS, [walkway.id]);

  assert.equal(mossgear.crates.length, 24);
  assert.equal(mossgear.crates.filter((c) => c.maxHp === 1).length, 18);
  assert.equal(mossgear.crates.filter((c) => c.maxHp === 2).length, 6);
  const looted = mossgear.crates.filter((c) => c.loot !== null);
  assert.equal(looted.length, 12);
  const useful = ['bombUp', 'fireUp', 'speedUp', 'heart', 'kick', 'remote', 'megaCore', 'miniPack'];
  assert.deepEqual([...new Set(looted.map((c) => c.loot))].sort(), [...useful].sort());
  assert.ok(looted.filter((c) => c.loot === 'megaCore').length <= 1);
  assert.ok(!looted.some((c) => c.loot === 'hex'));

  assert.equal(mossgear.props.length, 3);
  assert.equal(mossgear.props.filter((p) => p.kind === 'barrel').length, 3);

  const heavy = mossgear.solids.filter((s) => s.coverClass === 'heavy');
  assert.equal(heavy.length, 4);
  for (const solid of heavy) {
    assert.equal(solid.kind, 'pillar');
    assert.equal(solid.destructible, true);
    assert.equal(solid.maxHp, 3);
    assert.equal(solid.toppleable, true);
  }

  assert.equal(mossgear.solids.filter((s) => s.kind === 'bridge').length, 1);
  assert.equal(mossgear.solids.filter((s) => s.kind === 'crumble').length, 1);
  assert.ok(bridge && walkway);
  for (const deck of [bridge, walkway]) {
    assert.equal(deck.destructible, true);
    assert.equal(deck.coverClass, 'light');
    assert.equal(deck.maxHp, 2);
    assert.ok(deck.maxHp > 0);
  }

  for (const solid of mossgear.solids) {
    if (solid.destructible) {
      assert.ok(solid.maxHp > 0, `destructible solid ${solid.id} needs HP`);
    } else {
      assert.equal(solid.maxHp, 0, `permanent solid ${solid.id} needs 0 HP`);
      assert.equal(solid.toppleable, false, `permanent solid ${solid.id} cannot topple`);
    }
  }
});

test('mossgear walkable floor levels are exactly 0, 1.5, 3.0 and 4.5 m', () => {
  const tops = [...new Set(floors.map((s) => s.max.y))].sort((a, b) => a - b);
  assert.deepEqual(tops, [0, 1.2, 1.5, 3, 4.5]);
  const large = floors.filter((s) => (s.max.x - s.min.x) * (s.max.z - s.min.z) >= 7);
  assert.deepEqual([...new Set(large.map((s) => s.max.y))].sort((a, b) => a - b), [0, 1.5, 3, 4.5]);
  for (const y of [0, 1.5, 3, 4.5]) {
    assert.ok(large.some((s) => s.max.y === y), `needs a floor terrace at ${y} m`);
  }
  assert.ok(floors.some((s) => s.max.y === 4.5 && (s.max.x - s.min.x) >= 6));
});

test('the conveyor ring is a closed loop on level 0', () => {
  const belts = mossgear.hazards.filter((h) => h.kind === 'conveyor');
  assert.equal(belts.length, 4);
  for (const belt of belts) {
    assert.ok(Math.abs(Math.sqrt(belt.dir.x * belt.dir.x + belt.dir.z * belt.dir.z) - 1) < 1e-9);
    assert.equal(belt.dir.y, 0);
    assert.ok(Math.abs(belt.power - 2) < 0.5);
    assert.equal(belt.periodTicks, 0);
    assert.equal(belt.activeTicks, 0);
    assert.equal(belt.min.y, 0);
    assert.ok(belt.max.y <= 0.5);
    assert.ok(belt.min.x < belt.max.x && belt.min.z < belt.max.z);
  }
  const touches = (a, b) => a.min.x <= b.max.x + EPS && a.max.x >= b.min.x - EPS
    && a.min.z <= b.max.z + EPS && a.max.z >= b.min.z - EPS;
  assert.deepEqual(
    belts.map((belt) => belts.filter((other) => other !== belt && touches(belt, other)).length),
    [2, 2, 2, 2],
  );
  const nextOf = (belt) => {
    const turnedX = -belt.dir.z;
    const turnedZ = belt.dir.x;
    return belts.find((other) => other !== belt && touches(belt, other)
      && Math.abs(other.dir.x - turnedX) < EPS && Math.abs(other.dir.z - turnedZ) < EPS);
  };
  let current = belts[0];
  const seen = new Set();
  for (let i = 0; i < belts.length; i++) {
    assert.ok(current, `conveyor loop breaks at step ${i}`);
    assert.ok(!seen.has(current.id), 'conveyor loop revisits a box too early');
    seen.add(current.id);
    current = nextOf(current);
  }
  assert.equal(seen.size, belts.length);
  assert.equal(current.id, belts[0].id);
});

test('mossgear spawns meet spacing, clearance, blast and fairness rules', () => {
  const spawns = mossgear.spawns;
  const rivals = mossgear.rivalSpawns;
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
    for (const loose of [...mossgear.crates, ...mossgear.props]) {
      const d = len2(loose.pos.x - spawn.x, loose.pos.z - spawn.z);
      assert.ok(d >= 1.5, `loose item at ${loose.pos.x},${loose.pos.z} is ${d} m from a spawn`);
    }
  }
  assert.ok(suite.reach.fairness);
  assert.ok(suite.reach.fairness.spread <= 0.15);
  assert.equal(suite.reach.fairness.distances.length, 4);
  assert.ok(suite.reach.fairness.distances.every((d) => Number.isFinite(d)));
});

test('all spawns still reach each other and every level with bridge, walkway or both gone', () => {
  const levels = [0, 1.5, 3, 4.5];
  const cases = [
    ['bridge gone', [bridge.id]],
    ['walkway gone', [walkway.id]],
    ['bridge and walkway gone', [bridge.id, walkway.id]],
  ];
  for (const [name, removed] of cases) {
    const map = buildWalkMap(mossgear, { removed });
    assert.deepEqual(spawnProblems(map), [], name);
    for (const spawn of mossgear.spawns) {
      const flood = map.from(spawn);
      for (const y of levels) {
        const reached = map.nodes.some((node, i) => node.floor && node.clear
          && Math.abs(node.y - y) < EPS && flood.dist[i] < Infinity);
        assert.ok(reached, `${name}: spawn at ${spawn.x},${spawn.z} cannot reach ${y} m`);
      }
    }
  }
  assert.deepEqual(spawnProblems(suite.reach.maps.destroyed), []);
});
