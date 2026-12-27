import test from 'node:test';
import assert from 'node:assert/strict';
import { ARENA_NAMES, PROPS } from '../../../src/contracts/constants.js';
import { len2 } from '../../../src/contracts/dmath.js';
import { validateEvent } from '../../../src/contracts/events.js';
import {
  createInputFrame, createMatchRules, createSlots, validate,
} from '../../../src/contracts/types.js';
import { createSim } from '../../../src/sim/index.js';
import { createBot } from '../../../src/ai/index.js';
import { createMatch } from '../../../src/modes/index.js';
import { getArena } from '../../../src/arenas/index.js';
import { ALLOWED_OVERLAPS, CLOSED_DECKS, clockloft } from '../../../src/arenas/clockloft.js';
import { buildWalkMap, spawnProblems } from '../helpers/reach.js';
import { runArenaSuite } from '../helpers/suite.js';
import { at, makeSim, neutralFrames } from '../setpieces/helpers.js';

const EPS = 1e-9;

const suite = runArenaSuite(clockloft, {
  allowedOverlaps: ALLOWED_OVERLAPS,
  closedDecks: CLOSED_DECKS,
});

const floors = clockloft.solids.filter((s) => s.kind === 'floor');
const bridges = clockloft.solids.filter((s) => s.kind === 'bridge');
const pillars = clockloft.solids.filter((s) => s.kind === 'pillar');
const conveyors = clockloft.hazards.filter((h) => h.kind === 'conveyor');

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

/** True when two footprints share positive XZ area. */
function overlapsXZ(a, b) {
  return a.min.x < b.max.x - EPS && a.max.x > b.min.x + EPS
    && a.min.z < b.max.z - EPS && a.max.z > b.min.z + EPS;
}

const round = (v) => Math.round(v * 1e6) / 1e6;
const boxKey = (box) => [
  round(box.min.x), round(box.min.y), round(box.min.z),
  round(box.max.x), round(box.max.y), round(box.max.z),
].join(',');

/** Mirrors a plain box, matching kit's mirrorBox. */
function mirrorBox(box, mode) {
  const out = { min: { ...box.min }, max: { ...box.max } };
  const negate = (v) => (v === 0 ? 0 : -v);
  if (mode === 'x' || mode === 'point') {
    out.min.x = negate(box.max.x);
    out.max.x = negate(box.min.x);
  }
  if (mode === 'z' || mode === 'point') {
    out.min.z = negate(box.max.z);
    out.max.z = negate(box.min.z);
  }
  return out;
}

/** Mirrors a rise string, matching kit's mirrorRise. */
function mirrorRise(rise, mode) {
  let out = rise;
  for (const axis of ['x', 'z']) {
    if ((mode === axis || mode === 'point') && out[1] === axis) {
      out = out[0] === '+' ? `-${axis}` : `+${axis}`;
    }
  }
  return out;
}

/** Mirrors a point, matching kit's mirrorPos. */
function mirrorPos(pos, mode) {
  const negate = (v) => (v === 0 ? 0 : -v);
  return {
    x: mode === 'x' || mode === 'point' ? negate(pos.x) : pos.x,
    y: pos.y,
    z: mode === 'z' || mode === 'point' ? negate(pos.z) : pos.z,
  };
}

/** Canonical signatures for one entity list. */
function solidSignature(solid) {
  return [
    solid.kind, boxKey(solid), solid.destructible, solid.coverClass,
    solid.maxHp, solid.toppleable,
  ].join('|');
}
function rampSignature(ramp) {
  return `${boxKey(ramp)}|${ramp.rise}`;
}
function crateSignature(crate) {
  return `${round(crate.pos.x)},${round(crate.pos.y)},${round(crate.pos.z)}|${crate.maxHp}`;
}
function propSignature(prop) {
  return `${prop.kind}|${round(prop.pos.x)},${round(prop.pos.y)},${round(prop.pos.z)}`;
}

