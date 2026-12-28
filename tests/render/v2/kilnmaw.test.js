// Card V2-3b: with ?art=v2 Kilnmaw draws Kilnmaw's .glb geometry and material
// on V1's own nodes, while every V1 pose, stage, warning, beam, fire and floor
// ring stays untouched.
import test from 'node:test';
import assert from 'node:assert/strict';

import { THEMES } from '../../../src/art/themes.js';
import { V2_MANIFEST } from '../../../src/render/assets/manifest.js';
import { createRenderer } from '../../../src/render/index.js';
import { createBossView } from '../../../src/render/views/boss.js';
import { readBoss } from '../../../src/render/views/boss-art.js';
import { createBot, createBossBrain } from '../../../src/ai/index.js';
import { createSim } from '../../../src/sim/index.js';
import { loadRealAssets } from '../assets/helpers.js';
import { bossState, frameFor, triangleCount, visibleMeshes } from '../boss/helpers.js';
import { countTotalCalls } from '../helpers/draw-calls.js';
import { createFakeGlFactory } from '../helpers/fake-gl.js';
import { makeArena, makeViewContext } from '../helpers/fixtures.js';
import { bossStageSetup, inspectScene } from '../perf/busiest-lib.js';

const CAP_PARTS = Object.freeze(['body', 'eyeOpen', 'eyeClosed', 'normalCap', 'hoverCap']);
const KILNMAW_PARTS = Object.freeze([
  'body', 'eyeOpen', 'eyeClosed', 'closedGrate', 'openDoors',
]);
const KILNMAW_WARNINGS = Object.freeze([
  'openGrate', 'beam', 'fire', 'floorRing',
]);
const PHASES = Object.freeze(['sleep', 'hunt', 'telegraph', 'attack', 'exposed', 'down']);
const ATTACKS = Object.freeze([null, 'slam', 'waxSpit', 'spin']);
const EMPTY_COUNTS = Object.freeze({ geometries: 0, materials: 0, textures: 0 });

/** Builds a standalone boss view with an optional asset cache on the scene. */
function makeViewHarness({ assets = null, reducedMotion = false, arena = makeArena() } = {}) {
  const context = makeViewContext({ reducedMotion });
  if (assets) context.scene.userData.frAssets = assets;
  const view = createBossView(context.ctx);
  context.shadows.loadArena(arena);
  view.load(arena, THEMES.graybox);
  const draw = (boss, extra = {}) => view.update(frameFor(boss, extra));
  return { context, view, arena, draw };
}

/** Returns a boss model root currently attached to a boss view. */
function bossRoot(view, bossId = 'kilnmaw') {
  return view.root.children.find((child) => child.name === `boss:${bossId}`) ?? null;
}

/** Draws a boss and returns its attached model root. */
function drawRoot(harness, bossId = 'kilnmaw', over = {}) {
  harness.draw(bossState({
    bossId, stage: 1, phase: 'hunt', phaseTicks: 12, ...over,
  }));
  return bossRoot(harness.view, bossId);
}

/**
 * Returns the boss part meshes below a root whose part is in the list. Stage
 * filtering is optional because the floor ring has no stage.
 */
function partMeshes(root, parts, requireStage = true) {
  const found = [];
  if (!root) return found;
  root.traverse((node) => {
    if (!node || node.isMesh !== true) return;
    const data = node.userData ?? {};
    if (data.type !== 'bossPart') return;
    if (!parts.includes(data.part)) return;
    if (requireStage) {
      if (!Number.isInteger(data.stage) || data.stage < 1 || data.stage > 3) return;
      found.push({ mesh: node, stage: data.stage, part: data.part });
    } else {
      found.push({ mesh: node, stage: data.stage, part: data.part });
    }
  });
  return found;
}

/** Returns the warning and light meshes below a Kilnmaw model root. */
function warningMeshes(root) {
  return partMeshes(root, KILNMAW_WARNINGS, false).map((entry) => entry.mesh);
}

/** Captures visible mesh names, matrices and shadow flags for comparison. */
function visibleSnapshot(root) {
  return visibleMeshes(root).map((mesh) => ({
    name: mesh.name,
    type: mesh.userData?.type ?? null,
    stage: mesh.userData?.stage ?? null,
    part: mesh.userData?.part ?? null,
    matrix: Array.from(mesh.matrixWorld.elements),
    castShadow: mesh.castShadow === true,
  })).sort((a, b) => String(a.name).localeCompare(String(b.name)));
}

/** Collects every V2 geometry and material referenced by a source map. */
function sourceSets(source) {
  const geometries = new Set();
  const materials = new Set();
  for (const mesh of source.values()) {
    geometries.add(mesh.geometry);
    materials.add(mesh.material);
  }
  return { geometries, materials };
}

