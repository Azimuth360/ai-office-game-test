// Frozen texture contract table for the 27 assets/v2 .glb files.
// A texture pass may change only "source" here, plus bytes and sha256 in
// manifest.js. A changed name, size or shape means the pass broke its rule.
import { createHash } from 'node:crypto';

/** Picture kinds, in the order pixelsOf hashes them. */
export const KINDS = Object.freeze(['BC', 'N', 'ORM', 'E']);

/** Largest allowed sum of manifest byte lengths. */
export const MAX_TOTAL_BYTES = 60000000;

/** Largest allowed sum of GPU texture bytes. */
export const MAX_GPU_BYTES = 512000000;

/** Returns an unsigned byte view of an ArrayBuffer or typed-array input. */
function asBytes(buffer) {
  if (buffer instanceof Uint8Array) return buffer;
  if (ArrayBuffer.isView(buffer)) {
    return new Uint8Array(buffer.buffer, buffer.byteOffset, buffer.byteLength);
  }
  return new Uint8Array(buffer);
}

/** Reads a u16 little-endian value from a byte view. */
function u16le(bytes, offset) {
  return (bytes[offset] | (bytes[offset + 1] << 8)) >>> 0;
}

/** Reads a u32 little-endian value from a byte view. */
function u32le(bytes, offset) {
  return (
    bytes[offset] |
    (bytes[offset + 1] << 8) |
    (bytes[offset + 2] << 16) |
    (bytes[offset + 3] << 24)
  ) >>> 0;
}

/** Returns the ASCII text of a byte range when it matches the expected value. */
function asciiAt(bytes, offset, text) {
  if (bytes.length < offset + text.length) return false;
  for (let i = 0; i < text.length; i += 1) {
    if (bytes[offset + i] !== text.charCodeAt(i)) return false;
  }
  return true;
}

/**
 * Splits a GLB buffer into its parsed JSON chunk and binary chunk view.
 * @param {ArrayBuffer|Uint8Array} buffer GLB bytes.
 * @returns {{ json: object, bin: Uint8Array }} The parsed JSON and a view of the BIN chunk.
 */
export function readGlb(buffer) {
  const bytes = asBytes(buffer);
  const jsonLength = u32le(bytes, 12);
  const jsonBytes = bytes.subarray(20, 20 + jsonLength);
  const json = JSON.parse(new TextDecoder().decode(jsonBytes));
  const bin = bytes.subarray(28 + jsonLength);
  return { json, bin };
}

/**
 * Returns the bytes of one glTF bufferView as a view into the BIN chunk.
 * @param {{ json: object, bin: Uint8Array }} glb Parsed GLB.
 * @param {number} index Index into json.bufferViews.
 * @returns {Uint8Array} The bufferView bytes.
 */
export function viewBytes(glb, index) {
  const view = glb.json.bufferViews[index];
  const offset = view.byteOffset ?? 0;
  return glb.bin.subarray(offset, offset + view.byteLength);
}

/**
 * Decodes the WebP dimensions and coding from an image entry.
 * @param {{ json: object, bin: Uint8Array }} glb Parsed GLB.
 * @param {object} image Entry from json.images.
 * @returns {{ lossless: boolean, width: number, height: number }|null} Header info, or null when not WebP.
 */
export function imageInfo(glb, image) {
  if (!image || typeof image !== 'object') return null;
  if (typeof image.bufferView !== 'number') return null;
  const d = viewBytes(glb, image.bufferView);
  if (d.length < 16) return null;
  if (!asciiAt(d, 0, 'RIFF') || !asciiAt(d, 8, 'WEBP')) return null;
  if (asciiAt(d, 12, 'VP8 ')) {
    if (d.length < 30) return null;
    return {
      lossless: false,
      width: u16le(d, 26) & 0x3fff,
      height: u16le(d, 28) & 0x3fff,
    };
  }
  if (asciiAt(d, 12, 'VP8L')) {
    if (d.length < 25) return null;
    const bits = u32le(d, 21);
    return {
      lossless: true,
      width: (bits & 0x3fff) + 1,
      height: ((bits >>> 14) & 0x3fff) + 1,
    };
  }
  return null;
}

/**
 * Hashes everything in a GLB except its pictures: scenes, nodes, meshes,
 * skins, animations, accessors and their referenced bufferViews.
 * @param {{ json: object, bin: Uint8Array }} glb Parsed GLB.
 * @returns {string} First 16 hex characters of the shape hash.
 */
export function shapeOf(glb) {
  const { json } = glb;
  const hash = createHash('sha256');
  const views = [];
  hash.update(JSON.stringify([json.scenes, json.nodes, json.meshes, json.skins ?? null, json.animations ?? null]));
  for (const a of json.accessors) {
    if (!views.includes(a.bufferView)) views.push(a.bufferView);
    hash.update(JSON.stringify([views.indexOf(a.bufferView), a.byteOffset ?? 0, a.componentType, a.count, a.type, a.normalized ?? false]));
  }
  for (const v of views) {
    hash.update(JSON.stringify(json.bufferViews[v].byteStride ?? 0));
    hash.update(viewBytes(glb, v));
  }
  return hash.digest('hex').slice(0, 16);
}

