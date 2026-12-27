// Placeholder bomb view: a sphere whose radius follows the bomb variant and
// tier. Bomb meshes reuse one geometry and six prebuilt materials, so spawning
// and removing bombs creates no geometry or material.
import * as THREE from 'three';
import { BOMB, BOMB_MINI } from '../../contracts/constants.js';
import { interpolateList } from '../interpolate.js';
import { listOf, unit, viewResources } from './common.js';

const STANDARD_COLORS = ['#1C2338', '#7A2BB8', '#D91E2A'];
const MINI_COLORS = ['#35406A', '#A25CDF', '#F0525E'];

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

  const sphereGeometry = new THREE.SphereGeometry(1, 24, 16);
  res.addGeometry(sphereGeometry);
  const materials = new Map();
  for (const variant of ['standard', 'mini']) {
    const palette = variant === 'mini' ? MINI_COLORS : STANDARD_COLORS;
    for (let tier = 1; tier <= 3; tier++) {
      const material = new THREE.MeshStandardMaterial({
        color: palette[tier - 1], roughness: 0.38, metalness: 0.22,
      });
      material.name = `bomb:${variant}:${tier}`;
      res.addMaterial(material);
      materials.set(`${variant}:${tier}`, material);
    }
  }
  const fallbackMaterial = materials.get('standard:1');

  /** @type {Map<number, {mesh: object, id: number}>} */
  const active = new Map();

  function materialFor(bomb) {
    const variant = bomb?.variant === 'mini' ? 'mini' : 'standard';
    const tier = Math.min(3, Math.max(1, Number.isInteger(bomb?.tier) ? bomb.tier : 1));
    return materials.get(`${variant}:${tier}`) ?? fallbackMaterial;
  }

  function load(_arena, _theme) {
    for (const entry of active.values()) {
      if (entry.mesh.parent === root) root.remove(entry.mesh);
    }
    active.clear();
    res.setPooled?.('bombs', 0);
  }

  function update(frame = {}) {
    if (disposed) return;
    const prev = frame.prev ?? null;
    const curr = frame.curr ?? null;
    const alpha = unit(frame.alpha);
    const bombs = curr ? interpolateList(prev?.bombs, listOf(curr.bombs), alpha) : [];
    const seen = new Set();

    for (const bomb of bombs) {
      if (!bomb || bomb.id === undefined) continue;
      seen.add(bomb.id);
      let entry = active.get(bomb.id);
      if (!entry) {
        const mesh = new THREE.Mesh(sphereGeometry, materialFor(bomb));
        mesh.name = `bomb:${bomb.id}`;
        mesh.userData = { type: 'bomb', id: bomb.id, bombId: bomb.id };
        root.add(mesh);
        entry = { mesh, id: bomb.id };
        active.set(bomb.id, entry);
      }
      const radius = bombRadius(bomb);
      const pos = bomb.pos ?? { x: 0, y: 0, z: 0 };
      entry.mesh.material = materialFor(bomb);
      entry.mesh.position.set(pos.x, pos.y, pos.z);
      entry.mesh.scale.setScalar(radius);
      entry.mesh.visible = true;
      entry.mesh.userData = {
        type: 'bomb', id: bomb.id, bombId: bomb.id, variant: bomb.variant ?? 'standard',
        tier: bomb.tier ?? 1, radius,
      };
      if (shadows?.project) {
        shadows.project(`bomb:${bomb.id}`, pos, radius, { source: 'bomb', fromY: pos.y });
      }
    }

    for (const [id, entry] of [...active]) {
      if (!seen.has(id)) {
        if (entry.mesh.parent === root) root.remove(entry.mesh);
        active.delete(id);
      }
    }
    res.setPooled?.('bombs', active.size);
  }

  function setReducedMotion(on) {
    reducedMotion = on === true;
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    for (const entry of active.values()) {
      if (entry.mesh.parent === root) root.remove(entry.mesh);
    }
    active.clear();
    if (root.parent) root.parent.remove(root);
    root.clear();
    res.releaseGeometry(sphereGeometry);
    for (const material of materials.values()) res.releaseMaterial(material);
    materials.clear();
    res.setPooled?.('bombs', 0);
  }

  return { root, load, update, setReducedMotion, dispose };
}
