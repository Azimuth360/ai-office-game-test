import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as THREE from 'three';

import { getArena } from '../../../src/arenas/index.js';
import {
  V2_MANIFEST, createAssetCache, meshOf, parseGlb,
} from '../../../src/render/assets/index.js';
import { createRenderer } from '../../../src/render/index.js';
import { createFakeGlFactory } from '../helpers/fake-gl.js';
import { countTotalCalls } from '../helpers/draw-calls.js';
import { loadRealAssets, makeEntry, makeManifest } from '../assets/helpers.js';

const ARENA_IDS = Object.freeze([
  'mossgear', 'tidelock', 'cinderkettle', 'nullspire', 'wickwell', 'clockloft',
]);
const BOSS_IDS = Object.freeze(['overwick', 'grandwick', 'kilnmaw']);
const V2_DIR = new URL('../../../assets/v2/', import.meta.url);
const BUDGET_BYTES = 260046848;

/** Identity assertion that never prints a scene, mesh, material or texture. */
function assertSame(actual, expected, message) {
  assert.ok(actual === expected, message);
}

/** Asserts all renderer tracker counts are zero. */
function assertEmptyCounts(renderer, label) {
  const counts = renderer.tracker.counts();
  assert.equal(counts.geometries, 0, `${label}: geometries`);
  assert.equal(counts.materials, 0, `${label}: materials`);
  assert.equal(counts.textures, 0, `${label}: textures`);
}

/** Yields once to let cache workers finish their promises. */
function tick() {
  return new Promise((resolve) => setImmediate(resolve));
}

/** A deferred promise for holding one fake asset load open. */
function makeDeferred() {
  let resolve;
  const promise = new Promise((res) => { resolve = res; });
  return { promise, resolve };
}

/** Node cannot decode WebP, so tests supply the usual tiny DataTexture. */
function webpPlugin() {
  return {
    name: 'EXT_texture_webp',
    loadTexture: () => Promise.resolve(
      new THREE.DataTexture(new Uint8Array(4).fill(255), 1, 1),
    ),
  };
}

/**
 * Attaches 'dispose' listeners to every texture under the named latched assets.
 * Returns plain records holding labels and numbers only, never texture objects.
 */
function monitorTextures(cache, manifestAssets) {
  const seen = new Set();
  const records = [];
  for (const entry of manifestAssets) {
    const asset = cache.get(entry.id);
    if (!asset?.scene || typeof asset.scene.traverse !== 'function') continue;
    asset.scene.traverse((node) => {
      if (!node || !node.material) return;
      const materials = Array.isArray(node.material) ? node.material : [node.material];
      for (const material of materials) {
        if (!material) continue;
        for (const value of Object.values(material)) {
          const textures = value?.isTexture
            ? [value]
            : Array.isArray(value) ? value.filter((item) => item?.isTexture) : [];
          for (const texture of textures) {
            if (seen.has(texture)) continue;
            seen.add(texture);
            const record = {
              label: `${entry.id} texture ${records.length}`,
              group: entry.group,
              boss: BOSS_IDS.includes(entry.id),
              count: 0,
            };
            if (typeof texture.addEventListener === 'function') {
              texture.addEventListener('dispose', () => { record.count += 1; });
            }
            records.push(record);
          }
        }
      }
    });
  }
  return records;
}

/**
 * Attaches 'dispose' listeners to every mesh geometry and material in the
 * named latched assets. Returns plain records holding labels and numbers only.
 */
function monitorGeometryAndMaterials(cache, manifestAssets) {
  const seen = new Set();
  const records = [];
  const add = (object, label) => {
    if (!object || seen.has(object)) return;
    seen.add(object);
    const record = { label: `${label} ${records.length}`, count: 0 };
    if (typeof object.addEventListener === 'function') {
      object.addEventListener('dispose', () => { record.count += 1; });
    }
    records.push(record);
  };
  for (const entry of manifestAssets) {
    const asset = cache.get(entry.id);
    if (!asset?.scene || typeof asset.scene.traverse !== 'function') continue;
    asset.scene.traverse((node) => {
      if (!node || node.isMesh !== true) return;
      add(node.geometry, `${entry.id} geometry`);
      const materials = Array.isArray(node.material) ? node.material : [node.material];
      for (const material of materials) add(material, `${entry.id} material`);
    });
  }
  return records;
}

