import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';

import { BOMB, BOMB_MINI } from '../../../src/contracts/constants.js';
import {
  createMatchRules, createSlots, solidBoxAt,
} from '../../../src/contracts/types.js';
import { getArena } from '../../../src/arenas/index.js';
import { createBot } from '../../../src/ai/index.js';
import { createSim } from '../../../src/sim/index.js';
import { THEMES } from '../../../src/art/themes.js';
import { bombGlow } from '../../../src/art/bombs.js';
import { topplePose } from '../../../src/art/cover.js';
import { V2_MANIFEST } from '../../../src/render/assets/manifest.js';
import { createAssetCache, meshOf } from '../../../src/render/assets/index.js';
import { createRenderer } from '../../../src/render/index.js';
import { createEnvironment } from '../../../src/render/environment.js';
import { createBombsView } from '../../../src/render/views/bombs.js';
import { createDestructionView } from '../../../src/render/views/destruction.js';
import {
  box, cloneState, makeArena, makeConfig, makeRichState, makeState, makeViewContext,
} from '../helpers/fixtures.js';
import { createFakeGlFactory } from '../helpers/fake-gl.js';
import { countTotalCalls } from '../helpers/draw-calls.js';
import { inspectScene } from '../perf/busiest-lib.js';
import { loadRealAssets } from '../assets/helpers.js';
import { solidState } from '../destruction/utils.js';

function near(actual, expected, message, slack = 1e-5) {
  assert.ok(Math.abs(actual - expected) <= slack, `${message}: ${actual} vs ${expected}`);
}

function flatArena() {
  return makeArena({
    solids: [box(1, 'floor', [-18, -1, -14], [18, 0, 14])],
    ramps: [], crates: [], hazards: [], props: [],
  });
}

function bombOf(id, variant, tier, x, z, extra = {}) {
  const radius = variant === 'mini' ? BOMB_MINI.radius : BOMB.radius[tier - 1];
  const blastRadius = variant === 'mini' ? BOMB_MINI.blastRadius : BOMB.blastRadius[tier - 1];
  return {
    id, ownerId: 0, tier, variant, phase: 'resting', pos: { x, y: radius, z },
    vel: { x: 0, y: 0, z: 0 }, fuseTicks: 30, blastRadius, remote: false,
    carrierId: null, hops: 0, ...extra,
  };
}

function stateWith(arena, bombs) {
  const state = makeState(makeConfig(arena));
  state.bombs = bombs;
  return state;
}

function partMeshes(root, size, part) {
  const found = [];
  root.traverse((node) => {
    if (node.isInstancedMesh && node.userData.size === size && node.userData.part === part) {
      found.push(node);
    }
  });
  return found;
}

function activePart(root, size, part) {
  return partMeshes(root, size, part).find((mesh) => mesh.visible && mesh.count > 0) ?? null;
}

function v1Part(root, size, part) {
  return partMeshes(root, size, part).find((mesh) => mesh.userData.asset !== true) ?? null;
}

function v2Part(root, size, part) {
  return partMeshes(root, size, part).find((mesh) => mesh.userData.asset === true) ?? null;
}

function instanceScale(mesh, i = 0) {
  const m = mesh.instanceMatrix.array;
  const at = i * 16;
  return Math.hypot(m[at], m[at + 1], m[at + 2]);
}

function instancePosition(mesh, i = 0) {
  const m = mesh.instanceMatrix.array;
  const at = i * 16;
  return { x: m[at + 12], y: m[at + 13], z: m[at + 14] };
}

function contextWith(cache) {
  const context = makeViewContext();
  if (cache) context.scene.userData.frAssets = cache;
  return context;
}

/** World-space AABB of a mesh's unit-box transform. */
function transformedBox(mesh) {
  const matrix = new THREE.Matrix4().compose(
    mesh.position,
    new THREE.Quaternion().setFromEuler(mesh.rotation),
    mesh.scale,
  );
  const min = { x: Infinity, y: Infinity, z: Infinity };
  const max = { x: -Infinity, y: -Infinity, z: -Infinity };
  const point = new THREE.Vector3();
  for (const x of [-0.5, 0.5]) {
    for (const y of [-0.5, 0.5]) {
      for (const z of [-0.5, 0.5]) {
        point.set(x, y, z).applyMatrix4(matrix);
        min.x = Math.min(min.x, point.x);
        min.y = Math.min(min.y, point.y);
        min.z = Math.min(min.z, point.z);
        max.x = Math.max(max.x, point.x);
        max.y = Math.max(max.y, point.y);
        max.z = Math.max(max.z, point.z);
      }
    }
  }
  return { min, max };
}

