import test from 'node:test';
import assert from 'node:assert/strict';
import { BOMB, PLAYER } from '../../../src/contracts/constants.js';
import { createMatchRules, createSlots } from '../../../src/contracts/types.js';
import { createSim } from '../../../src/sim/index.js';
import { getArena } from '../../../src/arenas/index.js';
import { createBot } from '../../../src/ai/index.js';
import { SAFE, mapsFor } from '../../../src/ai/danger.js';
import { createWorkspace, findPath } from '../../../src/ai/search.js';
import { layeredArena, flatArena, seeded, skewArena } from '../helpers/nav-fixtures.js';

const ARENAS = [
  ['mossgear', getArena('mossgear'), 50],
  ['layered', layeredArena(), 50],
  ['flat', flatArena(12), 50],
  ['skew', skewArena(), 50],
];

test('200 seeded escapable cases on Normal and Hard survive at least 95%', () => {
  let cases = 0;
  let survived = 0;
  for (const [label, arena, wanted] of ARENAS) {
    const { nav, danger } = mapsFor(arena);
    const ws = createWorkspace(nav.count);
    const rnd = seeded(0x51a7 + cases);
    let made = 0;
    let tries = 0;
    while (made < wanted && tries < wanted * 12) {
      tries += 1;
      const difficulty = cases % 2 === 0 ? 'normal' : 'hard';
      const reaction = difficulty === 'hard' ? 6 : 15;
      const slots = createSlots(['bot', 'off', 'off', 'off'], difficulty);
      const sim = createSim({ seed: tries + cases, arena, slots, rules: createMatchRules({ chaos: 0, startHearts: 3 }), boss: null });
      const state = sim.getState();
      let cell = -1;
      do cell = Math.floor(rnd() * nav.count); while (!nav.open[cell]);
      state.players[0].pos = { x: nav.x[cell], y: nav.y[cell], z: nav.z[cell] };
      state.players[0].grounded = true;
      const bombCount = 1 + Math.floor(rnd() * 2);
      let longest = 0;
      for (let k = 0; k < bombCount; k++) {
        const off = (rnd() - 0.5) * 2.4;
        const along = (rnd() - 0.5) * 2.4;
        let bx = nav.x[cell] + off;
        let bz = nav.z[cell] + along;
        let gy = nav.groundAt(bx, bz, nav.y[cell]);
        if (gy === null || Math.abs(gy - nav.y[cell]) > 0.6) {
          bx = nav.x[cell]; bz = nav.z[cell]; gy = nav.y[cell];
        }
        const tier = 1 + Math.floor(rnd() * 2);
        const fuse = 60 + Math.floor(rnd() * 91);
        longest = Math.max(longest, fuse);
        state.bombs.push({
          id: state.nextId++, ownerId: null, tier, variant: 'standard', phase: 'resting',
          pos: { x: bx, y: gy + BOMB.radius[tier - 1], z: bz }, vel: { x: 0, y: 0, z: 0 },
          fuseTicks: fuse, blastRadius: BOMB.blastRadius[tier - 1], remote: false, carrierId: null, hops: 0,
        });
      }
      danger.update(state);
      const view = { at: (c) => danger.at(c), canStep: (a, b) => danger.canStep(a, b) };
      const timed = findPath(ws, nav, view, cell, PLAYER.speed, {
        goal: (c) => danger.at(c) === SAFE, mode: 'time', startTime: reaction + 12,
      });
      if (timed === null) continue;
      cases += 1;
      made += 1;
      const bot = createBot({ playerId: 0, difficulty, seed: cases, arena });
      let alive = true;
      for (let t = 0; t < longest + 30; t++) {
        const s = sim.getState();
        const input = bot.think(s);
        sim.step([input]);
        if (!s.players[0].alive) { alive = false; break; }
      }
      if (alive) survived += 1;
      else console.log(`escape miss: ${label} case ${cases} ${difficulty} cell ${cell}`);
    }
    assert.equal(made, wanted, `${label}: only ${made} escapable cases`);
  }
  assert.equal(cases, 200);
  console.log(`escape: ${survived}/${cases} survived (${(survived / cases * 100).toFixed(1)}%)`);
  assert.ok(survived / cases >= 0.95, `survival ${survived}/${cases}`);
});
