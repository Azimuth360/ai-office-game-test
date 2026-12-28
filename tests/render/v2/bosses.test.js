// Card V2-2b: Overwick and Grandwick bosses draw their V2 .glb geometry and
// materials on V1's own nodes. V1's poses, stages, flames, target rings,
// telegraphs and fallbacks stay untouched.
import test from 'node:test';
import assert from 'node:assert/strict';

import { getArena } from '../../../src/arenas/index.js';
import { createSlots } from '../../../src/contracts/types.js';
import { THEMES } from '../../../src/art/themes.js';
import { V2_MANIFEST } from '../../../src/render/assets/manifest.js';
import { createRenderer } from '../../../src/render/index.js';
import { createBossView } from '../../../src/render/views/boss.js';
import { readBoss } from '../../../src/render/views/boss-art.js';
import { loadRealAssets } from '../assets/helpers.js';
import { bossState, frameFor, triangleCount, visibleMeshes } from '../boss/helpers.js';
import { countTotalCalls } from '../helpers/draw-calls.js';
import { createFakeGlFactory } from '../helpers/fake-gl.js';
import { makeArena, makeConfig, makeState, makeViewContext } from '../helpers/fixtures.js';
import { inspectScene } from '../perf/busiest-lib.js';

const V2_BOSS_IDS = Object.freeze(['overwick', 'grandwick']);
const ALL_BOSS_IDS = Object.freeze(['overwick', 'kilnmaw', 'grandwick']);
const PHASES = Object.freeze(['sleep', 'hunt', 'telegraph', 'attack', 'exposed', 'down']);
const ATTACKS = Object.freeze([null, 'slam', 'waxSpit', 'spin']);
const SWAP_PARTS = Object.freeze(['body', 'eyeOpen', 'eyeClosed', 'normalCap', 'hoverCap']);
const EMPTY_COUNTS = Object.freeze({ geometries: 0, materials: 0, textures: 0 });
const V2_CHARACTERS = Object.freeze(['pipla', 'mox', 'dob', 'fenn', 'gildy', 'tuggs']);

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

/** Wraps a real cache, overriding single assets but still owning the real cache. */
function wrappedAssets(real, overrides = {}) {
  real.latch();
  return {
    latch() {},
    status() {
      return real.status();
    },
    get(id) {
      const asset = real.get(id);
      if (!asset) return null;
      const over = overrides[id];
      return over ? { ...asset, ...over } : asset;
    },
    dispose() {
      real.dispose();
    },
  };
}

/** Returns the V1 swapped-part meshes below a boss model root. */
function partMeshes(root) {
  const found = [];
  if (!root) return found;
  root.traverse((node) => {
    if (!node || node.isMesh !== true) return;
    const data = node.userData ?? {};
    if (data.type !== 'bossPart') return;
    if (!Number.isInteger(data.stage) || data.stage < 1 || data.stage > 3) return;
    if (!SWAP_PARTS.includes(data.part)) return;
    found.push({ mesh: node, stage: data.stage, part: data.part });
  });
  return found;
}

