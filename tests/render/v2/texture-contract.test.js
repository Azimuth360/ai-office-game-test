import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { V2_MANIFEST } from '../../../src/render/assets/manifest.js';
import {
  KINDS,
  MAX_TOTAL_BYTES,
  MAX_GPU_BYTES,
  TEXTURE_SETS,
  readGlb,
  imageInfo,
  shapeOf,
  pixelsOf,
} from './texture-table.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');

/** Words that are never accepted as real provenance values. */
const FORBIDDEN_WORDS = new Set(['unknown', 'unverified', 'tbd', 'none']);

/** Returns true when a value is a real, non-empty provenance string. */
function isRealText(value) {
  if (typeof value !== 'string') return false;
  const text = value.trim();
  if (text.length === 0) return false;
  return !FORBIDDEN_WORDS.has(text.toLowerCase());
}

/** Returns true when two name lists contain the same names, including duplicates. */
function sameNames(actual, expected) {
  if (actual.length !== expected.length) return false;
  const a = [...actual].sort();
  const b = [...expected].sort();
  for (let i = 0; i < a.length; i += 1) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

/**
 * Lists the contract violations of one real GLB as short readable strings.
 * @param {object} row A row from TEXTURE_SETS.
 * @param {{ json: object, bin: Uint8Array }} glb Parsed GLB.
 * @returns {string[]} Short problem strings; empty when the file satisfies the row.
 */
export function problemsOf(row, glb) {
  const problems = [];
  const { json } = glb;
  const stem = row.stem;
  const kinds = KINDS.filter((kind) => Object.prototype.hasOwnProperty.call(row.sizes, kind));
  const expectedNames = kinds.map((kind) => `${stem}_${kind}`);
  const images = Array.isArray(json.images) ? json.images : [];
  const actualNames = images.map((image) => image?.name);
  const namesOk = sameNames(actualNames, expectedNames);
  if (!namesOk) {
    problems.push(`names: expected ${expectedNames.join(', ')}, found ${actualNames.join(', ')}`);
  }

  const imageByName = new Map();
  for (const image of images) {
    if (image && typeof image.name === 'string' && !imageByName.has(image.name)) {
      imageByName.set(image.name, image);
    }
  }

  for (const kind of kinds) {
    const name = `${stem}_${kind}`;
    const image = imageByName.get(name);
    if (!image) continue;
    const info = imageInfo(glb, image);
    if (image.mimeType !== 'image/webp' || !info) {
      const reason = image.mimeType !== 'image/webp' ? `mimeType ${String(image.mimeType)}` : 'not a readable WebP';
      problems.push(`webp ${kind}: ${name} has ${reason}`);
      continue;
    }
    const size = row.sizes[kind];
    if (info.width !== size || info.height !== size) {
      problems.push(`size ${kind}: expected ${size}px, got ${info.width}x${info.height}`);
    }
    const expectedLossless = kind !== 'BC';
    if (info.lossless !== expectedLossless) {
      problems.push(`coding ${kind}: expected ${expectedLossless ? 'lossless VP8L' : 'lossy VP8 '}`);
    }
  }

  const materials = Array.isArray(json.materials) ? json.materials : [];
  if (materials.length !== 1 || materials[0]?.name !== row.material) {
    const found = materials.map((material) => material?.name).join(', ') || 'none';
    problems.push(`material: expected one ${row.material}, found ${found}`);
  }
  const material = materials.length === 1 ? materials[0] : null;

  const slots = [
    { label: 'BC slot', kind: 'BC', read: (m) => m.pbrMetallicRoughness?.baseColorTexture },
    { label: 'N slot', kind: 'N', read: (m) => m.normalTexture },
    { label: 'ORM slot', kind: 'ORM', read: (m) => m.pbrMetallicRoughness?.metallicRoughnessTexture },
    { label: 'occlusion', kind: 'ORM', read: (m) => m.occlusionTexture },
  ];
  const hasEmissive = kinds.includes('E');
  if (hasEmissive) slots.push({ label: 'E slot', kind: 'E', read: (m) => m.emissiveTexture });

  for (const check of slots) {
    const slot = material ? check.read(material) : undefined;
    if (!slot || typeof slot !== 'object') {
      problems.push(`${check.label}: missing`);
      continue;
    }
    if ((slot.texCoord ?? 0) !== 0) {
      problems.push(`${check.label}: texCoord must be 0, got ${slot.texCoord}`);
    }
    if (slot.extensions !== undefined) {
      problems.push(`${check.label}: unexpected extension on slot`);
    }
    const expectedName = `${stem}_${check.kind}`;
    const textures = Array.isArray(json.textures) ? json.textures : [];
    const texture = typeof slot.index === 'number' ? textures[slot.index] : undefined;
    const sourceIndex = texture?.extensions?.EXT_texture_webp?.source;
    if (typeof sourceIndex !== 'number') {
      problems.push(`${check.label}: missing EXT_texture_webp source`);
      continue;
    }
    const image = images[sourceIndex];
    if (image?.name !== expectedName) {
      if (!namesOk && !imageByName.has(expectedName)) continue;
      problems.push(`${check.label}: expected ${expectedName}, got ${image?.name ?? `image ${sourceIndex}`}`);
    }
  }
  if (!hasEmissive && material?.emissiveTexture !== undefined) {
    problems.push('E slot: unexpected emissive texture');
  }

  const shape = shapeOf(glb);
  if (shape !== row.shape) {
    problems.push(`shape: expected ${row.shape}, got ${shape}`);
  }

  if (namesOk) {
    const pixels = pixelsOf(glb, stem);
    if (pixels !== row.source.pixels) {
      problems.push(`pixels: expected ${row.source.pixels}, got ${pixels}`);
    }
  }

  return problems;
}

/**
 * Lists the contract violations of a provenance source object.
 * @param {object} source The row's source value.
 * @returns {string[]} Short problem strings; empty when the source is valid.
 */
export function sourceProblems(source) {
  if (!source || typeof source !== 'object' || Array.isArray(source)) {
    return ['source: expected an object'];
  }
  const kind = source.kind;
  if (kind !== 'blender' && kind !== 'comfyui') {
    return [`source kind: expected blender or comfyui, got ${String(kind)}`];
  }
  const problems = [];
  const allowed = kind === 'blender' ? ['kind', 'pixels'] : ['kind', 'pixels', 'made'];
  for (const key of Object.keys(source)) {
    if (!allowed.includes(key)) problems.push(`source: unexpected field ${key}`);
  }
  if (typeof source.pixels !== 'string' || source.pixels.length === 0) {
    problems.push('pixels: expected a non-empty string');
  }
  if (kind === 'blender') return problems;

  if (!Array.isArray(source.made)) {
    problems.push('made: expected a list');
    return problems;
  }
  if (source.made.length === 0) {
    problems.push('made: expected at least one entry');
    return problems;
  }
  source.made.forEach((entry, index) => {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
      problems.push(`made[${index}]: expected an object`);
      return;
    }
    for (const field of ['workflow', 'model', 'licence']) {
      if (!isRealText(entry[field])) {
        problems.push(`made[${index}].${field}: expected a real non-empty string`);
      }
    }
    if (!Number.isInteger(entry.seed) || entry.seed < 0) {
      problems.push(`made[${index}].seed: expected a whole number from 0`);
    }
  });
  return problems;
}