/**
 * Asserts two scene objects are the same instance. Only a boolean reaches
 * assert so a failure never prints a whole mesh, geometry or material.
 */
function assertSame(actual, expected, message) {
  assert.ok(actual === expected, message);
}

/** Wraps a real cache and overrides individual assets without owning it. */
function overrideAssets(real, overrides = {}) {
  real.latch();
  return {
    latch() {},
    status() {
      return real.status();
    },
    get(id) {
      if (Object.prototype.hasOwnProperty.call(overrides, id)) {
        const over = overrides[id];
        if (over === null) return null;
        const asset = real.get(id);
        if (!asset) return null;
        return { ...asset, ...over };
      }
      return real.get(id);
    },
    dispose() {},
  };
}

/** Asserts one boss has all 15 swapped parts using V2 geometry and one clone. */
function assertDressedV2(root, bossId, source, swapParts, context) {
  assert.ok(root !== null, `${bossId} model exists`);
  assert.ok(source !== null, `${bossId} asset is readable`);
  const parts = partMeshes(root, swapParts, true);
  assert.equal(parts.length, 15, `${bossId} has its 15 swapped meshes`);
  const clone = parts[0].mesh.material;
  assert.equal(clone?.name, `boss:${bossId}:v2`, `${bossId} clone is named`);
  assert.equal(clone.isMeshStandardMaterial, true, `${bossId} clone is standard`);
  assert.ok(context.tracker.materials.has(clone), `${bossId} clone is tracked`);
  assert.ok(clone.customProgramCacheKey().startsWith('rim|'), `${bossId} clone has rim`);
  for (const material of sourceSets(source).materials) {
    assert.ok(material !== clone, `${bossId} never draws with cache material`);
    assert.equal(material.name === clone.name, false, `${bossId} cache material keeps name`);
    assert.equal(material.customProgramCacheKey().startsWith('rim|'), false,
      `${bossId} cache material has no rim`);
    assert.equal(context.tracker.materials.has(material), false,
      `${bossId} cache material is not owned by the view`);
  }
  for (const { mesh, stage, part } of parts) {
    const expected = source.get(`${stage}:${part}`);
    assert.ok(expected !== undefined, `${bossId} source ${stage}:${part} exists`);
    assertSame(mesh.geometry, expected.geometry, `${bossId} ${stage}:${part} V2 geometry`);
    assertSame(mesh.material, clone, `${bossId} ${stage}:${part} clone`);
  }
  for (const geometry of sourceSets(source).geometries) {
    assert.equal(context.tracker.geometries.has(geometry), false,
      `${bossId} cache geometry is not owned by the view`);
  }
}

/** Asserts one boss has no swapped part and no material clone from V2. */
function assertStaysV1(root, bossId, swapParts, sourceGeometries) {
  assert.ok(root !== null, `${bossId} model exists`);
  const parts = partMeshes(root, swapParts, true);
  assert.equal(parts.length, 15, `${bossId} still has its 15 V1 parts`);
  root.traverse((node) => {
    if (!node.isMesh) return;
    assert.equal(sourceGeometries.has(node.geometry), false,
      `${bossId} ${node.name} keeps V1 geometry`);
    assert.equal(String(node.material?.name ?? '') === `boss:${bossId}:v2`, false,
      `${bossId} ${node.name} keeps V1 material`);
  });
}

/** Deterministic bot seed matching the perf measurement library. */
function botSeed(seed, id) {
  return (Math.imul((seed >>> 0) + 1, 0x9e3779b1) + Math.imul(id + 1, 0x85ebca6b)) >>> 0;
}

/** Deterministic boss brain seed matching the perf measurement library. */
function bossBrainSeed(seed) {
  return (Math.imul((seed >>> 0) + 1, 0xc2b2ae35) + 0x165667b1) >>> 0;
}

