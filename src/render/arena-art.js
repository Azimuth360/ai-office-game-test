// Version 2 arena surfaces: the base floor slabs and the raised wall blocks are
// drawn with instanced .glb pieces from the latched asset cache. The cache owns
// their geometry and material, so this module only owns the two InstancedMesh
// objects and their instance buffers.
import * as THREE from 'three';
import { getTheme } from '../art/themes.js';
import { meshOf } from './assets/index.js';

/** Asset geometry cell size in metres. */
export const ART_CELL_SIZE = 2;
/** Wall asset height and step height in metres. */
export const ART_STEP_HEIGHT = 1.5;
/** Smallest cell side before a permanent floor stays on its V1 mesh. */
export const ART_MIN_CELL = 1;
/** Floor top sits 0.01 m above the V1 slab surface. */
export const ART_FLOOR_LIFT = 0.01;

/** Linear luminance weights used by the floor tone curve. */
const TONE_LUMA = Object.freeze([0.2126, 0.7152, 0.0722]);
/** Shader chunk the floor tone arithmetic is inserted after. */
const MAP_FRAGMENT = '#include <map_fragment>';
/** Fragment declarations for the floor tone uniforms. */
const TONE_UNIFORMS = [
  'uniform vec3 uFloorToneMean;',
  'uniform float uFloorToneGain;',
  'uniform float uFloorToneLow;',
  'uniform float uFloorToneHigh;',
  '',
].join('\n');
/** Fragment code applying the same floor tone arithmetic as toneFloor. */
const TONE_CODE = [
  '{',
  '  vec3 floorToneOff = diffuseColor.rgb - uFloorToneMean;',
  '  float floorToneLuma = dot(floorToneOff, vec3(0.2126, 0.7152, 0.0722));',
  '  float floorToneT = smoothstep(-0.02, 0.02, floorToneLuma);',
  '  float floorToneK = uFloorToneLow + (uFloorToneHigh - uFloorToneLow) * floorToneT;',
  '  diffuseColor.rgb = max(vec3(0.0), '
    + 'uFloorToneMean * uFloorToneGain + floorToneOff * floorToneK);',
  '}',
  '',
].join('\n');

/**
 * Per-arena floor tone settings. Arenas not listed keep the asset floor as is.
 */
export const FLOOR_TONE = Object.freeze({
  tidelock: Object.freeze({ gain: 0.98, low: 0.8, high: 0.35 }),
  wickwell: Object.freeze({ gain: 1, low: 0.55, high: 0.45 }),
});

/**
 * Smoothstep helper for the floor tone curve.
 * @param {number} edge0
 * @param {number} edge1
 * @param {number} value
 * @returns {number}
 */
