// R6B: warnings must stay readable for normal sight and for full-severity
// protanopia, deuteranopia and tritanopia. Every colour is read from the code
// or from a built mesh; no hex value is copied into this test.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';

import { getArena, listArenas } from '../../../src/arenas/index.js';
import { THEMES } from '../../../src/art/themes.js';
import { createTelegraphSet } from '../../../src/art/bosses/telegraphs.js';
import { createHazardMaterials, createPropMaterials } from '../../../src/art/props.js';
import { createDestructionView } from '../../../src/render/views/destruction.js';
import { createHazardsView } from '../../../src/render/views/hazards.js';
import { createRingView } from '../../../src/render/views/ring.js';
import { TEAMS } from '../../../src/ui/lobby/seat-card.js';
import { makeConfig, makeState, makeViewContext } from '../helpers/fixtures.js';

const CONTRAST_MIN = 1.5;
const LAB_MIN = 20;

// Machado, Oliveira and Fernandes (2009), "A Physiologically-based Model for
// Color Vision Deficiency", full severity (1.0), linear RGB. The nine numbers
// of each matrix come from the paper's supplementary simulator table.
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

const SIGHT_KINDS = Object.freeze([
  'normal', 'protanopia', 'deuteranopia', 'tritanopia',
]);

// Frozen known gaps measured on this code, each with its arena, floor colour
// slot, warning, sight kind and best-part contrast/Lab value.
export const KNOWN_GAPS = Object.freeze([
  Object.freeze({
    arena: 'tidelock', floor: 'floorA', warning: 'team Moon',
    sight: 'protanopia', contrast: 1.357, lab: 10.84,
  }),
  Object.freeze({
    arena: 'cinderkettle', floor: 'floorB', warning: 'mines (armed body)',
    sight: 'normal', contrast: 1.388, lab: 11.61,
  }),
  Object.freeze({
    arena: 'cinderkettle', floor: 'floorB', warning: 'mines (armed body)',
    sight: 'protanopia', contrast: 1.378, lab: 11.34,
  }),
  Object.freeze({
    arena: 'cinderkettle', floor: 'floorB', warning: 'mines (armed body)',
    sight: 'deuteranopia', contrast: 1.394, lab: 11.5,
  }),
  Object.freeze({
    arena: 'cinderkettle', floor: 'floorB', warning: 'mines (armed body)',
    sight: 'tritanopia', contrast: 1.389, lab: 11.54,
  }),
  Object.freeze({
    arena: 'nullspire', floor: 'floorA', warning: 'mines (armed body)',
    sight: 'normal', contrast: 1.389, lab: 13.02,
  }),
  Object.freeze({
    arena: 'nullspire', floor: 'floorA', warning: 'mines (armed body)',
    sight: 'protanopia', contrast: 1.402, lab: 13.07,
  }),
  Object.freeze({
    arena: 'nullspire', floor: 'floorA', warning: 'mines (armed body)',
    sight: 'deuteranopia', contrast: 1.382, lab: 12.88,
  }),
  Object.freeze({
    arena: 'nullspire', floor: 'floorA', warning: 'mines (armed body)',
    sight: 'tritanopia', contrast: 1.394, lab: 12.38,
  }),
  Object.freeze({
    arena: 'nullspire', floor: 'floorB', warning: 'mines (armed body)',
    sight: 'normal', contrast: 1.222, lab: 8.8,
  }),
  Object.freeze({
    arena: 'nullspire', floor: 'floorB', warning: 'mines (armed body)',
    sight: 'protanopia', contrast: 1.229, lab: 8.77,
  }),
  Object.freeze({
    arena: 'nullspire', floor: 'floorB', warning: 'mines (armed body)',
    sight: 'deuteranopia', contrast: 1.218, lab: 8.64,
  }),
  Object.freeze({
    arena: 'nullspire', floor: 'floorB', warning: 'mines (armed body)',
    sight: 'tritanopia', contrast: 1.225, lab: 8.15,
  }),
  Object.freeze({
    arena: 'clockloft', floor: 'floorA', warning: 'mines (trigger ring)',
    sight: 'protanopia', contrast: 1.193, lab: 10.36,
  }),
  Object.freeze({
    arena: 'clockloft', floor: 'floorB', warning: 'mines (trigger ring)',
    sight: 'protanopia', contrast: 1.023, lab: 9.72,
  }),
]);

function clamp01(value) {
  return Math.min(1, Math.max(0, value));
}

