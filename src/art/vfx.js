// Pooled blast effects: smoke puffs, embers, scorch marks and chain tethers.
// Every instance, geometry and material is allocated once when the pools are
// built. Spawning a blast only writes numbers into existing records, so 200
// blast events in one frame create no three.js objects at all.
import * as THREE from 'three';

/** Fixed pool sizes. New effects overwrite the oldest record in their pool. */
export const VFX_POOLS = Object.freeze({
  smoke: 64, embers: 128, scorch: 32, tethers: 32, chains: 32,
});

/** Render orders used by the blast view. Scorches sit under the floor rings. */
export const VFX_RENDER_ORDER = Object.freeze({
  scorch: 1, ring: 2, tether: 3, smoke: 4, ember: 5, plasma: 6,
});

const SMOKE_LIFE_MS = 1000;
const EMBER_LIFE_MS = 720;
const SCORCH_LIFE_MS = 2600;
const TETHER_LIFE_MS = 420;
const SCORCH_ALPHA = 0.44;
const SMOKE_COUNTS = [2, 3, 5, 7];
const EMBER_COUNTS = [2, 3, 6, 10];
const SCORCH_SCALE = [0.68, 0.72, 0.76, 0.8];
const clamp01 = (v) => Math.min(1, Math.max(0, v));

const SMOKE_WARM = new THREE.Color('#FFE8C8');
const SMOKE_COLD = new THREE.Color('#5E5468');
const EMBER_HOT = new THREE.Color('#FFE169');
const EMBER_COOL = new THREE.Color('#FF6B2B');
const TETHER_COLORS = [new THREE.Color('#FFE169'), new THREE.Color('#FF4D8D'), new THREE.Color('#4DF3FF')];

/** Small deterministic 0..1 hash; avoids Math.random so frames are repeatable. */
function hash01(a, b, c = 0) {
  let h = Math.imul(a | 0, 0x9e3779b1) ^ Math.imul((b | 0) + 0x85ebca6b, 0x85ebca77)
    ^ Math.imul((c | 0) + 0xc2b2ae3d, 0x27d4eb2f);
  h ^= h >>> 15;
  h = Math.imul(h, 0x2c1b3c6d);
  h ^= h >>> 12;
  h = Math.imul(h, 0x297a2d39);
  h ^= h >>> 15;
  return (h >>> 0) / 4294967296;
}

function sizeIndexOf(blast) {
  if (blast.variant === 'mini') return 0;
  const tier = Number.isFinite(blast.tier) ? Math.floor(blast.tier) : 1;
  return Math.min(3, Math.max(1, tier));
}

/** Highest floor under (x, z) that is at or below roughly the blast height. */
function floorUnder(floors, x, z, y) {
  if (!Array.isArray(floors)) return null;
  let best = null;
  for (let i = 0; i < floors.length; i++) {
    const f = floors[i];
    if (x < f.minX || x > f.maxX || z < f.minZ || z > f.maxZ) continue;
    const h = f.y0 + f.slopeX * x + f.slopeZ * z;
    if (h > y + 0.35) continue;
    if (best === null || h > best) best = h;
  }
  return best;
}

/**
 * Builds the fixed VFX pools. `tracker` (or `res`) is the render resource
 * tracker; every geometry and material is registered with it if supplied.
 * @param {{ tracker?: object|null, res?: object|null, reducedMotion?: boolean }} [options]
 */