/** Asserts that an entity list is invariant under the given mirror mode. */
function assertMirrorInvariant(items, mode, signature, mirrorSignature) {
  const mapped = items.map((item) => mirrorSignature(item, mode)).sort();
  const original = items.map(signature).sort();
  assert.deepEqual(mapped, original);
}

/** Item footprint used for no-go checks. */
function footprint(item) {
  if (typeof item.maxHp === 'number' && !Object.hasOwn(item, 'kind')) {
    return {
      min: { x: item.pos.x - 0.5, z: item.pos.z - 0.5 },
      max: { x: item.pos.x + 0.5, z: item.pos.z + 0.5 },
    };
  }
  if (item.pos) {
    const r = PROPS[item.kind].radius;
    return {
      min: { x: item.pos.x - r, z: item.pos.z - r },
      max: { x: item.pos.x + r, z: item.pos.z + r },
    };
  }
  return { min: { x: item.min.x, z: item.min.z }, max: { x: item.max.x, z: item.max.z } };
}

const singleBridgeMaps = bridges.map((deck) => ({
  name: `bridge ${deck.id} gone`,
  map: buildWalkMap(clockloft, { removed: [deck.id] }),
}));
const noBridgesMap = buildWalkMap(clockloft, { removed: bridges.map((deck) => deck.id) });

test('clockloft metadata, footprint, bounds, kill plane and ring radius', () => {
  assert.equal(clockloft.id, 'clockloft');
  assert.equal(clockloft.name, ARENA_NAMES.clockloft);
  assert.equal(clockloft.name, 'Clockloft Belfry');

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

  assert.deepEqual(clockloft.boundsMin, at(-16.5, -1.5, -16.5));
  assert.deepEqual(clockloft.boundsMax, at(16.5, 8, 16.5));
  assert.ok(clockloft.boundsMin.x <= minX - 0.5);
  assert.ok(clockloft.boundsMax.x >= maxX + 0.5);
  assert.ok(clockloft.boundsMin.z <= minZ - 0.5);
  assert.ok(clockloft.boundsMax.z >= maxZ + 0.5);

  const lowestY = Math.min(
    ...clockloft.solids.map((s) => s.min.y),
    ...clockloft.ramps.map((r) => r.min.y),
    ...clockloft.hazards.map((h) => h.min.y),
  );
  const highestY = Math.max(
    ...clockloft.solids.map((s) => s.max.y),
    ...clockloft.ramps.map((r) => r.max.y),
    ...clockloft.crates.map((c) => c.pos.y + 1),
    ...clockloft.props.map((p) => p.pos.y + 1),
  );
  assert.ok(clockloft.boundsMin.y < lowestY);
  assert.ok(clockloft.boundsMax.y >= highestY + 4);

  for (const list of [clockloft.solids, clockloft.ramps, clockloft.hazards]) {
    for (const box of list) {
      assert.ok(box.min.x >= clockloft.boundsMin.x && box.max.x <= clockloft.boundsMax.x);
      assert.ok(box.min.y >= clockloft.boundsMin.y && box.max.y <= clockloft.boundsMax.y);
      assert.ok(box.min.z >= clockloft.boundsMin.z && box.max.z <= clockloft.boundsMax.z);
    }
  }
  for (const item of [...clockloft.crates, ...clockloft.props]) {
    assert.ok(item.pos.x >= clockloft.boundsMin.x && item.pos.x <= clockloft.boundsMax.x);
    assert.ok(item.pos.y >= clockloft.boundsMin.y && item.pos.y <= clockloft.boundsMax.y);
    assert.ok(item.pos.z >= clockloft.boundsMin.z && item.pos.z <= clockloft.boundsMax.z);
  }

  const minFloorTop = Math.min(...floors.map((s) => s.max.y));
  assert.equal(clockloft.killY, -4);
  assert.ok(clockloft.killY <= minFloorTop - 3);
  assert.ok(clockloft.killY < clockloft.boundsMin.y);

  const spawns = [...clockloft.spawns, ...clockloft.rivalSpawns];
  const farthest = Math.max(...spawns.map((s) => len2(s.x, s.z)));
  assert.equal(clockloft.ringStartRadius, 21);
  assert.ok(clockloft.ringStartRadius >= farthest + 1);
});