/** Plain numeric snapshot of dispose event counts. */
function snapshotCounts(records) {
  return records.map((record) => record.count);
}

/** Asserts no record gained an event since the snapshot. */
function assertNoEvents(records, before, label) {
  for (let index = 0; index < records.length; index += 1) {
    assert.equal(records[index].count, before[index], `${label}: ${records[index].label}`);
  }
}

/**
 * Asserts each transition released the other arenas and bosses once and kept
 * the new arena and core non-boss assets. A null new id keeps only core.
 */
function assertTransition(records, before, newId, label) {
  for (let index = 0; index < records.length; index += 1) {
    const record = records[index];
    const delta = record.count - before[index];
    const newArena = record.group === newId;
    const keptCore = record.group === 'core' && !record.boss;
    const expected = newArena || keptCore ? 0 : 1;
    assert.equal(delta, expected, `${label}: ${record.label} dispose events`);
  }
}

/** Collects unique material textures under one latched asset for identity checks. */
function texturesOfAsset(cache, id) {
  const asset = cache.get(id);
  const found = [];
  if (!asset?.scene || typeof asset.scene.traverse !== 'function') return found;
  const seen = new Set();
  asset.scene.traverse((node) => {
    if (!node || !node.material) return;
    const materials = Array.isArray(node.material) ? node.material : [node.material];
    for (const material of materials) {
      if (!material) continue;
      for (const value of Object.values(material)) {
        const textures = value?.isTexture
          ? [value]
          : Array.isArray(value) ? value.filter((item) => item?.isTexture) : [];
        for (const texture of textures) {
          if (!texture || seen.has(texture)) continue;
          seen.add(texture);
          found.push(texture);
        }
      }
    }
  });
  return found;
}

/** Finds a V2 surface mesh by its rendered name under the arena root. */
function findArenaPart(renderer, name) {
  let found = null;
  renderer.arenaRoot?.traverse((node) => {
    if (!found && node?.name === name) found = node;
  });
  return found;
}

/** Finds the destruction view's heavy pillar batch. */
function findPillarBatch(renderer) {
  const destruction = renderer.views.find((view) => view.root?.name === 'destruction');
  let found = null;
  destruction?.root?.traverse((node) => {
    if (!found && node?.isBatchedMesh === true
      && node.name === 'destructible:batch:destructibleHeavySolid') found = node;
  });
  return found;
}

/** Finds one named wrapper mesh under the current backdrop root. */
function findBackdropPart(renderer, name) {
  let found = null;
  renderer.backdropRoot?.traverse((node) => {
    if (!found && node?.isMesh === true && node.name === name) found = node;
  });
  return found;
}

/** Builds a cache whose loadBytes returns tagged buffers for fake scenes. */
async function makeFakeCache(entries, scenes, pending = null) {
  const tagged = (id, bytes) => {
    const buffer = new ArrayBuffer(bytes);
    buffer.assetId = id;
    return buffer;
  };
  const cache = createAssetCache({
    manifest: makeManifest(entries),
    loadBytes: (entry) => {
      if (pending && pending[entry.id]) return pending[entry.id];
      return Promise.resolve(tagged(entry.id, entry.bytes));
    },
    parse: (bytes) => ({
      scene: scenes[bytes.assetId] ?? null,
      animations: [],
    }),
    warn: () => {},
  });
  return { cache, tagged };
}

/** Builds a fake scene whose nodes expose the given material values. */
function fakeScene(materialList) {
  return {
    traverse(callback) {
      for (const material of materialList) callback({ material });
    },
  };
}

/** Builds a fake texture whose dispose and image close calls are counted. */
function fakeTexture(counts, key, options = {}) {
  return {
    isTexture: true,
    image: {
      close() {
        counts.closed[key] = (counts.closed[key] ?? 0) + 1;
      },
    },
    dispose() {
      counts.disposed[key] = (counts.disposed[key] ?? 0) + 1;
      if (options.throwFirst) {
        options.throwFirst = false;
        throw new Error(`fake texture ${key} failed to dispose`);
      }
    },
  };
}

