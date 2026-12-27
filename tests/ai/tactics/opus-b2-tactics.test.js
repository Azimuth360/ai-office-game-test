// OPUS PACK (B2). Protected: report a bug here, do not edit.
// What launch.js predicts is checked against the real sim. What tactics.js decides is checked on set-up boards.
import test from 'node:test';
import assert from 'node:assert/strict';
import { BOMB, BUTTON, PROPS } from '../../../src/contracts/constants.js';
import { len2 } from '../../../src/contracts/dmath.js';
import { createMatchRules, createSlots } from '../../../src/contracts/types.js';
import { createSim } from '../../../src/sim/index.js';
import { getArena } from '../../../src/arenas/index.js';
import { createBot } from '../../../src/ai/index.js';
import { SAFE, mapsFor } from '../../../src/ai/danger.js';
import {
  bodyLanding, bombFlight, brace, createNotice, isThrownOut, keepFooting, knockOn, withEdgeRisk,
} from '../../../src/ai/launch.js';
import { TACTICS, VALUES, scoreBlast, scoreThrow } from '../../../src/ai/tactics.js';
import { addBomb, at, cellOn, flatArena, layeredArena, seeded, setStage, stateOf } from '../helpers/nav-fixtures.js';

const FLAT = flatArena(8);
const LAYERED = layeredArena();
const NEUTRAL = Object.freeze({ moveX: 0, moveZ: 0, held: 0, pressed: 0 });
const WEIGHTS = Object.freeze({ aggression: 0.6, pumping: 0.5, throwing: 0.6, greed: 0.5, caution: 0.6, chains: 0.5, ringOuts: 0.5 });
const T1 = Object.freeze({ radius: BOMB.blastRadius[0], tier: 1, variant: 'standard' });

/** A sim with only the given number of players on the board, all on their own team, standing where they are put. */
function simWith(arena, spots, { seed = 1, kinds = null, hearts = 3 } = {}) {
  const slots = createSlots([0, 1, 2, 3].map((i) => (i < spots.length ? kinds?.[i] ?? 'human' : 'off')), 'hard');
  const sim = createSim({ seed, arena, slots, rules: createMatchRules({ chaos: 0, startHearts: hearts }), boss: null });
  const state = sim.getState();
  spots.forEach((pos, i) => Object.assign(state.players[i], { pos: { ...pos }, vel: at(0, 0, 0), grounded: true }));
  state.crates = [];
  return { sim, state };
}

/** A made-up state for scoring: these players stand here, everybody else is gone. */
function board(arena, players) {
  const state = stateOf(arena);
  state.crates = [];
  state.players.forEach((p, i) => {
    const given = players[i];
    Object.assign(p, given ? { pos: { ...given.pos }, invulnTicks: 0, hearts: 3, grounded: true, ...given } : { active: false, alive: false });
  });
  return state;
}
const worldFor = (arena, state, me = 0) => {
  const { nav, danger } = mapsFor(arena);
  danger.update(state);
  return { nav, state, me: state.players[me], weights: WEIGHTS };
};

test('bodies land where the sim puts them, and fall when they fall in the sim', () => {
  const rnd = seeded(0xb2);
  let agree = 0;
  let outs = 0;
  let cases = 0;
  const off = [];
  for (let k = 0; k < 160; k++) {
    const arena = k % 2 ? LAYERED : FLAT;
    const { nav, danger } = mapsFor(arena);
    let cell;
    do cell = Math.floor(rnd() * nav.count); while (!nav.open[cell]);
    const pos = at(nav.x[cell], nav.y[cell], nav.z[cell]);
    const tier = 1 + (k % 3);
    const turn = rnd() * 4 - 2;
    const away = 0.6 + rnd() * BOMB.blastRadius[tier - 1] * 1.4;
    const l = len2(1, turn);
    const centre = at(pos.x + away / l, pos.y + BOMB.radius[tier - 1], pos.z + (away * turn) / l);
    if (nav.groundAt(centre.x, centre.z, pos.y) !== pos.y) continue;
    const { sim, state } = simWith(arena, [pos, at(0, -50, 0)], { hearts: 5 });
    danger.update(state);
    state.players[1].active = false;
    state.players[1].alive = false;
    addBomb(state, centre, { tier, fuseTicks: 1 });
    const blast = { pos: centre, radius: BOMB.blastRadius[tier - 1], tier, variant: 'standard' };
    const push = knockOn(nav, blast, pos);
    if (push === null) continue;
    const landing = bodyLanding(nav, pos, push);
    let fell = false;
    for (let t = 0; t < 200 && !fell; t++) {
      fell = sim.step([NEUTRAL, NEUTRAL, NEUTRAL, NEUTRAL]).some((e) => e.type === 'player_ko' && e.cause === 'ringOut');
    }
    cases += 1;
    if (fell) outs += 1;
    if (fell === landing.out) agree += 1;
    if (!fell && !landing.out) off.push(len2(state.players[0].pos.x - landing.pos.x, state.players[0].pos.z - landing.pos.z));
  }
  off.sort((a, b) => a - b);
  assert.ok(cases >= 80 && outs >= 15, `${cases} cases, ${outs} falls`);
  assert.ok(agree / cases >= 0.95, `${agree} of ${cases} agree`);
  assert.ok(off[Math.floor(off.length * 0.9)] < 0.5, `landing off by ${off[Math.floor(off.length * 0.9)]} m`);
});

