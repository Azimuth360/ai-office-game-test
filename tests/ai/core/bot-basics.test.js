import test from 'node:test';
import assert from 'node:assert/strict';
import { PLAYER } from '../../../src/contracts/constants.js';
import { blastRadiusFor } from '../../../src/contracts/battle-rules.js';
import { createMatchRules, createSlots, hashState, validate } from '../../../src/contracts/types.js';
import { createSim } from '../../../src/sim/index.js';
import { getArena } from '../../../src/arenas/index.js';
import { createBot, createBossBrain } from '../../../src/ai/index.js';
import { createDanger } from '../../../src/ai/danger.js';
import { createObservation, difficultyFor } from '../../../src/ai/difficulty.js';
import { createNav } from '../../../src/ai/nav.js';
import { dangerSources } from '../../../src/ai/boss/index.js';
import { addBomb, at, cellOn, flatArena, stateOf } from '../helpers/nav-fixtures.js';

const MOSS = getArena('mossgear');
const RULES = () => createMatchRules({ chaos: 0, startHearts: 3, classicStats: true });

function makeBots(slots, arena, difficultyOverride = null) {
  return slots.map((slot, id) => (slot.kind === 'bot'
    ? createBot({ playerId: id, difficulty: difficultyOverride ?? slot.difficulty, seed: 1000 + id, arena })
    : null));
}

function stepAll(sim, slots, bots) {
  const state = sim.getState();
  const inputs = state.players.map((_, id) => (slots[id] && slots[id].kind === 'bot' && bots[id]
    ? bots[id].think(state) : null));
  return { state, inputs };
}

test('think leaves the state hash unchanged and every frame is a valid InputFrame', () => {
  const slots = createSlots(['bot', 'bot', 'bot', 'bot'], 'hard');
  const sim = createSim({ seed: 7, arena: MOSS, slots, rules: RULES(), boss: null });
  const bots = makeBots(slots, MOSS);
  for (let t = 0; t < 300; t++) {
    const state = sim.getState();
    const before = hashState(state);
    const frames = [];
    for (let id = 0; id < 4; id++) {
      const frame = bots[id].think(state);
      assert.deepEqual(validate('InputFrame', frame), [], `tick ${state.tick} seat ${id}`);
      assert.ok(frame.moveX * frame.moveX + frame.moveZ * frame.moveZ <= 1.0001, 'move length');
      if ((state.tick + id) % 2 !== 0) assert.equal(frame.pressed, 0, 'skipped tick holds no new press');
      frames.push(frame);
    }
    assert.equal(hashState(state), before, `state changed on tick ${state.tick}`);
    sim.step(frames);
  }
});

test('bot-only battle with chaos 0 has a KO within 5,400 ticks in most seeds', () => {
  let seedsWithKo = 0;
  for (let seed = 1; seed <= 10; seed++) {
    const slots = createSlots(['bot', 'bot', 'bot', 'bot'], 'hard');
    const sim = createSim({ seed, arena: MOSS, slots, rules: createMatchRules({ chaos: 0, classicStats: true }), boss: null });
    const bots = makeBots(slots, MOSS);
    let koTick = null;
    for (let t = 0; t < 5400; t++) {
      const { inputs } = stepAll(sim, slots, bots);
      const events = sim.step(inputs);
      if (events.some((e) => e.type === 'player_ko')) {
        koTick = sim.getState().tick;
        break;
      }
    }
    if (koTick !== null && koTick <= 5400) seedsWithKo += 1;
  }
  assert.ok(seedsWithKo >= 6, `only ${seedsWithKo} of 10 seeds produced a KO`);
});

