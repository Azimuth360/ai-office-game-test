import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as THREE from 'three';

import { getArena } from '../../../src/arenas/index.js';
import { V2_MANIFEST } from '../../../src/render/assets/manifest.js';
import { createAssetCache, parseGlb } from '../../../src/render/assets/index.js';
import { createBackdropArt } from '../../../src/render/backdrop-art.js';
import { createRenderer } from '../../../src/render/index.js';
import { createFakeGlFactory } from '../helpers/fake-gl.js';
import {
  countDrawCalls, countShadowDrawCalls, countTotalCalls,
} from '../helpers/draw-calls.js';
import {
  backdropPointBad, triangleCount, visibleMeshes, visibleWorldVertices,
} from '../boss/helpers.js';
import { loadRealAssets } from '../assets/helpers.js';

const V2_IDS = ['tidelock', 'cinderkettle', 'nullspire', 'wickwell', 'clockloft'];
const ALL_IDS = ['mossgear', ...V2_IDS];
const NAMES = {
  tidelock: 'Tidelock',
  cinderkettle: 'Cinderkettle',
  nullspire: 'Nullspire',
  wickwell: 'Wickwell',
  clockloft: 'Clockloft',
};
const TRIANGLES = {
  tidelock: 12254,
  cinderkettle: 9208,
  nullspire: 6092,
  wickwell: 14117,
  clockloft: 12634,
};
const PIVOTS = {
  tidelock: [0, 0.5, -17.35],
  cinderkettle: [0.3, 4.1, -16.35],
  nullspire: [0, 2.6, -19.45],
  wickwell: [3, 5, -17.55],
  clockloft: [0, 4.45, -18.35],
};
const MOTION = {
  tidelock: { kind: 'turn', rate: 0.25 },
  cinderkettle: { kind: 'swing', amplitude: 0.10, rate: 0.9 },
  nullspire: { kind: 'turn', rate: 0.15 },
  wickwell: { kind: 'swing', amplitude: 0.12, rate: 0.8 },
  clockloft: { kind: 'swing', amplitude: 0.16, rate: 1.1 },
};
const V1_CALLS = { wickwell: 4, clockloft: 5 };
const V1_NODE_NAMES = {
  wickwell: ['backdrop:wickwell:swingPivot', 'backdrop:wickwell:swing'],
  clockloft: [
    'backdrop:clockloft:pendulumPivot', 'backdrop:clockloft:pendulum',
    'backdrop:clockloft:gearLeft', 'backdrop:clockloft:gearRight',
    'backdrop:clockloft:belfry', 'backdrop:clockloft:skylight',
  ],
};
const CHECK_STEPS = new Set([0, 9, 18, 27, 36, 45, 54, 63, 72, 81, 90, 99]);
const V2_DIR = new URL('../../../assets/v2/', import.meta.url);
const TAU = Math.PI * 2;

/** Identity comparison that never prints objects on failure. */
function assertSame(actual, expected, message) {
  assert.ok(actual === expected, message);
}

/** Asserts two numbers are within a tolerance. */
function near(actual, expected, message, slack = 1e-6) {
  assert.ok(Math.abs(actual - expected) <= slack, `${message}: ${actual} vs ${expected}`);
}

/** Asserts tracker counts are all zero. */
function assertEmptyCounts(renderer, label) {
  const counts = renderer.tracker.counts();
  assert.equal(counts.geometries, 0, `${label}: geometries`);
  assert.equal(counts.materials, 0, `${label}: materials`);
  assert.equal(counts.textures, 0, `${label}: textures`);
}

/** Builds a manifest holding only the named backdrop assets. */
function backdropManifest(ids) {
  const wanted = new Set(ids.map((id) => `${id}.backdrop`));
  return {
    version: 1,
    assets: V2_MANIFEST.assets.filter((entry) => wanted.has(entry.id)),
  };
}

/** Builds a manifest whose one backdrop entry points at a missing file. */
function missingFileManifest(id) {
  const assetId = `${id}.backdrop`;
  return {
    version: 1,
    assets: V2_MANIFEST.assets
      .filter((entry) => entry.id === assetId)
      .map((entry) => ({ ...entry, file: `missing-${id}-backdrop.web.glb` })),
  };
}

/** Node cannot decode WebP; supply the tiny placeholder texture the other tests use. */
function webpPlugin() {
  return {
    name: 'EXT_texture_webp',
    loadTexture: () => Promise.resolve(
      new THREE.DataTexture(new Uint8Array(4).fill(255), 1, 1),
    ),
  };
}

