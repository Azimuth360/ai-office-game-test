import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';

import { getArena } from '../../../src/arenas/index.js';
import { THEMES } from '../../../src/art/themes.js';
import { V2_MANIFEST } from '../../../src/render/assets/manifest.js';
import { meshOf } from '../../../src/render/assets/index.js';
import { createRenderer } from '../../../src/render/index.js';
import { ARENA_SURFACES, createArenaArt } from '../../../src/render/arena-art.js';
import { createFakeGlFactory } from '../helpers/fake-gl.js';
import { countTotalCalls } from '../helpers/draw-calls.js';
import { loadRealAssets } from '../assets/helpers.js';

const NEW_ARENA_IDS = ['tidelock', 'cinderkettle', 'nullspire', 'wickwell', 'clockloft'];
const ALL_ARENA_IDS = ['mossgear', ...NEW_ARENA_IDS];
const EXPECTED_COUNTS = {
  mossgear: { floor: 256, wall: 134 },
  tidelock: { floor: 255, wall: 90 },
  cinderkettle: { floor: 228, wall: 128 },
  nullspire: { floor: 272, wall: 212 },
  wickwell: { floor: 225, wall: 104 },
  clockloft: { floor: 256, wall: 84 },
};
const KIT_NAMES = {
  tidelock: 'Tidelock',
  cinderkettle: 'Cinderkettle',
  nullspire: 'Nullspire',
  wickwell: 'Wickwell',
  clockloft: 'Clockloft',
};
const CELL_SIZE = 2;
const STEP_HEIGHT = 1.5;
const MIN_CELL = 1;
const FLOOR_LIFT = 0.01;
const EPS = 1e-6;
const BOUND_SLACK = 0.02;
const EMPTY_COUNTS = { geometries: 0, materials: 0, textures: 0 };
const scratchMatrix = new THREE.Matrix4();

/** Identity comparison that never prints objects on failure. */
function assertSame(actual, expected, message) {
  assert.ok(actual === expected, message);
}

/** Asserts two numbers are within a tolerance. */
function near(actual, expected, message, slack = 1e-5) {
  assert.ok(Math.abs(actual - expected) <= slack, `${message}: ${actual} vs ${expected}`);
}

/** Asserts tracker counts are all zero. */
function assertEmptyCounts(renderer, label) {
  const counts = renderer.tracker.counts();
  assert.equal(counts.geometries, EMPTY_COUNTS.geometries, `${label}: geometries`);
  assert.equal(counts.materials, EMPTY_COUNTS.materials, `${label}: materials`);
  assert.equal(counts.textures, EMPTY_COUNTS.textures, `${label}: textures`);
}

/** Asserts two tracker-count snapshots have equal numbers. */
function assertSameCounts(actual, expected, label) {
  assert.equal(actual.geometries, expected.geometries, `${label}: geometries`);
  assert.equal(actual.materials, expected.materials, `${label}: materials`);
  assert.equal(actual.textures, expected.textures, `${label}: textures`);
}

/** Computes the cell count and cell size for one rectangle side. */
function cellsOf(size) {
  const count = Math.max(1, Math.ceil(size / CELL_SIZE - 1e-9));
  return { count, cell: size / count };
}

/** Whether a permanent floor solid is a base floor: top at y 0 and 1 m tall. */
function isBaseSlab(solid) {
  if (!solid || solid.destructible || solid.kind !== 'floor') return false;
  const height = solid.max.y - solid.min.y;
  return Math.abs(solid.max.y) <= EPS && Math.abs(height - 1) <= EPS;
}

/** Lists the permanent floor solids that the wall meshes should draw. */
function wallSolidsOf(arena) {
  const found = [];
  for (const solid of arena.solids ?? []) {
    if (!solid || solid.destructible || solid.kind !== 'floor' || isBaseSlab(solid)) continue;
    const width = solid.max.x - solid.min.x;
    const height = solid.max.y - solid.min.y;
    const depth = solid.max.z - solid.min.z;
    if (!(width > 0 && height > 0 && depth > 0)) continue;
    const nx = cellsOf(width);
    const nz = cellsOf(depth);
    if (nx.cell < MIN_CELL - 1e-9 || nz.cell < MIN_CELL - 1e-9) continue;
    const steps = Math.round(height / STEP_HEIGHT);
    if (steps < 1 || Math.abs(steps * STEP_HEIGHT - height) > EPS) continue;
    found.push(solid);
  }
  return found;
}

