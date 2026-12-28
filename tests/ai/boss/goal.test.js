import test from 'node:test';
import assert from 'node:assert/strict';
import { BUTTON, PLAYER } from '../../../src/contracts/constants.js';
import { len2, norm2 } from '../../../src/contracts/dmath.js';
import { createMatchRules, createSlots, hashState } from '../../../src/contracts/types.js';
import { createSim } from '../../../src/sim/index.js';
import { getArena } from '../../../src/arenas/index.js';
import { createBot, createBossBrain } from '../../../src/ai/index.js';
import { besideBoss } from '../../../src/ai/boss/index.js';
import { navWithBoss } from '../../../src/ai/boss/danger.js';
import { BOT_SOURCES, SAFE, mapsFor } from '../../../src/ai/danger.js';
import { bombFlight } from '../../../src/ai/launch.js';
import { createNav } from '../../../src/ai/nav.js';
import { flatArena } from '../helpers/nav-fixtures.js';
import { BOSS_STAGES, neutralInputs, simFor } from './helpers.js';

/** Direct live-sim run of crew bots plus the boss brain on a real campaign setup. */
function runCrew({ campaignId, stageId, crew, difficulty, seed, ticks, onTick }) {
  const { sim, setup } = simFor({ campaignId, stageId, crew, kind: 'bot', difficulty, seed });
  const bots = setup.slots.map((slot, id) => (slot.kind === 'bot'
    ? createBot({ playerId: id, difficulty: slot.difficulty, seed: 1000 + seed * 17 + id, arena: setup.arena })
    : null));
  const brain = createBossBrain({ seed: 900 + seed * 13, arena: setup.arena, boss: setup.boss });
  let exposedAt = null;
  let damage = 0;
  const eventsAll = [];
  for (let t = 0; t < ticks; t++) {
    const state = sim.getState();
    const inputs = state.players.map((_, id) => (bots[id] ? bots[id].think(state) : null));
    const command = brain.think(state);
    const events = sim.step(inputs, command);
    for (const event of events) {
      eventsAll.push(event);
      if (event.type === 'boss_hit') damage += event.damage;
    }
    const after = sim.getState();
    if (after.boss && after.boss.phase === 'exposed' && exposedAt === null) exposedAt = after.tick;
    if (after.boss && after.boss.phase === 'down') break;
    if (onTick) onTick(after, events);
  }
  return { sim, setup, exposedAt, damage, events: eventsAll };
}

test('with no boss, 1200 ticks of four bots on Mossgear keep the old state hash', () => {
  const arena = getArena('mossgear');
  const slots = createSlots(['bot', 'bot', 'bot', 'bot'], 'normal');
  const rules = createMatchRules({ chaos: 0, startHearts: 3, classicStats: true });
  const sim = createSim({ seed: 123, arena, slots, rules, boss: null });
  const bots = slots.map((slot, id) => createBot({
    playerId: id, difficulty: slot.difficulty, seed: 1000 + id, arena,
  }));
  for (let t = 0; t < 1200; t++) {
    const state = sim.getState();
    const inputs = state.players.map((_, id) => bots[id].think(state));
    sim.step(inputs);
  }
  // It was 30becae6 before CX2 made Dob faster (0.94 to 0.98). Classic Stats are on, but a bot still plans its way with
  // the speed of its character. With 0.94 the old hash comes back.
  assert.equal(hashState(sim.getState()), 'c6f61fd2');
});

for (const { bossId, campaignId, stageId } of BOSS_STAGES) {
  test(`two Hard crew bots expose ${bossId} and take a heart within 60 s`, () => {
    const result = runCrew({
      campaignId, stageId, crew: 2, difficulty: 'hard', seed: 5, ticks: 3600,
    });
    assert.ok(result.exposedAt !== null && result.exposedAt <= 3600,
      `${bossId} was never exposed within 60 s`);
    assert.ok(result.damage >= 1, `${bossId} took ${result.damage} damage`);
  });
}

