import test from 'node:test';
import assert from 'node:assert/strict';

import { BOSS } from '../../../src/contracts/constants.js';
import {
  bossState, captureMatrices, createBossHarness, visibleMeshes,
} from '../boss/helpers.js';

const BOSS_IDS = ['overwick', 'kilnmaw', 'grandwick'];
const MAX_STEP_RADIANS = (18 * Math.PI) / 180;
const TELEGRAPH_TICKS = BOSS.telegraphTicks.spin;

function bodyAndSwirl(harness, bossId) {
  const model = harness.view.root.children.find((child) => child.name === `boss:${bossId}`);
  const pivot = model?.getObjectByName(`boss:${bossId}:pivot`);
  const swirl = visibleMeshes(harness.view.root)
    .find((mesh) => mesh.userData?.part === 'swirl');
  return { body: pivot, swirl };
}

test('body and swirl keep turning forward across telegraph and attack for every boss at 60 Hz', () => {
  for (const bossId of BOSS_IDS) {
    const harness = createBossHarness({ reducedMotion: false });
    let previousBody = null;
    let previousSwirl = null;
    let maxBodyStep = 0;
    let maxSwirlStep = 0;
    for (const phase of ['telegraph', 'attack']) {
      const ticks = phase === 'telegraph' ? TELEGRAPH_TICKS : 60;
      for (let phaseTicks = 0; phaseTicks < ticks; phaseTicks++) {
        harness.draw(bossState({
          bossId, phase, attack: 'spin', phaseTicks,
          pos: { x: 1, y: 0, z: -2 }, facing: { x: 0, z: 1 },
        }));
        const { body, swirl } = bodyAndSwirl(harness, bossId);
        assert.ok(body && swirl, `${bossId} ${phase} has body and swirl`);
        const bodyTurn = body.rotation.y;
        const swirlTurn = swirl.rotation.y;
        if (previousBody !== null) {
          assert.ok(bodyTurn >= previousBody - 1e-9,
            `${bossId} ${phase} tick ${phaseTicks} body turned backwards`);
          assert.ok(bodyTurn - previousBody <= MAX_STEP_RADIANS + 1e-9,
            `${bossId} ${phase} tick ${phaseTicks} body turned ${bodyTurn - previousBody} rad in one frame`);
          maxBodyStep = Math.max(maxBodyStep, bodyTurn - previousBody);
        }
        if (previousSwirl !== null) {
          assert.ok(swirlTurn >= previousSwirl - 1e-9,
            `${bossId} ${phase} tick ${phaseTicks} swirl turned backwards`);
          assert.ok(swirlTurn - previousSwirl <= MAX_STEP_RADIANS + 1e-9,
            `${bossId} ${phase} tick ${phaseTicks} swirl turned ${swirlTurn - previousSwirl} rad in one frame`);
          maxSwirlStep = Math.max(maxSwirlStep, swirlTurn - previousSwirl);
        }
        previousBody = bodyTurn;
        previousSwirl = swirlTurn;
      }
    }
    assert.ok(maxBodyStep > 0, `${bossId} body turns during spin`);
    assert.ok(maxSwirlStep > 0, `${bossId} swirl turns during spin`);
    harness.view.dispose();
    harness.context.dispose();
  }
});

test('dropped frames do not reset the spin turn at the telegraph-to-attack change', () => {
  for (const bossId of BOSS_IDS) {
    const harness = createBossHarness({ reducedMotion: false });
    harness.draw(bossState({ bossId, phase: 'telegraph', attack: 'spin', phaseTicks: 49 }));
    const end = bodyAndSwirl(harness, bossId);
    const endBody = end.body.rotation.y;
    const endSwirl = end.swirl.rotation.y;
    harness.draw(bossState({ bossId, phase: 'attack', attack: 'spin', phaseTicks: 0 }));
    const start = bodyAndSwirl(harness, bossId);
    const startBody = start.body.rotation.y;
    const startSwirl = start.swirl.rotation.y;
    assert.ok(startBody >= endBody - 1e-9, `${bossId} body does not jump back`);
    assert.ok(startSwirl >= endSwirl - 1e-9, `${bossId} swirl does not jump back`);
    assert.ok(startBody - endBody <= MAX_STEP_RADIANS,
      `${bossId} body carries on from telegraph end`);
    harness.draw(bossState({ bossId, phase: 'attack', attack: 'spin', phaseTicks: 25 }));
    const later = bodyAndSwirl(harness, bossId);
    assert.ok(later.body.rotation.y > startBody, `${bossId} body keeps turning`);
    assert.ok(later.swirl.rotation.y > startSwirl, `${bossId} swirl keeps turning`);
    harness.view.dispose();
    harness.context.dispose();
  }
});

test('reduced motion holds body and swirl still across the whole spin without a jump', () => {
  for (const bossId of BOSS_IDS) {
    const harness = createBossHarness({ reducedMotion: true });
    let baseline = null;
    for (const phase of ['telegraph', 'attack']) {
      const ticks = phase === 'telegraph' ? TELEGRAPH_TICKS : 60;
      for (const phaseTicks of [0, 1, 7, 20, ticks - 1]) {
        harness.draw(bossState({
          bossId, phase, attack: 'spin', phaseTicks,
          pos: { x: 1, y: 0, z: -2 }, facing: { x: 0, z: 1 },
        }));
        const { body, swirl } = bodyAndSwirl(harness, bossId);
        const pose = {
          body: body.rotation.y,
          swirl: swirl.rotation.y,
          matrices: captureMatrices(harness.view.root),
        };
        if (baseline === null) baseline = pose;
        else {
          assert.equal(pose.body, baseline.body, `${bossId} reduced body stays still`);
          assert.equal(pose.swirl, baseline.swirl, `${bossId} reduced swirl stays still`);
          assert.deepEqual(pose.matrices, baseline.matrices,
            `${bossId} reduced spin pose never jumps`);
        }
      }
    }
    harness.view.dispose();
    harness.context.dispose();
  }
});