/** Finds one V2 surface instanced mesh by arena id and part suffix. */
function findArtMesh(root, id, suffix) {
  const part = `${id}${suffix}`;
  let found = null;
  root.traverse((node) => {
    if (found) return;
    if (node.isInstancedMesh && node.userData?.type === 'arenaArt'
      && node.userData.part === part) found = node;
  });
  return found;
}

/** Counts V2 arena-art meshes under a root. */
function countArtMeshes(root) {
  let count = 0;
  root.traverse((node) => {
    if (node.isInstancedMesh && node.userData?.type === 'arenaArt') count += 1;
  });
  return count;
}

/** Returns the world-space bounding box of one instance. */
function instanceBox(mesh, geometryBox, index) {
  mesh.getMatrixAt(index, scratchMatrix);
  return geometryBox.clone().applyMatrix4(scratchMatrix);
}

/**
 * Rounded text key of one cell corner, so coverage compares plain strings. The nudge keeps
 * sizes such as 10.5625 off a rounding tie, where Float32 and double values would differ.
 */
function cornerKey(x, y, z) {
  return [x, y, z].map((value) => (Math.round((value + 0.0003) * 1000) / 1000 + 0).toFixed(3))
    .join(',');
}

/** Sorted corner keys of every instance of a surface mesh. */
function instanceCorners(mesh, geometryBox) {
  const keys = [];
  for (let i = 0; i < mesh.count; i += 1) {
    const { min } = instanceBox(mesh, geometryBox, i);
    keys.push(cornerKey(min.x, min.y, min.z));
  }
  return keys.sort();
}

/** Sorted corner keys of every cell of the solids, one layer per given height. */
function expectedCorners(solids, layersOf) {
  const keys = [];
  for (const solid of solids) {
    const nx = cellsOf(solid.max.x - solid.min.x);
    const nz = cellsOf(solid.max.z - solid.min.z);
    for (const y of layersOf(solid)) {
      for (let iz = 0; iz < nz.count; iz += 1) {
        for (let ix = 0; ix < nx.count; ix += 1) {
          keys.push(cornerKey(solid.min.x + ix * nx.cell, y, solid.min.z + iz * nz.cell));
        }
      }
    }
  }
  return keys.sort();
}

/** Whether a box lies horizontally over a slab. */
function overSlab(box, slab) {
  return box.min.x >= slab.min.x - BOUND_SLACK && box.max.x <= slab.max.x + BOUND_SLACK
    && box.min.z >= slab.min.z - BOUND_SLACK && box.max.z <= slab.max.z + BOUND_SLACK;
}

/** Whether a box lies inside a solid within the allowed slack. */
function insideSolid(box, solid) {
  return box.min.x >= solid.min.x - BOUND_SLACK && box.max.x <= solid.max.x + BOUND_SLACK
    && box.min.y >= solid.min.y - BOUND_SLACK && box.max.y <= solid.max.y + BOUND_SLACK
    && box.min.z >= solid.min.z - BOUND_SLACK && box.max.z <= solid.max.z + BOUND_SLACK;
}

/** Captures the visible arena group shape without retaining scene objects. */
function captureArenaGroup(root) {
  return {
    children: root.children.map((child) => child.name ?? '').sort(),
    trimCount: root.userData.trimCount ?? 0,
    calls: countTotalCalls(root),
    artMeshes: countArtMeshes(root),
    hasArt: root.userData.arenaArt !== undefined,
  };
}

/** Asserts a fallback arena group matches the assets-null group. */
function assertSameArenaGroup(actual, expected, label) {
  assert.deepEqual(actual.children, expected.children, `${label}: children`);
  assert.equal(actual.trimCount, expected.trimCount, `${label}: trim count`);
  assert.equal(actual.calls, expected.calls, `${label}: calls`);
  assert.equal(actual.artMeshes, expected.artMeshes, `${label}: arena art meshes`);
  assert.equal(actual.hasArt, expected.hasArt, `${label}: arenaArt flag`);
}