test('bots pick up a power-up while the boss is still closed', () => {
  const { sim, setup } = simFor({
    campaignId: 'fuse-gauntlet', stageId: 'fuse-4', crew: 1, kind: 'bot', difficulty: 'hard', seed: 8,
  });
  const state = sim.getState();
  const me = state.players[0];
  const pickupPos = { x: me.pos.x + 0.8, y: me.pos.y, z: me.pos.z };
  state.pickups.push({ id: state.nextId++, kind: 'speedUp', pos: pickupPos, age: 0 });
  const bot = createBot({ playerId: 0, difficulty: 'hard', seed: 77, arena: setup.arena });
  const brain = createBossBrain({ seed: 88, arena: setup.arena, boss: setup.boss });
  assert.equal(state.boss.phase, 'sleep');
  for (let t = 0; t < 80; t++) {
    const current = sim.getState();
    sim.step([bot.think(current)], brain.think(current));
  }
  const after = sim.getState();
  assert.equal(after.pickups.length, 0, 'pickup was taken');
  assert.equal(after.players[0].stats.speed >= 1, true, 'speed power-up applied');
});

/**
 * A bot on open ground, 7 m from an open boss, with a charged bomb in its hands.
 * @returns {{state: object, bomb: object, thinkFor: (ticks: number) => number}} `thinkFor` counts the bomb buttons
 */
function armed({ seed = 4, crew = 2 } = {}) {
  const { setup } = simFor({ campaignId: 'grandwicks-clockloft', stageId: 'wick-4', crew, kind: 'bot', seed });
  const arena = flatArena(16);
  const sim = createSim({ seed, arena, slots: setup.slots, rules: setup.rules, boss: setup.boss });
  const state = sim.getState();
  state.boss.pos = { x: 0, y: 0, z: 0 };
  state.boss.phase = 'exposed';
  state.boss.phaseTicks = 10;
  state.players.slice(0, crew).forEach((player, id) => {
    player.pos = { x: 7, y: 0, z: -14 * id };
    player.facing = { x: -1, z: 0 };
    player.grounded = true;
  });
  const bomb = {
    id: state.nextId++, ownerId: 0, carrierId: 0, variant: 'standard', tier: 2, phase: 'carried',
    pos: { x: 7, y: PLAYER.height + 0.5, z: 0 }, vel: { x: 0, y: 0, z: 0 }, fuseTicks: 60, blastRadius: 3.25, remote: false, hops: 0,
  };
  state.bombs.push(bomb);
  state.players[0].carryingId = bomb.id;
  state.players[0].pumpTicks = 30;
  const bot = createBot({ playerId: 0, difficulty: 'normal', seed: 9, arena });
  const thinkFor = (ticks) => {
    let presses = 0;
    for (let t = 0; t < ticks; t++) {
      const frame = bot.think(state);
      if ((frame.pressed & BUTTON.BOMB) !== 0) presses += 1;
      if (len2(frame.moveX, frame.moveZ) > 0.01) state.players[0].facing = norm2(frame.moveX, frame.moveZ);
      state.tick += 1;
    }
    return presses;
  };
  return { state, bomb, thinkFor };
}

test('a bot throws at the open boss, but not over a crewmate in the way or into one beside him', () => {
  assert.ok(armed().thinkFor(8) > 0, 'nobody in the way: it throws');
  const inTheWay = armed();
  inTheWay.state.players[1].pos = { x: 5, y: 0, z: 0 };
  assert.equal(inTheWay.thinkFor(8), 0, 'a crewmate on the line');
  const beside = armed();
  beside.state.players[1].pos = { x: 4.2, y: 0, z: 2 };
  assert.equal(beside.thinkFor(8), 0, 'a crewmate where the bomb comes to rest');
});

test('under Hot Potato a bot gets rid of a bomb before it goes off in its hands', () => {
  const { state, bomb, thinkFor } = armed();
  state.boss.phase = 'hunt';
  state.boss.stage = 3; // it takes a Tier 3 now, so there is no reason to throw a Tier 2
  assert.equal(thinkFor(8), 0, 'it keeps the bomb while the fuse rests');
  state.mutators.push({ id: 'hotPotato', ticksLeft: 600 });
  bomb.fuseTicks = 30;
  assert.ok(thinkFor(8) > 0);
});

