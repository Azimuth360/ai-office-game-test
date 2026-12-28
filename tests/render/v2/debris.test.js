// Card V2-5d: normalScale on armed props and bounce pads, and pillar shards
// that take their kit's pillar colour instead of the floor colour.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';

import { getArena } from '../../../src/arenas/index.js';
import { THEMES } from '../../../src/art/themes.js';
import { V2_MANIFEST, meshOf } from '../../../src/render/assets/index.js';
import { createRenderer } from '../../../src/render/index.js';
import { createDestructionView } from '../../../src/render/views/destruction.js';
import { createHazardsView } from '../../../src/render/views/hazards.js';
import {
  box, cloneState, makeArena, makeConfig, makeState, makeViewContext,
} from '../helpers/fixtures.js';
import { createFakeGlFactory } from '../helpers/fake-gl.js';
import { countTotalCalls } from '../helpers/draw-calls.js';
import { loadRealAssets } from '../assets/helpers.js';
import { solidState } from '../destruction/utils.js';

const ARENA_IDS = Object.freeze([
  'mossgear', 'tidelock', 'cinderkettle', 'nullspire', 'wickwell', 'clockloft',
]);
const PROP_KINDS = Object.freeze(['barrel', 'crystal', 'mine']);
const PROP_MESHES = Object.freeze({
  barrel: 'SM_Prop_Barrel',
  crystal: 'SM_Prop_Crystal',
  mine: 'SM_Prop_Mine',
});
const PAD_MESHES = Object.freeze({
  pad: 'SM_Hazard_BouncePad',
  spring: 'SM_Hazard_BounceSpring',
});
/** Pillar kit table with the intended shard finish and prototype contrast. */
const KIT_TABLE = Object.freeze({
  mossgear: Object.freeze({
    asset: 'mossgear.pillar', mesh: 'SM_Mossgear_Pillar',
    shard: Object.freeze({ color: '#829881', roughness: 0.7, metalness: 0.1 }),
    contrast: 1.10,
  }),
  tidelock: Object.freeze({
    asset: 'tidelock.kit', mesh: 'SM_Tidelock_Pillar',
    shard: Object.freeze({ color: '#D1E1E6', roughness: 0.45, metalness: 0 }),
    contrast: 1.74,
  }),
  cinderkettle: Object.freeze({
    asset: 'cinderkettle.kit', mesh: 'SM_Cinderkettle_Pillar',
    shard: Object.freeze({ color: '#745C5F', roughness: 0.55, metalness: 0.4 }),
    contrast: 1.66,
  }),
  nullspire: Object.freeze({
    asset: 'nullspire.kit', mesh: 'SM_Nullspire_Pillar',
    shard: Object.freeze({ color: '#3E5170', roughness: 0.6, metalness: 0.1 }),
    contrast: 1.56,
  }),
  wickwell: Object.freeze({
    asset: 'wickwell.kit', mesh: 'SM_Wickwell_Pillar',
    shard: Object.freeze({ color: '#DBC8A7', roughness: 0.7, metalness: 0 }),
    contrast: 3.78,
  }),
  clockloft: Object.freeze({
    asset: 'clockloft.kit', mesh: 'SM_Clockloft_Pillar',
    shard: Object.freeze({ color: '#A67A40', roughness: 0.5, metalness: 0.4 }),
    contrast: 1.04,
  }),
});
/** Tracker counts measured on the card base for each finished arena. */
const BASE_TRACKER_COUNTS = Object.freeze({
  mossgear: Object.freeze({ geometries: 526, materials: 260, textures: 1 }),
  tidelock: Object.freeze({ geometries: 527, materials: 258, textures: 1 }),
  cinderkettle: Object.freeze({ geometries: 526, materials: 258, textures: 1 }),
  nullspire: Object.freeze({ geometries: 540, materials: 258, textures: 1 }),
  wickwell: Object.freeze({ geometries: 562, materials: 260, textures: 1 }),
  clockloft: Object.freeze({ geometries: 502, materials: 258, textures: 1 }),
});
/**
 * What the other V2-5 cards add to BASE_TRACKER_COUNTS in every arena, once and
 * for all arenas: card c's soft smoke material, 32 soft scorch materials and
 * fuse spark material, plus its scorch disc and fuse spark geometries.
 * Card b's soft contact disc needs an environment map, which the fake gl has not.
 */