test('two instances with the same seed and states return equal frames', () => {
  const run = () => {
    const slots = createSlots(['bot', 'bot', 'bot', 'bot'], 'normal');
    const sim = createSim({ seed: 99, arena: MOSS, slots, rules: createMatchRules({ chaos: 0, classicStats: true }), boss: null });
    const bots = makeBots(slots, MOSS);
    const frames = [];
    for (let t = 0; t < 420; t++) {
      const { inputs } = stepAll(sim, slots, bots);
      frames.push(inputs.map((f) => (f ? { ...f } : null)));
      sim.step(inputs);
    }
    return { frames, hash: sim.hash() };
  };
  const a = run();
  const b = run();
  assert.deepEqual(a.frames, b.frames);
  assert.equal(a.hash, b.hash);
});

function runPickup(arena, start, pickup, ticks = 1600) {
  const slots = createSlots(['bot', 'off', 'off', 'off'], 'hard');
  slots[0].charId = 'fenn'; // the greediest character: the others only walk a shorter way for a pickup
  const sim = createSim({ seed: 5, arena, slots, rules: RULES(), boss: null });
  const state = sim.getState();
  state.players[0].pos = { ...start };
  state.players[0].grounded = true;
  state.players[0].vel = { x: 0, y: 0, z: 0 };
  state.pickups.push({ id: state.nextId++, kind: 'speedUp', pos: { ...pickup }, age: 0 });
  const bot = createBot({ playerId: 0, difficulty: 'hard', seed: 11, arena });
  let best = Infinity;
  let underBridge = false;
  let overBridge = false;
  let minY = Infinity;
  let maxY = -Infinity;
  for (let t = 0; t < ticks; t++) {
    const s = sim.getState();
    const input = bot.think(s);
    sim.step([input]);
    const p = s.players[0];
    minY = Math.min(minY, p.pos.y);
    maxY = Math.max(maxY, p.pos.y);
    if (Math.abs(p.pos.x) < 0.75 && Math.abs(p.pos.z) < 1.0) {
      if (p.pos.y < 0.2) underBridge = true;
      if (Math.abs(p.pos.y - 3) < 0.15) overBridge = true;
    }
    const dx = p.pos.x - pickup.x;
    const dy = p.pos.y - pickup.y;
    const dz = p.pos.z - pickup.z;
    const d = Math.sqrt(dx * dx + dy * dy + dz * dz);
    best = Math.min(best, d);
    if (d < 0.5) break;
  }
  return { best, underBridge, overBridge, minY, maxY };
}

test('a bot reaches a pickup on another level', () => {
  const toBridge = runPickup(MOSS, { x: -13, y: 0, z: -13 }, { x: 0, y: 3, z: 0 });
  assert.ok(toBridge.best < 0.5, `bridge pickup distance ${toBridge.best}`);
  assert.ok(toBridge.overBridge, 'it walked over the bridge');
  const toOverlook = runPickup(MOSS, { x: -13, y: 0, z: -13 }, { x: 0, y: 4.5, z: 13 }, 2200);
  assert.ok(toOverlook.best < 0.5, `overlook pickup distance ${toOverlook.best}`);
  assert.ok(toOverlook.maxY > 4.4, 'it climbed to the overlook');
});

test('a bot walks both under and over the Mossgear bridge', () => {
  const under = runPickup(MOSS, { x: -4, y: 0, z: 0 }, { x: 4, y: 0, z: 0 });
  assert.ok(under.best < 0.5, `under-bridge distance ${under.best}`);
  assert.ok(under.underBridge, 'it crossed under the deck');
  assert.ok(under.maxY < 0.5, 'it stayed on the ground while crossing underneath');

  const over = runPickup(MOSS, { x: -4, y: 3, z: 0 }, { x: 4, y: 3, z: 0 });
  assert.ok(over.best < 0.5, `over-bridge distance ${over.best}`);
  assert.ok(over.overBridge, 'it crossed on the deck');
  assert.ok(over.minY > 2.5, 'it stayed on the deck while crossing above');

  const climb = runPickup(MOSS, { x: 0, y: 0, z: 0 }, { x: 0, y: 3, z: 0 });
  assert.ok(climb.best < 0.5, `climb distance ${climb.best}`);
  assert.ok(climb.underBridge && climb.overBridge, 'it went from under to over the bridge');
});

