import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';

import { getArena } from '../../../src/arenas/index.js';
import { THEMES } from '../../../src/art/themes.js';
import { createPropMaterials } from '../../../src/art/props.js';
import { V2_MANIFEST } from '../../../src/render/assets/manifest.js';
import { meshOf } from '../../../src/render/assets/index.js';
import { createRenderer } from '../../../src/render/index.js';
import {
  ARENA_SURFACES, FLOOR_TONE, createArenaArt, toneFloor,
} from '../../../src/render/arena-art.js';
import { createBackdropArt } from '../../../src/render/backdrop-art.js';
import { createDestructionView } from '../../../src/render/views/destruction.js';
import { TEAMS } from '../../../src/ui/lobby/seat-card.js';
import { makeViewContext } from '../helpers/fixtures.js';
import { createFakeGlFactory } from '../helpers/fake-gl.js';
import { backdropPointBad, triangleCount } from '../boss/helpers.js';
import { loadRealAssets } from '../assets/helpers.js';

const ALL_ARENA_IDS = [
  'mossgear', 'tidelock', 'cinderkettle', 'nullspire', 'wickwell', 'clockloft',
];
const TONED_ARENA_IDS = ['tidelock', 'wickwell'];
const CONTRAST_MIN = 1.5;
const LAB_MIN = 20;
const SIGHT_KINDS = ['normal', 'protanopia', 'deuteranopia', 'tritanopia'];
const MACHADO_FULL = Object.freeze({
  protanopia: Object.freeze([
    Object.freeze([0.152286, 1.052583, -0.204868]),
    Object.freeze([0.114503, 0.786281, 0.099216]),
    Object.freeze([-0.003882, -0.048116, 1.051998]),
  ]),
  deuteranopia: Object.freeze([
    Object.freeze([0.367322, 0.860646, -0.227968]),
    Object.freeze([0.280085, 0.672501, 0.047413]),
    Object.freeze([-0.011820, 0.042940, 0.968881]),
  ]),
  tritanopia: Object.freeze([
    Object.freeze([1.255528, -0.076749, -0.178779]),
    Object.freeze([-0.078411, 0.930809, 0.147602]),
    Object.freeze([0.004733, 0.691367, 0.303900]),
  ]),
});
const FLOOR_SAMPLES = Object.freeze({
  tidelock: Object.freeze({
    dark: Object.freeze([0.02997, 0.29731, 0.36466]),
    bright: Object.freeze([0.10105, 0.54169, 0.64261]),
  }),
  wickwell: Object.freeze({
    dark: Object.freeze([0.11656, 0.05875, 0.03510]),
    bright: Object.freeze([0.29173, 0.16826, 0.09166]),
  }),
});
const TONED_SAMPLES = Object.freeze({
  tidelock: Object.freeze({
    dark: Object.freeze([0.03532, 0.32413, 0.39569]),
    bright: Object.freeze([0.07506, 0.49156, 0.58879]),
  }),
  wickwell: Object.freeze({
    dark: Object.freeze([0.15324, 0.07832, 0.04609]),
    bright: Object.freeze([0.24022, 0.13195, 0.07398]),
  }),
});
const SHAFT_STRIPS = Object.freeze([
  Object.freeze({ centerTop: -9.5, halfTop: 0.7, halfBottom: 1.5 }),
  Object.freeze({ centerTop: -2.5, halfTop: 0.9, halfBottom: 1.9 }),
  Object.freeze({ centerTop: 5.5, halfTop: 0.7, halfBottom: 1.6 }),
]);
const SHAFT_TOP_Y = 9;
const SHAFT_BOTTOM_Y = -0.9;
const SHAFT_ROWS = 4;
const SHAFT_COLUMNS = 6;
const SHAFT_DRIFT_X = 2.6;

/** Identity comparison that never prints objects on failure. */
function assertSame(actual, expected, message) {
  assert.ok(actual === expected, message);
}

/** Asserts two numbers are within a tolerance. */
function near(actual, expected, message, slack = 1e-5) {
  assert.ok(Math.abs(actual - expected) <= slack, `${message}: ${actual} vs ${expected}`);
}