const V2_5_ADDED_MATERIALS = Object.freeze([
  'vfx:smoke:soft',
  ...Array.from({ length: 32 }, (_, i) => `vfx:scorch:soft:${i}`),
  'bombMat:fuseSparks',
]);
const V2_5_ADDED_GEOMETRIES = 2;
/** Card e's light shafts cost one more call, in Clockloft only. */
const V2_5_ADDED_CALLS = Object.freeze({ clockloft: 1 });
/** Total draw and shadow calls measured on the card base for three states. */
const BASE_DRAW_CALLS = Object.freeze({
  mossgear: Object.freeze({ intact: 45, cracked: 46, gone: 46 }),
  tidelock: Object.freeze({ intact: 56, cracked: 57, gone: 57 }),
  cinderkettle: Object.freeze({ intact: 44, cracked: 45, gone: 45 }),
  nullspire: Object.freeze({ intact: 51, cracked: 52, gone: 52 }),
  wickwell: Object.freeze({ intact: 62, cracked: 63, gone: 63 }),
  clockloft: Object.freeze({ intact: 47, cracked: 48, gone: 48 }),
});

/** Identity assertion that cannot print a whole mesh, material or scene. */
function assertSame(actual, expected, message) {
  assert.ok(actual === expected, message);
}

/** Near-equality assertion for plain numbers. */
function near(actual, expected, message, slack = 1e-5) {
  assert.ok(Math.abs(actual - expected) <= slack, `${message}: ${actual} vs ${expected}`);
}

/** Rounds a plain number for snapshot comparison. */
function round(value) {
  return Math.round(value * 1e5) / 1e5;
}

/** Returns the first material on a mesh, or null. */
function materialOfMesh(mesh) {
  const material = Array.isArray(mesh?.material) ? mesh.material[0] : mesh?.material;
  return material ?? null;
}

/** Finds a tracked material by its exact name. */
function trackedMaterial(context, name) {
  for (const material of context.tracker.materials) {
    if (material.name === name) return material;
  }
  return null;
}

/** Creates a view context with an optional asset cache attached. */
function contextWith(assets) {
  const context = makeViewContext();
  if (assets) context.scene.userData.frAssets = assets;
  return context;
}

/** Builds a compact arena with all three props and one bounce pad. */
function makePropPadArena() {
  return makeArena({
    id: 'wickwell',
    solids: [box(1, 'floor', [-18, -1, -14], [18, 0, 14])],
    ramps: [],
    crates: [],
    props: PROP_KINDS.map((kind, index) => ({
      id: index + 1, kind, pos: { x: -2 + index * 2, y: 0, z: 0 },
    })),
    hazards: [{
      id: 7,
      kind: 'bouncePad',
      min: { x: -1, y: 0, z: -1 },
      max: { x: 1, y: 0.2, z: 1 },
      dir: { x: 0, y: 1, z: 0 },
      power: 9,
      periodTicks: 12,
      activeTicks: 6,
    }],
  });
}

/** Finds a hidden BatchedMesh child by exact name. */
function findBatch(root, name) {
  return root.children.find(
    (node) => node.isBatchedMesh === true && node.name === name,
  ) ?? null;
}

/** Counts the visible instances of a BatchedMesh. */
function visibleInstanceCount(batch) {
  let count = 0;
  for (let i = 0; i < batch.instanceCount; i += 1) {
    if (batch.getVisibleAt(i)) count += 1;
  }
  return count;
}

/** Plain snapshot of visible cosmetic shard sources, drawn through a batch. */
function shardSnapshot(view) {
  const sources = view.root.getObjectByName('destruction:sources');
  const list = [];
  if (sources) {
    for (const mesh of sources.children) {
      if (mesh.userData?.type !== 'cosmetic') continue;
      if (mesh.visible !== true || mesh.userData.active !== true) continue;
      list.push({
        geometry: mesh.geometry?.name ?? 'geometry',
        position: [round(mesh.position.x), round(mesh.position.y), round(mesh.position.z)],
        scale: [round(mesh.scale.x), round(mesh.scale.y), round(mesh.scale.z)],
      });
    }
  }
  list.sort((a, b) => {
    const left = `${a.geometry}|${a.position.join(',')}|${a.scale.join(',')}`;
    const right = `${b.geometry}|${b.position.join(',')}|${b.scale.join(',')}`;
    return left < right ? -1 : left > right ? 1 : 0;
  });
  return list;
}