test('Kilnmaw keeps V1 nodes, matrices, shadows and calls and uses V2 parts in every stage and phase', async () => {
  const cache = await loadRealAssets();
  const arena = makeArena();
  const harness = makeViewHarness({ assets: cache, arena });
  const snapshots = new Map();
  const calls = new Map();
  const nodesBefore = new Map();
  const warningBefore = new Map();

  const initialRoot = drawRoot(harness, 'kilnmaw');
  assert.ok(initialRoot !== null, 'Kilnmaw model exists before latch');
  for (const { mesh, stage, part } of partMeshes(initialRoot, KILNMAW_PARTS, true)) {
    const key = `${stage}:${part}`;
    if (!nodesBefore.has(key)) nodesBefore.set(key, mesh);
    assert.equal(mesh.material?.name, 'boss:kilnmaw:iron', 'pre-latch Kilnmaw uses V1 material');
  }
  assert.equal(nodesBefore.size, 15, 'captured all 15 V1 Kilnmaw part nodes');

  for (let stage = 1; stage <= 3; stage++) {
    for (const phase of PHASES) {
      const boss = bossState({
        bossId: 'kilnmaw',
        stage,
        phase,
        attack: phase === 'attack' || phase === 'telegraph' ? 'slam' : null,
        phaseTicks: 12,
        pos: { x: 1, y: 0, z: -1 },
      });
      harness.draw(boss);
      const root = bossRoot(harness.view, 'kilnmaw');
      const label = `kilnmaw stage ${stage} ${phase}`;
      snapshots.set(label, visibleSnapshot(root));
      calls.set(label, countTotalCalls(root));
      for (const mesh of warningMeshes(root)) {
        if (!warningBefore.has(mesh.name)) {
          warningBefore.set(mesh.name, { geometry: mesh.geometry, material: mesh.material });
        } else {
          const entry = warningBefore.get(mesh.name);
          assertSame(mesh.geometry, entry.geometry, `${label}: ${mesh.name} keeps V1 geometry`);
          assertSame(mesh.material, entry.material, `${label}: ${mesh.name} keeps V1 material`);
        }
      }
    }
  }
  assert.equal(warningBefore.size, 8, 'captured open grate, beam, fire and floor ring');

  cache.latch();
  const source = readBoss(cache, 'kilnmaw');
  assert.ok(source !== null, 'Kilnmaw asset is readable');
  assert.equal(source.size, 15, 'Kilnmaw asset exposes 15 parts');
  harness.view.load(arena, THEMES.graybox);

  let clone = null;
  for (let stage = 1; stage <= 3; stage++) {
    for (const phase of PHASES) {
      const boss = bossState({
        bossId: 'kilnmaw',
        stage,
        phase,
        attack: phase === 'attack' || phase === 'telegraph' ? 'slam' : null,
        phaseTicks: 12,
        pos: { x: 1, y: 0, z: -1 },
      });
      harness.draw(boss);
      const root = bossRoot(harness.view, 'kilnmaw');
      const label = `kilnmaw stage ${stage} ${phase}`;
      assert.deepEqual(visibleSnapshot(root), snapshots.get(label),
        `${label}: visible names, matrices and castShadow match V1`);
      assert.equal(countTotalCalls(root), calls.get(label), `${label}: calls match V1`);

      const parts = partMeshes(root, KILNMAW_PARTS, true);
      assert.equal(parts.length, 15, `${label}: 15 swapped parts`);
      for (const { mesh, stage: partStage, part } of parts) {
        const key = `${partStage}:${part}`;
        assertSame(mesh, nodesBefore.get(key), `${label}: ${key} is the same V1 node`);
        const expected = source.get(key);
        assert.ok(expected !== undefined, `${label}: source ${key} exists`);
        assertSame(mesh.geometry, expected.geometry, `${label}: ${key} uses V2 geometry`);
        assert.equal(mesh.material?.name, 'boss:kilnmaw:v2', `${label}: ${key} uses V2 clone`);
        if (clone === null) clone = mesh.material;
        else assertSame(mesh.material, clone, `${label}: ${key} shares the one clone`);
      }
      for (const mesh of warningMeshes(root)) {
        const entry = warningBefore.get(mesh.name);
        assert.ok(entry !== undefined, `${label}: warning ${mesh.name} existed in V1`);
        assertSame(mesh.geometry, entry.geometry, `${label}: ${mesh.name} keeps V1 geometry`);
        assertSame(mesh.material, entry.material, `${label}: ${mesh.name} keeps V1 material`);
      }

      const visible = visibleMeshes(root);
      const swapped = visible.filter((mesh) => KILNMAW_PARTS.includes(mesh.userData?.part));
      const closed = phase === 'sleep' || phase === 'down';
      const exposed = phase === 'exposed';
      assert.deepEqual(
        new Set(swapped.map((mesh) => mesh.userData.part)),
        new Set(['body', closed ? 'eyeClosed' : 'eyeOpen', exposed ? 'openDoors' : 'closedGrate']),
        `${label}: body, one eye, and either closed grate or open doors are visible`,
      );
      const visibleParts = visible
        .filter((mesh) => mesh.userData?.type === 'bossPart')
        .map((mesh) => mesh.userData.part);
      assert.equal(
        visibleParts.includes('closedGrate') && visibleParts.includes('openDoors'),
        false,
        `${label}: closed grate and open doors are never visible together`,
      );
      for (const mesh of swapped) {
        const expected = source.get(`${mesh.userData.stage}:${mesh.userData.part}`);
        assert.ok(expected !== undefined, `${label}: source for ${mesh.userData.part} exists`);
        assertSame(mesh.geometry, expected.geometry,
          `${label}: visible ${mesh.userData.part} uses V2 geometry`);
        assertSame(mesh.material, clone,
          `${label}: visible ${mesh.userData.part} uses the one clone`);
      }
      const triangles = triangleCount(swapped);
      assert.ok(triangles <= 15000, `${label}: ${triangles} V2 triangles exceeds 15000`);
    }
  }
  assert.ok(clone !== null, 'Kilnmaw clone exists');
  const finalRoot = bossRoot(harness.view, 'kilnmaw');
  assertDressedV2(finalRoot, 'kilnmaw', source, KILNMAW_PARTS, harness.context);
  harness.view.dispose();
  harness.context.dispose();
  cache.dispose();
});

