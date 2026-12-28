// Version 2 character art: reads a character's skinned .glb from the asset
// cache, paints its palette mask into vertex colours, and binds each seat's
// clone to its own skeleton so seats can move independently. Dob's rigid
// canopy stays a normal mesh so its stun flip cannot turn it inside out.
import * as THREE from 'three';
import { JOINTS, PROPORTIONS } from '../../art/characters/rig.js';
import { paletteIndex } from '../../art/characters/kit.js';
import { PALETTES as PIPLA_PALETTES } from '../../art/characters/pipla.js';
import { PALETTES as MOX_PALETTES } from '../../art/characters/mox.js';
import { PALETTES as DOB_PALETTES } from '../../art/characters/dob.js';
import { PALETTES as FENN_PALETTES } from '../../art/characters/fenn.js';
import { PALETTES as GILDY_PALETTES } from '../../art/characters/gildy.js';
import { PALETTES as TUGGS_PALETTES } from '../../art/characters/tuggs.js';

const CHARACTER_ART = Object.freeze({
  pipla: Object.freeze({
    skinName: 'SK_Pipla',
    palettes: PIPLA_PALETTES,
    toneKeys: Object.freeze(['body', 'dark', 'trim']),
    rigidName: null,
  }),
  mox: Object.freeze({
    skinName: 'SK_Mox',
    palettes: MOX_PALETTES,
    toneKeys: Object.freeze(['paint', 'dark', 'steel']),
    rigidName: null,
  }),
  dob: Object.freeze({
    skinName: 'SK_Dob',
    palettes: DOB_PALETTES,
    toneKeys: Object.freeze(['main', 'cream', 'trim']),
    rigidName: 'SM_Dob_Canopy',
  }),
  fenn: Object.freeze({
    skinName: 'SK_Fenn',
    palettes: FENN_PALETTES,
    toneKeys: Object.freeze(['body', 'thread']),
    rigidName: null,
  }),
  gildy: Object.freeze({
    // Gildy palette 0 keeps V1's exact bronze ('#B08D3C') from PALETTES.
    skinName: 'SK_Gildy',
    palettes: GILDY_PALETTES,
    toneKeys: Object.freeze(['metal', 'dark']),
    rigidName: null,
  }),
  tuggs: Object.freeze({
    skinName: 'SK_Tuggs',
    palettes: TUGGS_PALETTES,
    toneKeys: Object.freeze(['body', 'trim']),
    rigidName: null,
  }),
});

/**
 * Returns the palette tones in written order for one character and palette.
 * @param {string} charId
 * @param {number} palette
 * @returns {string[]|null}
 */
export function paletteTones(charId, palette) {
  const entry = CHARACTER_ART[charId];
  if (!entry || !Array.isArray(entry.palettes)) return null;
  const tones = entry.palettes[paletteIndex(palette)] ?? entry.palettes[0];
  if (!tones) return null;
  const result = [];
  for (const key of entry.toneKeys) {
    const value = tones[key];
    if (typeof value !== 'string') return null;
    result.push(value);
  }
  return result;
}

/**
 * Finds a named node inside a scene.
 * @param {object|null} scene
 * @param {string} name
 * @returns {object|null}
 */
function findNode(scene, name) {
  if (!scene || typeof scene.traverse !== 'function') return null;
  let found = null;
  scene.traverse((node) => {
    if (found) return;
    if (node && node.name === name) found = node;
  });
  return found;
}

/**
 * Checks that a mesh geometry has a usable position attribute and colour mask.
 * @param {object|null} mesh
 * @returns {boolean}
 */
function hasMask(mesh) {
  const geometry = mesh?.geometry;
  if (!geometry || typeof geometry.getAttribute !== 'function') return false;
  const position = geometry.getAttribute('position');
  if (!position) return false;
  const mask = geometry.getAttribute('color');
  return Boolean(mask && mask.itemSize >= 3 && mask.count === position.count);
}

/**
 * Reads one character's skinned mesh and scene from the asset cache. Dob also
 * requires its rigid canopy, with a colour mask and its pivot_head parent.
 * Returns null when the asset, scene, skin, skeleton, joints, mask, material
 * or required canopy is missing.
 * @param {object|null} assets
 * @param {string} charId
 * @returns {{ charId: string, scene: object, skin: object, rigid: object|null }|null}
 */
export function readCharacter(assets, charId) {
  const entry = CHARACTER_ART[charId];
  if (!entry || !assets || typeof assets.get !== 'function') return null;
  let asset;
  try {
    asset = assets.get(charId);
  } catch (_error) {
    return null;
  }
  const scene = asset?.scene ?? null;
  if (!scene || typeof scene.traverse !== 'function') return null;
  const skin = findNode(scene, entry.skinName);
  if (!skin || skin.isSkinnedMesh !== true) return null;
  const skeleton = skin.skeleton;
  if (!skeleton || !Array.isArray(skeleton.bones) || skeleton.bones.length === 0) return null;
  const boneNames = new Set();
  for (const bone of skeleton.bones) {
    if (bone && typeof bone.name === 'string') boneNames.add(bone.name);
  }
  const nodes = new Set();
  scene.traverse((node) => {
    if (node && typeof node.name === 'string' && node.name.length > 0) nodes.add(node.name);
  });
  for (const name of Object.keys(JOINTS)) {
    if (!boneNames.has(name) || !nodes.has(name)) return null;
  }
  if (!hasMask(skin)) return null;
  if (!skin.material || Array.isArray(skin.material)) return null;
  let rigid = null;
  if (entry.rigidName !== null) {
    rigid = findNode(scene, entry.rigidName);
    if (!rigid || rigid.isMesh !== true || rigid.isSkinnedMesh === true) return null;
    if (rigid.parent?.name !== 'pivot_head') return null;
    if (!hasMask(rigid)) return null;
    if (!rigid.material || Array.isArray(rigid.material)) return null;
  }
  return { charId, scene, skin, rigid };
}

