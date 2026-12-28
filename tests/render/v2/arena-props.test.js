import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';

import { ENUMS, MAX_PROPS, PROPS } from '../../../src/contracts/constants.js';
import { createMatchRules, createSlots, solidBoxAt } from '../../../src/contracts/types.js';
import { getArena } from '../../../src/arenas/index.js';
import { createBot } from '../../../src/ai/index.js';
import { createSim } from '../../../src/sim/index.js';
import { THEMES } from '../../../src/art/themes.js';
import { COVER_LOOK, topplePose } from '../../../src/art/cover.js';
import { createHazardMaterials, createPropMaterials } from '../../../src/art/props.js';
import { V2_MANIFEST, meshOf } from '../../../src/render/assets/index.js';
import { createRenderer } from '../../../src/render/index.js';
import { createDestructionView } from '../../../src/render/views/destruction.js';
import { createHazardsView } from '../../../src/render/views/hazards.js';
import {
  box, cloneState, makeArena, makeConfig, makeState, makeViewContext,
} from '../helpers/fixtures.js';
import { createFakeGlFactory } from '../helpers/fake-gl.js';
import { countTotalCalls } from '../helpers/draw-calls.js';
import { inspectScene } from '../perf/busiest-lib.js';
import { loadRealAssets } from '../assets/helpers.js';
import { solidState, transformedBox } from '../destruction/utils.js';

const ASKEW = (Math.PI / 180) * COVER_LOOK.askewDegrees;
const PROP_KINDS = Object.freeze(['barrel', 'crystal', 'mine']);
const PROP_MESHES = Object.freeze({
  barrel: 'SM_Prop_Barrel',
  crystal: 'SM_Prop_Crystal',
  mine: 'SM_Prop_Mine',
});
const PROP_GEOMETRY_NAMES = Object.freeze({
  barrel: 'propBarrelGeometry',
  crystal: 'propCrystalGeometry',
  mine: 'propMineGeometry',
});
const PAD_MESHES = Object.freeze({
  pad: 'SM_Hazard_BouncePad',
  spring: 'SM_Hazard_BounceSpring',
});
const KIT_PILLARS = Object.freeze({
  tidelock: Object.freeze({
    asset: 'tidelock.kit', mesh: 'SM_Tidelock_Pillar',
    size: Object.freeze({ x: 0.8, y: 1.5, z: 0.8 }), heavy: 4,
  }),
  cinderkettle: Object.freeze({
    asset: 'cinderkettle.kit', mesh: 'SM_Cinderkettle_Pillar',
    size: Object.freeze({ x: 2, y: 1.5, z: 0.6 }), heavy: 8,
  }),
  nullspire: Object.freeze({
    asset: 'nullspire.kit', mesh: 'SM_Nullspire_Pillar',
    size: Object.freeze({ x: 0.8, y: 1.5, z: 0.8 }), heavy: 6,
  }),
  wickwell: Object.freeze({
    asset: 'wickwell.kit', mesh: 'SM_Wickwell_Pillar',
    size: Object.freeze({ x: 0.8, y: 1.5, z: 0.8 }), heavy: 4,
  }),
  clockloft: Object.freeze({
    asset: 'clockloft.kit', mesh: 'SM_Clockloft_Pillar',
    size: Object.freeze({ x: 0.8, y: 1.5, z: 0.8 }), heavy: 4,
  }),
});

/** Identity assertion that cannot print a whole mesh, material or scene. */
function assertSame(actual, expected, message) {
  assert.ok(actual === expected, message);
}

function near(actual, expected, message, slack = 1e-5) {
  assert.ok(Math.abs(actual - expected) <= slack, `${message}: ${actual} vs ${expected}`);
}

function contextWith(assets) {
  const context = makeViewContext();
  if (assets) context.scene.userData.frAssets = assets;
  return context;
}

function findBatch(root, predicate) {
  return root.children.find(
    (node) => node.isBatchedMesh === true && predicate(node),
  ) ?? null;
}

function themeFor(id) {
  return THEMES[id] ?? THEMES.graybox;
}

function boxSize(boxValue) {
  return {
    x: boxValue.max.x - boxValue.min.x,
    y: boxValue.max.y - boxValue.min.y,
    z: boxValue.max.z - boxValue.min.z,
  };
}

function assertBoxClose(actual, expected, message, tolerance = 0.02) {
  for (const axis of ['x', 'y', 'z']) {
    assert.ok(
      Math.abs(actual.min[axis] - expected.min[axis]) <= tolerance,
      `${message} min ${axis}: ${actual.min[axis]} vs ${expected.min[axis]}`,
    );
    assert.ok(
      Math.abs(actual.max[axis] - expected.max[axis]) <= tolerance,
      `${message} max ${axis}: ${actual.max[axis]} vs ${expected.max[axis]}`,
    );
  }
}

