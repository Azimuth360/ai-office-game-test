// Protected Opus pack test. The rim light must fit three's own shaders and never cause a recompile.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { ENUMS } from '../../../src/contracts/constants.js';
import { RIM, RIM_COLORS, createRim, injectRim } from '../../../src/art/shaders/fresnel.js';

const LIT = {
  standard: () => new THREE.MeshStandardMaterial(), physical: () => new THREE.MeshPhysicalMaterial(),
  phong: () => new THREE.MeshPhongMaterial(), lambert: () => new THREE.MeshLambertMaterial(), toon: () => new THREE.MeshToonMaterial(),
};
/** What three hands to onBeforeCompile. */
const shaderFor = (name) => ({
  uniforms: { diffuse: { value: null } }, vertexShader: THREE.ShaderLib[name].vertexShader, fragmentShader: THREE.ShaderLib[name].fragmentShader,
});

test('the rim goes into every lit material, before the colour is written', () => {
  const rim = createRim();
  for (const [name, make] of Object.entries(LIT)) {
    const material = make();
    assert.equal(rim.apply(material), material);
    const shader = shaderFor(name);
    const { vertexShader } = shader;
    material.onBeforeCompile(shader, null);
    const code = shader.fragmentShader;
    assert.equal(code.split('uniform vec3 uRimColor;').length, 2, `${name} declares it once`);
    const added = code.indexOf('outgoingLight += uRimColor');
    assert.ok(added > code.indexOf('vec3 outgoingLight ='), `${name}: after the light is summed`);
    assert.ok(added < code.indexOf('#include <opaque_fragment>'), `${name}: before it is written`);
    assert.ok(added > code.indexOf('#include <normal_fragment_maps>'), `${name}: after the normal exists`);
    assert.equal(shader.vertexShader, vertexShader);
    assert.ok(shader.uniforms.diffuse, 'three keeps its own uniforms');
  }
});

test('all materials share the colour, strength and power, but not the scale', () => {
  const rim = createRim();
  const shaders = [1, 1.4].map((scale) => {
    const shader = shaderFor('standard');
    rim.apply(new THREE.MeshStandardMaterial(), { scale }).onBeforeCompile(shader, null);
    return shader;
  });
  rim.setZoom(1);
  rim.setArena('cinderkettle');
  for (const { uniforms } of shaders) {
    for (const key of ['uRimColor', 'uRimStrength', 'uRimPower']) assert.equal(uniforms[key], rim.uniforms[key]);
    assert.equal(uniforms.uRimStrength.value, RIM.strength[1]);
    assert.ok(uniforms.uRimColor.value.equals(new THREE.Color(RIM_COLORS.cinderkettle)));
  }
  assert.deepEqual(shaders.map((s) => s.uniforms.uRimScale.value), [1, 1.4]);
});

test('lit materials share one program with each other and never with an unlit one', () => {
  const rim = createRim();
  const plain = new THREE.MeshStandardMaterial();
  const a = rim.apply(new THREE.MeshStandardMaterial());
  const b = createRim().apply(new THREE.MeshStandardMaterial({ color: '#D91E2A' }), { scale: 2 });
  assert.equal(a.customProgramCacheKey(), b.customProgramCacheKey());
  assert.notEqual(a.customProgramCacheKey(), plain.customProgramCacheKey());
  const key = a.customProgramCacheKey();
  rim.setZoom(0.5);
  rim.setArena('nullspire');
  assert.equal(a.customProgramCacheKey(), key, 'a changing zoom never recompiles');
});

test('an earlier onBeforeCompile still runs, and applying twice changes nothing', () => {
  const calls = [];
  const material = new THREE.MeshLambertMaterial();
  material.onBeforeCompile = function first(shader, renderer) { calls.push([this === material, renderer]); shader.uniforms.mine = { value: 1 }; };
  const keyBefore = material.customProgramCacheKey();
  const rim = createRim();
  rim.apply(material);
  const hook = material.onBeforeCompile;
  rim.apply(material);
  assert.equal(material.onBeforeCompile, hook);
  assert.ok(material.customProgramCacheKey().includes(keyBefore), 'the earlier change stays part of the key');
  const shader = shaderFor('lambert');
  material.onBeforeCompile(shader, 'gl');
  assert.deepEqual(calls, [[true, 'gl']]);
  assert.ok(shader.uniforms.mine && shader.uniforms.uRimColor);
});

test('materials without lighting, and shaders without the marks, are refused', () => {
  const rim = createRim();
  for (const bad of [new THREE.MeshBasicMaterial(), new THREE.ShaderMaterial(), new THREE.SpriteMaterial()]) {
    assert.throws(() => rim.apply(bad), TypeError);
  }
  assert.throws(() => injectRim('void main() {}'), /common/);
  assert.throws(() => injectRim('#include <common>\nvoid main() {}'), /opaque_fragment/);
  const once = injectRim(THREE.ShaderLib.standard.fragmentShader);
  assert.ok(once.includes('uRimScale'));
});

test('the rim gets stronger and wider as the camera pulls back', () => {
  const rim = createRim();
  let strength = 0;
  let power = Infinity;
  for (let zoom = 0; zoom <= 1; zoom += 0.1) {
    rim.setZoom(zoom);
    assert.ok(rim.uniforms.uRimStrength.value > strength && rim.uniforms.uRimPower.value < power);
    strength = rim.uniforms.uRimStrength.value;
    power = rim.uniforms.uRimPower.value;
  }
  for (const [zoom, want] of [[-3, 0], [7, 1], [NaN, 0], [undefined, 0]]) {
    rim.setZoom(zoom);
    assert.equal(rim.uniforms.uRimStrength.value, RIM.strength[want]);
    assert.equal(rim.uniforms.uRimPower.value, RIM.power[want]);
  }
});

test('every arena has a bright rim colour, and an unknown one falls back', () => {
  assert.deepEqual(Object.keys(RIM_COLORS).sort(), [...ENUMS.ArenaId].sort());
  for (const hex of Object.values(RIM_COLORS)) assert.ok(new THREE.Color(hex).getHSL({}, THREE.SRGBColorSpace).l > 0.8);
  const rim = createRim();
  rim.setArena('mossgear');
  rim.setArena('somewhere');
  assert.ok(rim.uniforms.uRimColor.value.equals(new THREE.Color(RIM_COLORS.graybox)));
});
