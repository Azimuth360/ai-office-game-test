// Placeholder actor view: a rounded palette-coloured body, a facing marker and
// a numbered seat ring on the ground. Inactive seats are hidden and knocked-out
// actors are removed from the scene graph.
import * as THREE from 'three';
import { ENUMS, PLAYER } from '../../contracts/constants.js';
import { CHARACTER_REGISTRY } from '../../contracts/characters.js';
import { interpolateList } from '../interpolate.js';
import { listOf, unit, viewResources } from './common.js';

const SEAT_RING_INNER = PLAYER.radius * 1.25;
const SEAT_RING_OUTER = PLAYER.radius * 1.55;
const RING_NUMBER_RADIUS = PLAYER.radius * 2.0;

/** Alternate palette for palette index 1 (and any odd index). */
function paletteColor(charId, palette) {
  const base = CHARACTER_REGISTRY[charId]?.color ?? '#1FA6A0';
  const color = new THREE.Color(base);
  if ((Number.isInteger(palette) ? palette : 0) % 2 === 1) color.offsetHSL(0.09, -0.05, 0.1);
  return color;
}

/**
 * Creates the actors view.
 * @param {{ scene: object, textures: object, shadows: object, reducedMotion: boolean }} ctx
 */
export function createActorsView(ctx) {
  const { scene, shadows } = ctx;
  const res = viewResources(scene);
  const root = new THREE.Group();
  root.name = 'actors';
  root.userData = { view: 'actors' };
  let reducedMotion = ctx.reducedMotion === true;
  let disposed = false;

  const ownedGeometries = [];
  const ownedMaterials = [];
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

  const bodyGeometry = ownGeometry(new THREE.CapsuleGeometry(
    PLAYER.radius, Math.max(0.01, PLAYER.height - 2 * PLAYER.radius), 8, 16,
  ));
  const facingGeometry = ownGeometry(new THREE.ConeGeometry(0.13, 0.3, 8));
  facingGeometry.rotateX(Math.PI / 2);
  const seatRingGeometry = ownGeometry(new THREE.RingGeometry(SEAT_RING_INNER, SEAT_RING_OUTER, 24));
  seatRingGeometry.rotateX(-Math.PI / 2);
  const seatTickGeometry = ownGeometry(new THREE.BoxGeometry(0.07, 0.035, 0.07));

  const facingMaterial = ownMaterial(new THREE.MeshStandardMaterial({
    color: '#FFF6D8', roughness: 0.5, metalness: 0.05,
  }));
  facingMaterial.name = 'actorFacing';
  const seatRingMaterial = ownMaterial(new THREE.MeshBasicMaterial({
    color: '#F4EEDC', transparent: true, opacity: 0.85, side: THREE.DoubleSide, depthWrite: false,
  }));
  seatRingMaterial.name = 'actorSeatRing';
  const seatTickMaterial = ownMaterial(new THREE.MeshStandardMaterial({
    color: '#141926', roughness: 0.7, metalness: 0.05,
  }));
  seatTickMaterial.name = 'actorSeatTicks';

  const bodyMaterials = new Map();
  for (const charId of ENUMS.CharId) {
    for (const palette of [0, 1]) {
      const material = ownMaterial(new THREE.MeshStandardMaterial({
        color: paletteColor(charId, palette), roughness: 0.55, metalness: 0.08,
      }));
      material.name = `actor:${charId}:${palette}`;
      bodyMaterials.set(`${charId}:${palette}`, material);
    }
  }
  const fallbackBodyMaterial = ownMaterial(new THREE.MeshStandardMaterial({
    color: '#1FA6A0', roughness: 0.55, metalness: 0.08,
  }));
  fallbackBodyMaterial.name = 'actor:fallback';

  function materialFor(player) {
    const key = `${player.charId}:${(Number.isInteger(player.palette) ? player.palette : 0) % 2}`;
    return bodyMaterials.get(key) ?? fallbackBodyMaterial;
  }

  /** @type {Map<number, object>} */
  const visuals = new Map();
  for (let id = 0; id < 8; id++) {
    const group = new THREE.Group();
    group.name = `actor:${id}`;
    group.visible = false;
    group.userData = { type: 'actor', id, playerId: id, seat: id + 1 };
    const bodyGroup = new THREE.Group();
    bodyGroup.name = `actorFacingGroup:${id}`;
    const body = new THREE.Mesh(bodyGeometry, fallbackBodyMaterial);
    body.position.y = PLAYER.height / 2;
    body.castShadow = true;
    body.userData = {
      type: 'player', id, playerId: id, seat: id + 1, kind: 'actorBody', part: 'body',
    };
    const facing = new THREE.Mesh(facingGeometry, facingMaterial);
    facing.position.set(0, PLAYER.height * 0.58, PLAYER.radius + 0.1);
    facing.userData = { type: 'actorFacingMarker', id, playerId: id };
    bodyGroup.add(body, facing);
    const ringGroup = new THREE.Group();
    ringGroup.name = `seatRingGroup:${id}`;
    ringGroup.position.y = 0.02;
    const ring = new THREE.Mesh(seatRingGeometry, seatRingMaterial);
    ring.userData = { type: 'seatRing', id, playerId: id, seat: id + 1 };
    ringGroup.add(ring);
    const ticks = id + 1;
    for (let n = 0; n < ticks; n++) {
      const angle = (n / ticks) * Math.PI * 2;
      const tick = new THREE.Mesh(seatTickGeometry, seatTickMaterial);
      tick.position.set(Math.sin(angle) * RING_NUMBER_RADIUS, 0, Math.cos(angle) * RING_NUMBER_RADIUS);
      tick.userData = { type: 'seatNumberTick', id, playerId: id, seat: id + 1 };
      ringGroup.add(tick);
    }
    group.add(bodyGroup, ringGroup);
    visuals.set(id, { group, bodyGroup, body, facing, ringGroup, ring, ticks });
  }

  let visibleCount = 0;

  function setShown(visual, shown) {
    visual.group.visible = shown;
    visual.bodyGroup.visible = shown;
    visual.ringGroup.visible = shown;
    visual.body.visible = shown;
    visual.facing.visible = shown;
    visual.ring.visible = shown;
  }

  function load(_arena, _theme) {
    for (const visual of visuals.values()) {
      if (visual.group.parent === root) root.remove(visual.group);
      setShown(visual, false);
    }
    visibleCount = 0;
    res.setPooled?.('actors', 0);
  }

  function update(frame = {}) {
    if (disposed) return;
    const prev = frame.prev ?? null;
    const curr = frame.curr ?? null;
    const alpha = unit(frame.alpha);
    const players = curr ? interpolateList(prev?.players, listOf(curr.players), alpha) : [];
    const seen = new Set();
    let count = 0;

    for (const player of players) {
      const visual = visuals.get(player?.id);
      if (!visual) continue;
      seen.add(player.id);
      if (player.active !== true) {
        if (visual.group.parent !== root) root.add(visual.group);
        setShown(visual, false);
        continue;
      }
      if (player.alive !== true) {
        if (visual.group.parent === root) root.remove(visual.group);
        setShown(visual, false);
        continue;
      }
      if (visual.group.parent !== root) root.add(visual.group);
      setShown(visual, true);
      const pos = player.pos ?? { x: 0, y: 0, z: 0 };
      visual.group.position.set(pos.x, pos.y, pos.z);
      visual.body.material = materialFor(player);
      const facing = player.facing ?? { x: 0, z: 1 };
      const fx = Number.isFinite(facing.x) ? facing.x : 0;
      const fz = Number.isFinite(facing.z) ? facing.z : 1;
      visual.bodyGroup.rotation.y = Math.atan2(fx, fz);
      if (shadows?.project) {
        shadows.project(`player:${player.id}`, pos, PLAYER.radius * 1.35, {
          source: 'player', fromY: pos.y,
        });
      }
      count += 1;
    }

    for (const [id, visual] of visuals) {
      if (!seen.has(id)) {
        if (visual.group.parent === root) root.remove(visual.group);
        visual.group.visible = false;
      }
    }
    visibleCount = count;
    res.setPooled?.('actors', reducedMotion ? count : visibleCount);
  }

  function setReducedMotion(on) {
    reducedMotion = on === true;
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    for (const visual of visuals.values()) {
      if (visual.group.parent === root) root.remove(visual.group);
      visual.group.clear();
    }
    visuals.clear();
    if (root.parent) root.parent.remove(root);
    root.clear();
    for (const geometry of ownedGeometries) res.releaseGeometry(geometry);
    for (const material of ownedMaterials) res.releaseMaterial(material);
    ownedGeometries.length = 0;
    ownedMaterials.length = 0;
    bodyMaterials.clear();
    res.setPooled?.('actors', 0);
  }

  return { root, load, update, setReducedMotion, dispose };
}
