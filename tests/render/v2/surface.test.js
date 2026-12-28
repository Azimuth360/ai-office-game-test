import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';

import { getArena } from '../../../src/arenas/index.js';
import { THEMES } from '../../../src/art/themes.js';
import { V2_MANIFEST } from '../../../src/render/assets/manifest.js';
import { meshOf } from '../../../src/render/assets/index.js';
import { createRenderer } from '../../../src/render/index.js';
import { createArenaMesh } from '../../../src/render/arena-mesh.js';
import { makeArena } from '../helpers/fixtures.js';
import { createFakeGlFactory } from '../helpers/fake-gl.js';
import { loadRealAssets } from '../assets/helpers.js';

function arenaArtMeshes(root) {
  const floor = [];
  const wall = [];
  root.traverse((node) => {
    if (node.isInstancedMesh && node.userData?.type === 'arenaArt') {
      if (node.userData.part === 'mossgearFloor') floor.push(node);
      if (node.userData.part === 'mossgearWall') wall.push(node);
    }
  });
  return { floor, wall };
}

function instanceTranslation(mesh, i) {
  const m = mesh.instanceMatrix.array;
  const at = i * 16;
  return { x: m[at + 12], y: m[at + 13], z: m[at + 14] };
}

function instanceScale(mesh, i) {
  const m = mesh.instanceMatrix.array;
  const at = i * 16;
  return {
    x: Math.hypot(m[at], m[at + 1], m[at + 2]),
    y: Math.hypot(m[at + 4], m[at + 5], m[at + 6]),
    z: Math.hypot(m[at + 8], m[at + 9], m[at + 10]),
  };
}

function near(actual, expected, message, slack = 1e-5) {
  assert.ok(Math.abs(actual - expected) <= slack, `${message}: ${actual} vs ${expected}`);
}

test('mossgear floor and wall instances, colour, lift and shadows', async () => {
  const arena = getArena('mossgear');
  const theme = THEMES.mossgear;
  const cache = await loadRealAssets();
  cache.latch();
  const fake = createFakeGlFactory();
  const renderer = createRenderer({ glFactory: fake.factory, assets: cache });
  renderer.loadArena(arena);
  const root = renderer.arenaRoot;
  assert.ok(root);
  const { floor, wall } = arenaArtMeshes(root);
  assert.equal(floor.length, 1);
  assert.equal(wall.length, 1);
  const floorMesh = floor[0];
  const wallMesh = wall[0];

  const floorAsset = meshOf(cache, 'mossgear.floor', 'SM_Mossgear_Floor');
  const wallAsset = meshOf(cache, 'mossgear.wall', 'SM_Mossgear_Wall');
  assert.equal(floorMesh.geometry, floorAsset.geometry);
  assert.equal(floorMesh.material, floorAsset.material);
  assert.equal(wallMesh.geometry, wallAsset.geometry);
  assert.equal(wallMesh.material, wallAsset.material);
  assert.equal(floorMesh.count, 256);
  assert.equal(floorMesh.instanceMatrix.count, 256);
  assert.equal(wallMesh.count, 134);
  assert.equal(wallMesh.instanceMatrix.count, 134);

  assert.equal(floorMesh.receiveShadow, true);
  assert.equal(floorMesh.castShadow, false);
  assert.equal(wallMesh.receiveShadow, true);
  assert.equal(wallMesh.castShadow, true);

  // The base floor sits 0.01 m above the V1 slab top.
  const base = arena.solids.find((solid) => solid.id === 1);
  floorAsset.geometry.computeBoundingBox();
  const floorTop = floorAsset.geometry.boundingBox.max.y;
  assert.ok(floorTop > 0);
  for (let i = 0; i < floorMesh.count; i += 1) {
    const pos = instanceTranslation(floorMesh, i);
    near(pos.y, base.max.y - 0.1 + 0.01, 'floor instance lift');
    near(pos.y + floorTop, base.max.y + 0.01, 'floor top is 0.01 above V1');
    const scale = instanceScale(floorMesh, i);
    near(scale.x, 1, '2 m cell x scale');
    near(scale.z, 1, '2 m cell z scale');
    near(scale.y, 1, 'floor height is unscaled');
  }

  // The texture is already floorA: even cells keep it, odd cells get the linear ratio floorB / floorA.
  const colorA = new THREE.Color(theme.floorA);
  const colorB = new THREE.Color(theme.floorB);
  const evenTint = { r: 1, g: 1, b: 1 };
  const oddTint = { r: colorB.r / colorA.r, g: colorB.g / colorA.g, b: colorB.b / colorA.b };
  assert.ok(floorMesh.instanceColor, 'floor has instance colours');
  for (let i = 0; i < floorMesh.count; i += 1) {
    const pos = instanceTranslation(floorMesh, i);
    const ix = Math.round((pos.x - base.min.x) / 2);
    const iz = Math.round((pos.z - base.min.z) / 2);
    const expected = (ix + iz) % 2 === 1 ? oddTint : evenTint;
    near(floorMesh.instanceColor.getX(i), expected.r, 'cell colour r');
    near(floorMesh.instanceColor.getY(i), expected.g, 'cell colour g');
    near(floorMesh.instanceColor.getZ(i), expected.b, 'cell colour b');
  }

  // Wall blocks stack one instance per 1.5 m step and pick up the cell scale.
  let wallMaxY = -Infinity;
  let wallMinY = Infinity;
  for (let i = 0; i < wallMesh.count; i += 1) {
    const pos = instanceTranslation(wallMesh, i);
    wallMaxY = Math.max(wallMaxY, pos.y);
    wallMinY = Math.min(wallMinY, pos.y);
    const scale = instanceScale(wallMesh, i);
    near(scale.y, 1, 'wall step height is unscaled');
  }
  near(wallMinY, 0, 'lowest wall starts at level 0');
  near(wallMaxY, 3, 'the 4.5 m overlook has 3 wall steps');

  renderer.dispose();
  assert.deepEqual(renderer.tracker.counts(), { geometries: 0, materials: 0, textures: 0 });
  cache.dispose();
});

