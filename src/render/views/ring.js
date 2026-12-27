// Ring view: a see-through cylinder wall at state.ring.radius plus a floor line.
// During 'warn' the next radius is drawn as a dashed floor ring. Idle hides all.
import * as THREE from 'three';
import { viewResources } from './common.js';

/**
 * Flat dashed ring of unit radius in the XZ plane.
 * @param {number} [segments]
 * @param {number} [duty]
 * @returns {THREE.BufferGeometry}
 */
function createDashedRingGeometry(segments = 24, duty = 0.58) {
  const count = Math.max(8, Math.floor(segments));
  const share = Math.max(0.2, Math.min(0.9, duty));
  const inner = 0.972;
  const outer = 1.028;
  const positions = [];
  const normals = [];
  for (let i = 0; i < count; i++) {
    const a0 = (i / count) * Math.PI * 2;
    const a1 = ((i + share) / count) * Math.PI * 2;
    const points = [
      [Math.cos(a0) * inner, Math.sin(a0) * inner],
      [Math.cos(a0) * outer, Math.sin(a0) * outer],
      [Math.cos(a1) * outer, Math.sin(a1) * outer],
      [Math.cos(a1) * inner, Math.sin(a1) * inner],
    ];
    const order = [0, 1, 2, 0, 2, 3];
    for (const index of order) {
      positions.push(points[index][0], 0, points[index][1]);
      normals.push(0, 1, 0);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geometry.computeBoundingBox();
  geometry.computeBoundingSphere();
  geometry.name = 'ringWarnDashed';
  return geometry;
}

/**
 * Creates the ring view.
 * @param {{ scene: object, textures: object, shadows: object, reducedMotion: boolean }} ctx
 */
export function createRingView(ctx) {
  const { scene } = ctx;
  const res = viewResources(scene);
  const root = new THREE.Group();
  root.name = 'ring';
  root.userData = { view: 'ring', stageName: 'ring:stage' };
  const stage = new THREE.Group();
  stage.name = 'ring:stage';
  stage.userData = { view: 'ring', stage: true };
  let reducedMotion = ctx.reducedMotion === true;
  let disposed = false;
  let loaded = false;

  let ownedGeometries = [];
  let ownedMaterials = [];
  let wall = null;
  let floorLine = null;
  let warnLine = null;
  let arenaBounds = null;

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
    wall = null;
    floorLine = null;
    warnLine = null;
    arenaBounds = null;
  }

  function load(arena, theme) {
    if (disposed) return;
    releaseAll();
    loaded = !!arena;
    if (!arena) {
      if (stage.parent) stage.parent.remove(stage);
      return;
    }

    arenaBounds = {
      minY: Number.isFinite(arena.boundsMin?.y) ? arena.boundsMin.y : 0,
      maxY: Number.isFinite(arena.boundsMax?.y) ? arena.boundsMax.y : 4,
    };
    const trim = theme?.trim ?? '#C5CEC9';
    const sky = theme?.sky ?? '#8ED4FF';

    const wallGeometry = ownGeometry(new THREE.CylinderGeometry(1, 1, 1, 64, 1, true));
    wallGeometry.name = 'ringWall';
    const wallMaterial = ownMaterial(new THREE.MeshBasicMaterial({
      color: sky, transparent: true, opacity: 0.16, side: THREE.DoubleSide,
      depthWrite: false, fog: false,
    }));
    wallMaterial.name = 'ringWallMaterial';
    wallMaterial.userData = { part: 'ring', piece: 'wall' };

    const floorGeometry = ownGeometry(new THREE.RingGeometry(0.965, 1.03, 64));
    floorGeometry.rotateX(-Math.PI / 2);
    floorGeometry.name = 'ringFloorLine';
    const floorMaterial = ownMaterial(new THREE.MeshBasicMaterial({
      color: trim, transparent: true, opacity: 0.78, side: THREE.DoubleSide, depthWrite: false,
    }));
    floorMaterial.name = 'ringFloorMaterial';
    floorMaterial.userData = { part: 'ring', piece: 'floor' };

    const warnGeometry = ownGeometry(createDashedRingGeometry());
    const warnMaterial = ownMaterial(new THREE.MeshBasicMaterial({
      color: '#FFD45E', transparent: true, opacity: 0.9, side: THREE.DoubleSide, depthWrite: false,
    }));
    warnMaterial.name = 'ringWarnMaterial';
    warnMaterial.userData = { part: 'ring', piece: 'warn' };

    wall = new THREE.Mesh(wallGeometry, wallMaterial);
    wall.name = 'ring:wall';
    wall.visible = false;
    wall.castShadow = false;
    wall.receiveShadow = false;
    wall.renderOrder = 2;
    wall.userData = { type: 'ringWall', layer: 'ring', part: 'ringWall', phase: 'idle', radius: 0 };

    floorLine = new THREE.Mesh(floorGeometry, floorMaterial);
    floorLine.name = 'ring:floorLine';
    floorLine.visible = false;
    floorLine.castShadow = false;
    floorLine.receiveShadow = false;
    floorLine.userData = { type: 'ringFloor', layer: 'ring', part: 'ringFloor', phase: 'idle', radius: 0 };

    warnLine = new THREE.Mesh(warnGeometry, warnMaterial);
    warnLine.name = 'ring:warnLine';
    warnLine.visible = false;
    warnLine.castShadow = false;
    warnLine.receiveShadow = false;
    warnLine.userData = { type: 'ringWarn', layer: 'ring', part: 'ringWarn', phase: 'idle', radius: 0 };

    stage.add(wall, floorLine, warnLine);
    if (scene && stage.parent !== scene) scene.add(stage);
  }

  function update(frame = {}) {
    if (disposed || !loaded) return;
    const curr = frame.curr ?? null;
    const state = curr?.ring ?? null;
    const phase = state?.phase ?? 'idle';
    const radius = Number.isFinite(state?.radius) ? Math.max(0, state.radius) : 0;
    const nextRadius = Number.isFinite(state?.nextRadius) ? Math.max(0, state.nextRadius) : radius;
    const visible = phase !== 'idle' && radius > 0;
    // Use tick directly for deterministic pulsing.
    const tickSec = (Number.isFinite(curr?.tick) ? curr.tick : 0) / 60;

    if (wall) {
      wall.visible = visible;
      wall.userData.phase = phase;
      wall.userData.radius = radius;
      wall.userData.visible = visible;
      if (visible) {
        const height = Math.max(0.2, arenaBounds ? arenaBounds.maxY - arenaBounds.minY : 4);
        const midY = arenaBounds ? (arenaBounds.minY + arenaBounds.maxY) / 2 : 2;
        wall.position.set(0, midY, 0);
        wall.scale.set(radius, height, radius);
        const material = wall.material;
        if (material) {
          if (reducedMotion) material.opacity = 0.16;
          else if (phase === 'warn') material.opacity = 0.12 + 0.08 * (0.5 + 0.5 * Math.sin(tickSec * Math.PI * 2 * 3));
          else material.opacity = 0.16;
        }
      }
    }
    if (floorLine) {
      floorLine.visible = visible;
      floorLine.userData.phase = phase;
      floorLine.userData.radius = radius;
      floorLine.userData.visible = visible;
      if (visible) {
        const y = arenaBounds ? arenaBounds.minY + 0.025 : 0.025;
        floorLine.position.set(0, y, 0);
        floorLine.scale.set(radius, 1, radius);
      }
    }
    if (warnLine) {
      const showWarn = phase === 'warn' && nextRadius > 0;
      warnLine.visible = showWarn;
      warnLine.userData.phase = phase;
      warnLine.userData.radius = nextRadius;
      warnLine.userData.visible = showWarn;
      if (showWarn) {
        const y = arenaBounds ? arenaBounds.minY + 0.032 : 0.032;
        warnLine.position.set(0, y, 0);
        warnLine.scale.set(nextRadius, 1, nextRadius);
        const material = warnLine.material;
        if (material) {
          if (reducedMotion) material.opacity = 0.9;
          else material.opacity = 0.7 + 0.25 * (0.5 + 0.5 * Math.sin(tickSec * Math.PI * 2 * 4));
        }
      }
    }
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