function findBatch(root, predicate) {
  return root.children.find(
    (node) => node.isBatchedMesh === true && predicate(node),
  ) ?? null;
}

function boxSize(box) {
  return {
    x: box.max.x - box.min.x,
    y: box.max.y - box.min.y,
    z: box.max.z - box.min.z,
  };
}

function setSolid(state, id, stage, over = {}) {
  state.solids = state.solids.map((solid) => (
    solid.id === id ? solidState(id, stage, over) : solid
  ));
}

test('V2 bombs replace tiers 1-3 while Mini stays V1', async () => {
  const cache = await loadRealAssets();
  cache.latch();
  const arena = flatArena();
  const state = stateWith(arena, [
    bombOf(1, 'mini', 1, -6, 0),
    bombOf(2, 'standard', 1, -2, 0, { remote: true }),
    bombOf(3, 'standard', 2, 2, 0),
    bombOf(4, 'standard', 3, 6, 0),
  ]);
  const context = contextWith(cache);
  const view = createBombsView(context.ctx);
  view.load(arena, THEMES.mossgear);
  view.update({
    prev: null, curr: state, alpha: 1, events: [], dtMs: 0,
    zoom: 0.5, pixelsPerMetreAt: () => 10000,
  });

  // Mini keeps its V1 mesh.
  const miniBody = v1Part(view.root, 'mini', 'body');
  assert.ok(miniBody && miniBody.count === 1 && miniBody.visible);
  assert.equal(v2Part(view.root, 'mini', 'body'), null);

  for (const tier of [1, 2, 3]) {
    const key = `tier${tier}`;
    for (const v1 of partMeshes(view.root, key, 'body')) {
      if (v1.userData.asset !== true) {
        assert.equal(v1.count, 0, `${key} V1 body stays empty`);
        assert.equal(v1.visible, false);
      }
    }
    for (const part of ['body', 'fuse', 'spark']) {
      const mesh = v2Part(view.root, key, part);
      assert.ok(mesh, `${key} V2 ${part} exists`);
      assert.equal(mesh.count, 1, `${key} V2 ${part} drawn`);
      assert.equal(mesh.visible, true);
      assert.equal(mesh.frustumCulled, false);
      const assetMesh = meshOf(
        cache,
        `bomb.tier${tier}`,
        `SM_Bomb_Tier${tier}_${part[0].toUpperCase()}${part.slice(1)}`,
      );
      assert.equal(mesh.geometry, assetMesh.geometry, `${key} ${part} uses asset geometry`);
      assert.notEqual(mesh.material, assetMesh.material, `${key} uses a cloned material`);
      assert.equal(mesh.material.map, assetMesh.material.map, 'assets maps stay on the clone');
    }
    const body = v2Part(view.root, key, 'body');
    const fuse = v2Part(view.root, key, 'fuse');
    const spark = v2Part(view.root, key, 'spark');
    assert.equal(body.material, fuse.material);
    assert.equal(body.material, spark.material);
    assert.ok(v2Part(view.root, key, 'body').userData.body);
    assert.ok(spark.userData.glow);
    assert.ok(v2Part(view.root, key, 'remote').userData.remoteOnly);
  }

  // Remote only draws for remote bombs.
  assert.equal(v2Part(view.root, 'tier1', 'remote').count, 1);
  assert.equal(v2Part(view.root, 'tier2', 'remote').count, 0);
  assert.equal(v2Part(view.root, 'tier3', 'remote').count, 0);

  // The instance matrix is the bomb position and drawScale x the file world matrix.
  const tier2Body = v2Part(view.root, 'tier2', 'body');
  const assetTier2 = cache.get('bomb.tier2').scene;
  assetTier2.updateMatrixWorld(true);
  const bodyNode = meshOf(cache, 'bomb.tier2', 'SM_Bomb_Tier2_Body');
  const pos = instancePosition(tier2Body);
  assert.ok(Math.abs(pos.x - 2) < 1e-5 && Math.abs(pos.z) < 1e-5);
  const scale = instanceScale(tier2Body);
  const nodeScale = bodyNode.matrixWorld.getMaxScaleOnAxis();
  assert.ok(Math.abs(scale - 1 * nodeScale) < 1e-5);

  view.dispose();
  context.dispose();
  assert.deepEqual(context.tracker.counts(), { geometries: 0, materials: 0, textures: 0 });
  cache.dispose();
});

