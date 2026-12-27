import test from 'node:test';
import assert from 'node:assert/strict';

import { createHitstop } from '../../../src/render/hitstop.js';
import { createBackdrop } from '../../../src/art/backdrops/index.js';
import { THEMES } from '../../../src/art/themes.js';
import { createRenderer } from '../../../src/render/index.js';
import { createActorsView } from '../../../src/render/views/actors.js';
import { createBombsView } from '../../../src/render/views/bombs.js';
import { createBlastsView } from '../../../src/render/views/blasts.js';
import { createDestructionView } from '../../../src/render/views/destruction.js';
import { createHazardsView } from '../../../src/render/views/hazards.js';
import { createPickupsView } from '../../../src/render/views/pickups.js';
import { createRingView } from '../../../src/render/views/ring.js';
import { createBossView } from '../../../src/render/views/boss.js';
import {
  cloneState, makeArena, makeBlastEvent, makeConfig, makeRichState, makeViewContext,
} from '../helpers/fixtures.js';
import { createFakeGlFactory } from '../helpers/fake-gl.js';

const VIEWS = [
  ['actors', createActorsView, false],
  ['bombs', createBombsView, false],
  ['blasts', createBlastsView, false],
  ['destruction', createDestructionView, false],
  ['hazards', createHazardsView, true],
  ['pickups', createPickupsView, true],
  ['ring', createRingView, true],
  ['boss', createBossView, true],
];

const REQUIRED_VIEW_KEYS = ['dispose', 'load', 'root', 'setReducedMotion', 'update'];

test('every view honours the fixed view interface and disposes its resources', () => {
  const arena = makeArena();
  const state = makeRichState(makeConfig(arena));
  for (const [name, factory, noop] of VIEWS) {
    const context = makeViewContext();
    const view = factory(context.ctx);
    assert.deepEqual(Object.keys(view).sort(), REQUIRED_VIEW_KEYS, `${name} view keys`);
    assert.ok(view.root);
    for (const key of REQUIRED_VIEW_KEYS) {
      if (key !== 'root') assert.equal(typeof view[key], 'function', `${name}.${key}`);
    }
    context.shadows.loadArena(arena);
    view.load(arena, THEMES.mossgear);
    view.update({
      prev: null, curr: state, alpha: 0, events: [makeBlastEvent()], dtMs: 16,
      zoom: 0.5, pixelsPerMetreAt: () => 10,
    });
    view.setReducedMotion(true);
    view.setReducedMotion(false);
    if (noop) assert.equal(view.root.children.length, 0, `${name} is a no-op`);
    view.dispose();
    view.dispose();
    context.dispose();
    assert.deepEqual(context.tracker.counts(), { geometries: 0, materials: 0, textures: 0 },
      `${name} leaves no GPU resources`);
  }
});

test('the hitstop and backdrop stubs honour their interfaces', () => {
  const hitstop = createHitstop({ reducedMotion: false });
  assert.deepEqual(Object.keys(hitstop).sort(), [
    'getShake', 'getTimeScale', 'handleEvents', 'reset', 'setReducedMotion', 'update',
  ]);
  hitstop.update(16);
  hitstop.handleEvents([makeBlastEvent()]);
  assert.equal(hitstop.getTimeScale(), 1);
  assert.deepEqual(hitstop.getShake(), { x: 0, y: 0 });
  hitstop.setReducedMotion(true);
  assert.equal(hitstop.getTimeScale(), 1);
  hitstop.reset();

  const backdrop = createBackdrop({ arena: makeArena(), theme: THEMES.mossgear, reducedMotion: false });
  assert.deepEqual(Object.keys(backdrop).sort(), ['dispose', 'root', 'setReducedMotion', 'update']);
  assert.equal(backdrop.root, null);
  backdrop.update(16);
  backdrop.setReducedMotion(true);
  backdrop.dispose();
  backdrop.dispose();
});

test('300 frames create no new geometry or material after warm-up', () => {
  const arena = makeArena();
  const config = makeConfig(arena);
  const { factory } = createFakeGlFactory();
  const renderer = createRenderer({ glFactory: factory });
  renderer.loadArena(arena);
  renderer.resize(1280, 720, 1);

  let prev = makeRichState(config);
  let curr = cloneState(prev);
  curr.tick = prev.tick + 1;
  renderer.render({ prev, curr, alpha: 0.5, events: [], dtMs: 16 });
  renderer.render({ prev, curr, alpha: 0.75, events: [makeBlastEvent()], dtMs: 16 });
  const warm = renderer.tracker.counts();
  assert.ok(warm.geometries > 0 && warm.materials > 0 && warm.textures > 0);

  for (let frame = 0; frame < 300; frame++) {
    prev = curr;
    curr = cloneState(prev);
    curr.tick += 1;
    for (let i = 0; i < curr.players.length; i++) {
      const offset = ((frame + i * 7) % 20) * 0.05;
      curr.players[i].pos = {
        x: -16 + ((i * 9 + frame) % 30),
        y: curr.players[i].pos.y,
        z: -12 + ((i * 5 + frame) % 24),
      };
      curr.players[i].facing = { x: offset - 0.5, z: 0.5 - offset };
      curr.players[i].action = frame % 2 === 0 ? 'idle' : 'run';
    }
    // Swap bomb ids now and then so meshes are created and removed, not just moved.
    if (curr.bombs.length) {
      curr.bombs[0].id = frame % 40 < 20 ? 1000 : 8000 + (frame % 40);
      curr.bombs[0].pos = {
        x: 12, y: 0.5 + ((frame % 50) * 0.1), z: -10,
      };
      curr.bombs[0].tier = 1 + (frame % 3);
      curr.nextId = Math.max(curr.nextId, 9000);
    }
    curr.blasts = frame % 3 === 0 ? [{
      id: 1002, ownerId: 0, tier: 1 + (frame % 3), variant: 'standard',
      pos: { x: 10, y: 0.5, z: -10 }, radius: 2.25 + (frame % 3), shockwaveRadius: 4,
      age: frame % 32, chainId: 3,
    }] : [];
    curr.crates[0].alive = frame % 4 !== 0;
    curr.props[0].status = frame % 7 === 0 ? 'spent' : 'armed';
    const phase = frame % 60;
    const solid = curr.solids[0];
    if (solid) {
      solid.stage = phase < 20 ? 'intact' : phase < 40 ? 'toppled' : 'gone';
      solid.status = phase < 20 ? 'intact' : phase < 40 ? 'intact' : 'gone';
      solid.toppleDir = solid.stage === 'toppled' ? '+x' : null;
    }
    const events = frame % 11 === 0 ? [makeBlastEvent({ tick: curr.tick })] : [];
    renderer.render({ prev, curr, alpha: (frame % 10) / 10, events, dtMs: 16 });
    const now = renderer.tracker.counts();
    assert.deepEqual(now, warm, `resources changed at frame ${frame}`);
  }
  renderer.dispose();
  assert.deepEqual(renderer.tracker.counts(), { geometries: 0, materials: 0, textures: 0 });
});