/** Asserts tracker counts are all zero. */
function assertEmptyCounts(renderer, label) {
  const counts = renderer.tracker.counts();
  assert.equal(counts.geometries, 0, `${label}: geometries`);
  assert.equal(counts.materials, 0, `${label}: materials`);
  assert.equal(counts.textures, 0, `${label}: textures`);
}

/** Counts non-overlapping occurrences of a substring. */
function countOf(text, needle) {
  let count = 0;
  let index = 0;
  while (index <= text.length) {
    const found = text.indexOf(needle, index);
    if (found === -1) break;
    count += 1;
    index = found + needle.length;
  }
  return count;
}

/** Linear RGB of a CSS colour. */
function linearFromCss(css) {
  const colour = new THREE.Color(css);
  return [colour.r, colour.g, colour.b];
}

function clamp01(value) {
  return Math.min(1, Math.max(0, value));
}

function applyMachado(matrix, rgb) {
  const out = [0, 0, 0];
  for (let row = 0; row < 3; row += 1) {
    const values = matrix[row];
    out[row] = clamp01(values[0] * rgb[0] + values[1] * rgb[1] + values[2] * rgb[2]);
  }
  return out;
}

function simulate(sight, rgb) {
  if (sight === 'normal') return [clamp01(rgb[0]), clamp01(rgb[1]), clamp01(rgb[2])];
  return applyMachado(MACHADO_FULL[sight], rgb);
}

function relativeLuminance(rgb) {
  return 0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2];
}