test('one missing bomb asset falls back to V1 for that size only', async () => {
  const manifest = {
    version: 1,
    assets: V2_MANIFEST.assets.filter((entry) => entry.id !== 'bomb.tier2'),
  };
  const cache = await loadRealAssets(manifest);
  cache.latch();
  const arena = flatArena();
  const state = stateWith(arena, [
    bombOf(1, 'standard', 1, -2, 0),
    bombOf(2, 'standard', 2, 0, 0),
    bombOf(3, 'standard', 3, 2, 0),
  ]);
  const context = contextWith(cache);
  const view = createBombsView(context.ctx);
  view.load(arena, THEMES.mossgear);
  view.update({
    prev: null, curr: state, alpha: 1, events: [], dtMs: 0,
    zoom: 0.5, pixelsPerMetreAt: () => 10000,
  });
  assert.equal(v1Part(view.root, 'tier1', 'body').count, 0);
  assert.equal(v2Part(view.root, 'tier1', 'body').count, 1);
  assert.equal(v1Part(view.root, 'tier2', 'body').count, 1);
  assert.equal(v1Part(view.root, 'tier2', 'body').visible, true);
  assert.equal(v2Part(view.root, 'tier2', 'body'), null);
  assert.equal(v1Part(view.root, 'tier3', 'body').count, 0);
  assert.equal(v2Part(view.root, 'tier3', 'body').count, 1);
  view.dispose();
  context.dispose();
  assert.deepEqual(context.tracker.counts(), { geometries: 0, materials: 0, textures: 0 });
  cache.dispose();
});

test('a scene null asset keeps V1 and the spark pulses independently', async () => {
  const cache = await loadRealAssets();
  // Replace one latched asset with a null scene through a wrapper cache.
  const wrapped = {
    get(id) {
      if (id === 'bomb.tier3') return { id, scene: null, animations: [] };
      return cache.get(id);
    },
  };
  cache.latch();
  const arena = flatArena();
  const state = stateWith(arena, [
    bombOf(1, 'standard', 3, 0, 0),
    bombOf(2, 'standard', 2, 4, 0, { fuseTicks: 60 }),
  ]);
  const context = contextWith(wrapped);
  const view = createBombsView(context.ctx);
  view.load(arena, THEMES.mossgear);
  view.update({
    prev: null, curr: state, alpha: 1, events: [], dtMs: 0,
    zoom: 0.5, pixelsPerMetreAt: () => 10000,
  });
  assert.equal(v1Part(view.root, 'tier3', 'body').count, 1);
  assert.equal(v2Part(view.root, 'tier3', 'body'), null);

  const body = v2Part(view.root, 'tier2', 'body');
  const spark = v2Part(view.root, 'tier2', 'spark');
  const glow = bombGlow('standard', 2, 60, 0);
  const pulse = 0.78 + 0.44 * glow;
  const sparkScale = instanceScale(spark);
  const bodyScale = instanceScale(body);
  assert.ok(Math.abs(sparkScale - bodyScale * pulse) < 1e-5, 'spark pulse scales its matrix');
  assert.ok(Math.abs(pulse - 1) > 0.05, 'the pulse is not at rest in this frame');
  const tip = new THREE.Vector3().setFromMatrixPosition(
    meshOf(cache, 'bomb.tier2', 'SM_Bomb_Tier2_Spark').matrixWorld,
  );
  const at = instancePosition(spark);
  const centre = state.bombs[1].pos;
  for (const axis of ['x', 'y', 'z']) {
    near(at[axis], centre[axis] + tip[axis], `the pulsing spark stays on the fuse tip, ${axis}`);
  }
  view.dispose();
  context.dispose();
  assert.deepEqual(context.tracker.counts(), { geometries: 0, materials: 0, textures: 0 });
  cache.dispose();
});