test('a bomb thrown at the boss is dangerous where it comes to rest, not behind him', () => {
  const { state, bomb } = armed();
  const arena = flatArena(16);
  Object.assign(bomb, { phase: 'airborne', carrierId: null, vel: { x: -8, y: 5.5, z: 0 } });
  state.players[0].carryingId = null;
  const plain = mapsFor(arena, BOT_SOURCES).danger;
  const aware = mapsFor(arena, Object.freeze(BOT_SOURCES.map(besideBoss))).danger;
  const inFront = { x: 5, y: 0, z: 0 };
  const behind = { x: -3, y: 0, z: 0 };
  plain.update(state);
  aware.update(state);
  assert.notEqual(plain.atPos(behind), SAFE, 'without the boss it flies on');
  assert.notEqual(aware.atPos(inFront), SAFE);
  assert.equal(aware.atPos(behind), SAFE);
  // With no boss the source gets the very same nav.
  const seen = [];
  besideBoss((_state, _sink, nav) => seen.push(nav))({ boss: null }, null, arena);
  assert.equal(seen[0], arena);
});

test('the forecast of a bomb that meets the boss ends where the sim puts it, also when it comes down on him', () => {
  const flights = [
    { x: 0.3, y: 5, vx: -2 }, { x: -0.4, y: 5, vx: 1 }, { x: 2.5, y: 4.5, vx: -4 }, { x: 4, y: 3, vx: -6 }, { x: 6, y: 1.8, vx: -8 },
  ];
  for (const { x, y, vx } of flights) {
    const { setup } = simFor({ campaignId: 'grandwicks-clockloft', stageId: 'wick-4', crew: 1, seed: 4 });
    const arena = flatArena(16);
    const sim = createSim({ seed: 4, arena, slots: setup.slots, rules: setup.rules, boss: setup.boss });
    const state = sim.getState();
    Object.assign(state.boss, { pos: { x: 0, y: 0, z: 0 }, phase: 'exposed', phaseTicks: 0 });
    state.players[0].pos = { x: 12, y: 0, z: 12 };
    const bomb = {
      id: state.nextId++, ownerId: 0, carrierId: null, variant: 'standard', tier: 2, phase: 'airborne',
      pos: { x, y, z: 0.2 }, vel: { x: vx, y: 0, z: 0.5 }, fuseTicks: 90, blastRadius: 3.25, remote: false, hops: 0,
    };
    state.bombs.push(bomb);
    const forecast = bombFlight(navWithBoss(createNav(arena), state.boss), bomb, 60);
    for (let t = 0; t < 60; t++) sim.step(neutralInputs(), null);
    const real = sim.getState().bombs.find((b) => b.id === bomb.id).pos;
    const error = len2(forecast.x - real.x, forecast.z - real.z);
    assert.ok(error < 0.5, `from x ${x}: forecast ${forecast.x.toFixed(2)}, ${forecast.z.toFixed(2)}, sim ${real.x.toFixed(2)}, ${real.z.toFixed(2)}`);
  }
});

test('a bot notices a boss attack after a part of its reaction delay, never at once, and then walks straight out', () => {
  const firstStep = (difficulty) => {
    const { state } = armed();
    state.bombs = [];
    state.players[0].carryingId = null;
    Object.assign(state.boss, { phase: 'telegraph', phaseTicks: 0, attack: 'waxSpit', targetPos: { x: 6, y: 0, z: 0 } });
    const bot = createBot({ playerId: 0, difficulty, seed: 9, arena: flatArena(16) });
    for (let t = 0; t < 45; t++) {
      state.boss.phaseTicks = t;
      if (bot.think(state).moveX > 0.99) return t;
      state.tick += 1;
    }
    return Infinity;
  };
  const [easy, normal, hard] = ['easy', 'normal', 'hard'].map(firstStep);
  assert.ok(hard >= 2 && hard < normal && normal < easy && easy <= 18, `hard ${hard}, normal ${normal}, easy ${easy}`);
});