test('boss_hit flashes Kilnmaw clone #FFF4D6 and restores black; reduced motion stays black', async () => {
  const cache = await loadRealAssets();
  cache.latch();
  const arena = makeArena();
  const harness = makeViewHarness({ assets: cache, reducedMotion: false, arena });
  const boss = bossState({ bossId: 'kilnmaw', stage: 1, phase: 'hunt', phaseTicks: 12 });
  harness.draw(boss);
  const root = bossRoot(harness.view, 'kilnmaw');
  const clone = partMeshes(root, KILNMAW_PARTS, true)[0].mesh.material;
  assert.equal(clone.name, 'boss:kilnmaw:v2');
  assert.equal(clone.emissive.getHexString(), '000000');
  assert.equal(clone.emissiveIntensity, 0);
  const visibleSwap = visibleMeshes(root)
    .filter((mesh) => KILNMAW_PARTS.includes(mesh.userData?.part));
  assert.equal(visibleSwap.length, 3, 'body, one eye and closed grate are visible');
  for (const mesh of visibleSwap) assertSame(mesh.material, clone, 'visible part uses the clone');

  harness.view.update(frameFor(boss, {
    events: [{ type: 'boss_hit', byId: 0, damage: 1, hp: 11, pos: boss.pos }],
    dtMs: 16,
  }));
  assert.equal(clone.emissive.getHexString(), 'fff4d6');
  assert.ok(clone.emissiveIntensity > 0);

  harness.view.update(frameFor(boss, { events: [], dtMs: 500 }));
  assert.equal(clone.emissive.getHexString(), '000000');
  assert.equal(clone.emissiveIntensity, 0);

  harness.view.setReducedMotion(true);
  harness.view.update(frameFor(boss, {
    events: [{ type: 'boss_hit', byId: 0, damage: 1, hp: 10, pos: boss.pos }],
    dtMs: 16,
  }));
  assert.equal(clone.emissive.getHexString(), '000000');
  assert.equal(clone.emissiveIntensity, 0);
  harness.view.dispose();
  harness.context.dispose();
  cache.dispose();

  const stillCache = await loadRealAssets();
  stillCache.latch();
  const still = makeViewHarness({ assets: stillCache, reducedMotion: true, arena });
  const stillBoss = bossState({ bossId: 'kilnmaw', stage: 2, phase: 'hunt', phaseTicks: 12 });
  still.draw(stillBoss);
  const stillRoot = bossRoot(still.view, 'kilnmaw');
  const stillClone = partMeshes(stillRoot, KILNMAW_PARTS, true)[0].mesh.material;
  still.view.update(frameFor(stillBoss, {
    events: [{ type: 'boss_hit', byId: 0, damage: 1, hp: 11, pos: stillBoss.pos }],
    dtMs: 16,
  }));
  assert.equal(stillClone.emissive.getHexString(), '000000');
  assert.equal(stillClone.emissiveIntensity, 0);
  still.view.dispose();
  still.context.dispose();
  stillCache.dispose();
});

