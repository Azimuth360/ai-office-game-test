// R6E: armed mines use a readable body colour on dark floors without changing
// any other prop material, finish, name or userData.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';

import { PROPS } from '../../../src/contracts/constants.js';
import { getArena, listArenas } from '../../../src/arenas/index.js';
import { THEMES } from '../../../src/art/themes.js';
import {
  createPropMaterials, mineBodyColour,
} from '../../../src/art/props.js';
import { createDestructionView } from '../../../src/render/views/destruction.js';
import {
  cloneState, makeConfig, makeState, makeViewContext,
} from '../helpers/fixtures.js';

const ALL_ARENAS = Object.freeze(['graybox', ...listArenas()]);
const DARK_FLOOR_ARENAS = Object.freeze(['cinderkettle', 'nullspire']);
const STEEL = '#9AA3B5';
const FASCIA_FALLBACK = '#4F5A5E';
const EPSILON = 1e-6;

/** Returns linear RGB channels for a CSS colour. */
function linearFromCss(css) {
  const colour = new THREE.Color(css);
  return [colour.r, colour.g, colour.b];
}

/** Returns the linear RGB channels of a THREE colour-like value. */
function linearChannels(colour) {
  return [colour.r, colour.g, colour.b];
}

/** Asserts two colours match in linear RGB. */
function assertColourEqual(actual, expectedCss, message) {
  const expected = linearFromCss(expectedCss);
  assert.equal(actual.length, 3);
  for (let i = 0; i < 3; i++) {
    assert.ok(
      Number.isFinite(actual[i]) && Math.abs(actual[i] - expected[i]) < EPSILON,
      `${message}: channel ${i} expected ${expected[i]} got ${actual[i]}`,
    );
  }
}

/** WCAG relative luminance of linear RGB. */
function relativeLuminance(rgb) {
  return 0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2];
}