/** Creates a real-file cache that can hold its loads behind a gate. */
function createGatedCache(manifest, gate = null) {
  return createAssetCache({
    manifest,
    loadBytes: async (entry) => {
      if (gate) await gate;
      const data = readFileSync(new URL(entry.file, V2_DIR));
      return data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength);
    },
    parse: (bytes) => parseGlb(bytes, { plugins: [webpPlugin] }),
    warn: () => {},
  });
}

/** Wraps a real cache to present one altered asset view. */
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

/** Wraps a scene traversal while skipping any node matching the predicate. */
function assetsWithoutNode(cache, assetId, predicate) {
  return viewAssets(cache, assetId, (asset) => {
    if (!asset.scene) return asset;
    return {
      ...asset,
      scene: {
        traverse(callback) {
          asset.scene.traverse((node) => {
            if (predicate(node)) return;
            callback(node);
          });
        },
      },
    };
  });
}

/** Returns an asset view whose one mesh has lost its geometry or material. */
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

/** Collects plain asset data: node identities and named mesh source nodes. */
function readAssetParts(cache, id) {
  const asset = cache.get(`${id}.backdrop`);
  const scene = asset?.scene ?? null;
  assert.ok(scene, `${id}: latched backdrop scene`);
  const nodes = new Set();
  const meshes = new Map();
  scene.traverse((node) => {
    if (!node) return;
    nodes.add(node);
    if (node.isMesh === true && typeof node.name === 'string') meshes.set(node.name, node);
  });
  return { nodes, meshes };
}

/** All backdrop roots (V1 or V2) currently in a scene. */
function backdropRoots(scene) {
  const roots = [];
  scene.traverse((node) => {
    if (node?.userData?.type === 'backdrop') roots.push(node);
  });
  return roots;
}

/** Plain snapshot of a backdrop's visible effects, never holding scene objects. */
function captureBackdropView(renderer) {
  const counts = renderer.tracker.counts();
  const root = renderer.backdropRoot;
  const roots = backdropRoots(renderer.scene);
  return {
    rootNames: roots.map((node) => String(node.name)).sort(),
    rootPresent: root !== null && root !== undefined,
    rootName: root ? String(root.name) : '',
    rootArt: root ? String(root.userData?.art ?? '') : '',
    rootView: root ? String(root.userData?.view ?? '') : '',
    calls: root ? countTotalCalls(root) : 0,
    meshes: root ? visibleMeshes(root).length : 0,
    children: root ? root.children.map((node) => String(node.name)).sort() : [],
    geometries: counts.geometries,
    materials: counts.materials,
    textures: counts.textures,
  };
}

/** Compares two plain backdrop snapshots field by field. */
function assertSameView(actual, expected, label) {
  assert.deepEqual(actual.rootNames, expected.rootNames, `${label}: scene backdrop roots`);
  assert.equal(actual.rootPresent, expected.rootPresent, `${label}: backdrop root presence`);
  assert.equal(actual.rootName, expected.rootName, `${label}: backdrop root name`);
  assert.equal(actual.rootArt, expected.rootArt, `${label}: backdrop is V1`);
  assert.equal(actual.rootView, expected.rootView, `${label}: backdrop view tag`);
  assert.equal(actual.calls, expected.calls, `${label}: backdrop calls`);
  assert.equal(actual.meshes, expected.meshes, `${label}: backdrop mesh count`);
  assert.deepEqual(actual.children, expected.children, `${label}: backdrop children`);
  assert.equal(actual.geometries, expected.geometries, `${label}: tracked geometries`);
  assert.equal(actual.materials, expected.materials, `${label}: tracked materials`);
  assert.equal(actual.textures, expected.textures, `${label}: tracked textures`);
}

/** Expected pivot angle for an arena at time t seconds. */
function expectedAngle(id, seconds) {
  const motion = MOTION[id];
  if (motion.kind === 'turn') {
    const angle = (seconds * motion.rate) % TAU;
    return angle < 0 ? angle + TAU : angle;
  }
  return motion.amplitude * Math.sin(motion.rate * seconds);
}

/**
 * Flat plain-number snapshot of every transform and static world matrix under
 * a backdrop, ignoring only the pivot's own rotation.z and moving world matrix.
 */
