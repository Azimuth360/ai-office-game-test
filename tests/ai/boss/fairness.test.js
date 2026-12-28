import test from 'node:test';
import assert from 'node:assert/strict';
import { PLAYER } from '../../../src/contracts/constants.js';
import { len2, norm2 } from '../../../src/contracts/dmath.js';
import { createInputFrame } from '../../../src/contracts/types.js';
import { createSim } from '../../../src/sim/index.js';
import { ATTACK_TIMINGS } from '../../../src/ai/boss/index.js';
import { flatArena } from '../helpers/nav-fixtures.js';
import { setupFor, neutralInputs } from './helpers.js';

const CASES = Object.freeze({
  overwick: {
    campaignId: 'fuse-gauntlet', stageId: 'fuse-4',
    edgeDir: { x: 1, z: 0 },
    waxStart: { x: 2, z: 0 }, waxOffset: { x: 0, z: 1 },
  },
  kilnmaw: {
    campaignId: 'demolition-rush', stageId: 'demo-4',
    edgeDir: { x: 1, z: 0 },
    waxStart: { x: 2.5, z: 0 }, waxOffset: { x: -1, z: 0 },
  },
  grandwick: {
    campaignId: 'grandwicks-clockloft', stageId: 'wick-4',
    edgeDir: { x: 1, z: 0 },
    waxStart: { x: 4, z: 0 }, waxOffset: { x: 0, z: 1 },
  },
});

for (const bossId of Object.keys(CASES)) {
  for (const kind of ['slam', 'spin', 'waxSpit']) {
    test(`fairness: ${bossId} ${kind} can be walked out of after 15 ticks`, () => {
      const cfg = CASES[bossId];
      const { setup } = setupFor({
        campaignId: cfg.campaignId, stageId: cfg.stageId, crew: 4, kind: 'human', seed: 6,
      });
      // Fairness is measured on open floor with the real sim and the real scaled boss def.
      const arena = flatArena(16);
      const sim = createSim({
        seed: 6, arena, slots: setup.slots, rules: setup.rules, boss: setup.boss,
      });
      const state = sim.getState();
      const boss = state.boss;
      boss.stage = 3;
      boss.hp = setup.boss.stageHp[2];
      const player = state.players[0];
      let walkDir;
      let waxCentre = null;
      if (kind === 'waxSpit') {
        player.pos = {
          x: boss.pos.x + cfg.waxStart.x,
          y: boss.pos.y,
          z: boss.pos.z + cfg.waxStart.z,
        };
        waxCentre = {
          x: player.pos.x + cfg.waxOffset.x,
          y: player.pos.y,
          z: player.pos.z + cfg.waxOffset.z,
        };
        walkDir = norm2(player.pos.x - waxCentre.x, player.pos.z - waxCentre.z);
      } else {
        const edge = setup.boss.radius + PLAYER.radius;
        player.pos = {
          x: boss.pos.x + cfg.edgeDir.x * edge,
          y: boss.pos.y,
          z: boss.pos.z + cfg.edgeDir.z * edge,
        };
        walkDir = norm2(cfg.edgeDir.x, cfg.edgeDir.z);
      }
      player.grounded = true;
      player.vel = { x: 0, y: 0, z: 0 };

      // The real setup starts asleep; a nearby standing player wakes the boss into hunt.
      sim.step(neutralInputs(), null);
      assert.equal(sim.getState().boss.phase, 'hunt');
      const command = {
        moveX: 0, moveZ: 0, attack: kind,
        targetPos: waxCentre,
      };
      sim.step(neutralInputs(), command);
      const telegraph = sim.getState();
      assert.equal(telegraph.boss.phase, 'telegraph', `${bossId} ${kind} telegraph began`);
      const startTick = telegraph.tick;
      const move = createInputFrame({ moveX: walkDir.x, moveZ: walkDir.z });
      let started = false;
      for (let step = 0; step < 90 && !started; step++) {
        const current = sim.getState();
        const walking = current.tick - startTick >= 15;
        const inputs = Array.from({ length: 8 }, (_, id) => (id === 0 && walking ? move : null));
        sim.step(inputs, null);
        const after = sim.getState();
        if (after.boss.phase === 'attack') {
          started = true;
          const centre = kind === 'waxSpit' ? after.boss.targetPos : after.boss.pos;
          const pos = after.players[0].pos;
          const away = len2(pos.x - centre.x, pos.z - centre.z);
          const timing = ATTACK_TIMINGS[kind];
          assert.ok(away > timing.radius + PLAYER.radius,
            `${bossId} ${kind}: player ${away.toFixed(3)} m away, needs > ${timing.radius + PLAYER.radius}`);
        }
      }
      assert.equal(started, true, `${bossId} ${kind} reached attack phase`);
    });
  }
}
