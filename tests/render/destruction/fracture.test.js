// OPUS PACK (R3). Protected. Shards are closed, convex, bevelled, repeatable and shared.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';

import {
  BEVEL, MAX_SHARDS, MIN_SHARDS, createFractureLibrary, fractureBox,
} from '../../../src/art/fracture.js';
import { rngNext } from '../../../src/contracts/types.js';
import { createResourceTracker } from '../../../src/render/resources.js';

const SIZES = [[1, 1, 1], [0.8, 1.5, 0.8], [2, 1.5, 0.6], [6, 0.3, 2], [0.4, 0.4, 0.4]]
  .map(([x, y, z]) => ({ x, y, z }));
const SEEDS = Array.from({ length: 40 }, (_, i) => i * 7919);

const vec = (attribute, i) => new THREE.Vector3().fromBufferAttribute(attribute, i);
const keyOf = (v) => v.toArray().map((n) => Math.round(n * 1e5)).join(',');

/** Triangles of a geometry as corners, flat normal, and the normal the winding gives. */
function trianglesOf({ attributes: { position, normal } }) {
  const out = [];
  for (let i = 0; i < position.count; i += 3) {
    const [a, b, c] = [vec(position, i), vec(position, i + 1), vec(position, i + 2)];
    const area = b.clone().sub(a).cross(c.clone().sub(a));
    out.push({ corners: [a, b, c], normal: vec(normal, i), area });
  }
  return out;
}

const volumeOf = (triangles) => triangles
  .reduce((sum, { corners: [a, b, c] }) => sum + a.dot(b.clone().cross(c)) / 6, 0);

const everySet = (visit) => {
  for (const size of SIZES) {
    for (const seed of SEEDS) visit(fractureBox(size, seed), size, `${Object.values(size)} seed ${seed}`);
  }
};

test('a box gives 4 to 8 shards, every number occurs, and a fixed count is kept', () => {
  const seen = new Set();
  everySet((set) => seen.add(set.length));
  assert.deepEqual([...seen].sort(), [4, 5, 6, 7, 8]);
  for (let count = MIN_SHARDS; count <= MAX_SHARDS; count++) {
    assert.equal(fractureBox(SIZES[0], 3, count).length, count);
  }
  for (const count of [3, 9, 4.5]) assert.throws(() => fractureBox(SIZES[0], 3, count), RangeError);
  for (const x of [0, -1, NaN]) assert.throws(() => fractureBox({ x, y: 1, z: 1 }, 3), RangeError);
});

test('every shard is closed, convex and lit from outside', () => {
  everySet((set, size, name) => {
    for (const { geometry, radius } of set) {
      const triangles = trianglesOf(geometry);
      const edges = new Map();
      let furthest = 0;
      for (const { corners, normal, area } of triangles) {
        assert.ok(Math.abs(normal.length() - 1) < 1e-5, name);
        assert.ok(area.dot(normal) > -1e-9, `${name}: a triangle faces inwards`);
        const plane = normal.dot(corners[0]);
        for (const other of triangles) {
          for (const p of other.corners) assert.ok(normal.dot(p) < plane + 1e-5, `${name}: not convex`);
        }
        corners.forEach((p, i) => {
          furthest = Math.max(furthest, p.length());
          const edge = `${keyOf(p)}|${keyOf(corners[(i + 1) % 3])}`;
          edges.set(edge, (edges.get(edge) ?? 0) + 1);
        });
      }
      for (const [edge, times] of edges) {
        const [a, b] = edge.split('|');
        if (a !== b) assert.equal(edges.get(`${b}|${a}`), times, `${name}: a crack in the surface`);
      }
      assert.ok(Math.abs(radius - furthest) < 1e-6, name);
      assert.ok(geometry.boundingBox && geometry.boundingSphere, name);
    }
  });
});

test('every edge is bevelled: only the tiny ones at a corner are as sharp as the edge of a box', () => {
  everySet((set, size, name) => {
    const tiny = 0.2 * Math.min(size.x, size.y, size.z);
    for (const { geometry } of set) {
      const sides = new Map();
      for (const { corners, normal } of trianglesOf(geometry)) {
        corners.forEach((p, i) => {
          const q = corners[(i + 1) % 3];
          sides.set(`${keyOf(p)}|${keyOf(q)}`, { normal, length: p.distanceTo(q) });
        });
      }
      for (const [edge, { normal, length }] of sides) {
        const [a, b] = edge.split('|');
        if (a === b || length < tiny) continue;
        assert.ok(normal.dot(sides.get(`${b}|${a}`).normal) > 0.3, `${name}: a sharp edge of ${length} m`);
      }
    }
  });
});

test('at their centres the shards make up the box: inside it, never overlapping, with only bevels missing', () => {
  const holder = { rng: 5 };
  everySet((set, size, name) => {
    const solids = set.map(({ geometry, center }) => {
      const triangles = trianglesOf(geometry);
      const at = new THREE.Vector3(center.x, center.y, center.z);
      const { min, max } = geometry.boundingBox;
      for (const k of ['x', 'y', 'z']) {
        assert.ok(min[k] + at[k] > -size[k] / 2 - 1e-5 && max[k] + at[k] < size[k] / 2 + 1e-5, `${name}: sticks out`);
      }
      return { at, volume: volumeOf(triangles), planes: triangles.map((t) => [t.normal, t.normal.dot(t.corners[0])]) };
    });
    const whole = size.x * size.y * size.z;
    const filled = solids.reduce((sum, s) => sum + s.volume, 0) / whole;
    assert.ok(filled > 0.88 && filled < 1, `${name}: ${filled}`);
    for (const { volume } of solids) assert.ok((volume * set.length) / whole > 0.25, `${name}: a splinter`);
    for (let i = 0; i < 40; i++) {
      const p = new THREE.Vector3(...['x', 'y', 'z'].map((k) => (rngNext(holder) - 0.5) * size[k]));
      const inside = solids.filter(({ at, planes }) => {
        const local = p.clone().sub(at);
        return planes.every(([normal, offset]) => normal.dot(local) < offset - 1e-5);
      });
      assert.ok(inside.length <= 1, `${name}: shards overlap`);
    }
  });
});