function rigidSnapshot(root, pivot, move) {
  root.updateMatrixWorld(true);
  const out = [];
  const visit = (node) => {
    const isPivot = node === pivot;
    const isMove = node === move;
    out.push(String(node.name));
    out.push(node.position.x, node.position.y, node.position.z);
    out.push(node.rotation.x, node.rotation.y, isPivot ? 0 : node.rotation.z);
    out.push(node.scale.x, node.scale.y, node.scale.z);
    if (!isPivot && !isMove) {
      const elements = node.matrixWorld.elements;
      for (let i = 0; i < 16; i += 1) out.push(elements[i]);
    }
    for (const child of node.children) visit(child);
  };
  visit(root);
  return out;
}

/** Attaches dispose listeners to an arena's asset geometries and materials. */
function monitorAssetDisposals(cache, ids) {
  const seen = new Set();
  const entries = [];
  const monitor = (object, label) => {
    if (!object || seen.has(object)) return;
    seen.add(object);
    const entry = { label, count: 0 };
    if (typeof object.addEventListener === 'function') {
      object.addEventListener('dispose', () => { entry.count += 1; });
    }
    entries.push(entry);
  };
  for (const id of ids) {
    const asset = cache.get(`${id}.backdrop`);
    assert.ok(asset && asset.scene, `${id}: latched asset for monitoring`);
    asset.scene.traverse((node) => {
      if (!node || node.isMesh !== true) return;
      monitor(node.geometry, `${id} geometry`);
      const materials = Array.isArray(node.material) ? node.material : [node.material];
      for (const material of materials) monitor(material, `${id} material`);
    });
  }
  return entries;
}

test('the five arenas show a V2 backdrop with shared asset resources, 4 calls and no shadows', async () => {
  for (const id of V2_IDS) {
    const arena = getArena(id);
    const cache = await loadRealAssets(backdropManifest([id]));
    cache.latch();
    const renderer = createRenderer({
      glFactory: createFakeGlFactory().factory, assets: cache,
    });
    renderer.loadArena(arena);

    const root = renderer.backdropRoot;
    assert.ok(root, `${id}: V2 backdrop root`);
    assert.equal(root.name, `backdrop:${id}`, `${id}: root name`);
    assert.equal(root.userData.type, 'backdrop', `${id}: root type`);
    assert.equal(root.userData.arenaId, id, `${id}: root arena id`);
    assert.equal(root.userData.art, 'v2', `${id}: root art version`);
    assert.equal(root.userData.view, 'backdrop', `${id}: root view tag`);
    assertSame(root.parent, renderer.scene, `${id}: root is in the scene`);

    const roots = backdropRoots(renderer.scene);
    assert.equal(roots.length, 1, `${id}: exactly one backdrop root`);
    assertSame(roots[0], root, `${id}: scene backdrop root is the renderer backdrop`);

    const parts = readAssetParts(cache, id);
    const suffix = {
      far: `SM_${NAMES[id]}_Backdrop_Far`,
      left: `SM_${NAMES[id]}_Backdrop_Left`,
      right: `SM_${NAMES[id]}_Backdrop_Right`,
      move: `SM_${NAMES[id]}_Backdrop_Move`,
    };
    const pivot = root.getObjectByName(`backdrop:${id}:pivot`);
    assert.ok(pivot && pivot.isGroup === true, `${id}: pivot group`);
    near(pivot.position.x, PIVOTS[id][0], `${id}: pivot x`, 1e-3);
    near(pivot.position.y, PIVOTS[id][1], `${id}: pivot y`, 1e-3);
    near(pivot.position.z, PIVOTS[id][2], `${id}: pivot z`, 1e-3);

    const visible = visibleMeshes(root);
    const expectedMeshCount = id === 'clockloft' ? 5 : 4;
    assert.equal(visible.length, expectedMeshCount, `${id}: backdrop mesh count`);
    const expectedNames = ['far', 'left', 'move', 'right']
      .map((part) => `backdrop:${id}:${part}`);
    if (id === 'clockloft') expectedNames.push('backdrop:clockloft:shafts');
    assert.deepEqual(
      visible.map((mesh) => String(mesh.name)).sort(),
      expectedNames.sort(),
      `${id}: backdrop mesh names`,
    );
    for (const part of ['far', 'left', 'right', 'move']) {
      const mesh = root.getObjectByName(`backdrop:${id}:${part}`);
      const source = parts.meshes.get(suffix[part]);
      assert.ok(mesh && mesh.isMesh === true, `${id}: ${part} mesh`);
      assert.ok(source && source.isMesh === true, `${id}: source ${part} mesh`);
      assert.ok(mesh !== source, `${id}: ${part} is a new wrapper mesh`);
      assertSame(mesh.geometry, source.geometry, `${id}: ${part} geometry is the asset's`);
      assertSame(mesh.material, source.material, `${id}: ${part} material is the asset's`);
      assert.equal(mesh.castShadow, false, `${id}: ${part} casts no shadow`);
      assert.equal(mesh.receiveShadow, false, `${id}: ${part} receives no shadow`);
    }
    assertSame(root.getObjectByName(`backdrop:${id}:move`).parent, pivot,
      `${id}: moving mesh hangs under the pivot`);
    for (const part of ['far', 'left', 'right']) {
      assertSame(root.getObjectByName(`backdrop:${id}:${part}`).parent, root,
        `${id}: ${part} mesh hangs under the root`);
    }

    let leaked = 0;
    renderer.scene.traverse((node) => {
      if (parts.nodes.has(node)) leaked += 1;
    });
    assert.equal(leaked, 0, `${id}: cache nodes never enter the scene`);

    const expectedCalls = id === 'clockloft' ? 5 : 4;
    assert.equal(countDrawCalls(root), expectedCalls, `${id}: draw calls`);
    assert.equal(countShadowDrawCalls(root), 0, `${id}: no shadow calls`);
    assert.equal(countTotalCalls(root), expectedCalls, `${id}: total calls`);
    assert.equal(triangleCount(visible), TRIANGLES[id], `${id}: triangle count`);
    assert.ok(triangleCount(visible) <= 25000, `${id}: at most 25,000 triangles`);

    assertSame(renderer.backdrop.root, root, `${id}: backdrop owns its root`);
    const v2Roots = backdropRoots(renderer.scene).filter((node) => node.userData.art !== 'v2');
    assert.equal(v2Roots.length, 0, `${id}: V1 backdrop is not in the scene`);
    for (const name of V1_NODE_NAMES[id] ?? []) {
      assertSame(renderer.scene.getObjectByName(name), undefined,
        `${id}: V1 node ${name} is absent`);
    }

    const disposals = monitorAssetDisposals(cache, [id]);
    assert.ok(disposals.length > 0, `${id}: monitored asset resources`);
    renderer.backdrop.update(100);
    renderer.backdrop.dispose();
    renderer.backdrop.dispose();
    assertSame(root.parent, null, `${id}: wrapper dispose removes the root`);
    const pivotAngle = pivot.rotation.z;
    renderer.backdrop.update(100);
    assert.equal(pivot.rotation.z, pivotAngle, `${id}: update after dispose does nothing`);
    for (const entry of disposals) {
      assert.equal(entry.count, 0, `${id}: wrapper dispose left ${entry.label} alone`);
    }
    renderer.dispose();
    assertEmptyCounts(renderer, `${id} after dispose`);
    for (const entry of disposals) {
      assert.equal(entry.count, 1, `${id}: cache dispose released ${entry.label} once`);
    }
  }
});

