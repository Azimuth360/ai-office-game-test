// Destruction view: crates, props, destructible cover stages, a debris pool and
// a separate cosmetic pool for one-off shards and dust. Every stage reads from
// curr state and differs in shape/pattern, not only colour.
import * as THREE from 'three';
import { COVER, DEBRIS, MAX_PROPS, PROPS } from '../../contracts/constants.js';
import { solidBoxAt } from '../../contracts/types.js';
import { createFractureLibrary } from '../../art/fracture.js';
import {
  COVER_LOOK, createBandRingGeometry, createChevronGeometry, createCrackGeometry,
  createFrameGeometry, createNotchGeometry, createToppleOutlineGeometry, topplePose,
} from '../../art/cover.js';
import {
  PROP_STATUS_SCALE, createPropGeometry, createPropMaterials, createPropTriggerRingGeometry,
  drawCrate,
} from '../../art/props.js';
import {
  buildDebrisSets, debrisFade, debrisRotation, debrisShardIndex,
} from '../../art/debris.js';
import { createSlattedBoxGeometry } from '../arena-mesh.js';
import { interpolateList } from '../interpolate.js';
import { assetsOf } from '../assets/index.js';
import { listOf, unit, viewResources } from './common.js';

const FRACTURE_SEEDS = Object.freeze([0x1f3d, 0x2b71, 0x37a9]);
const SOLID_SHARD_COUNT = 6;
const CRATE_SIZE = Object.freeze({ x: 1, y: 1, z: 1 });
const COSMETIC_CAPACITY = 48;
const COSMETIC_DURATION_MS = 800;
const DUST_DURATION_MS = 650;
const HEAVY_BAND_CAPACITY = 128;
const WARNING_CHEVRON_CAPACITY = 512;
const TOPPLE_OUTLINE_CAPACITY = 64;
const ASKEW = (Math.PI / 180) * COVER_LOOK.askewDegrees;
const DYNAMIC_PROP_MESH_LIMIT = 8;
const PROP_KIND_INDEX = Object.freeze(
  Object.fromEntries(Object.keys(PROPS).map((kind, index) => [kind, index])),
);
/** Frozen pillar kits per arena: asset id, mesh name, size in metres and shard finish. */
const PILLAR_KITS = Object.freeze({
  mossgear: Object.freeze({
    asset: 'mossgear.pillar', mesh: 'SM_Mossgear_Pillar',
    size: Object.freeze({ x: 0.8, y: 3, z: 0.8 }),
    shard: Object.freeze({ color: '#829881', roughness: 0.7, metalness: 0.1 }),
  }),
  tidelock: Object.freeze({
    asset: 'tidelock.kit', mesh: 'SM_Tidelock_Pillar',
    size: Object.freeze({ x: 0.8, y: 1.5, z: 0.8 }),
    shard: Object.freeze({ color: '#D1E1E6', roughness: 0.45, metalness: 0 }),
  }),
  cinderkettle: Object.freeze({
    asset: 'cinderkettle.kit', mesh: 'SM_Cinderkettle_Pillar',
    size: Object.freeze({ x: 2, y: 1.5, z: 0.6 }),
    shard: Object.freeze({ color: '#745C5F', roughness: 0.55, metalness: 0.4 }),
  }),
  nullspire: Object.freeze({
    asset: 'nullspire.kit', mesh: 'SM_Nullspire_Pillar',
    size: Object.freeze({ x: 0.8, y: 1.5, z: 0.8 }),
    shard: Object.freeze({ color: '#3E5170', roughness: 0.6, metalness: 0.1 }),
  }),
  wickwell: Object.freeze({
    asset: 'wickwell.kit', mesh: 'SM_Wickwell_Pillar',
    size: Object.freeze({ x: 0.8, y: 1.5, z: 0.8 }),
    shard: Object.freeze({ color: '#DBC8A7', roughness: 0.7, metalness: 0 }),
  }),
  clockloft: Object.freeze({
    asset: 'clockloft.kit', mesh: 'SM_Clockloft_Pillar',
    size: Object.freeze({ x: 0.8, y: 1.5, z: 0.8 }),
    shard: Object.freeze({ color: '#A67A40', roughness: 0.5, metalness: 0.4 }),
  }),
});
/** Mesh names of the three prop kinds inside props.web.glb. */
const PROP_ART_MESHES = Object.freeze({
  barrel: 'SM_Prop_Barrel',
  crystal: 'SM_Prop_Crystal',
  mine: 'SM_Prop_Mine',
});

function sizeKey(size) {
  return `${size.x},${size.y},${size.z}`;
}

function boxOf(def) {
  return {
    min: { x: def.min.x, y: def.min.y, z: def.min.z },
    max: { x: def.max.x, y: def.max.y, z: def.max.z },
  };
}

/** Finds the first mesh with an exact name under a scene. */
function findMeshNamed(scene, name) {
  let found = null;
  scene.traverse((node) => {
    if (!found && node && node.isMesh === true && node.name === name) found = node;
  });
  return found;
}

/** Returns the first material on a mesh, or null. */
function materialOfMesh(mesh) {
  const material = Array.isArray(mesh.material) ? mesh.material[0] : mesh.material;
  return material ?? null;
}

/**
 * Reads every named mesh from a latched asset. Returns null when the asset,
 * its scene or any named mesh is missing.
 */
function assetMeshesOf(assets, id, names) {
  const asset = assets && typeof assets.get === 'function' ? assets.get(id) : null;
  const scene = asset?.scene ?? null;
  if (!scene || typeof scene.traverse !== 'function') return null;
  const found = {};
  for (const name of names) {
    const mesh = findMeshNamed(scene, name);
    if (!mesh || !mesh.geometry) return null;
    found[name] = mesh;
  }
  return found;
}

/**
 * Creates the destruction view.
 * @param {{ scene: object, textures: object, shadows: object, reducedMotion: boolean }} ctx
 */