/** Counts one key in a plain counter object. */
function countOf(counter, key) {
  return counter[key] ?? 0;
}

test('walking six arenas and back frees the other arenas and bosses once per change', async () => {
  const cache = await loadRealAssets();
  cache.latch();
  const { factory } = createFakeGlFactory();
  const renderer = createRenderer({ glFactory: factory, assets: cache });
  const records = monitorTextures(cache, V2_MANIFEST.assets);
  assert.ok(records.length > 0, 'monitored real asset textures');

  const firstId = ARENA_IDS[0];
  let before = snapshotCounts(records);
  renderer.loadArena(getArena(firstId));
  assertNoEvents(records, before, `first arena ${firstId}`);

  for (let repeat = 2; repeat <= 3; repeat += 1) {
    before = snapshotCounts(records);
    renderer.loadArena(getArena(firstId));
    assertNoEvents(records, before, `${firstId} repeat ${repeat}`);
  }

  for (const nextId of [...ARENA_IDS.slice(1), firstId]) {
    before = snapshotCounts(records);
    renderer.loadArena(getArena(nextId));
    assertTransition(records, before, nextId, `change to ${nextId}`);
  }

  renderer.dispose();
  assertEmptyCounts(renderer, 'walk after dispose');
});

test('arena, null, another arena frees the arenas and bosses once at null only', async () => {
  const cache = await loadRealAssets();
  cache.latch();
  const renderer = createRenderer({
    glFactory: createFakeGlFactory().factory, assets: cache,
  });
  const records = monitorTextures(cache, V2_MANIFEST.assets);
  assert.ok(records.length > 0, 'monitored real asset textures');

  let before = snapshotCounts(records);
  renderer.loadArena(getArena(ARENA_IDS[0]));
  assertNoEvents(records, before, 'first arena');

  before = snapshotCounts(records);
  renderer.loadArena(null);
  assertTransition(records, before, null, 'arena to null');

  before = snapshotCounts(records);
  renderer.loadArena(getArena(ARENA_IDS[1]));
  assertNoEvents(records, before, 'null to next arena');

  for (const record of records) {
    const keptCore = record.group === 'core' && !record.boss;
    assert.equal(
      record.count,
      keptCore ? 0 : 1,
      `${record.label} total events over arena, null, arena`,
    );
  }
  renderer.dispose();
});

