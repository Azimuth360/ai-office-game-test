// Placeholder blast view: a preallocated pool of spheres scaled to exactly
// blast.radius, each fading by its state age. No geometry or material is
// created after load.
import * as THREE from 'three';
import { BLAST } from '../../contracts/constants.js';
import { interpolateList } from '../interpolate.js';
import { listOf, unit, viewResources } from './common.js';

const POOL_SIZE = BLAST.maxActive;
const TOTAL_AGE = BLAST.expandTicks + BLAST.ttlTicks;

/**
 * Creates the blasts view.
 * @param {{ scene: object, textures: object, shadows: object, reducedMotion: boolean }} ctx
 */
export function createBlastsView(ctx) {
  const { scene } = ctx;
  const res = viewResources(scene);
  const root = new THREE.Group();
  root.name = 'blasts';
  root.userData = { view: 'blasts' };
  let reducedMotion = ctx.reducedMotion === true;
  let disposed = false;

  const sphereGeometry = new THREE.SphereGeometry(1, 24, 16);
  res.addGeometry(sphereGeometry);
  const slots = [];
  for (let i = 0; i < POOL_SIZE; i++) {
    const material = new THREE.MeshBasicMaterial({
      color: 0xFFAE2B, transparent: true, opacity: 0.55, side: THREE.DoubleSide,
      depthWrite: false, blending: THREE.NormalBlending,
    });
    material.name = `blast:${i}`;
    res.addMaterial(material);
    const mesh = new THREE.Mesh(sphereGeometry, material);
    mesh.name = `blast:${i}`;
    mesh.visible = false;
    mesh.userData = { type: 'blast', id: null, blastId: null, radius: 0, age: 0, opacity: 0 };
    root.add(mesh);
    slots.push({ mesh, material });
  }

  function hideAll() {
    for (const slot of slots) {
      slot.mesh.visible = false;
      slot.mesh.userData = { type: 'blast', blastId: null, radius: 0, age: 0, opacity: 0 };
    }
  }

  function load(_arena, _theme) {
    hideAll();
    res.setPooled?.('blasts', 0);
  }

  function update(frame = {}) {
    if (disposed) return;
    const prev = frame.prev ?? null;
    const curr = frame.curr ?? null;
    const alpha = unit(frame.alpha);
    const blasts = curr ? interpolateList(prev?.blasts, listOf(curr.blasts), alpha) : [];
    const count = Math.min(POOL_SIZE, blasts.length);
    for (let i = 0; i < POOL_SIZE; i++) {
      const slot = slots[i];
      if (i >= count) {
        if (slot.mesh.visible) {
          slot.mesh.visible = false;
          slot.mesh.userData = { type: 'blast', blastId: null, radius: 0, age: 0, opacity: 0 };
        }
        continue;
      }
      const blast = blasts[i];
      const radius = Number.isFinite(blast.radius) ? Math.max(0.01, blast.radius) : 0.01;
      const age = Number.isFinite(blast.age) ? Math.max(0, blast.age) : 0;
      const fade = Math.min(1, Math.max(0, 1 - age / TOTAL_AGE));
      const opacity = (reducedMotion ? 0.5 : 0.55) * fade;
      const pos = blast.pos ?? { x: 0, y: 0, z: 0 };
      slot.mesh.position.set(pos.x, pos.y, pos.z);
      slot.mesh.scale.setScalar(radius);
      slot.material.opacity = opacity;
      slot.mesh.visible = fade > 0;
      slot.mesh.userData = {
        type: 'blast', id: blast.id, blastId: blast.id, radius, age, opacity, fade,
        variant: blast.variant ?? 'standard', tier: blast.tier ?? 1,
      };
    }
    res.setPooled?.('blasts', count);
  }

  function setReducedMotion(on) {
    reducedMotion = on === true;
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    if (root.parent) root.parent.remove(root);
    root.clear();
    res.releaseGeometry(sphereGeometry);
    for (const slot of slots) res.releaseMaterial(slot.material);
    slots.length = 0;
    res.setPooled?.('blasts', 0);
  }

  return { root, load, update, setReducedMotion, dispose };
}
