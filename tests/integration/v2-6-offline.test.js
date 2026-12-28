// V2-6c release checks: Version 2 plays every arena with its files already
// loaded and without any network access.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import * as THREE from 'three';

import {
  V2_MANIFEST, createAssetCache, createBrowserAssets, meshOf, parseGlb,
} from '../../src/render/assets/index.js';
import { createRenderer } from '../../src/render/index.js';
import { ARENA_SURFACES } from '../../src/render/arena-art.js';
import { listArenas, getArena } from '../../src/arenas/index.js';
import { createSlots, createMatchRules } from '../../src/contracts/types.js';
import { createBattleHarness, TICK_MS } from './j2-helpers.js';
import { loadRealAssets } from '../render/assets/helpers.js';
import { createFakeGlFactory } from '../render/helpers/fake-gl.js';
import { countTotalCalls } from '../render/helpers/draw-calls.js';

const ZERO_COUNTS = Object.freeze({ geometries: 0, materials: 0, textures: 0 });
const WALK_FRAMES = 400;
const CALL_LIMIT = 250;
const CALL_SAMPLE_STEP = 20;
const V2_BACKDROP_IDS = Object.freeze([
  'tidelock', 'cinderkettle', 'nullspire', 'wickwell', 'clockloft',
]);
const FIRST_MANIFEST = Object.freeze({
  version: 1,
  assets: V2_MANIFEST.assets.slice(0, 10),
});

/** Identity comparison that never prints objects on failure. @param {*} a @param {*} b @param {string} message */
function assertSame(a, b, message) {
  assert.ok(a === b, message);
}

/**
 * Asserts a renderer's tracker released every geometry, material and texture.
 * @param {object} renderer real renderer
 * @param {string} label failure context
 * @returns {void}
 */
function assertEmptyTracker(renderer, label) {
  const counts = renderer.tracker.counts();
  assert.equal(counts.geometries, ZERO_COUNTS.geometries, `${label}: geometries`);
  assert.equal(counts.materials, ZERO_COUNTS.materials, `${label}: materials`);
  assert.equal(counts.textures, ZERO_COUNTS.textures, `${label}: textures`);
}

/**
 * Finds one V2 surface instanced mesh under an arena root.
 * @param {object} root arena root node
 * @param {string} id arena id
 * @param {string} suffix Floor or Wall
 * @returns {object|null} instanced mesh or null
 */
function findArtMesh(root, id, suffix) {
  let found = null;
  root.traverse((node) => {
    if (found) return;
    if (node.isInstancedMesh && node.userData?.type === 'arenaArt'
      && node.userData.part === `${id}${suffix}`) found = node;
  });
  return found;
}

/**
 * Counts V2 arena-art meshes under a root.
 * @param {object} root node to inspect
 * @returns {number} count of arena-art instanced meshes
 */
function countArtMeshes(root) {
  let count = 0;
  root.traverse((node) => {
    if (node.isInstancedMesh && node.userData?.type === 'arenaArt') count += 1;
  });
  return count;
}

/**
 * Finds a visible skinned mesh drawn with a Version 2 character material.
 * @param {object} scene renderer scene
 * @returns {boolean} true when at least one V2 character is visible
 */
function hasVisibleV2Character(scene) {
  let found = false;
  const visit = (node, parentVisible) => {
    if (!node || found) return;
    const visible = parentVisible && node.visible !== false;
    if (!visible) return;
    if (node.isSkinnedMesh === true) {
      const material = Array.isArray(node.material) ? node.material[0] : node.material;
      if (material && typeof material.name === 'string' && material.name.endsWith('V2')) {
        found = true;
        return;
      }
    }
    for (const child of node.children ?? []) visit(child, visible);
  };
  visit(scene, true);
  return found;
}

/**
 * Finds a visible Kilnmaw mesh carrying the V2 asset geometry and boss material.
 * @param {object} renderer real renderer with the full asset cache
 * @returns {boolean} true when the Kilnmaw asset is drawn
 */
function hasVisibleKilnmawAsset(renderer) {
  const sourceGeometries = [
    meshOf(renderer.assets, 'kilnmaw', 'SM_Kilnmaw_S1_Body'),
    meshOf(renderer.assets, 'kilnmaw', 'SM_Kilnmaw_S2_Body'),
    meshOf(renderer.assets, 'kilnmaw', 'SM_Kilnmaw_S3_Body'),
  ].filter(Boolean).map((mesh) => mesh.geometry);
  let found = false;
  const visit = (node, parentVisible) => {
    if (!node || found) return;
    const visible = parentVisible && node.visible !== false;
    if (!visible) return;
    if (node.isMesh === true && !Array.isArray(node.material)
      && node.material?.name === 'boss:kilnmaw:v2'
      && sourceGeometries.some((geometry) => geometry === node.geometry)) {
      found = true;
      return;
    }
    for (const child of node.children ?? []) visit(child, visible);
  };
  visit(renderer.scene, true);
  return found;
}