test('clockloft has the exact crate, prop, pillar, bridge and conveyor counts', () => {
  assert.equal(ALLOWED_OVERLAPS.length, 0);
  assert.deepEqual(CLOSED_DECKS, []);

  assert.equal(clockloft.crates.length, 28);
  assert.equal(clockloft.crates.filter((c) => c.maxHp === 1).length, 16);
  assert.equal(clockloft.crates.filter((c) => c.maxHp === 2).length, 12);
  const looted = clockloft.crates.filter((c) => c.loot !== null);
  assert.equal(looted.length, 14);
  const useful = ['bombUp', 'fireUp', 'speedUp', 'heart', 'kick', 'remote', 'megaCore', 'miniPack'];
  assert.deepEqual([...new Set(looted.map((c) => c.loot))].sort(), [...useful].sort());
  assert.ok(looted.filter((c) => c.loot === 'megaCore').length <= 1);
  assert.ok(!looted.some((c) => c.loot === 'hex'));
  for (const crate of looted.filter((c) => c.loot === 'megaCore' || c.loot === 'remote')) {
    assert.equal(crate.pos.y, 3, `${crate.loot} sits on an escapement deck`);
  }

  assert.equal(clockloft.props.length, 4);
  assert.equal(clockloft.props.filter((p) => p.kind === 'crystal').length, 4);
  assert.equal(clockloft.props.filter((p) => p.kind === 'mine').length, 0);
  assert.equal(clockloft.props.filter((p) => p.kind === 'barrel').length, 0);
  for (const crystal of clockloft.props) {
    assert.equal(crystal.pos.y, 0);
    assert.ok(Math.abs(Math.abs(crystal.pos.x) - 7) <= 1);
    assert.ok(Math.abs(Math.abs(crystal.pos.z) - 1) <= 0.5);
  }
  for (const side of [1, -1]) {
    const pair = clockloft.props.filter((p) => Math.sign(p.pos.x) === side);
    assert.equal(pair.length, 2);
    const d = len2(pair[0].pos.x - pair[1].pos.x, pair[0].pos.z - pair[1].pos.z);
    assert.ok(d >= 1.6 - EPS && d <= 2.1 + EPS, `crystal pair on side ${side} is ${d} m apart`);
  }

  assert.equal(pillars.length, 4);
  const heavy = clockloft.solids.filter((s) => s.coverClass === 'heavy');
  assert.equal(heavy.length, 4);
  for (const solid of heavy) {
    assert.equal(solid.kind, 'pillar');
    assert.equal(solid.destructible, true);
    assert.equal(solid.maxHp, 3);
    assert.equal(solid.toppleable, true);
    assert.equal(solid.min.y, 0);
    assert.ok(Math.abs((solid.max.x - solid.min.x) - 0.8) < EPS);
    assert.ok(Math.abs((solid.max.z - solid.min.z) - 0.8) < EPS);
    assert.ok(Math.abs((solid.max.y - solid.min.y) - 1.5) < EPS);
    for (const other of [...clockloft.solids, ...clockloft.ramps]) {
      if (other === solid) continue;
      if (other.max.y <= solid.min.y + EPS) continue;
      assert.ok(boxGapXZ(solid, other) >= 1.2 - EPS, `heavy pillar ${solid.id} is crowded by ${other.id}`);
    }
  }

  assert.equal(bridges.length, 2);
  const bridgeBoxes = [
    { min: at(9.75, 2.85, -3), max: at(12.25, 3, 3) },
    { min: at(-12.25, 2.85, -3), max: at(-9.75, 3, 3) },
  ];
  for (const expected of bridgeBoxes) {
    const deck = bridges.find((b) => boxKey(b) === boxKey({ ...expected, kind: 'bridge' }));
    assert.ok(deck, `missing bridge at ${boxKey(expected)}`);
    assert.equal(deck.kind, 'bridge');
    assert.equal(deck.destructible, true);
    assert.equal(deck.coverClass, 'light');
    assert.equal(deck.maxHp, 2);
    assert.equal(deck.toppleable, false);
    assert.ok(Math.abs((deck.max.y - deck.min.y) - 0.15) < EPS);
  }

  assert.equal(clockloft.hazards.length, 4);
  assert.equal(conveyors.length, 4);
  const expectedConveyors = [
    { min: at(-2.5, 0, -2), max: at(2.5, 0.1, -1), dir: at(1, 0, 0) },
    { min: at(-2.5, 0, 1), max: at(2.5, 0.1, 2), dir: at(-1, 0, 0) },
    { min: at(-5, 1.5, 6.25), max: at(5, 1.6, 7.75), dir: at(1, 0, 0) },
    { min: at(-5, 1.5, -7.75), max: at(5, 1.6, -6.25), dir: at(-1, 0, 0) },
  ];
  for (const expected of expectedConveyors) {
    const belt = conveyors.find((h) => h.min.x === expected.min.x && h.min.y === expected.min.y
      && h.min.z === expected.min.z && h.max.x === expected.max.x && h.max.y === expected.max.y
      && h.max.z === expected.max.z);
    assert.ok(belt, `missing conveyor at ${boxKey(expected)}`);
    assert.equal(belt.kind, 'conveyor');
    assert.equal(belt.power, 2);
    assert.equal(belt.periodTicks, 0);
    assert.ok(Math.abs((belt.max.y - belt.min.y) - 0.1) < EPS);
    assert.deepEqual(belt.dir, expected.dir);
  }

  for (const solid of clockloft.solids) {
    if (solid.destructible) {
      assert.ok(solid.maxHp > 0, `destructible solid ${solid.id} needs HP`);
    } else {
      assert.equal(solid.maxHp, 0, `permanent solid ${solid.id} needs 0 HP`);
      assert.equal(solid.toppleable, false, `permanent solid ${solid.id} cannot topple`);
    }
  }
});