/** Captures the heavy shard sources and the visible heavy debris batch count. */
function captureHeavyFrame(view) {
  const shards = shardSnapshot(view);
  const batch = findBatch(view.root, 'debris:batch:destructibleHeavySolid');
  return {
    shards,
    drawn: batch ? visibleInstanceCount(batch) : 0,
  };
}

/** Captures the light shard sources and the visible slatted debris batch count. */
function captureLightFrame(view) {
  const shards = shardSnapshot(view);
  const batch = findBatch(view.root, 'debris:batch:destructibleSlats');
  return {
    shards,
    drawn: batch ? visibleInstanceCount(batch) : 0,
  };
}

/** Replaces the stage of one solid in a cloned state. */
function setSolidStage(state, id, stage) {
  state.solids = state.solids.map(
    (solid) => (solid.id === id ? solidState(id, stage) : solid),
  );
  return state;
}

/**
 * Breaks one heavy pillar and then one light solid in a destruction view,
 * returning the heavy shard frames over 800 ms and the light shard frame.
 */
function breakPillarAndTrack(view, baseState, heavyDef, lightDef) {
  view.update({ prev: null, curr: baseState, alpha: 0, events: [], dtMs: 0 });
  const cracked = cloneState(baseState);
  cracked.tick = 1;
  setSolidStage(cracked, heavyDef.id, 'cracked');
  view.update({ prev: baseState, curr: cracked, alpha: 0, events: [], dtMs: 0 });
  const gone = cloneState(cracked);
  gone.tick = 2;
  setSolidStage(gone, heavyDef.id, 'gone');
  view.update({ prev: cracked, curr: gone, alpha: 0, events: [], dtMs: 0 });
  const heavyFrames = [captureHeavyFrame(view)];
  let last = gone;
  for (let step = 1; step <= 8; step += 1) {
    const next = cloneState(last);
    next.tick = last.tick + 1;
    view.update({ prev: last, curr: next, alpha: 0, events: [], dtMs: 100 });
    last = next;
    heavyFrames.push(captureHeavyFrame(view));
  }
  const lightCracked = cloneState(last);
  lightCracked.tick = last.tick + 1;
  setSolidStage(lightCracked, lightDef.id, 'cracked');
  const lightGone = cloneState(lightCracked);
  lightGone.tick = lightCracked.tick + 1;
  setSolidStage(lightGone, lightDef.id, 'gone');
  view.update({ prev: lightCracked, curr: lightGone, alpha: 0, events: [], dtMs: 0 });
  return { heavyFrames, lightFrame: captureLightFrame(view) };
}

/** Linear luminance of a Three.js colour already in working colour space. */
function luminance(color) {
  return 0.2126 * color.r + 0.7152 * color.g + 0.0722 * color.b;
}

/** Contrast ratio (L + 0.05) / (l + 0.05) of two colours. */
function contrast(a, b) {
  const la = luminance(a);
  const lb = luminance(b);
  const high = Math.max(la, lb);
  const low = Math.min(la, lb);
  return (high + 0.05) / (low + 0.05);
}

