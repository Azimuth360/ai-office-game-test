// Reward colour palettes: Lab distances, palette folding and the actor picture.
import test from 'node:test';
import assert from 'node:assert/strict';

import { THEMES } from '../../../src/art/themes.js';
import { buildModel } from '../../../src/art/characters/rig.js';
import { CHARACTERS } from '../../../src/art/characters/index.js';
import { paletteIndex } from '../../../src/art/characters/kit.js';
import { PALETTES as DOB_PALETTES } from '../../../src/art/characters/dob.js';
import { PALETTES as FENN_PALETTES } from '../../../src/art/characters/fenn.js';
import { PALETTES as GILDY_PALETTES } from '../../../src/art/characters/gildy.js';
import { PALETTES as MOX_PALETTES } from '../../../src/art/characters/mox.js';
import { PALETTES as PIPLA_PALETTES } from '../../../src/art/characters/pipla.js';
import { PALETTES as TUGGS_PALETTES } from '../../../src/art/characters/tuggs.js';
import { createActorsView } from '../../../src/render/views/actors.js';
import {
  cloneState, makeArena, makeConfig, makeRichState, makeViewContext,
} from '../helpers/fixtures.js';
import { countTotalCalls } from '../helpers/draw-calls.js';

const CHARS = Object.keys(CHARACTERS);
const CHAR_PALETTES = {
  tuggs: TUGGS_PALETTES,
  pipla: PIPLA_PALETTES,
  mox: MOX_PALETTES,
  dob: DOB_PALETTES,
  fenn: FENN_PALETTES,
  gildy: GILDY_PALETTES,
};
const MAIN_KEY = {
  tuggs: 'body', pipla: 'body', mox: 'paint', dob: 'main', fenn: 'body', gildy: 'metal',
};
const EYE_PART = {
  tuggs: { eye: 'trim', head: 'body' },
  pipla: { eye: 'trim', head: 'body' },
  mox: { eye: 'steel', head: 'paint' },
  dob: { eye: 'trim', head: 'main' },
  fenn: { eye: 'thread', head: 'body' },
  gildy: { eye: 'metal', head: 'dark' },
};

/** Converts one sRGB channel (0-255) to linear RGB. */
function linear(channel) {
  const c = channel / 255;
  return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}

/** CIE L*a*b* (D65) for a #RRGGBB colour. */
function labOf(hex) {
  const n = Number.parseInt(hex.slice(1), 16);
  const r = linear((n >> 16) & 255);
  const g = linear((n >> 8) & 255);
  const b = linear(n & 255);
  const x = r * 0.4124564 + g * 0.3575761 + b * 0.1804375;
  const y = r * 0.2126729 + g * 0.7151522 + b * 0.0721750;
  const z = r * 0.0193339 + g * 0.1191920 + b * 0.9503041;
  const f = (t) => (t > 0.008856 ? Math.cbrt(t) : (7.787 * t + 16) / 116);
  const fx = f(x / 0.95047);
  const fy = f(y / 1);
  const fz = f(z / 1.08883);
  return { l: 116 * fy - 16, a: 500 * (fx - fy), b: 200 * (fy - fz) };
}

/** Euclidean distance between two #RRGGBB colours in CIE Lab. */
function labDistance(first, second) {
  const a = labOf(first);
  const b = labOf(second);
  return Math.hypot(a.l - b.l, a.a - b.a, a.b - b.b);
}

/** A rich state with all eight players settled and inactive. */
function baseState(arena = makeArena()) {
  const state = makeRichState(makeConfig(arena));
  state.bombs = [];
  state.blasts = [];
  for (const player of state.players) {
    player.active = false;
    player.alive = false;
    player.kind = 'off';
    player.carryingId = null;
    player.pumpTicks = 0;
    player.perkCharges = 0;
    player.perkCooldown = 0;
    player.action = 'idle';
    player.stunTicks = 0;
    player.invulnTicks = 0;
    player.overchargeTicks = 0;
    player.pos = { x: (player.id % 4 - 1.5) * 4, y: 0, z: Math.floor(player.id / 4) * 4 - 2 };
    player.facing = { x: 0, z: 1 };
  }
  return state;
}