test('clockloft walkable floor levels are exactly 0, 1.5 and 3.0 m', () => {
  const tops = [...new Set(floors.map((s) => s.max.y))].sort((a, b) => a - b);
  assert.deepEqual(tops, [0, 1.5, 3]);
  const large = floors.filter((s) => (s.max.x - s.min.x) * (s.max.z - s.min.z) >= 6);
  assert.deepEqual([...new Set(large.map((s) => s.max.y))].sort((a, b) => a - b), [0, 1.5, 3]);
  for (const y of [0, 1.5, 3]) {
    assert.ok(large.some((s) => s.max.y === y), `needs a floor terrace at ${y} m`);
  }
  assert.equal(clockloft.ramps.length, 10);
  for (const r of clockloft.ramps) {
    const slope = (r.max.y - r.min.y) / (r.max[r.rise[1]] - r.min[r.rise[1]]);
    assert.ok(slope <= 0.5 + EPS, `ramp ${r.id} slope ${slope} exceeds 0.5`);
    const shortSide = r.rise[1] === 'x' ? (r.max.z - r.min.z) : (r.max.x - r.min.x);
    assert.ok(shortSide >= 2 - EPS, `ramp ${r.id} is narrower than 2 m`);
  }
  assert.ok(clockloft.ramps.some((r) => r.min.y === 0 && r.max.y === 1.5));
  assert.ok(clockloft.ramps.some((r) => r.min.y === 1.5 && r.max.y === 3));
});

