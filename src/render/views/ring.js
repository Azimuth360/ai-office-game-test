// Ring view: a see-through cylinder wall at state.ring.radius plus a floor line.
// During 'warn' the next radius is drawn as a dashed floor ring. Idle hides all.
import * as THREE from 'three';
import { rampHeightAt } from '../../contracts/types.js';
import { viewResources } from './common.js';

const LINE_QUADS = 128;
const LINE_HALF_WIDTH = 0.12;
const LINE_HEIGHT = 0.03;

function findSolidState(solidStates, id) {
  if (!solidStates) return null;
  if (Array.isArray(solidStates)) {
    for (let i = 0; i < solidStates.length; i++) {
      const state = solidStates[i];
      if (state && state.id === id) return state;
    }
    return null;
  }
  if (typeof solidStates.get === 'function') return solidStates.get(id) ?? null;
  if (Array.isArray(solidStates.solids)) return findSolidState(solidStates.solids, id);
  if (Object.hasOwn(solidStates, id)) return solidStates[id];
  return null;
}

/**
 * Highest standable surface among floor, bridge and crumble solids and ramps
 * under (x, z). Gone bridge and crumble decks do not count. Pure.
 * @param {object} arena ArenaDef
 * @param {object[]|Map<number, object>|null} solidStates current solid states
 * @param {number} x
 * @param {number} z
 * @returns {number|null} surface height, or null over a hole
 */
export function groundAt(arena, solidStates, x, z) {
  if (!arena) return null;
  let best = null;
  const offer = (y) => {
    if (Number.isFinite(y) && (best === null || y > best)) best = y;
  };
  for (const def of arena.solids ?? []) {
    if (def.kind !== 'floor' && def.kind !== 'bridge' && def.kind !== 'crumble') continue;
    if (x < def.min.x || x > def.max.x || z < def.min.z || z > def.max.z) continue;
    if (def.kind === 'bridge' || def.kind === 'crumble') {
      const state = findSolidState(solidStates, def.id);
      if (state && state.stage === 'gone') continue;
    }
    offer(def.max.y);
  }
  for (const ramp of arena.ramps ?? []) {
    if (x < ramp.min.x || x > ramp.max.x || z < ramp.min.z || z > ramp.max.z) continue;
    offer(rampHeightAt(ramp, x, z));
  }
  return best;
}

/**
 * Creates an empty ring-line buffer with room for 128 flat quads.
 * @param {string} name
 * @returns {THREE.BufferGeometry}
 */
function createRingLineGeometry(name) {
  const positions = new Float32Array(LINE_QUADS * 6 * 3);
  const normals = new Float32Array(LINE_QUADS * 6 * 3);
  for (let i = 0; i < LINE_QUADS * 6; i++) normals[i * 3 + 1] = 1;
  const position = new THREE.Float32BufferAttribute(positions, 3);
  position.setUsage(THREE.DynamicDrawUsage);
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', position);
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geometry.name = name;
  geometry.computeBoundingBox();
  geometry.computeBoundingSphere();
  return geometry;
}

/**
 * Writes the current radius's ground-hugging quads into an existing buffer.
 * @param {THREE.BufferGeometry} geometry
 * @param {object} arena
 * @param {object[]|Map<number, object>|null} solidStates
 * @param {number} radius
 * @param {boolean} dashed
 */
function fillRingLine(geometry, arena, solidStates, radius, dashed) {
  const attribute = geometry.getAttribute('position');
  const array = attribute.array;
  const step = (Math.PI * 2) / LINE_QUADS;
  const inner = radius - LINE_HALF_WIDTH;
  const outer = radius + LINE_HALF_WIDTH;
  let offset = 0;
  for (let i = 0; i < LINE_QUADS; i++) {
    const phase = i & 3;
    if (dashed && (phase === 2 || phase === 3)) {
      array.fill(0, offset, offset + 18);
      offset += 18;
      continue;
    }
    const angle = i * step;
    const a0 = angle - step / 2;
    const a1 = angle + step / 2;
    const ground = groundAt(arena, solidStates, Math.cos(angle) * radius, Math.sin(angle) * radius);
    if (ground === null) {
      array.fill(0, offset, offset + 18);
      offset += 18;
      continue;
    }
    const y = ground + LINE_HEIGHT;
    const c0 = Math.cos(a0);
    const s0 = Math.sin(a0);
    const c1 = Math.cos(a1);
    const s1 = Math.sin(a1);
    const ix0 = c0 * inner;
    const iz0 = s0 * inner;
    const ox0 = c0 * outer;
    const oz0 = s0 * outer;
    const ox1 = c1 * outer;
    const oz1 = s1 * outer;
    const ix1 = c1 * inner;
    const iz1 = s1 * inner;
    const points = [
      ix0, y, iz0, ox0, y, oz0, ox1, y, oz1,
      ix0, y, iz0, ox1, y, oz1, ix1, y, iz1,
    ];
    for (let p = 0; p < 18; p++) array[offset + p] = points[p];
    offset += 18;
  }
  attribute.needsUpdate = true;
}