test('re-entry restores V2 parts with the same cached geometry, texture and image offline', async () => {
  let offline = false;
  let loadCalls = 0;
  const warnings = [];
  const cache = createAssetCache({
    manifest: V2_MANIFEST,
    loadBytes: async (entry) => {
      loadCalls += 1;
      if (offline) throw new Error('offline');
      const data = readFileSync(new URL(entry.file, V2_DIR));
      return data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength);
    },
    parse: (bytes) => parseGlb(bytes, { plugins: [webpPlugin] }),
    warn: (message) => { warnings.push(message); },
  });
  await cache.preload();
  cache.latch();
  assert.equal(loadCalls, V2_MANIFEST.assets.length, 'preload reads every file once');
  offline = true;

  const renderer = createRenderer({
    glFactory: createFakeGlFactory().factory, assets: cache,
  });
  const id = 'tidelock';
  const floorSource = meshOf(cache, 'tidelock.kit', 'SM_Tidelock_Floor');
  const wallSource = meshOf(cache, 'tidelock.kit', 'SM_Tidelock_Wall');
  const pillarSource = meshOf(cache, 'tidelock.kit', 'SM_Tidelock_Pillar');
  const backdropSource = meshOf(cache, 'tidelock.backdrop', 'SM_Tidelock_Backdrop_Far');
  assert.ok(floorSource && wallSource && pillarSource && backdropSource, 'cached V2 parts');

  const textures = [
    ...texturesOfAsset(cache, 'tidelock.kit'),
    ...texturesOfAsset(cache, 'tidelock.backdrop'),
  ];
  assert.ok(textures.length > 0, 'monitored cached textures');
  const images = textures.map((texture) => texture.image);
  const versions = textures.map((texture) => texture.version);
  const closeCounts = new Array(images.length).fill(0);
  for (let index = 0; index < images.length; index += 1) {
    const image = images[index];
    if (image && typeof image === 'object' && Object.isExtensible(image)) {
      image.close = () => { closeCounts[index] += 1; };
    }
  }
  const totalCloses = () => closeCounts.reduce((sum, value) => sum + value, 0);

  renderer.loadArena(getArena(id));
  let floor = findArenaPart(renderer, `${id}Floor`);
  let wall = findArenaPart(renderer, `${id}Wall`);
  let pillarBatch = findPillarBatch(renderer);
  let backdropFar = findBackdropPart(renderer, `backdrop:${id}:far`);
  assert.ok(floor && wall && pillarBatch && backdropFar, 'V2 parts render on first entry');
  assert.equal(floor.userData?.type, 'arenaArt', 'floor is V2');
  assert.equal(wall.userData?.type, 'arenaArt', 'wall is V2');
  assertSame(pillarBatch.material, pillarSource.material, 'pillar uses the kit material');
  assert.equal(renderer.backdropRoot?.userData?.art, 'v2', 'backdrop is V2');
  assertSame(floor.geometry, floorSource.geometry, 'floor shares kit geometry');
  assertSame(wall.geometry, wallSource.geometry, 'wall shares kit geometry');
  assertSame(backdropFar.geometry, backdropSource.geometry, 'backdrop shares asset geometry');
  const firstFloorGeometry = floor.geometry;
  const firstWallGeometry = wall.geometry;
  const firstBackdropGeometry = backdropFar.geometry;
  const firstPillarMaterial = pillarBatch.material;

  renderer.loadArena(getArena('mossgear'));
  assert.equal(totalCloses(), 0, 'leaving never closes cached images');
  assert.equal(loadCalls, V2_MANIFEST.assets.length, 'leaving reads no asset bytes');
  for (let index = 0; index < textures.length; index += 1) {
    assertSame(textures[index].image, images[index], `image stays after leaving ${index}`);
  }
  assertSame(meshOf(cache, 'tidelock.kit', 'SM_Tidelock_Floor').geometry,
    floorSource.geometry, 'cached floor geometry stays after leaving');
  assertSame(meshOf(cache, 'tidelock.kit', 'SM_Tidelock_Pillar').geometry,
    pillarSource.geometry, 'cached pillar geometry stays after leaving');

  renderer.loadArena(getArena(id));
  floor = findArenaPart(renderer, `${id}Floor`);
  wall = findArenaPart(renderer, `${id}Wall`);
  pillarBatch = findPillarBatch(renderer);
  backdropFar = findBackdropPart(renderer, `backdrop:${id}:far`);
  assert.ok(floor && wall && pillarBatch && backdropFar, 'V2 parts render on re-entry');
  assert.equal(floor.userData?.type, 'arenaArt', 're-entry floor is V2');
  assert.equal(wall.userData?.type, 'arenaArt', 're-entry wall is V2');
  assertSame(pillarBatch.material, pillarSource.material, 're-entry pillar uses kit material');
  assert.equal(pillarBatch.material.name, pillarSource.material.name, 're-entry pillar is not V1');
  assert.equal(renderer.backdropRoot?.userData?.art, 'v2', 're-entry backdrop is V2');
  assertSame(floor.geometry, firstFloorGeometry, 'floor keeps the same geometry object');
  assertSame(wall.geometry, firstWallGeometry, 'wall keeps the same geometry object');
  assertSame(backdropFar.geometry, firstBackdropGeometry, 'backdrop keeps the same geometry object');
  assertSame(pillarBatch.material, firstPillarMaterial, 'pillar keeps the same material object');
  assertSame(meshOf(cache, 'tidelock.kit', 'SM_Tidelock_Floor').geometry,
    floorSource.geometry, 'cached floor geometry is unchanged');
  assertSame(meshOf(cache, 'tidelock.kit', 'SM_Tidelock_Wall').geometry,
    wallSource.geometry, 'cached wall geometry is unchanged');
  assertSame(meshOf(cache, 'tidelock.kit', 'SM_Tidelock_Pillar').geometry,
    pillarSource.geometry, 'cached pillar geometry is unchanged');
  assertSame(meshOf(cache, 'tidelock.backdrop', 'SM_Tidelock_Backdrop_Far').geometry,
    backdropSource.geometry, 'cached backdrop geometry is unchanged');

  const afterTextures = [
    ...texturesOfAsset(cache, 'tidelock.kit'),
    ...texturesOfAsset(cache, 'tidelock.backdrop'),
  ];
  assert.equal(afterTextures.length, textures.length, 'same texture count after re-entry');
  for (let index = 0; index < textures.length; index += 1) {
    assertSame(afterTextures[index], textures[index], `texture object stays ${index}`);
    assertSame(afterTextures[index].image, images[index], `image stays after re-entry ${index}`);
    assert.equal(afterTextures[index].version, versions[index], `image version stays ${index}`);
  }
  assert.equal(totalCloses(), 0, 're-entry never closes cached images');
  assert.equal(loadCalls, V2_MANIFEST.assets.length, 're-entry reads no asset bytes');
  assert.equal(warnings.length, 0, 'offline re-entry warns about nothing');
  assert.equal(cache.status().loaded, V2_MANIFEST.assets.length, 'every asset stays loaded');
  assert.equal(cache.status().latched, V2_MANIFEST.assets.length, 'every asset stays latched');

  renderer.dispose();
  assertEmptyCounts(renderer, 're-entry after dispose');
});

