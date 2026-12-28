// Version 2 Tuggs art: reads the skinned .glb from the asset cache, paints its
// palette mask into vertex colours, and binds each seat's clone to its own
// skeleton so seats can move independently.
import * as THREE from 'three';
import { JOINTS } from '../../art/characters/rig.js';
import { PALETTES } from '../../art/characters/tuggs.js';

const ASSET_ID = 'tuggs';
const SKIN_NAME = 'SK_Tuggs';

/**
 * Finds the Tuggs skinned mesh inside a scene.
 * @param {object|null} scene
 * @returns {object|null}
 */
function findSkin(scene) {
  if (!scene || typeof scene.traverse !== 'function') return null;
  let skin = null;
  scene.traverse((node) => {
    if (skin) return;
    if (node && node.isSkinnedMesh === true && node.name === SKIN_NAME) skin = node;
  });
  return skin;
}

/**
 * Reads Tuggs' skinned mesh and scene from the asset cache. Returns null when
 * the asset, scene, skin, skeleton, joints, colour mask or material is missing.
 * @param {object|null} assets
 * @returns {{ scene: object, skin: object }|null}
 */
export function readTuggs(assets) {
  if (!assets || typeof assets.get !== 'function') return null;
  const asset = assets.get(ASSET_ID);
  const scene = asset?.scene ?? null;
  if (!scene || typeof scene.traverse !== 'function') return null;
  const skin = findSkin(scene);
  if (!skin) return null;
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
  const geometry = skin.geometry;
  if (!geometry || typeof geometry.getAttribute !== 'function') return null;
  if (!geometry.getAttribute('position')) return null;
  const mask = geometry.getAttribute('color');
  if (!mask || mask.itemSize < 3 || mask.count !== geometry.getAttribute('position').count) return null;
  if (!skin.material || Array.isArray(skin.material)) return null;
  return { scene, skin };
}

/**
 * Clones Tuggs' geometry and replaces its palette mask with vertex colours:
 * r * body + g * trim + b * white, per channel.
 * @param {object} skin
 * @param {number} palette
 * @returns {THREE.BufferGeometry|null}
 */
export function paintedGeometry(skin, palette) {
  const source = skin?.geometry;
  if (!source || typeof source.getAttribute !== 'function') return null;
  const mask = source.getAttribute('color');
  const position = source.getAttribute('position');
  if (!mask || mask.itemSize < 3) return null;
  if (!position || mask.count !== position.count) return null;
  const tone = PALETTES[palette] ?? PALETTES[0];
  if (!tone) return null;
  const body = new THREE.Color(tone.body);
  const trim = new THREE.Color(tone.trim);
  const geometry = source.clone();
  const count = mask.count;
  const colors = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) {
    const r = mask.getX(i);
    const g = mask.getY(i);
    const b = mask.getZ(i);
    const o = i * 3;
    colors[o] = r * body.r + g * trim.r + b;
    colors[o + 1] = r * body.g + g * trim.g + b;
    colors[o + 2] = r * body.b + g * trim.b + b;
  }
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  return geometry;
}

/**
 * Builds one seat's rig from a cloned Tuggs scene. The clone gets its own
 * skeleton bound to the cloned bones, using the source bone inverses and
 * bind matrix.
 * @param {{ scene: object, skin: object }} source
 * @param {THREE.BufferGeometry} geometry painted seat-shared geometry
 * @param {THREE.Material} material this seat's material clone
 * @returns {object|null}
 */
export function createTuggsRig(source, geometry, material) {
  if (!source || !source.scene || !source.skin || !geometry || !material) return null;
  const root = source.scene.clone(true);
  const nodes = new Map();
  root.traverse((node) => {
    if (!node || typeof node.name !== 'string' || node.name.length === 0) return;
    if (!nodes.has(node.name)) nodes.set(node.name, node);
  });
  const skin = nodes.get(SKIN_NAME);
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
  const skeleton = new THREE.Skeleton(bones, sourceSkeleton.boneInverses);
  skin.geometry = geometry;
  skin.material = material;
  skin.frustumCulled = false;
  skin.bind(skeleton, source.skin.bindMatrix);
  return {
    model: { charId: 'tuggs', joints: rest },
    root,
    joints,
    meshes: [skin],
    skeleton,
  };
}