export function createDestructionView(ctx) {
  const { scene, textures } = ctx;
  const res = viewResources(scene);
  const root = new THREE.Group();
  root.name = 'destruction';
  root.userData = { view: 'destruction' };
  const library = createFractureLibrary(res);
  let reducedMotion = ctx.reducedMotion === true;
  let disposed = false;
  let loaded = false;

  /** @type {Map<number, object>} */
  const crates = new Map();
  /** @type {Map<number, object>} */
  const props = new Map();
  /** @type {Map<number, object>} */
  const dynamicPropsById = new Map();
  const dynamicProps = [];
  let propBatches = {};
  let propBatchPoolSize = 0;
  let propRingGeometryId = 0;
  /** @type {Map<number, object>} */
  const solids = new Map();
  const debrisPool = [];
  const cosmeticPool = [];
  let cosmeticCursor = 0;
  let debrisMeshes = [];
  let ownedGeometries = [];
  let ownedMaterials = [];

  // Built in load() and read in update().
  let crackGeometry = null;
  let chipGeometry = null;
  let dustGeometry = null;
  let crateMaterial = null;
  let stoneMaterial = null;
  let bridgeMaterial = null;
  let scrapMaterial = null;
  let crackMaterial = null;
  let chipMaterial = null;
  let outlineMaterial = null;
  let bandMaterial = null;
  let chevronMaterial = null;
  let toppleOutlineMaterial = null;
  let dustMaterial = null;
  let propTriggerMaterial = null;
  let propPoolGroup = null;
  let propGeometriesRef = null;
  let propMaterialsRef = null;
  let propRingGeometryRef = null;
  let propRingBatch = null;
  let notchedCrateGeometry = null;
  let crateTexture = null;
  let primedMaterials = [];
  let debrisSets = {};
  let crateSets = [];
  let heavyBands = null;
  let warningChevrons = null;
  let toppleOutlines = null;
  let sourceGroup = null;
  let slatXGeometry = null;
  let slatZGeometry = null;
  let outlineFrameGeometry = null;
  let batchRecords = [];
  let batchGeometryCopies = new Map();
  let crateBatchesByMaterial = new Map();
  let solidBatchesByMaterial = new Map();
  let crackBatchesByMaterial = new Map();
  let chipBatchesByMaterial = new Map();
  let outlineBatchesByMaterial = new Map();
  let debrisBatchesByMaterial = new Map();
  let solidSetCache = new Map();
  let crateArt = null;
  let pillarArt = null;
  let propArt = null;
  let lastUpdateTick = null;

  // Reusable update scratch.
  const prevCrateById = new Map();
  const prevSolidById = new Map();
  const currSolidById = new Map();
  const dummy = new THREE.Object3D();
  const scratchMatrix = new THREE.Matrix4();
  const scratchLocal = new THREE.Matrix4();
  const scratchPos = new THREE.Vector3();
  const scratchQuat = new THREE.Quaternion();
  const scratchQuatLocal = new THREE.Quaternion();
  const rotationScratch = { x: 0, y: 0, z: 0 };
  const poseScratch = {};

  function ownGeometry(geometry) {
    res.addGeometry(geometry);
    ownedGeometries.push(geometry);
    return geometry;
  }

  function ownMaterial(material) {
    res.addMaterial(material);
    ownedMaterials.push(material);
    return material;
  }

  function releaseOwned() {
    for (const geometry of ownedGeometries) res.releaseGeometry(geometry);
    for (const material of ownedMaterials) res.releaseMaterial(material);
    ownedGeometries = [];
    ownedMaterials = [];
  }

  function releaseAll() {
    for (const batch of Object.values(propBatches)) {
      if (batch && typeof batch.dispose === 'function') {
        batch.dispose();
        if (typeof batch.dispatchEvent === 'function') {
          batch.dispatchEvent({ type: 'dispose' });
        }
      }
    }
    for (const record of batchRecords) {
      const batch = record.batch;
      if (batch && typeof batch.dispose === 'function') {
        batch.dispose();
        if (typeof batch.dispatchEvent === 'function') {
          batch.dispatchEvent({ type: 'dispose' });
        }
      }
    }
    library.dispose();
    releaseOwned();
    res.releaseObject(root);
    root.clear();
    if (sourceGroup) sourceGroup.clear();
    sourceGroup = null;
    crates.clear();
    props.clear();
    dynamicPropsById.clear();
    dynamicProps.length = 0;
    propBatches = {};
    propBatchPoolSize = 0;
    propRingGeometryId = 0;
    propPoolGroup = null;
    propGeometriesRef = null;
    propMaterialsRef = null;
    propRingGeometryRef = null;
    propRingBatch = null;
    solids.clear();
    debrisPool.length = 0;
    cosmeticPool.length = 0;
    debrisMeshes = [];
    crateSets = [];
    debrisSets = {};
    batchRecords = [];
    batchGeometryCopies = new Map();
    crateBatchesByMaterial = new Map();
    solidBatchesByMaterial = new Map();
    crackBatchesByMaterial = new Map();
    chipBatchesByMaterial = new Map();
    outlineBatchesByMaterial = new Map();
    debrisBatchesByMaterial = new Map();
    solidSetCache = new Map();
    crateArt = null;
    pillarArt = null;
    propArt = null;
    primedMaterials = [];
    heavyBands = null;
    warningChevrons = null;
    toppleOutlines = null;
    cosmeticCursor = 0;
    lastUpdateTick = null;
    crackGeometry = null;
    chipGeometry = null;
    dustGeometry = null;
    crateMaterial = null;
    stoneMaterial = null;
    bridgeMaterial = null;
    scrapMaterial = null;
    crackMaterial = null;
    chipMaterial = null;
    outlineMaterial = null;
    bandMaterial = null;
    chevronMaterial = null;
    toppleOutlineMaterial = null;
    dustMaterial = null;
    propTriggerMaterial = null;
    notchedCrateGeometry = null;
    slatXGeometry = null;
    slatZGeometry = null;
    outlineFrameGeometry = null;
    res.setPooled?.('destruction', 0);
  }

  function solidSetsFor(def) {
    const size = {
      x: def.max.x - def.min.x,
      y: def.max.y - def.min.y,
      z: def.max.z - def.min.z,
    };
    const key = sizeKey(size);
    let sets = solidSetCache.get(key);
    if (!sets) {
      sets = FRACTURE_SEEDS.map((seed) => library.shards(size, seed, SOLID_SHARD_COUNT));
      solidSetCache.set(key, sets);
    }
    return sets;
  }

  function takeCosmetic() {
    for (let i = 0; i < cosmeticPool.length; i++) {
      const record = cosmeticPool[(cosmeticCursor + i) % cosmeticPool.length];
      if (!record.active) {
        cosmeticCursor = (cosmeticCursor + i + 1) % cosmeticPool.length;
        return record;
      }
    }
    const record = cosmeticPool[cosmeticCursor % cosmeticPool.length];
    cosmeticCursor = (cosmeticCursor + 1) % cosmeticPool.length;
    return record;
  }

  function startCosmetic(record, geometry, material, x, y, z, scale, vx, vy, vz, durationMs, effect, sourceId) {
    const mesh = record.mesh;
    mesh.geometry = geometry;
    mesh.material = material;
    record.active = true;
    record.ageMs = 0;
    record.durationMs = durationMs;
    record.startX = x;
    record.startY = y;
    record.startZ = z;
    record.vx = vx;
    record.vy = vy;
    record.vz = vz;
    record.baseScale = scale;
    mesh.position.set(x, y, z);
    mesh.rotation.set(0, 0, 0);
    mesh.scale.setScalar(scale);
    mesh.visible = true;
    mesh.userData.effect = effect;
    mesh.userData.sourceId = sourceId;
    mesh.userData.active = true;
  }

  function spawnCrateShards(entry, state) {
    const id = entry.def.id;
    const set = crateSets[Math.abs(Math.trunc(id)) % crateSets.length] ?? [];
    const pos = state?.pos ?? entry.def.pos;
    const px = Number.isFinite(pos?.x) ? pos.x : 0;
    const py = (Number.isFinite(pos?.y) ? pos.y : 0) + 0.5;
    const pz = Number.isFinite(pos?.z) ? pos.z : 0;
    const count = Math.min(6, set.length);
    for (let i = 0; i < count; i++) {
      const shard = set[i];
      const record = takeCosmetic();
      const dirX = shard.center.x * 2.4 + Math.sin(i * 1.7 + id) * 0.8;
      const dirZ = shard.center.z * 2.4 + Math.cos(i * 2.3 + id) * 0.8;
      startCosmetic(
        record, shard.geometry, crateMaterial,
        px + shard.center.x, py + shard.center.y, pz + shard.center.z,
        1, dirX, 1.4 + (i % 3) * 0.35, dirZ,
        COSMETIC_DURATION_MS, 'crateShard', id,
      );
    }
  }

  function spawnSolidShards(entry, def) {
    const set = entry.shardSet ?? [];
    const centerX = (def.min.x + def.max.x) / 2;
    const centerY = (def.min.y + def.max.y) / 2;
    const centerZ = (def.min.z + def.max.z) / 2;
    const material = entry.mesh.material;
    const id = def.id;
    for (let i = 0; i < set.length; i++) {
      const shard = set[i];
      const record = takeCosmetic();
      const dirX = shard.center.x * 2.2 + Math.sin(i * 2.1 + id) * 0.9;
      const dirZ = shard.center.z * 2.2 + Math.cos(i * 1.3 + id) * 0.9;
      startCosmetic(
        record, shard.geometry, material,
        centerX + shard.center.x, centerY + shard.center.y, centerZ + shard.center.z,
        1, dirX, 1.2 + Math.abs(shard.center.y) * 1.6 + (i % 2) * 0.3, dirZ,
        COSMETIC_DURATION_MS, 'solidShard', id,
      );
    }
  }

  function spawnDust(def, toppleDir) {
    const target = solidBoxAt(def, { stage: 'toppled', toppleDir }) ?? def;
    const centerX = (target.min.x + target.max.x) / 2;
    const centerZ = (target.min.z + target.max.z) / 2;
    const halfX = (target.max.x - target.min.x) / 2;
    const halfZ = (target.max.z - target.min.z) / 2;
    const baseY = target.min.y + 0.1;
    for (let i = 0; i < 6; i++) {
      const angle = (i / 6) * Math.PI * 2 + (def.id % 7) * 0.17;
      const px = centerX + Math.cos(angle) * halfX * 0.8;
      const pz = centerZ + Math.sin(angle) * halfZ * 0.8;
      const record = takeCosmetic();
      startCosmetic(
        record, dustGeometry, dustMaterial, px, baseY, pz,
        0.8 + (i % 3) * 0.15,
        Math.cos(angle) * 1.3, 0.5 + (i % 2) * 0.25, Math.sin(angle) * 1.3,
        DUST_DURATION_MS, 'dust', def.id,
      );
    }
  }

  function buildInstanced(geometry, material, capacity, name, userData) {
    const mesh = new THREE.InstancedMesh(geometry, material, capacity);
    mesh.name = name;
    mesh.userData = userData;
    mesh.count = 0;
    mesh.visible = false;
    mesh.frustumCulled = false;
    mesh.castShadow = false;
    mesh.receiveShadow = false;
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    root.add(mesh);
    return mesh;
  }

  function buildDebrisPool() {
    for (let i = 0; i < DEBRIS.cap; i++) {
      const mesh = new THREE.Mesh(debrisSets.stoneChunk[0].geometry, stoneMaterial);
      mesh.name = `debris:${i}`;
      mesh.visible = false;
      mesh.castShadow = false;
      mesh.receiveShadow = false;
      mesh.frustumCulled = false;
      mesh.userData = {
        type: 'debris', layer: 'destruction', part: 'debris', index: i,
        id: 0, kind: '', active: false, ttl: 0,
      };
      sourceGroup.add(mesh);
      debrisPool.push(mesh);
    }
    debrisMeshes = debrisPool;
  }

  function buildCosmeticPool() {
    for (let i = 0; i < COSMETIC_CAPACITY; i++) {
      const mesh = new THREE.Mesh(dustGeometry, dustMaterial);
      mesh.name = `cosmetic:${i}`;
      mesh.visible = false;
      mesh.castShadow = false;
      mesh.receiveShadow = false;
      mesh.frustumCulled = false;
      mesh.userData = {
        type: 'cosmetic', layer: 'destruction', part: 'cosmetic', effect: '',
        sourceId: 0, active: false,
      };
      sourceGroup.add(mesh);
      cosmeticPool.push({
        mesh, active: false, ageMs: 0, durationMs: COSMETIC_DURATION_MS,
        startX: 0, startY: 0, startZ: 0, vx: 0, vy: 0, vz: 0, baseScale: 1,
      });
    }
  }

  /** Packs castShadow and receiveShadow into one of four batch flag values. */
  function shadowFlagsOf(castShadow, receiveShadow) {
    return (castShadow === true ? 1 : 0) | (receiveShadow === true ? 2 : 0);
  }

  /** Registers a batch record in its material and shadow-flag map. */
  function rememberBatch(map, record) {
    let slots = map.get(record.material);
    if (!slots) {
      slots = [null, null, null, null];
      map.set(record.material, slots);
    }
    slots[record.flags] = record;
  }

  /** Builds or reuses a non-indexed position/normal/uv copy of a source geometry. */
  function batchGeometryCopy(source) {
    const existing = batchGeometryCopies.get(source);
    if (existing) return existing;
    if (!source) throw new Error('destruction batch: missing source geometry');
    const position = source.getAttribute('position');
    if (!position) {
      throw new Error(
        `destruction batch: geometry ${source.name ?? 'unknown'} has no position attribute`,
      );
    }
    const normal = source.getAttribute('normal');
    const uv = source.getAttribute('uv');
    const index = source.getIndex();
    const count = index ? index.count : position.count;
    const positions = new Float32Array(count * 3);
    const normals = new Float32Array(count * 3);
    const uvs = new Float32Array(count * 2);
    for (let i = 0; i < count; i++) {
      const vertex = index ? index.getX(i) : i;
      positions[i * 3] = position.getX(vertex);
      positions[i * 3 + 1] = position.getY(vertex);
      positions[i * 3 + 2] = position.getZ(vertex);
      if (normal) {
        normals[i * 3] = normal.getX(vertex);
        normals[i * 3 + 1] = normal.getY(vertex);
        normals[i * 3 + 2] = normal.getZ(vertex);
      } else {
        normals[i * 3 + 1] = 1;
      }
      if (uv) {
        uvs[i * 2] = uv.getX(vertex);
        uvs[i * 2 + 1] = uv.getY(vertex);
      }
    }
    const copy = new THREE.BufferGeometry();
    copy.name = source.name ?? 'destructionBatchGeometry';
    copy.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    copy.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
    copy.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    copy.computeBoundingBox();
    copy.computeBoundingSphere();
    ownGeometry(copy);
    batchGeometryCopies.set(source, copy);
    return copy;
  }

  /** Builds one hidden BatchedMesh with every source geometry and all instances. */
  function createBatchRecord(
    name, material, castShadow, receiveShadow, capacity, sourceGeometries, renderOrder = 0,
    art = null,
  ) {
    if (!material) throw new Error(`destruction batch ${name}: missing material`);
    const artGeometries = art?.geometries instanceof Map ? art.geometries : null;
    const batchMaterial = art?.material ?? material;
    const uniqueGeometries = [];
    const seen = new Set();
    for (const geometry of sourceGeometries) {
      if (!geometry) throw new Error(`destruction batch ${name}: missing source geometry`);
      if (seen.has(geometry)) continue;
      seen.add(geometry);
      uniqueGeometries.push(geometry);
    }
    if (uniqueGeometries.length === 0) {
      throw new Error(`destruction batch ${name}: no source geometry`);
    }
    const copies = [];
    let vertexCount = 0;
    for (const geometry of uniqueGeometries) {
      const source = artGeometries?.get(geometry) ?? geometry;
      const copy = batchGeometryCopy(source);
      copies.push(copy);
      vertexCount += copy.getAttribute('position').count;
    }
    const batch = new THREE.BatchedMesh(
      capacity, Math.max(1, vertexCount), Math.max(1, vertexCount), batchMaterial,
    );
    batch.name = name;
    batch.visible = false;
    batch.castShadow = castShadow === true;
    batch.receiveShadow = receiveShadow === true;
    batch.frustumCulled = false;
    batch.renderOrder = renderOrder;
    batch.userData = {
      type: 'destructionBatch', layer: 'destruction', part: 'destructionBatch',
    };
    const geometryIds = new Map();
    for (let i = 0; i < uniqueGeometries.length; i++) {
      const geometryId = batch.addGeometry(copies[i]);
      geometryIds.set(uniqueGeometries[i], geometryId);
    }
    for (let i = 0; i < capacity; i++) {
      const instanceId = batch.addInstance(0);
      batch.setVisibleAt(instanceId, false);
    }
    root.add(batch);
    const record = {
      batch,
      material,
      flags: shadowFlagsOf(castShadow, receiveShadow),
      capacity,
      geometryIds,
      cursor: 0,
      prevUsed: 0,
    };
    batchRecords.push(record);
    return record;
  }

  /** Adds the shard geometries a debris material batch can ever show. */
  function addDebrisGeometries(map, material, geometries) {
    if (!material) throw new Error('destruction batch: missing debris material');
    let list = map.get(material);
    if (!list) {
      list = [];
      map.set(material, list);
    }
    for (const geometry of geometries) {
      if (!geometry) {
        throw new Error(
          `destruction batch: material ${material.name ?? 'unknown'} is missing geometry`,
        );
      }
      list.push(geometry);
    }
  }

  /** Builds every destruction batch this arena can use. */
  function buildBatches() {
    const crateCount = crates.size;
    const solidEntries = [...solids.values()];
    const solidCount = solidEntries.length;

    if (crateCount > 0) {
      const record = createBatchRecord(
        'crate:batch', crateMaterial, true, true, crateCount,
        [chipGeometry, notchedCrateGeometry], 0, crateArt,
      );
      rememberBatch(crateBatchesByMaterial, record);
    }

    if (solidCount > 0) {
      const solidGeometries = [chipGeometry, notchedCrateGeometry, slatXGeometry, slatZGeometry];
      const solidGroups = new Map();
      for (const entry of solidEntries) {
        const mesh = entry.mesh;
        const material = mesh.material;
        const flags = shadowFlagsOf(mesh.castShadow, mesh.receiveShadow);
        let byFlags = solidGroups.get(material);
        if (!byFlags) {
          byFlags = new Map();
          solidGroups.set(material, byFlags);
        }
        let group = byFlags.get(flags);
        if (!group) {
          group = {
            material,
            flags,
            castShadow: mesh.castShadow === true,
            receiveShadow: mesh.receiveShadow === true,
            count: 0,
          };
          byFlags.set(flags, group);
        }
        group.count += 1;
      }
      for (const [material, byFlags] of solidGroups) {
        for (const group of byFlags.values()) {
          const suffix = byFlags.size > 1
            ? `:${group.castShadow ? 'cast' : 'nocast'}:${group.receiveShadow ? 'receive' : 'noreceive'}`
            : '';
          const solidArt = pillarArt !== null && material?.name === 'destructibleHeavySolid'
            ? {
              material: pillarArt.material,
              geometries: new Map([
                [chipGeometry, pillarArt.geometry],
                [notchedCrateGeometry, pillarArt.geometry],
              ]),
            }
            : null;
          const record = createBatchRecord(
            `destructible:batch:${material.name ?? 'material'}${suffix}`,
            material, group.castShadow, group.receiveShadow, group.count, solidGeometries,
            0, solidArt,
          );
          rememberBatch(solidBatchesByMaterial, record);
        }
      }
      const chipRecord = createBatchRecord(
        'solidChip:batch', chipMaterial, false, false, solidCount, [chipGeometry],
      );
      rememberBatch(chipBatchesByMaterial, chipRecord);
      const outlineRecord = createBatchRecord(
        'solidOutline:batch', outlineMaterial, false, false, solidCount,
        [outlineFrameGeometry],
      );
      rememberBatch(outlineBatchesByMaterial, outlineRecord);
    }

    if (crateCount + solidCount > 0) {
      const crackRecord = createBatchRecord(
        'solidCrack:batch', crackMaterial, false, false, crateCount + solidCount,
        [crackGeometry],
      );
      rememberBatch(crackBatchesByMaterial, crackRecord);
    }

    const debrisGeometryByMaterial = new Map();
    let hasSlatted = false;
    for (const entry of solidEntries) {
      const material = entry.mesh.material;
      if (entry.slatted) hasSlatted = true;
      const shardGeometries = [];
      for (const shard of entry.shardSet ?? []) shardGeometries.push(shard.geometry);
      addDebrisGeometries(debrisGeometryByMaterial, material, shardGeometries);
    }
    if (crateCount > 0) {
      const crateShardGeometries = [];
      for (const shard of debrisSets.crateShard ?? []) crateShardGeometries.push(shard.geometry);
      for (const set of crateSets) {
        for (const shard of set) crateShardGeometries.push(shard.geometry);
      }
      addDebrisGeometries(debrisGeometryByMaterial, crateMaterial, crateShardGeometries);
    }
    if (solidCount > 0) {
      const stoneGeometries = [];
      for (const shard of debrisSets.stoneChunk ?? []) stoneGeometries.push(shard.geometry);
      addDebrisGeometries(debrisGeometryByMaterial, stoneMaterial, stoneGeometries);
      addDebrisGeometries(debrisGeometryByMaterial, dustMaterial, [dustGeometry]);
    }
    if (hasSlatted) {
      const bridgeGeometries = [];
      for (const shard of debrisSets.bridgePlank ?? []) bridgeGeometries.push(shard.geometry);
      addDebrisGeometries(debrisGeometryByMaterial, bridgeMaterial, bridgeGeometries);
    }
    // Always: Barrel Party and bosses add barrels to arenas that have no props of their own.
    const scrapGeometries = [];
    for (const shard of debrisSets.propScrap ?? []) scrapGeometries.push(shard.geometry);
    addDebrisGeometries(debrisGeometryByMaterial, scrapMaterial, scrapGeometries);
    for (const [material, geometries] of debrisGeometryByMaterial) {
      const record = createBatchRecord(
        `debris:batch:${material.name ?? 'material'}`,
        material, false, false, DEBRIS.cap + COSMETIC_CAPACITY, geometries,
      );
      rememberBatch(debrisBatchesByMaterial, record);
    }
  }

  function configureDynamicProp(entry, prop, px, py, pz) {
    const kind = PROPS[prop.kind] ? prop.kind : 'barrel';
    const spec = PROPS[kind];
    entry.kind = kind;
    entry.spec = spec;
    const pair = propMaterialsRef?.[kind];
    entry.armedMaterial = pair?.armed ?? null;
    entry.primedMaterial = pair?.primed ?? null;
    const proxy = entry.proxy;
    const geometry = propGeometriesRef?.[kind] ?? proxy.geometry;
    if (proxy.geometry !== geometry) proxy.geometry = geometry;
    proxy.name = `prop:${prop.id}`;
    proxy.castShadow = true;
    proxy.receiveShadow = false;
    const status = prop.status ?? 'armed';
    const visible = status !== 'spent';
    proxy.visible = visible;
    const scale = status === 'primed' ? PROP_STATUS_SCALE : 1;
    proxy.scale.setScalar(scale);
    proxy.position.set(px, py + spec.height / 2, pz);
    const material = status === 'primed' ? entry.primedMaterial : entry.armedMaterial;
    if (material && proxy.material !== material) proxy.material = material;
    proxy.userData.id = prop.id;
    proxy.userData.propId = prop.id;
    proxy.userData.kind = kind;
    proxy.userData.status = status;
    proxy.userData.visible = visible;
    proxy.userData.height = spec.height;
    proxy.userData.primed = status === 'primed';

    const ring = entry.ringProxy;
    if (kind === 'mine') {
      ring.name = `propTriggerRing:${prop.id}`;
      ring.visible = visible && status === 'primed';
      ring.position.set(px, py + 0.025, pz);
      ring.userData.id = prop.id;
      ring.userData.propId = prop.id;
      ring.userData.kind = 'mine';
      ring.userData.status = status;
      ring.userData.visible = ring.visible;
      ring.userData.triggerRadius = spec.triggerRadius;
    } else {
      ring.name = `propTriggerRing:disabled:${entry.slot}`;
      ring.visible = false;
      ring.userData.id = 0;
      ring.userData.propId = 0;
      ring.userData.status = status;
      ring.userData.visible = false;
    }
    return { kind, status, visible, scale, material, height: spec.height };
  }

  function makeColoredBatchGeometry(geometry, color) {
    const base = geometry.index ? geometry.toNonIndexed() : geometry.clone();
    const count = base.getAttribute('position').count;
    const colors = new Float32Array(count * 3);
    const tint = new THREE.Color(color);
    for (let i = 0; i < count; i++) {
      colors[i * 3] = tint.r;
      colors[i * 3 + 1] = tint.g;
      colors[i * 3 + 2] = tint.b;
    }
    base.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
    return ownGeometry(base);
  }

  function buildDynamicPropPool(count) {
    propPoolGroup = new THREE.Group();
    propPoolGroup.name = 'destruction:propPool';
    propPoolGroup.visible = false;
    root.add(propPoolGroup);
    if (count <= 0) return;
    for (let slot = 0; slot < count; slot++) {
      const proxy = new THREE.Mesh(propGeometriesRef.barrel, propMaterialsRef.barrel.armed);
      proxy.name = `prop:pool-${slot}`;
      proxy.visible = false;
      proxy.castShadow = true;
      proxy.receiveShadow = false;
      proxy.userData = {
        type: 'prop', layer: 'destruction', part: 'prop', id: 0, propId: 0,
        kind: 'barrel', status: 'armed', visible: false, height: PROPS.barrel.height,
        primed: false,
      };
      propPoolGroup.add(proxy);
      const ringProxy = new THREE.Mesh(
        propRingGeometryRef,
        propTriggerMaterial,
      );
      ringProxy.name = `propTriggerRing:disabled:${slot}`;
      ringProxy.visible = false;
      ringProxy.castShadow = false;
      ringProxy.receiveShadow = false;
      ringProxy.userData = {
        type: 'propRing', layer: 'destruction', part: 'propRing', id: 0, propId: 0,
        kind: 'mine', status: 'armed', visible: false, triggerRadius: PROPS.mine.triggerRadius,
      };
      propPoolGroup.add(ringProxy);
      dynamicProps.push({
        slot, proxy, ringProxy, id: null, kind: 'barrel', spec: PROPS.barrel,
        armedMaterial: propMaterialsRef.barrel.armed,
        primedMaterial: propMaterialsRef.barrel.primed,
        renderVisible: false, renderStatus: 'armed', renderKind: 'barrel',
        renderPx: 0, renderPy: 0, renderPz: 0, renderScale: 1, renderHeight: PROPS.barrel.height,
      });
    }
    const batchArmedMaterial = ownMaterial(new THREE.MeshStandardMaterial({
      color: '#FFFFFF', vertexColors: true, roughness: 0.5, metalness: 0.34,
    }));
    batchArmedMaterial.name = 'destruction:propBatch:armed';
    batchArmedMaterial.userData = { part: 'propBatch', status: 'armed' };
    if (propArt) {
      batchArmedMaterial.map = propArt.material.map;
      batchArmedMaterial.normalMap = propArt.material.normalMap;
      batchArmedMaterial.normalScale.copy(propArt.material.normalScale);
    }
    const batchPrimedMaterial = ownMaterial(new THREE.MeshStandardMaterial({
      color: '#FFFFFF', vertexColors: true, roughness: 0.34, metalness: 0.3,
      emissive: '#FF8A2B', emissiveIntensity: 1.2, transparent: true, opacity: 0.96,
    }));
    batchPrimedMaterial.name = 'destruction:propBatch:primed';
    batchPrimedMaterial.userData = {
      part: 'propBatch', status: 'primed',
      baseEmissive: Number.isFinite(batchPrimedMaterial.emissiveIntensity)
        ? batchPrimedMaterial.emissiveIntensity : 1,
    };
    primedMaterials.push(batchPrimedMaterial);
    const kindGeometries = {};
    let armVertices = 0;
    let armIndices = 0;
    for (const kind of Object.keys(PROPS)) {
      const armedGeometry = makeColoredBatchGeometry(
        propGeometriesRef[kind], propMaterialsRef[kind].armed.color,
      );
      const primedGeometry = makeColoredBatchGeometry(
        propGeometriesRef[kind], propMaterialsRef[kind].primed.color,
      );
      kindGeometries[kind] = { armed: armedGeometry, primed: primedGeometry };
      const armedCount = armedGeometry.getAttribute('position').count;
      const primedCount = primedGeometry.getAttribute('position').count;
      armVertices += armedCount;
      armIndices += armedCount;
    }
    const ringBatchGeometry = makeColoredBatchGeometry(
      propRingGeometryRef, propTriggerMaterial.color,
    );
    const ringBatchCount = ringBatchGeometry.getAttribute('position').count;
    let primedVertices = 0;
    let primedIndices = 0;
    for (const kind of Object.keys(PROPS)) {
      const geom = kindGeometries[kind].primed;
      const count = geom.getAttribute('position').count;
      primedVertices += count;
      primedIndices += count;
    }
    primedVertices += ringBatchCount;
    primedIndices += ringBatchCount;
    const makeBatch = (status, instances, vertices, indices, material) => {
      const batch = new THREE.BatchedMesh(
        Math.max(1, instances), Math.max(1, vertices), Math.max(1, indices), material,
      );
      batch.name = `destruction:props:${status}`;
      batch.visible = false;
      batch.castShadow = true;
      batch.receiveShadow = false;
      batch.frustumCulled = false;
      batch.userData = {
        type: 'propBatch', layer: 'destruction', part: 'propBatch', status,
      };
      root.add(batch);
      return batch;
    };
    const armedBatch = makeBatch('armed', count, armVertices, armIndices, batchArmedMaterial);
    const primedBatch = makeBatch(
      'primed', count * 2, primedVertices, primedIndices, batchPrimedMaterial,
    );
    for (const kind of Object.keys(PROPS)) {
      armedBatch.addGeometry(kindGeometries[kind].armed);
      primedBatch.addGeometry(kindGeometries[kind].primed);
    }
    primedBatch.addGeometry(ringBatchGeometry);
    for (let slot = 0; slot < count; slot++) {
      const armedId = armedBatch.addInstance(0);
      armedBatch.setVisibleAt(armedId, false);
      const primedId = primedBatch.addInstance(0);
      primedBatch.setVisibleAt(primedId, false);
      const ringId = primedBatch.addInstance(0);
      primedBatch.setVisibleAt(ringId, false);
    }
    propBatches.armed = armedBatch;
    propBatches.primed = primedBatch;
    propRingGeometryId = Object.keys(PROPS).length;
    propBatchPoolSize = count;
  }

  function resetDynamicProps() {
    for (const entry of dynamicProps) {
      entry.id = null;
      entry.proxy.visible = false;
      entry.ringProxy.visible = false;
    }
    dynamicPropsById.clear();
  }

  function releaseDynamicProp(entry) {
    if (entry.id !== null) dynamicPropsById.delete(entry.id);
    entry.id = null;
    entry.proxy.visible = false;
    entry.ringProxy.visible = false;
  }

  function load(arena, theme) {
    if (disposed) return;
    releaseAll();
    loaded = !!arena;
    if (!arena) return;

    const trimColor = theme?.trim ?? '#C5CEC9';
    const fasciaColor = theme?.fascia ?? '#4F5A5E';
    const floorColor = theme?.floorB ?? '#449C50';
    const skyColor = theme?.sky ?? '#8ED4FF';

    sourceGroup = new THREE.Group();
    sourceGroup.name = 'destruction:sources';
    sourceGroup.visible = false;
    sourceGroup.userData = { batchSources: true };
    root.add(sourceGroup);

    const unitBox = ownGeometry(new THREE.BoxGeometry(1, 1, 1));
    unitBox.name = 'destructionUnitBox';
    chipGeometry = unitBox;
    const slatX = ownGeometry(createSlattedBoxGeometry(8, 0.08, 'x'));
    slatX.name = 'destructibleSlatsX';
    slatXGeometry = slatX;
    const slatZ = ownGeometry(createSlattedBoxGeometry(8, 0.08, 'z'));
    slatZ.name = 'destructibleSlatsZ';
    slatZGeometry = slatZ;
    notchedCrateGeometry = ownGeometry(createNotchGeometry());
    crackGeometry = ownGeometry(createCrackGeometry());
    const frameGeometry = ownGeometry(createFrameGeometry());
    outlineFrameGeometry = frameGeometry;
    const chevronGeometry = ownGeometry(createChevronGeometry());
    const toppleOutlineGeometry = ownGeometry(createToppleOutlineGeometry());
    const bandRingGeometry = ownGeometry(createBandRingGeometry());
    dustGeometry = ownGeometry(new THREE.IcosahedronGeometry(0.18, 1));
    dustGeometry.name = 'destructionDust';

    propArt = null;
    const propMeshes = assetMeshesOf(
      assetsOf(scene), 'props', Object.values(PROP_ART_MESHES),
    );
    if (propMeshes) {
      const material = materialOfMesh(propMeshes[PROP_ART_MESHES.barrel])
        ?? materialOfMesh(propMeshes[PROP_ART_MESHES.crystal])
        ?? materialOfMesh(propMeshes[PROP_ART_MESHES.mine]);
      if (material) {
        propArt = {
          material,
          geometries: {
            barrel: propMeshes[PROP_ART_MESHES.barrel].geometry,
            crystal: propMeshes[PROP_ART_MESHES.crystal].geometry,
            mine: propMeshes[PROP_ART_MESHES.mine].geometry,
          },
        };
      }
    }
    const propGeometries = {};
    for (const kind of Object.keys(PROPS)) {
      propGeometries[kind] = propArt
        ? propArt.geometries[kind]
        : ownGeometry(createPropGeometry(kind));
    }
    const triggerRingGeometry = ownGeometry(createPropTriggerRingGeometry());
    propGeometriesRef = propGeometries;
    propRingGeometryRef = triggerRingGeometry;

    crateTexture = textures?.get
      ? textures.get('crate', { color: '#C97A40', size: 64, draw: drawCrate })
      : null;

    crateMaterial = ownMaterial(new THREE.MeshStandardMaterial({
      color: crateTexture ? '#FFFFFF' : '#C97A40',
      map: crateTexture,
      roughness: 0.72,
      metalness: 0.03,
    }));
    crateMaterial.name = 'destructionCrate';
    crateMaterial.userData = { part: 'crate' };

    stoneMaterial = ownMaterial(new THREE.MeshStandardMaterial({
      color: floorColor, roughness: 0.9, metalness: 0.03,
    }));
    stoneMaterial.name = 'debrisStoneChunk';
    stoneMaterial.userData = { part: 'debris', kind: 'stoneChunk' };

    bridgeMaterial = ownMaterial(new THREE.MeshStandardMaterial({
      color: trimColor, roughness: 0.78, metalness: 0.06,
    }));
    bridgeMaterial.name = 'debrisBridgePlank';
    bridgeMaterial.userData = { part: 'debris', kind: 'bridgePlank' };

    scrapMaterial = ownMaterial(new THREE.MeshStandardMaterial({
      color: fasciaColor, roughness: 0.4, metalness: 0.62,
    }));
    scrapMaterial.name = 'debrisPropScrap';
    scrapMaterial.userData = { part: 'debris', kind: 'propScrap' };

    crackMaterial = ownMaterial(new THREE.MeshStandardMaterial({
      color: '#231A17', roughness: 0.96, metalness: 0.02,
    }));
    crackMaterial.name = 'destructionCrack';
    crackMaterial.userData = { part: 'solidCrack' };

    chipMaterial = ownMaterial(new THREE.MeshStandardMaterial({
      color: '#1B1310', roughness: 0.98, metalness: 0.01,
    }));
    chipMaterial.name = 'destructionChip';
    chipMaterial.userData = { part: 'solidChip' };

    outlineMaterial = ownMaterial(new THREE.MeshBasicMaterial({
      color: '#FFE066', transparent: true, opacity: 0.85, side: THREE.DoubleSide, depthWrite: false,
    }));
    outlineMaterial.name = 'destructionWarningOutline';
    outlineMaterial.userData = { part: 'solidOutline' };

    bandMaterial = ownMaterial(new THREE.MeshStandardMaterial({
      color: '#B8C2C6', roughness: 0.3, metalness: 0.85,
    }));
    bandMaterial.name = 'destructionHeavyBand';
    bandMaterial.userData = { part: 'solidBand' };

    chevronMaterial = ownMaterial(new THREE.MeshBasicMaterial({
      color: '#FFD23F', transparent: true, opacity: 0.92, side: THREE.DoubleSide, depthWrite: false,
    }));
    chevronMaterial.name = 'destructionWarningChevron';
    chevronMaterial.userData = { part: 'solidChevron' };

    toppleOutlineMaterial = ownMaterial(new THREE.MeshBasicMaterial({
      color: '#FF7A3D', transparent: true, opacity: 0.9, side: THREE.DoubleSide, depthWrite: false,
    }));
    toppleOutlineMaterial.name = 'destructionToppleOutline';
    toppleOutlineMaterial.userData = { part: 'toppleOutline' };

    dustMaterial = ownMaterial(new THREE.MeshBasicMaterial({
      color: '#CDBFA8', transparent: true, opacity: 0.5, depthWrite: false,
    }));
    dustMaterial.name = 'destructionDust';
    dustMaterial.userData = { part: 'dust' };

    propTriggerMaterial = ownMaterial(new THREE.MeshBasicMaterial({
      color: '#FF3B2F', transparent: true, opacity: 0.85, side: THREE.DoubleSide, depthWrite: false,
    }));
    propTriggerMaterial.name = 'propMineTriggerRingMaterial';
    propTriggerMaterial.userData = { part: 'propRing', kind: 'mine' };

    const solidMaterial = ownMaterial(new THREE.MeshStandardMaterial({
      color: floorColor, roughness: 0.86, metalness: 0.04,
    }));
    solidMaterial.name = 'destructibleSolid';
    solidMaterial.userData = { part: 'destructibleSolid' };

    const slattedMaterial = ownMaterial(new THREE.MeshStandardMaterial({
      color: trimColor, roughness: 0.62, metalness: 0.08,
    }));
    slattedMaterial.name = 'destructibleSlats';
    slattedMaterial.userData = { part: 'destructibleSlatted', slatted: true };

    const heavySolidMaterial = ownMaterial(new THREE.MeshStandardMaterial({
      color: floorColor, roughness: 0.55, metalness: 0.38,
    }));
    heavySolidMaterial.name = 'destructibleHeavySolid';
    heavySolidMaterial.userData = { part: 'destructibleSolid', heavy: true };

    const heavySlattedMaterial = ownMaterial(new THREE.MeshStandardMaterial({
      color: trimColor, roughness: 0.48, metalness: 0.32,
    }));
    heavySlattedMaterial.name = 'destructibleHeavySlats';
    heavySlattedMaterial.userData = { part: 'destructibleSlatted', slatted: true, heavy: true };

    // Version 2 art is used only when the latched asset and every mesh it needs
    // are present; otherwise the matching V1 path stays in place.
    crateArt = null;
    const crateMeshes = assetMeshesOf(
      assetsOf(scene), 'crate', ['SM_Crate_Wood', 'SM_Crate_Wood_Dmg1'],
    );
    if (crateMeshes) {
      const material = materialOfMesh(crateMeshes.SM_Crate_Wood)
        ?? materialOfMesh(crateMeshes.SM_Crate_Wood_Dmg1);
      if (material) {
        crateArt = {
          material,
          geometries: new Map([
            [chipGeometry, crateMeshes.SM_Crate_Wood.geometry],
            [notchedCrateGeometry, crateMeshes.SM_Crate_Wood_Dmg1.geometry],
          ]),
        };
      }
    }
    pillarArt = null;
    const pillarKit = Object.hasOwn(PILLAR_KITS, arena.id) ? PILLAR_KITS[arena.id] : null;
    if (pillarKit) {
      const pillarMeshes = assetMeshesOf(
        assetsOf(scene), pillarKit.asset, [pillarKit.mesh],
      );
      if (pillarMeshes) {
        const node = pillarMeshes[pillarKit.mesh];
        const material = materialOfMesh(node);
        if (material) {
          const scaled = node.geometry.clone();
          scaled.applyMatrix4(new THREE.Matrix4().makeScale(
            1 / pillarKit.size.x, 1 / pillarKit.size.y, 1 / pillarKit.size.z,
          ));
          scaled.name = 'destructionPillarUnit';
          scaled.computeBoundingBox();
          scaled.computeBoundingSphere();
          ownGeometry(scaled);
          pillarArt = { material, geometry: scaled };
        }
      }
    }
    if (pillarArt) {
      heavySolidMaterial.color.set(pillarKit.shard.color);
      heavySolidMaterial.roughness = pillarKit.shard.roughness;
      heavySolidMaterial.metalness = pillarKit.shard.metalness;
    }

    const propMaterials = {};
    for (const kind of Object.keys(PROPS)) {
      const pair = createPropMaterials(kind, theme);
      pair.armed = ownMaterial(pair.armed);
      pair.primed = ownMaterial(pair.primed);
      if (propArt) {
        pair.armed.map = propArt.material.map;
        pair.armed.normalMap = propArt.material.normalMap;
        pair.armed.normalScale.copy(propArt.material.normalScale);
      }
      const base = Number.isFinite(pair.primed.emissiveIntensity) ? pair.primed.emissiveIntensity : 1;
      pair.primed.userData = { ...pair.primed.userData, baseEmissive: base };
      primedMaterials.push(pair.primed);
      propMaterials[kind] = pair;
    }
    propMaterialsRef = propMaterials;

    // One shard set per debris kind and three seeds per crate/solid size.
    debrisSets = buildDebrisSets(library);
    crateSets = FRACTURE_SEEDS.map((seed) => library.shards(CRATE_SIZE, seed, SOLID_SHARD_COUNT));
    for (const def of arena.solids ?? []) {
      if (def.destructible) solidSetsFor(def);
    }

    // Crates.
    for (const crate of arena.crates ?? []) {
      const mesh = new THREE.Mesh(unitBox, crateMaterial);
      mesh.name = `crate:${crate.id}`;
      const px = Number.isFinite(crate.pos?.x) ? crate.pos.x : 0;
      const py = Number.isFinite(crate.pos?.y) ? crate.pos.y : 0;
      const pz = Number.isFinite(crate.pos?.z) ? crate.pos.z : 0;
      mesh.position.set(px, py + 0.5, pz);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      const maxHp = Number.isFinite(crate.maxHp) ? crate.maxHp : 1;
      mesh.userData = {
        type: 'crate', layer: 'destruction', part: 'crate', id: crate.id, crateId: crate.id,
        alive: true, hp: maxHp, maxHp, damaged: false,
      };
      const crack = new THREE.Mesh(crackGeometry, crackMaterial);
      crack.name = `crateCrack:${crate.id}`;
      crack.visible = false;
      crack.castShadow = false;
      crack.receiveShadow = false;
      crack.userData = { type: 'crateDetail', layer: 'destruction', part: 'crateCrack', id: crate.id };
      mesh.add(crack);
      sourceGroup.add(mesh);
      crates.set(crate.id, {
        mesh, crack, def: crate, lastSpawnTick: null, crateArt: crateArt !== null,
      });
    }

    // Props: barrel, crystal and mine at their PROPS sizes.
    for (const prop of arena.props ?? []) {
      const kind = PROPS[prop.kind] ? prop.kind : 'barrel';
      const spec = PROPS[kind];
      const mesh = new THREE.Mesh(propGeometries[kind], propMaterials[kind].armed);
      mesh.name = `prop:${prop.id}`;
      const px = Number.isFinite(prop.pos?.x) ? prop.pos.x : 0;
      const py = Number.isFinite(prop.pos?.y) ? prop.pos.y : 0;
      const pz = Number.isFinite(prop.pos?.z) ? prop.pos.z : 0;
      mesh.position.set(px, py + spec.height / 2, pz);
      mesh.castShadow = true;
      mesh.receiveShadow = false;
      mesh.userData = {
        type: 'prop', layer: 'destruction', part: 'prop', id: prop.id, propId: prop.id,
        kind, status: 'armed', visible: true, height: spec.height, primed: false,
      };
      root.add(mesh);
      let ring = null;
      if (kind === 'mine') {
        ring = new THREE.Mesh(triggerRingGeometry, propTriggerMaterial);
        ring.name = `propTriggerRing:${prop.id}`;
        ring.visible = false;
        ring.castShadow = false;
        ring.receiveShadow = false;
        ring.position.set(px, py + 0.025, pz);
        ring.userData = {
          type: 'propRing', layer: 'destruction', part: 'propRing', id: prop.id, propId: prop.id,
          kind: 'mine', status: 'armed', triggerRadius: spec.triggerRadius,
        };
        root.add(ring);
      }
      props.set(prop.id, {
        mesh, def: prop, kind, spec, ring,
        armedMaterial: propMaterials[kind].armed,
        primedMaterial: propMaterials[kind].primed,
      });
    }

    buildDynamicPropPool(Math.max(0, MAX_PROPS - (arena.props?.length ?? 0)));

    // Destructible solids.
    for (const def of arena.solids ?? []) {
      if (!def.destructible) continue;
      const w = def.max.x - def.min.x;
      const h = def.max.y - def.min.y;
      const d = def.max.z - def.min.z;
      const slatted = def.kind === 'crumble' || def.kind === 'bridge';
      const deck = def.kind === 'bridge' || def.kind === 'crumble' || def.kind === 'floor';
      const heavy = def.coverClass === 'heavy';
      const splitAlongX = w >= d;
      const geometry = slatted ? (splitAlongX ? slatX : slatZ) : unitBox;
      const material = slatted
        ? (heavy ? heavySlattedMaterial : slattedMaterial)
        : (heavy ? heavySolidMaterial : solidMaterial);
      const mesh = new THREE.Mesh(geometry, material);
      mesh.name = `destructible:${def.id}`;
      mesh.position.set((def.min.x + def.max.x) / 2, (def.min.y + def.max.y) / 2,
        (def.min.z + def.max.z) / 2);
      mesh.scale.set(w, h, d);
      mesh.castShadow = true;
      mesh.receiveShadow = deck;
      const boxObj = boxOf(def);
      mesh.userData = {
        type: 'destructibleSolid', layer: 'destruction', part: 'destructibleSolid',
        id: def.id, solidId: def.id, kind: def.kind, destructible: true, slatted,
        heavy, coverClass: def.coverClass ?? 'none', stage: 'intact', status: 'intact',
        toppled: false, box: boxObj,
      };

      const crack = new THREE.Mesh(crackGeometry, crackMaterial);
      crack.name = `solidCrack:${def.id}`;
      crack.visible = false;
      crack.castShadow = false;
      crack.receiveShadow = false;
      crack.userData = {
        type: 'solidCrack', layer: 'destruction', part: 'solidCrack', id: def.id, solidId: def.id,
      };
      mesh.add(crack);

      const chip = new THREE.Mesh(unitBox, chipMaterial);
      chip.name = `solidChip:${def.id}`;
      chip.position.set(0.37, 0.37, 0.37);
      chip.scale.set(0.26, 0.26, 0.26);
      chip.visible = false;
      chip.castShadow = false;
      chip.receiveShadow = false;
      chip.userData = {
        type: 'solidChip', layer: 'destruction', part: 'solidChip', id: def.id, solidId: def.id,
      };
      mesh.add(chip);

      const outline = new THREE.Mesh(frameGeometry, outlineMaterial);
      outline.name = `solidOutline:${def.id}`;
      outline.scale.set(1.06, 1.06, 1.06);
      outline.visible = false;
      outline.castShadow = false;
      outline.receiveShadow = false;
      outline.userData = {
        type: 'solidOutline', layer: 'destruction', part: 'solidOutline', id: def.id, solidId: def.id,
      };
      mesh.add(outline);

      sourceGroup.add(mesh);
      const shardSets = solidSetsFor(def);
      solids.set(def.id, {
        mesh, def, slatted, heavy, isBridge: def.kind === 'bridge', baseGeometry: geometry,
        crack, chip, outline, boxObj,
        pillarArt: pillarArt !== null && material === heavySolidMaterial,
        shardSet: shardSets[Math.abs(Math.trunc(def.id ?? 0)) % shardSets.length],
        lastSpawnTick: null,
      });
    }

    heavyBands = buildInstanced(
      bandRingGeometry, bandMaterial, HEAVY_BAND_CAPACITY, 'destruction:heavyBands',
      { type: 'coverBand', layer: 'destruction', part: 'solidBand', batch: 'heavyBands' },
    );
    warningChevrons = buildInstanced(
      chevronGeometry, chevronMaterial, WARNING_CHEVRON_CAPACITY, 'destruction:warningChevrons',
      { type: 'solidChevron', layer: 'destruction', part: 'solidChevron', batch: 'warningChevrons' },
    );
    toppleOutlines = buildInstanced(
      toppleOutlineGeometry, toppleOutlineMaterial, TOPPLE_OUTLINE_CAPACITY,
      'destruction:toppleOutlines',
      { type: 'toppleOutline', layer: 'destruction', part: 'toppleOutline', batch: 'toppleOutlines' },
    );

    buildDebrisPool();
    buildCosmeticPool();
    buildBatches();
    res.setPooled?.('destruction', 0);
  }

  function debrisMaterialFor(kind) {
    if (kind === 'crateShard') return crateMaterial;
    if (kind === 'bridgePlank') return bridgeMaterial;
    if (kind === 'propScrap') return scrapMaterial;
    return stoneMaterial;
  }

  function fillById(list, map) {
    map.clear();
    for (let i = 0; i < list.length; i++) {
      const item = list[i];
      if (item && item.id !== undefined) map.set(item.id, item);
    }
  }

  function addWarningChevrons(mesh, scaleX, scaleZ) {
    if (!warningChevrons || warningChevrons.count >= WARNING_CHEVRON_CAPACITY) return;
    const alongX = scaleX >= scaleZ;
    const length = alongX ? scaleX : scaleZ;
    const count = Math.min(12, Math.max(2, Math.round(length / 0.35)));
    const size = Math.max(0.55, Math.min(1.1, Math.min(scaleX, scaleZ) * 0.75));
    for (let i = 0; i < count && warningChevrons.count < WARNING_CHEVRON_CAPACITY; i++) {
      const t = count === 1 ? 0 : (i / (count - 1)) * 0.8 - 0.4;
      if (alongX) scratchPos.set(t, 0.51, 0.47);
      else scratchPos.set(0.47, 0.51, t);
      scratchPos.applyMatrix4(mesh.matrix);
      dummy.position.copy(scratchPos);
      if (alongX) {
        scratchQuatLocal.setFromAxisAngle(UP, Math.PI);
      } else {
        scratchQuatLocal.setFromAxisAngle(UP, -Math.PI / 2);
      }
      scratchQuat.copy(mesh.quaternion).multiply(scratchQuatLocal);
      dummy.quaternion.copy(scratchQuat);
      dummy.scale.setScalar(size);
      dummy.updateMatrix();
      warningChevrons.setMatrixAt(warningChevrons.count, dummy.matrix);
      warningChevrons.count += 1;
    }
  }

  const UP = new THREE.Vector3(0, 1, 0);

  function addToppleOutline(def, toppleDir) {
    if (!toppleOutlines || toppleOutlines.count >= TOPPLE_OUTLINE_CAPACITY) return;
    const target = solidBoxAt(def, { stage: 'toppled', toppleDir });
    if (!target) return;
    const axis = toppleDir[1] === 'z' ? 'z' : 'x';
    const length = target.max[axis] - target.min[axis];
    const perpendicular = axis === 'x'
      ? target.max.z - target.min.z
      : target.max.x - target.min.x;
    const cx = (target.min.x + target.max.x) / 2;
    const cz = (target.min.z + target.max.z) / 2;
    let rotY = 0;
    if (toppleDir === '-x') rotY = Math.PI;
    else if (toppleDir === '+z') rotY = -Math.PI / 2;
    else if (toppleDir === '-z') rotY = Math.PI / 2;
    dummy.position.set(cx, target.min.y + 0.025, cz);
    dummy.rotation.set(0, rotY, 0);
    dummy.scale.set(length, 1, perpendicular);
    dummy.updateMatrix();
    toppleOutlines.setMatrixAt(toppleOutlines.count, dummy.matrix);
    toppleOutlines.count += 1;
  }

  function updateCrates(prev, curr, alpha, tick) {
    const prevList = listOf(prev?.crates);
    fillById(prevList, prevCrateById);
    const states = interpolateList(prevList, listOf(curr?.crates), alpha);
    const seen = new Set();
    for (const state of states) {
      if (!state || state.id === undefined) continue;
      const entry = crates.get(state.id);
      if (!entry) continue;
      seen.add(state.id);
      const alive = state.alive !== false;
      const pos = state.pos ?? entry.def.pos;
      const px = Number.isFinite(pos?.x) ? pos.x : 0;
      const py = Number.isFinite(pos?.y) ? pos.y : 0;
      const pz = Number.isFinite(pos?.z) ? pos.z : 0;
      const maxHp = entry.mesh.userData.maxHp;
      const hp = Number.isFinite(state.hp) ? state.hp : maxHp;
      const damaged = alive && hp < maxHp;
      const geometry = damaged ? notchedCrateGeometry : chipGeometry;
      if (entry.mesh.geometry !== geometry) entry.mesh.geometry = geometry;
      entry.mesh.position.set(px, py + 0.5, pz);
      entry.mesh.visible = alive;
      entry.mesh.userData.alive = alive;
      entry.mesh.userData.hp = hp;
      entry.mesh.userData.damaged = damaged;
      entry.mesh.userData.visible = alive;
      entry.crack.visible = damaged && entry.crateArt !== true;
      const before = prevCrateById.get(state.id);
      if (before && before.alive !== false && !alive && entry.lastSpawnTick !== tick) {
        entry.lastSpawnTick = tick;
        spawnCrateShards(entry, state);
      }
    }
    for (const [id, entry] of crates) {
      if (!seen.has(id)) {
        entry.mesh.visible = false;
        entry.crack.visible = false;
        entry.mesh.userData.alive = false;
        entry.mesh.userData.visible = false;
      }
    }
  }

  function updateProps(prev, curr, alpha, timeSec, resetDynamic = false) {
    if (resetDynamic) resetDynamicProps();
    const prevList = resetDynamic ? [] : listOf(prev?.props);
    const states = interpolateList(prevList, listOf(curr?.props), alpha);
    const seenStatic = new Set();
    const seenDynamic = new Set();
    let dynamicVisibleCount = 0;

    for (const state of states) {
      if (!state || state.id === undefined) continue;
      const status = state.status ?? 'armed';
      const staticEntry = props.get(state.id);
      if (staticEntry) {
        seenStatic.add(state.id);
        const pos = state.pos ?? staticEntry.def.pos;
        const px = Number.isFinite(pos?.x) ? pos.x : 0;
        const py = Number.isFinite(pos?.y) ? pos.y : 0;
        const pz = Number.isFinite(pos?.z) ? pos.z : 0;
        const visible = status !== 'spent';
        staticEntry.mesh.visible = visible;
        staticEntry.mesh.userData.status = status;
        staticEntry.mesh.userData.visible = visible;
        staticEntry.mesh.userData.primed = status === 'primed';
        staticEntry.mesh.userData.kind = staticEntry.kind;
        if (visible) {
          const scale = status === 'primed' ? PROP_STATUS_SCALE : 1;
          staticEntry.mesh.scale.setScalar(scale);
          staticEntry.mesh.position.set(px, py + staticEntry.spec.height / 2, pz);
          const material = status === 'primed'
            ? staticEntry.primedMaterial
            : staticEntry.armedMaterial;
          if (material && staticEntry.mesh.material !== material) staticEntry.mesh.material = material;
          if (staticEntry.ring) {
            staticEntry.ring.visible = status === 'primed';
            staticEntry.ring.position.set(px, py + 0.025, pz);
            staticEntry.ring.userData.status = status;
            staticEntry.ring.userData.visible = staticEntry.ring.visible;
          }
        } else if (staticEntry.ring) {
          staticEntry.ring.visible = false;
          staticEntry.ring.userData.status = status;
          staticEntry.ring.userData.visible = false;
        }
        continue;
      }

      let entry = dynamicPropsById.get(state.id);
      if (!entry) {
        entry = dynamicProps.find((candidate) => candidate.id === null);
        if (!entry) continue;
        entry.id = state.id;
        dynamicPropsById.set(state.id, entry);
      }
      seenDynamic.add(state.id);
      const pos = state.pos ?? { x: 0, y: 0, z: 0 };
      const px = Number.isFinite(pos?.x) ? pos.x : 0;
      const py = Number.isFinite(pos?.y) ? pos.y : 0;
      const pz = Number.isFinite(pos?.z) ? pos.z : 0;
      const info = configureDynamicProp(entry, state, px, py, pz);
      entry.renderVisible = info.visible;
      entry.renderStatus = info.status === 'primed' ? 'primed' : 'armed';
      entry.renderKind = info.kind;
      entry.renderPx = px;
      entry.renderPy = py;
      entry.renderPz = pz;
      entry.renderScale = info.scale;
      entry.renderHeight = info.height;
      if (info.visible) {
        dynamicVisibleCount += 1;
      }
    }

    for (const [id, entry] of props) {
      if (seenStatic.has(id)) continue;
      entry.mesh.visible = false;
      entry.mesh.userData.visible = false;
      if (entry.ring) {
        entry.ring.visible = false;
        entry.ring.userData.visible = false;
      }
    }
    for (const entry of dynamicProps) {
      if (entry.id !== null && !seenDynamic.has(entry.id)) releaseDynamicProp(entry);
    }

    const individual = dynamicVisibleCount <= DYNAMIC_PROP_MESH_LIMIT;
    if (propPoolGroup) propPoolGroup.visible = individual && dynamicVisibleCount > 0;
    const armedBatch = propBatches.armed;
    const primedBatch = propBatches.primed;
    if (armedBatch && primedBatch && propBatchPoolSize > 0) {
      if (individual) {
        armedBatch.visible = false;
        primedBatch.visible = false;
        armedBatch.count = 0;
        primedBatch.count = 0;
      } else {
        for (let slot = 0; slot < propBatchPoolSize; slot++) {
          armedBatch.setVisibleAt(slot, false);
          primedBatch.setVisibleAt(slot, false);
          primedBatch.setVisibleAt(propBatchPoolSize + slot, false);
        }
        let armedActive = 0;
        let primedActive = 0;
        for (const entry of dynamicProps) {
          if (!entry.renderVisible || entry.id === null) continue;
          const kindId = PROP_KIND_INDEX[entry.renderKind] ?? 0;
          if (entry.renderStatus === 'armed') {
            const instanceId = entry.slot;
            armedBatch.setGeometryIdAt(instanceId, kindId);
            dummy.position.set(
              entry.renderPx, entry.renderPy + entry.renderHeight / 2, entry.renderPz,
            );
            dummy.quaternion.set(0, 0, 0, 1);
            dummy.scale.setScalar(entry.renderScale);
            dummy.updateMatrix();
            armedBatch.setMatrixAt(instanceId, dummy.matrix);
            armedBatch.setVisibleAt(instanceId, true);
            armedActive += 1;
          } else {
            const instanceId = entry.slot;
            primedBatch.setGeometryIdAt(instanceId, kindId);
            dummy.position.set(
              entry.renderPx, entry.renderPy + entry.renderHeight / 2, entry.renderPz,
            );
            dummy.quaternion.set(0, 0, 0, 1);
            dummy.scale.setScalar(entry.renderScale);
            dummy.updateMatrix();
            primedBatch.setMatrixAt(instanceId, dummy.matrix);
            primedBatch.setVisibleAt(instanceId, true);
            if (entry.renderKind === 'mine') {
              const ringId = propBatchPoolSize + entry.slot;
              primedBatch.setGeometryIdAt(ringId, propRingGeometryId);
              dummy.position.set(entry.renderPx, entry.renderPy + 0.025, entry.renderPz);
              dummy.quaternion.set(0, 0, 0, 1);
              dummy.scale.set(1, 1, 1);
              dummy.updateMatrix();
              primedBatch.setMatrixAt(ringId, dummy.matrix);
              primedBatch.setVisibleAt(ringId, true);
            }
            primedActive += 1;
          }
        }
        armedBatch.count = armedActive;
        primedBatch.count = primedActive;
        armedBatch.visible = armedActive > 0;
        primedBatch.visible = primedActive > 0;
      }
    }
    // Primed materials flash together unless reduced motion freezes them.
    for (const material of primedMaterials) {
      const base = material.userData?.baseEmissive ?? 1;
      if (reducedMotion) {
        material.emissiveIntensity = base * 0.9;
      } else {
        const pulse = 0.5 + 0.5 * Math.sin(timeSec * Math.PI * 2 * 4);
        material.emissiveIntensity = base * (0.35 + 0.65 * pulse);
      }
    }
  }

  function updateSolids(prev, curr, alpha, timeSec, tick) {
    const prevList = listOf(prev?.solids);
    const currList = listOf(curr?.solids);
    fillById(prevList, prevSolidById);
    fillById(currList, currSolidById);
    let bandCount = 0;
    let chevronCount = 0;
    let toppleCount = 0;
    if (heavyBands) heavyBands.count = 0;
    if (warningChevrons) warningChevrons.count = 0;
    if (toppleOutlines) toppleOutlines.count = 0;

    for (const [id, entry] of solids) {
      const state = currSolidById.get(id) ?? null;
      const prevState = prevSolidById.get(id) ?? null;
      const stage = state?.stage ?? 'intact';
      const status = state?.status ?? 'intact';
      const toppleDir = state?.toppleDir ?? null;
      const box = solidBoxAt(entry.def, state);
      const visible = box !== null && stage !== 'gone' && status !== 'gone';

      if (prevState && prevState.stage !== 'gone' && stage === 'gone'
        && entry.lastSpawnTick !== tick) {
        entry.lastSpawnTick = tick;
        spawnSolidShards(entry, entry.def);
      }
      if (prevState && prevState.stage === 'warning' && stage === 'toppled'
        && entry.lastSpawnTick !== tick) {
        entry.lastSpawnTick = tick;
        spawnDust(entry.def, state?.toppleDir ?? prevState.toppleDir);
      }

      const mesh = entry.mesh;
      if (!visible) {
        mesh.visible = false;
        entry.crack.visible = false;
        entry.chip.visible = false;
        entry.outline.visible = false;
        mesh.userData.stage = stage;
        mesh.userData.status = status;
        mesh.userData.toppled = false;
        mesh.userData.box = null;
        continue;
      }

      mesh.visible = true;
      let boxForData = box;
      let showCrack = false;
      let showChip = false;
      let showOutline = false;
      let warning = false;
      let falling = false;

      if (stage === 'warning' && toppleDir !== null) {
        falling = true;
        warning = true;
        topplePose(entry.def, state, alpha, poseScratch);
        mesh.position.set(poseScratch.x, poseScratch.y, poseScratch.z);
        mesh.rotation.set(poseScratch.rotationX, 0, poseScratch.rotationZ);
        mesh.scale.set(poseScratch.scaleX, poseScratch.scaleY, poseScratch.scaleZ);
        showCrack = true;
        showChip = true;
        showOutline = true;
        boxForData = solidBoxAt(entry.def, { stage: 'warning', toppleDir: null });
      } else if (stage === 'warning') {
        warning = true;
        const w = box.max.x - box.min.x;
        const h = box.max.y - box.min.y;
        const d = box.max.z - box.min.z;
        let x = (box.min.x + box.max.x) / 2;
        let y = (box.min.y + box.max.y) / 2;
        let z = (box.min.z + box.max.z) / 2;
        if (!reducedMotion) {
          const phase = timeSec * Math.PI * 2 * COVER_LOOK.shakeHz;
          x += Math.sin(phase) * COVER_LOOK.shakeAmplitude;
          z += Math.cos(phase) * COVER_LOOK.shakeAmplitude;
        }
        if (entry.isBridge) y -= COVER_LOOK.bridgeSag;
        mesh.position.set(x, y, z);
        mesh.rotation.set(0, 0, ASKEW);
        mesh.scale.set(w, h, d);
        showCrack = true;
        showChip = true;
        showOutline = true;
      } else if (stage === 'cracked') {
        const w = box.max.x - box.min.x;
        const h = box.max.y - box.min.y;
        const d = box.max.z - box.min.z;
        mesh.position.set((box.min.x + box.max.x) / 2, (box.min.y + box.max.y) / 2,
          (box.min.z + box.max.z) / 2);
        mesh.rotation.set(0, 0, ASKEW);
        mesh.scale.set(w, h, d);
        showCrack = true;
        showChip = true;
      } else if (stage === 'toppled') {
        if (entry.pillarArt) {
          const pose = topplePose(entry.def, { ticks: 0, toppleDir }, 0, poseScratch);
          mesh.position.set(pose.x, pose.y, pose.z);
          mesh.rotation.set(pose.rotationX, 0, pose.rotationZ);
          mesh.scale.set(pose.scaleX, pose.scaleY, pose.scaleZ);
        } else {
          const w = box.max.x - box.min.x;
          const h = box.max.y - box.min.y;
          const d = box.max.z - box.min.z;
          mesh.position.set((box.min.x + box.max.x) / 2, (box.min.y + box.max.y) / 2,
            (box.min.z + box.max.z) / 2);
          mesh.rotation.set(0, 0, 0);
          mesh.scale.set(w, h, d);
        }
        showCrack = true;
      } else {
        const w = box.max.x - box.min.x;
        const h = box.max.y - box.min.y;
        const d = box.max.z - box.min.z;
        mesh.position.set((box.min.x + box.max.x) / 2, (box.min.y + box.max.y) / 2,
          (box.min.z + box.max.z) / 2);
        mesh.rotation.set(0, 0, 0);
        mesh.scale.set(w, h, d);
      }

      entry.crack.visible = showCrack;
      // Non-slatted cracked/warning solids use the notched shape; slatted decks
      // cannot lose a corner from their slat geometry, so they show a chip mesh.
      const notchedShape = !entry.slatted && (stage === 'cracked' || stage === 'warning');
      const wantedGeometry = notchedShape ? notchedCrateGeometry : entry.baseGeometry;
      if (mesh.geometry !== wantedGeometry) mesh.geometry = wantedGeometry;
      entry.chip.visible = showChip && entry.slatted;
      entry.outline.visible = showOutline;
      mesh.userData.stage = stage;
      mesh.userData.status = status;
      mesh.userData.toppled = stage === 'toppled';
      entry.boxObj.min.x = boxForData.min.x;
      entry.boxObj.min.y = boxForData.min.y;
      entry.boxObj.min.z = boxForData.min.z;
      entry.boxObj.max.x = boxForData.max.x;
      entry.boxObj.max.y = boxForData.max.y;
      entry.boxObj.max.z = boxForData.max.z;
      mesh.userData.box = entry.boxObj;

      mesh.updateMatrix();

      if (entry.heavy && !entry.pillarArt && heavyBands
        && bandCount + 2 <= HEAVY_BAND_CAPACITY) {
        for (const height of COVER_LOOK.heavyBandHeights) {
          scratchLocal.makeTranslation(0, height, 0);
          scratchMatrix.multiplyMatrices(mesh.matrix, scratchLocal);
          heavyBands.setMatrixAt(bandCount, scratchMatrix);
          bandCount += 1;
        }
      }

      if (warning) {
        const sx = Math.abs(mesh.scale.x);
        const sz = Math.abs(mesh.scale.z);
        addWarningChevrons(mesh, sx, sz);
        chevronCount = warningChevrons ? warningChevrons.count : 0;
      }
      if (falling) {
        addToppleOutline(entry.def, toppleDir);
        toppleCount = toppleOutlines ? toppleOutlines.count : 0;
      }
    }

    if (heavyBands) {
      heavyBands.count = bandCount;
      heavyBands.visible = bandCount > 0;
      if (bandCount > 0) heavyBands.instanceMatrix.needsUpdate = true;
    }
    if (warningChevrons) {
      warningChevrons.count = chevronCount;
      warningChevrons.visible = chevronCount > 0;
      if (chevronCount > 0) warningChevrons.instanceMatrix.needsUpdate = true;
    }
    if (toppleOutlines) {
      toppleOutlines.count = toppleCount;
      toppleOutlines.visible = toppleCount > 0;
      if (toppleCount > 0) toppleOutlines.instanceMatrix.needsUpdate = true;
    }
    if (outlineMaterial) {
      if (reducedMotion) outlineMaterial.opacity = 0.85;
      else {
        const pulse = 0.5 + 0.5 * Math.sin(timeSec * Math.PI * 2 * COVER_LOOK.outlinePulseHz);
        outlineMaterial.opacity = 0.45 + 0.4 * pulse;
      }
    }
  }

  function updateDebris(prev, curr, alpha) {
    const states = interpolateList(listOf(prev?.debris), listOf(curr?.debris), alpha);
    let active = 0;
    for (let i = 0; i < debrisPool.length; i++) {
      const mesh = debrisPool[i];
      if (i >= states.length) {
        if (mesh.visible) mesh.visible = false;
        mesh.userData.active = false;
        continue;
      }
      const state = states[i];
      if (!state) {
        mesh.visible = false;
        mesh.userData.active = false;
        continue;
      }
      const kind = Object.hasOwn(debrisSets, state.kind) ? state.kind : 'stoneChunk';
      const set = debrisSets[kind];
      const shard = set[debrisShardIndex(state.id, set.length)];
      const material = debrisMaterialFor(kind);
      if (mesh.geometry !== shard.geometry) mesh.geometry = shard.geometry;
      if (mesh.material !== material) mesh.material = material;
      const pos = state.pos ?? { x: 0, y: 0, z: 0 };
      const px = Number.isFinite(pos.x) ? pos.x : 0;
      const py = Number.isFinite(pos.y) ? pos.y : 0;
      const pz = Number.isFinite(pos.z) ? pos.z : 0;
      debrisRotation(state.id, pos, rotationScratch);
      mesh.position.set(px, py, pz);
      mesh.rotation.set(rotationScratch.x, rotationScratch.y, rotationScratch.z);
      const fade = debrisFade(state.ttl);
      const scale = (DEBRIS.radius / shard.radius) * fade;
      mesh.scale.setScalar(scale);
      const alive = fade > 0;
      mesh.visible = alive;
      mesh.userData.id = state.id;
      mesh.userData.kind = kind;
      mesh.userData.visible = alive;
      mesh.userData.active = alive;
      mesh.userData.ttl = Number.isFinite(state.ttl) ? state.ttl : DEBRIS.ttlTicks;
      if (alive) active += 1;
    }
    res.setPooled?.('destruction', active);
  }

  function updateCosmetic(dtMs) {
    for (const record of cosmeticPool) {
      if (!record.active) continue;
      record.ageMs += dtMs;
      if (record.ageMs >= record.durationMs) {
        record.active = false;
        record.mesh.visible = false;
        record.mesh.userData.active = false;
        continue;
      }
      const t = record.ageMs / record.durationMs;
      const seconds = record.ageMs / 1000;
      const x = record.startX + record.vx * seconds;
      const y = record.startY + record.vy * seconds - 4.5 * seconds * seconds;
      const z = record.startZ + record.vz * seconds;
      const scale = record.baseScale * Math.max(0, 1 - t);
      record.mesh.position.set(x, Math.max(y, 0), z);
      record.mesh.scale.setScalar(scale);
      record.mesh.visible = scale > 0;
      record.mesh.userData.active = scale > 0;
    }
  }

  /** Finds the batch record for a source material and its shadow flags. */
  function batchRecordFor(map, material, castShadow, receiveShadow, part) {
    const byFlags = map.get(material);
    if (!byFlags) {
      throw new Error(
        `destruction batch: ${part} material ${material?.name ?? 'unknown'} is not in the map`,
      );
    }
    const record = byFlags[shadowFlagsOf(castShadow, receiveShadow)];
    if (!record) {
      throw new Error(
        `destruction batch: ${part} material ${material?.name ?? 'unknown'} has no matching shadow batch`,
      );
    }
    return record;
  }

  /** Assigns the next instance of a batch to one visible source. */
  function claimInstance(record, geometry, matrix) {
    const geometryId = record.geometryIds.get(geometry);
    if (geometryId === undefined) {
      throw new Error(
        `destruction batch: geometry ${geometry?.name ?? 'unknown'} is not in ${record.batch.name}`,
      );
    }
    const instanceId = record.cursor;
    if (instanceId >= record.capacity) {
      throw new Error(`destruction batch: ${record.batch.name} has no free instance`);
    }
    record.cursor = instanceId + 1;
    const batch = record.batch;
    batch.setGeometryIdAt(instanceId, geometryId);
    batch.setMatrixAt(instanceId, matrix);
    batch.setVisibleAt(instanceId, true);
  }

  /** Copies one visible root source mesh into its batch. */
  function syncRootSource(mesh, map, part) {
    if (!mesh.visible) return;
    mesh.updateMatrix();
    const record = batchRecordFor(
      map, mesh.material, mesh.castShadow, mesh.receiveShadow, part,
    );
    claimInstance(record, mesh.geometry, mesh.matrix);
  }

  /** Copies one visible child source into its batch using parent times child. */
  function syncChildSource(parent, child, map, part) {
    if (!parent.visible || !child.visible) return;
    child.updateMatrix();
    scratchMatrix.multiplyMatrices(parent.matrix, child.matrix);
    const record = batchRecordFor(
      map, child.material, child.castShadow, child.receiveShadow, part,
    );
    claimInstance(record, child.geometry, scratchMatrix);
  }

  /** Copies every visible source into the batches and hides unused instances. */
  function syncBatches() {
    for (const entry of crates.values()) {
      syncRootSource(entry.mesh, crateBatchesByMaterial, 'crate');
      if (!entry.crateArt) {
        syncChildSource(entry.mesh, entry.crack, crackBatchesByMaterial, 'crateCrack');
      }
    }
    for (const entry of solids.values()) {
      syncRootSource(entry.mesh, solidBatchesByMaterial, 'destructibleSolid');
      syncChildSource(entry.mesh, entry.crack, crackBatchesByMaterial, 'solidCrack');
      syncChildSource(entry.mesh, entry.chip, chipBatchesByMaterial, 'solidChip');
      syncChildSource(entry.mesh, entry.outline, outlineBatchesByMaterial, 'solidOutline');
    }
    for (let i = 0; i < debrisPool.length; i++) {
      syncRootSource(debrisPool[i], debrisBatchesByMaterial, 'debris');
    }
    for (let i = 0; i < cosmeticPool.length; i++) {
      syncRootSource(cosmeticPool[i].mesh, debrisBatchesByMaterial, 'cosmetic');
    }
    for (let i = 0; i < batchRecords.length; i++) {
      const record = batchRecords[i];
      const batch = record.batch;
      const used = record.cursor;
      for (let id = used; id < record.prevUsed; id++) batch.setVisibleAt(id, false);
      record.prevUsed = used;
      record.cursor = 0;
      batch.visible = used > 0;
    }
  }

  function update(frame = {}) {
    if (disposed || !loaded) return;
    const prev = frame.prev ?? null;
    const curr = frame.curr ?? null;
    const alpha = unit(frame.alpha);
    const dtMs = Number.isFinite(frame.dtMs) ? Math.max(0, frame.dtMs) : 0;
    const tick = Number.isFinite(curr?.tick) ? curr.tick : 0;
    const timeSec = (tick + alpha) / 60;

    const lowerTick = lastUpdateTick !== null && tick < lastUpdateTick;
    if (lowerTick) {
      for (const entry of crates.values()) entry.lastSpawnTick = null;
      for (const entry of solids.values()) entry.lastSpawnTick = null;
    }
    lastUpdateTick = tick;

    updateCrates(prev, curr, alpha, tick);
    updateProps(prev, curr, alpha, timeSec, lowerTick);
    updateSolids(prev, curr, alpha, timeSec, tick);
    updateDebris(prev, curr, alpha);
    updateCosmetic(dtMs);
    syncBatches();
  }

  function setReducedMotion(on) {
    reducedMotion = on === true;
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    loaded = false;
    if (root.parent) root.parent.remove(root);
    const texture = crateTexture;
    releaseAll();
    if (texture) res.releaseTexture?.(texture);
  }

  return { root, load, update, setReducedMotion, dispose };
}