test('clockloft solids, ramps, crates and props mirror in x and in z', () => {
  for (const mode of ['x', 'z']) {
    assertMirrorInvariant(
      clockloft.solids, mode, solidSignature,
      (solid, m) => solidSignature({ ...solid, ...mirrorBox(solid, m) }),
    );
    assertMirrorInvariant(
      clockloft.ramps, mode, rampSignature,
      (ramp, m) => rampSignature({ ...mirrorBox(ramp, m), rise: mirrorRise(ramp.rise, m) }),
    );
    assertMirrorInvariant(
      clockloft.crates, mode, crateSignature,
      (crate, m) => crateSignature({ ...crate, pos: mirrorPos(crate.pos, m) }),
    );
    assertMirrorInvariant(
      clockloft.props, mode, propSignature,
      (prop, m) => propSignature({ ...prop, pos: mirrorPos(prop.pos, m) }),
    );
  }
});

test('clockloft spawns meet spacing, clearance, blast and fairness rules', () => {
  const spawns = clockloft.spawns;
  const rivals = clockloft.rivalSpawns;
  assert.equal(spawns.length, 4);
  assert.equal(rivals.length, 4);
  assert.deepEqual(spawns, [
    at(-13.5, 0, -13.5), at(13.5, 0, -13.5), at(13.5, 0, 13.5), at(-13.5, 0, 13.5),
  ]);
  assert.deepEqual(rivals, [
    at(14.5, 0, 0), at(-14.5, 0, 0), at(0, 0, -14), at(0, 0, 14),
  ]);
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
    for (const loose of [...clockloft.crates, ...clockloft.props]) {
      const d = len2(loose.pos.x - spawn.x, loose.pos.z - spawn.z);
      assert.ok(d >= 1.5 - EPS, `loose item at ${loose.pos.x},${loose.pos.z} is ${d} m from a spawn`);
    }
    for (const pillar of pillars) {
      const d = pointBoxXZ(spawn, pillar);
      assert.ok(d >= 1.5 - EPS, `pillar ${pillar.id} is ${d} m from a spawn`);
    }
  }
  assert.ok(suite.reach.fairness);
  assert.ok(suite.reach.fairness.spread <= 0.15);
  assert.equal(suite.reach.fairness.distances.length, 4);
  assert.ok(suite.reach.fairness.distances.every((d) => Number.isFinite(d)));
});

test('all spawns reach each other and all levels with either bridge or both gone', () => {
  const levels = [0, 1.5, 3];
  const cases = [...singleBridgeMaps, { name: 'both bridges gone', map: noBridgesMap }];
  for (const { name, map } of cases) {
    assert.deepEqual(spawnProblems(map), [], name);
    for (const spawn of [...clockloft.spawns, ...clockloft.rivalSpawns]) {
      const flood = map.from(spawn);
      for (const y of levels) {
        const reached = map.nodes.some((node, i) => node.floor && node.clear
          && Math.abs(node.y - y) < EPS && flood.dist[i] < Infinity);
        assert.ok(reached, `${name}: spawn at ${spawn.x},${spawn.z} cannot reach ${y} m`);
      }
    }
  }
});