/**
 * Hashes the pixel payloads of one texture set in BC, N, ORM, E order.
 * @param {{ json: object, bin: Uint8Array }} glb Parsed GLB.
 * @param {string} stem Texture name stem, for example "T_Mossgear_Floor".
 * @returns {string} First 16 hex characters of the pixels hash.
 */
export function pixelsOf(glb, stem) {
  const hash = createHash('sha256');
  for (const kind of KINDS) {
    const name = `${stem}_${kind}`;
    const image = glb.json.images.find((entry) => entry.name === name);
    if (!image) continue;
    hash.update(viewBytes(glb, image.bufferView));
  }
  return hash.digest('hex').slice(0, 16);
}

/** Deeply freezes objects and arrays. */
function deepFreeze(value) {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const child of Object.values(value)) deepFreeze(child);
  }
  return value;
}

/** One frozen row per manifest asset, in manifest order. */
export const TEXTURE_SETS = deepFreeze([
  {
    id: 'bomb.tier1',
    material: 'M_Bomb_Tier1',
    stem: 'T_Bomb_Tier1',
    sizes: { BC: 512, N: 512, ORM: 512, E: 512 },
    shape: 'dad35b33fca13f0e',
    source: { kind: 'blender', pixels: 'a92ce59cb2a414d5' },
  },
  {
    id: 'bomb.tier2',
    material: 'M_Bomb_Tier2',
    stem: 'T_Bomb_Tier2',
    sizes: { BC: 512, N: 512, ORM: 512, E: 512 },
    shape: '3e380570161f5fa4',
    source: { kind: 'blender', pixels: '875b2b9d2a3dcbdc' },
  },
  {
    id: 'bomb.tier3',
    material: 'M_Bomb_Tier3',
    stem: 'T_Bomb_Tier3',
    sizes: { BC: 512, N: 512, ORM: 512, E: 512 },
    shape: '2c1770d60654846a',
    source: { kind: 'blender', pixels: 'cbb3cbadef4adbf2' },
  },
  {
    id: 'crate',
    material: 'M_Crate_Wood',
    stem: 'T_Crate_Wood',
    sizes: { BC: 1024, N: 1024, ORM: 1024 },
    shape: '0369a17d07e16505',
    source: { kind: 'blender', pixels: 'a9ca481118107ede' },
  },
  {
    id: 'tuggs',
    material: 'M_Tuggs',
    stem: 'T_Tuggs',
    sizes: { BC: 1024, N: 1024, ORM: 1024 },
    shape: '530db9362b84a862',
    source: { kind: 'blender', pixels: '44c5c70e74102075' },
  },
  {
    id: 'mossgear.floor',
    material: 'M_Mossgear_Floor',
    stem: 'T_Mossgear_Floor',
    sizes: { BC: 1024, N: 1024, ORM: 1024 },
    shape: '9c2f78bb098a2dd9',
    source: { kind: 'blender', pixels: 'c13d9e0ee8349570' },
  },
  {
    id: 'mossgear.wall',
    material: 'M_Mossgear_Wall',
    stem: 'T_Mossgear_Wall',
    sizes: { BC: 1024, N: 1024, ORM: 1024 },
    shape: '019ea67ddf79861c',
    source: { kind: 'blender', pixels: 'df6e8b578d46a6b4' },
  },
  {
    id: 'mossgear.pillar',
    material: 'M_Mossgear_Pillar',
    stem: 'T_Mossgear_Pillar',
    sizes: { BC: 1024, N: 1024, ORM: 1024 },
    shape: 'b28d1b2fb9671bba',
    source: { kind: 'blender', pixels: '204ca3a90ac4f6c3' },
  },
  {
    id: 'pipla',
    material: 'M_Pipla',
    stem: 'T_Pipla',
    sizes: { BC: 1024, N: 1024, ORM: 1024 },
    shape: '5c8e16647011c9f0',
    source: { kind: 'blender', pixels: 'c5824e43e451ed88' },
  },
  {
    id: 'mox',
    material: 'M_Mox',
    stem: 'T_Mox',
    sizes: { BC: 1024, N: 1024, ORM: 1024 },
    shape: 'f8c12e117e12e6fe',
    source: { kind: 'blender', pixels: 'd2973e5854f1c683' },
  },
  {
    id: 'dob',
    material: 'M_Dob',
    stem: 'T_Dob',
    sizes: { BC: 1024, N: 1024, ORM: 1024 },
    shape: 'a86f6af967eabae3',
    source: { kind: 'blender', pixels: 'd9d14cd5b881f5c5' },
  },
  {
    id: 'fenn',
    material: 'M_Fenn',
    stem: 'T_Fenn',
    sizes: { BC: 1024, N: 1024, ORM: 1024 },
    shape: 'a0cb75a5dbb40d81',
    source: { kind: 'blender', pixels: 'ac138f42e3127ccf' },
  },
  {
    id: 'gildy',
    material: 'M_Gildy',
    stem: 'T_Gildy',
    sizes: { BC: 1024, N: 1024, ORM: 1024 },
    shape: '1440ed8c07b491ca',
    source: { kind: 'blender', pixels: 'a8d9b887bacf8dd0' },
  },
  {
    id: 'overwick',
    material: 'M_Overwick',
    stem: 'T_Overwick',
    sizes: { BC: 2048, N: 2048, ORM: 2048 },
    shape: '7b6fc29128b0de0f',
    source: { kind: 'blender', pixels: 'd086364b39df1da5' },
  },
  {
    id: 'grandwick',
    material: 'M_Grandwick',
    stem: 'T_Grandwick',
    sizes: { BC: 2048, N: 2048, ORM: 2048 },
    shape: '78984c97e73e598e',
    source: { kind: 'blender', pixels: 'f500d2ca978cbe28' },
  },
  {
    id: 'tidelock.kit',
    material: 'M_Tidelock_Kit',
    stem: 'T_Tidelock_Kit',
    sizes: { BC: 1024, N: 1024, ORM: 1024 },
    shape: 'e328537720cc9d7b',
    source: { kind: 'blender', pixels: '53604ca20f83d99a' },
  },
  {
    id: 'tidelock.backdrop',
    material: 'M_Tidelock_Backdrop',
    stem: 'T_Tidelock_Backdrop',
    sizes: { BC: 1024, N: 512, ORM: 512 },
    shape: 'badb74736e33689c',
    source: { kind: 'blender', pixels: 'd21c10de672217df' },
  },
  {
    id: 'cinderkettle.kit',
    material: 'M_Cinderkettle_Kit',
    stem: 'T_Cinderkettle_Kit',
    sizes: { BC: 1024, N: 1024, ORM: 1024 },
    shape: '9dc6d20814e630cb',
    source: { kind: 'blender', pixels: '1587100e0aaaea3c' },
  },
  {
    id: 'cinderkettle.backdrop',
    material: 'M_Cinderkettle_Backdrop',
    stem: 'T_Cinderkettle_Backdrop',
    sizes: { BC: 1024, N: 512, ORM: 512 },
    shape: '23ffc80ca510db17',
    source: { kind: 'blender', pixels: '77e27e07cf1e0cba' },
  },
  {
    id: 'nullspire.kit',
    material: 'M_Nullspire_Kit',
    stem: 'T_Nullspire_Kit',
    sizes: { BC: 1024, N: 1024, ORM: 1024 },
    shape: '72ca93812aef25f6',
    source: { kind: 'blender', pixels: '497c2e6f242b8724' },
  },
  {
    id: 'nullspire.backdrop',
    material: 'M_Nullspire_Backdrop',
    stem: 'T_Nullspire_Backdrop',
    sizes: { BC: 1024, N: 512, ORM: 512 },
    shape: 'd773f233b9958a54',
    source: { kind: 'blender', pixels: '1fcf163e57037c91' },
  },
  {
    id: 'wickwell.kit',
    material: 'M_Wickwell_Kit',
    stem: 'T_Wickwell_Kit',
    sizes: { BC: 1024, N: 1024, ORM: 1024 },
    shape: '49538f7d5c016629',
    source: { kind: 'blender', pixels: '73b401e8788c7ac8' },
  },
  {
    id: 'wickwell.backdrop',
    material: 'M_Wickwell_Backdrop',
    stem: 'T_Wickwell_Backdrop',
    sizes: { BC: 1024, N: 512, ORM: 512 },
    shape: '7d4822cb2d817359',
    source: { kind: 'blender', pixels: '4e7576aa70cacf32' },
  },
  {
    id: 'clockloft.kit',
    material: 'M_Clockloft_Kit',
    stem: 'T_Clockloft_Kit',
    sizes: { BC: 1024, N: 1024, ORM: 1024 },
    shape: '016af2db6a7eb988',
    source: { kind: 'blender', pixels: '8dd3be6f8ed4d6a2' },
  },
  {
    id: 'clockloft.backdrop',
    material: 'M_Clockloft_Backdrop',
    stem: 'T_Clockloft_Backdrop',
    sizes: { BC: 1024, N: 512, ORM: 512 },
    shape: '30ae530080ec7f35',
    source: { kind: 'blender', pixels: '80c650c76f915b51' },
  },
  {
    id: 'kilnmaw',
    material: 'M_Kilnmaw',
    stem: 'T_Kilnmaw',
    sizes: { BC: 2048, N: 2048, ORM: 1024 },
    shape: '9ff19f2f81349217',
    source: { kind: 'blender', pixels: '6f6276de968601e3' },
  },
  {
    id: 'props',
    material: 'M_Props',
    stem: 'T_Props',
    sizes: { BC: 1024, N: 512, ORM: 512 },
    shape: 'a9ba89360acdbf9d',
    source: { kind: 'blender', pixels: '5dc7ab4ccec01c47' },
  },
]);
