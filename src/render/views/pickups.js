// Pickup view: nine kinds, nine silhouettes, instanced per kind. Each pickup
// slowly turns using simulation time so a mid-round rebuild looks identical.
// Hex pickups also carry a hexagonal warning ring.
import * as THREE from 'three';
import {
  PICKUP_KINDS, createPickupGeometry, createPickupHexRingGeometry,
  createPickupHexRingMaterial, createPickupMaterial,
} from '../../art/props.js';
import { interpolateList } from '../interpolate.js';
import { listOf, unit, viewResources } from './common.js';

const PICKUP_CAPACITY = 32;
const PICKUP_HEIGHT = 0.45;

/**
 * Creates the pickups view.
 * @param {{ scene: object, textures: object, shadows: object, reducedMotion: boolean }} ctx
 */
export function createPickupsView(ctx) {
  const { scene } = ctx;
  const res = viewResources(scene);
  const root = new THREE.Group();
  root.name = 'pickups';
  root.userData = { view: 'pickups', stageName: 'pickups:stage' };
  const stage = new THREE.Group();
  stage.name = 'pickups:stage';
  stage.userData = { view: 'pickups', stage: true };
  let reducedMotion = ctx.reducedMotion === true;
  let disposed = false;
  let loaded = false;

  const batches = new Map();
  let hexRing = null;
  let ownedGeometries = [];
  let ownedMaterials = [];
  const dummy = new THREE.Object3D();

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

  function releaseAll() {
    for (const geometry of ownedGeometries) res.releaseGeometry(geometry);
    for (const material of ownedMaterials) res.releaseMaterial(material);
    ownedGeometries = [];
    ownedMaterials = [];
    res.releaseObject(stage);
    stage.clear();
    batches.clear();
    hexRing = null;
    res.setPooled?.('pickups', 0);
  }

  function buildBatch(geometry, material, name, userData) {
    const mesh = new THREE.InstancedMesh(geometry, material, PICKUP_CAPACITY);
    mesh.name = name;
    mesh.userData = userData;
    mesh.count = 0;
    mesh.visible = false;
    mesh.frustumCulled = false;
    mesh.castShadow = false;
    mesh.receiveShadow = false;
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    stage.add(mesh);
    return mesh;
  }

  function load(arena, theme) {
    if (disposed) return;
    releaseAll();
    loaded = !!arena;
    if (!arena) {
      if (stage.parent) stage.parent.remove(stage);
      return;
    }

    for (const kind of PICKUP_KINDS) {
      const geometry = ownGeometry(createPickupGeometry(kind));
      const material = ownMaterial(createPickupMaterial(kind, theme));
      const mesh = buildBatch(
        geometry, material, `pickups:${kind}`,
        {
          type: 'pickup', layer: 'pickups', part: 'pickup', pickupKind: kind, kind,
        },
      );
      batches.set(kind, mesh);
    }
    const ringGeometry = ownGeometry(createPickupHexRingGeometry());
    const ringMaterial = ownMaterial(createPickupHexRingMaterial());
    hexRing = buildBatch(
      ringGeometry, ringMaterial, 'pickups:hexWarningRing',
      {
        type: 'pickupRing', layer: 'pickups', part: 'pickupRing', pickupKind: 'hex', kind: 'hex',
      },
    );
    if (scene && stage.parent !== scene) scene.add(stage);
  }

  function update(frame = {}) {
    if (disposed || !loaded) return;
    const prev = frame.prev ?? null;
    const curr = frame.curr ?? null;
    const alpha = unit(frame.alpha);
    const states = interpolateList(listOf(prev?.pickups), listOf(curr?.pickups), alpha);
    for (const mesh of batches.values()) mesh.count = 0;
    if (hexRing) hexRing.count = 0;
    const tick = Number.isFinite(curr?.tick) ? Math.max(0, Math.floor(curr.tick)) : 0;
    const timeSec = (tick + alpha) / 60;
    let active = 0;

    for (const state of states) {
      if (!state || state.kind === undefined) continue;
      const kind = batches.has(state.kind) ? state.kind : 'bombUp';
      const mesh = batches.get(kind);
      if (!mesh || mesh.count >= PICKUP_CAPACITY) continue;
      const pos = state.pos ?? { x: 0, y: 0, z: 0 };
      const x = Number.isFinite(pos.x) ? pos.x : 0;
      const y = Number.isFinite(pos.y) ? pos.y : 0;
      const z = Number.isFinite(pos.z) ? pos.z : 0;
      const id = Number.isFinite(state.id) ? state.id : 0;
      const turn = reducedMotion ? 0 : timeSec * 0.9 + (id % 7) * 0.61;
      dummy.position.set(x, y + PICKUP_HEIGHT, z);
      dummy.rotation.set(0, turn, 0);
      dummy.scale.setScalar(1);
      dummy.updateMatrix();
      mesh.setMatrixAt(mesh.count, dummy.matrix);
      mesh.count += 1;
      active += 1;
      if (kind === 'hex' && hexRing && hexRing.count < PICKUP_CAPACITY) {
        dummy.position.set(x, y + 0.03, z);
        dummy.rotation.set(0, turn, 0);
        dummy.scale.setScalar(1);
        dummy.updateMatrix();
        hexRing.setMatrixAt(hexRing.count, dummy.matrix);
        hexRing.count += 1;
      }
    }

    for (const mesh of batches.values()) {
      mesh.visible = mesh.count > 0;
      if (mesh.count > 0) mesh.instanceMatrix.needsUpdate = true;
    }
    if (hexRing) {
      hexRing.visible = hexRing.count > 0;
      if (hexRing.count > 0) hexRing.instanceMatrix.needsUpdate = true;
      const material = hexRing.material;
      if (material) {
        if (reducedMotion) material.opacity = 0.85;
        else material.opacity = 0.6 + 0.25 * (0.5 + 0.5 * Math.sin(timeSec * Math.PI * 2 * 3));
      }
    }
    res.setPooled?.('pickups', active);
  }

  function setReducedMotion(on) {
    reducedMotion = on === true;
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    loaded = false;
    if (stage.parent) stage.parent.remove(stage);
    releaseAll();
  }

  return { root, load, update, setReducedMotion, dispose };
}
