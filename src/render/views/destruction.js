// Destruction view: crates, props, destructible cover stages, a debris pool and
// a separate cosmetic pool for one-off shards and dust. Every stage reads from
// curr state and differs in shape/pattern, not only colour.
import * as THREE from 'three';
import { COVER, DEBRIS, PROPS } from '../../contracts/constants.js';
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

function sizeKey(size) {
  return `${size.x},${size.y},${size.z}`;
}

function boxOf(def) {
  return {
    min: { x: def.min.x, y: def.min.y, z: def.min.z },
    max: { x: def.max.x, y: def.max.y, z: def.max.z },
  };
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
  let notchedCrateGeometry = null;
  let crateTexture = null;
  let primedMaterials = [];
  let debrisSets = {};
  let crateSets = [];
  let heavyBands = null;
  let warningChevrons = null;
  let toppleOutlines = null;
  let solidSetCache = new Map();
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
    library.dispose();
    releaseOwned();
    res.releaseObject(root);
    root.clear();
    crates.clear();
    props.clear();
    solids.clear();
    debrisPool.length = 0;
    cosmeticPool.length = 0;
    debrisMeshes = [];
    crateSets = [];
    debrisSets = {};
    solidSetCache = new Map();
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
      root.add(mesh);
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
      root.add(mesh);
      cosmeticPool.push({
        mesh, active: false, ageMs: 0, durationMs: COSMETIC_DURATION_MS,
        startX: 0, startY: 0, startZ: 0, vx: 0, vy: 0, vz: 0, baseScale: 1,
      });
    }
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

    const unitBox = ownGeometry(new THREE.BoxGeometry(1, 1, 1));
    unitBox.name = 'destructionUnitBox';
    chipGeometry = unitBox;
    const slatX = ownGeometry(createSlattedBoxGeometry(8, 0.08, 'x'));
    slatX.name = 'destructibleSlatsX';
    const slatZ = ownGeometry(createSlattedBoxGeometry(8, 0.08, 'z'));
    slatZ.name = 'destructibleSlatsZ';
    notchedCrateGeometry = ownGeometry(createNotchGeometry());
    crackGeometry = ownGeometry(createCrackGeometry());
    const frameGeometry = ownGeometry(createFrameGeometry());
    const chevronGeometry = ownGeometry(createChevronGeometry());
    const toppleOutlineGeometry = ownGeometry(createToppleOutlineGeometry());
    const bandRingGeometry = ownGeometry(createBandRingGeometry());
    dustGeometry = ownGeometry(new THREE.IcosahedronGeometry(0.18, 1));
    dustGeometry.name = 'destructionDust';

    const propGeometries = {};
    for (const kind of Object.keys(PROPS)) {
      propGeometries[kind] = ownGeometry(createPropGeometry(kind));
    }
    const triggerRingGeometry = ownGeometry(createPropTriggerRingGeometry());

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

    const propMaterials = {};
    for (const kind of Object.keys(PROPS)) {
      const pair = createPropMaterials(kind, theme);
      pair.armed = ownMaterial(pair.armed);
      pair.primed = ownMaterial(pair.primed);
      const base = Number.isFinite(pair.primed.emissiveIntensity) ? pair.primed.emissiveIntensity : 1;
      pair.primed.userData = { ...pair.primed.userData, baseEmissive: base };
      primedMaterials.push(pair.primed);
      propMaterials[kind] = pair;
    }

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
      root.add(mesh);
      crates.set(crate.id, { mesh, crack, def: crate, lastSpawnTick: null });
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

      root.add(mesh);
      const shardSets = solidSetsFor(def);
      solids.set(def.id, {
        mesh, def, slatted, heavy, isBridge: def.kind === 'bridge', baseGeometry: geometry,
        crack, chip, outline, boxObj,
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
      entry.crack.visible = damaged;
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

  function updateProps(prev, curr, alpha, timeSec) {
    const states = interpolateList(listOf(prev?.props), listOf(curr?.props), alpha);
    for (const state of states) {
      if (!state || state.id === undefined) continue;
      const entry = props.get(state.id);
      if (!entry) continue;
      const status = state.status ?? 'armed';
      const pos = state.pos ?? entry.def.pos;
      const px = Number.isFinite(pos?.x) ? pos.x : 0;
      const py = Number.isFinite(pos?.y) ? pos.y : 0;
      const pz = Number.isFinite(pos?.z) ? pos.z : 0;
      const visible = status !== 'spent';
      entry.mesh.visible = visible;
      entry.mesh.userData.status = status;
      entry.mesh.userData.visible = visible;
      entry.mesh.userData.primed = status === 'primed';
      entry.mesh.userData.kind = entry.kind;
      if (visible) {
        const scale = status === 'primed' ? PROP_STATUS_SCALE : 1;
        entry.mesh.scale.setScalar(scale);
        entry.mesh.position.set(px, py + entry.spec.height / 2, pz);
        const material = status === 'primed'
          ? entry.primedMaterial
          : entry.armedMaterial;
        if (material && entry.mesh.material !== material) entry.mesh.material = material;
        if (entry.ring) {
          entry.ring.visible = status === 'primed';
          entry.ring.position.set(px, py + 0.025, pz);
          entry.ring.userData.status = status;
          entry.ring.userData.visible = entry.ring.visible;
        }
      } else if (entry.ring) {
        entry.ring.visible = false;
        entry.ring.userData.status = status;
        entry.ring.userData.visible = false;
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
        const w = box.max.x - box.min.x;
        const h = box.max.y - box.min.y;
        const d = box.max.z - box.min.z;
        mesh.position.set((box.min.x + box.max.x) / 2, (box.min.y + box.max.y) / 2,
          (box.min.z + box.max.z) / 2);
        mesh.rotation.set(0, 0, 0);
        mesh.scale.set(w, h, d);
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

      if (entry.heavy && heavyBands && bandCount + 2 <= HEAVY_BAND_CAPACITY) {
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

  function update(frame = {}) {
    if (disposed || !loaded) return;
    const prev = frame.prev ?? null;
    const curr = frame.curr ?? null;
    const alpha = unit(frame.alpha);
    const dtMs = Number.isFinite(frame.dtMs) ? Math.max(0, frame.dtMs) : 0;
    const tick = Number.isFinite(curr?.tick) ? curr.tick : 0;
    const timeSec = (tick + alpha) / 60;

    if (lastUpdateTick !== null && tick < lastUpdateTick) {
      for (const entry of crates.values()) entry.lastSpawnTick = null;
      for (const entry of solids.values()) entry.lastSpawnTick = null;
    }
    lastUpdateTick = tick;

    updateCrates(prev, curr, alpha, tick);
    updateProps(prev, curr, alpha, timeSec);
    updateSolids(prev, curr, alpha, timeSec, tick);
    updateDebris(prev, curr, alpha);
    updateCosmetic(dtMs);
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