test('skipped wall blocks keep their trim while ids 3 and 6 stay V1', async () => {
  const arena = getArena('mossgear');
  const theme = THEMES.mossgear;
  const baselineTrim = createArenaMesh(arena, theme).userData.trimCount;
  const cache = await loadRealAssets();
  cache.latch();
  const renderer = createRenderer({
    glFactory: createFakeGlFactory().factory, assets: cache,
  });
  renderer.loadArena(arena);
  const root = renderer.arenaRoot;
  assert.equal(root.userData.trimCount, baselineTrim, 'trim count is unchanged');
  const trim = root.getObjectByName('trim');
  assert.ok(trim && trim.userData.part === 'trim');
  assert.equal(trim.userData.count, baselineTrim);

  const wallIds = new Set();
  const { wall } = arenaArtMeshes(root);
  for (const solid of arena.solids) {
    if (solid.destructible || solid.kind !== 'floor') continue;
    if (solid.id === 1 || solid.id === 3 || solid.id === 6) continue;
    wallIds.add(solid.id);
  }
  assert.equal(wallIds.size, 9);

  // The base keeps its V1 mesh and checker; ids 3 and 6 stay fully V1 too.
  for (const id of [1, 3, 6]) {
    assert.ok(root.getObjectByName(`solid:${id}`), `solid:${id} keeps its V1 box`);
    assert.ok(root.getObjectByName(`checker:${id}`), `checker:${id} stays V1`);
  }
  for (const id of wallIds) {
    assert.equal(root.getObjectByName(`solid:${id}`), undefined, `solid:${id} skipped`);
    assert.equal(root.getObjectByName(`checker:${id}`), undefined, `checker:${id} skipped`);
  }
  assert.equal(wall[0].count, 134);

  // The skipped solids' drop trims are still present (trim marks the drop).
  const trimEdges = root.userData.trimEdges;
  assert.ok(trimEdges.length > 0);
  const trimsBaseline = createArenaMesh(arena, theme).userData.trimEdges;
  assert.deepEqual(trimEdges, trimsBaseline);

  renderer.dispose();
  assert.equal(root.getObjectByName('mossgearFloor'), undefined);
  assert.deepEqual(renderer.tracker.counts(), { geometries: 0, materials: 0, textures: 0 });
  cache.dispose();
});

test('missing floor or wall keeps the whole Mossgear surface on V1', async () => {
  const arena = getArena('mossgear');
  const theme = THEMES.mossgear;
  const baselineTrim = createArenaMesh(arena, theme).userData.trimCount;
  for (const missingId of ['mossgear.floor', 'mossgear.wall']) {
    const cache = await loadRealAssets({
      version: 1,
      assets: V2_MANIFEST.assets.filter((entry) => entry.id !== missingId),
    });
    cache.latch();
    const renderer = createRenderer({
      glFactory: createFakeGlFactory().factory, assets: cache,
    });
    renderer.loadArena(arena);
    const { floor, wall } = arenaArtMeshes(renderer.arenaRoot);
    assert.equal(floor.length, 0, `${missingId}: no floor art`);
    assert.equal(wall.length, 0, `${missingId}: no wall art`);
    assert.ok(renderer.arenaRoot.getObjectByName('solid:2'), 'wall boxes stay V1');
    assert.ok(renderer.arenaRoot.getObjectByName('checker:2'));
    assert.equal(renderer.arenaRoot.userData.trimCount, baselineTrim);
    renderer.dispose();
    assert.deepEqual(renderer.tracker.counts(), { geometries: 0, materials: 0, textures: 0 });
    cache.dispose();
  }
});

test('another arena with the same assets is untouched', async () => {
  const arena = makeArena();
  const cache = await loadRealAssets({
    version: 1,
    assets: V2_MANIFEST.assets.filter(
      (entry) => entry.id === 'mossgear.floor' || entry.id === 'mossgear.wall',
    ),
  });
  cache.latch();
  const withAssets = createRenderer({
    glFactory: createFakeGlFactory().factory, assets: cache,
  });
  const plain = createRenderer({ glFactory: createFakeGlFactory().factory });
  withAssets.loadArena(arena);
  plain.loadArena(arena);
  assert.equal(arenaArtMeshes(withAssets.arenaRoot).floor.length, 0);
  assert.equal(arenaArtMeshes(withAssets.arenaRoot).wall.length, 0);
  assert.equal(withAssets.arenaRoot.userData.arenaArt, undefined);
  assert.deepEqual(
    withAssets.arenaRoot.children.map((child) => child.name).sort(),
    plain.arenaRoot.children.map((child) => child.name).sort(),
  );
  assert.deepEqual(withAssets.tracker.counts(), plain.tracker.counts());
  withAssets.dispose();
  plain.dispose();
  assert.deepEqual(withAssets.tracker.counts(), { geometries: 0, materials: 0, textures: 0 });
  cache.dispose();
});