test('a bot leaves its bomb when it was pushed out of reach, instead of grabbing at it until it explodes', () => {
  const { state, bomb } = armed();
  Object.assign(state.boss, { phase: 'hunt', phaseTicks: 200 });
  Object.assign(bomb, { phase: 'resting', carrierId: null, pos: { x: 8.25, y: 0.5, z: 0 }, fuseTicks: 58 });
  state.players[0].carryingId = null;
  const bot = createBot({ playerId: 0, difficulty: 'normal', seed: 9, arena: flatArena(16) });
  let grabs = 0;
  let away = 0;
  for (; bomb.fuseTicks > 30; bomb.fuseTicks--) {
    const frame = bot.think(state);
    if ((frame.pressed & BUTTON.GRAB) !== 0) grabs += 1;
    if (frame.moveX < -0.3) away += 1;
    state.tick += 1;
  }
  assert.ok(grabs > 0 && grabs <= 6, `${grabs} grabs`);
  assert.ok(away > 5, `${away} ticks on the way out`);
});

test('a bot waits for its own remote bomb and picks it up, although the danger map gives it a short time', () => {
  const { state, bomb } = armed();
  Object.assign(state.boss, { phase: 'hunt', phaseTicks: 200 });
  Object.assign(bomb, { phase: 'resting', carrierId: null, pos: { x: 7.2, y: 0.5, z: 0 }, fuseTicks: 90, remote: true });
  Object.assign(state.players[0], { carryingId: null });
  state.players[0].stats.remote = true;
  const bot = createBot({ playerId: 0, difficulty: 'normal', seed: 9, arena: flatArena(16) });
  let grabs = 0;
  for (; bomb.fuseTicks > 50; bomb.fuseTicks--) {
    const frame = bot.think(state);
    if ((frame.pressed & BUTTON.GRAB) !== 0) grabs += 1;
    assert.ok(len2(frame.moveX, frame.moveZ) < 0.01, `it walked away with ${bomb.fuseTicks} ticks left`);
    state.tick += 1;
  }
  assert.ok(grabs > 0);
});

test('Mini Bombs are saved for the open boss, unless nobody is left who could open him', () => {
  const presses = (mateHasMinis) => {
    const { state, thinkFor } = armed();
    state.bombs = [];
    Object.assign(state.players[0], { carryingId: null });
    Object.assign(state.boss, { phase: 'hunt', phaseTicks: 0 });
    state.players[0].stats.mini = 2;
    state.players[1].stats.mini = mateHasMinis ? 2 : 0;
    return thinkFor(20);
  };
  assert.equal(presses(false), 0, 'the crewmate can open him');
  assert.ok(presses(true) > 0, 'both have Minis only');
});

test('a lone Normal bot uses the openings it makes itself', () => {
  // With the rhythm of a full crew it opened him 70 times in 15 minutes and rested through every opening.
  let damage = 0;
  for (let seed = 1; seed <= 6; seed++) {
    damage += runCrew({
      campaignId: 'fuse-gauntlet', stageId: 'fuse-4', crew: 1, difficulty: 'normal', seed, ticks: 5400,
    }).damage;
  }
  assert.ok(damage >= 4, `${damage} damage in six fights of 90 s`);
});

test('a bot leaves a power-up alone that lies within the slam of the boss', () => {
  const towards = (x) => {
    const { state } = armed();
    state.bombs = [];
    Object.assign(state.players[0], { carryingId: null });
    state.players[0].stats.mini = 2; // nothing else to do until the crewmate opens him
    Object.assign(state.boss, { phase: 'hunt', phaseTicks: 0, pos: { x: 2, y: 0, z: 0 } });
    state.pickups.push({ id: state.nextId++, kind: 'bombUp', pos: { x, y: 0.5, z: 5 }, age: 0 });
    const frame = createBot({ playerId: 0, difficulty: 'normal', seed: 9, arena: flatArena(16) }).think(state);
    return frame.moveZ > 0.5;
  };
  assert.equal(towards(8), true, 'out of his reach: it fetches it');
  assert.equal(towards(2), true, 'five metres away from him');
  const { state } = armed();
  state.bombs = [];
  Object.assign(state.players[0], { carryingId: null, pos: { x: 6.5, y: 0, z: 0 } });
  Object.assign(state.boss, { phase: 'hunt', phaseTicks: 0, pos: { x: 2, y: 0, z: 0 } });
  state.pickups.push({ id: state.nextId++, kind: 'bombUp', pos: { x: 3.7, y: 0.5, z: 0 }, age: 0 });
  const frame = createBot({ playerId: 0, difficulty: 'normal', seed: 9, arena: flatArena(16) }).think(state);
  assert.ok(frame.moveX > -0.5, 'at his feet: it does not');
});

