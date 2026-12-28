// Bomb view: one InstancedMesh per size and part, a danger ring batch under
// every bomb, a rim light shared by the bodies and contact shadows underneath.
// The four sizes have different outlines, glow parts and floor rings.
import * as THREE from 'three';
import { BOMB, BOMB_MINI } from '../../contracts/constants.js';
import { liveSolidBoxes } from '../../contracts/types.js';
import {
  BOMB_LOOKS, bombGlow, bombLook, createBombKit, fuseHeat,
} from '../../art/bombs.js';
import { createRim } from '../../art/shaders/fresnel.js';
import { createRingBatch, floorsOf } from '../../art/shaders/shockring.js';
import { interpolateList } from '../interpolate.js';
import { assetsOf } from '../assets/index.js';
import { listOf, unit, viewResources } from './common.js';

/** Maximum live bombs in a match, used as the InstancedMesh capacity. */
export const BOMB_INSTANCE_CAPACITY = 48;
/** Fuse sparks drawn for each bomb whose fuse is at least half burnt. */
export const FUSE_SPARKS = 4;

const FUSE_SPARK_LIFE_MS = 380;
const FUSE_SPARK_SIDEWAYS = 0.6;

/**
 * Small deterministic 0..1 hash used for spark phases and headings.
 * @param {number} a
 * @param {number} b
 * @param {number} [c]
 * @returns {number}
 */
function hash01(a, b, c = 0) {
  let h = Math.imul(a | 0, 0x9e3779b1) ^ Math.imul((b | 0) + 0x85ebca6b, 0x85ebca77)
    ^ Math.imul((c | 0) + 0xc2b2ae3d, 0x27d4eb2f);
  h ^= h >>> 15;
  h = Math.imul(h, 0x2c1b3c6d);
  h ^= h >>> 12;
  h = Math.imul(h, 0x297a2d39);
  h ^= h >>> 15;
  return (h >>> 0) / 4294967296;
}

/**
 * Physical radius of a BombState, honouring both variant and tier.
 * @param {object} bomb
 * @returns {number}
 */
export function bombRadius(bomb) {
  if (bomb?.variant === 'mini') return BOMB_MINI.radius;
  const tier = Math.min(3, Math.max(1, Number.isInteger(bomb?.tier) ? bomb.tier : 1));
  return BOMB.radius[tier - 1];
}

function kitKeyFor(bomb) {
  if (bomb?.variant === 'mini') return 'mini';
  const tier = Math.min(3, Math.max(1, Number.isInteger(bomb?.tier) ? bomb.tier : 1));
  return `tier${tier}`;
}

/**
 * Creates the bombs view.
 * @param {{ scene: object, textures: object, shadows: object, reducedMotion: boolean }} ctx
 */
