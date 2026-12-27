// Placeholder destruction view: crates, props and every destructible solid.
// Permanent solids and ramps live in arena-mesh.js; this view owns the rest,
// hides anything gone and lays toppled solids down with solidBoxAt.
import * as THREE from 'three';
import { PROPS } from '../../contracts/constants.js';
import { solidBoxAt } from '../../contracts/types.js';
import { createSlattedBoxGeometry } from '../arena-mesh.js';
import { interpolateList } from '../interpolate.js';
import { listOf, unit, viewResources } from './common.js';

/** Paints a simple plank pattern on a crate texture canvas. */
function drawCrate(ctx, size) {
  ctx.fillStyle = '#C97A40';
  ctx.fillRect(0, 0, size, size);
  ctx.strokeStyle = '#8E5430';
  ctx.lineWidth = Math.max(1, size / 24);
  for (let i = 1; i < 4; i++) {
    const y = (size * i) / 4;
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(size, y);
    ctx.stroke();
  }
  ctx.strokeStyle = '#E0A568';
  ctx.lineWidth = Math.max(1, size / 32);
  ctx.strokeRect(size * 0.12, size * 0.12, size * 0.76, size * 0.76);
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
  let reducedMotion = ctx.reducedMotion === true;
  let disposed = false;
  let loaded = false;

  /** @type {Map<number, {mesh: object, def: object}>} */
  const crates = new Map();
  /** @type {Map<number, {mesh: object, def: object, height: number}>} */
  const props = new Map();
  /** @type {Map<number, {mesh: object, def: object, slatted: boolean}>} */
  const solids = new Map();
  let ownedGeometries = [];
  let ownedMaterials = [];

  function releaseOwned() {
    for (const geometry of ownedGeometries) res.releaseGeometry(geometry);
    for (const material of ownedMaterials) res.releaseMaterial(material);
    ownedGeometries = [];
    ownedMaterials = [];
  }

  function load(arena, theme) {
    if (disposed) return;
    releaseOwned();
    res.releaseObject(root);
    crates.clear();
    props.clear();
    solids.clear();
    loaded = !!arena;
    if (!arena) {
      res.setPooled?.('destruction', 0);
      return;
    }
    const trimColor = theme?.trim ?? '#C5CEC9';
    const fasciaColor = theme?.fascia ?? '#4F5A5E';
    const floorColor = theme?.floorB ?? '#449C50';
    const skyColor = theme?.sky ?? '#8ED4FF';

    const unitBox = new THREE.BoxGeometry(1, 1, 1);
    const slatX = createSlattedBoxGeometry(8, 0.08, 'x');
    const slatZ = createSlattedBoxGeometry(8, 0.08, 'z');
    const barrelGeometry = new THREE.CylinderGeometry(
      PROPS.barrel.radius, PROPS.barrel.radius, PROPS.barrel.height, 12,
    );
    const crystalGeometry = new THREE.OctahedronGeometry(PROPS.crystal.radius, 0);
    const mineGeometry = new THREE.CylinderGeometry(
      PROPS.mine.radius, PROPS.mine.radius, PROPS.mine.height, 16,
    );
    const geometries = [unitBox, slatX, slatZ, barrelGeometry, crystalGeometry, mineGeometry];
    for (const geometry of geometries) {
      res.addGeometry(geometry);
      ownedGeometries.push(geometry);
    }

    const crateTexture = textures?.get
      ? textures.get('crate', { color: '#C97A40', size: 64, draw: drawCrate })
      : null;
    const crateMaterial = new THREE.MeshStandardMaterial({
      color: crateTexture ? '#FFFFFF' : '#C97A40',
      map: crateTexture,
      roughness: 0.72,
      metalness: 0.03,
    });
    crateMaterial.name = 'destructionCrate';
    crateMaterial.userData = { part: 'crate' };

    const barrelMaterial = new THREE.MeshStandardMaterial({
      color: trimColor, roughness: 0.5, metalness: 0.25,
    });
    barrelMaterial.name = 'propBarrel';
    barrelMaterial.userData = { part: 'prop', kind: 'barrel' };
    const crystalMaterial = new THREE.MeshStandardMaterial({
      color: skyColor, roughness: 0.2, metalness: 0.1, emissive: skyColor, emissiveIntensity: 0.15,
    });
    crystalMaterial.name = 'propCrystal';
    crystalMaterial.userData = { part: 'prop', kind: 'crystal' };
    const mineMaterial = new THREE.MeshStandardMaterial({
      color: fasciaColor, roughness: 0.68, metalness: 0.35,
    });
    mineMaterial.name = 'propMine';
    mineMaterial.userData = { part: 'prop', kind: 'mine' };
    const solidMaterial = new THREE.MeshStandardMaterial({
      color: floorColor, roughness: 0.86, metalness: 0.04,
    });
    solidMaterial.name = 'destructibleSolid';
    solidMaterial.userData = { part: 'destructibleSolid' };
    const slattedMaterial = new THREE.MeshStandardMaterial({
      color: trimColor, roughness: 0.62, metalness: 0.08,
    });
    slattedMaterial.name = 'destructibleSlats';
    slattedMaterial.userData = { part: 'destructibleSlatted', slatted: true };
    const materials = [crateMaterial, barrelMaterial, crystalMaterial, mineMaterial,
      solidMaterial, slattedMaterial];
    for (const material of materials) {
      res.addMaterial(material);
      ownedMaterials.push(material);
    }

    for (const crate of arena.crates ?? []) {
      const mesh = new THREE.Mesh(unitBox, crateMaterial);
      mesh.name = `crate:${crate.id}`;
      mesh.position.set(crate.pos.x, crate.pos.y + 0.5, crate.pos.z);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      mesh.userData = {
        type: 'crate', layer: 'destruction', part: 'crate', id: crate.id, crateId: crate.id, alive: true,
      };
      root.add(mesh);
      crates.set(crate.id, { mesh, def: crate });
    }

    const propMaterials = {
      barrel: barrelMaterial,
      crystal: crystalMaterial,
      mine: mineMaterial,
    };
    const propGeometries = {
      barrel: barrelGeometry,
      crystal: crystalGeometry,
      mine: mineGeometry,
    };
    for (const prop of arena.props ?? []) {
      const kind = PROPS[prop.kind] ? prop.kind : 'barrel';
      const spec = PROPS[kind];
      const geometry = propGeometries[kind];
      const mesh = new THREE.Mesh(geometry, propMaterials[kind]);
      mesh.name = `prop:${prop.id}`;
      const height = spec.height;
      const scaleY = kind === 'crystal' ? height / (2 * spec.radius) : 1;
      mesh.scale.set(1, scaleY, 1);
      mesh.position.set(prop.pos.x, prop.pos.y + height / 2, prop.pos.z);
      mesh.castShadow = true;
      mesh.userData = {
        type: 'prop', layer: 'destruction', part: 'prop', id: prop.id, propId: prop.id,
        kind, status: 'armed', height,
      };
      root.add(mesh);
      props.set(prop.id, { mesh, def: prop, height });
    }

    for (const def of arena.solids ?? []) {
      if (!def.destructible) continue;
      const w = def.max.x - def.min.x;
      const h = def.max.y - def.min.y;
      const d = def.max.z - def.min.z;
      const slatted = def.kind === 'crumble' || def.kind === 'bridge';
      const deck = def.kind === 'bridge' || def.kind === 'crumble' || def.kind === 'floor';
      const splitAlongX = w >= d;
      const geometry = slatted ? (splitAlongX ? slatX : slatZ) : unitBox;
      const material = slatted ? slattedMaterial : solidMaterial;
      const mesh = new THREE.Mesh(geometry, material);
      mesh.name = `destructible:${def.id}`;
      mesh.position.set((def.min.x + def.max.x) / 2, (def.min.y + def.max.y) / 2,
        (def.min.z + def.max.z) / 2);
      mesh.scale.set(w, h, d);
      mesh.castShadow = true;
      mesh.receiveShadow = deck;
      mesh.userData = {
        type: 'destructibleSolid', layer: 'destruction', part: 'destructibleSolid',
        id: def.id, solidId: def.id, kind: def.kind,
        destructible: true, slatted, stage: 'intact', status: 'intact', box: null,
      };
      root.add(mesh);
      solids.set(def.id, { mesh, def, slatted });
    }
    res.setPooled?.('destruction', 0);
  }

  function update(frame = {}) {
    if (disposed || !loaded) return;
    const prev = frame.prev ?? null;
    const curr = frame.curr ?? null;
    const alpha = unit(frame.alpha);

    const crateStates = new Map();
    for (const state of interpolateList(prev?.crates, listOf(curr?.crates), alpha)) {
      if (state && state.id !== undefined) crateStates.set(state.id, state);
    }
    for (const [id, entry] of crates) {
      const state = crateStates.get(id);
      const alive = state ? state.alive !== false : true;
      const pos = state?.pos ?? entry.def.pos;
      entry.mesh.position.set(pos.x, pos.y + 0.5, pos.z);
      entry.mesh.visible = alive;
      entry.mesh.userData = {
        type: 'crate', layer: 'destruction', part: 'crate', id, crateId: id, alive,
        hp: state?.hp ?? entry.def.maxHp ?? 1,
      };
    }

    const propStates = new Map();
    for (const state of interpolateList(prev?.props, listOf(curr?.props), alpha)) {
      if (state && state.id !== undefined) propStates.set(state.id, state);
    }
    for (const [id, entry] of props) {
      const state = propStates.get(id);
      const status = state?.status ?? 'armed';
      const pos = state?.pos ?? entry.def.pos;
      entry.mesh.position.set(pos.x, pos.y + entry.height / 2, pos.z);
      entry.mesh.visible = status !== 'spent';
      entry.mesh.userData = {
        type: 'prop', layer: 'destruction', part: 'prop', id, propId: id, kind: entry.def.kind,
        status, visible: entry.mesh.visible,
      };
    }

    const solidStates = new Map();
    for (const state of listOf(curr?.solids)) {
      if (state && state.id !== undefined) solidStates.set(state.id, state);
    }
    for (const [id, entry] of solids) {
      const state = solidStates.get(id) ?? null;
      const stage = state?.stage ?? 'intact';
      const status = state?.status ?? 'intact';
      const box = solidBoxAt(entry.def, state);
      if (box === null || stage === 'gone' || status === 'gone') {
        entry.mesh.visible = false;
        entry.mesh.userData = {
          type: 'destructibleSolid', layer: 'destruction', part: 'destructibleSolid',
          id, solidId: id, kind: entry.def.kind,
          destructible: true, slatted: entry.slatted, stage, status, box: null, toppled: false,
        };
        continue;
      }
      const w = box.max.x - box.min.x;
      const h = box.max.y - box.min.y;
      const d = box.max.z - box.min.z;
      if (!(w > 0 && h > 0 && d > 0)) {
        entry.mesh.visible = false;
        continue;
      }
      entry.mesh.visible = true;
      entry.mesh.position.set(
        (box.min.x + box.max.x) / 2,
        (box.min.y + box.max.y) / 2,
        (box.min.z + box.max.z) / 2,
      );
      entry.mesh.scale.set(w, h, d);
      entry.mesh.userData = {
        type: 'destructibleSolid', layer: 'destruction', part: 'destructibleSolid',
        id, solidId: id, kind: entry.def.kind,
        destructible: true, slatted: entry.slatted, stage, status,
        toppled: stage === 'toppled',
        box: {
          min: { x: box.min.x, y: box.min.y, z: box.min.z },
          max: { x: box.max.x, y: box.max.y, z: box.max.z },
        },
      };
    }
  }

  function setReducedMotion(on) {
    reducedMotion = on === true;
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    loaded = false;
    if (root.parent) root.parent.remove(root);
    releaseOwned();
    res.releaseObject(root);
    crates.clear();
    props.clear();
    solids.clear();
    res.setPooled?.('destruction', 0);
  }

  return { root, load, update, setReducedMotion, dispose };
}