/** WCAG contrast ratio between two linear RGB colours. */
function contrastRatio(first, second) {
  const a = relativeLuminance(first);
  const b = relativeLuminance(second);
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

/** Converts linear RGB to CIE Lab. */
function linearRgbToLab(rgb) {
  const [r, g, b] = rgb;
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

/** Euclidean distance in CIE Lab. */
function labDistance(first, second) {
  const a = linearRgbToLab(first);
  const b = linearRgbToLab(second);
  const dl = a[0] - b[0];
  const da = a[1] - b[1];
  const db = a[2] - b[2];
  return Math.sqrt(dl * dl + da * da + db * db);
}

/** Multiplies every channel of a linear RGB colour by a factor. */
function scaleRgb(rgb, factor) {
  return [rgb[0] * factor, rgb[1] * factor, rgb[2] * factor];
}

test('mineBodyColour keeps fascia on light floors and uses steel on the two dark arenas', () => {
  assert.equal(ALL_ARENAS.length, 7);
  for (const id of ALL_ARENAS) {
    const theme = THEMES[id];
    const expected = DARK_FLOOR_ARENAS.includes(id) ? STEEL : theme.fascia;
    assert.equal(
      mineBodyColour(theme), expected,
      `${id}: expected ${expected} from the theme or the light steel rule`,
    );
  }
});

test('the armed mine uses mineBodyColour while barrel, crystal and primed colours stay fixed', () => {
  const baseline = {
    mine: createPropMaterials('mine', THEMES.graybox),
    barrel: createPropMaterials('barrel', THEMES.graybox),
    crystal: createPropMaterials('crystal', THEMES.graybox),
  };
  assertColourEqual(linearChannels(baseline.mine.primed.color), '#6B3434', 'mine primed base colour');
  assertColourEqual(linearChannels(baseline.mine.primed.emissive), '#FF3B2F', 'mine primed emissive');
  assertColourEqual(linearChannels(baseline.barrel.primed.color), '#D9A15B', 'barrel primed base colour');
  assertColourEqual(linearChannels(baseline.barrel.primed.emissive), '#FF8A2B', 'barrel primed emissive');
  assertColourEqual(linearChannels(baseline.crystal.primed.color), '#FFF2A8', 'crystal primed base colour');
  assertColourEqual(linearChannels(baseline.crystal.primed.emissive), '#FFE066', 'crystal primed emissive');

  for (const id of ALL_ARENAS) {
    const theme = THEMES[id];
    const mine = createPropMaterials('mine', theme);
    assertColourEqual(
      linearChannels(mine.armed.color), mineBodyColour(theme),
      `${id}: armed mine takes mineBodyColour`,
    );
    assert.equal(mine.armed.roughness, 0.66);
    assert.equal(mine.armed.metalness, 0.5);
    assert.equal(mine.primed.roughness, 0.4);
    assert.equal(mine.primed.metalness, 0.35);
    assert.equal(mine.armed.name, 'prop:mine:armed');
    assert.equal(mine.primed.name, 'prop:mine:primed');
    assert.deepEqual(mine.armed.userData, { part: 'prop', kind: 'mine', status: 'armed' });
    assert.deepEqual(mine.primed.userData, { part: 'prop', kind: 'mine', status: 'primed' });

    const barrel = createPropMaterials('barrel', theme);
    const crystal = createPropMaterials('crystal', theme);
    assertColourEqual(
      linearChannels(barrel.armed.color), theme.trim,
      `${id}: armed barrel still uses theme trim`,
    );
    assertColourEqual(
      linearChannels(crystal.armed.color), theme.sky,
      `${id}: armed crystal still uses theme sky`,
    );

    for (const [label, pair] of [['mine', mine], ['barrel', barrel], ['crystal', crystal]]) {
      const reference = baseline[label];
      for (const channel of ['color', 'emissive']) {
        const actual = linearChannels(pair.primed[channel]);
        const expected = linearChannels(reference.primed[channel]);
        for (let index = 0; index < 3; index++) {
          assert.ok(
            Number.isFinite(actual[index]) && Math.abs(actual[index] - expected[index]) < EPSILON,
            `${id}: ${label} primed ${channel} matches across themes`,
          );
        }
      }
    }
  }
});

test('after the metal light share the mine still clears 1.5 contrast on both Nullspire floors', () => {
  const theme = THEMES.nullspire;
  const mine = createPropMaterials('mine', theme).armed;
  const mineSurface = scaleRgb(linearChannels(mine.color), 1 - mine.metalness);
  const ratios = {};
  for (const floorKey of ['floorA', 'floorB']) {
    const floorSurface = scaleRgb(linearFromCss(theme[floorKey]), 0.98);
    ratios[floorKey] = contrastRatio(mineSurface, floorSurface);
    assert.ok(
      ratios[floorKey] >= 1.5,
      `${floorKey}: light-shared mine contrast ${ratios[floorKey]} must be at least 1.5`,
    );
  }
  assert.ok(
    Math.abs(ratios.floorA - 2.78) < 0.01,
    `floorA light-shared contrast measured ${ratios.floorA}, expected about 2.78`,
  );
});

test('an armed mine is distinguishable from a primed mine on every arena', () => {
  for (const id of ALL_ARENAS) {
    const pair = createPropMaterials('mine', THEMES[id]);
    const armed = scaleRgb(linearChannels(pair.armed.color), 1 - pair.armed.metalness);
    const primedBase = linearChannels(pair.primed.color);
    const contrast = contrastRatio(armed, primedBase);
    const lab = labDistance(armed, primedBase);
    assert.ok(
      contrast >= 1.5 || lab >= 20,
      `${id}: armed vs primed contrast ${contrast} / Lab ${lab} is too close`,
    );
  }
});

test('missing and partial themes fall back like before without NaN or an error', () => {
  for (const theme of [null, undefined, {}]) {
    assert.equal(mineBodyColour(theme), FASCIA_FALLBACK);
    const pair = createPropMaterials('mine', theme);
    assertColourEqual(linearChannels(pair.armed.color), FASCIA_FALLBACK, 'missing theme mine');
    assertColourEqual(
      linearChannels(createPropMaterials('barrel', theme).armed.color), '#C5CEC9',
      'missing theme barrel fallback',
    );
    assertColourEqual(
      linearChannels(createPropMaterials('crystal', theme).armed.color), '#8ED4FF',
      'missing theme crystal fallback',
    );
  }
  const onlyFascia = { fascia: THEMES.wickwell.fascia };
  assert.equal(mineBodyColour(onlyFascia), THEMES.wickwell.fascia);
  const pair = createPropMaterials('mine', onlyFascia);
  assertColourEqual(
    linearChannels(pair.armed.color), THEMES.wickwell.fascia,
    'fascia-only theme keeps today fascia',
  );
  for (const material of [pair.armed, pair.primed]) {
    for (const channel of linearChannels(material.color)) {
      assert.ok(Number.isFinite(channel), 'partial theme colour channel is finite');
    }
  }
});

test('Nullspire mines show steel, primed and back, and dynamic mines keep it in the batch', () => {
  const arena = getArena('nullspire');
  const theme = THEMES.nullspire;
  const expected = mineBodyColour(theme);
  const pair = createPropMaterials('mine', theme);
  assert.equal(expected, STEEL);
  const context = makeViewContext();
  context.shadows.dispose();
  const view = createDestructionView(context.ctx);
  try {
    view.load(arena, theme);
    const config = makeConfig(arena);
    const base = makeState(config);
    base.tick = 10;
    view.update({ prev: null, curr: base, alpha: 1, events: [], dtMs: 16 });

    const mineId = arena.props.find((prop) => prop.kind === 'mine').id;
    const mineMesh = view.root.getObjectByName(`prop:${mineId}`);
    assert.ok(mineMesh && mineMesh.visible, 'static mine is drawn armed');
    assertColourEqual(linearChannels(mineMesh.material.color), expected, 'static armed mine');
    assert.equal(mineMesh.material.name, 'prop:mine:armed');
    const armedMaterial = mineMesh.material;

    const primed = cloneState(base);
    primed.tick = 11;
    primed.props = primed.props.map((prop) => (
      prop.id === mineId ? { ...prop, status: 'primed', ticks: 5 } : prop
    ));
    view.update({ prev: base, curr: primed, alpha: 1, events: [], dtMs: 16 });
    assertColourEqual(
      linearChannels(mineMesh.material.color),
      `#${pair.primed.color.getHexString()}`,
      'static mine turns primed',
    );
    assert.equal(mineMesh.material.name, 'prop:mine:primed');
    assert.notEqual(mineMesh.material, armedMaterial);
    const primedMaterial = mineMesh.material;

    const back = cloneState(base);
    back.tick = 12;
    view.update({ prev: primed, curr: back, alpha: 1, events: [], dtMs: 16 });
    assertColourEqual(linearChannels(mineMesh.material.color), expected, 'static mine returns armed');
    assert.equal(mineMesh.material, armedMaterial);
    assert.notEqual(mineMesh.material, primedMaterial);

    const appeared = cloneState(back);
    appeared.tick = 13;
    appeared.props.push({
      id: 900, kind: 'mine', pos: { x: 2, y: 0, z: -2 }, status: 'armed', ticks: 0,
    });
    view.update({ prev: back, curr: appeared, alpha: 1, events: [], dtMs: 16 });
    const appearedMesh = view.root.getObjectByName('prop:900');
    assert.ok(appearedMesh && appearedMesh.visible, 'dynamic mine is drawn individually');
    assertColourEqual(
      linearChannels(appearedMesh.material.color), expected,
      'dynamic armed mine takes the new colour',
    );
    assert.equal(appearedMesh.material, armedMaterial);

    const crowded = cloneState(appeared);
    crowded.tick = 14;
    for (let i = 0; i < 8; i++) {
      crowded.props.push({
        id: 901 + i,
        kind: 'barrel',
        pos: { x: -8 + i * 2, y: 0, z: 5 },
        status: 'armed',
        ticks: 0,
      });
    }
    view.update({ prev: appeared, curr: crowded, alpha: 1, events: [], dtMs: 16 });
    let armedBatch = null;
    view.root.traverse((node) => {
      if (node.isMesh && node.userData?.type === 'propBatch'
        && node.userData.status === 'armed') armedBatch = node;
    });
    assert.ok(armedBatch && armedBatch.visible, 'crowded dynamic props draw through the armed batch');
    assert.equal(armedBatch.count, 9, 'all nine extra armed props are batched');
    const mineIndex = Object.keys(PROPS).indexOf('mine');
    const info = armedBatch._geometryInfo[mineIndex];
    assert.ok(info, 'armed batch keeps a mine geometry slot');
    const colours = armedBatch.geometry.getAttribute('color');
    const vertex = info.vertexStart ?? info.start;
    assert.ok(Number.isFinite(vertex), 'mine geometry has a vertex start');
    assertColourEqual(
      [colours.getX(vertex), colours.getY(vertex), colours.getZ(vertex)], expected,
      'batched dynamic mine has the new colour',
    );
  } finally {
    view.dispose();
    context.dispose();
  }
});