test('armed props, pads and springs copy normalScale while all other materials stay (1, 1)', async () => {
  const cache = await loadRealAssets();
  cache.latch();
  const context = contextWith(cache);
  const arena = makePropPadArena();
  const views = [createDestructionView(context.ctx), createHazardsView(context.ctx)];
  for (const view of views) view.load(arena, THEMES.wickwell);

  const barrelAssetMaterial = materialOfMesh(meshOf(cache, 'props', PROP_MESHES.barrel));
  const crystalAssetMaterial = materialOfMesh(meshOf(cache, 'props', PROP_MESHES.crystal));
  const mineAssetMaterial = materialOfMesh(meshOf(cache, 'props', PROP_MESHES.mine));
  const padAssetMaterial = materialOfMesh(meshOf(cache, 'props', PAD_MESHES.pad))
    ?? materialOfMesh(meshOf(cache, 'props', PAD_MESHES.spring));
  assert.ok(
    barrelAssetMaterial && crystalAssetMaterial && mineAssetMaterial && padAssetMaterial,
    'props asset materials exist',
  );
  const targets = [
    ['prop:barrel:armed', barrelAssetMaterial],
    ['prop:crystal:armed', crystalAssetMaterial],
    ['prop:mine:armed', mineAssetMaterial],
    ['destruction:propBatch:armed', barrelAssetMaterial],
    ['hazard:bouncePad:idle', padAssetMaterial],
    ['hazard:bouncePad:active', padAssetMaterial],
    ['hazard:bouncePad:spring', padAssetMaterial],
  ];
  const ownedTargets = new Map();
  const targetScales = [];
  for (const [name, assetMaterial] of targets) {
    const material = trackedMaterial(context, name);
    assert.ok(material, `${name} exists`);
    assert.ok(material.normalScale, `${name} has normalScale`);
    assert.ok(assetMaterial.normalScale, `${name} asset has normalScale`);
    assert.equal(assetMaterial.normalScale.x, 1, `${name} asset normalScale.x`);
    assert.equal(assetMaterial.normalScale.y, -1, `${name} asset normalScale.y`);
    assert.equal(material.normalScale.x, 1, `${name} normalScale.x`);
    assert.equal(material.normalScale.y, -1, `${name} normalScale.y`);
    assert.ok(
      material.normalScale !== assetMaterial.normalScale,
      `${name} copies the asset normalScale object`,
    );
    ownedTargets.set(name, material);
    targetScales.push(material.normalScale);
  }
  for (let i = 0; i < targetScales.length; i += 1) {
    for (let j = i + 1; j < targetScales.length; j += 1) {
      assert.ok(
        targetScales[i] !== targetScales[j],
        `${targets[i][0]} and ${targets[j][0]} share one normalScale`,
      );
    }
  }
  for (const [name] of targets) {
    const target = ownedTargets.get(name);
    target.normalScale.set(7, 9);
    for (const [otherName] of targets) {
      if (otherName === name) continue;
      const other = ownedTargets.get(otherName);
      assert.equal(other.normalScale.x, 1, `${name} change leaves ${otherName}.x`);
      assert.equal(other.normalScale.y, -1, `${name} change leaves ${otherName}.y`);
    }
    for (const [otherName, assetMaterial] of targets) {
      assert.equal(assetMaterial.normalScale.x, 1, `${name} change leaves ${otherName} asset.x`);
      assert.equal(assetMaterial.normalScale.y, -1, `${name} change leaves ${otherName} asset.y`);
    }
    target.normalScale.set(1, -1);
  }

  const primedNames = [
    ...PROP_KINDS.map((kind) => `prop:${kind}:primed`),
    'destruction:propBatch:primed',
  ];
  for (const name of primedNames) {
    const material = trackedMaterial(context, name);
    assert.ok(material, `${name} exists`);
    assert.ok(material.normalScale, `${name} has normalScale`);
    assert.equal(material.normalScale.x, 1, `${name} normalScale.x`);
    assert.equal(material.normalScale.y, 1, `${name} normalScale.y`);
    assert.equal(material.normalMap ?? null, null, `${name} has no normalMap`);
  }
  const textured = new Set(targets.map(([name]) => name));
  for (const material of context.tracker.materials) {
    if (material.normalScale) {
      if (textured.has(material.name)) continue;
      assert.equal(material.normalScale.x, 1, `${material.name ?? 'material'} normalScale.x`);
      assert.equal(material.normalScale.y, 1, `${material.name ?? 'material'} normalScale.y`);
    }
  }

  for (const view of views) view.dispose();
  context.dispose();
  assert.deepEqual(context.tracker.counts(), { geometries: 0, materials: 0, textures: 0 });
  cache.dispose();
});