test('V2 crate draws whole, damaged and gone states without a crateCrack', async () => {
  const cache = await loadRealAssets();
  cache.latch();
  const arena = makeArena({
    solids: [],
    ramps: [],
    crates: [{ id: 1, pos: { x: 0, y: 0, z: 0 }, loot: null, maxHp: 2 }],
    hazards: [],
    props: [],
  });
  const config = makeConfig(arena);
  const context = contextWith(cache);
  const view = createDestructionView(context.ctx);
  view.load(arena, THEMES.mossgear);

  const crateBatch = findBatch(view.root, (node) => node.name === 'crate:batch');
  const crackBatch = findBatch(view.root, (node) => node.name === 'solidCrack:batch');
  assert.ok(crateBatch && crackBatch);
  const whole = meshOf(cache, 'crate', 'SM_Crate_Wood');
  const damaged = meshOf(cache, 'crate', 'SM_Crate_Wood_Dmg1');
  assert.equal(crateBatch.material, whole.material, 'crate batch uses the asset material');
  assert.equal(crateBatch._geometryInfo[0].vertexCount, whole.geometry.index.count);
  assert.equal(crateBatch._geometryInfo[1].vertexCount, damaged.geometry.index.count);
  const wholeSize = boxSize(crateBatch._geometryInfo[0].boundingBox);
  const damagedSize = boxSize(crateBatch._geometryInfo[1].boundingBox);
  for (const size of [wholeSize, damagedSize]) {
    assert.ok(Math.abs(size.x - 1) < 1e-5 && Math.abs(size.y - 1) < 1e-5
      && Math.abs(size.z - 1) < 1e-5, 'crate asset geometry is a unit box');
  }

  const state = makeState(config);
  state.crates[0].alive = true;
  state.crates[0].hp = 2;
  view.update({ prev: null, curr: state, alpha: 0, events: [], dtMs: 0 });
  const source = view.root.getObjectByName('crate:1');
  assert.equal(crateBatch.visible, true);
  assert.equal(crateBatch.getGeometryIdAt(0), 0, 'whole crate uses SM_Crate_Wood');
  assert.equal(crateBatch.getGeometryIdAt(1), -1);
  assert.equal(source.children.find((child) => child.userData?.part === 'crateCrack').visible, false);
  assert.equal(crackBatch.visible, false, 'whole crate draws no crack');

  const hurt = cloneState(state);
  hurt.crates[0].hp = 1;
  view.update({ prev: cloneState(state), curr: hurt, alpha: 0, events: [], dtMs: 0 });
  assert.equal(hurt.crates[0].alive, true);
  assert.equal(crateBatch.visible, true);
  assert.equal(crateBatch.getGeometryIdAt(0), 1, 'damaged crate uses SM_Crate_Wood_Dmg1');
  assert.equal(source.children.find((child) => child.userData?.part === 'crateCrack').visible, false);
  assert.equal(crackBatch.visible, false, 'damaged crate draws no crateCrack');

  const gone = cloneState(hurt);
  gone.crates[0].alive = false;
  view.update({ prev: cloneState(hurt), curr: gone, alpha: 0, events: [], dtMs: 0 });
  assert.equal(crateBatch.visible, false, 'gone crate is not drawn');
  assert.equal(source.visible, false);
  assert.equal(crackBatch.visible, false);

  view.dispose();
  context.dispose();
  assert.deepEqual(context.tracker.counts(), { geometries: 0, materials: 0, textures: 0 });
  cache.dispose();
});