test('a solid in between takes most of the push away', () => {
  const { nav, danger } = mapsFor(LAYERED);
  danger.update(stateOf(LAYERED));
  const centre = { ...T1, pos: at(-5.2, 0.32, -4) };
  const behind = knockOn(nav, centre, at(-2.9, 0, -4)); // pillar 10 stands at x -4.5 to -3.5
  const open = knockOn(nav, { ...T1, pos: at(-5.2, 0.32, 0) }, at(-2.9, 0, 0));
  assert.ok(Math.abs(behind.x - open.x * 0.35) < 1e-9, `${behind.x} and ${open.x}`);
});

test('thrown bombs come down where the sim puts them', () => {
  const rnd = seeded(77);
  const { nav, danger } = mapsFor(FLAT);
  for (let k = 0; k < 30; k++) {
    const tier = 1 + (k % 3);
    const { sim, state } = simWith(FLAT, [at(0, -50, 0), at(0, -50, 0)]);
    danger.update(state);
    for (const p of state.players) Object.assign(p, { active: false, alive: false });
    const x = rnd() * 2 - 1;
    const dir = { x: x / len2(x, 1), z: 1 / len2(x, 1) };
    const speed = BOMB.throwSpeed[tier - 1];
    const vel = at(dir.x * speed, BOMB.throwUp[tier - 1], dir.z * speed);
    const bomb = addBomb(state, at(0, 1.7, -5), { tier, phase: 'airborne', vel });
    const end = bombFlight(nav, { pos: bomb.pos, vel, tier, variant: 'standard' }, 100);
    for (let t = 0; t < 100; t++) sim.step([NEUTRAL, NEUTRAL, NEUTRAL, NEUTRAL]);
    const [live] = sim.getState().bombs;
    if (end === null) assert.ok(live === undefined || live.pos.y < 0);
    else assert.ok(len2(live.pos.x - end.x, live.pos.z - end.z) < 0.4, `T${tier}: ${JSON.stringify([live.pos, end])}`);
  }
});

test('edges a blast throws bodies over are dangerous, and nobody places a bomb that throws them out', () => {
  const { nav, danger } = mapsFor(FLAT);
  const risky = withEdgeRisk(nav, danger);
  const state = stateOf(FLAT);
  const bomb = addBomb(state, at(4.5, 0.32, 0), { fuseTicks: 80 });
  risky.update(state);
  const rim = cellOn(nav, 7.5, 0, 0);
  assert.equal(danger.at(rim), SAFE, 'outside the blast');
  assert.equal(risky.at(rim), 80, 'but it is thrown into the void');
  assert.equal(risky.thrownAt(rim), 80);
  assert.equal(risky.at(cellOn(nav, 1.5, 0, 0)), SAFE, 'thrown towards the middle is fine');
  assert.equal(withEdgeRisk(nav, danger), risky, 'one wrapper for all bots');
  assert.ok(isThrownOut(nav, { ...T1, pos: bomb.pos }, at(7.5, 0, 0)));

  state.bombs = [];
  risky.update(state);
  const trial = risky.trial({ pos: at(4.5, 0.32, 0), radius: T1.radius, tier: 1, variant: 'standard' });
  assert.equal(trial.at(rim), trial.blastIn);
});