/**
 * Turns a palette tone into a THREE.Color. Missing tones read as black.
 * @param {string|THREE.Color|null|undefined} value
 * @returns {THREE.Color}
 */
function toColor(value) {
  if (value && value.isColor === true) return value;
  if (typeof value === 'string') {
    try {
      return new THREE.Color(value);
    } catch (_error) {
      return new THREE.Color(0, 0, 0);
    }
  }
  return new THREE.Color(0, 0, 0);
}

/**
 * Clones a mesh's geometry and replaces its palette mask with a three-item
 * vertex colour: r * tone1 + g * tone2 + b * white
 * + max(0, 1 - r - g - b) * tone3, per channel.
 * @param {object} mesh
 * @param {Array<string|THREE.Color>} tones in written palette order
 * @returns {THREE.BufferGeometry|null}
 */
export function paintMask(mesh, tones) {
  const source = mesh?.geometry;
  if (!source || typeof source.getAttribute !== 'function') return null;
  const mask = source.getAttribute('color');
  const position = source.getAttribute('position');
  if (!mask || mask.itemSize < 3) return null;
  if (!position || mask.count !== position.count) return null;
  if (!Array.isArray(tones) || tones.length < 2) return null;
  if (tones[0] === undefined || tones[1] === undefined) return null;
  const tone1 = toColor(tones[0]);
  const tone2 = toColor(tones[1]);
  const tone3 = toColor(tones[2]);
  const geometry = source.clone();
  const count = mask.count;
  const colors = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) {
    const r = mask.getX(i);
    const g = mask.getY(i);
    const b = mask.getZ(i);
    const rest = Math.max(0, 1 - r - g - b);
    const o = i * 3;
    colors[o] = r * tone1.r + g * tone2.r + b + rest * tone3.r;
    colors[o + 1] = r * tone1.g + g * tone2.g + b + rest * tone3.g;
    colors[o + 2] = r * tone1.b + g * tone2.b + b + rest * tone3.b;
  }
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  return geometry;
}

/**
 * Builds one seat's rig from a cloned character scene. The clone gets its own
 * skeleton bound to the cloned bones, using the source bone inverses and bind
 * matrix. For Dob the rigid canopy is wired to the cloned pivot_head and
 * included in meshes.
 * @param {{ charId: string, scene: object, skin: object, rigid?: object|null }} source
 * @param {THREE.BufferGeometry} geometry painted seat-shared geometry
 * @param {THREE.Material} material this seat's material clone
 * @param {THREE.BufferGeometry} [rigidGeometry] painted canopy geometry for Dob
 * @param {THREE.Material} [rigidMaterial] this seat's canopy material clone
 * @returns {object|null}
 */
export function createCharacterRig(source, geometry, material, rigidGeometry, rigidMaterial) {
  if (!source || !source.scene || !source.skin || !geometry || !material) return null;
  const charId = typeof source.charId === 'string' ? source.charId : null;
  const entry = CHARACTER_ART[charId];
  if (!entry) return null;
  const root = source.scene.clone(true);
  const nodes = new Map();
  root.traverse((node) => {
    if (!node || typeof node.name !== 'string' || node.name.length === 0) return;
    if (!nodes.has(node.name)) nodes.set(node.name, node);
  });
  const skin = nodes.get(source.skin.name ?? entry.skinName);
  if (!skin || skin.isSkinnedMesh !== true) return null;
  const sourceSkeleton = source.skin.skeleton;
  if (!sourceSkeleton || !Array.isArray(sourceSkeleton.bones)) return null;
  if (!Array.isArray(sourceSkeleton.boneInverses)) return null;
  const bones = [];
  for (const bone of sourceSkeleton.bones) {
    const cloned = bone ? nodes.get(bone.name) : null;
    if (!cloned) return null;
    bones.push(cloned);
  }
  if (bones.length !== sourceSkeleton.boneInverses.length) return null;
  const joints = {};
  const rest = {};
  for (const name of Object.keys(JOINTS)) {
    const bone = nodes.get(name);
    if (!bone) return null;
    bone.rotation.order = 'YXZ';
    joints[name] = bone;
    rest[name] = bone.position.toArray();
  }
  let canopy = null;
  if (entry.rigidName !== null) {
    const rigidSource = source.rigid;
    if (!rigidSource || rigidGeometry === undefined || rigidMaterial === undefined) return null;
    if (!rigidGeometry || !rigidMaterial) return null;
    canopy = nodes.get(rigidSource.name ?? entry.rigidName);
    if (!canopy || canopy.isMesh !== true || canopy.isSkinnedMesh === true) return null;
    if (canopy.parent?.name !== 'pivot_head') return null;
  }
  const skeleton = new THREE.Skeleton(bones, sourceSkeleton.boneInverses);
  skin.geometry = geometry;
  skin.material = material;
  skin.frustumCulled = false;
  skin.bind(skeleton, source.skin.bindMatrix);
  const meshes = [skin];
  if (canopy) {
    canopy.geometry = rigidGeometry;
    canopy.material = rigidMaterial;
    meshes.push(canopy);
  }
  const proportions = PROPORTIONS[charId] ?? { width: 1, height: 1 };
  return {
    model: {
      charId,
      joints: rest,
      size: { x: proportions.width, y: proportions.height, z: proportions.width },
    },
    root,
    joints,
    meshes,
    skeleton,
  };
}