test('Kilnmaw stays fully V1 for null, missing, scene-null and missing-part assets while Overwick stays V2', async () => {
  const arena = makeArena();
  const realCache = await loadRealAssets();
  realCache.latch();
  const kilnmawSource = readBoss(realCache, 'kilnmaw');
  const overwickSource = readBoss(realCache, 'overwick');
  assert.ok(kilnmawSource !== null, 'Kilnmaw asset is readable');
  assert.ok(overwickSource !== null, 'Overwick asset is readable');
  const kilnmawGeometries = sourceSets(kilnmawSource).geometries;
  const overwickGeometries = sourceSets(overwickSource).geometries;

  const nullHarness = makeViewHarness({ assets: null, arena });
  assertStaysV1(drawRoot(nullHarness, 'kilnmaw'), 'kilnmaw', KILNMAW_PARTS, kilnmawGeometries);
  assertStaysV1(drawRoot(nullHarness, 'overwick'), 'overwick', CAP_PARTS, overwickGeometries);
  nullHarness.view.dispose();
  nullHarness.context.dispose();

  const missingCache = await loadRealAssets({
    version: 1,
    assets: V2_MANIFEST.assets.filter((entry) => entry.id !== 'kilnmaw'),
  });
  missingCache.latch();
  assertSame(readBoss(missingCache, 'kilnmaw'), null, 'missing Kilnmaw file has no source');
  const missingOverwick = readBoss(missingCache, 'overwick');
  assert.ok(missingOverwick !== null, 'Overwick is readable without Kilnmaw');
  const missingHarness = makeViewHarness({ assets: missingCache, arena });
  assertStaysV1(drawRoot(missingHarness, 'kilnmaw'), 'kilnmaw', KILNMAW_PARTS, kilnmawGeometries);
  assertDressedV2(
    drawRoot(missingHarness, 'overwick'), 'overwick', missingOverwick, CAP_PARTS,
    missingHarness.context,
  );
  missingHarness.view.dispose();
  missingHarness.context.dispose();
  missingCache.dispose();

  const sceneNullAssets = overrideAssets(realCache, { kilnmaw: { scene: null } });
  assertSame(readBoss(sceneNullAssets, 'kilnmaw'), null, 'null scene has no source');
  const sceneNullHarness = makeViewHarness({ assets: sceneNullAssets, arena });
  assertStaysV1(drawRoot(sceneNullHarness, 'kilnmaw'), 'kilnmaw', KILNMAW_PARTS, kilnmawGeometries);
  assertDressedV2(
    drawRoot(sceneNullHarness, 'overwick'), 'overwick', overwickSource, CAP_PARTS,
    sceneNullHarness.context,
  );
  sceneNullHarness.view.dispose();
  sceneNullHarness.context.dispose();

  const brokenScene = realCache.get('kilnmaw').scene.clone(true);
  let removed = null;
  brokenScene.traverse((node) => {
    if (removed === null && node.name === 'SM_Kilnmaw_S2_ClosedGrate') removed = node;
  });
  assert.ok(removed !== null, 'missing-part fixture finds the target mesh');
  removed.parent.remove(removed);
  const partMissingAssets = overrideAssets(realCache, { kilnmaw: { scene: brokenScene } });
  assertSame(readBoss(partMissingAssets, 'kilnmaw'), null,
    'one missing part makes Kilnmaw unusable');
  assert.ok(readBoss(partMissingAssets, 'overwick') !== null, 'Overwick remains usable');
  const partMissingHarness = makeViewHarness({ assets: partMissingAssets, arena });
  assertStaysV1(
    drawRoot(partMissingHarness, 'kilnmaw'), 'kilnmaw', KILNMAW_PARTS, kilnmawGeometries,
  );
  assertDressedV2(
    drawRoot(partMissingHarness, 'overwick'), 'overwick', overwickSource, CAP_PARTS,
    partMissingHarness.context,
  );
  partMissingHarness.view.dispose();
  partMissingHarness.context.dispose();
  realCache.dispose();
});

test('every boss part reads the mesh of its own name, stage and suffix', async () => {
  // Written out here on purpose: the other tests look meshes up through readBoss itself.
  const caps = {
    body: 'Body', eyeOpen: 'EyeOpen', eyeClosed: 'EyeClosed', normalCap: 'Cap', hoverCap: 'HoverCap',
  };
  const expected = {
    overwick: { name: 'Overwick', parts: caps },
    grandwick: { name: 'Grandwick', parts: caps },
    kilnmaw: {
      name: 'Kilnmaw',
      parts: {
        body: 'Body', eyeOpen: 'EyeOpen', eyeClosed: 'EyeClosed',
        closedGrate: 'ClosedGrate', openDoors: 'OpenDoors',
      },
    },
  };
  const cache = await loadRealAssets();
  cache.latch();
  for (const [bossId, { name, parts }] of Object.entries(expected)) {
    const source = readBoss(cache, bossId);
    assert.ok(source !== null, `${bossId} asset is readable`);
    const wanted = [];
    for (let stage = 1; stage <= 3; stage++) {
      for (const [part, suffix] of Object.entries(parts)) {
        wanted.push(`${stage}:${part} SM_${name}_S${stage}_${suffix}`);
      }
    }
    const actual = [...source].map(([key, mesh]) => `${key} ${mesh.name}`);
    assert.deepEqual(actual.sort(), wanted.sort(), `${bossId} part names`);
  }
  cache.dispose();
});