/**
 * Reads the texture objects referenced by a material.
 * @param {object} material THREE material
 * @returns {object[]} textures in property order
 */
function materialTextures(material) {
  const textures = [];
  for (const value of Object.values(material)) {
    if (value && value.isTexture === true) textures.push(value);
    else if (Array.isArray(value)) {
      for (const item of value) {
        if (item && item.isTexture === true) textures.push(item);
      }
    }
  }
  return textures;
}

/**
 * Captures geometry, material and texture identities of one mesh.
 * @param {object} mesh mesh node
 * @returns {{ geometry: object, materials: object[], textures: object[] }} snapshot
 */
function meshLook(mesh) {
  const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
  const textures = [];
  for (const material of materials) {
    if (material) textures.push(...materialTextures(material));
  }
  return { geometry: mesh.geometry, materials, textures };
}

/**
 * Captures the floor, wall and backdrop identities of an arena visit.
 * @param {object} renderer real renderer
 * @param {string} id arena id
 * @returns {object} identity snapshot
 */
function captureArenaLook(renderer, id) {
  const floor = findArtMesh(renderer.arenaRoot, id, 'Floor');
  const wall = findArtMesh(renderer.arenaRoot, id, 'Wall');
  const backdropRoot = renderer.backdropRoot;
  const backdropMeshes = [];
  if (backdropRoot) {
    backdropRoot.traverse((node) => {
      if (node.isMesh === true) backdropMeshes.push(meshLook(node));
    });
  }
  return {
    floor: meshLook(floor),
    wall: meshLook(wall),
    backdropRoot,
    backdropMeshes,
  };
}

/**
 * Asserts two mesh looks share the same geometry, materials and textures.
 * @param {object} actual later visit snapshot
 * @param {object} expected first visit snapshot
 * @param {string} label failure context
 * @returns {void}
 */
function assertSameLook(actual, expected, label) {
  assertSame(actual.geometry, expected.geometry, `${label}: geometry`);
  assert.equal(actual.materials.length, expected.materials.length, `${label}: material count`);
  for (let index = 0; index < expected.materials.length; index += 1) {
    assertSame(actual.materials[index], expected.materials[index], `${label}: material ${index}`);
  }
  assert.equal(actual.textures.length, expected.textures.length, `${label}: texture count`);
  for (let index = 0; index < expected.textures.length; index += 1) {
    assertSame(actual.textures[index], expected.textures[index], `${label}: texture ${index}`);
  }
}

/**
 * Serves real Version 2 file bytes to a fake fetch response.
 * @param {URL} url file URL below assets/v2/
 * @returns {Promise<object>} response-like object
 */
async function serveRealFile(url) {
  const data = readFileSync(url);
  const bytes = data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength);
  return { ok: true, status: 200, arrayBuffer: async () => bytes.slice(0) };
}

/**
 * Preloads the real files through a fetch, so a later request by the cache is seen as well.
 * As in loadRealAssets, a 1 x 1 texture stands in for WebP, which Node cannot decode.
 * @param {(url: URL) => Promise<object>} fetchFile fetch-like function
 * @returns {Promise<object>} a preloaded asset cache
 */
async function loadAssetsThrough(fetchFile) {
  const webp = () => ({
    name: 'EXT_texture_webp',
    loadTexture: async () => new THREE.DataTexture(new Uint8Array(4).fill(255), 1, 1),
  });
  const cache = createAssetCache({
    manifest: V2_MANIFEST,
    loadBytes: async (entry) => (
      await fetchFile(new URL(`../../assets/v2/${entry.file}`, import.meta.url))
    ).arrayBuffer(),
    parse: (bytes) => parseGlb(bytes, { plugins: [webp] }),
    warn: () => {},
  });
  await cache.preload();
  return cache;
}

/**
 * Builds a battle config with four hard bots in one arena.
 * @param {string} arenaId arena id
 * @param {number} seed match seed
 * @returns {object} valid MatchConfig
 */
function hardBotConfig(arenaId, seed) {
  return {
    mode: 'battle',
    teamMode: 'ffa',
    arenaId,
    seed,
    slots: createSlots(['bot', 'bot', 'bot', 'bot'], 'hard'),
    roundsToWin: 3,
    campaignId: null,
    stage: 0,
    rules: createMatchRules({ chaos: 0, startHearts: 3, roundTicks: 7200 }),
  };
}

/**
 * Builds the demo-4 campaign config with four hard bots.
 * @param {number} seed match seed
 * @returns {object} valid MatchConfig
 */