test('mossgear pillar uses the asset, skips bands and topples inside its box', async () => {
  const cache = await loadRealAssets();
  cache.latch();
  const pillar = box(15, 'pillar', [7.2, 1.2, 2.4], [8, 4.2, 3.2], true, { coverClass: 'heavy' });
  const light = box(14, 'crumble', [-1.5, 4.35, -6], [1.5, 4.5, 6], true, { coverClass: 'light' });
  const arena = makeArena({
    id: 'mossgear',
    solids: [box(1, 'floor', [-16, -1, -16], [16, 0, 16]), pillar, light],
    ramps: [], crates: [], hazards: [], props: [],
  });
  const config = makeConfig(arena);
  const context = contextWith(cache);
  const view = createDestructionView(context.ctx);
  view.load(arena, THEMES.mossgear);

  const pillarAsset = meshOf(cache, 'mossgear.pillar', 'SM_Mossgear_Pillar');
  const pillarBatch = findBatch(
    view.root, (node) => node.name === 'destructible:batch:destructibleHeavySolid',
  );
  const bands = view.root.children.find((node) => node.userData?.batch === 'heavyBands');
  assert.ok(pillarBatch && bands);
  assert.equal(pillarBatch.material, pillarAsset.material, 'pillar batch uses the asset material');
  assert.equal(
    pillarBatch._geometryInfo[0].vertexCount,
    pillarAsset.geometry.index.count,
    'pillar copies the asset geometry',
  );
  for (const info of pillarBatch._geometryInfo.slice(0, 2)) {
    const size = boxSize(info.boundingBox);
    assert.ok(Math.abs(size.x - 1) < 1e-5 && Math.abs(size.y - 1) < 1e-5
      && Math.abs(size.z - 1) < 1e-5, 'pillar asset is scaled to a unit box');
  }

  const state = makeState(config);
  view.update({ prev: null, curr: state, alpha: 0, events: [], dtMs: 0 });
  const mesh = view.root.getObjectByName('destructible:15');
  assert.equal(mesh.userData.stage, 'intact');
  assert.ok(Math.abs(mesh.scale.x - 0.8) < 1e-6 && Math.abs(mesh.scale.y - 3) < 1e-6);
  assert.equal(bands.count, 0, 'the pillar asset has no heavyBand overlay');
  assert.equal(bands.visible, false);
  assert.equal(pillarBatch.visible, true);
  assert.equal(pillarBatch.getGeometryIdAt(0), 0);

  const cracked = cloneState(state);
  setSolid(cracked, 15, 'cracked');
  view.update({ prev: cloneState(state), curr: cracked, alpha: 0, events: [], dtMs: 0 });
  assert.equal(mesh.userData.stage, 'cracked');
  assert.equal(pillarBatch.getGeometryIdAt(0), 1, 'cracked pillar uses the second mapped geometry');
  assert.equal(mesh.children.find((child) => child.userData?.part === 'solidCrack').visible, true);
  assert.equal(bands.count, 0);

  const warning = cloneState(state);
  setSolid(warning, 15, 'warning', { toppleDir: '+x', ticks: 0 });
  view.update({ prev: cloneState(state), curr: warning, alpha: 0, events: [], dtMs: 0 });
  const chevrons = view.root.children.find((node) => node.userData?.batch === 'warningChevrons');
  assert.ok(chevrons && chevrons.visible && chevrons.count > 0, 'chevrons stay');
  assert.equal(mesh.children.find((child) => child.userData?.part === 'solidOutline').visible, true);
  assert.equal(bands.count, 0);

  const toppled = cloneState(state);
  setSolid(toppled, 15, 'toppled', { toppleDir: '+x', ticks: 0 });
  view.update({ prev: cloneState(state), curr: toppled, alpha: 0, events: [], dtMs: 0 });
  assert.equal(mesh.userData.toppled, true);
  const pose = topplePose(pillar, { ticks: 0, toppleDir: '+x' }, 0);
  assert.ok(Math.abs(mesh.position.x - pose.x) < 1e-9);
  assert.ok(Math.abs(mesh.position.y - pose.y) < 1e-9);
  assert.ok(Math.abs(mesh.rotation.z - pose.rotationZ) < 1e-9);
  assert.ok(Math.abs(mesh.scale.y - pose.scaleY) < 1e-9);
  const target = solidBoxAt(pillar, { stage: 'toppled', toppleDir: '+x' });
  const fitted = transformedBox(mesh);
  for (const axis of ['x', 'y', 'z']) {
    assert.ok(Math.abs(fitted.min[axis] - target.min[axis]) < 1e-5, `min ${axis} fits`);
    assert.ok(Math.abs(fitted.max[axis] - target.max[axis]) < 1e-5, `max ${axis} fits`);
  }
  assert.equal(bands.count, 0);

  view.dispose();
  context.dispose();
  assert.deepEqual(context.tracker.counts(), { geometries: 0, materials: 0, textures: 0 });
  cache.dispose();
});

test('a pillar outside mossgear and a missing crate asset stay V1', async () => {
  const cache = await loadRealAssets();
  cache.latch();
  const pillar = box(15, 'pillar', [7.2, 1.2, 2.4], [8, 4.2, 3.2], true, { coverClass: 'heavy' });
  const arena = makeArena({
    id: 'graybox',
    solids: [box(1, 'floor', [-16, -1, -16], [16, 0, 16]), pillar],
    ramps: [],
    crates: [{ id: 1, pos: { x: 0, y: 0, z: 0 }, loot: null, maxHp: 1 }],
    hazards: [], props: [],
  });
  const config = makeConfig(arena);
  const context = contextWith(cache);
  const view = createDestructionView(context.ctx);
  view.load(arena, THEMES.graybox);
  const state = makeState(config);
  view.update({ prev: null, curr: state, alpha: 0, events: [], dtMs: 0 });
  const pillarBatch = findBatch(
    view.root, (node) => node.name === 'destructible:batch:destructibleHeavySolid',
  );
  assert.ok(pillarBatch);
  assert.equal(pillarBatch.material.name, 'destructibleHeavySolid');
  assert.equal(pillarBatch._geometryInfo[0].vertexCount, 36, 'V1 unit box is not the pillar asset');
  const bands = view.root.children.find((node) => node.userData?.batch === 'heavyBands');
  assert.equal(bands.count, 2, 'V1 pillar keeps its two bands');
  view.dispose();
  context.dispose();
  cache.dispose();

  const crateOnly = await loadRealAssets({
    version: 1,
    assets: V2_MANIFEST.assets.filter((entry) => entry.id !== 'crate'),
  });
  crateOnly.latch();
  const crateArena = makeArena({
    solids: [], ramps: [],
    crates: [{ id: 1, pos: { x: 0, y: 0, z: 0 }, loot: null, maxHp: 1 }],
    hazards: [], props: [],
  });
  const crateContext = contextWith(crateOnly);
  const crateView = createDestructionView(crateContext.ctx);
  crateView.load(crateArena, THEMES.graybox);
  const crateState = makeState(makeConfig(crateArena));
  crateView.update({ prev: null, curr: crateState, alpha: 0, events: [], dtMs: 0 });
  const crateBatch = findBatch(crateView.root, (node) => node.name === 'crate:batch');
  assert.equal(crateBatch.material.name, 'destructionCrate', 'missing crate asset stays V1');
  assert.equal(crateBatch._geometryInfo[0].vertexCount, 36);
  crateView.dispose();
  crateContext.dispose();
  assert.deepEqual(crateContext.tracker.counts(), { geometries: 0, materials: 0, textures: 0 });
  crateOnly.dispose();
});