test('each shard turns around its own centre of mass', () => {
  everySet((set, size, name) => {
    for (const { geometry, radius } of set) {
      const triangles = trianglesOf(geometry);
      const sum = new THREE.Vector3();
      for (const { corners: [a, b, c] } of triangles) {
        sum.addScaledVector(a.clone().add(b).add(c), a.dot(b.clone().cross(c)) / 24);
      }
      // The bevel moves it a little. Without one it is exact.
      assert.ok(sum.divideScalar(volumeOf(triangles)).length() < 0.1 * radius, name);
    }
  });
});

test('the bevel is BEVEL metres wide on both faces', () => {
  // The outer corner edges of a big box: from the box edge, a flat side starts BEVEL further in.
  const size = { x: 4, y: 4, z: 4 };
  for (const seed of SEEDS) {
    for (const { geometry, center } of fractureBox(size, seed)) {
      const flats = trianglesOf(geometry).filter((t) => t.normal.x === 1);
      const atEdge = flats.flatMap((t) => t.corners).map((p) => 2 - (p.y + center.y)).filter((gap) => gap < 0.2);
      for (const gap of atEdge) assert.ok(gap > BEVEL - 1e-5, `${gap}`);
      if (atEdge.length > 0) assert.ok(Math.min(...atEdge) < BEVEL + 1e-5);
    }
  }
});

test('uv continues the picture of the whole box on every side', () => {
  const size = SIZES[2];
  const box = new THREE.BoxGeometry(size.x, size.y, size.z);
  const sides = [];
  for (let side = 0; side < 6; side++) {
    // BoxGeometry corners per side: top left, top right, bottom left.
    const [o, right, down] = [0, 1, 2].map((i) => vec(box.attributes.position, side * 4 + i));
    sides.push({ normal: vec(box.attributes.normal, side * 4), o, right: right.sub(o), down: down.sub(o) });
  }
  const covered = new Set();
  for (const seed of SEEDS) {
    for (const { geometry, center } of fractureBox(size, seed)) {
      const { position, normal, uv } = geometry.attributes;
      for (let i = 0; i < position.count; i++) {
        const side = sides.findIndex((s) => s.normal.distanceTo(vec(normal, i)) < 1e-6);
        if (side < 0) continue;
        covered.add(side);
        const { o, right, down } = sides[side];
        const p = vec(position, i).add(new THREE.Vector3(center.x, center.y, center.z)).sub(o);
        assert.ok(Math.abs(uv.getX(i) - p.dot(right) / right.lengthSq()) < 1e-5);
        assert.ok(Math.abs(uv.getY(i) - (1 - p.dot(down) / down.lengthSq())) < 1e-5);
      }
    }
  }
  assert.equal(covered.size, 6);
});

test('the seed alone decides: same seed same shards, another seed other shards', () => {
  const numbers = (set) => set.map(({ geometry, center, radius }) => [
    center, radius, ...['position', 'normal', 'uv'].map((name) => [...geometry.attributes[name].array]),
  ]);
  const first = numbers(fractureBox(SIZES[1], 42));
  fractureBox(SIZES[1], 7);
  assert.deepEqual(numbers(fractureBox(SIZES[1], 42)), first);
  assert.notDeepEqual(numbers(fractureBox(SIZES[1], 43, first.length)), first);
  const centers = SEEDS.map((seed) => JSON.stringify(fractureBox(SIZES[1], seed, 6)[0].center));
  assert.equal(new Set(centers).size, SEEDS.length);
});

test('the library builds each set once, shares it, and releases it through the tracker', () => {
  const tracker = createResourceTracker();
  const library = createFractureLibrary(tracker);
  const set = library.shards({ x: 1, y: 1, z: 1 }, 1, 6);
  assert.equal(tracker.counts().geometries, 6);
  for (let i = 0; i < 100; i++) assert.equal(library.shards({ x: 1, y: 1, z: 1 }, 1, 6), set);
  assert.equal(tracker.counts().geometries, 6, 'nothing is built while playing');
  assert.throws(() => { set[0].radius = 1; }, TypeError);
  for (const other of [[{ x: 1, y: 1, z: 2 }, 1, 6], [{ x: 1, y: 1, z: 1 }, 2, 6], [{ x: 1, y: 1, z: 1 }, 1, 5]]) {
    assert.notEqual(library.shards(...other), set);
  }

  let disposed = 0;
  for (const { geometry } of set) geometry.addEventListener('dispose', () => { disposed += 1; });
  library.dispose();
  library.dispose();
  assert.equal(disposed, 6);
  assert.equal(tracker.counts().geometries, 0);
  assert.notEqual(library.shards({ x: 1, y: 1, z: 1 }, 1, 6), set, 'it can be filled again');

  const alone = createFractureLibrary();
  alone.shards({ x: 1, y: 1, z: 1 }, 1, 4)[0].geometry.addEventListener('dispose', () => { disposed += 1; });
  alone.dispose();
  assert.equal(disposed, 7);
});