test('keepFooting stops a body before an edge, and leaves it alone elsewhere', () => {
  const { nav, danger } = mapsFor(FLAT);
  const state = board(FLAT, [{ pos: at(7.9, 0, 0), vel: at(4.6, 0, 0) }, { pos: at(0, 0, 0) }]);
  danger.update(state);
  const east = { x: 1, z: 0 };
  assert.equal(keepFooting(nav, state, state.players[1], east, 4.6), east);
  const kept = keepFooting(nav, state, state.players[0], east, 4.6);
  assert.ok(kept.x < 0.5, JSON.stringify(kept));
});

test('a bot does not run towards the edge when a blast is about to push it, once it has had time to see it', () => {
  const { nav, danger } = mapsFor(FLAT);
  const state = board(FLAT, [{ pos: at(5.2, 0, 0), vel: at(4.6, 0, 0) }]);
  addBomb(state, at(2.9, 0.32, 0), { fuseTicks: 8 });
  danger.update(state);
  const notice = createNotice(6);
  assert.deepEqual(notice(state, danger.blasts()), [], 'too new');
  state.tick += 6;
  state.bombs[0].fuseTicks -= 6;
  danger.update(state);
  const seen = notice(state, danger.blasts());
  assert.equal(seen.length, 1);
  state.bombs[0].fuseTicks = 8;
  const east = { x: 1, z: 0 };
  const [blast] = seen;
  assert.equal(brace(nav, [], state, state.players[0], east, 4.6), east);
  const near = { ...blast, tick: state.tick + 8 };
  const stick = brace(nav, [near], state, { ...state.players[0], pos: at(5.6, 0, 0) }, east, 4.6);
  assert.ok(stick.x <= 0, JSON.stringify(stick));
});

test('bots leave an edge before a bomb throws them over it in at least 95% of cases', () => {
  const rnd = seeded(0xed6e);
  let fell = 0;
  const cases = 60;
  for (let k = 0; k < cases; k++) {
    const difficulty = k % 3 === 2 ? 'hard' : 'normal';
    const z = rnd() * 8 - 4;
    // The rival stands at the rim as well, so there is something to stay for.
    const { sim, state } = simWith(FLAT, [at(7.5, 0, z), at(7.5, 0, z + 2.2)], { seed: k + 1 });
    // Mostly just outside the blast: only the push is dangerous there.
    addBomb(state, at(4.9 - rnd() * 0.5, 0.32, z), { fuseTicks: 40 + Math.floor(rnd() * 30) });
    const bot = createBot({ playerId: 0, difficulty, seed: k, arena: FLAT });
    for (let t = 0; t < 200; t++) {
      if (sim.step([bot.think(sim.getState()), NEUTRAL, NEUTRAL, NEUTRAL])
        .some((e) => e.type === 'player_ko' && e.playerId === 0 && e.cause === 'ringOut')) { fell += 1; break; }
    }
  }
  assert.ok(fell / cases <= 0.05, `${fell} of ${cases} fell`);
});

test('a ring-out is worth more than a hit, and friends and the bot itself count against a plan', () => {
  const rival = { pos: at(6.6, 0, 0), team: 1 };
  const far = { pos: at(-6, 0, -6), team: 0 };
  const plan = { ...T1, pos: at(5.4, 0.32, 0), ticks: 0 };
  const alone = scoreBlast(worldFor(FLAT, board(FLAT, [far, rival])), plan);
  assert.deepEqual([alone.out, alone.hurt, alone.friends], [[1], [1], []]);
  const middle = scoreBlast(worldFor(FLAT, board(FLAT, [far, { pos: at(1.2, 0, 0), team: 1 }])), { ...plan, pos: at(0, 0.32, 0) });
  assert.deepEqual([middle.out, middle.hurt], [[], [1]]);
  assert.ok(alone.score > middle.score + VALUES.ringOut / 2);

  const mate = scoreBlast(worldFor(FLAT, board(FLAT, [far, rival, { pos: at(6.6, 0, 0.8), team: 0 }])), plan);
  assert.deepEqual(mate.friends, [2]);
  assert.ok(mate.score < 0, `a friendly hit costs more than the same enemy hit brings: ${mate.score}`);
  const self = scoreBlast(worldFor(FLAT, board(FLAT, [{ pos: at(6.6, 0, 0.8), team: 0 }, rival])), plan);
  assert.ok(self.score < 0 && self.friends.includes(0));
  const last = scoreBlast(worldFor(FLAT, board(FLAT, [far, { ...rival, pos: at(1.2, 0, 0), hearts: 1 }])), { ...plan, pos: at(0, 0.32, 0) });
  assert.ok(last.score > middle.score, 'the last heart is worth more');
  const later = scoreBlast(worldFor(FLAT, board(FLAT, [far, rival])), { ...plan, ticks: 150 });
  assert.ok(later.score < alone.score, 'somebody may walk away before a long fuse ends');
});