function visibleBatchInstances(batch) {
  const instances = [];
  const matrix = new THREE.Matrix4();
  const point = new THREE.Vector3();
  for (let i = 0; i < batch.instanceCount; i += 1) {
    if (!batch.getVisibleAt(i)) continue;
    const geometryId = batch.getGeometryIdAt(i);
    const info = batch._geometryInfo[geometryId];
    if (!info || !info.boundingBox) {
      throw new Error(`batch ${batch.name}: geometry ${geometryId} has no bounding box`);
    }
    batch.getMatrixAt(i, matrix);
    const bounds = info.boundingBox;
    const min = { x: Infinity, y: Infinity, z: Infinity };
    const max = { x: -Infinity, y: -Infinity, z: -Infinity };
    for (const x of [bounds.min.x, bounds.max.x]) {
      for (const y of [bounds.min.y, bounds.max.y]) {
        for (const z of [bounds.min.z, bounds.max.z]) {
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
    instances.push({ instanceId: i, geometryId, box: { min, max } });
  }
  return instances;
}

function assertInstancesMatchBoxes(instances, expectedBoxes, message, tolerance = 0.02) {
  assert.equal(instances.length, expectedBoxes.length, `${message}: instance count`);
  const used = new Set();
  for (let index = 0; index < expectedBoxes.length; index += 1) {
    const expected = expectedBoxes[index];
    const match = instances.find((instance) => {
      if (used.has(instance.instanceId)) return false;
      return ['x', 'y', 'z'].every((axis) => (
        Math.abs(instance.box.min[axis] - expected.min[axis]) <= tolerance
        && Math.abs(instance.box.max[axis] - expected.max[axis]) <= tolerance
      ));
    });
    assert.ok(match, `${message}: instance for box ${index}`);
    used.add(match.instanceId);
  }
}

function setSolidStates(state, defs, stage, over = {}) {
  const ids = new Set(defs.map((def) => def.id));
  state.solids = state.solids.map((solid) => (
    ids.has(solid.id) ? solidState(solid.id, stage, over) : solid
  ));
  return state;
}

function lookOf(material) {
  return {
    color: material.color.getHexString(),
    emissive: material.emissive ? material.emissive.getHexString() : '000000',
    emissiveIntensity: Number.isFinite(material.emissiveIntensity)
      ? material.emissiveIntensity : null,
    roughness: Number.isFinite(material.roughness) ? material.roughness : null,
    metalness: Number.isFinite(material.metalness) ? material.metalness : null,
    transparent: material.transparent === true,
    opacity: material.opacity,
  };
}

function assertSameLook(actual, expected, message, includeIntensity = true) {
  assert.equal(actual.color, expected.color, `${message}.color`);
  assert.equal(actual.emissive, expected.emissive, `${message}.emissive`);
  if (expected.roughness !== null) near(actual.roughness, expected.roughness, `${message}.roughness`, 1e-9);
  if (expected.metalness !== null) near(actual.metalness, expected.metalness, `${message}.metalness`, 1e-9);
  assert.equal(actual.transparent, expected.transparent, `${message}.transparent`);
  near(actual.opacity, expected.opacity, `${message}.opacity`, 1e-9);
  if (includeIntensity && expected.emissiveIntensity !== null) {
    near(actual.emissiveIntensity, expected.emissiveIntensity, `${message}.emissiveIntensity`, 1e-9);
  }
}

function assertBatchColor(batch, geometryId, expectedColor, message) {
  const info = batch._geometryInfo[geometryId];
  const colors = batch.geometry.getAttribute('color');
  assert.ok(info && colors, `${message}: batch color attribute`);
  for (const vertex of [info.vertexStart, info.vertexStart + info.vertexCount - 1]) {
    near(colors.getX(vertex), expectedColor.r, `${message} r`, 1e-5);
    near(colors.getY(vertex), expectedColor.g, `${message} g`, 1e-5);
    near(colors.getZ(vertex), expectedColor.b, `${message} b`, 1e-5);
  }
}

function makePropArena(id) {
  return makeArena({
    id,
    solids: [box(1, 'floor', [-18, -1, -14], [18, 0, 14])],
    ramps: [],
    crates: [],
    hazards: [],
    props: PROP_KINDS.map((kind, index) => ({
      id: index + 1, kind, pos: { x: -2 + index * 2, y: 0, z: 0 },
    })),
  });
}

function dynamicPropState(arena, config, status, tick) {
  const state = makeState(config);
  const dynamicCount = MAX_PROPS - arena.props.length;
  for (let i = 0; i < dynamicCount; i += 1) {
    state.props.push({
      id: 1000 + i,
      kind: PROP_KINDS[i % PROP_KINDS.length],
      pos: { x: -12 + (i % 12) * 1.1, y: 0, z: i < 12 ? -6 : 6 },
      status: 'armed',
      ticks: 0,
    });
  }
  state.tick = tick;
  if (status !== 'armed') {
    state.props = state.props.map((prop) => ({ ...prop, status }));
  }
  return state;
}

function captureV1PropsLook() {
  const arena = makePropArena('graybox');
  const config = makeConfig(arena);
  const armedState = dynamicPropState(arena, config, 'armed', 0);
  const primedState = dynamicPropState(arena, config, 'primed', 12);
  const context = makeViewContext();
  const view = createDestructionView(context.ctx);
  view.load(arena, themeFor('graybox'));
  view.update({ prev: null, curr: armedState, alpha: 0, events: [], dtMs: 0 });
  const armedBatch = findBatch(view.root, (node) => node.name === 'destruction:props:armed');
  const primedBatch = findBatch(view.root, (node) => node.name === 'destruction:props:primed');
  const result = {
    armed: lookOf(armedBatch.material),
    primed: lookOf(primedBatch.material),
    primedBase: primedBatch.material.userData.baseEmissive,
    ring: lookOf(view.root.getObjectByName('propTriggerRing:3').material),
  };
  view.update({ prev: cloneState(armedState), curr: primedState, alpha: 0, events: [], dtMs: 0 });
  result.primedAtTick = lookOf(primedBatch.material);
  view.dispose();
  context.dispose();
  assert.deepEqual(context.tracker.counts(), { geometries: 0, materials: 0, textures: 0 });
  return result;
}

function makePadArena(id) {
  return makeArena({
    id,
    solids: [box(1, 'floor', [-18, -1, -14], [18, 0, 14])],
    ramps: [],
    crates: [],
    props: [],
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

function makeMixedArena(id) {
  return makeArena({
    id,
    solids: [
      box(1, 'floor', [-18, -1, -14], [18, 0, 14]),
      box(15, 'pillar', [7.2, 1.2, 2.4], [8, 2.7, 3.2], true, { coverClass: 'heavy' }),
    ],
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

function cacheWithoutMesh(cache, assetId, meshName) {
  return {
    get(id) {
      const asset = cache.get(id);
      if (!asset || id !== assetId) return asset;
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
    },
    latch() {
      cache.latch();
    },
    status() {
      return cache.status();
    },
  };
}

function inspectMixedView(assets, arena, expected, message) {
  const theme = themeFor(arena.id);
  const config = makeConfig(arena);
  const state = makeState(config);
  const context = contextWith(assets);
  const view = createDestructionView(context.ctx);
  const hazardsView = createHazardsView(context.ctx);
  view.load(arena, theme);
  hazardsView.load(arena, theme);
  view.update({ prev: null, curr: state, alpha: 0, events: [], dtMs: 0 });
  hazardsView.update({ prev: null, curr: state, alpha: 0, events: [], dtMs: 0 });

  const kit = KIT_PILLARS[arena.id];
  const kitMesh = expected.pillarV2 ? meshOf(assets, kit.asset, kit.mesh) : null;
  const pillarBatch = findBatch(
    view.root, (node) => node.name === 'destructible:batch:destructibleHeavySolid',
  );
  const bands = view.root.children.find((node) => node.userData?.batch === 'heavyBands');
  assert.ok(pillarBatch && bands, `${message} pillar batch and bands exist`);
  if (expected.pillarV2) {
    const kitGeometry = kitMesh.geometry;
    const kitCount = kitGeometry.index
      ? kitGeometry.index.count
      : kitGeometry.getAttribute('position').count;
    assertSame(pillarBatch.material, kitMesh.material, `${message} pillar uses kit material`);
    assert.equal(pillarBatch._geometryInfo[0].vertexCount, kitCount, `${message} pillar kit count`);
    assert.equal(bands.count, 0, `${message} V2 pillar has no bands`);
  } else {
    assert.equal(pillarBatch.material.name, 'destructibleHeavySolid', `${message} pillar V1 material`);
    assert.equal(pillarBatch._geometryInfo[0].vertexCount, 36, `${message} pillar V1 unit box`);
    assert.equal(bands.count, 2, `${message} V1 pillar keeps its bands`);
  }

  const propsSourceMesh = expected.propsV2
    ? meshOf(assets, 'props', PROP_MESHES.barrel)
    : expected.padsV2
      ? meshOf(assets, 'props', PAD_MESHES.pad)
      : null;
  const propsMaterial = propsSourceMesh?.material ?? null;
  for (let index = 0; index < PROP_KINDS.length; index += 1) {
    const kind = PROP_KINDS[index];
    const mesh = view.root.getObjectByName(`prop:${index + 1}`);
    assert.ok(mesh, `${message} ${kind} mesh exists`);
    if (expected.propsV2) {
      const assetMesh = meshOf(assets, 'props', PROP_MESHES[kind]);
      assertSame(mesh.geometry, assetMesh.geometry, `${message} ${kind} asset geometry`);
      assertSame(mesh.material.map, propsMaterial.map, `${message} ${kind} armed map`);
      assertSame(mesh.material.normalMap, propsMaterial.normalMap, `${message} ${kind} armed normalMap`);
    } else {
      assert.equal(mesh.geometry.name, PROP_GEOMETRY_NAMES[kind], `${message} ${kind} V1 geometry`);
      assertSame(mesh.material.map ?? null, null, `${message} ${kind} V1 map null`);
      assertSame(mesh.material.normalMap ?? null, null, `${message} ${kind} V1 normalMap null`);
    }
  }
  const armedBatch = findBatch(view.root, (node) => node.name === 'destruction:props:armed');
  assert.ok(armedBatch, `${message} armed prop batch exists`);
  if (expected.propsV2) {
    assertSame(armedBatch.material.map, propsMaterial.map, `${message} armed batch map`);
    assertSame(armedBatch.material.normalMap, propsMaterial.normalMap, `${message} armed batch normalMap`);
  } else {
    assertSame(armedBatch.material.map ?? null, null, `${message} armed batch V1 map null`);
    assertSame(armedBatch.material.normalMap ?? null, null, `${message} armed batch V1 normalMap null`);
    const poolProxy = view.root.getObjectByName('destruction:propPool')
      ?.children.find((child) => child.userData?.type === 'prop');
    assert.ok(poolProxy, `${message} pool proxy exists`);
    assert.equal(poolProxy.geometry.name, 'propBarrelGeometry', `${message} pool proxy V1 geometry`);
  }

  const pad = context.scene.getObjectByName('hazard:7:pad');
  const spring = context.scene.getObjectByName('hazard:7:spring');
  assert.ok(pad && spring, `${message} pad and spring exist`);
  if (expected.padsV2) {
    const padAsset = meshOf(assets, 'props', PAD_MESHES.pad);
    const springAsset = meshOf(assets, 'props', PAD_MESHES.spring);
    assertSame(pad.geometry, padAsset.geometry, `${message} pad asset geometry`);
    assertSame(spring.geometry, springAsset.geometry, `${message} spring asset geometry`);
    assertSame(pad.material.map, propsMaterial.map, `${message} pad map`);
    assertSame(pad.material.normalMap, propsMaterial.normalMap, `${message} pad normalMap`);
    assertSame(spring.material.map, propsMaterial.map, `${message} spring map`);
    assertSame(spring.material.normalMap, propsMaterial.normalMap, `${message} spring normalMap`);
  } else {
    assert.equal(pad.geometry.name, 'hazardBouncePad', `${message} pad V1 geometry`);
    assert.equal(spring.geometry.name, 'hazardBounceSpring', `${message} spring V1 geometry`);
    assertSame(pad.material.map ?? null, null, `${message} pad V1 map null`);
    assertSame(spring.material.map ?? null, null, `${message} spring V1 map null`);
  }

  view.dispose();
  hazardsView.dispose();
  context.dispose();
  assert.deepEqual(context.tracker.counts(), { geometries: 0, materials: 0, textures: 0 });
}

test('five arena kits replace heavy pillars, keep light decks V1 and topple in pose', async () => {
  const cache = await loadRealAssets();
  cache.latch();
  for (const [id, kit] of Object.entries(KIT_PILLARS)) {
    const arena = getArena(id);
    const theme = themeFor(id);
    const config = makeConfig(arena);
    const state = makeState(config);
    const context = contextWith(cache);
    const view = createDestructionView(context.ctx);
    view.load(arena, theme);

    const kitMesh = meshOf(cache, kit.asset, kit.mesh);
    assert.ok(kitMesh && kitMesh.geometry, `${id} kit pillar mesh exists`);
    const kitGeometry = kitMesh.geometry;
    const kitVertexCount = kitGeometry.index
      ? kitGeometry.index.count
      : kitGeometry.getAttribute('position').count;
    const heavyDefs = arena.solids.filter(
      (def) => def.destructible && def.coverClass === 'heavy',
    );
    const lightDefs = arena.solids.filter(
      (def) => def.destructible && (def.kind === 'bridge' || def.kind === 'crumble'),
    );
    assert.equal(heavyDefs.length, kit.heavy, `${id} heavy pillar count`);
    assert.ok(lightDefs.length > 0, `${id} has a light bridge or crumble deck`);

    const pillarBatch = findBatch(
      view.root, (node) => node.name === 'destructible:batch:destructibleHeavySolid',
    );
    assert.ok(pillarBatch, `${id} has a heavy pillar batch`);
    assertSame(pillarBatch.material, kitMesh.material, `${id} pillar batch uses the kit material`);
    assert.equal(pillarBatch._geometryInfo[0].vertexCount, kitVertexCount, `${id} kit geometry`);
    assert.equal(pillarBatch._geometryInfo[1].vertexCount, kitVertexCount, `${id} cracked kit`);
    for (const index of [0, 1]) {
      const size = boxSize(pillarBatch._geometryInfo[index].boundingBox);
      near(size.x, 1, `${id} pillar unit x`);
      near(size.y, 1, `${id} pillar unit y`);
      near(size.z, 1, `${id} pillar unit z`);
    }

    view.update({ prev: null, curr: state, alpha: 0, events: [], dtMs: 0 });
    const bands = view.root.children.find((node) => node.userData?.batch === 'heavyBands');
    assert.ok(bands, `${id} has a bands batch`);
    assert.equal(bands.count, 0, `${id} asset pillars draw no V1 bands`);
    assert.equal(bands.visible, false, `${id} bands hidden`);

    for (const def of lightDefs) {
      const mesh = view.root.getObjectByName(`destructible:${def.id}`);
      assert.ok(mesh, `${id} light solid ${def.id} exists`);
      assert.ok(
        mesh.geometry.name.startsWith('destructibleSlats'),
        `${id} light ${def.kind} keeps its V1 slat geometry`,
      );
      assert.equal(mesh.material.name, 'destructibleSlats', `${id} light ${def.kind} keeps V1 material`);
    }
    const slattedBatch = findBatch(
      view.root, (node) => node.name === 'destructible:batch:destructibleSlats',
    );
    if (slattedBatch) {
      assert.equal(slattedBatch.material.name, 'destructibleSlats', `${id} slatted batch stays V1`);
      const slatMesh = view.root.getObjectByName(`destructible:${lightDefs[0].id}`);
      const slatGeometry = slatMesh.geometry;
      const slatCount = slatGeometry.index
        ? slatGeometry.index.count
        : slatGeometry.getAttribute('position').count;
      assert.ok(
        slattedBatch._geometryInfo.some((info) => info.vertexCount === slatCount),
        `${id} slatted batch keeps the V1 slat geometry`,
      );
    }

    let instances = visibleBatchInstances(pillarBatch);
    assert.equal(instances.length, heavyDefs.length, `${id} intact pillars drawn`);
    for (const instance of instances) {
      assert.equal(instance.geometryId, 0, `${id} intact pillar uses the kit geometry`);
    }
    assertInstancesMatchBoxes(
      instances,
      heavyDefs.map((def) => ({ min: def.min, max: def.max })),
      `${id} intact pillars fit their solid boxes`,
    );

    const cracked = setSolidStates(cloneState(state), heavyDefs, 'cracked');
    view.update({ prev: cloneState(state), curr: cracked, alpha: 0, events: [], dtMs: 0 });
    for (const def of heavyDefs) {
      const mesh = view.root.getObjectByName(`destructible:${def.id}`);
      assert.equal(mesh.userData.stage, 'cracked', `${id} pillar ${def.id} cracked`);
      const crack = mesh.children.find((child) => child.userData?.part === 'solidCrack');
      assert.ok(crack && crack.visible, `${id} pillar ${def.id} shows its crack`);
    }
    instances = visibleBatchInstances(pillarBatch);
    assert.equal(instances.length, heavyDefs.length, `${id} cracked pillars drawn`);
    for (const instance of instances) {
      assert.equal(instance.geometryId, 1, `${id} cracked pillar uses the second mapped geometry`);
    }
    assertInstancesMatchBoxes(
      instances,
      heavyDefs.map((def) => transformedBox({
        x: (def.min.x + def.max.x) / 2,
        y: (def.min.y + def.max.y) / 2,
        z: (def.min.z + def.max.z) / 2,
        rotationX: 0,
        rotationY: 0,
        rotationZ: ASKEW,
        scaleX: def.max.x - def.min.x,
        scaleY: def.max.y - def.min.y,
        scaleZ: def.max.z - def.min.z,
      })),
      `${id} cracked pillars stay in V1 pose boxes`,
    );
    assert.equal(bands.count, 0, `${id} cracks draw no bands`);

    const dirs = ['+x', '-x', '+z', '-z'];
    const toppleDirs = new Map(heavyDefs.map((def, index) => [def.id, dirs[index % dirs.length]]));
    const warning = cloneState(state);
    warning.solids = warning.solids.map((solid) => (
      toppleDirs.has(solid.id)
        ? solidState(solid.id, 'warning', { toppleDir: toppleDirs.get(solid.id), ticks: 0 })
        : solid
    ));
    view.update({ prev: cloneState(cracked), curr: warning, alpha: 0, events: [], dtMs: 0 });
    const chevrons = view.root.children.find((node) => node.userData?.batch === 'warningChevrons');
    assert.ok(chevrons && chevrons.visible && chevrons.count > 0, `${id} warning chevrons stay`);
    for (const def of heavyDefs) {
      const mesh = view.root.getObjectByName(`destructible:${def.id}`);
      const outline = mesh.children.find((child) => child.userData?.part === 'solidOutline');
      assert.ok(outline && outline.visible, `${id} pillar ${def.id} warning outline`);
    }
    assertInstancesMatchBoxes(
      visibleBatchInstances(pillarBatch),
      heavyDefs.map((def) => transformedBox(
        topplePose(def, { ticks: 0, toppleDir: toppleDirs.get(def.id) }, 0),
      )),
      `${id} warning pillars stay in V1 pose boxes`,
    );
    assert.equal(bands.count, 0, `${id} warning draws no bands`);

    const toppled = cloneState(state);
    toppled.solids = toppled.solids.map((solid) => (
      toppleDirs.has(solid.id)
        ? solidState(solid.id, 'toppled', { toppleDir: toppleDirs.get(solid.id), ticks: 0 })
        : solid
    ));
    view.update({ prev: cloneState(warning), curr: toppled, alpha: 0, events: [], dtMs: 0 });
    for (const def of heavyDefs) {
      const mesh = view.root.getObjectByName(`destructible:${def.id}`);
      assert.equal(mesh.userData.toppled, true, `${id} pillar ${def.id} toppled`);
    }
    assertInstancesMatchBoxes(
      visibleBatchInstances(pillarBatch),
      heavyDefs.map((def) => transformedBox(
        topplePose(def, { ticks: 0, toppleDir: toppleDirs.get(def.id) }, 0),
      )),
      `${id} toppled pillars stay in V1 pose boxes`,
    );
    for (const def of heavyDefs) {
      const target = solidBoxAt(def, {
        stage: 'toppled', toppleDir: toppleDirs.get(def.id),
      });
      assert.ok(target !== null, `${id} toppled box ${def.id} exists`);
    }
    assert.equal(bands.count, 0, `${id} toppled draws no bands`);

    view.dispose();
    context.dispose();
    assert.deepEqual(context.tracker.counts(), { geometries: 0, materials: 0, textures: 0 });
  }
  cache.dispose();
});

test('props use props.web.glb in every arena with V1 armed and primed colours', async () => {
  const cache = await loadRealAssets();
  cache.latch();
  const assetMeshes = Object.fromEntries(
    PROP_KINDS.map((kind) => [kind, meshOf(cache, 'props', PROP_MESHES[kind])]),
  );
  const propsMaterial = assetMeshes.barrel.material;
  const v1Baseline = captureV1PropsLook();

  for (const id of ENUMS.ArenaId) {
    const arena = makePropArena(id);
    const theme = themeFor(id);
    const config = makeConfig(arena);
    const armedState = dynamicPropState(arena, config, 'armed', 0);
    const primedState = dynamicPropState(arena, config, 'primed', 12);
    const spentState = dynamicPropState(arena, config, 'spent', 12);
    const context = contextWith(cache);
    const view = createDestructionView(context.ctx);
    view.load(arena, theme);
    const baseCounts = context.tracker.counts();
    const rootChildren = view.root.children.length;
    const v1Pairs = {};
    for (const kind of PROP_KINDS) v1Pairs[kind] = createPropMaterials(kind, theme);

    view.update({ prev: null, curr: armedState, alpha: 0, events: [], dtMs: 0 });
    assert.deepEqual(context.tracker.counts(), baseCounts, `${id} armed tracker counts`);
    assert.equal(view.root.children.length, rootChildren, `${id} armed node count`);

    const armedBatch = findBatch(view.root, (node) => node.name === 'destruction:props:armed');
    const primedBatch = findBatch(view.root, (node) => node.name === 'destruction:props:primed');
    assert.ok(armedBatch && primedBatch, `${id} prop batches exist`);
    assertSame(armedBatch.material.map, propsMaterial.map, `${id} armed batch map`);
    assertSame(armedBatch.material.normalMap, propsMaterial.normalMap, `${id} armed batch normalMap`);
    assert.equal(armedBatch.material.map !== null, true, `${id} armed batch has a map`);
    assertSame(primedBatch.material.map ?? null, null, `${id} primed batch has no map`);
    assertSame(primedBatch.material.normalMap ?? null, null, `${id} primed batch has no normalMap`);
    assertSameLook(lookOf(armedBatch.material), v1Baseline.armed, `${id} armed batch V1 look`);
    assertSameLook(lookOf(primedBatch.material), v1Baseline.primed, `${id} primed batch V1 look`);
    near(
      primedBatch.material.userData.baseEmissive,
      v1Baseline.primedBase,
      `${id} primed batch base emissive`,
      1e-9,
    );
    for (const batch of [armedBatch, primedBatch]) {
      for (const attribute of ['position', 'normal', 'uv', 'color']) {
        assert.ok(
          batch.geometry.getAttribute(attribute),
          `${id} ${batch.name} has ${attribute}`,
        );
      }
    }
    for (let index = 0; index < PROP_KINDS.length; index += 1) {
      const kind = PROP_KINDS[index];
      const assetGeometry = assetMeshes[kind].geometry;
      const expectedCount = assetGeometry.index
        ? assetGeometry.index.count
        : assetGeometry.getAttribute('position').count;
      assert.equal(armedBatch._geometryInfo[index].vertexCount, expectedCount, `${id} ${kind} armed geometry`);
      assert.equal(primedBatch._geometryInfo[index].vertexCount, expectedCount, `${id} ${kind} primed geometry`);
      assertBatchColor(armedBatch, index, v1Pairs[kind].armed.color, `${id} ${kind} armed batch colour`);
      assertBatchColor(primedBatch, index, v1Pairs[kind].primed.color, `${id} ${kind} primed batch colour`);
    }

    for (let index = 0; index < PROP_KINDS.length; index += 1) {
      const kind = PROP_KINDS[index];
      const expected = v1Pairs[kind];
      const mesh = view.root.getObjectByName(`prop:${index + 1}`);
      assert.ok(mesh, `${id} static ${kind} exists`);
      assertSame(mesh.geometry, assetMeshes[kind].geometry, `${id} static ${kind} asset geometry`);
      assert.equal(mesh.material.name, `prop:${kind}:armed`, `${id} static ${kind} armed material`);
      assertSame(mesh.material.map, propsMaterial.map, `${id} ${kind} armed map`);
      assertSame(mesh.material.normalMap, propsMaterial.normalMap, `${id} ${kind} armed normalMap`);
      assertSameLook(lookOf(mesh.material), lookOf(expected.armed), `${id} ${kind} armed V1 look`);
    }
    const pool = view.root.getObjectByName('destruction:propPool');
    assert.ok(pool, `${id} prop pool exists`);
    const proxies = pool.children.filter((child) => child.userData?.type === 'prop');
    assert.equal(proxies.length, MAX_PROPS - arena.props.length, `${id} pool proxy count`);
    for (const proxy of proxies) {
      const kind = proxy.userData.kind;
      assertSame(proxy.geometry, assetMeshes[kind].geometry, `${id} pool proxy asset geometry`);
    }

    view.update({ prev: cloneState(armedState), curr: primedState, alpha: 0, events: [], dtMs: 0 });
    assert.deepEqual(context.tracker.counts(), baseCounts, `${id} primed tracker counts`);
    assert.equal(view.root.children.length, rootChildren, `${id} primed node count`);
    assert.equal(primedBatch.visible, true, `${id} primed batch visible`);
    assert.equal(armedBatch.visible, false, `${id} armed batch hidden while primed`);
    assert.equal(primedBatch.getGeometryIdAt(2), 2, `${id} primed dynamic mine uses asset geometry`);
    assert.equal(
      primedBatch.getGeometryIdAt(MAX_PROPS - arena.props.length + 2),
      PROP_KINDS.length,
      `${id} primed dynamic mine ring keeps its own geometry`,
    );
    for (let index = 0; index < PROP_KINDS.length; index += 1) {
      const kind = PROP_KINDS[index];
      const expected = v1Pairs[kind];
      const mesh = view.root.getObjectByName(`prop:${index + 1}`);
      assert.equal(mesh.material.name, `prop:${kind}:primed`, `${id} static ${kind} primed material`);
      assertSame(mesh.material.map ?? null, null, `${id} static ${kind} primed map null`);
      assertSame(mesh.material.normalMap ?? null, null, `${id} static ${kind} primed normalMap null`);
      assertSameLook(lookOf(mesh.material), lookOf(expected.primed), `${id} ${kind} primed V1 look`, false);
      near(
        mesh.material.userData.baseEmissive,
        expected.primed.emissiveIntensity,
        `${id} ${kind} primed base emissive`,
        1e-9,
      );
    }
    const mineRing = view.root.getObjectByName('propTriggerRing:3');
    assert.ok(mineRing && mineRing.visible, `${id} primed mine ring visible`);
    assertSame(mineRing.material.map ?? null, null, `${id} mine ring keeps plain V1 material`);
    assertSameLook(lookOf(mineRing.material), v1Baseline.ring, `${id} mine ring V1 colour`, false);
    assertSameLook(lookOf(primedBatch.material), v1Baseline.primedAtTick, `${id} primed batch flashed look`);

    view.update({ prev: cloneState(primedState), curr: spentState, alpha: 0, events: [], dtMs: 0 });
    assert.deepEqual(context.tracker.counts(), baseCounts, `${id} spent tracker counts`);
    assert.equal(armedBatch.visible, false, `${id} armed batch hidden when spent`);
    assert.equal(primedBatch.visible, false, `${id} primed batch hidden when spent`);
    assert.equal(armedBatch.count, 0, `${id} armed batch count zero when spent`);
    assert.equal(primedBatch.count, 0, `${id} primed batch count zero when spent`);
    for (let index = 0; index < PROP_KINDS.length; index += 1) {
      const mesh = view.root.getObjectByName(`prop:${index + 1}`);
      assert.equal(mesh.visible, false, `${id} spent static prop ${index + 1} hidden`);
    }

    const rearmedState = dynamicPropState(arena, config, 'armed', 14);
    view.update({ prev: cloneState(spentState), curr: rearmedState, alpha: 0, events: [], dtMs: 0 });
    assert.equal(armedBatch.visible, true, `${id} re-armed batch visible`);
    assert.equal(primedBatch.visible, false, `${id} re-armed primed batch hidden`);
    const dynamicCount = MAX_PROPS - arena.props.length;
    for (let slot = 0; slot < dynamicCount; slot += 1) {
      assert.equal(armedBatch.getVisibleAt(slot), true, `${id} re-armed slot ${slot} visible`);
      assert.equal(
        armedBatch.getGeometryIdAt(slot),
        slot % PROP_KINDS.length,
        `${id} re-armed slot ${slot} kind`,
      );
    }

    const removed = cloneState(rearmedState);
    removed.tick = 15;
    removed.props = removed.props.filter((prop) => prop.id !== 1000);
    view.update({ prev: cloneState(rearmedState), curr: removed, alpha: 0, events: [], dtMs: 0 });
    assert.equal(armedBatch.getVisibleAt(0), false, `${id} released slot hidden`);
    const reused = cloneState(removed);
    reused.tick = 16;
    reused.props.push({
      id: 2000, kind: 'mine', pos: { x: 15, y: 0, z: 7 }, status: 'armed', ticks: 0,
    });
    view.update({ prev: cloneState(removed), curr: reused, alpha: 0, events: [], dtMs: 0 });
    assert.deepEqual(context.tracker.counts(), baseCounts, `${id} reused slot tracker counts`);
    assert.equal(armedBatch.getVisibleAt(0), true, `${id} reused slot visible`);
    assert.equal(
      armedBatch.getGeometryIdAt(0),
      PROP_KINDS.indexOf('mine'),
      `${id} reused slot draws the new kind`,
    );
    const matrix = new THREE.Matrix4();
    armedBatch.getMatrixAt(0, matrix);
    const position = new THREE.Vector3().setFromMatrixPosition(matrix);
    near(position.x, 15, `${id} reused slot x`);
    near(position.y, PROPS.mine.height / 2, `${id} reused slot y`);
    near(position.z, 7, `${id} reused slot z`);
    assert.ok(armedBatch.getVisibleAt(dynamicCount - 1), `${id} reused slot keeps the pool size`);

    for (const kind of PROP_KINDS) {
      v1Pairs[kind].armed.dispose();
      v1Pairs[kind].primed.dispose();
    }
    view.dispose();
    context.dispose();
    assert.deepEqual(context.tracker.counts(), { geometries: 0, materials: 0, textures: 0 });
  }
  cache.dispose();
});

test('bounce pads use props.web.glb everywhere and keep V1 colours and motion', async () => {
  const cache = await loadRealAssets();
  cache.latch();
  const padAsset = meshOf(cache, 'props', PAD_MESHES.pad);
  const springAsset = meshOf(cache, 'props', PAD_MESHES.spring);
  const propsMaterial = padAsset.material;
  const frames = [
    { tick: 7, alpha: 0 },
    { tick: 2, alpha: 0 },
    { tick: 2, alpha: 0.5 },
    { tick: 8, alpha: 0.75 },
  ];

  for (const id of ENUMS.ArenaId) {
    const arena = makePadArena(id);
    const theme = themeFor(id);
    const config = makeConfig(arena);
    const v2Context = contextWith(cache);
    const v1Context = makeViewContext();
    const v2View = createHazardsView(v2Context.ctx);
    const v1View = createHazardsView(v1Context.ctx);
    v2View.load(arena, theme);
    v1View.load(arena, theme);
    const v2Pad = v2Context.scene.getObjectByName('hazard:7:pad');
    const v2Spring = v2Context.scene.getObjectByName('hazard:7:spring');
    const v1Pad = v1Context.scene.getObjectByName('hazard:7:pad');
    const v1Spring = v1Context.scene.getObjectByName('hazard:7:spring');
    assert.ok(v2Pad && v2Spring && v1Pad && v1Spring, `${id} pads and springs exist`);
    assertSame(v2Pad.geometry, padAsset.geometry, `${id} pad asset geometry`);
    assertSame(v2Spring.geometry, springAsset.geometry, `${id} spring asset geometry`);
    assert.equal(v1Pad.geometry.name, 'hazardBouncePad', `${id} V1 pad geometry`);
    assert.equal(v1Spring.geometry.name, 'hazardBounceSpring', `${id} V1 spring geometry`);
    assertSame(v1Pad.material.map ?? null, null, `${id} V1 pad has no map`);
    assertSame(v1Spring.material.map ?? null, null, `${id} V1 spring has no map`);
    const seenMaterials = new Set();

    for (const frame of frames) {
      const state = makeState(config);
      state.tick = frame.tick;
      const updateFrame = {
        prev: null, curr: state, alpha: frame.alpha, events: [], dtMs: 0,
      };
      v2View.update(updateFrame);
      v1View.update(updateFrame);
      assertSame(v2Pad.geometry, padAsset.geometry, `${id} pad keeps asset geometry`);
      assertSame(v2Spring.geometry, springAsset.geometry, `${id} spring keeps asset geometry`);
      assertSame(v2Pad.material.map, propsMaterial.map, `${id} pad map at ${frame.tick}`);
      assertSame(v2Pad.material.normalMap, propsMaterial.normalMap, `${id} pad normalMap`);
      assertSame(v2Spring.material.map, propsMaterial.map, `${id} spring map`);
      assertSame(v2Spring.material.normalMap, propsMaterial.normalMap, `${id} spring normalMap`);
      assert.equal(v2Pad.material.name, v1Pad.material.name, `${id} pad state material`);
      assert.equal(v2Spring.material.name, v1Spring.material.name, `${id} spring material`);
      seenMaterials.add(v2Pad.material.name);
      seenMaterials.add(v2Spring.material.name);
      assertSameLook(lookOf(v2Pad.material), lookOf(v1Pad.material), `${id} pad look`);
      assertSameLook(lookOf(v2Spring.material), lookOf(v1Spring.material), `${id} spring look`);
      for (const axis of ['x', 'y', 'z']) {
        near(
          v2Pad.position[axis],
          v1Pad.position[axis],
          `${id} pad position ${axis} at ${frame.tick}`,
          1e-9,
        );
        near(
          v2Spring.position[axis],
          v1Spring.position[axis],
          `${id} spring position ${axis} at ${frame.tick}`,
          1e-9,
        );
      }
      for (const axis of ['x', 'y', 'z']) {
        near(v2Pad.scale[axis], v1Pad.scale[axis], `${id} pad scale ${axis}`, 1e-9);
        near(v2Spring.scale[axis], v1Spring.scale[axis], `${id} spring scale ${axis}`, 1e-9);
      }
    }
    assert.ok(seenMaterials.has('hazard:bouncePad:idle'), `${id} pad idle material seen`);
    assert.ok(seenMaterials.has('hazard:bouncePad:active'), `${id} pad active material seen`);
    assert.ok(seenMaterials.has('hazard:bouncePad:spring'), `${id} spring material seen`);
    v2View.dispose();
    v1View.dispose();
    v2Context.dispose();
    v1Context.dispose();
    assert.deepEqual(v2Context.tracker.counts(), { geometries: 0, materials: 0, textures: 0 });
    assert.deepEqual(v1Context.tracker.counts(), { geometries: 0, materials: 0, textures: 0 });
  }
  cache.dispose();
});

test('missing asset parts fall back to V1 only for that part', async () => {
  const arena = makeMixedArena('wickwell');
  inspectMixedView(null, arena, { pillarV2: false, propsV2: false, padsV2: false }, 'assets null');

  const propsMissing = await loadRealAssets({
    version: 1,
    assets: V2_MANIFEST.assets.filter((entry) => entry.id !== 'props'),
  });
  propsMissing.latch();
  inspectMixedView(
    propsMissing,
    arena,
    { pillarV2: true, propsV2: false, padsV2: false },
    'props asset missing',
  );
  propsMissing.dispose();

  const cache = await loadRealAssets();
  cache.latch();
  inspectMixedView(
    cacheWithoutMesh(cache, 'props', PROP_MESHES.crystal),
    arena,
    { pillarV2: true, propsV2: false, padsV2: true },
    'one prop mesh missing',
  );
  inspectMixedView(
    cacheWithoutMesh(cache, 'props', PAD_MESHES.spring),
    arena,
    { pillarV2: true, propsV2: true, padsV2: false },
    'one pad mesh missing',
  );
  cache.dispose();

  const kitMissing = await loadRealAssets({
    version: 1,
    assets: V2_MANIFEST.assets.filter((entry) => entry.id !== 'wickwell.kit'),
  });
  kitMissing.latch();
  inspectMixedView(
    kitMissing,
    arena,
    { pillarV2: false, propsV2: true, padsV2: true },
    'kit asset missing',
  );
  kitMissing.dispose();
});

test('loading every arena twice keeps tracker counts and never disposes asset geometry', async () => {
  const cache = await loadRealAssets();
  cache.latch();
  const disposedGeometryNames = [];
  for (const entry of V2_MANIFEST.assets) {
    const asset = cache.get(entry.id);
    asset?.scene?.traverse((node) => {
      if (!node.isMesh || !node.geometry) return;
      node.geometry.addEventListener('dispose', () => {
        disposedGeometryNames.push(`${entry.id}:${node.name}`);
      });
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
  const arenas = ENUMS.ArenaId.map((id) => getArena(id));
  const countsByArena = new Map();
  for (let round = 0; round < 2; round += 1) {
    for (const arena of arenas) {
      renderer.loadArena(arena);
      const afterLoad = renderer.tracker.counts();
      let prev = makeState(makeConfig(arena));
      prev.tick = round * 10;
      for (let step = 0; step < 2; step += 1) {
        const curr = cloneState(prev);
        curr.tick += 1;
        const events = [{
          type: 'drop_warned', tick: curr.tick, pos: { x: 0, y: 0, z: 0 }, ticks: 20,
        }];
        renderer.render({ prev, curr, alpha: 0, events, dtMs: 1000 / 60 });
        prev = curr;
        assert.deepEqual(
          renderer.tracker.counts(), afterLoad, `${arena.id} tracker counts during render`,
        );
      }
      assert.deepEqual(
        renderer.tracker.counts(), afterLoad, `${arena.id} tracker counts after events`,
      );
      if (countsByArena.has(arena.id)) {
        assert.deepEqual(
          afterLoad, countsByArena.get(arena.id), `${arena.id} tracker counts across loads`,
        );
      } else {
        countsByArena.set(arena.id, afterLoad);
      }
      assert.equal(
        disposedGeometryNames.length, 0,
        `asset geometry disposed while loading ${arena.id}: ${disposedGeometryNames.join(', ')}`,
      );
    }
  }
  renderer.dispose();
  assert.deepEqual(renderer.tracker.counts(), { geometries: 0, materials: 0, textures: 0 });
  assert.equal(
    disposedGeometryNames.length, 0,
    `views disposed asset geometry: ${disposedGeometryNames.join(', ')}`,
  );
  cache.dispose();
});

test('300 ticks with bots and all V2 assets in wickwell stay in budget', async () => {
  const arena = getArena('wickwell');
  const seed = 0x1234abcd;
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
  const cache = await loadRealAssets();
  const renderer = createRenderer({
    glFactory: createFakeGlFactory().factory,
    assets: cache,
  });
  renderer.loadArena(arena);
  renderer.resize(1280, 720, 1);
  const baseCounts = renderer.tracker.counts();
  let maxTotal = 0;
  let maxTriangles = 0;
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
    assert.deepEqual(
      renderer.tracker.counts(), baseCounts, `tracker counts constant at tick ${tick}`,
    );
    prev = structuredClone(curr);
  }
  assert.ok(maxTotal <= 250, `wickwell calls ${maxTotal} exceed 250`);
  assert.ok(maxTriangles <= 300000, `wickwell triangles ${maxTriangles} exceed 300000`);
  renderer.dispose();
  assert.deepEqual(renderer.tracker.counts(), { geometries: 0, materials: 0, textures: 0 });
});

test('views release their own pillar copies and never own cache materials or textures', async () => {
  const cache = await loadRealAssets();
  cache.latch();
  const shared = new Set();
  let sharedDisposals = 0;
  for (const id of ['props', ...Object.values(KIT_PILLARS).map((kit) => kit.asset)]) {
    cache.get(id).scene.traverse((node) => {
      if (node.isMesh !== true) return;
      shared.add(node.material);
      for (const value of Object.values(node.material)) {
        if (value?.isTexture === true) shared.add(value);
      }
    });
  }
  for (const item of shared) item.addEventListener('dispose', () => { sharedDisposals += 1; });
  for (const id of Object.keys(KIT_PILLARS)) {
    const arena = getArena(id);
    const context = contextWith(cache);
    const views = [createDestructionView(context.ctx), createHazardsView(context.ctx)];
    for (const view of views) view.load(arena, themeFor(id));
    const tracked = [...context.tracker.materials, ...context.tracker.textures];
    assert.equal(tracked.filter((item) => shared.has(item)).length, 0,
      `${id} tracks no cache material or texture`);
    const copies = [...context.tracker.geometries]
      .filter((geometry) => geometry.name === 'destructionPillarUnit');
    // The clone scaled to a unit box, and the batch's flat copy of that clone.
    assert.equal(copies.length, 2, `${id} tracks both of its pillar copies`);
    let copyDisposals = 0;
    for (const copy of copies) copy.addEventListener('dispose', () => { copyDisposals += 1; });
    for (const view of views) view.load(arena, themeFor(id));
    assert.equal(copyDisposals, 2, `${id} released the old pillar copies on reload`);
    for (const view of views) view.dispose();
    context.dispose();
    assert.equal(sharedDisposals, 0, `${id} disposed no cache material or texture`);
  }
  cache.dispose();
});

test('only armed props, pads and springs gain textures, and only map and normalMap', async () => {
  const cache = await loadRealAssets();
  cache.latch();
  const textured = new Set([
    ...PROP_KINDS.map((kind) => `prop:${kind}:armed`), 'destruction:propBatch:armed',
    'hazard:bouncePad:idle', 'hazard:bouncePad:active', 'hazard:bouncePad:spring',
  ]);
  /** Texture slot names per owned material name, as plain sorted strings. */
  const slotsOf = (assets) => {
    const context = contextWith(assets);
    const views = [createDestructionView(context.ctx), createHazardsView(context.ctx)];
    const arena = getArena('wickwell');
    for (const view of views) view.load(arena, themeFor('wickwell'));
    const slots = new Map();
    for (const material of context.tracker.materials) {
      slots.set(material.name, Object.keys(material)
        .filter((key) => material[key]?.isTexture === true).sort().join(','));
    }
    for (const view of views) view.dispose();
    context.dispose();
    return slots;
  };
  const v1 = slotsOf(null);
  const v2 = slotsOf(cache);
  for (const name of textured) assert.ok(v2.has(name), `${name} exists`);
  assert.deepEqual([...v2.keys()].sort(), [...v1.keys()].sort(), 'same owned materials as V1');
  for (const [name, slots] of v2) {
    assert.equal(slots, textured.has(name) ? 'map,normalMap' : v1.get(name), `${name} texture slots`);
  }
  cache.dispose();
});