test('environment bakes a dome and sun with sigma 0.03 and disposes its helpers', () => {
  const fakeGl = {};
  const disposed = [];
  let capturedScene = null;
  let capturedSigma = null;
  let capturedGl = null;
  let capturedChildCount = 0;
  let generatorDisposed = 0;
  const target = { texture: { isTexture: true }, dispose() { disposed.push('target'); } };
  let dome = null;
  let sun = null;
  const env = createEnvironment(fakeGl, {
    makeGenerator: (gl) => {
      capturedGl = gl;
      return {
        fromScene(scene, sigma) {
          capturedScene = scene;
          capturedSigma = sigma;
          capturedChildCount = scene.children.length;
          for (const child of scene.children) {
            if (!child.isMesh) continue;
            if (child.name === 'environmentDome') dome = child;
            if (child.name === 'environmentSun') sun = child;
            child.geometry.addEventListener('dispose', () => disposed.push(`geom:${child.name}`));
            child.material.addEventListener('dispose', () => disposed.push(`mat:${child.name}`));
          }
          return target;
        },
        dispose() { generatorDisposed += 1; },
      };
    },
  });
  assert.ok(env);
  assert.equal(capturedGl, fakeGl);
  assert.equal(capturedSigma, 0.03);
  assert.equal(env.texture, target.texture);
  assert.equal(capturedChildCount, 2);
  assert.ok(capturedScene);
  assert.ok(dome && sun);

  assert.ok(dome.material.isMeshBasicMaterial);
  assert.equal(dome.material.side, THREE.BackSide);
  assert.equal(dome.material.vertexColors, true);
  assert.equal(dome.geometry.parameters.radius, 10);
  const position = dome.geometry.getAttribute('position');
  const color = dome.geometry.getAttribute('color');
  assert.ok(color && color.itemSize === 3);
  const low = new THREE.Color('#5E7F62');
  const high = new THREE.Color('#D6ECFF');
  const mixed = new THREE.Color();
  let tMin = 1;
  let tMax = 0;
  for (let i = 0; i < position.count; i += 1) {
    const y = position.getY(i) / 10;
    const raw = Math.min(1, Math.max(0, (y + 0.25) / 0.65));
    const t = raw * raw * (3 - 2 * raw);
    tMin = Math.min(tMin, t);
    tMax = Math.max(tMax, t);
    mixed.copy(low).lerp(high, t);
    near(color.getX(i), mixed.r, 'dome r');
    near(color.getY(i), mixed.g, 'dome g');
    near(color.getZ(i), mixed.b, 'dome b');
  }
  assert.ok(tMin === 0 && tMax === 1, 'gradient reaches both ends');

  assert.ok(sun.material.isMeshBasicMaterial);
  assert.equal(sun.geometry.parameters.radius, 2.2);
  near(sun.position.x, 4, 'sun x');
  near(sun.position.y, 7, 'sun y');
  near(sun.position.z, 3, 'sun z');
  near(sun.material.color.r, 9, 'sun r');
  near(sun.material.color.g, 8.4, 'sun g');
  near(sun.material.color.b, 7, 'sun b');

  assert.ok(disposed.includes('geom:environmentDome'));
  assert.ok(disposed.includes('mat:environmentDome'));
  assert.ok(disposed.includes('geom:environmentSun'));
  assert.ok(disposed.includes('mat:environmentSun'));
  assert.equal(generatorDisposed, 1);
  assert.equal(disposed.includes('target'), false, 'target lives until dispose()');
  env.dispose();
  env.dispose();
  assert.equal(disposed.filter((entry) => entry === 'target').length, 1);
});