test('it launches a loose bomb at a rival, lights barrels and drops bridges', () => {
  const me = { pos: at(-7, 0, 7), team: 0 };
  // A blast at x = -3 sends the bomb at x = 0 flying east.
  const state = board(FLAT, [me, { pos: at(5.2, 0, 0), team: 1 }]);
  addBomb(state, at(0, 0.32, 0), { fuseTicks: 60 });
  const world = worldFor(FLAT, state);
  const launch = { ...T1, pos: at(-2.7, 0.32, 0), ticks: 0 };
  const shot = scoreBlast(world, launch);
  assert.equal(shot.launched, 1);
  assert.equal(shot.lit, 0);
  state.bombs = [];
  assert.equal(scoreBlast(world, launch).score, 0, 'nothing without the bomb');

  const near = board(LAYERED, [{ pos: at(12, 0, 12), team: 0 }, { pos: at(-2.4, 0, -7.6), team: 1 }]);
  const barrel = scoreBlast(worldFor(LAYERED, near), { ...T1, pos: at(-4.6, 0.32, -10), ticks: 0 });
  assert.equal(PROPS[near.props[0].kind].tier, 2);
  assert.equal(barrel.lit, 1);
  assert.deepEqual(barrel.hurt, [1]);
  near.props[0].status = 'spent';
  assert.deepEqual(scoreBlast(worldFor(LAYERED, near), { ...T1, pos: at(-4.6, 0.32, -10), ticks: 0 }).hurt, []);

  // Solid 15 is a narrow deck over a hole. Tier 1 leaves it alone.
  const over = board(LAYERED, [{ pos: at(-12, 0, 0), team: 0 }, { pos: at(4, 0, 11.5), team: 1 }]);
  const drop = (tier) => scoreBlast(worldFor(LAYERED, over), {
    pos: at(0.4, 0.5, 11.7), radius: BOMB.blastRadius[tier - 1], tier, variant: 'standard', ticks: 0,
  });
  assert.deepEqual(drop(1).decks, []);
  assert.deepEqual(drop(2).decks, [15]);
  assert.ok(drop(2).out.includes(1));
  setStage(over, 15, 'gone');
  assert.deepEqual(drop(2).decks, []);
});

test('throws are worth it when they hit a rival on the head, and never at a friend', () => {
  const bomb = { ...T1, blastRadius: T1.radius, fuseTicks: 75 };
  const east = { x: 1, z: 0 };
  const at47 = (team) => worldFor(FLAT, board(FLAT, [{ pos: at(-4, 0, 0), team: 0 }, { pos: at(0.8, 0, 0), team }]));
  const bonk = scoreThrow(at47(1), bomb, east);
  assert.equal(bonk.victimId, 1);
  assert.ok(bonk.score > 0.4);
  assert.ok(scoreThrow(at47(0), bomb, east).score < 0);
  const heavy = scoreThrow(at47(1), { ...bomb, tier: 3 }, east);
  assert.ok(heavy.victimId === null || heavy.score > bonk.score);
});

/** One bot against somebody who stands still. Counts what happens to them. */
function duel({ arena = FLAT, me, rival, difficulty, seed, ticks = 900, until }) {
  const { sim } = simWith(arena, [me, rival], { seed, kinds: ['bot', 'human'] });
  const bot = createBot({ playerId: 0, difficulty, seed, arena });
  for (let t = 0; t < ticks; t++) {
    const events = sim.step([bot.think(sim.getState()), NEUTRAL, NEUTRAL, NEUTRAL]);
    if (events.some(until)) return true;
  }
  return false;
}