test('V1 and props missing keep every normalScale at (1, 1) and normalMap null', async () => {
  const arena = makePropPadArena();
  const check = (assets, label) => {
    const context = contextWith(assets);
    const views = [createDestructionView(context.ctx), createHazardsView(context.ctx)];
    for (const view of views) view.load(arena, THEMES.wickwell);
    for (const material of context.tracker.materials) {
      const name = material.name ?? 'material';
      if (material.normalScale) {
        assert.equal(material.normalScale.x, 1, `${label} ${name} normalScale.x`);
        assert.equal(material.normalScale.y, 1, `${label} ${name} normalScale.y`);
      }
      assert.equal(material.normalMap ?? null, null, `${label} ${name} normalMap null`);
    }
    for (const view of views) view.dispose();
    context.dispose();
    assert.deepEqual(context.tracker.counts(), { geometries: 0, materials: 0, textures: 0 });
  };
  check(null, 'assets null');

  const propsMissing = await loadRealAssets({
    version: 1,
    assets: V2_MANIFEST.assets.filter((entry) => entry.id !== 'props'),
  });
  propsMissing.latch();
  check(propsMissing, 'props missing');
  propsMissing.dispose();
});

test('pillar shards take each kit colour and keep V1 shard counts, paths and readability', async () => {
  const cache = await loadRealAssets();
  cache.latch();
  for (const id of ARENA_IDS) {
    const kit = KIT_TABLE[id];
    const arena = getArena(id);
    const theme = THEMES[id];
    const baseState = makeState(makeConfig(arena));
    baseState.tick = 0;
    const heavyDefs = arena.solids.filter(
      (def) => def.destructible && def.coverClass === 'heavy',
    );
    const lightDef = arena.solids.find(
      (def) => def.destructible && def.coverClass !== 'heavy',
    );
    assert.ok(heavyDefs.length > 0, `${id} has a heavy pillar`);
    assert.ok(lightDef, `${id} has a light solid`);
    const heavyDef = heavyDefs[0];
    const kitMesh = meshOf(cache, kit.asset, kit.mesh);
    assert.ok(kitMesh && kitMesh.material, `${id} kit pillar exists`);

    const v2Context = contextWith(cache);
    const v2View = createDestructionView(v2Context.ctx);
    v2View.load(arena, theme);
    const v1Context = contextWith(null);
    const v1View = createDestructionView(v1Context.ctx);
    v1View.load(arena, theme);
    const heavyV2 = trackedMaterial(v2Context, 'destructibleHeavySolid');
    const heavyV1 = trackedMaterial(v1Context, 'destructibleHeavySolid');
    assert.ok(heavyV2 && heavyV1, `${id} has heavySolidMaterial`);

    const pillarBatchV2 = findBatch(
      v2View.root, 'destructible:batch:destructibleHeavySolid',
    );
    assert.ok(pillarBatchV2, `${id} standing pillar batch exists`);
    assertSame(pillarBatchV2.material, kitMesh.material, `${id} standing pillar keeps kit material`);

    const v2Tracked = breakPillarAndTrack(v2View, baseState, heavyDef, lightDef);
    const v1Tracked = breakPillarAndTrack(v1View, baseState, heavyDef, lightDef);

    const heavyDebrisV2 = findBatch(
      v2View.root, 'debris:batch:destructibleHeavySolid',
    );
    const heavyDebrisV1 = findBatch(
      v1View.root, 'debris:batch:destructibleHeavySolid',
    );
    assert.ok(heavyDebrisV2 && heavyDebrisV1, `${id} heavy debris batches exist`);
    assertSame(heavyDebrisV2.material, heavyV2, `${id} heavy shards use heavySolidMaterial`);
    assertSame(heavyDebrisV1.material, heavyV1, `${id} V1 heavy shards use heavySolidMaterial`);
    assert.ok(heavyDebrisV2.material !== kitMesh.material, `${id} shards do not use kit material`);
    assert.equal(
      heavyDebrisV2.material.color.getHexString(),
      kit.shard.color.slice(1).toLowerCase(),
      `${id} shard colour`,
    );
    near(heavyDebrisV2.material.roughness, kit.shard.roughness, `${id} shard roughness`, 1e-9);
    near(heavyDebrisV2.material.metalness, kit.shard.metalness, `${id} shard metalness`, 1e-9);

    assert.deepEqual(
      v2Tracked.heavyFrames, v1Tracked.heavyFrames,
      `${id} shard count, geometry names, positions and scales over 800 ms`,
    );
    assert.deepEqual(
      v2Tracked.lightFrame, v1Tracked.lightFrame,
      `${id} light shard frame matches V1`,
    );
    for (let frame = 0; frame < v2Tracked.heavyFrames.length; frame += 1) {
      const entry = v2Tracked.heavyFrames[frame];
      assert.equal(entry.drawn, entry.shards.length, `${id} heavy frame ${frame} batch count`);
      assert.equal(v1Tracked.heavyFrames[frame].drawn, v1Tracked.heavyFrames[frame].shards.length,
        `${id} V1 heavy frame ${frame} batch count`);
    }
    assert.equal(v2Tracked.heavyFrames[0].shards.length, 6, `${id} six heavy shards spawned`);
    assert.equal(v1Tracked.heavyFrames[0].shards.length, 6, `${id} six V1 heavy shards spawned`);
    assert.equal(v2Tracked.heavyFrames[7].shards.length, 6, `${id} shards live at 700 ms`);
    assert.equal(v2Tracked.heavyFrames[8].shards.length, 0, `${id} shards gone at 800 ms`);
    assert.equal(v2Tracked.lightFrame.drawn, v2Tracked.lightFrame.shards.length,
      `${id} light shard batch count`);
    assert.equal(v1Tracked.lightFrame.drawn, v1Tracked.lightFrame.shards.length,
      `${id} V1 light shard batch count`);
    assert.deepEqual(
      v2Tracked.heavyFrames[0].shards.map((shard) => shard.geometry),
      v1Tracked.heavyFrames[0].shards.map((shard) => shard.geometry),
      `${id} shard geometry names match V1`,
    );

    const lightDebrisV2 = findBatch(v2View.root, 'debris:batch:destructibleSlats');
    const lightDebrisV1 = findBatch(v1View.root, 'debris:batch:destructibleSlats');
    assert.ok(lightDebrisV2 && lightDebrisV1, `${id} light debris batches exist`);
    assert.equal(
      lightDebrisV2.material.color.getHexString(),
      lightDebrisV1.material.color.getHexString(),
      `${id} light shard colour matches V1`,
    );
    near(lightDebrisV2.material.roughness, lightDebrisV1.material.roughness,
      `${id} light shard roughness matches V1`, 1e-9);
    near(lightDebrisV2.material.metalness, lightDebrisV1.material.metalness,
      `${id} light shard metalness matches V1`, 1e-9);

    const floorBHex = theme.floorB.slice(1).toLowerCase();
    assert.equal(heavyV1.color.getHexString(), floorBHex, `${id} V1 heavy shards use floorB`);
    near(heavyV1.roughness, 0.55, `${id} V1 heavy roughness`, 1e-9);
    near(heavyV1.metalness, 0.38, `${id} V1 heavy metalness`, 1e-9);
    const floorA = new THREE.Color(theme.floorA);
    const floorB = new THREE.Color(theme.floorB);
    const cells = [floorA, floorB];
    const matchingCells = cells.filter(
      (cell) => Math.abs(contrast(heavyV1.color, cell) - 1) <= 1e-5,
    ).length;
    assert.equal(matchingCells * 2, cells.length, `${id} V1 shards contrast 1.00 on half the cells`);
    const lower = Math.min(
      contrast(heavyDebrisV2.material.color, floorA),
      contrast(heavyDebrisV2.material.color, floorB),
    );
    assert.ok(lower > 1.0, `${id} new shard contrast ${lower} above 1.00`);
    near(lower, kit.contrast, `${id} new shard contrast matches the table`, 0.01);

    v2View.dispose();
    v1View.dispose();
    v2Context.dispose();
    v1Context.dispose();
    assert.deepEqual(v2Context.tracker.counts(), { geometries: 0, materials: 0, textures: 0 });
    assert.deepEqual(v1Context.tracker.counts(), { geometries: 0, materials: 0, textures: 0 });
  }

  const kitMissing = {
    get(id) {
      return id === 'wickwell.kit' ? null : cache.get(id);
    },
    latch() {},
    status() {
      return cache.status();
    },
    dispose() {},
  };
  const arena = getArena('wickwell');
  const theme = THEMES.wickwell;
  const heavyDef = arena.solids.find(
    (def) => def.destructible && def.coverClass === 'heavy',
  );
  const lightDef = arena.solids.find(
    (def) => def.destructible && def.coverClass !== 'heavy',
  );
  const baseState = makeState(makeConfig(arena));
  baseState.tick = 0;
  const v1Context = contextWith(null);
  const v1View = createDestructionView(v1Context.ctx);
  v1View.load(arena, theme);
  const missingContext = contextWith(kitMissing);
  const missingView = createDestructionView(missingContext.ctx);
  missingView.load(arena, theme);
  const v1Heavy = trackedMaterial(v1Context, 'destructibleHeavySolid');
  const missingHeavy = trackedMaterial(missingContext, 'destructibleHeavySolid');
  assert.ok(v1Heavy && missingHeavy, 'kit missing heavySolidMaterial exists');
  const floorBHex = theme.floorB.slice(1).toLowerCase();
  for (const [label, material] of [['V1', v1Heavy], ['kit missing', missingHeavy]]) {
    assert.equal(material.color.getHexString(), floorBHex, `${label} heavy colour floorB`);
    near(material.roughness, 0.55, `${label} heavy roughness`, 1e-9);
    near(material.metalness, 0.38, `${label} heavy metalness`, 1e-9);
  }
  const pillarBatchMissing = findBatch(
    missingView.root, 'destructible:batch:destructibleHeavySolid',
  );
  assert.ok(pillarBatchMissing, 'kit missing pillar batch exists');
  assert.equal(
    pillarBatchMissing.material.name, 'destructibleHeavySolid',
    'kit missing pillar stays on V1 material',
  );
  const v1Tracked = breakPillarAndTrack(v1View, baseState, heavyDef, lightDef);
  const missingTracked = breakPillarAndTrack(missingView, baseState, heavyDef, lightDef);
  const missingDebris = findBatch(
    missingView.root, 'debris:batch:destructibleHeavySolid',
  );
  const v1Debris = findBatch(v1View.root, 'debris:batch:destructibleHeavySolid');
  assert.ok(missingDebris && v1Debris, 'kit missing heavy debris batch exists');
  assert.equal(
    missingDebris.material.color.getHexString(), floorBHex,
    'kit missing heavy shards stay floorB',
  );
  near(missingDebris.material.roughness, 0.55, 'kit missing shard roughness', 1e-9);
  near(missingDebris.material.metalness, 0.38, 'kit missing shard metalness', 1e-9);
  assert.deepEqual(
    missingTracked.lightFrame, v1Tracked.lightFrame,
    'kit missing light shards match V1',
  );
  assert.deepEqual(
    missingTracked.heavyFrames, v1Tracked.heavyFrames,
    'kit missing heavy shards match V1',
  );
  v1View.dispose();
  missingView.dispose();
  v1Context.dispose();
  missingContext.dispose();
  assert.deepEqual(v1Context.tracker.counts(), { geometries: 0, materials: 0, textures: 0 });
  assert.deepEqual(missingContext.tracker.counts(), { geometries: 0, materials: 0, textures: 0 });
  cache.dispose();
});