test('fake cache unloadTextures frees dropped textures and never closes images', async () => {
  const counts = { disposed: {}, closed: {} };
  const shared = fakeTexture(counts, 'shared');
  const keepOnly = fakeTexture(counts, 'keepOnly');
  const keepArray = fakeTexture(counts, 'keepArray');
  const dropOnly = fakeTexture(counts, 'dropOnly');
  const dropArray = fakeTexture(counts, 'dropArray');
  const dropSecond = fakeTexture(counts, 'dropSecond');
  const scenes = {
    'keep.asset': fakeScene([{
      map: shared, normalMap: keepOnly, extras: [shared, keepArray],
    }]),
    'drop.asset': fakeScene([[
      { map: shared, roughnessMap: dropOnly, extras: [dropArray, shared] },
      { emissiveMap: dropSecond },
    ]]),
  };
  const entries = [
    makeEntry({ id: 'keep.asset', group: 'arenaA' }),
    makeEntry({ id: 'drop.asset', group: 'arenaB' }),
  ];
  const { cache } = await makeFakeCache(entries, scenes);
  await cache.preload();
  cache.latch();
  const keptBefore = cache.get('keep.asset');
  assert.ok(keptBefore, 'kept asset is latched');

  const keepCalls = [];
  const freed = cache.unloadTextures((entry) => {
    keepCalls.push(entry.id);
    return entry.id === 'keep.asset';
  });
  assert.equal(freed, 3, 'three dropped-only textures freed');
  assert.deepEqual(keepCalls.slice().sort(), ['drop.asset', 'keep.asset']);
  assert.equal(countOf(counts.disposed, 'shared'), 0, 'shared texture not freed');
  assert.equal(countOf(counts.disposed, 'keepOnly'), 0, 'kept material texture not freed');
  assert.equal(countOf(counts.disposed, 'keepArray'), 0, 'kept array texture not freed');
  assert.equal(countOf(counts.disposed, 'dropOnly'), 1, 'dropped material texture freed once');
  assert.equal(countOf(counts.disposed, 'dropArray'), 1, 'dropped array texture freed once');
  assert.equal(countOf(counts.disposed, 'dropSecond'), 1, 'second material texture freed once');
  for (const key of Object.keys(counts.closed)) {
    assert.equal(counts.closed[key], 0, `${key} image not closed by unloadTextures`);
  }
  assert.ok(cache.get('keep.asset') === keptBefore, 'get returns the same latched asset');
  assert.equal(cache.status().state, 'ready', 'status state unchanged');
  assert.equal(cache.status().loaded, 2, 'status loaded unchanged');
  assert.equal(cache.status().latched, 2, 'status latched unchanged');
  cache.latch();
  assert.equal(cache.status().latched, 2, 'latch stays unchanged');

  cache.dispose();
  for (const key of ['shared', 'keepOnly', 'keepArray', 'dropOnly', 'dropArray', 'dropSecond']) {
    assert.equal(counts.closed[key], 1, `${key} image closed once by dispose`);
  }
  const beforeAfterDispose = { ...counts.disposed };
  let keepAfterDispose = 0;
  assert.equal(
    cache.unloadTextures(() => { keepAfterDispose += 1; return false; }),
    0,
    'unloadTextures after dispose returns zero',
  );
  assert.equal(keepAfterDispose, 0, 'unloadTextures after dispose does not call keep');
  for (const key of Object.keys(beforeAfterDispose)) {
    assert.equal(counts.disposed[key], beforeAfterDispose[key], `${key} untouched after dispose`);
  }
});