test('100 updates only turn or swing the pivot by the formula and stay outside the arena', async () => {
  for (const id of V2_IDS) {
    const arena = getArena(id);
    const cache = await loadRealAssets(backdropManifest([id]));
    cache.latch();
    const renderer = createRenderer({
      glFactory: createFakeGlFactory().factory, assets: cache,
    });
    renderer.loadArena(arena);
    const root = renderer.backdropRoot;
    assert.ok(root, `${id}: backdrop root`);
    const pivot = root.getObjectByName(`backdrop:${id}:pivot`);
    const move = root.getObjectByName(`backdrop:${id}:move`);
    assert.ok(pivot && move, `${id}: pivot and moving mesh`);
    const baseline = rigidSnapshot(root, pivot, move);
    let firstBad = null;
    let checked = 0;

    for (let step = 0; step < 100; step += 1) {
      renderer.backdrop.update(100);
      const seconds = (step + 1) * 0.1;
      const angle = expectedAngle(id, seconds);
      near(pivot.rotation.z, angle, `${id} step ${step} pivot angle`, 1e-9);
      if (MOTION[id].kind === 'turn') {
        assert.ok(pivot.rotation.z >= 0 && pivot.rotation.z < TAU,
          `${id} step ${step} angle stays below 2 pi`);
      } else {
        assert.ok(Math.abs(pivot.rotation.z) <= MOTION[id].amplitude + 1e-12,
          `${id} step ${step} swing stays within its amplitude`);
      }
      assert.deepEqual(rigidSnapshot(root, pivot, move), baseline,
        `${id} step ${step} changed more than the pivot z angle`);

      if (CHECK_STEPS.has(step)) {
        checked += 1;
        if (firstBad === null) {
          for (const point of visibleWorldVertices(root)) {
            if (backdropPointBad(point, arena)) {
              firstBad = {
                step,
                x: point.x,
                y: point.y,
                z: point.z,
              };
              break;
            }
          }
        }
      }
    }
    assert.equal(checked, 12, `${id}: checked twelve steps`);
    assert.ok(firstBad === null, `${id} placed a bad world vertex at step ${firstBad?.step}: `
      + `${firstBad?.x}, ${firstBad?.y}, ${firstBad?.z}`);

    renderer.dispose();
    assertEmptyCounts(renderer, `${id} after dispose`);
  }
});