/** Wraps a real cache to expose one altered asset view without mutating it. */
function viewAssets(cache, assetId, change) {
  return {
    latch: () => cache.latch(),
    status: () => cache.status(),
    dispose: () => cache.dispose(),
    get(id) {
      if (id !== assetId) return cache.get(id);
      const asset = cache.get(id);
      if (!asset) return null;
      return change(asset);
    },
  };
}

/** Returns an asset view whose scene hides one mesh name. */
function assetsMissingMesh(cache, assetId, meshName) {
  return viewAssets(cache, assetId, (asset) => {
    if (!asset.scene) return asset;
    return {
      ...asset,
      scene: {
        traverse(callback) {
          asset.scene.traverse((node) => {
            if (node && node.isMesh === true && node.name === meshName) return;
            callback(node);
          });
        },
      },
    };
  });
}

/** Returns an asset view where one mesh has lost its geometry or its material. */
function assetsMissingPart(cache, assetId, meshName, key) {
  return viewAssets(cache, assetId, (asset) => ({
    ...asset,
    scene: {
      traverse(callback) {
        asset.scene.traverse((node) => {
          if (!node || node.isMesh !== true || node.name !== meshName) {
            callback(node);
            return;
          }
          callback({
            isMesh: true, name: node.name, geometry: node.geometry, material: node.material,
            [key]: null,
          });
        });
      },
    },
  }));
}