/** Reads one manifest asset GLB and parses it. */
function loadAsset(entry) {
  const full = path.join(ROOT, 'assets', 'v2', ...entry.file.split('/'));
  const data = readFileSync(full);
  const buffer = data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength);
  return readGlb(buffer);
}

/** Makes an independent in-memory copy of a parsed GLB. */
function cloneGlb(glb) {
  const bin = new Uint8Array(glb.bin);
  const json = JSON.parse(JSON.stringify(glb.json));
  return { json, bin };
}

/** Asserts that a damaged copy reports exactly the expected problem categories. */
function assertOnlyProblems(row, glb, expected, label) {
  const problems = problemsOf(row, glb);
  assert.equal(problems.length, expected.length, `${label}: ${problems.join(' | ')}`);
  for (const category of expected) {
    assert.ok(
      problems.some((problem) => problem.startsWith(category)),
      `${label}: missing ${category} in ${problems.join(' | ')}`,
    );
  }
}

test('texture table ids match the manifest and lists 84 pictures', () => {
  assert.deepEqual(KINDS, ['BC', 'N', 'ORM', 'E']);
  assert.deepEqual(
    TEXTURE_SETS.map((row) => row.id),
    V2_MANIFEST.assets.map((entry) => entry.id),
  );
  const pictures = TEXTURE_SETS.reduce((total, row) => total + Object.keys(row.sizes).length, 0);
  assert.equal(pictures, 84);
  assert.ok(Object.isFrozen(TEXTURE_SETS), 'table is frozen');
  assert.ok(
    TEXTURE_SETS.every((row) => Object.isFrozen(row) && Object.isFrozen(row.sizes) && Object.isFrozen(row.source)),
    'rows, sizes and sources are frozen',
  );
});