function applyMachado(matrix, rgb) {
  const out = [0, 0, 0];
  for (let row = 0; row < 3; row++) {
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

function linearFromCss(css) {
  const color = new THREE.Color(css);
  return [color.r, color.g, color.b];
}

function roundedKey(rgb) {
  return rgb.map((value) => Math.round(value * 1000000)).join(',');
}

function addLinear(map, rgb) {
  if (!Array.isArray(rgb) || rgb.length !== 3) return;
  if (!rgb.every((value) => Number.isFinite(value))) return;
  map.set(roundedKey(rgb), rgb.slice());
}

function addColorLike(map, color) {
  if (!color) return;
  if (Array.isArray(color)) {
    addLinear(map, color);
    return;
  }
  addLinear(map, [color.r, color.g, color.b]);
}

function addMaterialColors(map, material) {
  const materials = Array.isArray(material) ? material : [material];
  for (const entry of materials) {
    if (!entry) continue;
    if (entry.vertexColors !== true) addColorLike(map, entry.color);
    if (entry.emissive) {
      const sum = entry.emissive.r + entry.emissive.g + entry.emissive.b;
      const intensity = entry.emissiveIntensity;
      if (sum > 1e-9 && (!Number.isFinite(intensity) || intensity > 0)) {
        addColorLike(map, entry.emissive);
      }
    }
  }
}

function addGeometryColors(map, geometry) {
  const attribute = geometry?.getAttribute?.('color');
  if (!attribute) return false;
  for (let index = 0; index < attribute.count; index++) {
    addLinear(map, [
      attribute.getX(index), attribute.getY(index), attribute.getZ(index),
    ]);
  }
  return true;
}

function collectMeshColors(object, map = new Map(), parentVisible = true, ignoreVisibility = false) {
  if (!object) return map;
  const visible = ignoreVisibility ? parentVisible : (parentVisible && object.visible !== false);
  if (!visible) return map;
  if (object.isMesh === true) {
    const hasVertexColors = addGeometryColors(map, object.geometry);
    const materials = Array.isArray(object.material) ? object.material : [object.material];
    for (const material of materials) {
      if (!material) continue;
      if (!(hasVertexColors && material.vertexColors === true)) {
        addColorLike(map, material.color);
      }
      if (material.emissive) {
        const sum = material.emissive.r + material.emissive.g + material.emissive.b;
        const intensity = material.emissiveIntensity;
        if (sum > 1e-9 && (!Number.isFinite(intensity) || intensity > 0)) {
          addColorLike(map, material.emissive);
        }
      }
    }
  }
  for (const child of object.children ?? []) {
    collectMeshColors(child, map, visible, ignoreVisibility);
  }
  return map;
}

function mapValues(map) {
  return [...map.values()];
}

function buildTelegraphColours() {
  const set = createTelegraphSet();
  for (const attack of ['slam', 'waxSpit', 'spin']) {
    set.setGround(attack, {
      arena: null, state: null, centerX: 0, centerZ: 0, bossY: 0,
    });
  }
  return {
    slam: mapValues(collectMeshColors(set.attacks.slam.group, new Map(), true, true)),
    wax: mapValues(collectMeshColors(set.attacks.waxSpit.group, new Map(), true, true)),
    spin: mapValues(collectMeshColors(set.attacks.spin.group, new Map(), true, true)),
  };
}

function buildDropMarkerColours() {
  const context = makeViewContext();
  const view = createHazardsView(context.ctx);
  const arena = getArena('mossgear');
  try {
    view.load(arena, THEMES[arena.id]);
    const stage = context.scene.getObjectByName('hazards:stage');
    const map = new Map();
    for (const name of ['hazards:dropMarkers', 'hazards:dropMarkerRings']) {
      const mesh = stage?.getObjectByName(name);
      if (mesh) collectMeshColors(mesh, map, true, true);
    }
    return mapValues(map);
  } finally {
    view.dispose();
    context.dispose();
  }
}

function buildRingColoursByArena(arenaIds) {
  const context = makeViewContext();
  const view = createRingView(context.ctx);
  const out = {};
  try {
    for (const arenaId of arenaIds) {
      const arena = getArena(arenaId);
      view.load(arena, THEMES[arenaId] ?? THEMES.graybox);
      const stage = context.scene.getObjectByName('ring:stage');
      const map = new Map();
      for (const name of ['ring:wall', 'ring:floorLine', 'ring:warnLine']) {
        const mesh = stage?.getObjectByName(name);
        if (mesh) collectMeshColors(mesh, map, true, true);
      }
      out[arenaId] = mapValues(map);
    }
    return out;
  } finally {
    view.dispose();
    context.dispose();
  }
}

function buildDestructionColoursByArena(arenaIds) {
  const context = makeViewContext();
  const view = createDestructionView(context.ctx);
  const out = {};
  try {
    for (const arenaId of arenaIds) {
      const arena = getArena(arenaId);
      const theme = THEMES[arenaId] ?? THEMES.graybox;
      view.load(arena, theme);
      const root = view.root;

      const mineRingMap = new Map();
      root.traverse((node) => {
        if (node.isMesh === true && node.userData?.type === 'propRing') {
          collectMeshColors(node, mineRingMap, true, true);
        }
      });

      const minePair = createPropMaterials('mine', theme);
      const barrelPair = createPropMaterials('barrel', theme);
      const crystalPair = createPropMaterials('crystal', theme);
      const mineArmed = new Map();
      const minePrimed = new Map();
      const primedBarrel = new Map();
      const primedCrystal = new Map();
      addMaterialColors(mineArmed, minePair.armed);
      addMaterialColors(minePrimed, minePair.primed);
      addMaterialColors(primedBarrel, barrelPair.primed);
      addMaterialColors(primedCrystal, crystalPair.primed);

      const bridgeMap = new Map();
      const bridgeDef = arena.solids.find((solid) => solid.destructible
        && (solid.kind === 'bridge' || solid.kind === 'crumble'));
      if (bridgeDef) {
        const config = makeConfig(arena);
        const state = makeState(config);
        state.tick = 100;
        const solidState = state.solids.find((solid) => solid.id === bridgeDef.id);
        if (solidState) {
          solidState.stage = 'warning';
          solidState.status = 'warning';
          solidState.ticks = 60;
          solidState.toppleDir = null;
        }
        view.update({ prev: null, curr: state, alpha: 1, events: [], dtMs: 16 });
        const bridgeMesh = root.getObjectByName(`destructible:${bridgeDef.id}`);
        if (bridgeMesh) collectMeshColors(bridgeMesh, bridgeMap);
        const chevrons = root.getObjectByName('destruction:warningChevrons');
        if (chevrons) collectMeshColors(chevrons, bridgeMap);
      }

      const hazardMaterials = createHazardMaterials(theme);
      const beltMap = new Map();
      const lavaMap = new Map();
      // Only the dangerous state is the warning. With the idle colour in the same
      // list, a readable idle belt could hide an unreadable running one.
      addMaterialColors(beltMap, hazardMaterials.conveyorActive);
      addMaterialColors(lavaMap, hazardMaterials.lavaActive);

      out[arenaId] = {
        mineArmed: mapValues(mineArmed),
        minePrimed: mapValues(minePrimed),
        mineRing: mapValues(mineRingMap),
        primedBarrel: mapValues(primedBarrel),
        primedCrystal: mapValues(primedCrystal),
        crackedBridge: mapValues(bridgeMap),
        belts: mapValues(beltMap),
        lava: mapValues(lavaMap),
      };
    }
    return out;
  } finally {
    view.dispose();
    context.dispose();
  }
}

function toCssLinear(css) {
  return linearFromCss(css);
}

function warningsForArena(arenaId, telegraph, dropMarker, ringColours, destruction) {
  const built = destruction[arenaId];
  return [
    { warning: 'boss slam', colours: telegraph.slam },
    { warning: 'boss wax', colours: telegraph.wax },
    { warning: 'boss spin', colours: telegraph.spin },
    { warning: 'drop marker', colours: dropMarker },
    { warning: 'shrinking ring', colours: ringColours[arenaId] },
    { warning: 'mines (armed body)', colours: built.mineArmed },
    { warning: 'mines (primed body)', colours: built.minePrimed },
    { warning: 'mines (trigger ring)', colours: built.mineRing },
    { warning: 'primed prop (barrel)', colours: built.primedBarrel },
    { warning: 'primed prop (crystal)', colours: built.primedCrystal },
    { warning: 'cracked bridge', colours: built.crackedBridge },
    { warning: 'belts', colours: built.belts },
    { warning: 'lava', colours: built.lava },
    { warning: 'team Sun', colours: [teamSun] },
    { warning: 'team Moon', colours: [teamMoon] },
  ];
}

const teamSun = toCssLinear(TEAMS[0].colour);
const teamMoon = toCssLinear(TEAMS[1].colour);

function evaluateWarning({ arena, floorKey, warning, colours, background, checks, gaps }) {
  assert.ok(Array.isArray(colours) && colours.length > 0,
    `${arena}/${warning}: at least one colour is built`);
  for (const sight of SIGHT_KINDS) {
    const simulatedBackground = simulate(sight, background);
    let bestContrast = 0;
    let bestLab = 0;
    for (const colour of colours) {
      const simulated = simulate(sight, colour);
      bestContrast = Math.max(bestContrast, contrastRatio(simulated, simulatedBackground));
      bestLab = Math.max(bestLab, labDistance(simulated, simulatedBackground));
    }
    const passes = bestContrast >= CONTRAST_MIN || bestLab >= LAB_MIN;
    const contrast = Math.round(bestContrast * 1000) / 1000;
    const lab = Math.round(bestLab * 100) / 100;
    const check = {
      arena, floor: floorKey, warning, sight, contrast, lab, passes,
    };
    checks.push(check);
    if (!passes) {
      gaps.push({ arena, floor: floorKey, warning, sight, contrast, lab });
    }
  }
}

let cachedReport = null;

/**
 * Computes every warning/arena/floor/sight check and the resulting gap list.
 * @returns {{ checks: object[], gaps: object[] }}
 */
export function computeColourReport() {
  if (cachedReport) return cachedReport;
  const arenaIds = [...listArenas()];
  const telegraph = buildTelegraphColours();
  const dropMarker = buildDropMarkerColours();
  const ringColours = buildRingColoursByArena(arenaIds);
  const destruction = buildDestructionColoursByArena(arenaIds);
  const checks = [];
  const gaps = [];

  for (const arenaId of arenaIds) {
    const theme = THEMES[arenaId] ?? THEMES.graybox;
    const floors = [
      { floorKey: 'floorA', background: linearFromCss(theme.floorA) },
      { floorKey: 'floorB', background: linearFromCss(theme.floorB) },
    ];
    const warnings = warningsForArena(arenaId, telegraph, dropMarker, ringColours, destruction);
    for (const floor of floors) {
      for (const warning of warnings) {
        evaluateWarning({
          arena: arenaId,
          floorKey: floor.floorKey,
          warning: warning.warning,
          colours: warning.colours,
          background: floor.background,
          checks,
          gaps,
        });
      }
    }
  }

  // Team Sun must stay distinguishable from Team Moon itself, not only from floors.
  evaluateWarning({
    arena: 'team-moon',
    floorKey: 'Moon',
    warning: 'team Sun against Moon',
    colours: [teamSun],
    background: teamMoon,
    checks,
    gaps,
  });

  cachedReport = { checks, gaps };
  return cachedReport;
}

function gapKey(gap) {
  return `${gap.arena}|${gap.floor}|${gap.warning}|${gap.sight}`;
}

test('every required warning is measured against every real arena floor', () => {
  const report = computeColourReport();
  const warnings = new Set(report.checks.map((check) => check.warning));
  for (const required of [
    'boss slam', 'boss wax', 'boss spin', 'drop marker', 'shrinking ring',
    'mines (armed body)', 'mines (primed body)', 'mines (trigger ring)',
    'primed prop (barrel)', 'primed prop (crystal)', 'cracked bridge',
    'belts', 'lava', 'team Sun', 'team Moon', 'team Sun against Moon',
  ]) {
    assert.ok(warnings.has(required), `missing warning check: ${required}`);
  }
  const arenaChecks = report.checks.filter((check) => check.arena !== 'team-moon');
  assert.equal(arenaChecks.length, listArenas().length * 2 * 15 * SIGHT_KINDS.length);
  assert.equal(report.checks.length,
    listArenas().length * 2 * 15 * SIGHT_KINDS.length + SIGHT_KINDS.length);
});

test('Machado full-severity matrices and normal sight agree with the thresholds', () => {
  for (const sight of ['protanopia', 'deuteranopia', 'tritanopia']) {
    const matrix = MACHADO_FULL[sight];
    assert.equal(matrix.length, 3);
    for (const row of matrix) {
      assert.equal(row.length, 3);
      assert.ok(row.every((value) => Number.isFinite(value)));
    }
  }
  const report = computeColourReport();
  for (const gap of report.gaps) {
    assert.ok(gap.contrast < CONTRAST_MIN && gap.lab < LAB_MIN,
      `${gapKey(gap)} is listed but would pass`);
  }
  for (const check of report.checks) {
    if (check.passes) {
      assert.ok(check.contrast >= CONTRAST_MIN || check.lab >= LAB_MIN,
        `${gapKey(check)} passes without meeting a threshold`);
    }
  }
});

test('the frozen colour-gap table stays true: no new gap and no listed gap gone', () => {
  const actual = new Map(computeColourReport().gaps.map((gap) => [gapKey(gap), gap]));
  const frozen = new Map(KNOWN_GAPS.map((gap) => [gapKey(gap), gap]));
  const newGaps = [...actual.keys()].filter((key) => !frozen.has(key));
  const goneGaps = [...frozen.keys()].filter((key) => !actual.has(key));
  assert.deepEqual(newGaps, [], `new colour gaps appeared: ${JSON.stringify(newGaps)}`);
  assert.deepEqual(goneGaps, [], `listed colour gaps are gone: ${JSON.stringify(goneGaps)}`);
  for (const [key, expected] of frozen) {
    const measured = actual.get(key);
    if (!measured) continue;
    assert.equal(measured.contrast, expected.contrast,
      `${key}: contrast value changed; update the frozen table`);
    assert.equal(measured.lab, expected.lab,
      `${key}: Lab value changed; update the frozen table`);
  }
});