test('the five arenas draw floors and walls from their arena kits', async () => {
  for (const id of NEW_ARENA_IDS) {
    const arena = getArena(id);
    const spec = ARENA_SURFACES[id];
    assert.ok(spec, `${id}: frozen surface spec`);
    assert.equal(spec.floor.asset, `${id}.kit`, `${id}: floor asset id`);
    assert.equal(spec.floor.mesh, `SM_${KIT_NAMES[id]}_Floor`, `${id}: floor mesh name`);
    assert.equal(spec.wall.asset, `${id}.kit`, `${id}: wall asset id`);
    assert.equal(spec.wall.mesh, `SM_${KIT_NAMES[id]}_Wall`, `${id}: wall mesh name`);

    const cache = await loadRealAssets();
    cache.latch();
    const renderer = createRenderer({
      glFactory: createFakeGlFactory().factory, assets: cache,
    });
    renderer.loadArena(arena);
    const root = renderer.arenaRoot;
    assert.ok(root, `${id}: arena root`);

    const floorMesh = findArtMesh(root, id, 'Floor');
    const wallMesh = findArtMesh(root, id, 'Wall');
    assert.ok(floorMesh, `${id}: floor instanced mesh`);
    assert.ok(wallMesh, `${id}: wall instanced mesh`);

    const floorNode = meshOf(cache, spec.floor.asset, spec.floor.mesh);
    const wallNode = meshOf(cache, spec.wall.asset, spec.wall.mesh);
    assert.ok(floorNode, `${id}: floor asset mesh`);
    assert.ok(wallNode, `${id}: wall asset mesh`);
    assertSame(floorMesh.geometry, floorNode.geometry, `${id}: floor geometry is asset own`);
    if (id === 'tidelock' || id === 'wickwell') {
      assert.ok(floorMesh.material !== floorNode.material,
        `${id}: floor material is a tone clone`);
    } else {
      assertSame(floorMesh.material, floorNode.material, `${id}: floor material is asset own`);
    }
    assertSame(wallMesh.geometry, wallNode.geometry, `${id}: wall geometry is asset own`);
    assertSame(wallMesh.material, wallNode.material, `${id}: wall material is asset own`);

    assert.equal(floorMesh.name, `${id}Floor`);
    assert.equal(floorMesh.userData.part, `${id}Floor`);
    assert.equal(floorMesh.userData.asset, spec.floor.asset);
    assert.equal(wallMesh.name, `${id}Wall`);
    assert.equal(wallMesh.userData.part, `${id}Wall`);
    assert.equal(wallMesh.userData.asset, spec.wall.asset);

    const expected = EXPECTED_COUNTS[id];
    assert.equal(floorMesh.count, expected.floor, `${id}: floor count`);
    assert.equal(floorMesh.instanceMatrix.count, expected.floor, `${id}: floor matrix count`);
    assert.equal(wallMesh.count, expected.wall, `${id}: wall count`);
    assert.equal(wallMesh.instanceMatrix.count, expected.wall, `${id}: wall matrix count`);

    assert.equal(floorMesh.receiveShadow, true, `${id}: floor receives shadows`);
    assert.equal(floorMesh.castShadow, false, `${id}: floor casts no shadow`);
    assert.equal(wallMesh.receiveShadow, true, `${id}: wall receives shadows`);
    assert.equal(wallMesh.castShadow, true, `${id}: wall casts shadows`);

    // Every kit piece is the same 2 m cell with its origin at the min corner.
    floorNode.geometry.computeBoundingBox();
    wallNode.geometry.computeBoundingBox();
    const floorLocal = floorNode.geometry.boundingBox;
    const wallLocal = wallNode.geometry.boundingBox;
    assert.ok(floorLocal && wallLocal, `${id}: geometry bounding boxes`);
    near(floorLocal.min.x, 0, `${id}: floor origin x`);
    near(floorLocal.min.y, 0, `${id}: floor origin y`);
    near(floorLocal.min.z, 0, `${id}: floor origin z`);
    near(floorLocal.max.x - floorLocal.min.x, CELL_SIZE, `${id}: floor width`);
    near(floorLocal.max.y, 0.1, `${id}: floor top at 0.1`);
    near(floorLocal.max.z - floorLocal.min.z, CELL_SIZE, `${id}: floor depth`);
    near(wallLocal.min.x, 0, `${id}: wall origin x`);
    near(wallLocal.min.y, 0, `${id}: wall origin y`);
    near(wallLocal.min.z, 0, `${id}: wall origin z`);
    near(wallLocal.max.x - wallLocal.min.x, CELL_SIZE, `${id}: wall width`);
    near(wallLocal.max.y, STEP_HEIGHT, `${id}: wall height`);
    near(wallLocal.max.z - wallLocal.min.z, CELL_SIZE, `${id}: wall depth`);

    const slabs = (arena.solids ?? []).filter(isBaseSlab);
    assert.ok(slabs.length > 0, `${id}: permanent base slabs`);

    const colorA = new THREE.Color(THEMES[id].floorA);
    const colorB = new THREE.Color(THEMES[id].floorB);
    const evenTint = { r: 1, g: 1, b: 1 };
    const oddTint = {
      r: colorB.r / colorA.r, g: colorB.g / colorA.g, b: colorB.b / colorA.b,
    };
    assert.ok(floorMesh.instanceColor, `${id}: floor instance colours`);

    for (let i = 0; i < floorMesh.count; i += 1) {
      const box = instanceBox(floorMesh, floorLocal, i);
      const slab = slabs.find((candidate) => overSlab(box, candidate));
      assert.ok(slab, `${id}: floor instance ${i} sits over a base slab`);
      near(box.max.y, slab.max.y + FLOOR_LIFT, `${id}: floor instance ${i} top`);

      const nx = cellsOf(slab.max.x - slab.min.x);
      const nz = cellsOf(slab.max.z - slab.min.z);
      const ix = Math.round((box.min.x - slab.min.x) / nx.cell);
      const iz = Math.round((box.min.z - slab.min.z) / nz.cell);
      assert.ok(ix >= 0 && ix < nx.count && iz >= 0 && iz < nz.count,
        `${id}: floor instance ${i} cell indices`);
      const tint = (ix + iz) % 2 === 1 ? oddTint : evenTint;
      near(floorMesh.instanceColor.getX(i), tint.r, `${id}: cell ${i} tint r`);
      near(floorMesh.instanceColor.getY(i), tint.g, `${id}: cell ${i} tint g`);
      near(floorMesh.instanceColor.getZ(i), tint.b, `${id}: cell ${i} tint b`);
    }

    const wallSolids = wallSolidsOf(arena);
    assert.ok(wallSolids.length > 0, `${id}: wall solids`);
    for (let i = 0; i < wallMesh.count; i += 1) {
      const box = instanceBox(wallMesh, wallLocal, i);
      const owner = wallSolids.find((solid) => insideSolid(box, solid));
      assert.ok(owner, `${id}: wall instance ${i} lies inside its solid`);
    }

    // Every cell is drawn exactly once: no holes and no two pieces in one place.
    const floorCorners = expectedCorners(slabs, (slab) => [slab.max.y - 0.1 + FLOOR_LIFT]);
    assert.deepEqual(instanceCorners(floorMesh, floorLocal), floorCorners,
      `${id}: floor cells covered once`);
    const wallCorners = expectedCorners(wallSolids, (solid) => {
      const steps = Math.round((solid.max.y - solid.min.y) / STEP_HEIGHT);
      return Array.from({ length: steps }, (_, step) => solid.min.y + step * STEP_HEIGHT);
    });
    assert.deepEqual(instanceCorners(wallMesh, wallLocal), wallCorners,
      `${id}: wall cells covered once`);
    for (const slab of slabs) {
      assert.ok(root.getObjectByName(`solid:${slab.id}`),
        `${id}: base slab ${slab.id} keeps its V1 box`);
    }
    for (const solid of wallSolids) {
      assert.equal(root.getObjectByName(`solid:${solid.id}`), undefined,
        `${id}: wall solid ${solid.id} is drawn by art`);
    }
    const wallIds = new Set(wallSolids.map((solid) => solid.id));
    for (const solid of arena.solids ?? []) {
      if (!solid || solid.destructible || solid.kind !== 'floor' || isBaseSlab(solid)) continue;
      if (wallIds.has(solid.id)) continue;
      assert.ok(root.getObjectByName(`solid:${solid.id}`),
        `${id}: floor solid ${solid.id} stays V1`);
    }

    const calls = countTotalCalls(root);
    assert.ok(calls <= 12, `${id}: arena group uses ${calls} calls`);

    renderer.dispose();
    assertEmptyCounts(renderer, `${id} after dispose`);
    cache.dispose();
  }
});

