// Version 2 Tuggs art: the original three-export wrapper over the shared
// character art module, kept for tests and callers that only need Tuggs.
import { PALETTES } from '../../art/characters/tuggs.js';
import { createCharacterRig, paintMask, readCharacter } from './character-art.js';

const ASSET_ID = 'tuggs';

/**
 * Reads Tuggs' skinned mesh and scene from the asset cache. Returns null when
 * the asset, scene, skin, skeleton, joints, colour mask or material is missing.
 * @param {object|null} assets
 * @returns {{ scene: object, skin: object }|null}
 */
export function readTuggs(assets) {
  const source = readCharacter(assets, ASSET_ID);
  return source ? { scene: source.scene, skin: source.skin } : null;
}

/**
 * Clones Tuggs' geometry and replaces its palette mask with vertex colours:
 * r * body + g * trim + b * white, per channel.
 * @param {object} skin
 * @param {number} palette
 * @returns {THREE.BufferGeometry|null}
 */
export function paintedGeometry(skin, palette) {
  const tone = PALETTES[palette] ?? PALETTES[0];
  if (!tone) return null;
  return paintMask(skin, [tone.body, tone.trim]);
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
  if (!source) return null;
  return createCharacterRig(
    { ...source, charId: 'tuggs', rigid: source.rigid ?? null },
    geometry,
    material,
  );
}
