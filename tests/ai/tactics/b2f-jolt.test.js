import test from 'node:test';
import assert from 'node:assert/strict';
import { BOMB, MAX_PLAYERS } from '../../../src/contracts/constants.js';
import { shockwaveRadiusFor } from '../../../src/contracts/battle-rules.js';
import { createMatchRules, createSlots } from '../../../src/contracts/types.js';
import { createSim } from '../../../src/sim/index.js';
import { createBot } from '../../../src/ai/index.js';
import { getArena } from '../../../src/arenas/index.js';
import { botSpeed, tryPlace } from '../../../src/ai/choice.js';
import { BOT_SOURCES, mapsFor } from '../../../src/ai/danger.js';
import { weightFor } from '../../../src/ai/personality.js';
import { createWorkspace } from '../../../src/ai/search.js';
import { TACTICS, isJolted } from '../../../src/ai/tactics.js';
import { addBomb, at, flatArena, stateOf } from '../helpers/nav-fixtures.js';

const FLAT = flatArena(8);
const HEIGHT = BOMB.radius[0];
const REACH = shockwaveRadiusFor('standard', 1, BOMB.blastRadius[0]);

/** One bot at the origin and one bomb beside it, inside the shockwave but too far away to hurt or to light a bomb. */
function board(fuseTicks, away = REACH - 0.2) {
  const state = stateOf(FLAT);
  state.crates = [];
  for (const p of state.players) if (p.id > 0) Object.assign(p, { active: false, alive: false, hearts: 0 });
  const me = state.players[0];
  Object.assign(me, { pos: at(0, 0, 0), vel: at(0, 0, 0), grounded: true });
  const bomb = addBomb(state, at(away, HEIGHT, 0), { fuseTicks });
  const { nav, danger } = mapsFor(FLAT, BOT_SOURCES);
  danger.update(state);
  return { state, me, nav, danger, bomb };
}

test('isJolted sees a blast that reaches a bomb in time, and nothing else', () => {
  const spot = at(0, HEIGHT, 0);
  assert.ok(REACH - 0.2 > BOMB.blastRadius[0], 'the bomb is outside the blast itself');
  const { danger, state, bomb } = board(30);
  assert.equal(isJolted(danger, spot, state.tick + 30), true);
  assert.equal(isJolted(danger, spot, state.tick + 29), false, 'it goes off too late');
  assert.equal(isJolted(danger, spot, state.tick + 30, bomb.id), false, 'a bomb does not count for itself');
  const far = board(30, REACH + 0.2);
  assert.equal(isJolted(far.danger, spot, far.state.tick + 30), false, 'it is too far away');
});

test('Normal and Hard bots place no bomb that the next blast would throw back at them; Easy bots do', () => {
  const places = (difficulty, fuseTicks) => {
    const { state, me, nav, danger } = board(fuseTicks);
    return tryPlace({
      nav, danger, ws: createWorkspace(nav.count), state, me, start: nav.cellAt(me.pos), speed: botSpeed(me, state),
      weights: weightFor(me.charId), tactics: { limits: TACTICS[difficulty] },
    });
  };
  assert.equal(places('hard', 5), false);
  assert.equal(places('normal', 5), false);
  assert.equal(places('easy', 5), true);
  assert.equal(places('hard', 120), true, 'there is time to walk away from it');
});

test('in play, a Hard bot is hardly ever hit on the head by its own bomb', () => {
  let hits = 0;
  let rounds = 0;
  for (const arenaId of ['mossgear', 'tidelock', 'nullspire', 'cinderkettle']) {
    const arena = getArena(arenaId);
    for (let seed = 1; seed <= 6; seed++) {
      const hard = seed % 2;
      const slots = createSlots(['bot', 'bot'], 'easy');
      slots[hard].difficulty = 'hard';
      const sim = createSim({ seed, arena, slots, rules: createMatchRules({ chaos: 0 }), boss: null });
      const bots = [0, 1].map((id) => createBot({
        playerId: id, difficulty: slots[id].difficulty, seed: seed * 31 + id, arena,
      }));
      rounds += 1;
      for (let t = 0; t < 3600; t++) {
        const state = sim.getState();
        const mine = new Set(state.bombs.filter((b) => b.ownerId === hard).map((b) => b.id));
        const events = sim.step(bots.map((bot) => bot.think(state)));
        hits += events.filter((e) => e.type === 'head_bonk' && e.playerId === hard && mine.has(e.bombId)).length;
        if (state.players.slice(0, MAX_PLAYERS).filter((p) => p.active && p.alive).length < 2) break;
      }
    }
  }
  console.log(`[jolt] own bomb on its head: ${hits} times in ${rounds} rounds`);
  assert.ok(hits <= 2, `${hits} hits in ${rounds} rounds`);
});