function demo4Config(seed) {
  return {
    mode: 'campaign',
    teamMode: 'coop',
    arenaId: 'cinderkettle',
    seed,
    slots: createSlots(['bot', 'bot', 'bot', 'bot'], 'hard'),
    roundsToWin: 1,
    campaignId: 'demolition-rush',
    stage: 3,
    rules: createMatchRules(),
  };
}

test('createBrowserAssets requests each of the 27 files once below assets/v2/', async () => {
  const manifest = V2_MANIFEST;
  assert.equal(manifest.assets.length, 27, 'shipped manifest has 27 files');
  const requests = [];
  const cache = createBrowserAssets({
    manifest,
    fetch: async (url, options) => {
      requests.push({ url, options });
      return serveRealFile(url);
    },
    warn: () => {},
  });
  await cache.preload();
  assert.equal(requests.length, manifest.assets.length, 'one fetch per manifest file');
  const counts = new Map();
  for (const request of requests) {
    assert.ok(request.url instanceof URL, 'fetch receives a URL');
    assert.ok(request.url.pathname.endsWith('/assets/v2/') === false
      && /\/assets\/v2\/[^/]+\.glb$/.test(request.url.pathname), 'path is below assets/v2/');
    const entry = manifest.assets.find(
      (candidate) => request.url.pathname.endsWith(`/assets/v2/${candidate.file}`),
    );
    assert.ok(entry, `fetch address matches a manifest file: ${request.url.pathname}`);
    counts.set(entry.file, (counts.get(entry.file) ?? 0) + 1);
  }
  for (const entry of manifest.assets) {
    assert.equal(counts.get(entry.file), 1, `${entry.file} requested exactly once`);
  }
  assert.equal(counts.size, manifest.assets.length, 'all manifest files requested');
  await cache.preload();
  assert.equal(requests.length, manifest.assets.length, 'second preload asks nothing more');
  cache.dispose();
});

test('a network loss after 10 files still resolves preload and the first 10 assets load every arena', async () => {
  let fetchCalls = 0;
  const cache = createBrowserAssets({
    fetch: async (url) => {
      fetchCalls += 1;
      if (fetchCalls > 10) throw new Error('network lost');
      return serveRealFile(url);
    },
    warn: () => {},
  });
  const status = await cache.preload();
  assert.ok(status.state !== 'ready', `preload status is ${status.state}, not ready`);
  assert.ok(status.failed.length > 0, 'failed assets were recorded');
  assert.equal(fetchCalls, V2_MANIFEST.assets.length, 'every file was attempted once');
  cache.dispose();

  const assets = await loadRealAssets(FIRST_MANIFEST);
  assert.equal(assets.status().state, 'ready', 'first 10 entries preload ready');
  assert.equal(assets.status().loaded, 10, 'first 10 entries loaded');
  assert.equal(assets.status().failed.length, 0, 'first 10 entries have no failure');
  const renderer = createRenderer({
    glFactory: createFakeGlFactory().factory,
    assets,
  });
  for (const id of listArenas()) {
    renderer.loadArena(getArena(id));
    assert.equal(renderer.arena.id, id, `${id} loaded`);
    const art = renderer.arenaRoot.userData.arenaArt;
    if (id === 'mossgear') {
      assert.ok(art !== null && art !== undefined, 'mossgear has arenaArt');
      assert.ok(findArtMesh(renderer.arenaRoot, id, 'Floor'), 'mossgear floor is V2');
      assert.ok(findArtMesh(renderer.arenaRoot, id, 'Wall'), 'mossgear wall is V2');
    } else {
      assert.ok(art === null || art === undefined, `${id} has no arenaArt`);
      assert.equal(countArtMeshes(renderer.arenaRoot), 0, `${id} keeps V1 surfaces`);
      assert.ok(!renderer.backdropRoot || renderer.backdropRoot.userData?.art !== 'v2',
        `${id} keeps its V1 backdrop`);
    }
  }
  renderer.dispose();
  assertEmptyTracker(renderer, 'partial-assets renderer after dispose');
});