test('loading six arenas twice with breaks keeps base counts and disposes no asset resource', async () => {
  const cache = await loadRealAssets();
  cache.latch();
  const disposed = [];
  const seen = new WeakSet();
  const listen = (label, item) => {
    if (!item || typeof item.addEventListener !== 'function' || seen.has(item)) return;
    seen.add(item);
    item.addEventListener('dispose', () => disposed.push(label));
  };
  for (const entry of V2_MANIFEST.assets) {
    const asset = cache.get(entry.id);
    asset?.scene?.traverse((node) => {
      if (node.isMesh !== true) return;
      listen(`${entry.id}:geometry:${node.name}`, node.geometry);
      const materials = Array.isArray(node.material) ? node.material : [node.material];
      for (const material of materials) {
        if (!material) continue;
        listen(`${entry.id}:material:${material.name ?? node.name}`, material);
        for (const value of Object.values(material)) {
          if (value?.isTexture === true) {
            listen(`${entry.id}:texture:${node.name}`, value);
          }
        }
      }
    });
  }
  const deferredAssets = {
    get(id) {
      return cache.get(id);
    },
    latch() {
      cache.latch();
    },
    status() {
      return cache.status();
    },
    dispose() {},
  };
  const renderer = createRenderer({
    glFactory: createFakeGlFactory().factory,
    assets: deferredAssets,
  });
  renderer.resize(1280, 720, 1);
  for (let round = 0; round < 2; round += 1) {
    for (const id of ARENA_IDS) {
      const arena = getArena(id);
      renderer.loadArena(arena);
      const afterLoad = renderer.tracker.counts();
      const base = BASE_TRACKER_COUNTS[id];
      assert.deepEqual(afterLoad, {
        geometries: base.geometries + V2_5_ADDED_GEOMETRIES,
        materials: base.materials + V2_5_ADDED_MATERIALS.length,
        textures: base.textures,
      }, `${id} load tracker counts`);
      // Name each addition, so nothing else can hide behind the higher totals.
      const materialNames = [...renderer.tracker.materials].map((material) => material.name);
      for (const name of V2_5_ADDED_MATERIALS) {
        assert.equal(materialNames.filter((entry) => entry === name).length, 1, `${id} one ${name}`);
      }
      const addedGeometries = new Set(['vfx:scorch:0', 'bomb:fuseSparks']
        .map((name) => renderer.scene.getObjectByName(name)?.geometry));
      assert.equal(addedGeometries.size, V2_5_ADDED_GEOMETRIES, `${id} added geometries`);
      for (const geometry of addedGeometries) {
        assert.ok(renderer.tracker.geometries.has(geometry), `${id} added geometry is tracked`);
      }
      const addedCalls = V2_5_ADDED_CALLS[id] ?? 0;
      assert.equal(
        Boolean(renderer.scene.getObjectByName('backdrop:clockloft:shafts')), addedCalls === 1,
        `${id} light shafts`,
      );
      assert.equal(disposed.length, 0,
        `no asset dispose on loading ${id}: ${disposed.slice(0, 3).join(', ')}`);

      const prev = makeState(makeConfig(arena));
      prev.tick = round * 10;
      renderer.render({ prev: null, curr: prev, alpha: 0, events: [], dtMs: 0 });
      assert.deepEqual(renderer.tracker.counts(), afterLoad, `${id} intact tracker counts`);
      assert.equal(
        countTotalCalls(renderer.scene), BASE_DRAW_CALLS[id].intact + addedCalls,
        `${id} intact draw calls`,
      );

      const heavyDef = arena.solids.find(
        (def) => def.destructible && def.coverClass === 'heavy',
      );
      assert.ok(heavyDef, `${id} has a heavy pillar to break`);
      const cracked = cloneState(prev);
      cracked.tick = prev.tick + 1;
      setSolidStage(cracked, heavyDef.id, 'cracked');
      renderer.render({ prev, curr: cracked, alpha: 0, events: [], dtMs: 0 });
      assert.deepEqual(renderer.tracker.counts(), afterLoad, `${id} cracked tracker counts`);
      assert.equal(
        countTotalCalls(renderer.scene), BASE_DRAW_CALLS[id].cracked + addedCalls,
        `${id} cracked draw calls`,
      );

      const gone = cloneState(cracked);
      gone.tick = cracked.tick + 1;
      setSolidStage(gone, heavyDef.id, 'gone');
      renderer.render({ prev: cracked, curr: gone, alpha: 0, events: [], dtMs: 16 });
      assert.deepEqual(renderer.tracker.counts(), afterLoad, `${id} gone tracker counts`);
      assert.equal(
        countTotalCalls(renderer.scene), BASE_DRAW_CALLS[id].gone + addedCalls,
        `${id} gone draw calls`,
      );
      assert.equal(disposed.length, 0,
        `no asset dispose while breaking ${id}: ${disposed.slice(0, 3).join(', ')}`);
    }
  }
  renderer.dispose();
  assert.deepEqual(renderer.tracker.counts(), { geometries: 0, materials: 0, textures: 0 });
  assert.equal(disposed.length, 0,
    `views disposed asset resources: ${disposed.slice(0, 3).join(', ')}`);
  cache.dispose();
});