test('Kilnmaw stays V1 when one part has no geometry, no material or a material list', async () => {
  const arena = makeArena();
  const cache = await loadRealAssets();
  cache.latch();
  const geometries = sourceSets(readBoss(cache, 'kilnmaw')).geometries;

  /** A copy of the scene, optionally with one mesh changed; the cache stays as it is. */
  const assetsWith = (change) => {
    const scene = cache.get('kilnmaw').scene.clone(true);
    const mesh = scene.getObjectByName('SM_Kilnmaw_S3_OpenDoors');
    assert.ok(mesh?.isMesh === true, 'fixture finds the target mesh');
    change(mesh);
    return overrideAssets(cache, { kilnmaw: { scene } });
  };

  const untouched = assetsWith(() => {});
  const control = makeViewHarness({ assets: untouched, arena });
  assertDressedV2(drawRoot(control), 'kilnmaw', readBoss(untouched, 'kilnmaw'), KILNMAW_PARTS,
    control.context);
  control.view.dispose();
  control.context.dispose();

  const cases = {
    'no geometry': (mesh) => { mesh.geometry = null; },
    'no material': (mesh) => { mesh.material = null; },
    'material list': (mesh) => { mesh.material = [mesh.material]; },
  };
  for (const [label, change] of Object.entries(cases)) {
    const assets = assetsWith(change);
    assertSame(readBoss(assets, 'kilnmaw'), null, `${label}: no source`);
    const harness = makeViewHarness({ assets, arena });
    assertStaysV1(drawRoot(harness), 'kilnmaw', KILNMAW_PARTS, geometries);
    harness.view.dispose();
    harness.context.dispose();
    assert.deepEqual(harness.context.tracker.counts(), EMPTY_COUNTS, `${label}: tracker is empty`);
  }
  cache.dispose();
});

test('assets latch between arenas: first arena V1, second V2 with the same nodes', async () => {
  const cache = await loadRealAssets();
  const arena1 = makeArena();
  const arena2 = makeArena({ id: 'mossgear' });
  const context = makeViewContext();
  context.scene.userData.frAssets = cache;
  const view = createBossView(context.ctx);
  context.shadows.loadArena(arena1);
  view.load(arena1, THEMES.graybox);
  const boss = bossState({ bossId: 'kilnmaw', stage: 2, phase: 'hunt', phaseTicks: 12 });
  view.update(frameFor(boss));
  const modelBefore = bossRoot(view, 'kilnmaw');
  assert.ok(modelBefore !== null, 'Kilnmaw model exists');
  const partsBefore = partMeshes(modelBefore, KILNMAW_PARTS, true);
  assert.equal(partsBefore.length, 15, 'Kilnmaw has 15 part meshes');
  const nodesBefore = partsBefore.map((entry) => entry.mesh);
  const geometryBefore = nodesBefore.map((mesh) => mesh.geometry);
  const namesBefore = nodesBefore.map((mesh) => mesh.name);
  const userDataBefore = nodesBefore.map((mesh) => ({ ...mesh.userData }));
  const positionsBefore = nodesBefore.map((mesh) => mesh.position.toArray());
  const warningsBefore = warningMeshes(modelBefore);
  for (const mesh of nodesBefore) {
    assert.notEqual(mesh.material?.name, 'boss:kilnmaw:v2');
  }
  for (const mesh of warningsBefore) {
    assert.notEqual(mesh.material?.name, 'boss:kilnmaw:v2');
  }
  const countsBefore = context.tracker.counts();

  cache.latch();
  const source = readBoss(cache, 'kilnmaw');
  assert.ok(source !== null, 'Kilnmaw asset is readable');
  for (const geometry of sourceSets(source).geometries) {
    assert.equal(geometryBefore.includes(geometry), false, 'first arena geometry is V1');
  }
  context.shadows.loadArena(arena2);
  view.load(arena2, THEMES.mossgear);
  const countsAfterLoad = context.tracker.counts();
  assert.equal(countsAfterLoad.materials, countsBefore.materials + 3,
    'each V2 boss gets one material clone on the second load');
  assert.equal(countsAfterLoad.geometries, countsBefore.geometries,
    'dressing adds no tracked geometry');
  assert.equal(countsAfterLoad.textures, countsBefore.textures,
    'dressing adds no tracked texture');

  view.update(frameFor(boss));
  const modelAfter = bossRoot(view, 'kilnmaw');
  assertSame(modelAfter, modelBefore, 'same Kilnmaw model root');
  const partsAfter = partMeshes(modelAfter, KILNMAW_PARTS, true);
  assert.equal(partsAfter.length, 15, 'still 15 Kilnmaw part meshes');
  const nodesAfter = partsAfter.map((entry) => entry.mesh);
  assert.ok(nodesAfter.every((mesh, i) => mesh === nodesBefore[i]), 'same 15 mesh nodes');
  assert.deepEqual(nodesAfter.map((mesh) => mesh.name), namesBefore);
  assert.deepEqual(nodesAfter.map((mesh) => ({ ...mesh.userData })), userDataBefore);
  assert.deepEqual(nodesAfter.map((mesh) => mesh.position.toArray()), positionsBefore);
  const clone = nodesAfter[0].material;
  assert.equal(clone.name, 'boss:kilnmaw:v2');
  for (const { mesh, stage, part } of partsAfter) {
    assertSame(mesh.geometry, source.get(`${stage}:${part}`).geometry,
      `${stage}:${part} uses V2 geometry after the second load`);
    assertSame(mesh.material, clone, `${stage}:${part} uses the one clone`);
  }
  for (const mesh of warningMeshes(modelAfter)) {
    const before = warningsBefore.find((entry) => entry.name === mesh.name);
    assert.ok(before !== undefined, `warning ${mesh.name} existed before`);
    assertSame(mesh, before, `${mesh.name} is the same V1 node`);
    assertSame(mesh.geometry, before.geometry, `${mesh.name} keeps V1 geometry`);
    assertSame(mesh.material, before.material, `${mesh.name} keeps V1 material`);
  }

  view.load(arena1, THEMES.graybox);
  assert.deepEqual(context.tracker.counts(), countsAfterLoad,
    'a later load makes no new material');
  view.dispose();
  view.dispose();
  context.dispose();
  cache.dispose();
});