test('V2 plays every arena and demo-4 offline with the same loaded art objects', async () => {
  const network = { calls: 0, cut: false };
  const countedFetch = async (url) => {
    network.calls += 1;
    if (network.cut) throw new Error('network is cut');
    return serveRealFile(url);
  };
  const assets = await loadAssetsThrough(countedFetch);
  assert.equal(network.calls, V2_MANIFEST.assets.length, 'every file came through the network');
  const renderer = createRenderer({
    glFactory: createFakeGlFactory().factory,
    assets,
  });
  renderer.resize(1280, 720, 1);

  const arenaIds = [...listArenas()];
  const firstArenaId = arenaIds[0];
  assert.equal(firstArenaId, 'mossgear', 'first finished arena');
  const cases = arenaIds.map((id, index) => ({
    label: `arena ${id}`,
    arenaId: id,
    config: hardBotConfig(id, (0x51a7c0de + index) >>> 0),
  }));
  cases.push({
    label: 'demo-4',
    arenaId: 'cinderkettle',
    config: demo4Config(0x51a7c0de),
  });
  cases.push({
    label: `first arena again ${firstArenaId}`,
    arenaId: firstArenaId,
    config: hardBotConfig(firstArenaId, 0x51a7c0de),
  });

  const app = createBattleHarness({ devices: ['pad:0'], renderer });
  const originalFetch = globalThis.fetch;
  network.calls = 0;
  network.cut = true;
  globalThis.fetch = countedFetch;
  try {
    let firstLook = null;
    for (const entry of cases) {
      app.ui.showScreen('hud');
      app.battle.handleCommand({ type: 'start', config: entry.config });
      let maxCalls = 0;
      for (let frameIndex = 0; frameIndex < WALK_FRAMES; frameIndex += 1) {
        app.battle.advance(TICK_MS);
        if (frameIndex % CALL_SAMPLE_STEP === 0) {
          const calls = countTotalCalls(renderer.scene);
          if (calls > maxCalls) maxCalls = calls;
        }
      }
      assert.ok(maxCalls <= CALL_LIMIT, `${entry.label}: ${maxCalls} draw calls over ${CALL_LIMIT}`);
      const match = app.battle.getMatch();
      assert.ok(match, `${entry.label}: match exists`);
      assert.ok(match.getState().tick > 0, `${entry.label}: tick moved on`);
      assert.equal(renderer.arena.id, entry.arenaId, `${entry.label}: renderer arena id`);
      assert.ok(findArtMesh(renderer.arenaRoot, entry.arenaId, 'Floor'),
        `${entry.label}: floor is V2`);
      assert.ok(findArtMesh(renderer.arenaRoot, entry.arenaId, 'Wall'),
        `${entry.label}: wall is V2`);
      const floorSpec = ARENA_SURFACES[entry.arenaId]?.floor;
      assert.equal(
        findArtMesh(renderer.arenaRoot, entry.arenaId, 'Floor').userData.asset,
        floorSpec.asset,
        `${entry.label}: floor uses its arena asset`,
      );
      if (V2_BACKDROP_IDS.includes(entry.arenaId)) {
        assert.ok(renderer.backdropRoot, `${entry.label}: backdrop root exists`);
        assert.equal(renderer.backdropRoot.userData?.art, 'v2',
          `${entry.label}: backdrop is V2`);
      } else {
        assertSame(renderer.backdropRoot, null, `${entry.label}: arena has no backdrop`);
      }
      assert.ok(hasVisibleV2Character(renderer.scene),
        `${entry.label}: a character is drawn with an asset`);
      if (entry.label === 'demo-4') {
        assert.ok(match.getState().boss, 'demo-4: boss exists');
        assert.ok(hasVisibleKilnmawAsset(renderer), 'demo-4: Kilnmaw asset is drawn');
      }
      const assetStatus = renderer.assets.status();
      assert.equal(assetStatus.failed.length, 0, `${entry.label}: no asset failed`);
      assert.equal(assetStatus.state, 'ready', `${entry.label}: assets ready`);
      assert.equal(network.calls, 0, `${entry.label}: no network calls`);
      if (entry.label === `arena ${firstArenaId}`) {
        firstLook = captureArenaLook(renderer, firstArenaId);
      }
      if (entry.label === `first arena again ${firstArenaId}`) {
        const secondLook = captureArenaLook(renderer, firstArenaId);
        assertSame(secondLook.backdropRoot, firstLook.backdropRoot,
          'first arena backdrop root identity');
        assert.equal(secondLook.backdropMeshes.length, firstLook.backdropMeshes.length,
          'first arena backdrop mesh count');
        for (let index = 0; index < firstLook.backdropMeshes.length; index += 1) {
          assertSameLook(secondLook.backdropMeshes[index], firstLook.backdropMeshes[index],
            `first arena backdrop mesh ${index}`);
        }
        assertSameLook(secondLook.floor, firstLook.floor, 'first arena floor');
        assertSameLook(secondLook.wall, firstLook.wall, 'first arena wall');
      }
      app.battle.handleCommand({ type: 'quit' });
      assert.equal(app.battle.getMatch(), null, `${entry.label}: quit put the match away`);
    }
    // The walk never awaits, so a request that was only queued would start after it.
    await new Promise((resolve) => { setImmediate(resolve); });
    assert.equal(network.calls, 0, 'no queued network call after the walk');
  } finally {
    globalThis.fetch = originalFetch;
  }
  app.battle.dispose();
  renderer.dispose();
  assertEmptyTracker(renderer, 'offline walk renderer after dispose');
});