test('every real asset satisfies its texture row', () => {
  const entries = new Map(V2_MANIFEST.assets.map((entry) => [entry.id, entry]));
  for (const row of TEXTURE_SETS) {
    const entry = entries.get(row.id);
    assert.ok(entry, `${row.id} has a manifest entry`);
    const glb = loadAsset(entry);
    assert.deepEqual(problemsOf(row, glb), [], `${row.id} texture contract`);
  }
});

test('every table row has a valid source', () => {
  for (const row of TEXTURE_SETS) {
    assert.deepEqual(sourceProblems(row.source), [], `${row.id} source`);
  }
});

test('sourceProblems accepts good made-up sources and rejects one bad case per field', () => {
  const pixels = '0123456789abcdef';
  const goodBlender = { kind: 'blender', pixels };
  assert.deepEqual(sourceProblems(goodBlender), [], 'good blender source');
  const goodComfy = {
    kind: 'comfyui',
    pixels,
    made: [{ workflow: 'texture-pass', seed: 0, model: 'image-model-v1', licence: 'CC-BY-4.0' }],
  };
  assert.deepEqual(sourceProblems(goodComfy), [], 'good comfyui source');
  const anotherComfy = {
    kind: 'comfyui',
    pixels,
    made: [
      { workflow: 'first-pass', seed: 7, model: 'base-model', licence: 'CC0-1.0' },
      { workflow: 'second-pass', seed: 42, model: 'detail-model', licence: 'MIT' },
    ],
  };
  assert.deepEqual(sourceProblems(anotherComfy), [], 'multi-entry comfyui source');

  const comfyWith = (field, value) => ({
    kind: 'comfyui',
    pixels,
    made: [{ workflow: 'texture-pass', seed: 0, model: 'image-model-v1', licence: 'CC-BY-4.0', [field]: value }],
  });
  const badCases = [
    ['blender extra field', { kind: 'blender', pixels, made: [] }, 'unexpected'],
    ['blender missing pixels', { kind: 'blender' }, 'pixels'],
    ['blender empty pixels', { kind: 'blender', pixels: '' }, 'pixels'],
    ['unknown kind', { kind: 'other', pixels }, 'kind'],
    ['missing made', { kind: 'comfyui', pixels }, 'made'],
    ['empty made', { kind: 'comfyui', pixels, made: [] }, 'made'],
    ['comfyui extra field', { kind: 'comfyui', pixels, made: goodComfy.made, note: 'x' }, 'unexpected'],
    ['made entry not object', { kind: 'comfyui', pixels, made: ['x'] }, 'made[0]'],
    ['workflow missing', comfyWith('workflow', undefined), 'workflow'],
    ['workflow empty', comfyWith('workflow', '   '), 'workflow'],
    ['workflow unknown', comfyWith('workflow', 'unknown'), 'workflow'],
    ['seed negative', comfyWith('seed', -1), 'seed'],
    ['seed fractional', comfyWith('seed', 1.5), 'seed'],
    ['seed string', comfyWith('seed', '7'), 'seed'],
    ['model unverified', comfyWith('model', 'unverified'), 'model'],
    ['model empty', comfyWith('model', ''), 'model'],
    ['licence tbd', comfyWith('licence', 'tbd'), 'licence'],
    ['licence none', comfyWith('licence', 'None'), 'licence'],
    ['licence empty', comfyWith('licence', '  '), 'licence'],
  ];
  for (const [label, source, fragment] of badCases) {
    const problems = sourceProblems(source);
    assert.ok(problems.length > 0, `${label} is rejected`);
    assert.ok(
      problems.some((problem) => problem.includes(fragment)),
      `${label}: expected ${fragment} in ${problems.join(' | ')}`,
    );
  }
});