/** Makes one seat active, alive and human. */
function seat(state, id, over = {}) {
  const player = state.players[id];
  Object.assign(player, {
    active: true, alive: true, kind: 'human', charId: CHARS[id % CHARS.length],
    palette: 0, pos: { x: (id % 4 - 1.5) * 4, y: 0, z: 0 }, facing: { x: 0, z: 1 },
  }, over);
  return player;
}

/** Runs one view update with a single state frame. */
function draw(view, state) {
  view.update({ prev: null, curr: state, alpha: 1, zoom: 0.5 });
}

/** Collects meshes matching a predicate from a root. */
function meshes(root, predicate) {
  const found = [];
  root.traverse((node) => { if (node.isMesh && predicate(node)) found.push(node); });
  return found;
}

/** Number of mesh nodes in a tree. */
function meshCount(root) {
  let count = 0;
  root.traverse((node) => { if (node.isMesh) count += 1; });
  return count;
}

const geometryShape = (geometry) => Array.from(geometry.getAttribute('position').array);
const geometryColors = (geometry) => Array.from(geometry.getAttribute('color').array);

test('the five palettes are frozen, share keys and meet the Lab distances', () => {
  for (const charId of CHARS) {
    const palettes = CHAR_PALETTES[charId];
    assert.ok(Object.isFrozen(palettes), `${charId} PALETTES is frozen`);
    assert.equal(palettes.length, 5, `${charId} has five palettes`);
    const keys = Object.keys(palettes[0]).sort().join(',');
    for (let palette = 0; palette < 5; palette++) {
      assert.ok(Object.isFrozen(palettes[palette]), `${charId} palette ${palette} is frozen`);
      assert.equal(Object.keys(palettes[palette]).sort().join(','), keys,
        `${charId} palette ${palette} has the same keys`);
    }

    const mainKey = MAIN_KEY[charId];
    for (let first = 0; first < 5; first++) {
      for (let second = first + 1; second < 5; second++) {
        const distance = labDistance(
          palettes[first][mainKey], palettes[second][mainKey],
        );
        assert.ok(distance >= 20,
          `${charId} palettes ${first}/${second} main colours are ${distance.toFixed(1)} apart`);
      }
    }

    const { eye, head } = EYE_PART[charId];
    const eyeBaseline = labDistance(palettes[0][eye], palettes[0][head]);
    if (eyeBaseline >= 25) {
      for (let palette = 0; palette < 5; palette++) {
        const distance = labDistance(palettes[palette][eye], palettes[palette][head]);
        assert.ok(distance >= 25,
          `${charId} palette ${palette} eye contrast is ${distance.toFixed(1)}`);
      }
    }
  }

  for (let palette = 2; palette < 5; palette++) {
    for (let first = 0; first < CHARS.length; first++) {
      for (let second = first + 1; second < CHARS.length; second++) {
        const a = CHARS[first];
        const b = CHARS[second];
        const distance = labDistance(
          CHAR_PALETTES[a][palette][MAIN_KEY[a]],
          CHAR_PALETTES[b][palette][MAIN_KEY[b]],
        );
        assert.ok(distance >= 12,
          `palette ${palette} ${a}/${b} main colours are ${distance.toFixed(1)} apart`);
      }
    }
  }
});

test('paletteIndex keeps 0 to 4 and folds every other value to 0 or 1', () => {
  for (let palette = 0; palette <= 9; palette++) {
    const expected = palette <= 4 ? palette : palette % 2;
    assert.equal(paletteIndex(palette), expected, `paletteIndex(${palette})`);
  }
  assert.equal(paletteIndex(-1), 1);
  assert.equal(paletteIndex(1.5), 0);
  assert.equal(paletteIndex(Number.NaN), 0);
  assert.equal(paletteIndex(null), 0);
  assert.equal(paletteIndex('2'), 0);
});