test('200 varied frames keep tracker counts constant and dispose releases V1 but not V2 geometry', async () => {
  const cache = await loadRealAssets();
  const arena1 = makeArena();
  const arena2 = makeArena({ id: 'mossgear' });
  const context = makeViewContext({ reducedMotion: false });
  context.scene.userData.frAssets = cache;
  const view = createBossView(context.ctx);
  context.shadows.loadArena(arena1);
  view.load(arena1, THEMES.graybox);
  view.update(frameFor(bossState({
    bossId: 'kilnmaw', stage: 1, phase: 'hunt', phaseTicks: 12,
  })));

  const v1DisposeCounts = new Map();
  const trackV1 = (geometry) => {
    if (v1DisposeCounts.has(geometry)) return;
    v1DisposeCounts.set(geometry, 0);
    geometry.addEventListener('dispose', () => {
      v1DisposeCounts.set(geometry, (v1DisposeCounts.get(geometry) ?? 0) + 1);
    });
  };
  const v1Root = bossRoot(view, 'kilnmaw');
  v1Root.traverse((node) => {
    if (node.isMesh) trackV1(node.geometry);
  });
  assert.ok(v1DisposeCounts.size > 0, 'captured V1 geometries before dressing');

  cache.latch();
  const source = readBoss(cache, 'kilnmaw');
  assert.ok(source !== null, 'Kilnmaw asset is readable');
  const materialDisposeCounts = new Map();
  const trackMaterial = (material) => {
    if (!material || materialDisposeCounts.has(material)) return;
    materialDisposeCounts.set(material, 0);
    material.addEventListener('dispose', () => {
      materialDisposeCounts.set(material, materialDisposeCounts.get(material) + 1);
    });
  };
  const cacheMaterials = new Set();
  for (const material of sourceSets(source).materials) {
    cacheMaterials.add(material);
    trackMaterial(material);
  }
  const v2DisposeCounts = new Map();
  for (const geometry of sourceSets(source).geometries) {
    if (v2DisposeCounts.has(geometry)) continue;
    v2DisposeCounts.set(geometry, 0);
    geometry.addEventListener('dispose', () => {
      v2DisposeCounts.set(geometry, (v2DisposeCounts.get(geometry) ?? 0) + 1);
    });
  }

  context.shadows.loadArena(arena2);
  view.load(arena2, THEMES.mossgear);
  view.update(frameFor(bossState({
    bossId: 'kilnmaw', stage: 1, phase: 'hunt', phaseTicks: 12,
  })));
  const dressedRoot = bossRoot(view, 'kilnmaw');
  const clone = partMeshes(dressedRoot, KILNMAW_PARTS, true)[0].mesh.material;
  assert.equal(clone.name, 'boss:kilnmaw:v2');
  trackMaterial(clone);
  const warm = context.tracker.counts();

  for (let frame = 0; frame < 200; frame++) {
    const phase = PHASES[frame % PHASES.length];
    const attack = ATTACKS[(frame + 1) % ATTACKS.length];
    const stage = 1 + (frame % 3);
    const boss = bossState({
      bossId: 'kilnmaw',
      stage,
      phase,
      attack,
      phaseTicks: frame % 90,
      pos: {
        x: Math.sin(frame * 0.13) * 8,
        y: 0,
        z: Math.cos(frame * 0.11) * 6,
      },
      vel: { x: Math.sin(frame * 0.2) * 2, y: 0, z: Math.cos(frame * 0.17) * 2 },
      facing: { x: Math.sin(frame * 0.09), z: Math.cos(frame * 0.09) },
      targetPos: attack === 'waxSpit' ? { x: 2, y: 0, z: -1 } : null,
    });
    const prev = frame > 0 ? { boss: bossState({ ...boss }) } : null;
    view.update(frameFor(boss, {
      prev,
      alpha: (frame % 10) / 10,
      events: frame % 17 === 0
        ? [{ type: 'boss_hit', byId: 0, damage: 1, hp: 5, pos: boss.pos }]
        : [],
      dtMs: 16,
    }));
    assert.deepEqual(context.tracker.counts(), warm, `resources changed at frame ${frame}`);
  }

  view.dispose();
  for (const [geometry, count] of v1DisposeCounts) {
    assert.equal(count, 1, 'view dispose releases every captured V1 geometry once');
    assert.ok(geometry !== null, 'V1 geometry handle exists');
  }
  for (const [geometry, count] of v2DisposeCounts) {
    assert.equal(count, 0, 'view dispose never disposes a cache-owned V2 geometry');
    assert.ok(geometry !== null, 'V2 geometry handle exists');
  }
  assert.equal(materialDisposeCounts.get(clone), 1, 'view dispose releases the Kilnmaw clone once');
  assert.equal(context.tracker.materials.has(clone), false,
    'view dispose stops tracking the Kilnmaw clone');
  context.dispose();
  assert.deepEqual(context.tracker.counts(), EMPTY_COUNTS);
  for (const material of cacheMaterials) {
    assert.equal(materialDisposeCounts.get(material), 0,
      'closing the view context leaves V2 materials to their cache');
  }
  for (const count of v2DisposeCounts.values()) {
    assert.equal(count, 0, 'closing the view context leaves V2 geometry to its cache');
  }
  cache.dispose();
});