test('manifest and GPU texture budgets stay within their limits', () => {
  const totalBytes = V2_MANIFEST.assets.reduce((total, entry) => total + entry.bytes, 0);
  assert.ok(totalBytes <= MAX_TOTAL_BYTES, `manifest total ${totalBytes} <= ${MAX_TOTAL_BYTES}`);
  assert.equal(MAX_TOTAL_BYTES, 60000000);

  let gpuBytes = 0;
  for (const row of TEXTURE_SETS) {
    for (const kind of KINDS) {
      if (!Object.prototype.hasOwnProperty.call(row.sizes, kind)) continue;
      const size = row.sizes[kind];
      gpuBytes += (size * size * 16) / 3;
    }
  }
  gpuBytes = Math.round(gpuBytes);
  assert.equal(gpuBytes, 503316480);
  assert.ok(gpuBytes <= MAX_GPU_BYTES, `GPU total ${gpuBytes} <= ${MAX_GPU_BYTES}`);
  assert.equal(MAX_GPU_BYTES, 512000000);
});

test('mossgear.floor damage is reported only in the affected contract field', () => {
  const row = TEXTURE_SETS.find((entry) => entry.id === 'mossgear.floor');
  const manifestEntry = V2_MANIFEST.assets.find((entry) => entry.id === 'mossgear.floor');
  assert.ok(row && manifestEntry, 'mossgear.floor row and manifest entry exist');
  const base = loadAsset(manifestEntry);
  assert.deepEqual(problemsOf(row, base), [], 'base file is clean');

  const imageViews = new Set(base.json.images.map((image) => image.bufferView));
  const vertexView = base.json.accessors.map((accessor) => accessor.bufferView).find((view) => !imageViews.has(view));
  assert.ok(typeof vertexView === 'number', 'vertex bufferView exists');
  const bcImage = base.json.images.find((image) => image.name === `${row.stem}_BC`);
  assert.ok(bcImage, 'BC image exists');
  const bcView = bcImage.bufferView;

  const vertexCopy = cloneGlb(base);
  vertexCopy.bin[vertexCopy.json.bufferViews[vertexView].byteOffset ?? 0] ^= 1;
  assertOnlyProblems(row, vertexCopy, ['shape'], 'one vertex byte');

  const lateCopy = cloneGlb(base);
  const bcViewInfo = lateCopy.json.bufferViews[bcView];
  const bcStart = bcViewInfo.byteOffset ?? 0;
  lateCopy.bin[bcStart + bcViewInfo.byteLength - 1] ^= 1;
  assertOnlyProblems(row, lateCopy, ['pixels'], 'one late BC byte');

  const widthCopy = cloneGlb(base);
  const widthStart = widthCopy.json.bufferViews[bcView].byteOffset ?? 0;
  widthCopy.bin[widthStart + 26] ^= 2;
  assertOnlyProblems(row, widthCopy, ['size BC', 'pixels'], 'BC width in header');

  const renameCopy = cloneGlb(base);
  const renamed = renameCopy.json.images.find((image) => image.name === `${row.stem}_BC`);
  assert.ok(renamed, 'BC image exists on rename copy');
  renamed.name = `${row.stem}_BC_old`;
  assertOnlyProblems(row, renameCopy, ['names'], 'picture renamed');

  const nodeCopy = cloneGlb(base);
  nodeCopy.json.nodes[0].translation = [1, 0, 0];
  assertOnlyProblems(row, nodeCopy, ['shape'], 'node moved');

  const normalCopy = cloneGlb(base);
  const bcIndex = base.json.images.findIndex((image) => image.name === `${row.stem}_BC`);
  const bcTexture = normalCopy.json.textures.findIndex(
    (texture) => texture.extensions?.EXT_texture_webp?.source === bcIndex,
  );
  assert.ok(bcTexture >= 0, 'BC texture exists');
  normalCopy.json.materials[0].normalTexture.index = bcTexture;
  assertOnlyProblems(row, normalCopy, ['N slot'], 'normal slot points at BC');

  const occlusionCopy = cloneGlb(base);
  delete occlusionCopy.json.materials[0].occlusionTexture;
  assertOnlyProblems(row, occlusionCopy, ['occlusion'], 'occlusion slot missing');

  assert.deepEqual(problemsOf(row, base), [], 'damage copies never touch the base file');
});