test('broken steps, huge steps and reduced motion follow the backdrop clock contract', async () => {
  for (const id of V2_IDS) {
    const arena = getArena(id);
    const cache = await loadRealAssets(backdropManifest([id]));
    cache.latch();
    const renderer = createRenderer({
      glFactory: createFakeGlFactory().factory, assets: cache,
    });
    renderer.loadArena(arena);

    // Reduced motion switched in play through the renderer.
    const main = renderer.backdrop;
    const mainRoot = renderer.backdropRoot;
    assert.ok(main && mainRoot, `${id}: main backdrop`);
    const mainPivot = mainRoot.getObjectByName(`backdrop:${id}:pivot`);
    const mainMove = mainRoot.getObjectByName(`backdrop:${id}:move`);
    main.update(100);
    near(mainPivot.rotation.z, expectedAngle(id, 0.1), `${id}: first normal step`, 1e-9);
    const mainBaseline = rigidSnapshot(mainRoot, mainPivot, mainMove);
    renderer.setReducedMotion(true);
    assert.equal(mainPivot.rotation.z, 0, `${id}: reduced motion zeroes the angle at once`);
    for (let i = 0; i < 3; i += 1) {
      main.update(100);
      assert.equal(mainPivot.rotation.z, 0, `${id}: reduced motion holds angle at zero`);
      assert.deepEqual(rigidSnapshot(mainRoot, mainPivot, mainMove), mainBaseline,
        `${id}: reduced motion holds everything else still`);
    }
    renderer.setReducedMotion(false);
    main.update(100);
    near(mainPivot.rotation.z, expectedAngle(id, 0.5),
      `${id}: leaving reduced motion continues the clock without a jump`, 1e-9);

    // Reduced motion from the start, then switched off.
    const still = createBackdropArt({ arena, assets: cache, reducedMotion: true });
    assert.ok(still && still.root, `${id}: reduced-at-start backdrop`);
    const stillPivot = still.root.getObjectByName(`backdrop:${id}:pivot`);
    const stillMove = still.root.getObjectByName(`backdrop:${id}:move`);
    still.update(100);
    const stillBaseline = rigidSnapshot(still.root, stillPivot, stillMove);
    for (const dt of [100, NaN, -50, 1000, Infinity, -Infinity, undefined]) {
      still.update(dt);
      assert.equal(stillPivot.rotation.z, 0, `${id}: reduced-start angle stays zero after ${String(dt)}`);
      assert.deepEqual(rigidSnapshot(still.root, stillPivot, stillMove), stillBaseline,
        `${id}: reduced-start static transforms stay still after ${String(dt)}`);
    }
    still.setReducedMotion(false);
    still.update(100);
    // One initial 100 ms step, one more 100 ms step, and the 1000 ms step clamped to 100 ms.
    near(stillPivot.rotation.z, expectedAngle(id, 0.4),
      `${id}: reduced-start clock keeps its time while still`, 1e-9);
    still.dispose();
    still.dispose();

    // Broken and below-zero dt values count as zero.
    const broken = createBackdropArt({ arena, assets: cache });
    assert.ok(broken && broken.root, `${id}: broken-step backdrop`);
    const brokenPivot = broken.root.getObjectByName(`backdrop:${id}:pivot`);
    const brokenMove = broken.root.getObjectByName(`backdrop:${id}:move`);
    const brokenBaseline = rigidSnapshot(broken.root, brokenPivot, brokenMove);
    for (const dt of [NaN, -50, -Infinity, Infinity, undefined, 'broken']) {
      broken.update(dt);
      assert.equal(brokenPivot.rotation.z, 0, `${id}: ${String(dt)} counts as zero time`);
      assert.deepEqual(rigidSnapshot(broken.root, brokenPivot, brokenMove), brokenBaseline,
        `${id}: ${String(dt)} leaves transforms unchanged`);
    }
    broken.dispose();
    broken.dispose();

    // A huge finite step clamps to 100 ms.
    const huge = createBackdropArt({ arena, assets: cache });
    const hundred = createBackdropArt({ arena, assets: cache });
    assert.ok(huge && huge.root && hundred && hundred.root, `${id}: clamp backdrops`);
    huge.update(1e9);
    hundred.update(100);
    const hugePivot = huge.root.getObjectByName(`backdrop:${id}:pivot`);
    const hundredPivot = hundred.root.getObjectByName(`backdrop:${id}:pivot`);
    near(hugePivot.rotation.z, expectedAngle(id, 0.1), `${id}: huge step clamps to 100 ms`, 1e-9);
    near(hugePivot.rotation.z, hundredPivot.rotation.z, `${id}: huge step matches 100 ms`, 1e-12);
    huge.dispose();
    hundred.dispose();

    renderer.dispose();
    assertEmptyCounts(renderer, `${id} after dispose`);
  }
});