test('fake unloadTextures skips unlatched assets, bad scenes, bad keep and throwing textures', async () => {
  const counts = { disposed: {}, closed: {} };
  const aTexture = fakeTexture(counts, 'aTexture');
  const pendingTexture = fakeTexture(counts, 'pendingTexture');
  const deferred = makeDeferred();
  const scenes = {
    'a.asset': fakeScene([{ map: aTexture }]),
    'pending.asset': fakeScene([{ map: pendingTexture }]),
  };
  const entries = [
    makeEntry({ id: 'a.asset', group: 'core' }),
    makeEntry({ id: 'pending.asset', group: 'arenaA', bytes: 2 }),
  ];
  const { cache, tagged } = await makeFakeCache(entries, scenes, {
    'pending.asset': deferred.promise,
  });
  const preload = cache.preload();
  for (let tries = 0; tries < 20 && cache.status().loaded < 1; tries += 1) await tick();
  assert.equal(cache.status().loaded, 1, 'first asset finished');
  cache.latch();
  deferred.resolve(tagged('pending.asset', 2));
  await preload;
  assert.equal(cache.status().loaded, 2, 'second asset finished later');

  assert.equal(cache.unloadTextures(null), 0, 'null keep returns zero');
  assert.equal(cache.unloadTextures(), 0, 'missing keep returns zero');
  assert.equal(cache.unloadTextures({}), 0, 'object keep returns zero');
  assert.equal(countOf(counts.disposed, 'aTexture'), 0, 'invalid keep frees nothing');

  const freed = cache.unloadTextures(() => false);
  assert.equal(freed, 1, 'only the latched asset texture is freed');
  assert.equal(countOf(counts.disposed, 'aTexture'), 1, 'latched texture freed');
  assert.equal(countOf(counts.disposed, 'pendingTexture'), 0, 'unlatched texture left alone');
  assert.ok(cache.get('pending.asset') === null, 'unlatched asset stays hidden');
  cache.dispose();
  assert.equal(countOf(counts.closed, 'aTexture'), 1, 'latched image closed once');
  assert.equal(countOf(counts.closed, 'pendingTexture'), 1, 'unlatched image closed once');

  const badCounts = { disposed: {}, closed: {} };
  const thrown = fakeTexture(badCounts, 'thrown', { throwFirst: true });
  const good = fakeTexture(badCounts, 'good');
  const skipped = fakeTexture(badCounts, 'skipped');
  const badScenes = {
    'thrown.asset': fakeScene([{ map: thrown }]),
    'good.asset': fakeScene([{ map: good }]),
    'null.asset': null,
    'noTraverse.asset': { material: { map: skipped } },
  };
  const badEntries = [
    makeEntry({ id: 'thrown.asset' }),
    makeEntry({ id: 'good.asset' }),
    makeEntry({ id: 'null.asset' }),
    makeEntry({ id: 'noTraverse.asset' }),
  ];
  const bad = await makeFakeCache(badEntries, badScenes);
  await bad.cache.preload();
  bad.cache.latch();
  let badFreed = 0;
  assert.doesNotThrow(() => {
    badFreed = bad.cache.unloadTextures(() => false);
  }, 'throwing texture and skipped scenes do not throw');
  assert.equal(badFreed, 1, 'only the good texture counts as freed');
  assert.equal(countOf(badCounts.disposed, 'thrown'), 1, 'throwing texture was attempted once');
  assert.equal(countOf(badCounts.disposed, 'good'), 1, 'good texture freed after the throw');
  assert.equal(countOf(badCounts.disposed, 'skipped'), 0, 'scene without traverse is skipped');
  bad.cache.dispose();
  for (const key of ['thrown', 'good', 'skipped']) {
    assert.equal(countOf(badCounts.closed, key), 1, `${key} image closed once by dispose`);
  }
  const disposedAfter = { ...badCounts.disposed };
  assert.equal(bad.cache.unloadTextures(() => false), 0, 'after dispose returns zero');
  for (const key of Object.keys(disposedAfter)) {
    assert.equal(badCounts.disposed[key], disposedAfter[key], `${key} untouched after dispose`);
  }
});