test('missing kit, null scene or missing floor/wall mesh falls back to V1 per arena', async () => {
  for (const id of NEW_ARENA_IDS) {
    const arena = getArena(id);
    const spec = ARENA_SURFACES[id];
    const plain = createRenderer({ glFactory: createFakeGlFactory().factory });
    plain.loadArena(arena);
    const baseline = captureArenaGroup(plain.arenaRoot);
    plain.dispose();
    assertEmptyCounts(plain, `${id} assets null after dispose`);

    const cases = [];

    const missingKit = await loadRealAssets({
      version: 1,
      assets: V2_MANIFEST.assets.filter((entry) => entry.id !== `${id}.kit`),
    });
    cases.push({ label: `${id} kit missing`, cache: missingKit, assets: missingKit });

    const nullSceneCache = await loadRealAssets({
      version: 1,
      assets: V2_MANIFEST.assets.filter((entry) => entry.id === `${id}.kit`),
    });
    cases.push({
      label: `${id} scene null`,
      cache: nullSceneCache,
      assets: viewAssets(nullSceneCache, `${id}.kit`, (asset) => ({
        id: asset.id, scene: null, animations: asset.animations,
      })),
    });

    const missingFloorCache = await loadRealAssets({
      version: 1,
      assets: V2_MANIFEST.assets.filter((entry) => entry.id === `${id}.kit`),
    });
    cases.push({
      label: `${id} floor mesh missing`,
      cache: missingFloorCache,
      assets: assetsMissingMesh(missingFloorCache, `${id}.kit`, spec.floor.mesh),
    });

    const missingWallCache = await loadRealAssets({
      version: 1,
      assets: V2_MANIFEST.assets.filter((entry) => entry.id === `${id}.kit`),
    });
    cases.push({
      label: `${id} wall mesh missing`,
      cache: missingWallCache,
      assets: assetsMissingMesh(missingWallCache, `${id}.kit`, spec.wall.mesh),
    });

    for (const entry of cases) {
      const renderer = createRenderer({
        glFactory: createFakeGlFactory().factory, assets: entry.assets,
      });
      renderer.loadArena(arena);
      assertSameArenaGroup(captureArenaGroup(renderer.arenaRoot), baseline, entry.label);
      assert.equal(countArtMeshes(renderer.arenaRoot), 0, `${entry.label}: no art`);
      assert.equal(renderer.arenaRoot.userData.arenaArt, undefined, `${entry.label}: no art flag`);
      renderer.dispose();
      assertEmptyCounts(renderer, `${entry.label} after dispose`);
      entry.cache.dispose();
    }
  }
});

