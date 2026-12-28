// Pooled contact-shadow decals. Every player and bomb asks for a decal each
// frame; the pool projects it straight down to groundHeightAt, widens and
// softens it with height, and hides it completely over a void.
import * as THREE from 'three';
import { groundHeightAt } from '../contracts/types.js';
import { createResourceTracker, resourcesOf } from './resources.js';

export const SHADOW_POOL_SIZE = 64;
export const SHADOW_OPACITY = 0.38;
/** Opacity multiplier for the soft V2 disc, whose edge fades to transparent. */
export const SOFT_OPACITY_SCALE = 1.6;
export const SHADOW_LIFT = 0.02;

/**
 * Creates the shadow pool and adds its group to the scene when one is given.
 * @param {{ scene?: object|null, textures?: object|null, tracker?: object|null,
 *   reducedMotion?: boolean }} [options]
 */
export function createShadows({ scene = null, textures = null, tracker = null, reducedMotion = false } = {}) {
  const ownedTracker = tracker ? null : createResourceTracker(null);
  const res = tracker ?? resourcesOf(scene) ?? ownedTracker;
  void textures;
  let reduced = reducedMotion === true;
  let arena = null;
  let state = null;
  let frameId = 0;
  let disposed = false;

  const root = new THREE.Group();
  root.name = 'contactShadows';
  root.userData.layer = 'shadows';
  if (scene) scene.add(root);

  const geometry = new THREE.CircleGeometry(1, 24);
  geometry.rotateX(-Math.PI / 2);
  geometry.computeBoundingBox();
  geometry.computeBoundingSphere();
  res?.addGeometry?.(geometry);
  let softGeometry = null;

  /** @type {{mesh: THREE.Mesh, material: THREE.MeshBasicMaterial, key: string|null,
   *   lastFrame: number, active: boolean}[]} */
  const slots = [];
  const byKey = new Map();

  for (let i = 0; i < SHADOW_POOL_SIZE; i++) {
    const material = new THREE.MeshBasicMaterial({
      color: 0x000000, transparent: true, opacity: SHADOW_OPACITY, depthWrite: false,
      polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1,
    });
    material.name = `shadow:${i}`;
    res?.addMaterial?.(material);
    const mesh = new THREE.Mesh(geometry, material);
    mesh.name = `shadow:${i}`;
    mesh.visible = false;
    mesh.renderOrder = 1;
    mesh.userData = { type: 'shadow', source: null, key: null, groundY: null, height: 0, active: false };
    root.add(mesh);
    slots.push({ mesh, material, key: null, lastFrame: -1, active: false });
  }

  let active = 0;

  function syncStats() {
    res?.setPooled?.('shadows', active);
  }

  function deactivate(slot) {
    const oldKey = slot.key;
    const oldSource = slot.mesh.userData?.source ?? null;
    if (oldKey !== null && byKey.get(oldKey) === slot) byKey.delete(oldKey);
    if (slot.active) active = Math.max(0, active - 1);
    slot.active = false;
    slot.key = null;
    slot.mesh.visible = false;
    slot.mesh.userData = {
      type: 'shadow', source: oldSource, key: oldKey, groundY: null, height: 0, active: false,
    };
  }

  /** Hides any decal not refreshed this frame. */
  function endFrame() {
    for (const slot of slots) {
      if (slot.active && slot.lastFrame !== frameId) deactivate(slot);
    }
    syncStats();
  }

  /** Starts a new frame. @param {object|null} currentState */
  function beginFrame(currentState = null) {
    frameId += 1;
    state = currentState;
  }

  /** Sets the current arena for ground queries. @param {object|null} nextArena */
  function loadArena(nextArena) {
    if (!softGeometry && scene && scene.environment) buildSoftDisc();
    arena = nextArena ?? null;
    for (const slot of slots) deactivate(slot);
    syncStats();
  }

  /**
   * Builds the soft V2 contact disc once and shares it across the pool. The
   * vertex alpha is 1 at the centre and 0 at radius 1, so a decal never covers
   * more floor than the V1 disc. The environment map or scene may be absent.
   */
  function buildSoftDisc() {
    const soft = new THREE.RingGeometry(0, 1, 24, 6);
    soft.rotateX(-Math.PI / 2);
    const position = soft.getAttribute('position');
    const colors = new Float32Array(position.count * 4);
    for (let i = 0; i < position.count; i++) {
      const t = Math.min(1, Math.hypot(position.getX(i), position.getZ(i)));
      colors[i * 4] = 1;
      colors[i * 4 + 1] = 1;
      colors[i * 4 + 2] = 1;
      colors[i * 4 + 3] = (1 - t * t) ** 1.2;
    }
    soft.setAttribute('color', new THREE.BufferAttribute(colors, 4));
    soft.computeBoundingBox();
    soft.computeBoundingSphere();
    res?.addGeometry?.(soft);
    softGeometry = soft;
    for (const slot of slots) {
      slot.mesh.geometry = soft;
      slot.material.vertexColors = true;
      slot.material.needsUpdate = true;
    }
  }

  function findSlot(key) {
    const existing = byKey.get(key);
    if (existing) return existing;
    let best = null;
    for (const slot of slots) {
      if (!slot.active) { best = slot; break; }
      if (!best || slot.lastFrame < best.lastFrame) best = slot;
    }
    return best;
  }

  /**
   * Projects a decal under a world position.
   * @param {string} key  stable key such as `player:0` or `bomb:1000`
   * @param {{x:number,y:number,z:number}} pos  world position of the object
   * @param {number} radius  horizontal radius of the object
   * @param {{ source?: string, fromY?: number }} [options]
   * @returns {object|null} the decal mesh, or null over a void
   */
  function project(key, pos, radius, options = {}) {
    if (disposed || !arena || !pos) return null;
    const x = Number(pos.x);
    const y = Number(pos.y);
    const z = Number(pos.z);
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) return null;
    const slot = findSlot(key);
    if (!slot) return null;
    const r = Number.isFinite(radius) ? Math.max(0.05, radius) : 0.3;
    const fromY = Number.isFinite(options.fromY) ? options.fromY : y;
    const ground = groundHeightAt(arena, state, x, z, fromY);
    if (ground === null) {
      if (slot.active) deactivate(slot);
      else if (slot.key !== null && slot.key !== key) deactivate(slot);
      syncStats();
      return null;
    }
    const height = Math.max(0, y - ground);
    const widthScale = r * (1 + height * (reduced ? 0.1 : 0.16));
    const baseOpacity = SHADOW_OPACITY * Math.max(0.18, 1 - height * 0.12);
    const opacity = softGeometry ? baseOpacity * SOFT_OPACITY_SCALE : baseOpacity;
    if (slot.key !== null && slot.key !== key && byKey.get(slot.key) === slot) byKey.delete(slot.key);
    if (!slot.active) {
      active += 1;
      slot.active = true;
    }
    slot.key = key;
    slot.lastFrame = frameId;
    byKey.set(key, slot);
    slot.mesh.position.set(x, ground + SHADOW_LIFT, z);
    slot.mesh.scale.set(widthScale, 1, widthScale);
    slot.material.opacity = opacity;
    slot.mesh.visible = true;
    slot.mesh.userData = {
      type: 'shadow', key, source: options.source ?? null, groundY: ground,
      height, width: widthScale, opacity, active: true,
    };
    syncStats();
    return slot.mesh;
  }

  /** Hides a decal immediately. @param {string} key */
  function hide(key) {
    const slot = byKey.get(key);
    if (!slot) return;
    deactivate(slot);
    syncStats();
  }

  function activeCount() { return active; }
  function setReducedMotion(on) { reduced = on === true; }

  function dispose() {
    if (disposed) return;
    disposed = true;
    for (const slot of slots) deactivate(slot);
    if (root.parent) root.parent.remove(root);
    root.clear();
    byKey.clear();
    res?.releaseGeometry?.(geometry);
    if (softGeometry) res?.releaseGeometry?.(softGeometry);
    for (const slot of slots) res?.releaseMaterial?.(slot.material);
    slots.length = 0;
    active = 0;
    syncStats();
    if (ownedTracker) ownedTracker.disposeAll();
    arena = null;
    state = null;
  }

  return {
    root,
    loadArena,
    beginFrame,
    project,
    hide,
    endFrame,
    activeCount,
    setReducedMotion,
    dispose,
  };
}

export const createShadowPool = createShadows;
