import test from 'node:test';
import assert from 'node:assert/strict';
import { getArena } from '../../../src/arenas/index.js';
import { createMatchRules, createSlots } from '../../../src/contracts/types.js';
import { createSim } from '../../../src/sim/index.js';
import { createBot } from '../../../src/ai/index.js';
import { BOT_SOURCES, mapsFor } from '../../../src/ai/danger.js';
import { botSpeed, decide } from '../../../src/ai/choice.js';
import { createObservation, difficultyFor } from '../../../src/ai/difficulty.js';
import { withEdgeRisk } from '../../../src/ai/launch.js';
import { rivalBias, weightFor } from '../../../src/ai/personality.js';
import { createWorkspace } from '../../../src/ai/search.js';
import { createTactics } from '../../../src/ai/tactics.js';
import {
  at, cellOn, layeredArena, seeded, setStage, stateOf,
} from '../helpers/nav-fixtures.js';

const NEUTRAL = Object.freeze({ moveX: 0, moveZ: 0, held: 0, pressed: 0 });

test('warned decks collapse on their countdown and bots leave them alive', () => {
  // Every deck of the four arenas, found by kind: ids change whenever an arena gets another piece.
  const cases = ['mossgear', 'tidelock', 'cinderkettle', 'nullspire'].flatMap((arenaId) => getArena(arenaId).solids
    .filter((s) => s.kind === 'bridge' || s.kind === 'crumble').map((s) => [arenaId, s.id]));
  assert.ok(cases.length >= 7);
  for (const [arenaId, solidId] of cases) {
    const arena = getArena(arenaId);
    const { nav } = mapsFor(arena);
    const def = arena.solids.find((s) => s.id === solidId);
    const cells = [];
    const cx = (def.min.x + def.max.x) / 2;
    const cz = (def.min.z + def.max.z) / 2;
    const reach = Math.max(def.max.x - def.min.x, def.max.z - def.min.z) / 2 + 1;
    nav.forEachNear(cx, cz, reach, (cell) => {
      if (!nav.open[cell]) return;
      if (Math.abs(nav.y[cell] - def.max.y) > 1e-6) return;
      if (nav.x[cell] < def.min.x || nav.x[cell] > def.max.x) return;
      if (nav.z[cell] < def.min.z || nav.z[cell] > def.max.z) return;
      cells.push(cell);
    });
    assert.ok(cells.length > 0, `${arenaId} ${solidId} has cells on its deck`);
    const rnd = seeded(0xb200 + arenaId.length * 31 + solidId);
    let safe = 0;
    for (let k = 0; k < 24; k++) {
      const cell = cells[Math.floor(rnd() * cells.length)];
      const difficulty = k % 2 === 0 ? 'normal' : 'hard';
      const slots = createSlots(['bot', 'off', 'off', 'off'], difficulty);
      const sim = createSim({
        seed: 1000 + k, arena, slots, rules: createMatchRules({ chaos: 0, startHearts: 3 }), boss: null,
      });
      const state = sim.getState();
      Object.assign(state.players[0], {
        pos: { x: nav.x[cell], y: nav.y[cell], z: nav.z[cell] }, vel: at(0, 0, 0), grounded: true,
      });
      setStage(state, solidId, 'warning');
      state.solids.find((s) => s.id === solidId).ticks = 120;
      const bot = createBot({ playerId: 0, difficulty, seed: 2000 + k, arena });
      for (let t = 0; t < 120; t++) {
        const solid = state.solids.find((s) => s.id === solidId);
        if (solid.stage === 'warning') {
          solid.ticks = Math.max(0, solid.ticks - 1);
          if (solid.ticks === 0) setStage(state, solidId, 'gone');
        }
        sim.step([bot.think(state)]);
      }
      const me = state.players[0];
      const onDeck = me.pos.x >= def.min.x && me.pos.x <= def.max.x
        && me.pos.z >= def.min.z && me.pos.z <= def.max.z && Math.abs(me.pos.y - def.max.y) <= 0.3;
      if (me.alive && !onDeck) safe += 1;
    }
    assert.ok(safe / 24 >= 0.95, `${arenaId} ${solidId}: ${safe} of 24 safe`);
  }
});

test('a gone deck is dropped from the grid and from a bot route, and bots on bridgeheads survive', () => {
  const arena = layeredArena();
  const { nav } = mapsFor(arena, BOT_SOURCES);
  const state = stateOf(arena);
  state.crates = [];
  state.players.forEach((p, i) => {
    if (i === 0) return;
    Object.assign(p, { active: false, alive: false, hearts: 0 });
  });
  const me = state.players[0];
  Object.assign(me, { pos: at(-12, 3, -8), vel: at(0, 0, 0), grounded: true });
  state.pickups.push({ id: state.nextId++, kind: 'speedUp', pos: at(-12, 3, 4), age: 0 });
  const danger = withEdgeRisk(nav, mapsFor(arena, BOT_SOURCES).danger);
  const observation = createObservation(danger, nav, difficultyFor('normal'));
  const ws = createWorkspace(nav.count);
  const tactics = createTactics({ difficulty: 'normal', seed: 1 });
  const memory = {
    waitSince: 0, waitedAt: -1e9, roam: -1, roamUntil: 0, route: null, routeUntil: 0, routeVersion: -1,
  };
  const rngHolder = { rng: 1 };
  const think = () => {
    danger.update(state);
    observation.observe(state);
    const start = nav.cellAt(me.pos);
    const speed = botSpeed(me, state);
    return decide({
      nav, danger, view: observation.view, ws, state, me, playerId: 0, start, speed, rngHolder, tactics, memory,
      weights: weightFor(me.charId), bias: (rival) => rivalBias(state, me, rival),
    });
  };
  const deckCell = cellOn(nav, -12, 3, -2);
  assert.equal(nav.open[deckCell], 1, 'the deck is on the grid at first');
  think();
  assert.ok(memory.route !== null && memory.route.includes(deckCell), 'the route crosses the deck');
  setStage(state, 6, 'gone');
  think();
  assert.equal(nav.open[deckCell], 0, 'the gone deck leaves the grid');
  assert.ok(memory.route !== null && !memory.route.includes(deckCell), 'the old route is dropped');
  assert.equal(memory.routeVersion, nav.version, 'the new route belongs to the new grid');

  for (let seed = 1; seed <= 8; seed++) {
    const slots = createSlots(['bot', 'human', 'off', 'off'], 'hard');
    const sim = createSim({
      seed, arena, slots, rules: createMatchRules({ chaos: 0, startHearts: 3 }), boss: null,
    });
    const live = sim.getState();
    setStage(live, 6, 'gone');
    Object.assign(live.players[0], { pos: at(-12, 3, -8), vel: at(0, 0, 0), grounded: true });
    Object.assign(live.players[1], { pos: at(-12, 3, 4), vel: at(0, 0, 0), grounded: true });
    const bot = createBot({ playerId: 0, difficulty: 'hard', seed: 100 + seed, arena });
    let ko = null;
    for (let t = 0; t < 600 && ko === null; t++) {
      const events = sim.step([bot.think(live), NEUTRAL]);
      ko = events.find((e) => e.type === 'player_ko' && e.playerId === 0) ?? null;
    }
    assert.equal(ko, null, `seed ${seed}: bot died at tick ${ko?.tick} by ${ko?.cause}`);
    assert.equal(live.players[0].alive, true, `seed ${seed}: bot is alive`);
  }
});