function smoothstep(edge0, edge1, value) {
  const t = Math.min(1, Math.max(0, (value - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

/**
 * Tones one linear floor colour toward or away from its mean: dark pixels move
 * toward the mean when low < high, so bright highlights and deep joints stay
 * calmer while the tile still reads as the theme colour.
 * @param {number[]} rgb linear RGB
 * @param {number[]} mean linear RGB of the theme's floorA
 * @param {{ gain: number, low: number, high: number }} tone
 * @returns {number[]}
 */
export function toneFloor(rgb, mean, tone) {
  const off = [rgb[0] - mean[0], rgb[1] - mean[1], rgb[2] - mean[2]];
  const luma = off[0] * TONE_LUMA[0] + off[1] * TONE_LUMA[1] + off[2] * TONE_LUMA[2];
  const t = smoothstep(-0.02, 0.02, luma);
  const k = tone.low + (tone.high - tone.low) * t;
  return [
    Math.max(0, mean[0] * tone.gain + off[0] * k),
    Math.max(0, mean[1] * tone.gain + off[1] * k),
    Math.max(0, mean[2] * tone.gain + off[2] * k),
  ];
}

/**
 * Inserts the floor tone arithmetic after the map fragment chunk, if present.
 * @param {string} fragmentShader
 * @returns {string}
 */
function toneFragmentShader(fragmentShader) {
  if (typeof fragmentShader !== 'string' || !fragmentShader.includes(MAP_FRAGMENT)) {
    return fragmentShader;
  }
  const withCode = fragmentShader.replace(MAP_FRAGMENT, `${MAP_FRAGMENT}\n${TONE_CODE}`);
  return `${TONE_UNIFORMS}${withCode}`;
}

/**
 * Clones an asset floor material to tone its base colour after the map and
 * before the instance tint. Textures stay shared with the asset.
 * @param {object} source asset material
 * @param {number[]} mean linear RGB of the theme's floorA
 * @param {{ gain: number, low: number, high: number }} tone
 * @returns {object}
 */
function createFloorMaterial(source, mean, tone) {
  const material = source.clone();
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uFloorToneMean = {
      value: new THREE.Vector3(mean[0], mean[1], mean[2]),
    };
    shader.uniforms.uFloorToneGain = { value: tone.gain };
    shader.uniforms.uFloorToneLow = { value: tone.low };
    shader.uniforms.uFloorToneHigh = { value: tone.high };
    shader.fragmentShader = toneFragmentShader(shader.fragmentShader);
  };
  material.customProgramCacheKey = () => `arenaFloorTone:${tone.gain}:${tone.low}:${tone.high}`;
  return material;
}

/** Frozen floor and wall asset ids and mesh names for every arena with surfaces. */
export const ARENA_SURFACES = Object.freeze({
  mossgear: Object.freeze({
    floor: Object.freeze({ asset: 'mossgear.floor', mesh: 'SM_Mossgear_Floor' }),
    wall: Object.freeze({ asset: 'mossgear.wall', mesh: 'SM_Mossgear_Wall' }),
  }),
  tidelock: Object.freeze({
    floor: Object.freeze({ asset: 'tidelock.kit', mesh: 'SM_Tidelock_Floor' }),
    wall: Object.freeze({ asset: 'tidelock.kit', mesh: 'SM_Tidelock_Wall' }),
  }),
  cinderkettle: Object.freeze({
    floor: Object.freeze({ asset: 'cinderkettle.kit', mesh: 'SM_Cinderkettle_Floor' }),
    wall: Object.freeze({ asset: 'cinderkettle.kit', mesh: 'SM_Cinderkettle_Wall' }),
  }),
  nullspire: Object.freeze({
    floor: Object.freeze({ asset: 'nullspire.kit', mesh: 'SM_Nullspire_Floor' }),
    wall: Object.freeze({ asset: 'nullspire.kit', mesh: 'SM_Nullspire_Wall' }),
  }),
  wickwell: Object.freeze({
    floor: Object.freeze({ asset: 'wickwell.kit', mesh: 'SM_Wickwell_Floor' }),
    wall: Object.freeze({ asset: 'wickwell.kit', mesh: 'SM_Wickwell_Wall' }),
  }),
  clockloft: Object.freeze({
    floor: Object.freeze({ asset: 'clockloft.kit', mesh: 'SM_Clockloft_Floor' }),
    wall: Object.freeze({ asset: 'clockloft.kit', mesh: 'SM_Clockloft_Wall' }),
  }),
});

/**
 * Computes the V1 cell split for one rectangle.
 * @param {number} size
 * @returns {{ count: number, cell: number }}
 */
function cellsOf(size) {
  const count = Math.max(1, Math.ceil(size / ART_CELL_SIZE - 1e-9));
  return { count, cell: size / count };
}

/**
 * Looks up one mesh node without throwing on malformed asset caches.
 * @param {object|null} assets
 * @param {string} id
 * @param {string} name
 * @returns {object|null}
 */
function safeMeshOf(assets, id, name) {
  try {
    return meshOf(assets, id, name);
  } catch (_error) {
    return null;
  }
}

/**
 * Returns whether a permanent floor solid is a base floor drawn with the floor
 * asset: its top sits at y 0 and it is 1 m tall.
 * @param {object} solid
 * @param {number} height
 * @returns {boolean}
 */
function isBaseFloor(solid, height) {
  return Math.abs(solid.max.y) <= 1e-6 && Math.abs(height - 1) <= 1e-6;
}

/**
 * Builds the V2 surface meshes for an arena when its floor and wall assets are
 * latched. Returns null when either asset, mesh, geometry or material is
 * missing so the caller keeps that arena's whole surface on V1.
 * @param {object} arena a valid ArenaDef
 * @param {object|null} assets the latched asset cache
 * @param {object} [theme] the arena theme
 * @returns {{ skip: Set<number>, floor: THREE.InstancedMesh|null,
 *   wall: THREE.InstancedMesh|null, meshes: THREE.InstancedMesh[],
 *   dispose: () => void }|null}
 */
export function createArenaArt(arena, assets, theme = null) {
  if (!arena || typeof arena.id !== 'string') return null;
  const spec = ARENA_SURFACES[arena.id];
  if (!spec) return null;
  const floorNode = safeMeshOf(assets, spec.floor.asset, spec.floor.mesh);
  const wallNode = safeMeshOf(assets, spec.wall.asset, spec.wall.mesh);
  if (!floorNode || !floorNode.geometry || !floorNode.material) return null;
  if (!wallNode || !wallNode.geometry || !wallNode.material) return null;

  const palette = theme ?? getTheme(arena.id);
  const colorA = new THREE.Color(palette.floorA ?? '#4FAF5B');
  const colorB = new THREE.Color(palette.floorB ?? '#449C50');
  // The texture already has the colour floorA, so a tint only carries the difference to it.
  const evenTint = new THREE.Color(1, 1, 1);
  const oddTint = new THREE.Color(colorB.r / colorA.r, colorB.g / colorA.g, colorB.b / colorA.b);
  const floorInstances = [];
  const wallInstances = [];
  const skip = new Set();

  for (const solid of arena.solids ?? []) {
    if (solid.destructible || solid.kind !== 'floor') continue;
    const width = solid.max.x - solid.min.x;
    const height = solid.max.y - solid.min.y;
    const depth = solid.max.z - solid.min.z;
    if (!(width > 0 && height > 0 && depth > 0)) continue;
    const nx = cellsOf(width);
    const nz = cellsOf(depth);
    if (nx.cell < ART_MIN_CELL - 1e-9 || nz.cell < ART_MIN_CELL - 1e-9) continue;

    if (isBaseFloor(solid, height)) {
      const y = solid.max.y - 0.1 + ART_FLOOR_LIFT;
      for (let iz = 0; iz < nz.count; iz += 1) {
        for (let ix = 0; ix < nx.count; ix += 1) {
          floorInstances.push({
            x: solid.min.x + ix * nx.cell,
            y,
            z: solid.min.z + iz * nz.cell,
            sx: nx.cell / ART_CELL_SIZE,
            sz: nz.cell / ART_CELL_SIZE,
            odd: (ix + iz) % 2 === 1,
          });
        }
      }
      continue;
    }

    const steps = Math.round(height / ART_STEP_HEIGHT);
    if (steps < 1 || Math.abs(steps * ART_STEP_HEIGHT - height) > 1e-6) continue;
    skip.add(solid.id);
    for (let step = 0; step < steps; step += 1) {
      const y = solid.min.y + step * ART_STEP_HEIGHT;
      for (let iz = 0; iz < nz.count; iz += 1) {
        for (let ix = 0; ix < nx.count; ix += 1) {
          wallInstances.push({
            x: solid.min.x + ix * nx.cell,
            y,
            z: solid.min.z + iz * nz.cell,
            sx: nx.cell / ART_CELL_SIZE,
            sz: nz.cell / ART_CELL_SIZE,
          });
        }
      }
    }
  }

  const id = arena.id;
  const floorName = `${id}Floor`;
  const wallName = `${id}Wall`;
  const dummy = new THREE.Object3D();
  const tone = FLOOR_TONE[id] ?? null;
  const mean = [colorA.r, colorA.g, colorA.b];
  let floorMaterial = null;
  let floor = null;
  if (floorInstances.length > 0) {
    if (tone && typeof floorNode.material.clone === 'function') {
      floorMaterial = createFloorMaterial(floorNode.material, mean, tone);
    }
    floor = new THREE.InstancedMesh(
      floorNode.geometry, floorMaterial ?? floorNode.material, floorInstances.length,
    );
    floor.name = floorName;
    floor.count = floorInstances.length;
    floor.receiveShadow = true;
    floor.castShadow = false;
    floor.userData = {
      type: 'arenaArt', layer: 'arena', part: floorName, asset: spec.floor.asset,
      cells: floorInstances.length, lift: ART_FLOOR_LIFT,
    };
    for (let i = 0; i < floorInstances.length; i += 1) {
      const instance = floorInstances[i];
      dummy.position.set(instance.x, instance.y, instance.z);
      dummy.rotation.set(0, 0, 0);
      dummy.scale.set(instance.sx, 1, instance.sz);
      dummy.updateMatrix();
      floor.setMatrixAt(i, dummy.matrix);
      floor.setColorAt(i, instance.odd ? oddTint : evenTint);
    }
    floor.instanceMatrix.needsUpdate = true;
    if (floor.instanceColor) floor.instanceColor.needsUpdate = true;
  }

  let wall = null;
  if (wallInstances.length > 0) {
    wall = new THREE.InstancedMesh(
      wallNode.geometry, wallNode.material, wallInstances.length,
    );
    wall.name = wallName;
    wall.count = wallInstances.length;
    wall.receiveShadow = true;
    wall.castShadow = true;
    wall.userData = {
      type: 'arenaArt', layer: 'arena', part: wallName, asset: spec.wall.asset,
      cells: wallInstances.length, stepHeight: ART_STEP_HEIGHT,
    };
    for (let i = 0; i < wallInstances.length; i += 1) {
      const instance = wallInstances[i];
      dummy.position.set(instance.x, instance.y, instance.z);
      dummy.rotation.set(0, 0, 0);
      dummy.scale.set(instance.sx, 1, instance.sz);
      dummy.updateMatrix();
      wall.setMatrixAt(i, dummy.matrix);
    }
    wall.instanceMatrix.needsUpdate = true;
  }

  const meshes = [floor, wall].filter(Boolean);
  let disposed = false;
  return {
    skip,
    floor,
    wall,
    meshes,
    dispose() {
      if (disposed) return;
      disposed = true;
      for (const mesh of meshes) {
        if (mesh.parent) mesh.parent.remove(mesh);
        if (typeof mesh.dispose === 'function') mesh.dispose();
      }
      if (floorMaterial) floorMaterial.dispose();
    },
  };
}