test('a seat shows each of its own five models for every character with the same draw calls', () => {
  const arena = makeArena();
  const context = makeViewContext();
  context.shadows.loadArena(arena);
  const view = createActorsView(context.ctx);
  const built = context.tracker.counts();
  view.load(arena, THEMES.graybox);
  const state = baseState(arena);
  const expectedModels = [];

  for (const charId of CHARS) {
    let callsForChar = null;
    for (let palette = 0; palette < 5; palette++) {
      seat(state, 0, { charId, palette });
      draw(view, state);
      const group = view.root.children.find((node) => node.name === 'actor:0');
      assert.ok(group, `${charId} ${palette} actor is in the scene`);
      const torso = meshes(group, (mesh) => mesh.name === 'mesh_torso')[0];
      assert.ok(torso, `${charId} ${palette} has a torso`);
      const model = buildModel(CHARACTERS[charId].spec(palette));
      expectedModels.push(model);
      const expectedTorso = model.meshes.find((mesh) => mesh.name === 'mesh_torso').geometry;
      assert.deepEqual(geometryShape(torso.geometry), geometryShape(expectedTorso),
        `${charId} palette ${palette} shows its own torso shape`);
      assert.deepEqual(geometryColors(torso.geometry), geometryColors(expectedTorso),
        `${charId} palette ${palette} shows its own torso colours`);
      const calls = countTotalCalls(view.root);
      if (callsForChar === null) callsForChar = calls;
      else assert.equal(calls, callsForChar,
        `${charId} palette ${palette} keeps the same draw calls`);
    }
  }
  assert.deepEqual(context.tracker.counts(), built, 'cycling palettes builds nothing');
  for (const model of expectedModels) model.dispose();
  view.dispose();
  context.dispose();
  assert.deepEqual(context.tracker.counts(), { geometries: 0, materials: 0, textures: 0 });
});

test('600 frames of movement, actions and palette changes create no geometry, material or mesh and dispose leaves nothing', () => {
  const arena = makeArena();
  const context = makeViewContext();
  context.shadows.loadArena(arena);
  const view = createActorsView(context.ctx);
  view.load(arena, THEMES.graybox);
  let state = baseState(arena);
  for (let id = 0; id < 4; id++) {
    seat(state, id, { charId: CHARS[id], kind: id < 2 ? 'human' : 'bot' });
  }
  draw(view, state);
  const warmCounts = context.tracker.counts();
  const warmMeshes = meshCount(view.root);

  for (let frame = 0; frame < 600; frame++) {
    const next = cloneState(state);
    next.tick += 1;
    for (let id = 0; id < 4; id++) {
      const player = next.players[id];
      player.pos = {
        x: player.pos.x + Math.sin((frame + id) * 0.2) * 0.08,
        y: 0,
        z: player.pos.z + Math.cos((frame + id * 2) * 0.17) * 0.08,
      };
      player.facing = { x: Math.sin(frame * 0.07 + id), z: Math.cos(frame * 0.07 + id) };
      player.action = frame % 17 === 0 ? 'stunned' : frame % 5 === 0 ? 'pump' : frame % 2 === 0 ? 'idle' : 'run';
      player.vel = { x: Math.sin(frame * 0.07 + id) * 4, y: 0, z: Math.cos(frame * 0.07 + id) * 4 };
      player.stunTicks = player.action === 'stunned' ? 30 : 0;
      player.carryingId = frame % 3 === 0 ? 1 : null;
      player.pumpTicks = frame % 80;
      player.perkCharges = frame % 23 === 0 ? 1 : 0;
      player.perkCooldown = frame % 19 === 0 ? 0 : 10;
      player.palette = (frame + id) % 5;
      if (frame % 40 === 0) {
        player.charId = CHARS[(Math.floor(frame / 40) + id) % CHARS.length];
      }
    }
    state = next;
    draw(view, state);
    assert.deepEqual(context.tracker.counts(), warmCounts, `resources changed on frame ${frame}`);
    assert.equal(meshCount(view.root), warmMeshes, `mesh count changed on frame ${frame}`);
  }

  view.dispose();
  view.dispose();
  assert.equal(view.root.children.length, 0);
  assert.equal(meshCount(view.root), 0);
  context.dispose();
  assert.deepEqual(context.tracker.counts(), { geometries: 0, materials: 0, textures: 0 });
});