export function createVfx({ tracker = null, res = null, reducedMotion = false } = {}) {
  const resources = res ?? tracker;
  const root = new THREE.Group();
  root.name = 'blastVfx';
  root.userData = { view: 'vfx' };
  let reduced = reducedMotion === true;
  let disposed = false;
  let frameMs = 0;

  const geometries = [];
  const materials = [];
  function ownGeometry(geometry) {
    geometries.push(geometry);
    resources?.addGeometry?.(geometry);
    return geometry;
  }
  function ownMaterial(material) {
    materials.push(material);
    resources?.addMaterial?.(material);
    return material;
  }

  // Reused scratch objects: nothing below allocates per frame.
  const dummy = new THREE.Object3D();
  const tempColor = new THREE.Color();
  const white = new THREE.Color('#FFFFFF');
  const upAxis = new THREE.Vector3(0, 1, 0);
  const flightDir = new THREE.Vector3();
  const flightQuat = new THREE.Quaternion();
  let soft = false;
  let softBuilt = false;
  let softSmokeMaterial = null;
  let softScorchGeometry = null;
  const smokeGeometry = ownGeometry(new THREE.IcosahedronGeometry(1, 1));
  const smokeMaterial = ownMaterial(new THREE.MeshBasicMaterial({
    color: '#FFFFFF', transparent: true, opacity: 0.5, depthWrite: false, fog: false,
  }));
  const smokeMesh = new THREE.InstancedMesh(smokeGeometry, smokeMaterial, VFX_POOLS.smoke);
  smokeMesh.name = 'vfx:smoke';
  smokeMesh.renderOrder = VFX_RENDER_ORDER.smoke;
  smokeMesh.frustumCulled = false;
  smokeMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  smokeMesh.setColorAt(0, white);
  smokeMesh.instanceColor.setUsage(THREE.DynamicDrawUsage);
  smokeMesh.count = 0;
  smokeMesh.visible = false;
  smokeMesh.userData = { type: 'vfx', kind: 'smoke' };
  root.add(smokeMesh);

  const emberGeometry = ownGeometry(new THREE.OctahedronGeometry(1, 0));
  const emberMaterial = ownMaterial(new THREE.MeshBasicMaterial({
    color: '#FFFFFF', transparent: true, opacity: 0.95, depthWrite: false, fog: false,
  }));
  const emberMesh = new THREE.InstancedMesh(emberGeometry, emberMaterial, VFX_POOLS.embers);
  emberMesh.name = 'vfx:embers';
  emberMesh.renderOrder = VFX_RENDER_ORDER.ember;
  emberMesh.frustumCulled = false;
  emberMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  emberMesh.setColorAt(0, white);
  emberMesh.instanceColor.setUsage(THREE.DynamicDrawUsage);
  emberMesh.count = 0;
  emberMesh.visible = false;
  emberMesh.userData = { type: 'vfx', kind: 'embers' };
  root.add(emberMesh);

  // Scorches are individual flat discs so each one can fade its own opacity.
  const scorchGeometry = ownGeometry(new THREE.CircleGeometry(1, 24));
  scorchGeometry.rotateX(-Math.PI / 2);
  scorchGeometry.computeBoundingBox();
  scorchGeometry.computeBoundingSphere();
  const scorchGroup = new THREE.Group();
  scorchGroup.name = 'vfx:scorches';
  scorchGroup.userData = { type: 'vfx', kind: 'scorches' };
  root.add(scorchGroup);
  const scorchSlots = [];
  for (let i = 0; i < VFX_POOLS.scorch; i++) {
    const material = ownMaterial(new THREE.MeshBasicMaterial({
      color: '#171017', transparent: true, opacity: 0, depthWrite: false, fog: false,
      polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
    }));
    material.name = `vfx:scorch:${i}`;
    const mesh = new THREE.Mesh(scorchGeometry, material);
    mesh.name = `vfx:scorch:${i}`;
    mesh.renderOrder = VFX_RENDER_ORDER.scorch;
    mesh.visible = false;
    mesh.userData = { type: 'vfx', kind: 'scorch', active: false, radius: 0, floorY: 0, blastId: null };
    scorchGroup.add(mesh);
    scorchSlots.push({
      mesh, material, v1Material: material, softMaterial: null,
      active: false, ageMs: 0, lifeMs: SCORCH_LIFE_MS,
      x: 0, y: 0, z: 0, radius: 0, blastId: null,
    });
  }

  // One line mesh draws every chain tether as two vertices per active link.
  const tetherGeometry = ownGeometry(new THREE.BufferGeometry());
  const tetherPositions = new Float32Array(VFX_POOLS.tethers * 2 * 3);
  const tetherColors = new Float32Array(VFX_POOLS.tethers * 2 * 3);
  const tetherPositionAttribute = new THREE.BufferAttribute(tetherPositions, 3);
  const tetherColorAttribute = new THREE.BufferAttribute(tetherColors, 3);
  tetherPositionAttribute.setUsage(THREE.DynamicDrawUsage);
  tetherColorAttribute.setUsage(THREE.DynamicDrawUsage);
  tetherGeometry.setAttribute('position', tetherPositionAttribute);
  tetherGeometry.setAttribute('color', tetherColorAttribute);
  tetherGeometry.setDrawRange(0, 0);
  const tetherMaterial = ownMaterial(new THREE.LineBasicMaterial({
    vertexColors: true, transparent: true, opacity: 0.9, depthWrite: false, fog: false,
  }));
  const tetherLine = new THREE.LineSegments(tetherGeometry, tetherMaterial);
  tetherLine.name = 'vfx:tethers';
  tetherLine.renderOrder = VFX_RENDER_ORDER.tether;
  tetherLine.frustumCulled = false;
  tetherLine.visible = false;
  tetherLine.userData = { type: 'vfx', kind: 'tethers' };
  root.add(tetherLine);

  // Fixed records for every pool.
  const makeSmoke = () => ({
    active: false, ageMs: 0, lifeMs: SMOKE_LIFE_MS, x: 0, y: 0, z: 0,
    vx: 0, vy: 0, vz: 0, size: 0.1, seed: 0, cx: 0, cz: 0, radius: 0,
  });
  const makeEmber = () => ({
    active: false, ageMs: 0, lifeMs: EMBER_LIFE_MS, x: 0, y: 0, z: 0,
    vx: 0, vy: 0, vz: 0, size: 0.05, seed: 0,
  });
  const smoke = [];
  for (let i = 0; i < VFX_POOLS.smoke; i++) smoke.push(makeSmoke());
  const embers = [];
  for (let i = 0; i < VFX_POOLS.embers; i++) embers.push(makeEmber());
  const tethers = [];
  for (let i = 0; i < VFX_POOLS.tethers; i++) {
    tethers.push({ active: false, ageMs: 0, lifeMs: TETHER_LIFE_MS, ax: 0, ay: 0, az: 0, bx: 0, by: 0, bz: 0, color: 0 });
  }
  const chainTracks = [];
  for (let i = 0; i < VFX_POOLS.chains; i++) {
    chainTracks.push({ valid: false, chainId: -1, chainIndex: 0, x: 0, y: 0, z: 0 });
  }
  let smokeCursor = 0;
  let emberCursor = 0;
  let scorchCursor = 0;
  let tetherCursor = 0;
  let chainCursor = 0;
  const activeCounts = { smoke: 0, embers: 0, scorch: 0, tethers: 0 };

  function spawnSmoke(blast, size, seed) {
    const count = SMOKE_COUNTS[size];
    const R = Number.isFinite(blast.radius) ? Math.max(0.01, blast.radius) : 0.5;
    for (let i = 0; i < count; i++) {
      const key = seed * 31 + i * 7 + 3;
      const slot = smoke[smokeCursor];
      smokeCursor = (smokeCursor + 1) % VFX_POOLS.smoke;
      const angle = hash01(key, 1, size) * Math.PI * 2;
      const radial = R * (0.12 + 0.2 * hash01(key, 2, size));
      const up = R * (0.18 + 0.34 * hash01(key, 3, size));
      slot.active = true;
      slot.ageMs = 0;
      slot.lifeMs = SMOKE_LIFE_MS * (0.8 + 0.35 * hash01(key, 4, size));
      slot.x = blast.x + Math.cos(angle) * R * 0.18;
      slot.y = blast.y + R * (0.12 + 0.15 * hash01(key, 5, size));
      slot.z = blast.z + Math.sin(angle) * R * 0.18;
      slot.vx = Math.cos(angle) * radial * 1.4;
      slot.vy = up * 1.2;
      slot.vz = Math.sin(angle) * radial * 1.4;
      slot.size = R * (0.2 + 0.12 * hash01(key, 6, size)) * (size === 0 ? 0.8 : 1);
      slot.seed = hash01(key, 7, size);
      slot.cx = blast.x;
      slot.cz = blast.z;
      slot.radius = R;
    }
  }

  function spawnEmbers(blast, size, seed) {
    const count = EMBER_COUNTS[size];
    const R = Number.isFinite(blast.radius) ? Math.max(0.01, blast.radius) : 0.5;
    for (let i = 0; i < count; i++) {
      const key = seed * 53 + i * 11 + 5;
      const slot = embers[emberCursor];
      emberCursor = (emberCursor + 1) % VFX_POOLS.embers;
      const angle = hash01(key, 1, size) * Math.PI * 2;
      const radial = R * (0.35 + 0.55 * hash01(key, 2, size));
      const up = R * (0.45 + 0.7 * hash01(key, 3, size));
      slot.active = true;
      slot.ageMs = 0;
      slot.lifeMs = EMBER_LIFE_MS * (0.75 + 0.5 * hash01(key, 4, size));
      slot.x = blast.x;
      slot.y = blast.y + R * 0.1;
      slot.z = blast.z;
      slot.vx = Math.cos(angle) * radial;
      slot.vy = up;
      slot.vz = Math.sin(angle) * radial;
      slot.size = Math.max(0.045, R * (0.035 + 0.03 * hash01(key, 5, size)));
      slot.seed = hash01(key, 6, size);
    }
  }

  function spawnScorch(blast, size, floors) {
    const x = Number.isFinite(blast.x) ? blast.x : 0;
    const y = Number.isFinite(blast.y) ? blast.y : 0;
    const z = Number.isFinite(blast.z) ? blast.z : 0;
    let floor = floorUnder(floors, x, z, y);
    if (floor === null) {
      if (Array.isArray(floors)) return; // over a void: no scorch
      floor = Number.isFinite(blast.floorY) ? blast.floorY : y;
    }
    const R = Number.isFinite(blast.radius) ? Math.max(0.01, blast.radius) : 0.5;
    const slot = scorchSlots[scorchCursor];
    scorchCursor = (scorchCursor + 1) % VFX_POOLS.scorch;
    slot.active = true;
    slot.ageMs = 0;
    slot.lifeMs = SCORCH_LIFE_MS;
    slot.x = x;
    slot.y = floor + 0.012;
    slot.z = z;
    slot.radius = R * SCORCH_SCALE[size];
    slot.blastId = blast.blastId ?? null;
  }

  function spawnTether(blast, chainId, chainIndex) {
    if (!Number.isFinite(chainId) || !Number.isFinite(chainIndex)) return;
    let track = null;
    for (let i = 0; i < chainTracks.length; i++) {
      const candidate = chainTracks[i];
      if (candidate.valid && candidate.chainId === chainId) { track = candidate; break; }
    }
    const x = Number.isFinite(blast.x) ? blast.x : 0;
    const y = Number.isFinite(blast.y) ? blast.y : 0;
    const z = Number.isFinite(blast.z) ? blast.z : 0;
    if (!track) {
      track = chainTracks[chainCursor];
      chainCursor = (chainCursor + 1) % VFX_POOLS.chains;
      track.valid = true;
      track.chainId = chainId;
      track.chainIndex = chainIndex;
      track.x = x; track.y = y; track.z = z;
      return;
    }
    // Chain ids restart every round without a load(). Link 1 always begins a
    // fresh chain, and a lower index means the old higher-index track belongs
    // to a previous round; restart there without connecting the two rounds.
    if (chainIndex === 1 || chainIndex < track.chainIndex) {
      track.chainId = chainId;
      track.chainIndex = chainIndex;
      track.x = x; track.y = y; track.z = z;
      return;
    }
    if (chainIndex > track.chainIndex) {
      const slot = tethers[tetherCursor];
      tetherCursor = (tetherCursor + 1) % VFX_POOLS.tethers;
      slot.active = true;
      slot.ageMs = 0;
      slot.lifeMs = TETHER_LIFE_MS;
      slot.ax = track.x; slot.ay = track.y; slot.az = track.z;
      slot.bx = x; slot.by = y; slot.bz = z;
      slot.color = chainIndex >= 5 ? 2 : chainIndex >= 3 ? 1 : 0;
      track.chainIndex = chainIndex;
      track.x = x; track.y = y; track.z = z;
    } else if (chainIndex === track.chainIndex) {
      track.x = x; track.y = y; track.z = z;
    }
  }

  /** Builds the soft-look materials and scorch geometry once, on the first V2 arena. */
  function buildSoftAssets() {
    if (softBuilt) return;
    softBuilt = true;
    softSmokeMaterial = ownMaterial(new THREE.MeshBasicMaterial({
      color: '#FFFFFF', transparent: true, opacity: 0.62, depthWrite: false, fog: false,
    }));
    softSmokeMaterial.name = 'vfx:smoke:soft';
    softSmokeMaterial.onBeforeCompile = (shader) => {
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>',
          '#include <common>\nvarying float vFrUp;\nvarying float vFrFacing;')
        .replace('#include <project_vertex>',
          '#include <project_vertex>\n\tvec3 frWorld = normalize(mat3(instanceMatrix) * position);\n\tvFrUp = frWorld.y;\n\tvFrFacing = abs(dot(normalize(normalMatrix * frWorld), normalize(-mvPosition.xyz)));');
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>',
          '#include <common>\nvarying float vFrUp;\nvarying float vFrFacing;')
        .replace('#include <color_fragment>',
          '#include <color_fragment>\n\tdiffuseColor.rgb *= 0.86 + 0.14 * vFrUp;\n\tdiffuseColor.a *= smoothstep(0.05, 0.85, vFrFacing);');
    };
    softSmokeMaterial.customProgramCacheKey = () => 'fr-vfx-soft-smoke';

    const geometry = new THREE.RingGeometry(0, 1, 24, 5);
    geometry.rotateX(-Math.PI / 2);
    const position = geometry.getAttribute('position');
    const colors = new Float32Array(position.count * 4);
    for (let i = 0; i < position.count; i++) {
      const t = clamp01(Math.hypot(position.getX(i), position.getZ(i)));
      const at = i * 4;
      colors[at] = 1;
      colors[at + 1] = 1;
      colors[at + 2] = 1;
      colors[at + 3] = 1 - t * t * t;
    }
    const colorAttribute = new THREE.BufferAttribute(colors, 4);
    colorAttribute.needsUpdate = true;
    geometry.setAttribute('color', colorAttribute);
    geometry.computeBoundingBox();
    geometry.computeBoundingSphere();
    softScorchGeometry = ownGeometry(geometry);
    for (let i = 0; i < scorchSlots.length; i++) {
      const material = ownMaterial(new THREE.MeshBasicMaterial({
        color: '#171017', transparent: true, opacity: 0, depthWrite: false, fog: false,
        polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2, vertexColors: true,
      }));
      material.name = `vfx:scorch:soft:${i}`;
      scorchSlots[i].softMaterial = material;
    }
  }

  /** Points the shared meshes at the soft or V1 materials and geometry. */
  function applyLook() {
    smokeMesh.material = soft ? softSmokeMaterial : smokeMaterial;
    for (let i = 0; i < scorchSlots.length; i++) {
      const slot = scorchSlots[i];
      slot.mesh.geometry = soft ? softScorchGeometry : scorchGeometry;
      slot.material = soft ? slot.softMaterial : slot.v1Material;
      // sync() fades slot.material, so the mesh must draw that same material.
      slot.mesh.material = slot.material;
    }
  }

  /**
   * Turns the V2 soft look on or off. The soft parts are built on the first
   * true call and kept until dispose; V1 never builds them.
   * @param {boolean} on
   */
  function setSoft(on) {
    if (disposed) return;
    const want = on === true;
    if (want && !softBuilt) buildSoftAssets();
    soft = want && softBuilt;
    applyLook();
  }

  /**
   * Spawns the effects for one blast event. `blast` is read, never kept or
   * modified. `floors` is the cached ring-floor list for scorch placement.
   * @param {object} blast
   * @param {{minX:number,minZ:number,maxX:number,maxZ:number,y0:number,slopeX:number,slopeZ:number}[]|null} floors
   */
  function spawnBlast(blast, floors = null) {
    if (disposed || !blast) return;
    const size = sizeIndexOf(blast);
    const seed = Number.isFinite(blast.blastId) ? blast.blastId | 0 : 0;
    spawnSmoke(blast, size, seed);
    spawnEmbers(blast, size, seed);
    spawnScorch(blast, size, floors);
    spawnTether(blast, blast.chainId, blast.chainIndex);
  }

  /** Advances every active effect by real dtMs and uploads the new instance state. */
  function update(dtMs) {
    if (disposed) return;
    const dt = Number.isFinite(dtMs) ? Math.max(0, dtMs) : 0;
    frameMs += dt;
    for (let i = 0; i < smoke.length; i++) {
      const slot = smoke[i];
      if (!slot.active) continue;
      slot.ageMs += dt;
      if (slot.ageMs >= slot.lifeMs) slot.active = false;
    }
    for (let i = 0; i < embers.length; i++) {
      const slot = embers[i];
      if (!slot.active) continue;
      slot.ageMs += dt;
      if (slot.ageMs >= slot.lifeMs) slot.active = false;
    }
    for (let i = 0; i < scorchSlots.length; i++) {
      const slot = scorchSlots[i];
      if (!slot.active) continue;
      slot.ageMs += dt;
      if (slot.ageMs >= slot.lifeMs) slot.active = false;
    }
    for (let i = 0; i < tethers.length; i++) {
      const slot = tethers[i];
      if (!slot.active) continue;
      slot.ageMs += dt;
      if (slot.ageMs >= slot.lifeMs) slot.active = false;
    }
    sync();
  }

  /** Writes the current records into the fixed meshes. Never allocates. */
  function sync() {
    if (disposed) return;
    let smokeCount = 0;
    for (let i = 0; i < smoke.length; i++) {
      const slot = smoke[i];
      if (!slot.active) continue;
      const p = clamp01(slot.ageMs / slot.lifeMs);
      const seconds = slot.ageMs / 1000;
      const grow = (0.4 + 1.2 * p) * Math.min(1, (1 - p) * 4);
      const drawnSize = Math.max(0.0001, slot.size * grow);
      let px = slot.x + slot.vx * seconds;
      const py = slot.y + slot.vy * seconds;
      let pz = slot.z + slot.vz * seconds;
      if (soft) {
        const dx = px - slot.cx;
        const dz = pz - slot.cz;
        const dist = Math.hypot(dx, dz);
        if (dist + drawnSize > slot.radius) {
          const maxDist = Math.max(0, slot.radius - drawnSize);
          const k = dist > 0 ? maxDist / dist : 0;
          px = slot.cx + dx * k;
          pz = slot.cz + dz * k;
        }
      }
      dummy.position.set(px, py, pz);
      if (soft && reduced) dummy.rotation.set(0, 0, 0);
      else dummy.rotation.set(slot.seed * 3.1 + seconds * 0.8, slot.seed * 5.3, slot.seed * 1.7);
      dummy.scale.setScalar(drawnSize);
      dummy.updateMatrix();
      smokeMesh.setMatrixAt(smokeCount, dummy.matrix);
      tempColor.lerpColors(SMOKE_WARM, SMOKE_COLD, p);
      smokeMesh.setColorAt(smokeCount, tempColor);
      smokeCount += 1;
    }
    smokeMesh.count = smokeCount;
    smokeMesh.visible = smokeCount > 0;
    if (smokeCount > 0) {
      smokeMesh.instanceMatrix.needsUpdate = true;
      smokeMesh.instanceColor.needsUpdate = true;
    }

    let emberCount = 0;
    for (let i = 0; i < embers.length; i++) {
      const slot = embers[i];
      if (!slot.active) continue;
      const p = clamp01(slot.ageMs / slot.lifeMs);
      const seconds = slot.ageMs / 1000;
      const lift = slot.vy * seconds - 2.4 * seconds * seconds;
      dummy.position.set(
        slot.x + slot.vx * seconds,
        slot.y + lift,
        slot.z + slot.vz * seconds,
      );
      const shrink = Math.max(0.0001, slot.size * (1 - p));
      if (soft && !reduced) {
        flightDir.set(slot.vx, slot.vy - 4.8 * seconds, slot.vz);
        if (flightDir.lengthSq() > 0) {
          flightDir.normalize();
          flightQuat.setFromUnitVectors(upAxis, flightDir);
          dummy.quaternion.copy(flightQuat);
        } else {
          dummy.quaternion.identity();
        }
        dummy.scale.set(shrink * 0.7, shrink * 2.6, shrink * 0.7);
      } else {
        dummy.rotation.set(seconds * 4, slot.seed * 6, seconds * 2.5);
        dummy.scale.setScalar(shrink);
      }
      dummy.updateMatrix();
      emberMesh.setMatrixAt(emberCount, dummy.matrix);
      tempColor.lerpColors(EMBER_HOT, EMBER_COOL, p);
      emberMesh.setColorAt(emberCount, tempColor);
      emberCount += 1;
    }
    emberMesh.count = emberCount;
    emberMesh.visible = emberCount > 0;
    if (emberCount > 0) {
      emberMesh.instanceMatrix.needsUpdate = true;
      emberMesh.instanceColor.needsUpdate = true;
    }

    let scorchCount = 0;
    for (let i = 0; i < scorchSlots.length; i++) {
      const slot = scorchSlots[i];
      if (!slot.active) {
        if (slot.mesh.visible) slot.mesh.visible = false;
        continue;
      }
      const p = clamp01(slot.ageMs / slot.lifeMs);
      slot.mesh.position.set(slot.x, slot.y, slot.z);
      slot.mesh.scale.set(slot.radius, 1, slot.radius);
      slot.material.opacity = SCORCH_ALPHA * (1 - p) * (1 - p * 0.3);
      slot.mesh.visible = true;
      const data = slot.mesh.userData;
      data.active = true;
      data.radius = slot.radius;
      data.floorY = slot.y;
      data.blastId = slot.blastId;
      data.ageMs = slot.ageMs;
      data.opacity = slot.material.opacity;
      scorchCount += 1;
    }

    let tetherCount = 0;
    for (let i = 0; i < tethers.length; i++) {
      const slot = tethers[i];
      if (!slot.active) continue;
      const at = tetherCount * 6;
      tetherPositions[at] = slot.ax;
      tetherPositions[at + 1] = slot.ay;
      tetherPositions[at + 2] = slot.az;
      tetherPositions[at + 3] = slot.bx;
      tetherPositions[at + 4] = slot.by;
      tetherPositions[at + 5] = slot.bz;
      const color = TETHER_COLORS[slot.color] ?? TETHER_COLORS[0];
      tetherColors[at] = color.r;
      tetherColors[at + 1] = color.g;
      tetherColors[at + 2] = color.b;
      tetherColors[at + 3] = color.r;
      tetherColors[at + 4] = color.g;
      tetherColors[at + 5] = color.b;
      tetherCount += 1;
    }
    tetherGeometry.setDrawRange(0, tetherCount * 2);
    tetherLine.visible = tetherCount > 0;
    if (tetherCount > 0) {
      tetherPositionAttribute.needsUpdate = true;
      tetherColorAttribute.needsUpdate = true;
    }

    activeCounts.smoke = smokeCount;
    activeCounts.embers = emberCount;
    activeCounts.scorch = scorchCount;
    activeCounts.tethers = tetherCount;
  }

  /** Ends every effect without releasing the pools. */
  function reset() {
    if (disposed) return;
    for (const slot of smoke) { slot.active = false; slot.ageMs = 0; }
    for (const slot of embers) { slot.active = false; slot.ageMs = 0; }
    for (const slot of scorchSlots) {
      slot.active = false;
      slot.ageMs = 0;
      slot.mesh.visible = false;
      slot.v1Material.opacity = 0;
      if (slot.softMaterial) slot.softMaterial.opacity = 0;
      slot.material.opacity = 0;
      const data = slot.mesh.userData;
      data.active = false;
      data.radius = 0;
      data.floorY = 0;
      data.blastId = null;
      data.ageMs = 0;
      data.opacity = 0;
    }
    for (const slot of tethers) { slot.active = false; slot.ageMs = 0; }
    for (const track of chainTracks) { track.valid = false; track.chainId = -1; track.chainIndex = 0; }
    smokeCursor = 0;
    emberCursor = 0;
    scorchCursor = 0;
    tetherCursor = 0;
    chainCursor = 0;
    smokeMesh.count = 0;
    smokeMesh.visible = false;
    emberMesh.count = 0;
    emberMesh.visible = false;
    tetherGeometry.setDrawRange(0, 0);
    tetherLine.visible = false;
    activeCounts.smoke = 0;
    activeCounts.embers = 0;
    activeCounts.scorch = 0;
    activeCounts.tethers = 0;
  }

  function setReducedMotion(on) {
    reduced = on === true;
  }

  function counts() {
    return {
      smoke: activeCounts.smoke,
      embers: activeCounts.embers,
      scorch: activeCounts.scorch,
      tethers: activeCounts.tethers,
    };
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    reset();
    if (root.parent) root.parent.remove(root);
    root.clear();
    for (const geometry of geometries) {
      if (resources?.releaseGeometry) resources.releaseGeometry(geometry);
      else geometry.dispose();
    }
    for (const material of materials) {
      if (resources?.releaseMaterial) resources.releaseMaterial(material);
      else material.dispose();
    }
    geometries.length = 0;
    materials.length = 0;
    softSmokeMaterial = null;
    softScorchGeometry = null;
    scorchSlots.length = 0;
    smoke.length = 0;
    embers.length = 0;
    tethers.length = 0;
    chainTracks.length = 0;
  }

  return {
    root, spawnBlast, update, sync, reset, setReducedMotion, setSoft, counts, dispose,
    get frameMs() { return frameMs; },
    smokeMesh, emberMesh, scorchGroup, tetherLine,
  };
}

export const createVfxPools = createVfx;
export const createBlastVfx = createVfx;