test('missing backdrop assets fall back to V1 per arena and Mossgear has none', async () => {
  const baselines = new Map();
  for (const id of ALL_IDS) {
    const renderer = createRenderer({ glFactory: createFakeGlFactory().factory });
    renderer.loadArena(getArena(id));
    const baseline = captureBackdropView(renderer);
    baselines.set(id, baseline);
    const expectedCalls = V1_CALLS[id] ?? 0;
    assert.equal(baseline.calls, expectedCalls, `${id}: assets-null calls`);
    if (expectedCalls === 0) {
      assert.equal(baseline.rootPresent, false, `${id}: assets-null has no backdrop`);
    } else {
      assert.equal(baseline.rootPresent, true, `${id}: assets-null shows V1`);
      assert.equal(baseline.rootArt, '', `${id}: assets-null backdrop is V1`);
    }
    renderer.dispose();
    assertEmptyCounts(renderer, `${id} baseline after dispose`);
  }

  for (const id of V2_IDS) {
    const arena = getArena(id);
    const expected = baselines.get(id);
    const assetId = `${id}.backdrop`;
    const suffix = `SM_${NAMES[id]}_Backdrop_`;
    const cases = [];

    cases.push({ label: `${id} assets null`, cache: null, assets: null });

    const missingFile = await loadRealAssets(missingFileManifest(id));
    cases.push({ label: `${id} file missing`, cache: missingFile, assets: missingFile });

    const nullScene = await loadRealAssets(backdropManifest([id]));
    cases.push({
      label: `${id} scene null`,
      cache: nullScene,
      assets: viewAssets(nullScene, assetId, (asset) => ({
        id: asset.id, scene: null, animations: asset.animations,
      })),
    });

    const missingMesh = await loadRealAssets(backdropManifest([id]));
    const assets = assetsWithoutNode(
      missingMesh, assetId, (node) => node?.isMesh === true && node.name === `${suffix}Move`,
    );
    missingMesh.latch();

    // Also exercise every other missing-part branch directly against the
    // same real latched cache before any renderer can dispose it.
    const control = createBackdropArt({ arena, assets: missingMesh });
    assert.ok(control && control.root, `${id}: control V2 backdrop before missing checks`);
    control.dispose();
    for (const part of ['Far', 'Left', 'Right', 'Move']) {
      const meshName = `${suffix}${part}`;
      assertSame(
        createBackdropArt({
          arena,
          assets: assetsWithoutNode(
            missingMesh, assetId,
            (node) => node?.isMesh === true && node.name === meshName,
          ),
        }),
        null,
        `${id}: missing ${part} mesh returns null`,
      );
      for (const key of ['geometry', 'material']) {
        assertSame(
          createBackdropArt({
            arena,
            assets: assetsMissingPart(missingMesh, assetId, meshName, key),
          }),
          null,
          `${id}: ${part} without ${key} returns null`,
        );
      }
    }
    const noPivot = assetsWithoutNode(
      missingMesh, assetId, (node) => node?.name === 'pivot_move',
    );
    assertSame(createBackdropArt({ arena, assets: noPivot }), null,
      `${id}: missing pivot returns null`);
    cases.push({ label: `${id} move mesh missing`, cache: missingMesh, assets });

    for (const entry of cases) {
      const renderer = createRenderer({
        glFactory: createFakeGlFactory().factory, assets: entry.assets,
      });
      renderer.loadArena(arena);
      assertSameView(captureBackdropView(renderer), expected, entry.label);
      if (V1_CALLS[id]) {
        assert.equal(renderer.backdropRoot.userData.art, undefined,
          `${entry.label}: V1 backdrop is used`);
        for (const name of V1_NODE_NAMES[id]) {
          assert.ok(renderer.scene.getObjectByName(name), `${entry.label}: V1 node ${name}`);
        }
      } else {
        assertSame(renderer.backdropRoot, null, `${entry.label}: no backdrop root`);
      }
      renderer.dispose();
      assertEmptyCounts(renderer, `${entry.label} after dispose`);
    }

    for (const entry of cases) {
      if (entry.cache) entry.cache.dispose();
    }
  }

  const mossgearCache = await loadRealAssets(backdropManifest(V2_IDS));
  mossgearCache.latch();
  const mossgearRenderer = createRenderer({
    glFactory: createFakeGlFactory().factory, assets: mossgearCache,
  });
  mossgearRenderer.loadArena(getArena('mossgear'));
  assertSameView(captureBackdropView(mossgearRenderer), baselines.get('mossgear'),
    'mossgear with latched backdrops');
  assertSame(mossgearRenderer.backdropRoot, null, 'mossgear has no backdrop root');
  assertSame(mossgearRenderer.scene.getObjectByName('backdrop:mossgear'), undefined,
    'mossgear has no backdrop node');
  mossgearRenderer.dispose();
  assertEmptyCounts(mossgearRenderer, 'mossgear after dispose');
  mossgearCache.dispose();
});