test('environment returns null on any error, as with the fake gl', () => {
  const fakeGl = createFakeGlFactory().gl;
  assert.equal(createEnvironment(null), null);
  assert.equal(createEnvironment(fakeGl), null);
  let generatorDisposed = 0;
  const throwing = createEnvironment(fakeGl, {
    makeGenerator: () => ({
      fromScene() { throw new Error('cannot bake'); },
      dispose() { generatorDisposed += 1; },
    }),
  });
  assert.equal(throwing, null);
  assert.equal(generatorDisposed, 1);
  let badTargetDisposed = 0;
  const noTexture = createEnvironment(fakeGl, {
    makeGenerator: () => ({
      fromScene() { return { dispose() { badTargetDisposed += 1; } }; },
      dispose() {},
    }),
  });
  assert.equal(noTexture, null);
  assert.equal(badTargetDisposed, 1);
});

test('V2 light applies its values once, keeps the key light and disposes the target', async () => {
  const cache = await loadRealAssets();
  const arena = makeArena();
  const fake = createFakeGlFactory();
  const calls = [];
  const envTexture = { isTexture: true, name: 'fakeEnvironment' };
  let envDisposed = 0;
  const renderer = createRenderer({
    glFactory: fake.factory,
    assets: cache,
    makeEnvironment: (gl) => {
      calls.push(gl);
      return { texture: envTexture, dispose() { envDisposed += 1; } };
    },
  });
  const hemisphere = renderer.scene.getObjectByName('hemisphere');
  const key = renderer.scene.getObjectByName('key');
  const keyColor = key.color.getHexString();
  const keyIntensity = key.intensity;
  assert.equal(renderer.scene.environment, null);
  assert.equal(renderer.scene.environmentIntensity, 1);
  assert.equal(hemisphere.intensity, 1.15);

  renderer.loadArena(arena);
  assert.equal(calls.length, 1);
  assert.equal(calls[0], fake.gl);
  assert.equal(renderer.scene.environment, envTexture);
  assert.equal(renderer.scene.environmentIntensity, 0.3);
  assert.equal(hemisphere.intensity, 0.4);
  assert.equal(key.color.getHexString(), keyColor, 'key light colour unchanged');
  assert.equal(key.intensity, keyIntensity, 'key light intensity unchanged');

  renderer.loadArena(arena);
  assert.equal(calls.length, 1, 'environment is created once');
  assert.equal(renderer.scene.environment, envTexture);
  assert.equal(renderer.scene.environmentIntensity, 0.3);
  assert.equal(hemisphere.intensity, 0.4);

  renderer.dispose();
  assert.equal(envDisposed, 1);
  assert.equal(renderer.scene.environment, null);
  renderer.dispose();
  assert.equal(envDisposed, 1);
});

test('a null environment falls back to V1 light levels', async () => {
  const arena = makeArena({ id: 'mossgear' });
  const cache = await loadRealAssets();
  let calls = 0;
  const renderer = createRenderer({
    glFactory: createFakeGlFactory().factory,
    assets: cache,
    makeEnvironment: () => { calls += 1; return null; },
  });
  renderer.loadArena(arena);
  assert.equal(calls, 1);
  assert.equal(renderer.scene.environment, null);
  assert.equal(renderer.scene.environmentIntensity, 1);
  assert.equal(renderer.scene.getObjectByName('hemisphere').intensity, 1.15);
  renderer.loadArena(arena);
  assert.equal(calls, 1);
  renderer.dispose();

  const cache2 = await loadRealAssets();
  const realFake = createRenderer({
    glFactory: createFakeGlFactory().factory, assets: cache2,
  });
  assert.doesNotThrow(() => realFake.loadArena(arena));
  assert.equal(realFake.scene.environment, null);
  assert.equal(realFake.scene.environmentIntensity, 1);
  assert.equal(realFake.scene.getObjectByName('hemisphere').intensity, 1.15);
  realFake.dispose();
});

test('V1 with no assets, assets null or an empty cache never creates an environment', async () => {
  let calls = 0;
  const makeEnvironment = () => {
    calls += 1;
    return { texture: { isTexture: true }, dispose() {} };
  };
  const arena = getArena('mossgear');
  const plain = createRenderer({
    glFactory: createFakeGlFactory().factory, makeEnvironment,
  });
  const nullAssets = createRenderer({
    glFactory: createFakeGlFactory().factory, assets: null, makeEnvironment,
  });
  const emptyCache = createAssetCache({
    manifest: { version: 1, assets: [] },
    loadBytes: () => { throw new Error('empty manifest'); },
    parse: () => { throw new Error('empty manifest'); },
    warn: () => {},
  });
  await emptyCache.preload();
  const empty = createRenderer({
    glFactory: createFakeGlFactory().factory, assets: emptyCache, makeEnvironment,
  });
  for (const renderer of [plain, nullAssets, empty]) {
    renderer.loadArena(arena);
    assert.equal(renderer.scene.environment, null);
    assert.equal(renderer.scene.environmentIntensity, 1);
    assert.equal(renderer.scene.getObjectByName('hemisphere').intensity, 1.15);
  }
  assert.equal(calls, 0, 'no V2 environment in V1');
  plain.dispose();
  nullAssets.dispose();
  empty.dispose();
});

