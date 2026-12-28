import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';

import { inspectGlb, parseGlb } from '../../../src/render/assets/glb.js';
import { makeTexturedGlb, makeTriangleGlb } from './helpers.js';

const texturePlugin = () => ({
  name: 'EXT_texture_webp',
  loadTexture: () => Promise.resolve(new THREE.DataTexture(new Uint8Array(4).fill(255), 1, 1)),
});

/** Finds the first mesh in a scene. */
function firstMesh(scene) {
  let found = null;
  scene.traverse((node) => {
    if (!found && node.isMesh) found = node;
  });
  return found;
}

test('a triangle .glb inspects clean and parses through the vendored loader', async () => {
  const buffer = makeTriangleGlb({ name: 'tri' });
  const inspected = inspectGlb(buffer);
  assert.deepEqual(inspected.problems, []);
  assert.equal(inspected.json.nodes[0].name, 'tri');

  const parsed = await parseGlb(buffer);
  assert.ok(parsed.scene);
  assert.ok(Array.isArray(parsed.animations));
  const mesh = firstMesh(parsed.scene);
  assert.ok(mesh instanceof THREE.Mesh, 'mesh is from the game Three.js build');
  assert.equal(mesh.name, 'tri');
  const index = mesh.geometry.getIndex();
  const triangles = (index ? index.count : mesh.geometry.getAttribute('position').count) / 3;
  assert.equal(triangles, 1);
});

test('a textured .glb uses the test plugin in Node', async () => {
  const buffer = makeTexturedGlb({ name: 'textured' });
  assert.deepEqual(inspectGlb(buffer).problems, []);
  const parsed = await parseGlb(buffer, { plugins: [texturePlugin] });
  const mesh = firstMesh(parsed.scene);
  assert.ok(mesh instanceof THREE.Mesh);
  assert.equal(mesh.name, 'textured');
  const material = Array.isArray(mesh.material) ? mesh.material[0] : mesh.material;
  assert.ok(material.map && material.map.isTexture, 'the texture plugin supplied the map');
  assert.equal(material.map.image.width, 1);
  assert.equal(material.map.image.height, 1);
});

test('inspectGlb refuses empty, cut, wrong magic, version and length', () => {
  assert.ok(inspectGlb(new ArrayBuffer(0)).problems.length > 0);
  assert.ok(inspectGlb(null).problems.length > 0);

  const valid = makeTriangleGlb();
  const cut = valid.slice(0, Math.floor(valid.byteLength / 2));
  assert.ok(inspectGlb(cut).problems.length > 0, 'cut file');

  const badMagic = new Uint8Array(valid.slice(0));
  badMagic.set([0x42, 0x41, 0x44, 0x21], 0); // "BAD!"
  assert.ok(inspectGlb(badMagic.buffer).problems.some((p) => /magic/.test(p)));

  const badVersion = new Uint8Array(valid.slice(0));
  new DataView(badVersion.buffer).setUint32(4, 3, true);
  assert.ok(inspectGlb(badVersion.buffer).problems.some((p) => /version/.test(p)));

  const badLength = new Uint8Array(valid.slice(0));
  new DataView(badLength.buffer).setUint32(8, valid.byteLength + 4, true);
  assert.ok(inspectGlb(badLength.buffer).problems.some((p) => /length/.test(p)));
});

test('buffer and image uris are refused and parseGlb rejects problems', async () => {
  const bufferUri = makeTriangleGlb({
    patch: (json) => { json.buffers[0].uri = 'mesh.bin'; },
  });
  assert.ok(inspectGlb(bufferUri).problems.some((p) => /buffer 0.*uri/.test(p)));

  const imageUri = makeTexturedGlb({
    patch: (json) => { json.images[0] = { uri: 'texture.png' }; },
  });
  assert.ok(inspectGlb(imageUri).problems.some((p) => /image 0.*uri/.test(p)));

  await assert.rejects(() => parseGlb(bufferUri), /invalid glb/);
  await assert.rejects(() => parseGlb(imageUri), /invalid glb/);
  await assert.rejects(() => parseGlb(new ArrayBuffer(0)), /invalid glb/);
});

test('a second buffer is refused, because the loader would fetch the page for it', () => {
  const twoBuffers = makeTriangleGlb({
    patch: (json) => { json.buffers.push({ byteLength: 44 }); json.bufferViews[0].buffer = 1; },
  });
  assert.ok(inspectGlb(twoBuffers).problems.some((p) => /only one buffer/.test(p)));
});

test('a damaged .glb with a clean header rejects and leaves no unhandled rejection', async () => {
  // The positions fail later and the indices fail at once. Without the ordered load nobody hears the first failure.
  const damaged = makeTriangleGlb({
    patch: (json) => { json.accessors[0].count = 9999; json.accessors[1].bufferView = 99; },
  });
  assert.deepEqual(inspectGlb(damaged).problems, []);
  const unhandled = [];
  const listen = (reason) => { unhandled.push(String(reason)); };
  process.on('unhandledRejection', listen);
  try {
    await assert.rejects(() => parseGlb(damaged));
    await new Promise((resolve) => { setTimeout(resolve, 20); });
  } finally {
    process.off('unhandledRejection', listen);
  }
  assert.deepEqual(unhandled, []);
});

test('refused compression and instancing extensions are reported, allowed ones pass', () => {
  const refused = [
    'KHR_mesh_quantization',
    'EXT_meshopt_compression',
    'KHR_draco_mesh_compression',
    'EXT_mesh_gpu_instancing',
  ];
  for (const name of refused) {
    const used = makeTriangleGlb({ patch: (json) => { json.extensionsUsed = [name]; } });
    assert.ok(
      inspectGlb(used).problems.some((p) => p.includes(name)),
      `${name} in extensionsUsed`,
    );
    const required = makeTriangleGlb({ patch: (json) => { json.extensionsRequired = [name]; } });
    assert.ok(
      inspectGlb(required).problems.some((p) => p.includes(name)),
      `${name} in extensionsRequired`,
    );
  }
  const allowed = [
    'EXT_texture_webp',
    'KHR_materials_emissive_strength',
    'KHR_texture_transform',
  ];
  const ok = makeTriangleGlb({
    patch: (json) => {
      json.extensionsUsed = allowed;
      json.extensionsRequired = allowed;
    },
  });
  assert.deepEqual(inspectGlb(ok).problems, []);
});