test('demo-4 with Kilnmaw and all V2 assets stays within 250 calls and 300000 triangles for 300 ticks', async () => {
  const cache = await loadRealAssets();
  const { arena, config, boss } = bossStageSetup({ seed: 1, preset: 'megaOnly' });
  assert.equal(boss.id, 'kilnmaw', 'demo-4 boss is Kilnmaw');
  const sim = createSim(config);
  const bots = config.slots.map((slot, id) => createBot({
    playerId: id,
    difficulty: slot.difficulty ?? 'hard',
    seed: botSeed(1, id),
    arena,
  }));
  const brain = createBossBrain({ seed: bossBrainSeed(1), arena, boss: config.boss });
  const fake = createFakeGlFactory();
  const renderer = createRenderer({
    glFactory: fake.factory,
    reducedMotion: false,
    assets: cache,
    makeEnvironment: () => null,
  });
  renderer.resize(1280, 720, 1);
  renderer.loadArena(arena);

  let prev = structuredClone(sim.getState());
  let worstCalls = 0;
  let worstTriangles = 0;
  let bossTicks = 0;
  for (let step = 0; step < 300; step++) {
    const live = sim.getState();
    const inputs = live.players.map((_, id) => (bots[id] ? bots[id].think(live) : null));
    const command = brain ? brain.think(live) : null;
    const events = sim.step(inputs, command);
    const curr = sim.getState();
    renderer.render({ prev, curr, alpha: 1, events, dtMs: 1000 / 60 });
    const calls = countTotalCalls(renderer.scene);
    const stats = inspectScene(renderer.scene);
    if (calls > worstCalls) worstCalls = calls;
    if (stats.triangles > worstTriangles) worstTriangles = stats.triangles;
    if (stats.groups.boss > 0) bossTicks += 1;
    prev = structuredClone(curr);
  }

  assert.ok(worstCalls <= 250, `demo-4 worst frame uses ${worstCalls} calls`);
  assert.ok(worstTriangles <= 300000,
    `demo-4 worst frame uses ${worstTriangles} triangles`);
  assert.ok(bossTicks > 0, 'demo-4 rendered Kilnmaw on at least one frame');
  const kilnmawRoot = renderer.scene.getObjectByName('boss:kilnmaw');
  assert.ok(kilnmawRoot !== undefined, 'demo-4 scene contains Kilnmaw');
  const source = readBoss(renderer.assets, 'kilnmaw');
  assert.ok(source !== null, 'demo-4 renderer has the Kilnmaw source');
  const parts = partMeshes(kilnmawRoot, KILNMAW_PARTS, true);
  assert.equal(parts.length, 15, 'demo-4 Kilnmaw has all 15 swapped parts');
  const clone = parts[0].mesh.material;
  assert.equal(clone.name, 'boss:kilnmaw:v2');
  for (const { mesh, stage, part } of parts) {
    assertSame(mesh.geometry, source.get(`${stage}:${part}`).geometry,
      `demo-4 ${stage}:${part} uses V2 geometry`);
    assertSame(mesh.material, clone, `demo-4 ${stage}:${part} uses the clone`);
  }
  renderer.dispose();
  assert.deepEqual(renderer.tracker.counts(), EMPTY_COUNTS);
});
