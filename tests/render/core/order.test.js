import test from 'node:test';
import assert from 'node:assert/strict';

import { createRenderer } from '../../../src/render/index.js';
import { makeArena, makeRichState } from '../helpers/fixtures.js';
import { createFakeGlFactory } from '../helpers/fake-gl.js';

test('loadArena follows the fixed dispose, view load, backdrop, hitstop and rig order', () => {
  const { factory } = createFakeGlFactory();
  const renderer = createRenderer({ glFactory: factory });
  const arena = makeArena();
  renderer.loadArena(arena);
  const oldBackdrop = renderer.backdrop;
  assert.ok(oldBackdrop);

  const sequence = [];
  const originalDispose = oldBackdrop.dispose;
  oldBackdrop.dispose = () => {
    sequence.push('backdrop.dispose');
    originalDispose();
  };
  const originalLoads = renderer.views.map((view) => view.load);
  renderer.views.forEach((view, index) => {
    view.load = (nextArena, theme) => {
      sequence.push(`view.load:${index}`);
      assert.equal(renderer.backdrop, null, 'old backdrop is disposed before views load');
      return originalLoads[index](nextArena, theme);
    };
  });
  const originalHitstopReset = renderer.hitstop.reset;
  renderer.hitstop.reset = () => {
    sequence.push('hitstop.reset');
    return originalHitstopReset();
  };
  let resetArena = null;
  const originalRigReset = renderer.rig.reset;
  renderer.rig.reset = (nextArena) => {
    sequence.push('rig.reset');
    resetArena = nextArena;
    return originalRigReset(nextArena);
  };

  renderer.loadArena(arena);
  assert.deepEqual(sequence, [
    'backdrop.dispose',
    'view.load:0', 'view.load:1', 'view.load:2', 'view.load:3',
    'view.load:4', 'view.load:5', 'view.load:6', 'view.load:7',
    'hitstop.reset',
    'rig.reset',
  ]);
  assert.equal(resetArena, arena);
  assert.notEqual(renderer.backdrop, oldBackdrop, 'a fresh backdrop is created after the views');
  assert.equal(renderer.arena, arena);
  renderer.dispose();
});

test('render follows the fixed hitstop, rig, view, backdrop, apply and draw order', () => {
  const { gl, factory } = createFakeGlFactory();
  const renderer = createRenderer({ glFactory: factory });
  const arena = makeArena();
  renderer.loadArena(arena);
  renderer.resize(1280, 720, 1);
  const prev = makeRichState();
  const curr = structuredClone(prev);
  curr.tick = 101;
  const events = [{ type: 'player_hurt', tick: 101 }];
  const frame = { prev, curr, alpha: 0.5, events, dtMs: 16 };
  const sequence = [];
  let pose = null;
  let appliedShake = null;

  const originalHitstopUpdate = renderer.hitstop.update;
  renderer.hitstop.update = (dtMs) => {
    sequence.push('hitstop.update');
    return originalHitstopUpdate(dtMs);
  };
  const originalHandleEvents = renderer.hitstop.handleEvents;
  renderer.hitstop.handleEvents = (received) => {
    sequence.push('hitstop.handleEvents');
    assert.equal(received, events);
    return originalHandleEvents(received);
  };
  const originalGetShake = renderer.hitstop.getShake;
  renderer.hitstop.getShake = () => {
    sequence.push('hitstop.getShake');
    return originalGetShake();
  };
  const originalRigUpdate = renderer.rig.update;
  renderer.rig.update = (received) => {
    sequence.push('rig.update');
    assert.equal(received, frame, 'rig.update receives the render frame');
    pose = originalRigUpdate(received);
    return pose;
  };
  const viewFrames = [];
  renderer.views.forEach((view, index) => {
    const original = view.update;
    view.update = (received) => {
      sequence.push(`view.update:${index}`);
      viewFrames.push({ index, frame: received });
      return original(received);
    };
  });
  const originalBackdropUpdate = renderer.backdrop.update;
  renderer.backdrop.update = (dtMs) => {
    sequence.push('backdrop.update');
    assert.equal(dtMs, 16);
    return originalBackdropUpdate(dtMs);
  };
  const originalApply = renderer.rig.apply;
  renderer.rig.apply = (camera, shake) => {
    sequence.push('rig.apply');
    appliedShake = shake;
    assert.equal(camera, renderer.camera);
    return originalApply(camera, shake);
  };
  const originalRender = gl.render;
  gl.render = (scene, camera) => {
    sequence.push('gl.render');
    assert.equal(scene, renderer.scene);
    assert.equal(camera, renderer.camera);
    return originalRender.call(gl, scene, camera);
  };

  renderer.render(frame);
  assert.deepEqual(sequence, [
    'hitstop.update', 'hitstop.handleEvents', 'rig.update',
    'view.update:0', 'view.update:1', 'view.update:2', 'view.update:3',
    'view.update:4', 'view.update:5', 'view.update:6', 'view.update:7',
    'backdrop.update', 'hitstop.getShake', 'rig.apply', 'gl.render',
  ]);
  assert.equal(viewFrames.length, 8);
  for (const { index, frame: received } of viewFrames) {
    assert.equal(received.zoom, pose.zoom, `view ${index} receives zoom`);
    assert.equal(typeof received.pixelsPerMetreAt, 'function', `view ${index} receives pixelsPerMetreAt`);
    assert.ok(received.pixelsPerMetreAt({ x: 0, y: 0, z: 0 }) > 0);
    assert.equal(received.events, events);
    assert.equal(received.prev, prev);
    assert.equal(received.curr, curr);
    assert.equal(received.alpha, 0.5);
    assert.equal(received.dtMs, 16);
  }
  assert.deepEqual(appliedShake, { x: 0, y: 0 });
  assert.equal(renderer.scene.children.includes(renderer.camera), false);
  renderer.dispose();
});

test('setReducedMotion goes to hitstop, backdrop and all views', () => {
  const { factory } = createFakeGlFactory();
  const renderer = createRenderer({ glFactory: factory });
  renderer.loadArena(makeArena());
  const sequence = [];
  const originalHitstop = renderer.hitstop.setReducedMotion;
  renderer.hitstop.setReducedMotion = (on) => {
    sequence.push('hitstop');
    return originalHitstop(on);
  };
  const originalBackdrop = renderer.backdrop.setReducedMotion;
  renderer.backdrop.setReducedMotion = (on) => {
    sequence.push('backdrop');
    return originalBackdrop(on);
  };
  renderer.views.forEach((view, index) => {
    const original = view.setReducedMotion;
    view.setReducedMotion = (on) => {
      sequence.push(`view:${index}`);
      return original(on);
    };
  });
  renderer.setReducedMotion(true);
  assert.deepEqual(sequence, [
    'hitstop', 'backdrop',
    'view:0', 'view:1', 'view:2', 'view:3',
    'view:4', 'view:5', 'view:6', 'view:7',
  ]);
  renderer.dispose();
});
