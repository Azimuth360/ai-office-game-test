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
import { listOf, unit, viewResources } from './common.js';

/** Maximum live bombs in a match, used as the InstancedMesh capacity. */
export const BOMB_INSTANCE_CAPACITY = 48;
const MAX_REMOTE_LIGHTS = 4;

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
  const kits = new Map();
  const allMeshes = [];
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
    kits.set(look.key, { look, entries });
  }

  const lightsGroup = new THREE.Group();
  lightsGroup.name = 'bombRemoteLights';
  root.add(lightsGroup);
  const remoteLights = [];
  for (let i = 0; i < MAX_REMOTE_LIGHTS; i++) {
    const light = new THREE.PointLight('#FFE8B0', 0, 3, 2);
    light.name = `bombRemoteLight:${i}`;
    light.visible = false;
    lightsGroup.add(light);
    remoteLights.push(light);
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
    for (let i = 0; i < remoteLights.length; i++) {
      const light = remoteLights[i];
      light.intensity = 0;
      light.visible = false;
    }
  }

  function load(arena, _theme) {
    hideProjectedShadows();
    resetTransforms();
    rings.begin();
    rings.end();
    rebuildFloors(arena, null);
    rim.setArena(arena?.id ?? 'graybox');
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
    let lightIndex = 0;
    let activeBombs = 0;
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

      for (let p = 0; p < kit.entries.length; p++) {
        const entry = kit.entries[p];
        const part = entry.part;
        if (part.remoteOnly && bomb.remote !== true) continue;
        const mesh = entry.mesh;
        if (mesh.count >= BOMB_INSTANCE_CAPACITY) continue;
        dummy.position.set(x, y, z);
        dummy.rotation.set(0, 0, 0);
        const scale = drawScale * (part.glow ? pulseScale : 1);
        dummy.scale.set(scale, scale, scale);
        dummy.updateMatrix();
        mesh.setMatrixAt(mesh.count, dummy.matrix);
        mesh.count += 1;
        mesh.visible = true;
      }

      if (bomb.remote === true && lightIndex < remoteLights.length) {
        const light = remoteLights[lightIndex++];
        light.position.set(x, y + radius * 1.15, z);
        light.intensity = 0.9;
        light.visible = true;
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
    for (let i = lightIndex; i < remoteLights.length; i++) {
      const light = remoteLights[i];
      light.intensity = 0;
      light.visible = false;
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
    if (root.parent) root.parent.remove(root);
    root.clear();
    for (const kit of kits.values()) {
      for (const entry of kit.entries) {
        res.releaseGeometry(entry.part.geometry);
        res.releaseMaterial(entry.part.material);
      }
    }
    kits.clear();
    allMeshes.length = 0;
    remoteLights.length = 0;
    res.setPooled?.('bombs', 0);
    res.setPooled?.('bombRings', 0);
  }

  return { root, load, update, setReducedMotion, dispose };
}