/** Draws a boss and returns its attached model root. */
function drawBossRoot(view, bossId, over = {}) {
  view.update(frameFor(bossState({
    bossId, stage: 1, phase: 'hunt', phaseTicks: 12, ...over,
  })));
  return view.root.children.find((child) => child.name === `boss:${bossId}`) ?? null;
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
 * Asserts two scene objects are the same instance. Only the boolean reaches
 * assert: printing a whole mesh, geometry or material on failure can use many
 * gigabytes of memory and hide the failure behind a hang.
 */
function assertSame(actual, expected, message) {
  assert.ok(actual === expected, message);
}

/** Asserts one boss has all 15 swapped parts using V2 geometry and one clone. */
function assertBossIsV2(root, bossId, source, context) {
  assert.ok(root, `${bossId} model exists`);
  assert.ok(source, `${bossId} asset is readable`);
  const parts = partMeshes(root);
  assert.equal(parts.length, 15, `${bossId} has 15 body, eye and cap meshes`);
  const clone = parts[0].mesh.material;
  assert.equal(clone?.name, `boss:${bossId}:v2`, `${bossId} material clone is named`);
  assert.equal(clone.isMeshStandardMaterial, true);
  assert.ok(context.tracker.materials.has(clone), `${bossId} clone is tracked`);
  assert.ok(clone.customProgramCacheKey().startsWith('rim|'), `${bossId} clone has the rim light`);
  for (const material of sourceSets(source).materials) {
    assert.ok(material !== clone, `${bossId} never draws with the cache material itself`);
    assert.notEqual(material.name, clone.name, `${bossId} cache material keeps its own name`);
    assert.equal(material.customProgramCacheKey().startsWith('rim|'), false,
      `${bossId} cache material has no rim light`);
    assert.equal(context.tracker.materials.has(material), false,
      `${bossId} cache material is not owned by the view`);
  }
  for (const { mesh, stage, part } of parts) {
    const expected = source.get(`${stage}:${part}`);
    assert.ok(expected, `${bossId} source ${stage}:${part} exists`);
    assertSame(mesh.geometry, expected.geometry,
      `${bossId} ${stage}:${part} uses V2 geometry`);
    assertSame(mesh.material, clone, `${bossId} ${stage}:${part} uses the clone`);
  }
  for (const geometry of sourceSets(source).geometries) {
    assert.equal(context.tracker.geometries.has(geometry), false,
      `${bossId} cache geometry is not owned by the view`);
  }
}

/** Asserts one boss has no swapped part and no material clone from V2. */
function assertBossStaysV1(root, bossId, v2Geometries) {
  assert.ok(root, `${bossId} model exists`);
  const parts = partMeshes(root);
  assert.equal(parts.length, 15, `${bossId} still has its 15 V1 parts`);
  for (const { mesh, stage, part } of parts) {
    assert.equal(v2Geometries.has(mesh.geometry), false,
      `${bossId} ${stage}:${part} keeps V1 geometry`);
    assert.notEqual(mesh.material?.name, `boss:${bossId}:v2`,
      `${bossId} ${stage}:${part} keeps V1 material`);
  }
}

test('both V2 bosses keep V1 nodes, matrices, shadows and calls across every stage and phase', async () => {
  const cache = await loadRealAssets();
  cache.latch();
  const arena = makeArena();
  const v1 = makeViewHarness({ assets: null, arena });
  const v2 = makeViewHarness({ assets: cache, arena });
  const sources = new Map();
  for (const bossId of V2_BOSS_IDS) {
    const source = readBoss(cache, bossId);
    assert.ok(source, `${bossId} has 15 readable parts`);
    assert.equal(source.size, 15);
    sources.set(bossId, source);
    const root = drawBossRoot(v2.view, bossId);
    assertBossIsV2(root, bossId, source, v2.context);
  }

  for (const bossId of V2_BOSS_IDS) {
    const source = sources.get(bossId);
    for (let stage = 1; stage <= 3; stage++) {
      for (const phase of PHASES) {
        const boss = bossState({
          bossId,
          stage,
          phase,
          attack: phase === 'attack' || phase === 'telegraph' ? 'slam' : null,
          phaseTicks: 12,
          pos: { x: 1, y: 0, z: -1 },
        });
        v1.draw(boss);
        v2.draw(boss);
        const label = `${bossId} stage ${stage} ${phase}`;
        assert.deepEqual(
          visibleSnapshot(v2.view.root),
          visibleSnapshot(v1.view.root),
          `${label}: visible names, matrices and castShadow match V1`,
        );
        assert.equal(
          countTotalCalls(v2.view.root),
          countTotalCalls(v1.view.root),
          `${label}: draw and shadow calls match V1`,
        );

        const parts = visibleMeshes(v2.view.root)
          .filter((mesh) => mesh.userData?.type === 'bossPart');
        const swapped = parts.filter((mesh) => SWAP_PARTS.includes(mesh.userData.part));
        assert.equal(swapped.length, 3, `${label}: body, one eye and one cap are visible`);
        const closed = phase === 'sleep' || phase === 'down';
        const expectedEye = closed ? 'eyeClosed' : 'eyeOpen';
        const expectedCap = phase === 'exposed' ? 'hoverCap' : 'normalCap';
        assert.deepEqual(
          new Set(swapped.map((mesh) => mesh.userData.part)),
          new Set(['body', expectedEye, expectedCap]),
          `${label}: eye and cap shape`,
        );
        for (const mesh of swapped) {
          const expected = source.get(`${stage}:${mesh.userData.part}`);
          assertSame(mesh.geometry, expected.geometry,
            `${label}: visible ${mesh.userData.part} uses V2 geometry`);
          assert.equal(mesh.material?.name, `boss:${bossId}:v2`,
            `${label}: visible ${mesh.userData.part} uses the V2 clone`);
        }
        const hover = parts.filter((mesh) => mesh.userData.part === 'hoverCap');
        const flames = parts.filter((mesh) => (
          typeof mesh.userData.part === 'string' && mesh.userData.part.startsWith('flame')
        ));
        const ring = parts.filter((mesh) => mesh.userData.part === 'targetRing');
        if (phase === 'exposed') {
          assert.equal(hover.length, 1, `${label}: hover cap appears when exposed`);
          assert.ok(flames.length >= 1, `${label}: V1 flames appear when exposed`);
          assert.equal(ring.length, 1, `${label}: V1 target ring appears when exposed`);
        } else {
          assert.equal(hover.length, 0, `${label}: hover cap hidden unless exposed`);
          assert.equal(flames.length, 0, `${label}: V1 flames hidden unless exposed`);
          assert.equal(ring.length, 0, `${label}: target ring hidden unless exposed`);
        }
        const triangles = triangleCount(swapped);
        assert.ok(triangles <= 15000, `${label}: ${triangles} V2 triangles exceeds 15000`);
      }
    }
  }
  v1.view.dispose();
  v1.context.dispose();
  v2.view.dispose();
  v2.context.dispose();
  cache.dispose();
});

test('boss_hit flashes the V2 material #FFF4D6 and restores black; reduced motion stays black', async () => {
  const cache = await loadRealAssets();
  cache.latch();
  const arena = makeArena();
  const harness = makeViewHarness({ assets: cache, reducedMotion: false, arena });
  const boss = bossState({ bossId: 'overwick', stage: 1, phase: 'hunt', phaseTicks: 12 });
  harness.draw(boss);
  const root = harness.view.root.children.find((child) => child.name === 'boss:overwick');
  const clone = partMeshes(root)[0].mesh.material;
  assert.equal(clone.name, 'boss:overwick:v2');
  assert.equal(clone.emissive.getHexString(), '000000');
  assert.equal(clone.emissiveIntensity, 0);
  const visibleSwap = visibleMeshes(harness.view.root)
    .filter((mesh) => SWAP_PARTS.includes(mesh.userData?.part));
  assert.equal(visibleSwap.length, 3);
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
  const stillBoss = bossState({ bossId: 'grandwick', stage: 2, phase: 'hunt', phaseTicks: 12 });
  still.draw(stillBoss);
  const stillRoot = still.view.root.children.find((child) => child.name === 'boss:grandwick');
  const stillClone = partMeshes(stillRoot)[0].mesh.material;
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

test('fallbacks stay per boss for a missing file, null scene and one missing part', async () => {
  const arena = makeArena();

  const noGrand = await loadRealAssets({
    version: 1,
    assets: V2_MANIFEST.assets.filter((entry) => entry.id !== 'grandwick'),
  });
  noGrand.latch();
  const hNoGrand = makeViewHarness({ assets: noGrand, arena });
  const overwickRoot = drawBossRoot(hNoGrand.view, 'overwick');
  const overwickSource = readBoss(noGrand, 'overwick');
  assertBossIsV2(overwickRoot, 'overwick', overwickSource, hNoGrand.context);
  const grandwickRoot = drawBossRoot(hNoGrand.view, 'grandwick');
  assertBossStaysV1(grandwickRoot, 'grandwick', sourceSets(overwickSource).geometries);
  hNoGrand.view.dispose();
  hNoGrand.context.dispose();
  noGrand.dispose();

  const realScene = await loadRealAssets();
  realScene.latch();
  const realOver = readBoss(realScene, 'overwick');
  const realGrand = readBoss(realScene, 'grandwick');
  const allV2Geometries = new Set([
    ...sourceSets(realOver).geometries,
    ...sourceSets(realGrand).geometries,
  ]);
  const sceneNull = wrappedAssets(realScene, { grandwick: { scene: null } });
  const hSceneNull = makeViewHarness({ assets: sceneNull, arena });
  assertBossIsV2(
    drawBossRoot(hSceneNull.view, 'overwick'), 'overwick', realOver, hSceneNull.context,
  );
  assertBossStaysV1(drawBossRoot(hSceneNull.view, 'grandwick'), 'grandwick', allV2Geometries);
  hSceneNull.view.dispose();
  hSceneNull.context.dispose();
  sceneNull.dispose();

  const realPart = await loadRealAssets();
  realPart.latch();
  const partOver = readBoss(realPart, 'overwick');
  const partGrand = readBoss(realPart, 'grandwick');
  const partGeometries = new Set([
    ...sourceSets(partOver).geometries,
    ...sourceSets(partGrand).geometries,
  ]);
  const brokenScene = realPart.get('overwick').scene.clone(true);
  let removed = null;
  brokenScene.traverse((node) => {
    if (!removed && node.name === 'SM_Overwick_S2_EyeClosed') removed = node;
  });
  assert.ok(removed, 'missing-part fixture finds the target mesh');
  removed.parent.remove(removed);
  const partMissing = wrappedAssets(realPart, { overwick: { scene: brokenScene } });
  assertSame(readBoss(partMissing, 'overwick'), null, 'one missing part makes the asset unusable');
  assert.ok(readBoss(partMissing, 'grandwick'));
  const hPartMissing = makeViewHarness({ assets: partMissing, arena });
  assertBossStaysV1(
    drawBossRoot(hPartMissing.view, 'overwick'), 'overwick', partGeometries,
  );
  assertBossIsV2(
    drawBossRoot(hPartMissing.view, 'grandwick'), 'grandwick', partGrand, hPartMissing.context,
  );
  hPartMissing.view.dispose();
  hPartMissing.context.dispose();
  partMissing.dispose();
});

test('assets null matches V1 calls and tracker counts and missing bosses stay V1', async () => {
  const arena = makeArena();
  const fullCache = await loadRealAssets();
  fullCache.latch();
  const v2Geometries = new Set();
  for (const bossId of V2_BOSS_IDS) {
    for (const geometry of sourceSets(readBoss(fullCache, bossId)).geometries) {
      v2Geometries.add(geometry);
    }
  }

  const missingBoth = await loadRealAssets({
    version: 1,
    assets: V2_MANIFEST.assets.filter(
      (entry) => entry.id !== 'overwick' && entry.id !== 'grandwick'
        && entry.id !== 'kilnmaw',
    ),
  });
  missingBoth.latch();
  const nullHarness = makeViewHarness({ assets: null, arena });
  const absentHarness = makeViewHarness({ assets: missingBoth, arena });
  for (const bossId of ALL_BOSS_IDS) {
    for (let stage = 1; stage <= 3; stage++) {
      for (const phase of PHASES) {
        const boss = bossState({
          bossId,
          stage,
          phase,
          attack: phase === 'attack' ? 'slam' : null,
          phaseTicks: 12,
        });
        nullHarness.draw(boss);
        absentHarness.draw(boss);
        assert.equal(
          countTotalCalls(absentHarness.view.root),
          countTotalCalls(nullHarness.view.root),
          `missing bosses: ${bossId} stage ${stage} ${phase} calls match assets null`,
        );
        assert.deepEqual(
          absentHarness.context.tracker.counts(),
          nullHarness.context.tracker.counts(),
          `missing bosses: ${bossId} stage ${stage} ${phase} tracker counts match assets null`,
        );
      }
    }
  }
  for (const bossId of V2_BOSS_IDS) {
    assertBossStaysV1(drawBossRoot(nullHarness.view, bossId), bossId, v2Geometries);
    assertBossStaysV1(drawBossRoot(absentHarness.view, bossId), bossId, v2Geometries);
  }
  nullHarness.view.dispose();
  nullHarness.context.dispose();
  absentHarness.view.dispose();
  absentHarness.context.dispose();
  missingBoth.dispose();

  const v1Harness = makeViewHarness({ assets: null, arena });
  const v2Harness = makeViewHarness({ assets: fullCache, arena });
  const kilnmawSource = readBoss(fullCache, 'kilnmaw');
  assert.ok(kilnmawSource, 'Kilnmaw asset is readable');
  const kilnmawParts = ['body', 'eyeOpen', 'eyeClosed', 'closedGrate', 'openDoors'];
  const kilnmawGeometries = sourceSets(kilnmawSource).geometries;
  for (let stage = 1; stage <= 3; stage++) {
    for (const phase of PHASES) {
      const boss = bossState({
        bossId: 'kilnmaw',
        stage,
        phase,
        attack: phase === 'attack' ? 'slam' : null,
        phaseTicks: 12,
      });
      v1Harness.draw(boss);
      v2Harness.draw(boss);
      assert.deepEqual(
        visibleSnapshot(v2Harness.view.root),
        visibleSnapshot(v1Harness.view.root),
        `Kilnmaw stage ${stage} ${phase} keeps V1 nodes`,
      );
      assert.equal(
        countTotalCalls(v2Harness.view.root),
        countTotalCalls(v1Harness.view.root),
        `Kilnmaw stage ${stage} ${phase} keeps V1 calls`,
      );
      const root = v2Harness.view.root.children.find((child) => child.name === 'boss:kilnmaw');
      let clone = null;
      root.traverse((node) => {
        if (!node.isMesh) return;
        const data = node.userData ?? {};
        if (kilnmawParts.includes(data.part)) {
          const expected = kilnmawSource.get(`${data.stage}:${data.part}`);
          assert.ok(expected, `Kilnmaw source ${data.stage}:${data.part} exists`);
          assertSame(node.geometry, expected.geometry,
            `Kilnmaw ${data.stage}:${data.part} uses V2 geometry`);
          assert.equal(node.material?.name, 'boss:kilnmaw:v2',
            `Kilnmaw ${data.stage}:${data.part} uses the V2 clone`);
          if (clone) assertSame(node.material, clone, 'Kilnmaw shares one V2 clone');
          else clone = node.material;
        } else {
          const expectedMaterial = data.part === 'beam'
            ? 'boss:kilnmaw:beam'
            : data.part === 'floorRing'
              ? 'boss:kilnmaw:floorRing'
              : 'boss:kilnmaw:glow';
          assert.equal(node.material?.name, expectedMaterial,
            `Kilnmaw ${node.name} keeps its V1 material`);
          assert.equal(kilnmawGeometries.has(node.geometry), false,
            `Kilnmaw ${node.name} keeps V1 geometry`);
          assert.equal(v2Geometries.has(node.geometry), false,
            `Kilnmaw ${node.name} never uses another boss V2 geometry`);
        }
      });
      assert.ok(clone, 'Kilnmaw has a V2 material clone');
      assert.ok(v2Harness.context.tracker.materials.has(clone),
        'Kilnmaw V2 clone is tracked');
      for (const geometry of sourceSets(kilnmawSource).geometries) {
        assert.equal(v2Harness.context.tracker.geometries.has(geometry), false,
          'Kilnmaw cache geometry is not owned by the view');
      }
    }
  }
  v1Harness.view.dispose();
  v1Harness.context.dispose();
  v2Harness.view.dispose();
  v2Harness.context.dispose();
  fullCache.dispose();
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
  const boss = bossState({ bossId: 'overwick', stage: 2, phase: 'hunt', phaseTicks: 12 });
  view.update(frameFor(boss));
  const modelBefore = view.root.children.find((child) => child.name === 'boss:overwick');
  assert.ok(modelBefore);
  const partsBefore = partMeshes(modelBefore);
  assert.equal(partsBefore.length, 15);
  const nodesBefore = partsBefore.map((entry) => entry.mesh);
  const geometryBefore = nodesBefore.map((mesh) => mesh.geometry);
  const namesBefore = nodesBefore.map((mesh) => mesh.name);
  const userDataBefore = nodesBefore.map((mesh) => ({ ...mesh.userData }));
  const positionsBefore = nodesBefore.map((mesh) => mesh.position.toArray());
  for (const mesh of nodesBefore) {
    assert.notEqual(mesh.material?.name, 'boss:overwick:v2');
  }
  const countsBefore = context.tracker.counts();

  cache.latch();
  const source = readBoss(cache, 'overwick');
  assert.ok(source);
  for (const geometry of sourceSets(source).geometries) {
    assert.ok(!geometryBefore.includes(geometry), 'first arena geometry is V1');
  }
  context.shadows.loadArena(arena2);
  view.load(arena2, THEMES.mossgear);
  const countsAfterLoad = context.tracker.counts();
  assert.equal(countsAfterLoad.materials, countsBefore.materials + 3,
    'each V2 boss gets one material clone on the second load');
  assert.equal(countsAfterLoad.geometries, countsBefore.geometries,
    'dressing adds no tracked geometry');
  assert.equal(countsAfterLoad.textures, countsBefore.textures);

  view.update(frameFor(boss));
  const modelAfter = view.root.children.find((child) => child.name === 'boss:overwick');
  assertSame(modelAfter, modelBefore, 'same boss model root');
  const partsAfter = partMeshes(modelAfter);
  assert.equal(partsAfter.length, 15);
  const nodesAfter = partsAfter.map((entry) => entry.mesh);
  assert.ok(nodesAfter.every((mesh, i) => mesh === nodesBefore[i]), 'same 15 mesh nodes');
  assert.deepEqual(nodesAfter.map((mesh) => mesh.name), namesBefore);
  assert.deepEqual(nodesAfter.map((mesh) => ({ ...mesh.userData })), userDataBefore);
  assert.deepEqual(nodesAfter.map((mesh) => mesh.position.toArray()), positionsBefore);
  for (const { mesh, stage, part } of partsAfter) {
    assertSame(mesh.geometry, source.get(`${stage}:${part}`).geometry,
      `${stage}:${part} uses V2 geometry after the second load`);
    assert.equal(mesh.material?.name, 'boss:overwick:v2');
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

  const v1DisposeCounts = new Map();
  const trackV1 = (geometry) => {
    if (v1DisposeCounts.has(geometry)) return;
    v1DisposeCounts.set(geometry, 0);
    geometry.addEventListener('dispose', () => {
      v1DisposeCounts.set(geometry, (v1DisposeCounts.get(geometry) ?? 0) + 1);
    });
  };
  for (const bossId of V2_BOSS_IDS) {
    const root = drawBossRoot(view, bossId);
    for (const { mesh } of partMeshes(root)) trackV1(mesh.geometry);
  }
  assert.ok(v1DisposeCounts.size > 0, 'captured V1 geometries before dressing');

  cache.latch();
  const v2DisposeCounts = new Map();
  const materialDisposeCounts = new Map();
  const trackMaterial = (material) => {
    if (materialDisposeCounts.has(material)) return;
    materialDisposeCounts.set(material, 0);
    material.addEventListener('dispose', () => {
      materialDisposeCounts.set(material, materialDisposeCounts.get(material) + 1);
    });
  };
  const cacheMaterials = new Set();
  for (const bossId of V2_BOSS_IDS) {
    for (const material of sourceSets(readBoss(cache, bossId)).materials) {
      cacheMaterials.add(material);
      trackMaterial(material);
    }
    for (const geometry of sourceSets(readBoss(cache, bossId)).geometries) {
      if (v2DisposeCounts.has(geometry)) continue;
      v2DisposeCounts.set(geometry, 0);
      geometry.addEventListener('dispose', () => {
        v2DisposeCounts.set(geometry, (v2DisposeCounts.get(geometry) ?? 0) + 1);
      });
    }
  }

  context.shadows.loadArena(arena2);
  view.load(arena2, THEMES.mossgear);
  const clones = V2_BOSS_IDS.map((bossId) => (
    partMeshes(drawBossRoot(view, bossId))[0].mesh.material
  ));
  assert.deepEqual(clones.map((clone) => clone.name), ['boss:overwick:v2', 'boss:grandwick:v2']);
  clones.forEach(trackMaterial);
  view.update(frameFor(bossState({
    bossId: 'overwick', stage: 1, phase: 'hunt', phaseTicks: 12,
  })));
  const warm = context.tracker.counts();

  for (let frame = 0; frame < 200; frame++) {
    const bossId = ALL_BOSS_IDS[Math.floor(frame / 67) % ALL_BOSS_IDS.length];
    const phase = PHASES[frame % PHASES.length];
    const attack = ATTACKS[(frame + 1) % ATTACKS.length];
    const stage = 1 + (frame % 3);
    const boss = bossState({
      bossId,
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
    const prev = frame > 0
      ? { boss: bossState({ ...boss, bossId }) }
      : null;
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
    assert.ok(geometry);
  }
  for (const [geometry, count] of v2DisposeCounts) {
    assert.equal(count, 0, 'view dispose never disposes a cache-owned V2 geometry');
    assert.ok(geometry);
  }
  for (const clone of clones) {
    assert.equal(materialDisposeCounts.get(clone), 1, `view dispose releases ${clone.name} once`);
    assert.equal(context.tracker.materials.has(clone), false,
      `view dispose stops tracking ${clone.name}`);
  }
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

test('Overwick exposed at stage 1 with eight V2 characters stays within budget', async () => {
  const cache = await loadRealAssets();
  const arena = getArena('mossgear');
  const slots = createSlots(new Array(8).fill('human'));
  const state = makeState(makeConfig(arena, { slots }));
  state.players.forEach((player, id) => {
    player.active = true;
    player.alive = true;
    player.kind = 'human';
    player.charId = V2_CHARACTERS[id % V2_CHARACTERS.length];
    player.palette = id % 5;
    player.action = 'idle';
    player.actionTicks = 0;
  });
  state.boss = bossState({
    bossId: 'overwick',
    stage: 1,
    phase: 'exposed',
    phaseTicks: 12,
    pos: { x: 0, y: 0, z: 0 },
  });
  const fake = createFakeGlFactory();
  const renderer = createRenderer({
    glFactory: fake.factory,
    reducedMotion: false,
    assets: cache,
    makeEnvironment: () => null,
  });
  renderer.resize(1280, 720, 1);
  renderer.loadArena(arena);
  renderer.render({ prev: null, curr: state, alpha: 1, events: [], dtMs: 16 });

  const bossRoot = renderer.scene.getObjectByName('boss:overwick');
  const source = readBoss(renderer.assets, 'overwick');
  const visibleParts = visibleMeshes(bossRoot)
    .filter((mesh) => SWAP_PARTS.includes(mesh.userData?.part));
  assert.equal(visibleParts.length, 3, 'exposed stage shows body, open eyes and hover cap');
  for (const mesh of visibleParts) {
    assertSame(mesh.geometry, source.get(`1:${mesh.userData.part}`).geometry,
      `${mesh.userData.part} uses V2 geometry`);
    assert.equal(mesh.material?.name, 'boss:overwick:v2');
  }
  const calls = countTotalCalls(renderer.scene);
  const stats = inspectScene(renderer.scene);
  assert.ok(calls <= 200, `budget frame uses ${calls} calls`);
  assert.ok(stats.triangles <= 300000, `budget frame uses ${stats.triangles} triangles`);
  assert.ok(stats.groups.boss > 0, 'boss draws are counted in the scene');
  renderer.dispose();
  assert.deepEqual(renderer.tracker.counts(), EMPTY_COUNTS);
});