test('a crew of four Normal bots gets up to Overwick and wears him down instead of standing below', () => {
  // Seed 2 used to stall for 15 minutes: the crew stood beside the foot of a ramp with charged bombs.
  const result = runCrew({
    campaignId: 'fuse-gauntlet', stageId: 'fuse-4', crew: 4, difficulty: 'normal', seed: 2, ticks: 5400,
  });
  assert.ok(result.damage >= 6, `${result.damage} damage in 90 s`);
});

/**
 * A lone Normal bot against a boss, both put where a match of the campaign report stood still for ever. `bossAt` gives
 * the place of the boss for each tick: there the walls and the bot kept him, whatever the seed.
 * @returns {{sim: object, step: () => object[]}}
 */
function stalled({ campaignId, stageId, charId, me, bossAt }) {
  const { sim, setup } = simFor({ campaignId, stageId, crew: 1, kind: 'bot', difficulty: 'normal', seed: 3 });
  const state = sim.getState();
  for (const crate of state.crates) crate.alive = false; // the fight had cleared them away
  Object.assign(state.players[0], { pos: me, grounded: true, charId });
  Object.assign(state.boss, { pos: bossAt(0), phase: 'hunt', phaseTicks: 0 });
  const bot = createBot({ playerId: 0, difficulty: 'normal', seed: 9, arena: setup.arena });
  const brain = createBossBrain({ seed: 88, arena: setup.arena, boss: setup.boss });
  const step = () => {
    const events = sim.step([bot.think(sim.getState())], brain.think(sim.getState()));
    Object.assign(sim.getState().boss.pos, bossAt(sim.getState().tick));
    return events;
  };
  return { sim, step };
}

test('a bot that finds no good throw gets rid of its bomb instead of carrying it for ever', () => {
  // Kilnmaw stands against the wall below the ledge. From the places nearby every throw at him is too close.
  const { sim, step } = stalled({
    campaignId: 'grandwicks-clockloft', stageId: 'wick-2', charId: 'mox', me: { x: -9.1, y: 1.5, z: -9 }, bossAt: () => ({ x: -13.6, y: 0, z: -9 }),
  });
  const state = sim.getState();
  state.boss.hp = 3;
  state.boss.stage = 3;
  const bomb = {
    id: state.nextId++, ownerId: 0, carrierId: 0, variant: 'standard', tier: 2, phase: 'carried',
    pos: { x: -9.1, y: 1.5 + PLAYER.height + 0.5, z: -9 }, vel: { x: 0, y: 0, z: 0 }, fuseTicks: 55, blastRadius: 3.4, remote: false, hops: 0,
  };
  state.bombs.push(bomb);
  Object.assign(state.players[0], { carryingId: bomb.id, pumpTicks: 30 });
  let ticks = 0;
  while (sim.getState().players[0].carryingId === bomb.id && ticks < 3600) { step(); ticks += 1; }
  assert.ok(ticks < 3600, 'it still carries the bomb after a minute');
});

test('a bot gives up a power-up at the feet of the boss and goes back to the fight', () => {
  // Overwick follows it to and fro on the keep, 1 s each way. When he makes room it turns to the power-up beside him,
  // when he comes back to the heart on the far side, and it never reaches either.
  const bossAt = (tick) => ({ x: 1.8 + (0.65 * Math.abs((tick % 120) - 60)) / 60, y: 4.5, z: -1.2 });
  const { sim, step } = stalled({
    campaignId: 'fuse-gauntlet', stageId: 'fuse-4', charId: 'dob', me: { x: 2, y: 1.5, z: -7.5 }, bossAt,
  });
  const state = sim.getState();
  state.players[0].stats.mini = 5;
  state.pickups.push({ id: state.nextId++, kind: 'bombUp', pos: { x: -1.5, y: 4.5, z: -1.5 }, age: 0 });
  state.pickups.push({ id: state.nextId++, kind: 'heart', pos: { x: 9, y: 1.5, z: 9 }, age: 0 });
  let bombs = 0;
  for (let t = 0; t < 3600; t++) bombs += step().filter((event) => event.type === 'bomb_placed').length;
  assert.ok(bombs >= 3, `${bombs} bombs in a minute`);
});