test('in play, bots throw rivals out at an edge and bonk them in the open', () => {
  let outs = 0;
  let bonks = 0;
  for (let seed = 1; seed <= 10; seed++) {
    if (duel({
      me: at(0, 0, 0), rival: at(7, 0, seed / 2 - 3), difficulty: 'hard', seed,
      until: (e) => e.type === 'player_ko' && e.playerId === 1 && e.cause === 'ringOut',
    })) outs += 1;
    if (duel({
      me: at(-4, 0, 0), rival: at(1, 0, seed / 2 - 3), difficulty: 'normal', seed,
      until: (e) => e.type === 'head_bonk' && e.playerId === 1 && e.byId === 0,
    })) bonks += 1;
  }
  assert.ok(outs >= 7, `${outs} of 10 rung out`);
  assert.ok(bonks >= 7, `${bonks} of 10 bonked`);
});

test('a bot pumps a bomb to drop the deck a rival stands on', () => {
  let hits = 0;
  for (let seed = 1; seed <= 8; seed++) {
    if (duel({
      arena: LAYERED, me: at(-0.5, 0, 9.5), rival: at(4, 0, 11.6), difficulty: 'normal', seed, ticks: 700,
      until: (e) => e.type === 'blast' && e.tier >= 2 && e.ownerId === 0 && len2(e.pos.x - 4, e.pos.z - 11.6) < 5.5,
    })) hits += 1;
  }
  assert.ok(hits >= 6, `${hits} of 8`);
});

test('easy bots neither grab nor throw, and the aim error is there on every level', () => {
  assert.deepEqual(['easy', 'normal', 'hard'].map((d) => TACTICS[d].aimErrorDeg), [25, 10, 3]);
  const { sim } = simWith(FLAT, [at(-4, 0, 0), at(1, 0, 0)], { kinds: ['bot', 'human'] });
  const bot = createBot({ playerId: 0, difficulty: 'easy', seed: 3, arena: FLAT });
  for (let t = 0; t < 600; t++) {
    const frame = bot.think(sim.getState());
    assert.equal(frame.held & (BUTTON.GRAB | BUTTON.PUMP), 0);
    sim.step([frame, NEUTRAL, NEUTRAL, NEUTRAL]);
  }
});

test('the same seed plays the same round, and thinking never changes the state', () => {
  const play = () => {
    const arena = getArena('cinderkettle');
    const slots = createSlots(['bot', 'bot', 'bot', 'bot'], 'hard');
    const sim = createSim({ seed: 5, arena, slots, rules: createMatchRules({ chaos: 0, startHearts: 3 }), boss: null });
    const bots = slots.map((_, id) => createBot({ playerId: id, difficulty: 'hard', seed: 40 + id, arena }));
    const log = [];
    for (let t = 0; t < 500; t++) {
      const state = sim.getState();
      const before = t % 50 === 0 ? JSON.stringify(state) : null;
      const frames = bots.map((b) => b.think(state));
      if (before !== null) assert.equal(JSON.stringify(state), before);
      log.push(frames);
      sim.step(frames);
    }
    return JSON.stringify(log);
  };
  assert.equal(play(), play());
});

test('four Hard bots stay under 2 ms per tick on the arena with the most edges', () => {
  const arena = getArena('cinderkettle');
  const slots = createSlots(['bot', 'bot', 'bot', 'bot'], 'hard');
  const sim = createSim({ seed: 9, arena, slots, rules: createMatchRules({ chaos: 0, startHearts: 5 }), boss: null });
  const bots = slots.map((_, id) => createBot({ playerId: id, difficulty: 'hard', seed: 90 + id, arena }));
  const parts = [];
  for (let part = 0; part < 7; part++) {
    let spent = 0;
    for (let t = 0; t < 200; t++) {
      const state = sim.getState();
      const start = performance.now();
      const frames = bots.map((b) => b.think(state));
      spent += performance.now() - start;
      sim.step(frames);
    }
    parts.push(spent / 200);
  }
  // The middle one of seven stretches: a busy machine slows a stretch or two, slow code slows them all.
  const middle = [...parts].sort((a, b) => a - b)[3];
  assert.ok(middle < 2, `${parts.map((p) => p.toFixed(2)).join(', ')} ms per tick`);
});