test('assets null gives V1 calls and tracker counts', () => {
  const arena = getArena('mossgear');
  const plain = createRenderer({ glFactory: createFakeGlFactory().factory });
  const nullAssets = createRenderer({
    glFactory: createFakeGlFactory().factory, assets: null,
  });
  plain.loadArena(arena);
  nullAssets.loadArena(arena);
  plain.resize(1280, 720, 1);
  nullAssets.resize(1280, 720, 1);
  const state = makeRichState(makeConfig(arena));
  const curr = cloneState(state);
  curr.tick = 101;
  for (let frame = 0; frame < 3; frame += 1) {
    const frameData = { prev: state, curr, alpha: 0, events: [], dtMs: 16.6667 };
    plain.render(frameData);
    nullAssets.render(frameData);
  }
  assert.equal(
    countTotalCalls(nullAssets.scene), countTotalCalls(plain.scene),
    'same draw and shadow calls as V1',
  );
  assert.deepEqual(nullAssets.tracker.counts(), plain.tracker.counts(), 'same tracker counts');
  assert.equal(nullAssets.gl.calls.render, plain.gl.calls.render);
  let v2Meshes = 0;
  nullAssets.scene.traverse((node) => {
    if (node.isMesh && (node.userData?.asset === true || node.userData?.type === 'arenaArt')) {
      v2Meshes += 1;
    }
  });
  assert.equal(v2Meshes, 0, 'no V2 mesh with assets null');
  plain.dispose();
  nullAssets.dispose();
  assert.deepEqual(nullAssets.tracker.counts(), { geometries: 0, materials: 0, textures: 0 });
});

test('300-tick bot match stays within V2 calls, arena calls and triangles', async () => {
  const arena = getArena('mossgear');
  const seed = 0x1234abcd;

  async function run(withAssets) {
    const sim = createSim({
      seed,
      arena,
      slots: createSlots(['bot', 'bot', 'bot', 'bot'], 'normal'),
      rules: createMatchRules({ chaos: 0 }),
      boss: null,
    });
    const bots = sim.getState().players.map((_, id) => createBot({
      playerId: id,
      difficulty: 'normal',
      seed: (Math.imul(seed + 1, 0x9e3779b1) + Math.imul(id + 1, 0x85ebca6b)) >>> 0,
      arena,
    }));
    const cache = withAssets ? await loadRealAssets() : null;
    const renderer = createRenderer({
      glFactory: createFakeGlFactory().factory,
      assets: cache,
    });
    renderer.loadArena(arena);
    renderer.resize(1280, 720, 1);
    const baseCounts = renderer.tracker.counts();
    let maxTotal = 0;
    let maxTriangles = 0;
    let maxArena = 0;
    let prev = structuredClone(sim.getState());
    for (let tick = 0; tick < 300; tick += 1) {
      const live = sim.getState();
      const inputs = live.players.map((_, id) => (bots[id] ? bots[id].think(live) : null));
      const events = sim.step(inputs);
      const curr = sim.getState();
      renderer.render({ prev, curr, alpha: 0, events, dtMs: 1000 / 60 });
      const sceneStats = inspectScene(renderer.scene);
      maxTotal = Math.max(maxTotal, countTotalCalls(renderer.scene));
      maxTriangles = Math.max(maxTriangles, sceneStats.triangles);
      maxArena = Math.max(maxArena, sceneStats.groups.arena);
      assert.deepEqual(
        renderer.tracker.counts(), baseCounts, `tracker counts constant at tick ${tick}`,
      );
      prev = structuredClone(curr);
    }
    renderer.dispose();
    assert.deepEqual(renderer.tracker.counts(), { geometries: 0, materials: 0, textures: 0 });
    if (cache) cache.dispose();
    return { maxTotal, maxTriangles, maxArena };
  }

  const v1 = await run(false);
  const v2 = await run(true);
  assert.ok(
    v2.maxTotal <= v1.maxTotal + 3,
    `V2 calls ${v2.maxTotal} exceed V1 ${v1.maxTotal} + 3`,
  );
  assert.ok(v2.maxArena <= 12, `arena group reached ${v2.maxArena} calls`);
  assert.ok(v2.maxTriangles < 300000, `frame triangles reached ${v2.maxTriangles}`);
});
