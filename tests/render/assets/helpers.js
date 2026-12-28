// In-memory .glb builders for the Version 2 asset tests. No file is created.
import { Buffer } from 'node:buffer';
import { readFileSync } from 'node:fs';
import * as THREE from 'three';

import { V2_MANIFEST, createAssetCache, parseGlb } from '../../../src/render/assets/index.js';

/** 1 x 1 PNG image bytes used by the textured .glb fixture. */
export const PNG_1X1_BASE64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';

/**
 * Encodes one JSON chunk and an optional BIN chunk into a glTF binary.
 * @param {object} json
 * @param {Uint8Array|ArrayBuffer|null} [bin]
 * @returns {ArrayBuffer}
 */
export function encodeGlb(json, bin = null) {
  const encoder = new TextEncoder();
  const jsonBytes = encoder.encode(JSON.stringify(json));
  const jsonPadding = (4 - (jsonBytes.length % 4)) % 4;
  const jsonChunkLength = jsonBytes.length + jsonPadding;
  let binBytes = null;
  let binPadding = 0;
  let binChunkLength = 0;
  if (bin !== null) {
    binBytes = bin instanceof Uint8Array ? bin : new Uint8Array(bin);
    binPadding = (4 - (binBytes.length % 4)) % 4;
    binChunkLength = binBytes.length + binPadding;
  }
  const totalLength = 12 + 8 + jsonChunkLength + (binBytes ? 8 + binChunkLength : 0);
  const out = new Uint8Array(totalLength);
  const view = new DataView(out.buffer);
  view.setUint32(0, 0x46546c67, true); // "glTF"
  view.setUint32(4, 2, true);
  view.setUint32(8, totalLength, true);
  view.setUint32(12, jsonChunkLength, true);
  view.setUint32(16, 0x4e4f534a, true); // "JSON"
  out.set(jsonBytes, 20);
  out.fill(0x20, 20 + jsonBytes.length, 20 + jsonChunkLength);
  let offset = 20 + jsonChunkLength;
  if (binBytes) {
    view.setUint32(offset, binChunkLength, true);
    view.setUint32(offset + 4, 0x004e4942, true); // "BIN\0"
    out.set(binBytes, offset + 8);
    offset += 8 + binChunkLength;
  }
  return out.buffer;
}

/**
 * Builds the shared triangle binary payload: three float32 positions and three
 * uint16 indices, padded to 44 bytes.
 * @returns {Uint8Array}
 */
function triangleBinary() {
  const bin = new Uint8Array(44);
  const positions = new Float32Array(bin.buffer, 0, 9);
  positions.set([0, 0, 0, 1, 0, 0, 0, 1, 0]);
  const indices = new Uint16Array(bin.buffer, 36, 3);
  indices.set([0, 1, 2]);
  return bin;
}

/**
 * Small glTF binary with one triangle mesh. `patch` can edit the JSON before
 * encoding, which the refusal tests use.
 * @param {{ name?: string, patch?: (json: object) => void }} [options]
 * @returns {ArrayBuffer}
 */
export function makeTriangleGlb({ name = 'tri', patch = null } = {}) {
  const json = {
    asset: { version: '2.0' },
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [{ name, mesh: 0 }],
    meshes: [{
      name: `${name}-mesh`,
      primitives: [{ attributes: { POSITION: 0 }, indices: 1 }],
    }],
    accessors: [
      {
        bufferView: 0, componentType: 5126, count: 3, type: 'VEC3',
        min: [0, 0, 0], max: [1, 1, 0],
      },
      { bufferView: 1, componentType: 5123, count: 3, type: 'SCALAR' },
    ],
    bufferViews: [
      { buffer: 0, byteOffset: 0, byteLength: 36, target: 34962 },
      { buffer: 0, byteOffset: 36, byteLength: 6, target: 34963 },
    ],
    buffers: [{ byteLength: 44 }],
  };
  if (typeof patch === 'function') patch(json);
  return encodeGlb(json, triangleBinary());
}

/**
 * Small textured glTF binary with a 1 x 1 PNG embedded in the BIN chunk.
 * @param {{ name?: string, patch?: (json: object) => void }} [options]
 * @returns {ArrayBuffer}
 */
export function makeTexturedGlb({ name = 'textured', patch = null } = {}) {
  const png = Buffer.from(PNG_1X1_BASE64, 'base64');
  const pngOffset = 44;
  const bufferLength = pngOffset + png.length;
  const bin = new Uint8Array(bufferLength);
  const positions = new Float32Array(bin.buffer, 0, 9);
  positions.set([0, 0, 0, 1, 0, 0, 0, 1, 0]);
  const indices = new Uint16Array(bin.buffer, 36, 3);
  indices.set([0, 1, 2]);
  bin.set(png, pngOffset);
  const json = {
    asset: { version: '2.0' },
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [{ name, mesh: 0 }],
    meshes: [{
      name: `${name}-mesh`,
      primitives: [{ attributes: { POSITION: 0 }, indices: 1, material: 0 }],
    }],
    materials: [{ pbrMetallicRoughness: { baseColorTexture: { index: 0 } } }],
    textures: [{ source: 0 }],
    images: [{ bufferView: 2, mimeType: 'image/png' }],
    accessors: [
      {
        bufferView: 0, componentType: 5126, count: 3, type: 'VEC3',
        min: [0, 0, 0], max: [1, 1, 0],
      },
      { bufferView: 1, componentType: 5123, count: 3, type: 'SCALAR' },
    ],
    bufferViews: [
      { buffer: 0, byteOffset: 0, byteLength: 36, target: 34962 },
      { buffer: 0, byteOffset: 36, byteLength: 6, target: 34963 },
      { buffer: 0, byteOffset: pngOffset, byteLength: png.length },
    ],
    buffers: [{ byteLength: bufferLength }],
  };
  if (typeof patch === 'function') patch(json);
  return encodeGlb(json, bin);
}

/**
 * Builds one valid manifest entry, with optional overrides.
 * @param {object} [over]
 * @returns {{ id: string, file: string, bytes: number, sha256: string, group: string }}
 */
export function makeEntry(over = {}) {
  const id = over.id ?? 'bomb.tier1';
  const entry = {
    id,
    file: `assets/${id.replace(/\./g, '_')}.glb`,
    bytes: 44,
    sha256: 'a'.repeat(64),
    group: 'core',
  };
  for (const [key, value] of Object.entries(over)) {
    if (value !== undefined) entry[key] = value;
  }
  return entry;
}

/**
 * Builds a manifest with the given assets.
 * @param {object[]} assets
 * @returns {{ version: number, assets: object[] }}
 */
export function makeManifest(assets = []) {
  return { version: 1, assets };
}

/** Node cannot decode WebP, so the test plugin supplies a 1 x 1 texture. */
function webpPlugin() {
  return {
    name: 'EXT_texture_webp',
    loadTexture: () => Promise.resolve(
      new THREE.DataTexture(new Uint8Array(4).fill(255), 1, 1),
    ),
  };
}

const V2_DIR = new URL('../../../assets/v2/', import.meta.url);

/**
 * Loads and preloads the real Version 2 files from assets/v2/.
 * @param {object} [manifest]
 * @returns {Promise<object>} a preloaded asset cache
 */
export async function loadRealAssets(manifest = V2_MANIFEST) {
  const cache = createAssetCache({
    manifest,
    loadBytes: (entry) => {
      const data = readFileSync(new URL(entry.file, V2_DIR));
      return data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength);
    },
    parse: (bytes) => parseGlb(bytes, { plugins: [webpPlugin] }),
    warn: () => {},
  });
  await cache.preload();
  return cache;
}