test('preload finishing during the first arena leaves V1 there and V2 after the next loadArena', async () => {
  let releaseLoads;
  const gate = new Promise((resolve) => { releaseLoads = resolve; });
  const cache = createGatedCache(backdropManifest(['wickwell']), gate);
  const preload = cache.preload();
  const renderer = createRenderer({
    glFactory: createFakeGlFactory().factory, assets: cache,
  });

  renderer.loadArena(getArena('wickwell'));
  const first = renderer.backdropRoot;
  assert.ok(first, 'first arena has a backdrop root');
  assert.equal(first.name, 'backdrop:wickwell', 'first arena backdrop name');
  assert.equal(first.userData.art, undefined, 'first arena still uses V1');
  assert.equal(countTotalCalls(first), 4, 'first arena V1 calls');
  assert.ok(renderer.scene.getObjectByName('backdrop:wickwell:swingPivot'),
    'first arena shows the V1 swing pivot');

  releaseLoads();
  await preload;
  assert.equal(first.userData.art, undefined, 'still V1 before the next loadArena');

  renderer.loadArena(getArena('wickwell'));
  const second = renderer.backdropRoot;
  assert.ok(second, 'second arena has a backdrop root');
  assert.equal(second.userData.art, 'v2', 'second arena uses V2');
  assert.equal(second.userData.view, 'backdrop', 'second arena backdrop view tag');
  assert.equal(visibleMeshes(second).length, 4, 'second arena has four V2 meshes');
  assert.ok(second.getObjectByName('backdrop:wickwell:pivot'), 'second arena V2 pivot');
  assertSame(renderer.scene.getObjectByName('backdrop:wickwell:swingPivot'), undefined,
    'second arena no longer has the V1 swing pivot');

  renderer.dispose();
  assertEmptyCounts(renderer, 'latched renderer after dispose');
});

