// Small helpers shared by the placeholder views.
import * as THREE from 'three';
import { createResourceTracker, resourcesOf } from '../resources.js';

/**
 * Returns the scene's resource tracker, creating and attaching one if needed.
 * @param {object|null|undefined} scene
 */
export function viewResources(scene) {
  if (!scene) return createResourceTracker(null);
  const existing = resourcesOf(scene);
  if (existing) return existing;
  return createResourceTracker(scene);
}

/** Returns an array from a maybe-missing state field. */
export function listOf(value) {
  return Array.isArray(value) ? value : [];
}

/** Clamps a number to [0, 1], treating non-finite values as 1. */
export function unit(value) {
  if (!Number.isFinite(value)) return 1;
  return Math.min(1, Math.max(0, value));
}

/**
 * Builds the interface-complete root used by no-op views.
 * @param {string} name
 * @returns {{root: object, load: Function, update: Function, setReducedMotion: Function, dispose: Function}}
 */
export function createNoopView(name = 'view') {
  const root = new THREE.Group();
  root.name = name;
  root.userData = { view: name, noop: true };
  let disposed = false;
  return {
    root,
    load(_arena, _theme) {},
    update(_frame) {},
    setReducedMotion(_on) {},
    dispose() {
      if (disposed) return;
      disposed = true;
      if (root.parent) root.parent.remove(root);
      root.clear();
    },
  };
}