function contrastRatio(first, second) {
  const a = relativeLuminance(first);
  const b = relativeLuminance(second);
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

function linearRgbToLab(rgb) {
  const r = rgb[0];
  const g = rgb[1];
  const b = rgb[2];
  const x = 0.4124564 * r + 0.3575761 * g + 0.1804375 * b;
  const y = 0.2126729 * r + 0.7151522 * g + 0.0721750 * b;
  const z = 0.0193339 * r + 0.1191920 * g + 0.9503041 * b;
  const transform = (value) => (value > 216 / 24389
    ? Math.cbrt(value)
    : ((24389 / 27) * value + 16) / 116);
  const fx = transform(x / 0.95047);
  const fy = transform(y);
  const fz = transform(z / 1.08883);
  return [116 * fy - 16, 500 * (fx - fy), 200 * (fy - fz)];
}

function labDistance(first, second) {
  const a = linearRgbToLab(first);
  const b = linearRgbToLab(second);
  const dl = a[0] - b[0];
  const da = a[1] - b[1];
  const db = a[2] - b[2];
  return Math.sqrt(dl * dl + da * da + db * db);
}

/** Evaluates one warning colour list against one linear background. */
function evaluateColours(colours, background, sight) {
  const simulatedBackground = simulate(sight, background);
  let bestContrast = 0;
  let bestLab = 0;
  for (const colour of colours) {
    const simulated = simulate(sight, colour);
    bestContrast = Math.max(bestContrast, contrastRatio(simulated, simulatedBackground));
    bestLab = Math.max(bestLab, labDistance(simulated, simulatedBackground));
  }
  return {
    contrast: bestContrast,
    lab: bestLab,
    passes: bestContrast >= CONTRAST_MIN || bestLab >= LAB_MIN,
  };
}

/** Collects colour and active emissive channels from a material. */
function materialColours(material) {
  const out = [];
  for (const entry of Array.isArray(material) ? material : [material]) {
    if (!entry) continue;
    if (entry.color) out.push([entry.color.r, entry.color.g, entry.color.b]);
    if (entry.emissive) {
      const sum = entry.emissive.r + entry.emissive.g + entry.emissive.b;
      const intensity = entry.emissiveIntensity;
      if (sum > 1e-9 && (!Number.isFinite(intensity) || intensity > 0)) {
        out.push([entry.emissive.r, entry.emissive.g, entry.emissive.b]);
      }
    }
  }
  return out;
}

/** Reads the live mine trigger ring material colour from the destruction view. */
function triggerRingColours() {
  const context = makeViewContext();
  const view = createDestructionView(context.ctx);
  try {
    view.load(getArena('wickwell'), THEMES.wickwell);
    let material = null;
    view.root.traverse((node) => {
      if (material) return;
      if (node.isMesh === true && node.userData?.type === 'propRing') {
        material = node.material;
      }
    });
    assert.ok(material, 'wickwell mine trigger ring material exists');
    return materialColours(material);
  } finally {
    view.dispose();
    context.dispose();
  }
}

/** Lists distinct textures referenced by a material. */
function texturesOf(material) {
  const seen = new Set();
  const out = [];
  for (const key of Object.keys(material)) {
    const value = material[key];
    if (value && value.isTexture === true && !seen.has(value)) {
      seen.add(value);
      out.push(value);
    }
  }
  return out;
}

/** Builds a manifest holding only the named backdrop assets. */
function backdropManifest(ids) {
  const wanted = new Set(ids.map((id) => `${id}.backdrop`));
  return {
    version: 1,
    assets: V2_MANIFEST.assets.filter((entry) => wanted.has(entry.id)),
  };
}

test('FLOOR_TONE is frozen for the two arenas and toneFloor matches the measured samples', () => {
  assert.ok(Object.isFrozen(FLOOR_TONE), 'FLOOR_TONE is frozen');
  assert.deepEqual(Object.keys(FLOOR_TONE).sort(), ['tidelock', 'wickwell']);
  for (const id of TONED_ARENA_IDS) {
    assert.ok(Object.isFrozen(FLOOR_TONE[id]), `${id}: tone is frozen`);
  }
  assert.equal(FLOOR_TONE.tidelock.gain, 0.98);
  assert.equal(FLOOR_TONE.tidelock.low, 0.8);
  assert.equal(FLOOR_TONE.tidelock.high, 0.35);
  assert.equal(FLOOR_TONE.wickwell.gain, 1);
  assert.equal(FLOOR_TONE.wickwell.low, 0.55);
  assert.equal(FLOOR_TONE.wickwell.high, 0.45);
  for (const id of ALL_ARENA_IDS) {
    if (TONED_ARENA_IDS.includes(id)) continue;
    assert.equal(FLOOR_TONE[id], undefined, `${id}: no floor tone`);
  }
  for (const id of TONED_ARENA_IDS) {
    const mean = linearFromCss(THEMES[id].floorA);
    for (const brightness of ['dark', 'bright']) {
      const result = toneFloor(FLOOR_SAMPLES[id][brightness], mean, FLOOR_TONE[id]);
      const expected = TONED_SAMPLES[id][brightness];
      assert.equal(result.length, 3, `${id} ${brightness}: three channels`);
      for (let i = 0; i < 3; i += 1) {
        near(result[i], expected[i], `${id} ${brightness} channel ${i}`, 0.0001);
      }
    }
  }
});

test('the eight toned warning pairs miss before the correction and pass after it', () => {
  const teamMoonColour = new THREE.Color(TEAMS[1].colour);
  const teamMoon = [[teamMoonColour.r, teamMoonColour.g, teamMoonColour.b]];
  const mineArmed = materialColours(createPropMaterials('mine', THEMES.wickwell).armed);
  const triggerRing = triggerRingColours();
  const pairs = [
    {
      label: 'tidelock bright floorA team Moon deuteranopia',
      arena: 'tidelock', brightness: 'bright', floor: 'floorA',
      colours: teamMoon, sight: 'deuteranopia',
    },
    {
      label: 'tidelock bright floorB team Moon protanopia',
      arena: 'tidelock', brightness: 'bright', floor: 'floorB',
      colours: teamMoon, sight: 'protanopia',
    },
    {
      label: 'wickwell bright floorA trigger ring protanopia',
      arena: 'wickwell', brightness: 'bright', floor: 'floorA',
      colours: triggerRing, sight: 'protanopia',
    },
    {
      label: 'wickwell bright floorB trigger ring protanopia',
      arena: 'wickwell', brightness: 'bright', floor: 'floorB',
      colours: triggerRing, sight: 'protanopia',
    },
    ...SIGHT_KINDS.map((sight) => ({
      label: `wickwell dark floorB armed mine ${sight}`,
      arena: 'wickwell', brightness: 'dark', floor: 'floorB',
      colours: mineArmed, sight,
    })),
  ];
  assert.equal(pairs.length, 8, 'eight warning pairs');
  for (const pair of pairs) {
    const mean = linearFromCss(THEMES[pair.arena].floorA);
    const floorB = linearFromCss(THEMES[pair.arena].floorB);
    const ratio = [floorB[0] / mean[0], floorB[1] / mean[1], floorB[2] / mean[2]];
    const raw = FLOOR_SAMPLES[pair.arena][pair.brightness];
    const toned = toneFloor(raw, mean, FLOOR_TONE[pair.arena]);
    const backgroundOf = (rgb, key) => (key === 'floorA'
      ? rgb
      : [rgb[0] * ratio[0], rgb[1] * ratio[1], rgb[2] * ratio[2]]);
    const before = evaluateColours(
      pair.colours, backgroundOf(raw, pair.floor), pair.sight,
    );
    const after = evaluateColours(
      pair.colours, backgroundOf(toned, pair.floor), pair.sight,
    );
    assert.equal(before.passes, false,
      `${pair.label}: misses before (${before.contrast.toFixed(3)}, ${before.lab.toFixed(2)})`);
    assert.equal(after.passes, true,
      `${pair.label}: passes after (${after.contrast.toFixed(3)}, ${after.lab.toFixed(2)})`);
  }
});

test('floor tone shader inserts the arithmetic once between map and tint', async () => {
  for (const id of TONED_ARENA_IDS) {
    const cache = await loadRealAssets({
      version: 1,
      assets: V2_MANIFEST.assets.filter((entry) => entry.id === `${id}.kit`),
    });
    cache.latch();
    const arena = getArena(id);
    const art = createArenaArt(arena, cache, THEMES[id]);
    assert.ok(art && art.floor, `${id}: floor art`);
    const floorNode = meshOf(cache, ARENA_SURFACES[id].floor.asset,
      ARENA_SURFACES[id].floor.mesh);
    const source = floorNode.material;
    const material = art.floor.material;
    assert.ok(material !== source, `${id}: floor material is a clone`);
    assert.equal(typeof material.customProgramCacheKey, 'function',
      `${id}: custom program cache key`);
    const key = material.customProgramCacheKey();
    assert.ok(typeof key === 'string' && key.length > 0, `${id}: cache key string`);
    assert.ok(key !== source.customProgramCacheKey(), `${id}: cache key differs from asset`);

    const shader = {
      uniforms: {},
      vertexShader: THREE.ShaderLib.standard.vertexShader,
      fragmentShader: THREE.ShaderLib.standard.fragmentShader,
    };
    material.onBeforeCompile(shader, null);
    assert.equal(shader.vertexShader, THREE.ShaderLib.standard.vertexShader,
      `${id}: vertex shader unchanged`);
    const marker = 'float floorToneT = smoothstep(-0.02, 0.02, floorToneLuma);';
    assert.equal(countOf(shader.fragmentShader, marker), 1, `${id}: tone code once`);
    const mapAt = shader.fragmentShader.indexOf('#include <map_fragment>');
    const codeAt = shader.fragmentShader.indexOf(marker);
    const tintAt = shader.fragmentShader.indexOf('#include <color_fragment>');
    assert.ok(mapAt >= 0 && codeAt > mapAt, `${id}: tone code is after the map`);
    assert.ok(tintAt > codeAt, `${id}: tone code is before the tint`);
    assert.ok(shader.fragmentShader.includes('#include <map_fragment>\n{'),
      `${id}: tone code starts right after the map`);
    for (const declaration of [
      'uniform vec3 uFloorToneMean;',
      'uniform float uFloorToneGain;',
      'uniform float uFloorToneLow;',
      'uniform float uFloorToneHigh;',
    ]) {
      assert.equal(countOf(shader.fragmentShader, declaration), 1,
        `${id}: ${declaration} declared once`);
    }
    const mean = linearFromCss(THEMES[id].floorA);
    const tone = FLOOR_TONE[id];
    const meanUniform = shader.uniforms.uFloorToneMean;
    assert.ok(meanUniform && meanUniform.value, `${id}: mean uniform present`);
    near(meanUniform.value.x, mean[0], `${id}: mean r`);
    near(meanUniform.value.y, mean[1], `${id}: mean g`);
    near(meanUniform.value.z, mean[2], `${id}: mean b`);
    assert.ok(shader.uniforms.uFloorToneGain && shader.uniforms.uFloorToneLow
      && shader.uniforms.uFloorToneHigh, `${id}: tone uniforms present`);
    assert.equal(shader.uniforms.uFloorToneGain.value, tone.gain, `${id}: tone gain`);
    assert.equal(shader.uniforms.uFloorToneLow.value, tone.low, `${id}: tone low`);
    assert.equal(shader.uniforms.uFloorToneHigh.value, tone.high, `${id}: tone high`);

    const bare = THREE.ShaderLib.standard.fragmentShader
      .replace('#include <map_fragment>', '// map chunk removed');
    assert.ok(!bare.includes('#include <map_fragment>'), `${id}: bare shader has no mark`);
    const bareShader = {
      uniforms: {},
      vertexShader: THREE.ShaderLib.standard.vertexShader,
      fragmentShader: bare,
    };
    material.onBeforeCompile(bareShader, null);
    assert.equal(bareShader.fragmentShader, bare, `${id}: no mark leaves text unchanged`);
    assert.equal(countOf(bareShader.fragmentShader, marker), 0, `${id}: no tone code inserted`);

    art.dispose();
    cache.dispose();
  }
});

test('the floor clone shares textures, leaves the asset untouched and disposes once', async () => {
  const cache = await loadRealAssets();
  cache.latch();
  for (const id of ALL_ARENA_IDS) {
    const arena = getArena(id);
    const spec = ARENA_SURFACES[id];
    const floorNode = meshOf(cache, spec.floor.asset, spec.floor.mesh);
    const wallNode = meshOf(cache, spec.wall.asset, spec.wall.mesh);
    const sourceFloor = floorNode.material;
    const sourceWall = wallNode.material;
    const before = {
      map: sourceFloor.map,
      normalMap: sourceFloor.normalMap,
      normalScaleX: sourceFloor.normalScale.x,
      normalScaleY: sourceFloor.normalScale.y,
      color: sourceFloor.color.getHexString(),
      roughness: sourceFloor.roughness,
      metalness: sourceFloor.metalness,
      onBeforeCompile: sourceFloor.onBeforeCompile,
      customProgramCacheKey: sourceFloor.customProgramCacheKey,
    };
    const sourceTextures = texturesOf(sourceFloor);
    let textureEvents = 0;
    for (const texture of sourceTextures) {
      texture.addEventListener('dispose', () => { textureEvents += 1; });
    }
    let sourceDisposals = 0;
    sourceFloor.addEventListener('dispose', () => { sourceDisposals += 1; });

    const art = createArenaArt(arena, cache, THEMES[id]);
    assert.ok(art && art.floor && art.wall, `${id}: floor and wall art`);
    assertSame(art.wall.material, sourceWall, `${id}: wall uses the asset material`);
    if (TONED_ARENA_IDS.includes(id)) {
      const clone = art.floor.material;
      assert.ok(clone !== sourceFloor, `${id}: floor material is a clone`);
      assertSame(clone.map, sourceFloor.map, `${id}: clone shares map`);
      assertSame(clone.normalMap, sourceFloor.normalMap, `${id}: clone shares normalMap`);
      near(clone.normalScale.x, sourceFloor.normalScale.x, `${id}: clone normalScale x`);
      near(clone.normalScale.y, sourceFloor.normalScale.y, `${id}: clone normalScale y`);
      assert.equal(texturesOf(clone).length, sourceTextures.length,
        `${id}: clone references the same textures`);
      let cloneDisposals = 0;
      clone.addEventListener('dispose', () => { cloneDisposals += 1; });
      art.dispose();
      art.dispose();
      assert.equal(cloneDisposals, 1, `${id}: clone disposed once`);
      assert.equal(sourceDisposals, 0, `${id}: asset material untouched`);
      assert.equal(textureEvents, 0, `${id}: no texture disposed`);
      assertSame(sourceFloor.map, before.map, `${id}: asset map identity unchanged`);
      assertSame(sourceFloor.normalMap, before.normalMap,
        `${id}: asset normalMap identity unchanged`);
      near(sourceFloor.normalScale.x, before.normalScaleX, `${id}: asset normalScale x`);
      near(sourceFloor.normalScale.y, before.normalScaleY, `${id}: asset normalScale y`);
      assert.equal(sourceFloor.color.getHexString(), before.color,
        `${id}: asset colour unchanged`);
      near(sourceFloor.roughness, before.roughness, `${id}: asset roughness unchanged`);
      near(sourceFloor.metalness, before.metalness, `${id}: asset metalness unchanged`);
      assertSame(sourceFloor.onBeforeCompile, before.onBeforeCompile,
        `${id}: asset onBeforeCompile unchanged`);
      assertSame(sourceFloor.customProgramCacheKey, before.customProgramCacheKey,
        `${id}: asset cache key unchanged`);
    } else {
      assertSame(art.floor.material, sourceFloor, `${id}: floor uses the asset material`);
      art.dispose();
      art.dispose();
      assert.equal(sourceDisposals, 0, `${id}: asset material untouched`);
      assert.equal(textureEvents, 0, `${id}: no texture disposed`);
    }
  }
  cache.dispose();
});

test('Clockloft shafts stay outside, fade at edges and exist only in V2', async () => {
  const arena = getArena('clockloft');
  const cache = await loadRealAssets(backdropManifest(['clockloft']));
  cache.latch();
  const renderer = createRenderer({
    glFactory: createFakeGlFactory().factory, assets: cache,
  });
  renderer.loadArena(arena);
  const root = renderer.backdropRoot;
  assert.ok(root, 'clockloft V2 backdrop root');
  assert.equal(root.userData.art, 'v2', 'clockloft backdrop is V2');
  const shafts = root.getObjectByName('backdrop:clockloft:shafts');
  assert.ok(shafts && shafts.isMesh === true, 'clockloft shafts mesh exists');
  assertSame(shafts.parent, root, 'shafts hang under the backdrop root');
  assert.equal(shafts.name, 'backdrop:clockloft:shafts');
  assert.equal(shafts.renderOrder, 1, 'shafts render order');
  assert.equal(shafts.castShadow, false, 'shafts cast no shadow');
  assert.equal(shafts.receiveShadow, false, 'shafts receive no shadow');
  const material = shafts.material;
  assert.ok(material && material.isMeshBasicMaterial === true, 'shafts basic material');
  const expectedColour = new THREE.Color('#FFF6DE');
  near(material.color.r, expectedColour.r, 'shafts colour r');
  near(material.color.g, expectedColour.g, 'shafts colour g');
  near(material.color.b, expectedColour.b, 'shafts colour b');
  assert.equal(material.vertexColors, true, 'shafts vertex colours');
  assert.equal(material.transparent, true, 'shafts transparent');
  assert.equal(material.opacity, 0.6, 'shafts opacity');
  assert.equal(material.depthWrite, false, 'shafts depthWrite');
  assert.equal(material.side, THREE.DoubleSide, 'shafts double sided');
  assert.equal(material.fog, false, 'shafts ignore fog');
  assert.equal(triangleCount([shafts]), 144, 'shafts triangle count');
  const position = shafts.geometry.getAttribute('position');
  const colour = shafts.geometry.getAttribute('color');
  assert.ok(position && colour, 'shafts position and colour attributes');
  assert.equal(colour.itemSize, 4, 'shafts RGBA colour attribute');
  assert.equal(position.count, colour.count, 'shafts colour per vertex');
  root.updateMatrixWorld(true);
  const tValues = SHAFT_STRIPS.map(() => []);
  const aValues = SHAFT_STRIPS.map(() => []);
  const combos = SHAFT_STRIPS.map(() => new Set());
  let edgeLeft = 0;
  let edgeRight = 0;
  let minY = Infinity;
  let maxY = -Infinity;
  const world = new THREE.Vector3();
  for (let i = 0; i < position.count; i += 1) {
    const x = position.getX(i);
    const y = position.getY(i);
    const z = position.getZ(i);
    minY = Math.min(minY, y);
    maxY = Math.max(maxY, y);
    near(colour.getX(i), 1, `vertex ${i} white r`);
    near(colour.getY(i), 1, `vertex ${i} white g`);
    near(colour.getZ(i), 1, `vertex ${i} white b`);
    near(z, arena.boundsMin.z - 2.2, `vertex ${i} shaft z`, 1e-5);
    const t = (SHAFT_TOP_Y - y) / (SHAFT_TOP_Y - SHAFT_BOTTOM_Y);
    assert.ok(t >= -1e-6 && t <= 1 + 1e-6, `vertex ${i} t within 0..1`);
    let stripIndex = 0;
    let stripA = 0;
    let bestDistance = Infinity;
    for (let s = 0; s < SHAFT_STRIPS.length; s += 1) {
      const strip = SHAFT_STRIPS[s];
      const centerX = strip.centerTop + SHAFT_DRIFT_X * t;
      const halfWidth = strip.halfTop + (strip.halfBottom - strip.halfTop) * t;
      const a = (x - centerX) / halfWidth;
      if (Math.abs(x - centerX) < bestDistance) {
        bestDistance = Math.abs(x - centerX);
        stripIndex = s;
        stripA = a;
      }
    }
    assert.ok(Math.abs(stripA) <= 1 + 1e-5, `vertex ${i} inside a strip`);
    const alpha = colour.getW(i);
    const expectedAlpha = (1 - stripA * stripA)
      * Math.sin(Math.PI * (0.12 + 0.8 * t));
    near(alpha, expectedAlpha, `vertex ${i} alpha`, 1e-5);
    if (Math.abs(stripA + 1) <= 1e-5) {
      edgeLeft += 1;
      near(alpha, 0, `vertex ${i} left edge alpha`, 1e-5);
    }
    if (Math.abs(stripA - 1) <= 1e-5) {
      edgeRight += 1;
      near(alpha, 0, `vertex ${i} right edge alpha`, 1e-5);
    }
    tValues[stripIndex].push(Math.round(t * 10000) / 10000);
    aValues[stripIndex].push(Math.round(stripA * 10000) / 10000);
    combos[stripIndex].add(`${Math.round(t * 10000)}|${Math.round(stripA * 10000)}`);
    world.set(x, y, z).applyMatrix4(shafts.matrixWorld);
    assert.equal(backdropPointBad(world, arena), false,
      `vertex ${i} outside forbidden backdrop volume`);
  }
  assert.ok(edgeLeft > 0 && edgeRight > 0, 'both shaft edges are present');
  near(minY, SHAFT_BOTTOM_Y, 'shaft bottom y');
  near(maxY, SHAFT_TOP_Y, 'shaft top y');
  for (let s = 0; s < SHAFT_STRIPS.length; s += 1) {
    const uniqueT = [...new Set(tValues[s])].sort((a, b) => a - b);
    const uniqueA = [...new Set(aValues[s])].sort((a, b) => a - b);
    assert.equal(uniqueT.length, SHAFT_ROWS + 1, `strip ${s}: row count`);
    assert.equal(uniqueA.length, SHAFT_COLUMNS + 1, `strip ${s}: column count`);
    for (let row = 0; row <= SHAFT_ROWS; row += 1) {
      near(uniqueT[row], row / SHAFT_ROWS, `strip ${s} row ${row}`);
    }
    for (let column = 0; column <= SHAFT_COLUMNS; column += 1) {
      near(uniqueA[column], -1 + 2 * (column / SHAFT_COLUMNS),
        `strip ${s} column ${column}`, 1e-4);
    }
    assert.equal(combos[s].size, (SHAFT_ROWS + 1) * (SHAFT_COLUMNS + 1),
      `strip ${s}: every row and column combination`);
  }

  let geometryDisposals = 0;
  let materialDisposals = 0;
  shafts.geometry.addEventListener('dispose', () => { geometryDisposals += 1; });
  shafts.material.addEventListener('dispose', () => { materialDisposals += 1; });
  renderer.backdrop.dispose();
  renderer.backdrop.dispose();
  assert.equal(geometryDisposals, 1, 'shafts geometry disposed once');
  assert.equal(materialDisposals, 1, 'shafts material disposed once');
  renderer.dispose();
  assertEmptyCounts(renderer, 'clockloft shafts after dispose');

  const otherIds = ['tidelock', 'cinderkettle', 'nullspire', 'wickwell'];
  const otherCache = await loadRealAssets(backdropManifest(otherIds));
  otherCache.latch();
  const otherRenderer = createRenderer({
    glFactory: createFakeGlFactory().factory, assets: otherCache,
  });
  for (const id of otherIds) {
    otherRenderer.loadArena(getArena(id));
    const otherRoot = otherRenderer.backdropRoot;
    assert.ok(otherRoot, `${id}: V2 backdrop root`);
    assertSame(otherRoot.getObjectByName(`backdrop:${id}:shafts`), undefined,
      `${id}: no shafts mesh`);
    let shaftNodes = 0;
    otherRenderer.scene.traverse((node) => {
      if (typeof node?.name === 'string' && node.name.includes('shafts')) shaftNodes += 1;
    });
    assert.equal(shaftNodes, 0, `${id}: scene has no shaft node`);
  }
  otherRenderer.dispose();
  assertEmptyCounts(otherRenderer, 'other arenas after dispose');

  const v1Renderer = createRenderer({ glFactory: createFakeGlFactory().factory });
  v1Renderer.loadArena(arena);
  assert.ok(v1Renderer.backdropRoot, 'clockloft V1 backdrop root');
  assertSame(v1Renderer.backdropRoot.getObjectByName('backdrop:clockloft:shafts'),
    undefined, 'clockloft V1 has no shafts mesh');
  let v1ShaftNodes = 0;
  v1Renderer.scene.traverse((node) => {
    if (typeof node?.name === 'string' && node.name.includes('shafts')) v1ShaftNodes += 1;
  });
  assert.equal(v1ShaftNodes, 0, 'clockloft V1 scene has no shaft node');
  v1Renderer.dispose();
  assertEmptyCounts(v1Renderer, 'clockloft V1 after dispose');

  const missingCache = await loadRealAssets({
    version: 1,
    assets: V2_MANIFEST.assets.filter((entry) => entry.id !== 'clockloft.backdrop'),
  });
  missingCache.latch();
  assertSame(createBackdropArt({ arena, assets: missingCache }), null,
    'missing backdrop asset gives no V2 backdrop');
  const missingRenderer = createRenderer({
    glFactory: createFakeGlFactory().factory, assets: missingCache,
  });
  missingRenderer.loadArena(arena);
  assert.ok(missingRenderer.backdropRoot, 'clockloft missing backdrop keeps V1 backdrop');
  assert.ok(missingRenderer.backdropRoot.userData.art !== 'v2',
    'clockloft missing backdrop falls back to V1');
  assertSame(missingRenderer.backdropRoot.getObjectByName('backdrop:clockloft:shafts'),
    undefined, 'clockloft missing backdrop has no shafts mesh');
  let missingShaftNodes = 0;
  missingRenderer.scene.traverse((node) => {
    if (typeof node?.name === 'string' && node.name.includes('shafts')) missingShaftNodes += 1;
  });
  assert.equal(missingShaftNodes, 0, 'clockloft missing backdrop scene has no shaft node');
  missingRenderer.dispose();
  assertEmptyCounts(missingRenderer, 'clockloft missing backdrop after dispose');
});

test('all six arenas load twice with constant tracker counts and clean disposal', async () => {
  const cache = await loadRealAssets();
  cache.latch();
  const renderer = createRenderer({
    glFactory: createFakeGlFactory().factory, assets: cache,
  });
  const firstCounts = new Map();
  for (const id of ALL_ARENA_IDS) {
    renderer.loadArena(getArena(id));
    const counts = renderer.tracker.counts();
    firstCounts.set(id, [counts.geometries, counts.materials, counts.textures]);
    if (id !== 'mossgear') {
      assert.ok(renderer.backdropRoot, `${id}: backdrop root present`);
    }
    if (id === 'clockloft') {
      assert.ok(renderer.backdropRoot.getObjectByName('backdrop:clockloft:shafts'),
        'clockloft: shafts present in full cache');
    }
  }
  for (const id of ALL_ARENA_IDS) {
    renderer.loadArena(getArena(id));
    const counts = renderer.tracker.counts();
    assert.deepEqual(
      [counts.geometries, counts.materials, counts.textures],
      firstCounts.get(id),
      `${id}: tracker counts stay constant on reload`,
    );
    if (id !== 'mossgear') {
      assert.ok(renderer.backdropRoot, `${id}: backdrop root present on reload`);
    }
    if (id === 'clockloft') {
      assert.ok(renderer.backdropRoot.getObjectByName('backdrop:clockloft:shafts'),
        'clockloft: shafts present on reload');
    }
  }
  renderer.dispose();
  assertEmptyCounts(renderer, 'six arenas after dispose');
});