test('the six arenas load three times with one backdrop root, steady counts and clean disposal', async () => {
  const cache = await loadRealAssets(backdropManifest(V2_IDS));
  cache.latch();
  const renderer = createRenderer({
    glFactory: createFakeGlFactory().factory, assets: cache,
  });
  const disposals = monitorAssetDisposals(cache, V2_IDS);
  assert.ok(disposals.length > 0, 'monitored backdrop resources');

  const firstCounts = new Map();
  for (let pass = 0; pass < 3; pass += 1) {
    for (const id of ALL_IDS) {
      const label = `${id} pass ${pass + 1}`;
      renderer.loadArena(getArena(id));
      const roots = backdropRoots(renderer.scene);
      if (V2_IDS.includes(id)) {
        assert.equal(roots.length, 1, `${label}: one backdrop root`);
        assert.equal(roots[0].name, `backdrop:${id}`, `${label}: current backdrop root`);
        assert.equal(roots[0].userData.art, 'v2', `${label}: backdrop is V2`);
        assertSame(renderer.backdropRoot, roots[0], `${label}: renderer backdrop root`);
      } else {
        assert.equal(roots.length, 0, `${label}: mossgear has no backdrop root`);
        assertSame(renderer.backdropRoot, null, `${label}: mossgear backdrop root is null`);
      }

      const counts = renderer.tracker.counts();
      if (pass === 0) {
        firstCounts.set(id, {
          geometries: counts.geometries,
          materials: counts.materials,
          textures: counts.textures,
        });
      } else {
        const first = firstCounts.get(id);
        assert.equal(counts.geometries, first.geometries, `${label}: geometries`);
        assert.equal(counts.materials, first.materials, `${label}: materials`);
        assert.equal(counts.textures, first.textures, `${label}: textures`);
      }
      for (const entry of disposals) {
        assert.equal(entry.count, 0, `${label}: ${entry.label} not disposed by the renderer`);
      }
    }
  }

  renderer.dispose();
  assertEmptyCounts(renderer, 'six arenas after dispose');
  for (const entry of disposals) {
    assert.equal(entry.count, 1, `cache dispose released ${entry.label} once`);
  }
});

test('reduced motion set before a load reaches the new V2 backdrop through the renderer', async () => {
  const cache = await loadRealAssets(backdropManifest(['wickwell', 'tidelock']));
  cache.latch();
  const renderer = createRenderer({
    glFactory: createFakeGlFactory().factory, assets: cache, reducedMotion: true,
  });
  const angleAfterFrames = () => {
    for (let i = 0; i < 3; i += 1) renderer.render({ dtMs: 100 });
    return renderer.backdropRoot.getObjectByName(`${renderer.backdropRoot.name}:pivot`).rotation.z;
  };
  renderer.loadArena(getArena('wickwell'));
  assert.equal(renderer.backdropRoot.userData.art, 'v2', 'wickwell backdrop is V2');
  assert.equal(angleAfterFrames(), 0, 'reduced at creation: wickwell is still');
  renderer.setReducedMotion(false);
  renderer.loadArena(getArena('tidelock'));
  near(angleAfterFrames(), expectedAngle('tidelock', 0.3), 'full motion: tidelock turns', 1e-9);
  renderer.setReducedMotion(true);
  renderer.loadArena(getArena('wickwell'));
  assert.equal(angleAfterFrames(), 0, 'reduced before the next load: wickwell is still');
  renderer.dispose();
  assertEmptyCounts(renderer, 'reduced renderer after dispose');
});

test('turning backdrops wrap below 2 pi after a full turn', async () => {
  const cache = await loadRealAssets(backdropManifest(['tidelock', 'nullspire']));
  cache.latch();
  for (const id of ['tidelock', 'nullspire']) {
    const art = createBackdropArt({ arena: getArena(id), assets: cache });
    const pivot = art.root.getObjectByName(`backdrop:${id}:pivot`);
    const steps = Math.ceil((TAU / MOTION[id].rate) * 10) + 20;
    let wraps = 0;
    let last = 0;
    for (let step = 1; step <= steps; step += 1) {
      art.update(100);
      const angle = pivot.rotation.z;
      assert.ok(angle >= 0 && angle < TAU, `${id} step ${step}: angle ${angle} is below 2 pi`);
      if (angle < last) wraps += 1;
      last = angle;
    }
    assert.equal(wraps, 1, `${id}: wrapped once`);
    near(last, expectedAngle(id, steps * 0.1), `${id}: angle after the wrap`, 1e-9);
    art.dispose();
  }
  cache.dispose();
});

test('backdrop changes and disposal leave the cache textures alone', async () => {
  const cache = await loadRealAssets(backdropManifest(V2_IDS));
  cache.latch();
  const textures = new Set();
  let disposed = 0;
  for (const id of V2_IDS) {
    cache.get(`${id}.backdrop`).scene.traverse((node) => {
      if (node.isMesh !== true) return;
      for (const value of Object.values(node.material)) {
        if (value?.isTexture === true) textures.add(value);
      }
    });
  }
  assert.ok(textures.size >= V2_IDS.length, 'found the backdrop textures');
  for (const texture of textures) texture.addEventListener('dispose', () => { disposed += 1; });
  for (const id of V2_IDS) {
    const art = createBackdropArt({ arena: getArena(id), assets: cache });
    art.update(100);
    art.dispose();
    assert.equal(disposed, 0, `${id}: no cache texture was disposed`);
  }
  cache.dispose();
});