test('one missing arena kit falls back to V1 and switches without throwing', async () => {
  const manifest = {
    version: 1,
    assets: V2_MANIFEST.assets.filter((entry) => entry.id !== 'tidelock.kit'),
  };
  const cache = await loadRealAssets(manifest);
  cache.latch();
  const renderer = createRenderer({
    glFactory: createFakeGlFactory().factory, assets: cache,
  });

  assert.doesNotThrow(() => renderer.loadArena(getArena('mossgear')));
  assert.doesNotThrow(() => renderer.loadArena(getArena('tidelock')));
  let artMeshes = 0;
  renderer.arenaRoot?.traverse((node) => {
    if (node?.userData?.type === 'arenaArt') artMeshes += 1;
  });
  assert.equal(artMeshes, 0, 'missing kit arena has no V2 surfaces');
  const pillarBatch = findPillarBatch(renderer);
  assert.ok(pillarBatch, 'fallback pillar batch exists');
  assert.equal(pillarBatch.material.name, 'destructibleHeavySolid', 'fallback pillar is V1');

  assert.doesNotThrow(() => renderer.loadArena(getArena('mossgear')));
  assert.doesNotThrow(() => renderer.loadArena(getArena('tidelock')));
  assert.doesNotThrow(() => renderer.loadArena(null));
  renderer.dispose();
  assertEmptyCounts(renderer, 'fallback after dispose');
});

test('assets null and a cache without unloadTextures keep the same calls and counts', async () => {
  const plain = createRenderer({ glFactory: createFakeGlFactory().factory });
  const empty = createAssetCache({
    manifest: makeManifest([]),
    loadBytes: () => { throw new Error('an empty manifest must not load'); },
    parse: () => { throw new Error('an empty manifest must not parse'); },
    warn: () => {},
  });
  await empty.preload();
  const noUnloadEmpty = {
    latch: () => empty.latch(),
    get: (id) => empty.get(id),
    status: () => empty.status(),
    dispose: () => empty.dispose(),
  };
  const cached = createRenderer({
    glFactory: createFakeGlFactory().factory, assets: noUnloadEmpty,
  });
  assert.ok(plain.assets === null, 'assets null stays null');
  assert.ok(cached.assets === noUnloadEmpty, 'cache wrapper is attached');
  assert.equal(typeof noUnloadEmpty.unloadTextures, 'undefined', 'wrapper has no unloadTextures');

  const firstCalls = new Map();
  for (let pass = 0; pass < 2; pass += 1) {
    for (const id of ARENA_IDS) {
      plain.loadArena(getArena(id));
      cached.loadArena(getArena(id));
      const plainCounts = plain.tracker.counts();
      const cachedCounts = cached.tracker.counts();
      assert.equal(cachedCounts.geometries, plainCounts.geometries, `${id}: geometries`);
      assert.equal(cachedCounts.materials, plainCounts.materials, `${id}: materials`);
      assert.equal(cachedCounts.textures, plainCounts.textures, `${id}: textures`);
      const plainCalls = countTotalCalls(plain.scene);
      const cachedCalls = countTotalCalls(cached.scene);
      assert.equal(cachedCalls, plainCalls, `${id}: draw calls match assets null`);
      if (pass === 0) firstCalls.set(id, plainCalls);
      else assert.equal(plainCalls, firstCalls.get(id), `${id}: second-round calls unchanged`);
    }
  }
  plain.dispose();
  cached.dispose();
  assertEmptyCounts(plain, 'assets null after dispose');
  assertEmptyCounts(cached, 'empty cache wrapper after dispose');

  const realCache = await loadRealAssets();
  realCache.latch();
  const noUnloadReal = {
    latch: () => realCache.latch(),
    get: (id) => realCache.get(id),
    status: () => realCache.status(),
    dispose: () => realCache.dispose(),
  };
  const realRenderer = createRenderer({
    glFactory: createFakeGlFactory().factory, assets: noUnloadReal,
  });
  assert.equal(typeof noUnloadReal.unloadTextures, 'undefined', 'real wrapper lacks the method');
  const firstCounts = new Map();
  for (let pass = 0; pass < 2; pass += 1) {
    for (const id of ARENA_IDS) {
      assert.doesNotThrow(() => realRenderer.loadArena(getArena(id)));
      const counts = realRenderer.tracker.counts();
      if (pass === 0) {
        firstCounts.set(id, {
          geometries: counts.geometries,
          materials: counts.materials,
          textures: counts.textures,
        });
      } else {
        const first = firstCounts.get(id);
        assert.equal(counts.geometries, first.geometries, `${id}: geometries second round`);
        assert.equal(counts.materials, first.materials, `${id}: materials second round`);
        assert.equal(counts.textures, first.textures, `${id}: textures second round`);
      }
    }
  }
  realRenderer.dispose();
  assertEmptyCounts(realRenderer, 'real cache without unloadTextures after dispose');
});