export function createBombsView(ctx) {
  const { scene, shadows } = ctx;
  const res = viewResources(scene);
  const root = new THREE.Group();
  root.name = 'bombs';
  root.userData = { view: 'bombs' };
  let reducedMotion = ctx.reducedMotion === true;
  let disposed = false;
  let clockMs = 0;
  let ringTurn = 0;
  let arenaRef = null;
  let floors = [];
  let floorLength = 0;
  const floorStages = [];
  const floorTopple = [];

  const rim = createRim();
  const rings = createRingBatch();
  // Added once, at the origin, and never hidden, scaled or count-adjusted.
  root.add(rings.mesh);

  const dummy = new THREE.Object3D();
  const scratchMatrix = new THREE.Matrix4();
  const scratchScale = new THREE.Matrix4();
  const kits = new Map();
  const allMeshes = [];
  let fuseSparks = null;
  for (const look of BOMB_LOOKS) {
    const kit = createBombKit(look.variant, look.tier, rim);
    const entries = [];
    for (const part of kit.parts) {
      res.addGeometry(part.geometry);
      res.addMaterial(part.material);
      const mesh = new THREE.InstancedMesh(part.geometry, part.material, BOMB_INSTANCE_CAPACITY);
      mesh.name = `bomb:${look.key}:${part.name}`;
      mesh.userData = {
        type: 'bombPart', part: part.name, size: look.key, variant: look.variant, tier: look.tier,
        sizeIndex: look.sizeIndex, radius: look.radius, body: part.body === true,
        glow: part.glow === true, remoteOnly: part.remoteOnly === true,
      };
      mesh.count = 0;
      mesh.visible = false;
      mesh.frustumCulled = false;
      if (part.renderOrder !== undefined) mesh.renderOrder = part.renderOrder;
      mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      root.add(mesh);
      allMeshes.push(mesh);
      entries.push({ mesh, part });
    }
    kits.set(look.key, { look, entries, v2: null, v2Material: null, v2Spark: null });
  }

  /** Finds the first mesh with an exact name under a scene. */
  function findMeshNamed(assetScene, name) {
    let found = null;
    assetScene.traverse((node) => {
      if (!found && node && node.isMesh === true && node.name === name) found = node;
    });
    return found;
  }

  /** Builds the single shared fuse spark mesh once, when a size first swaps to V2. */
  function ensureFuseSparks() {
    if (fuseSparks) return fuseSparks;
    const geometry = new THREE.OctahedronGeometry(1, 0);
    geometry.name = 'bombGeo:fuseSparks';
    res.addGeometry(geometry);
    const material = new THREE.MeshBasicMaterial({
      color: '#FFD98A', fog: false, toneMapped: false,
    });
    material.name = 'bombMat:fuseSparks';
    res.addMaterial(material);
    const mesh = new THREE.InstancedMesh(
      geometry, material, BOMB_INSTANCE_CAPACITY * FUSE_SPARKS,
    );
    mesh.name = 'bomb:fuseSparks';
    mesh.userData = { type: 'fuseSparks' };
    mesh.count = 0;
    mesh.visible = false;
    mesh.frustumCulled = false;
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    root.add(mesh);
    allMeshes.push(mesh);
    fuseSparks = { mesh, geometry, material };
    return fuseSparks;
  }

  /**
   * Replaces one non-mini size's V1 parts with V2 meshes when its asset is
   * latched. Returns false and leaves V1 in place when anything is missing.
   */
  function swapToV2(kit, assets) {
    if (kit.v2 || kit.look.variant === 'mini') return false;
    const id = `bomb.tier${kit.look.tier}`;
    const asset = assets && typeof assets.get === 'function' ? assets.get(id) : null;
    const assetScene = asset?.scene ?? null;
    if (!assetScene || typeof assetScene.traverse !== 'function') return false;
    const prefix = `SM_Bomb_Tier${kit.look.tier}_`;
    const partNames = Object.freeze({
      body: `${prefix}Body`,
      fuse: `${prefix}Fuse`,
      spark: `${prefix}Spark`,
      remote: `${prefix}Remote`,
    });
    const nodes = {};
    for (const [part, name] of Object.entries(partNames)) {
      const node = findMeshNamed(assetScene, name);
      if (!node || !node.geometry) return false;
      nodes[part] = node;
    }
    assetScene.updateMatrixWorld(true);
    const sourceMaterial = Array.isArray(nodes.body.material)
      ? nodes.body.material[0]
      : nodes.body.material;
    if (!sourceMaterial || typeof sourceMaterial.clone !== 'function') return false;
    let material = null;
    try {
      material = sourceMaterial.clone();
      rim.apply(material, { scale: kit.look.rimScale });
    } catch (_error) {
      if (material && typeof material.dispose === 'function') material.dispose();
      return false;
    }
    res.addMaterial(material);
    kit.v2Material = material;
    const v2Entries = [];
    for (const part of ['body', 'fuse', 'spark', 'remote']) {
      const node = nodes[part];
      const mesh = new THREE.InstancedMesh(node.geometry, material, BOMB_INSTANCE_CAPACITY);
      mesh.name = `bomb:${kit.look.key}:v2:${part}`;
      const partInfo = {
        name: part,
        body: part === 'body',
        glow: part === 'spark',
        pulse: part === 'spark',
        remoteOnly: part === 'remote',
      };
      mesh.userData = {
        type: 'bombPart', part, size: kit.look.key, variant: kit.look.variant,
        tier: kit.look.tier, sizeIndex: kit.look.sizeIndex, radius: kit.look.radius,
        body: partInfo.body, glow: partInfo.glow, remoteOnly: partInfo.remoteOnly,
        asset: true,
      };
      mesh.count = 0;
      mesh.visible = false;
      mesh.frustumCulled = false;
      mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      root.add(mesh);
      allMeshes.push(mesh);
      v2Entries.push({ mesh, part: partInfo, matrixWorld: node.matrixWorld.clone() });
    }
    kit.v2 = v2Entries;
    kit.v2Spark = v2Entries.find((entry) => entry.part.name === 'spark') ?? null;
    ensureFuseSparks();
    return true;
  }

  // Reused record for the danger ring under each bomb.
  const dangerRecord = {
    x: 0, y: 0, z: 0, radius: 0, variant: 'standard', tier: 1,
    heat: 0, pulse: 1, turn: 0,
  };
  let shadowIdsPrev = [];
  let shadowIdsCurr = [];
  let lastRingCount = 0;

  function hideShadowList(ids) {
    if (!shadows || typeof shadows.hide !== 'function') return;
    for (let i = 0; i < ids.length; i++) shadows.hide(`bomb:${ids[i]}`);
    ids.length = 0;
  }

  function hideProjectedShadows() {
    hideShadowList(shadowIdsCurr);
    hideShadowList(shadowIdsPrev);
  }

  function rebuildFloors(arena, curr) {
    arenaRef = arena ?? null;
    floors = arenaRef ? floorsOf(liveSolidBoxes(arenaRef, curr), arenaRef.ramps ?? []) : [];
    const solids = curr && Array.isArray(curr.solids) ? curr.solids : [];
    floorLength = solids.length;
    floorStages.length = solids.length;
    floorTopple.length = solids.length;
    for (let i = 0; i < solids.length; i++) {
      floorStages[i] = solids[i]?.stage ?? '';
      floorTopple[i] = solids[i]?.toppleDir ?? '';
    }
  }

  function syncFloors(arena, curr) {
    if ((arena ?? null) !== arenaRef) {
      rebuildFloors(arena, curr);
      return floors;
    }
    if (!arenaRef) return floors;
    const solids = curr && Array.isArray(curr.solids) ? curr.solids : [];
    let changed = solids.length !== floorLength;
    if (!changed) {
      for (let i = 0; i < solids.length; i++) {
        const solid = solids[i];
        if ((solid?.stage ?? '') !== floorStages[i] || (solid?.toppleDir ?? '') !== floorTopple[i]) {
          changed = true;
          break;
        }
      }
    }
    if (changed) rebuildFloors(arena, curr);
    return floors;
  }

  function resetTransforms() {
    for (let i = 0; i < allMeshes.length; i++) {
      const mesh = allMeshes[i];
      if (mesh.count !== 0) mesh.count = 0;
      if (mesh.visible) mesh.visible = false;
    }
  }

  function load(arena, _theme) {
    hideProjectedShadows();
    resetTransforms();
    rings.begin();
    rings.end();
    rebuildFloors(arena, null);
    rim.setArena(arena?.id ?? 'graybox');
    const assets = assetsOf(scene);
    for (const kit of kits.values()) swapToV2(kit, assets);
    lastRingCount = 0;
    res.setPooled?.('bombs', 0);
    res.setPooled?.('bombRings', 0);
  }

  function update(frame = {}) {
    if (disposed) return;
    const prev = frame.prev ?? null;
    const curr = frame.curr ?? null;
    const alpha = unit(frame.alpha);
    const dtMs = Number.isFinite(frame.dtMs) ? Math.max(0, frame.dtMs) : 0;
    const arena = frame.arena ?? arenaRef;
    rim.setZoom(frame.zoom);
    clockMs += dtMs;
    if (!reducedMotion) ringTurn += dtMs * 0.00045;

    const bombs = curr ? interpolateList(prev?.bombs, listOf(curr.bombs), alpha) : [];
    const activeFloors = syncFloors(arena, curr);
    resetTransforms();

    shadowIdsCurr.length = 0;
    let activeBombs = 0;
    let sparkCount = 0;
    const sparkCapacity = BOMB_INSTANCE_CAPACITY * FUSE_SPARKS;
    rings.begin();

    for (let i = 0; i < bombs.length; i++) {
      const bomb = bombs[i];
      if (!bomb || bomb.id === undefined) continue;
      const key = kitKeyFor(bomb);
      const kit = kits.get(key);
      if (!kit) continue;
      const look = kit.look;
      const radius = bombRadius(bomb);
      const pos = bomb.pos ?? { x: 0, y: 0, z: 0 };
      const x = Number.isFinite(pos.x) ? pos.x : 0;
      const y = Number.isFinite(pos.y) ? pos.y : 0;
      const z = Number.isFinite(pos.z) ? pos.z : 0;

      // On-screen minimum applies to Mini and Tier 1 bodies only, never rings.
      let drawScale = 1;
      const minPx = look.minPx;
      if (minPx > 0 && typeof frame.pixelsPerMetreAt === 'function') {
        const ppm = frame.pixelsPerMetreAt(pos);
        if (Number.isFinite(ppm) && ppm > 0) {
          const needed = minPx / (2 * look.radius * ppm);
          if (needed > 1) drawScale = needed;
        }
      }

      const variant = look.variant;
      const tier = look.tier;
      const heat = fuseHeat(variant, tier, bomb.fuseTicks);
      const glow = reducedMotion ? 1 : bombGlow(variant, tier, bomb.fuseTicks, clockMs);
      const pulseScale = 0.78 + 0.44 * glow;
      activeBombs += 1;

      const entries = kit.v2 ?? kit.entries;
      for (let p = 0; p < entries.length; p++) {
        const entry = entries[p];
        const part = entry.part;
        if (part.remoteOnly && bomb.remote !== true) continue;
        const mesh = entry.mesh;
        if (mesh.count >= BOMB_INSTANCE_CAPACITY) continue;
        if (kit.v2) {
          scratchMatrix.makeScale(drawScale, drawScale, drawScale).setPosition(x, y, z);
          scratchMatrix.multiply(entry.matrixWorld);
          // The spark pulses around its own centre, so it stays on the tip of the fuse.
          if (part.glow) scratchMatrix.multiply(scratchScale.makeScale(pulseScale, pulseScale, pulseScale));
          mesh.setMatrixAt(mesh.count, scratchMatrix);
          mesh.count += 1;
          mesh.visible = true;
          continue;
        }
        dummy.position.set(x, y, z);
        dummy.rotation.set(0, 0, 0);
        const scale = drawScale * (part.glow ? pulseScale : 1);
        dummy.scale.set(scale, scale, scale);
        dummy.updateMatrix();
        mesh.setMatrixAt(mesh.count, dummy.matrix);
        mesh.count += 1;
        mesh.visible = true;
      }

      // Fuse sparks live only on bombs actually drawn with V2 parts and not
      // while carried or removed. Every value is a closed form of clockMs.
      const carriedOut = bomb.phase === 'carried' || bomb.carrierId != null;
      if (fuseSparks && kit.v2Spark && !reducedMotion && !carriedOut) {
        const count = heat < 0.5 ? 2 : FUSE_SPARKS;
        const sparkMatrix = kit.v2Spark.matrixWorld;
        const tipX = x + sparkMatrix.elements[12] * drawScale;
        const tipY = y + sparkMatrix.elements[13] * drawScale;
        const tipZ = z + sparkMatrix.elements[14] * drawScale;
        const baseSize = 0.03 + 0.05 * radius;
        const id = Number.isFinite(bomb.id) ? bomb.id | 0 : 0;
        const mesh = fuseSparks.mesh;
        for (let k = 0; k < count && sparkCount < sparkCapacity; k++) {
          const phase = hash01(id, k, 7) * FUSE_SPARK_LIFE_MS;
          const ageMs = (clockMs + phase) % FUSE_SPARK_LIFE_MS;
          const t = ageMs / FUSE_SPARK_LIFE_MS;
          const angle = hash01(id, k, 23) * Math.PI * 2;
          const sideways = FUSE_SPARK_SIDEWAYS * radius * t;
          dummy.position.set(
            tipX + Math.cos(angle) * sideways,
            tipY + radius * (0.9 * t - 1.1 * t * t),
            tipZ + Math.sin(angle) * sideways,
          );
          dummy.rotation.set(0, 0, 0);
          dummy.scale.setScalar(baseSize * (1 - t));
          dummy.updateMatrix();
          mesh.setMatrixAt(sparkCount, dummy.matrix);
          sparkCount += 1;
        }
      }

      if (shadows?.project) {
        shadowIdsCurr.push(bomb.id);
        shadows.project(`bomb:${bomb.id}`, { x, y, z }, radius, { source: 'bomb', fromY: y });
      }

      dangerRecord.x = x;
      dangerRecord.y = y;
      dangerRecord.z = z;
      // The ring is exactly the blast radius from state, never the drawn radius.
      dangerRecord.radius = Number.isFinite(bomb.blastRadius) ? bomb.blastRadius : radius;
      dangerRecord.variant = variant;
      dangerRecord.tier = tier;
      dangerRecord.heat = heat;
      if (reducedMotion) {
        dangerRecord.pulse = 1;
        dangerRecord.turn = 0;
      } else {
        dangerRecord.pulse = 0.5 + 0.5 * Math.sin(clockMs * 0.012);
        dangerRecord.turn = ringTurn;
      }
      rings.addDanger(activeFloors, dangerRecord);
    }

    if (fuseSparks) {
      fuseSparks.mesh.count = sparkCount;
      fuseSparks.mesh.visible = sparkCount > 0;
    }
    rings.end();

    // Hide decals for bombs that left this frame, even when no shadow endFrame runs.
    if (shadows && typeof shadows.hide === 'function') {
      for (let i = 0; i < shadowIdsPrev.length; i++) {
        const id = shadowIdsPrev[i];
        if (!shadowIdsCurr.includes(id)) shadows.hide(`bomb:${id}`);
      }
    }
    const shadowSwap = shadowIdsPrev;
    shadowIdsPrev = shadowIdsCurr;
    shadowIdsCurr = shadowSwap;

    for (let i = 0; i < allMeshes.length; i++) {
      const mesh = allMeshes[i];
      if (mesh.count > 0) mesh.instanceMatrix.needsUpdate = true;
    }

    lastRingCount = rings.count;
    res.setPooled?.('bombs', activeBombs);
    res.setPooled?.('bombRings', lastRingCount);
  }

  function setReducedMotion(on) {
    reducedMotion = on === true;
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    hideProjectedShadows();
    resetTransforms();
    rings.dispose();
    for (let i = 0; i < allMeshes.length; i++) allMeshes[i].dispose();
    if (root.parent) root.parent.remove(root);
    root.clear();
    if (fuseSparks) {
      res.releaseGeometry(fuseSparks.geometry);
      res.releaseMaterial(fuseSparks.material);
      fuseSparks = null;
    }
    for (const kit of kits.values()) {
      for (const entry of kit.entries) {
        res.releaseGeometry(entry.part.geometry);
        res.releaseMaterial(entry.part.material);
      }
      if (kit.v2Material) res.releaseMaterial(kit.v2Material);
    }
    kits.clear();
    allMeshes.length = 0;
    res.setPooled?.('bombs', 0);
    res.setPooled?.('bombRings', 0);
  }

  return { root, load, update, setReducedMotion, dispose };
}