test('clockloft keeps the boss middle, bridge strips, outer lane and item clearances open', () => {
  const middle = { min: { x: -2.5, z: -2.5 }, max: { x: 2.5, z: 2.5 } };
  const items = [...clockloft.crates, ...clockloft.props, ...pillars];
  for (const item of items) {
    assert.equal(overlapsXZ(footprint(item), middle), false, `boss middle is blocked by ${item.id}`);
  }
  for (const deck of bridges) {
    for (const item of items) {
      assert.equal(
        overlapsXZ(footprint(item), deck), false,
        `strip under bridge ${deck.id} is blocked by ${item.id}`,
      );
    }
  }

  const inner = {
    min: { x: -14.5, z: -14.5 },
    max: { x: 14.5, z: 14.5 },
  };
  for (const solid of clockloft.solids) {
    if (solid.min.x === -16 && solid.min.z === -16 && solid.min.y === -1) continue; // nave floor
    assert.ok(solid.min.x >= inner.min.x - EPS && solid.max.x <= inner.max.x + EPS);
    assert.ok(solid.min.z >= inner.min.z - EPS && solid.max.z <= inner.max.z + EPS);
  }
  for (const list of [clockloft.ramps, clockloft.hazards]) {
    for (const box of list) {
      assert.ok(box.min.x >= inner.min.x - EPS && box.max.x <= inner.max.x + EPS);
      assert.ok(box.min.z >= inner.min.z - EPS && box.max.z <= inner.max.z + EPS);
    }
  }
  for (const item of items) {
    const box = footprint(item);
    assert.ok(box.min.x >= inner.min.x - EPS && box.max.x <= inner.max.x + EPS);
    assert.ok(box.min.z >= inner.min.z - EPS && box.max.z <= inner.max.z + EPS);
  }

  for (const item of items) {
    const box = footprint(item);
    for (const belt of clockloft.hazards) {
      assert.equal(overlapsXZ(box, belt), false, `item ${item.id} sits on belt ${belt.id}`);
    }
    for (const deck of bridges) {
      assert.equal(overlapsXZ(box, deck), false, `item ${item.id} sits on bridge ${deck.id}`);
    }
    for (const ramp of clockloft.ramps) {
      assert.equal(overlapsXZ(box, ramp), false, `item ${item.id} sits on ramp ${ramp.id}`);
    }
  }
});

test('a player standing still on a gear deck belt is carried along dir and stays on the deck', () => {
  for (const side of [1, -1]) {
    const { sim, state } = makeSim(clockloft);
    const player = state.players[0];
    const startZ = side > 0 ? 7 : -7;
    player.pos = at(0, 1.5, startZ);
    player.vel = at(0, 0, 0);
    player.grounded = true;
    player.invulnTicks = 1000000;
    const startX = player.pos.x;
    const zMin = side > 0 ? 5 : -9;
    const zMax = side > 0 ? 9 : -5;
    for (let tick = 0; tick < 60; tick++) {
      sim.step(neutralFrames());
      assert.ok(player.pos.x >= -9 - EPS && player.pos.x <= 9 + EPS, `x stays on the deck at tick ${tick}`);
      assert.ok(player.pos.z >= zMin - EPS && player.pos.z <= zMax + EPS, `z stays on the deck at tick ${tick}`);
      assert.ok(Math.abs(player.pos.y - 1.5) < 1e-3, `y stays on the deck at tick ${tick}`);
    }
    const dx = player.pos.x - startX;
    assert.ok(side * dx > 0.5, `belt on side ${side} carries the player along dir (dx ${dx})`);
    assert.ok(Math.abs(player.pos.z - startZ) < 0.1, 'belt does not push the player across the deck');
  }
});

test('one all-bot match on Clockloft ends with a valid result', () => {
  const config = {
    mode: 'battle',
    teamMode: 'ffa',
    arenaId: 'clockloft',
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
  assert.equal(match.getView().phase, 'playing', 'clockloft reached playing');
  let updates = 0;
  while (!match.getResult() && updates < 100000) {
    const events = match.update(idle);
    updates += 1;
    for (const event of events) {
      assert.deepEqual(validateEvent(event), [], `invalid event ${JSON.stringify(event)}`);
    }
  }
  const result = match.getResult();
  assert.ok(result, 'clockloft all-bot match ends');
  assert.deepEqual(validate('MatchResult', result), []);
  assert.deepEqual(validate('MatchView', match.getView()), []);
  assert.equal(match.getView().phase, 'matchEnd');
  assert.equal(result.mode, 'battle');
  assert.ok(result.ticks > 0);
  assert.equal(result.players.length, 4);
  match.dispose();
});