test('bots break crates when there is no opponent to attack', () => {
  const slots = createSlots(['bot', 'off', 'off', 'off'], 'hard');
  const sim = createSim({ seed: 3, arena: MOSS, slots, rules: RULES(), boss: null });
  const bot = createBot({ playerId: 0, difficulty: 'hard', seed: 13, arena: MOSS });
  let broken = 0;
  for (let t = 0; t < 1400 && broken === 0; t++) {
    const state = sim.getState();
    const events = sim.step([bot.think(state)]);
    for (const e of events) if (e.type === 'crate_broken') broken += 1;
  }
  assert.ok(broken > 0, 'no crate was broken');
});

test('same-team bots do not target each other', () => {
  const arena = flatArena(12);
  const slots = createSlots(['bot', 'bot', 'off', 'off'], 'hard');
  slots[0].team = 1;
  slots[1].team = 1;
  const sim = createSim({ seed: 2, arena, slots, rules: RULES(), boss: null });
  const bots = makeBots(slots, arena);
  const state = sim.getState();
  state.players[0].pos = { x: -1, y: 0, z: 0 };
  state.players[1].pos = { x: 1, y: 0, z: 0 };
  for (let t = 0; t < 300; t++) {
    const s = sim.getState();
    const events = sim.step([bots[0].think(s), bots[1].think(s)]);
    assert.ok(!events.some((e) => e.type === 'bomb_placed'), 'teammates placed a bomb at each other');
  }
  assert.equal(sim.getState().bombs.length, 0);
});

test('difficulty applies look-ahead and reaction delay without changing the grid', () => {
  const arena = flatArena(12);
  const nav = createNav(arena);
  const danger = createDanger(nav);
  const state = stateOf(arena);
  const bomb = addBomb(state, at(0, PLAYER.radius, 0), { fuseTicks: 90 });
  const cell = cellOn(nav, 0, 0, 0);
  assert.ok(cell >= 0);
  danger.update(state);
  const hard = createObservation(danger, nav, difficultyFor('hard'));
  const easy = createObservation(danger, nav, difficultyFor('easy'));
  hard.observe(state);
  easy.observe(state);
  assert.equal(hard.view.at(cell), 0x7fffffff, 'hard has not reacted yet');
  assert.equal(easy.view.at(cell), 0x7fffffff, 'easy has not reacted yet');
  for (const tick of [6, 15, 29, 30]) {
    state.tick = tick;
    bomb.fuseTicks = 90 - tick;
    danger.update(state);
    hard.observe(state);
    easy.observe(state);
    if (tick === 6) assert.equal(hard.view.at(cell), 84, 'hard reacts after 6 ticks');
    if (tick < 30) assert.equal(easy.view.at(cell), 0x7fffffff, 'easy still ignores the bomb');
    if (tick === 30) assert.equal(easy.view.at(cell), 60, 'easy reacts and sees within its 60-tick look-ahead');
  }
});

test('without a boss the brain idles with a valid command, and the one boss danger source reports nothing', () => {
  assert.equal(dangerSources.length, 1);
  const reports = [];
  const sink = { charge: (charge) => reports.push(charge), zone: (zone) => reports.push(zone) };
  const quiet = stateOf(flatArena(8));
  assert.equal(quiet.boss ?? null, null);
  dangerSources[0](quiet, sink);
  assert.deepEqual(reports, []);
  const brain = createBossBrain({ seed: 1, arena: MOSS, boss: null });
  const state = stateOf(flatArena(8));
  const command = brain.think(state);
  assert.deepEqual(validate('BossCommand', command), []);
  assert.equal(command.moveX, 0);
  assert.equal(command.moveZ, 0);
  assert.equal(command.attack, null);
  assert.ok(blastRadiusFor({ variant: 'standard', tier: 1 }) > 0);
});
