// Graybox Three.js renderer implementing the frozen Renderer contract.
// Draws lit arena boxes, a capsule player, bomb spheres, blast spheres and a
// floor ring whose outer radius matches the blast radius exactly.
import * as THREE from 'three';
import { BOMB, PLAYER } from '../contracts/constants.js';
import { CHARACTER_REGISTRY } from '../contracts/characters.js';
import { groundHeightAt } from '../contracts/types.js';

/** Camera pitch below horizontal, in degrees. */
export const CAMERA_PITCH_DEG = 50;
const CAMERA_DISTANCE = 20;
const RING_TTL_MS = 450;

const SOLID_COLORS = {
  floor: 0x3b4252,
  wall: 0x4c566a,
  pillar: 0x6b788c,
  bridge: 0x8a6f4d,
  crumble: 0x9a5b3f,
};

/**
 * Creates the graybox renderer.
 *
 * The WebGL back end is created lazily when a real canvas is available, so the
 * module can be imported and its interface inspected in headless Node tests.
 *
 * @param {object} options
 * @param {HTMLCanvasElement} options.canvas Target canvas.
 * @returns {object} A Renderer implementation (also exposes scene/camera for inspection).
 */
export function createGrayboxView({ canvas } = {}) {
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x11151c);

  const camera = new THREE.PerspectiveCamera(45, 16 / 9, 0.1, 200);
  const pitch = THREE.MathUtils.degToRad(CAMERA_PITCH_DEG);
  const target = new THREE.Vector3(1, 0, 0);
  camera.position.set(
    target.x,
    target.y + Math.sin(pitch) * CAMERA_DISTANCE,
    target.z + Math.cos(pitch) * CAMERA_DISTANCE,
  );
  camera.lookAt(target);
  camera.userData.pitchDeg = CAMERA_PITCH_DEG;
  camera.updateMatrixWorld(true);

  const hemi = new THREE.HemisphereLight(0xffffff, 0x283040, 1.15);
  scene.add(hemi);
  const sun = new THREE.DirectionalLight(0xfff1dd, 2.1);
  sun.position.set(7, 14, 9);
  scene.add(sun);

  const arenaRoot = new THREE.Group();
  const entityRoot = new THREE.Group();
  const ringRoot = new THREE.Group();
  scene.add(arenaRoot, entityRoot, ringRoot);

  /** @type {Set<THREE.BufferGeometry>} */
  const geometries = new Set();
  /** @type {Set<THREE.Material>} */
  const materials = new Set();

  /** @template {THREE.BufferGeometry} T @param {T} geometry @returns {T} */
  function trackGeometry(geometry) {
    geometries.add(geometry);
    return geometry;
  }
  /** @template {THREE.Material} T @param {T} material @returns {T} */
  function trackMaterial(material) {
    materials.add(material);
    return material;
  }
  /** Releases a geometry once, whether or not it is still tracked. */
  function releaseGeometry(geometry) {
    if (!geometry) return;
    if (geometries.delete(geometry)) geometry.dispose();
  }
  /** Releases a material once, whether or not it is still tracked. */
  function releaseMaterial(material) {
    if (!material) return;
    if (materials.delete(material)) material.dispose();
  }
  /** Releases the resources referenced by a mesh. */
  function releaseMesh(mesh) {
    if (!mesh) return;
    releaseGeometry(mesh.geometry);
    if (Array.isArray(mesh.material)) for (const m of mesh.material) releaseMaterial(m);
    else releaseMaterial(mesh.material);
  }
  /** Removes and releases every child of a group. */
  function clearGroup(group) {
    for (const child of [...group.children]) {
      if (child.isMesh) releaseMesh(child);
      group.remove(child);
    }
  }

  // Shared dynamic resources for the tiny graybox scene.
  const sphereGeometry = trackGeometry(new THREE.SphereGeometry(1, 24, 16));
  const capsuleGeometry = trackGeometry(new THREE.CapsuleGeometry(
    PLAYER.radius, Math.max(0.01, PLAYER.height - 2 * PLAYER.radius), 8, 16,
  ));
  const bombMaterial = trackMaterial(new THREE.MeshStandardMaterial({
    color: 0x17191d, emissive: 0xff5a1f, emissiveIntensity: 1.1, roughness: 0.42, metalness: 0.15,
  }));
  const blastMaterial = trackMaterial(new THREE.MeshBasicMaterial({
    color: 0xffb347, transparent: true, opacity: 0.34, side: THREE.DoubleSide, depthWrite: false,
  }));

  /** @type {object|null} */
  let arena = null;
  /** @type {Map<number, THREE.Mesh>} */
  const crateMeshes = new Map();
  /** @type {Map<number, THREE.Mesh>} */
  const bombMeshes = new Map();
  /** @type {Map<number, THREE.Mesh>} */
  const blastMeshes = new Map();
  /** @type {Map<number, {mesh: THREE.Mesh, material: THREE.MeshStandardMaterial}>} */
  const playerVisuals = new Map();
  /** @type {{mesh: THREE.Mesh, ttl: number, maxTtl: number}[]} */
  const rings = [];

  let gl = null;
  let glFailed = false;
  let width = 1;
  let height = 1;
  let pixelRatio = 1;
  let reducedMotion = false;

  /** Lazily creates the WebGL renderer only for a real browser canvas. */
  function ensureGL() {
    if (gl) return true;
    if (glFailed) return false;
    const isDomCanvas = typeof HTMLCanvasElement !== 'undefined' && canvas instanceof HTMLCanvasElement;
    if (!isDomCanvas || typeof canvas.getContext !== 'function') {
      glFailed = true;
      return false;
    }
    try {
      gl = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: false });
      gl.outputColorSpace = THREE.SRGBColorSpace;
      gl.setPixelRatio(pixelRatio);
      gl.setSize(width, height, false);
      return true;
    } catch (_error) {
      gl = null;
      glFailed = true;
      return false;
    }
  }

  /** Removes the previous arena and disposes its geometries and materials. */
  function disposeArena() {
    clearGroup(arenaRoot);
    crateMeshes.clear();
    arena = null;
  }

  /**
   * Builds lit boxes for solids, sloped slabs for ramps and crate cubes.
   * Disposes the previous arena first.
   * @param {object} nextArena A valid ArenaDef.
   */
  function loadArena(nextArena) {
    disposeArena();
    if (!nextArena) return;
    arena = nextArena;

    for (const solid of nextArena.solids ?? []) {
      const w = solid.max.x - solid.min.x;
      const h = solid.max.y - solid.min.y;
      const d = solid.max.z - solid.min.z;
      const geometry = trackGeometry(new THREE.BoxGeometry(w, h, d));
      const material = trackMaterial(new THREE.MeshStandardMaterial({
        color: SOLID_COLORS[solid.kind] ?? 0x556070,
        roughness: 0.86,
        metalness: 0.04,
      }));
      const mesh = new THREE.Mesh(geometry, material);
      mesh.position.set(
        (solid.min.x + solid.max.x) / 2,
        (solid.min.y + solid.max.y) / 2,
        (solid.min.z + solid.max.z) / 2,
      );
      mesh.userData = { type: 'solid', id: solid.id, kind: solid.kind };
      arenaRoot.add(mesh);
    }

    for (const ramp of nextArena.ramps ?? []) {
      const dx = ramp.max.x - ramp.min.x;
      const dy = ramp.max.y - ramp.min.y;
      const dz = ramp.max.z - ramp.min.z;
      const alongX = ramp.rise[1] === 'x';
      const run = alongX ? dx : dz;
      const cross = alongX ? dz : dx;
      const slopeY = ramp.rise[0] === '+' ? dy : -dy;
      const length = Math.hypot(run, slopeY);
      const geometry = trackGeometry(new THREE.BoxGeometry(length, 0.14, cross));
      const material = trackMaterial(new THREE.MeshStandardMaterial({
        color: 0x7d8798, roughness: 0.9, metalness: 0.02,
      }));
      const mesh = new THREE.Mesh(geometry, material);
      mesh.position.set(
        (ramp.min.x + ramp.max.x) / 2,
        (ramp.min.y + ramp.max.y) / 2,
        (ramp.min.z + ramp.max.z) / 2,
      );
      if (alongX) mesh.rotation.z = Math.atan2(slopeY, dx);
      else mesh.rotation.x = -Math.atan2(slopeY, dz);
      mesh.userData = { type: 'ramp', id: ramp.id };
      arenaRoot.add(mesh);
    }

    const crateGeometry = trackGeometry(new THREE.BoxGeometry(1, 1, 1));
    const crateMaterial = trackMaterial(new THREE.MeshStandardMaterial({
      color: 0xb07a45, roughness: 0.72, metalness: 0.03,
    }));
    for (const crate of nextArena.crates ?? []) {
      const mesh = new THREE.Mesh(crateGeometry, crateMaterial);
      mesh.position.set(crate.pos.x, crate.pos.y + 0.5, crate.pos.z);
      mesh.userData = { type: 'crate', id: crate.id };
      arenaRoot.add(mesh);
      crateMeshes.set(crate.id, mesh);
    }

    // The arena's solid/wall statuses are reflected on the next render.
    for (const crate of nextArena.crates ?? []) {
      const mesh = crateMeshes.get(crate.id);
      if (mesh) mesh.visible = true;
    }
  }

  /** Adds a floor ring whose outer radius is exactly the blast radius. */
  function spawnBlastRing(event, state) {
    const radius = Math.max(0.01, event.radius);
    const inner = Math.max(0, radius - 0.06);
    const geometry = trackGeometry(new THREE.RingGeometry(inner, radius, 64));
    const material = trackMaterial(new THREE.MeshBasicMaterial({
      color: 0xffd27a, transparent: true, opacity: 0.9,
      side: THREE.DoubleSide, depthWrite: false,
    }));
    const mesh = new THREE.Mesh(geometry, material);
    mesh.rotation.x = -Math.PI / 2;
    const ground = arena
      ? groundHeightAt(arena, state, event.pos.x, event.pos.z, event.pos.y + 0.5) ?? 0
      : 0;
    mesh.position.set(event.pos.x, ground + 0.02, event.pos.z);
    mesh.userData = { type: 'blastRing', radius };
    ringRoot.add(mesh);
    rings.push({ mesh, ttl: RING_TTL_MS, maxTtl: RING_TTL_MS });
  }

  /** Updates ring lifetimes and removes expired rings. */
  function updateRings(dtMs) {
    for (let i = rings.length - 1; i >= 0; i--) {
      const ring = rings[i];
      ring.ttl -= dtMs;
      const fade = Math.max(0, ring.ttl / ring.maxTtl);
      ring.mesh.material.opacity = reducedMotion ? 0.85 : 0.15 + 0.75 * fade;
      if (ring.ttl <= 0) {
        ringRoot.remove(ring.mesh);
        releaseMesh(ring.mesh);
        rings.splice(i, 1);
      }
    }
  }

  /** Mirrors current crates, players, bombs and blasts into the scene graph. */
  function syncState(state) {
    if (!state) return;

    for (const crate of state.crates ?? []) {
      const mesh = crateMeshes.get(crate.id);
      if (mesh) mesh.visible = crate.alive !== false;
    }

    for (const player of state.players ?? []) {
      let visual = playerVisuals.get(player.id);
      if (!visual) {
        const color = CHARACTER_REGISTRY[player.charId]?.color ?? '#1FA6A0';
        const material = trackMaterial(new THREE.MeshStandardMaterial({
          color: new THREE.Color(color), roughness: 0.55, metalness: 0.08,
        }));
        const mesh = new THREE.Mesh(capsuleGeometry, material);
        mesh.userData = { type: 'player', id: player.id };
        entityRoot.add(mesh);
        visual = { mesh, material };
        playerVisuals.set(player.id, visual);
      }
      visual.mesh.visible = player.active === true && player.alive === true;
      visual.mesh.position.set(player.pos.x, player.pos.y + PLAYER.height / 2, player.pos.z);
      visual.mesh.rotation.y = Math.atan2(player.facing.x, player.facing.z);
    }

    const seenBombs = new Set();
    for (const bomb of state.bombs ?? []) {
      seenBombs.add(bomb.id);
      let mesh = bombMeshes.get(bomb.id);
      if (!mesh) {
        mesh = new THREE.Mesh(sphereGeometry, bombMaterial);
        mesh.userData = { type: 'bomb', id: bomb.id };
        entityRoot.add(mesh);
        bombMeshes.set(bomb.id, mesh);
      }
      const tier = Math.min(3, Math.max(1, bomb.tier));
      mesh.position.set(bomb.pos.x, bomb.pos.y, bomb.pos.z);
      mesh.scale.setScalar(BOMB.radius[tier - 1]);
    }
    for (const [id, mesh] of [...bombMeshes]) {
      if (!seenBombs.has(id)) {
        entityRoot.remove(mesh);
        bombMeshes.delete(id);
      }
    }

    const seenBlasts = new Set();
    for (const blast of state.blasts ?? []) {
      seenBlasts.add(blast.id);
      let mesh = blastMeshes.get(blast.id);
      if (!mesh) {
        mesh = new THREE.Mesh(sphereGeometry, blastMaterial);
        mesh.userData = { type: 'blast', id: blast.id };
        entityRoot.add(mesh);
        blastMeshes.set(blast.id, mesh);
      }
      mesh.position.set(blast.pos.x, blast.pos.y, blast.pos.z);
      mesh.scale.setScalar(blast.radius);
      mesh.userData.radius = blast.radius;
    }
    for (const [id, mesh] of [...blastMeshes]) {
      if (!seenBlasts.has(id)) {
        entityRoot.remove(mesh);
        blastMeshes.delete(id);
      }
    }
  }

  /**
   * Renders one frame.
   * @param {{prev:object, curr:object, alpha:number, events:object[], dtMs:number}} frame
   */
  function render(frame = {}) {
    const state = frame.curr ?? null;
    const events = Array.isArray(frame.events) ? frame.events : [];
    const dtMs = Number.isFinite(frame.dtMs) ? Math.max(0, frame.dtMs) : 0;

    for (const event of events) {
      if (event && event.type === 'blast') spawnBlastRing(event, state);
    }
    updateRings(dtMs);
    syncState(state);

    if (ensureGL()) gl.render(scene, camera);
  }

  /**
   * Resizes the drawing buffer and camera aspect.
   * @param {number} nextWidth CSS pixels.
   * @param {number} nextHeight CSS pixels.
   * @param {number} nextDpr Device pixel ratio (capped at 2).
   */
  function resize(nextWidth, nextHeight, nextDpr) {
    width = Math.max(1, Math.floor(Number.isFinite(nextWidth) ? nextWidth : 1));
    height = Math.max(1, Math.floor(Number.isFinite(nextHeight) ? nextHeight : 1));
    pixelRatio = Math.max(1, Math.min(2, Number.isFinite(nextDpr) ? nextDpr : 1));
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
    if (ensureGL()) {
      gl.setPixelRatio(pixelRatio);
      gl.setSize(width, height, false);
    }
  }

  /** @returns {number} always 1 in the graybox (no hitstop) */
  function getTimeScale() {
    return 1;
  }

  /** @returns {{geometries:number, textures:number, drawCalls:number, pooledActive:number}} */
  function getStats() {
    return {
      geometries: geometries.size,
      textures: 0,
      drawCalls: gl ? gl.info.render.calls : 0,
      pooledActive: rings.length + bombMeshes.size + blastMeshes.size,
    };
  }

  /** @param {boolean} on Disables optional motion flourishes. */
  function setReducedMotion(on) {
    reducedMotion = on === true;
  }

  /** Releases every GPU resource and empties the scene. */
  function dispose() {
    for (const geometry of geometries) geometry.dispose();
    for (const material of materials) material.dispose();
    geometries.clear();
    materials.clear();
    crateMeshes.clear();
    bombMeshes.clear();
    blastMeshes.clear();
    playerVisuals.clear();
    rings.length = 0;
    for (const group of [arenaRoot, entityRoot, ringRoot]) group.clear();
    scene.clear();
    if (gl) {
      gl.dispose();
      gl = null;
    }
    arena = null;
  }

  return {
    loadArena,
    render,
    resize,
    getTimeScale,
    getStats,
    setReducedMotion,
    dispose,
    // Read-only inspection handles for tests and debugging; not part of Renderer.
    scene,
    camera,
    cameraPitchDeg: CAMERA_PITCH_DEG,
  };
}