test('tracker counts repeat per arena and geometry/material events wait for cache dispose', async () => {
  const cache = await loadRealAssets();
  cache.latch();
  const renderer = createRenderer({
    glFactory: createFakeGlFactory().factory, assets: cache,
  });
  const monitor = monitorGeometryAndMaterials(cache, V2_MANIFEST.assets);
  assert.ok(monitor.length > 0, 'monitored real geometries and materials');
  const firstCounts = new Map();

  for (let pass = 0; pass < 2; pass += 1) {
    for (const id of ARENA_IDS) {
      renderer.loadArena(getArena(id));
      const counts = renderer.tracker.counts();
      if (pass === 0) {
        firstCounts.set(id, {
          geometries: counts.geometries,
          materials: counts.materials,
          textures: counts.textures,
        });
      } else {
        const first = firstCounts.get(id);
        assert.equal(counts.geometries, first.geometries, `${id}: geometries`);
        assert.equal(counts.materials, first.materials, `${id}: materials`);
        assert.equal(counts.textures, first.textures, `${id}: textures`);
      }
    }
  }
  for (const record of monitor) {
    assert.equal(record.count, 0, `${record.label}: no dispose before cache dispose`);
  }

  renderer.dispose();
  assertEmptyCounts(renderer, 'rounds after dispose');
  for (const record of monitor) {
    assert.equal(record.count, 1, `${record.label}: cache dispose released once`);
  }
});

test('every arena and boss pair stays inside the 260046848 byte budget', () => {
  const coreWithoutBosses = 142606336;
  const arenaBytes = {
    mossgear: 50331648,
    tidelock: 25165824,
    cinderkettle: 25165824,
    nullspire: 25165824,
    wickwell: 25165824,
    clockloft: 25165824,
  };
  const bossBytes = {
    overwick: 67108864,
    grandwick: 67108864,
    kilnmaw: 50331648,
  };
  assert.equal(
    coreWithoutBosses
      + Object.values(arenaBytes).reduce((sum, value) => sum + value, 0)
      + Object.values(bossBytes).reduce((sum, value) => sum + value, 0),
    503316480,
    'byte table sums to the old full budget',
  );
  let largest = 0;
  for (const arenaId of ARENA_IDS) {
    for (const bossId of BOSS_IDS) {
      const used = coreWithoutBosses + arenaBytes[arenaId] + bossBytes[bossId];
      assert.ok(
        used <= BUDGET_BYTES,
        `${arenaId} with ${bossId} needs ${used} bytes over ${BUDGET_BYTES}`,
      );
      if (used > largest) largest = used;
    }
  }
  assert.equal(largest, BUDGET_BYTES, 'largest arena and boss pair fits exactly');
});