test('a floor or wall without geometry or material, or a throwing lookup, gives no art', async () => {
  for (const id of NEW_ARENA_IDS) {
    const arena = getArena(id);
    const spec = ARENA_SURFACES[id];
    const kitId = `${id}.kit`;
    const cache = await loadRealAssets({
      version: 1,
      assets: V2_MANIFEST.assets.filter((entry) => entry.id === kitId),
    });
    cache.latch();

    // Control: the same kit-only cache does give art when nothing is missing.
    const art = createArenaArt(arena, viewAssets(cache, kitId, (asset) => asset), THEMES[id]);
    assert.ok(art && art.floor && art.wall, `${id}: untouched kit gives floor and wall art`);
    art.dispose();

    for (const part of ['floor', 'wall']) {
      for (const key of ['geometry', 'material']) {
        const assets = assetsMissingPart(cache, kitId, spec[part].mesh, key);
        assertSame(createArenaArt(arena, assets, THEMES[id]), null, `${id}: ${part} without ${key}`);
      }
    }
    const throwing = viewAssets(cache, kitId, () => { throw new Error('broken asset'); });
    assertSame(createArenaArt(arena, throwing, THEMES[id]), null, `${id}: throwing lookup`);
    cache.dispose();
  }
});

test('all six arenas load twice with constant tracker counts and clean disposal', async () => {
  const cache = await loadRealAssets();
  cache.latch();
  const renderer = createRenderer({
    glFactory: createFakeGlFactory().factory, assets: cache,
  });

  const monitored = new Map();
  const monitorAsset = (assetId) => {
    const asset = cache.get(assetId);
    assert.ok(asset && asset.scene, `${assetId}: latched asset scene`);
    asset.scene.traverse((node) => {
      if (!node || node.isMesh !== true || !node.geometry) return;
      const geometry = node.geometry;
      if (monitored.has(geometry)) return;
      monitored.set(geometry, 0);
      geometry.addEventListener('dispose', () => {
        monitored.set(geometry, (monitored.get(geometry) ?? 0) + 1);
      });
    });
  };
  for (const id of ALL_ARENA_IDS) {
    monitorAsset(ARENA_SURFACES[id].floor.asset);
    monitorAsset(ARENA_SURFACES[id].wall.asset);
  }
  assert.ok(monitored.size > 0, 'monitored asset geometries');

  const firstCounts = new Map();
  for (const id of ALL_ARENA_IDS) {
    renderer.loadArena(getArena(id));
    firstCounts.set(id, { ...renderer.tracker.counts() });
    assert.ok(findArtMesh(renderer.arenaRoot, id, 'Floor'), `${id}: floor art first pass`);
    assert.ok(findArtMesh(renderer.arenaRoot, id, 'Wall'), `${id}: wall art first pass`);
    for (const [geometry, count] of monitored) {
      assert.equal(count, 0, `${id}: renderer disposed no asset geometry`);
      assert.ok(!renderer.tracker.geometries.has(geometry),
        `${id}: asset geometry stays out of tracker`);
    }
  }

  for (const id of ALL_ARENA_IDS) {
    renderer.loadArena(getArena(id));
    const counts = renderer.tracker.counts();
    assertSameCounts(counts, firstCounts.get(id), `${id} reload`);
    assert.ok(findArtMesh(renderer.arenaRoot, id, 'Floor'), `${id}: floor art second pass`);
    assert.ok(findArtMesh(renderer.arenaRoot, id, 'Wall'), `${id}: wall art second pass`);
    for (const [geometry, count] of monitored) {
      assert.equal(count, 0, `${id}: arena art dispose leaves asset geometry alone`);
    }
  }

  renderer.dispose();
  assertEmptyCounts(renderer, 'all six after dispose');
  for (const [geometry, count] of monitored) {
    assert.ok(geometry, 'monitored geometry exists');
    assert.equal(count, 1, 'only cache disposal disposes asset geometry, once');
  }
});
