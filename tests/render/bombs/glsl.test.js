// Protected Opus pack test. Node cannot compile GLSL, so this catches the mistakes that can be seen in the text.
// The real compile is part of the J2 browser check.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { createPlasmaBatch } from '../../../src/art/shaders/plasma.js';
import { createRingBatch } from '../../../src/art/shaders/shockring.js';

const SIZE_OF = { float: 1, vec2: 2, vec3: 3, vec4: 4 };
// Reserved in GLSL ES 3.00. Some drivers accept them as names and others refuse the whole shader.
const RESERVED = ['active', 'asm', 'cast', 'class', 'common', 'enum', 'extern', 'external', 'filter', 'fixed', 'goto', 'half',
  'inline', 'input', 'interface', 'long', 'namespace', 'noinline', 'output', 'partition', 'patch', 'public', 'resource',
  'sample', 'short', 'sizeof', 'smooth', 'static', 'subroutine', 'superp', 'template', 'this', 'typedef', 'union', 'unsigned',
  'using', 'volatile'];

const strip = (code) => code.replace(/\/\/[^\n]*/g, '').replace(/\/\*[\s\S]*?\*\//g, '');
const declared = (code, kind) => Object.fromEntries(
  [...strip(code).matchAll(new RegExp(`\\b${kind}\\s+(\\w+)\\s+(\\w+)\\s*;`, 'g'))].map(([, type, name]) => [name, type]),
);

for (const [name, batch] of [['plasma', createPlasmaBatch()], ['shockring', createRingBatch()]]) {
  const { geometry, material } = batch.mesh;
  const { vertexShader, fragmentShader } = material;

  test(`${name}: attributes in the shader are exactly those in the geometry`, () => {
    const inShader = { position: 'vec3', ...declared(vertexShader, 'attribute') };
    assert.deepEqual(Object.keys(inShader).sort(), Object.keys(geometry.attributes).sort());
    for (const [key, type] of Object.entries(inShader)) assert.equal(geometry.attributes[key].itemSize, SIZE_OF[type], key);
    assert.ok(Object.keys(inShader).length <= 16, 'WebGL2 promises 16 attributes');
  });

  test(`${name}: both stages agree on every varying`, () => {
    const varyings = declared(vertexShader, 'varying');
    assert.deepEqual(declared(fragmentShader, 'varying'), varyings);
    assert.ok(Object.keys(varyings).length <= 15, 'WebGL2 promises 15 varyings');
    for (const key of Object.keys(varyings)) {
      assert.match(strip(vertexShader), new RegExp(`\\b${key}\\s*=`), `${key} is written`);
      assert.ok(strip(fragmentShader).split(new RegExp(`\\b${key}\\b`)).length > 2, `${key} is read`);
    }
  });

  test(`${name}: the text is well formed, and every included chunk exists`, () => {
    for (const code of [vertexShader, fragmentShader]) {
      const plain = strip(code);
      assert.doesNotMatch(plain, /undefined|NaN|\[object|\$\{/);
      for (const [open, close] of ['{}', '()', '[]']) assert.equal(plain.split(open).length, plain.split(close).length, `${open}${close}`);
      for (const [, chunk] of plain.matchAll(/#include\s+<(\w+)>/g)) assert.equal(typeof THREE.ShaderChunk[chunk], 'string', chunk);
      for (const word of RESERVED) assert.doesNotMatch(plain, new RegExp(`\\b${word}\\b`), `"${word}" is reserved`);
    }
    assert.match(fragmentShader, /#include <colorspace_fragment>/);
  });
}