/**
 * Stable key for the gone bridge and crumble decks of the current state.
 * @param {object} arena
 * @param {object[]|Map<number, object>|null} solidStates
 * @returns {string}
 */
function goneDeckKey(arena, solidStates) {
  if (!arena || !solidStates) return '';
  const ids = [];
  for (const def of arena.solids ?? []) {
    if (def.kind !== 'bridge' && def.kind !== 'crumble') continue;
    const state = findSolidState(solidStates, def.id);
    if (state && state.stage === 'gone') ids.push(def.id);
  }
  ids.sort((a, b) => a - b);
  return ids.join(',');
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
  let arenaDef = null;
  let lastFloorRadius = null;
  let lastFloorGone = null;
  let lastWarnRadius = null;
  let lastWarnGone = null;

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
    arenaDef = null;
    lastFloorRadius = null;
    lastFloorGone = null;
    lastWarnRadius = null;
    lastWarnGone = null;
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
    arenaDef = arena;
    const trim = theme?.trim ?? '#C5CEC9';

    const wallGeometry = ownGeometry(new THREE.CylinderGeometry(1, 1, 1, 64, 1, true));
    wallGeometry.name = 'ringWall';
    const wallMaterial = ownMaterial(new THREE.MeshBasicMaterial({
      color: '#FF7A3C', transparent: true, opacity: 0.30, side: THREE.DoubleSide,
      depthWrite: false, fog: false,
    }));
    wallMaterial.name = 'ringWallMaterial';
    wallMaterial.userData = { part: 'ring', piece: 'wall' };

    const floorGeometry = ownGeometry(createRingLineGeometry('ringFloorLine'));
    const floorMaterial = ownMaterial(new THREE.MeshBasicMaterial({
      color: trim, transparent: true, opacity: 0.78, side: THREE.DoubleSide, depthWrite: false,
    }));
    floorMaterial.name = 'ringFloorMaterial';
    floorMaterial.userData = { part: 'ring', piece: 'floor' };

    const warnGeometry = ownGeometry(createRingLineGeometry('ringWarnDashed'));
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
    floorLine.frustumCulled = false;
    floorLine.userData = { type: 'ringFloor', layer: 'ring', part: 'ringFloor', phase: 'idle', radius: 0 };

    warnLine = new THREE.Mesh(warnGeometry, warnMaterial);
    warnLine.name = 'ring:warnLine';
    warnLine.visible = false;
    warnLine.castShadow = false;
    warnLine.receiveShadow = false;
    warnLine.frustumCulled = false;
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
    const solidStates = curr?.solids ?? null;
    const goneKey = goneDeckKey(arenaDef, solidStates);
    // Use tick directly for deterministic pulsing.
    const tickSec = (Number.isFinite(curr?.tick) ? curr.tick : 0) / 60;

    if (wall) {
      wall.visible = visible;
      wall.userData.phase = phase;
      wall.userData.radius = radius;
      wall.userData.visible = visible;
      const material = wall.material;
      if (material) {
        if (reducedMotion) material.opacity = 0.30;
        else if (phase === 'warn') {
          material.opacity = 0.24 + 0.14 * (0.5 + 0.5 * Math.sin(tickSec * Math.PI * 2 * 3));
        } else material.opacity = 0.30;
      }
      if (visible) {
        const height = Math.max(0.2, arenaBounds ? arenaBounds.maxY - arenaBounds.minY : 4);
        const midY = arenaBounds ? (arenaBounds.minY + arenaBounds.maxY) / 2 : 2;
        wall.position.set(0, midY, 0);
        wall.scale.set(radius, height, radius);
      }
    }
    if (floorLine) {
      floorLine.visible = visible;
      floorLine.userData.phase = phase;
      floorLine.userData.radius = radius;
      floorLine.userData.visible = visible;
      if (visible) {
        if (lastFloorRadius !== radius || lastFloorGone !== goneKey) {
          fillRingLine(floorLine.geometry, arenaDef, solidStates, radius, false);
          lastFloorRadius = radius;
          lastFloorGone = goneKey;
        }
      }
    }
    if (warnLine) {
      const showWarn = phase === 'warn' && nextRadius > 0;
      warnLine.visible = showWarn;
      warnLine.userData.phase = phase;
      warnLine.userData.radius = nextRadius;
      warnLine.userData.visible = showWarn;
      if (showWarn) {
        if (lastWarnRadius !== nextRadius || lastWarnGone !== goneKey) {
          fillRingLine(warnLine.geometry, arenaDef, solidStates, nextRadius, true);
          lastWarnRadius = nextRadius;
          lastWarnGone = goneKey;
        }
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
