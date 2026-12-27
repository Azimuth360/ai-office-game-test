import test from 'node:test';
import assert from 'node:assert/strict';

import { createMatch } from '../../../src/modes/index.js';
import { assertValid, createInputFrame, createMatchRules, createSlots, validate } from '../../../src/contracts/types.js';
import { validateEvent } from '../../../src/contracts/events.js';
import { GRAYBOX_ARENA } from '../../../src/contracts/constants.js';
import {
  makeBossDef, makeFakeBotFactory, makeFakeBossBrainFactory, makeFakeSimFactory, makeMatchConfig, makeSlots,
  koPlayer,
} from '../helpers/fake.js';

const NO_INPUTS = [null, null, null, null];

/**
 * Runs a match update loop until matchEnd, collecting events and per-update data.
 * @param {object} match A Match.
 * @param {(events: object[]) => object[]} [inputsFor] Inputs for each update.
 * @param {object} [options] Options.
 * @param {Function} [options.onUpdate] Called after each update.
 * @param {number} [options.maxUpdates] Safety limit.
 * @returns {object[]} All emitted events.
 */
function runToEnd(match, inputsFor = () => NO_INPUTS, options = {}) {
  const all = [];
  const maxUpdates = options.maxUpdates ?? 200000;
  let updates = 0;
  while (match.getView().phase !== 'matchEnd') {
    updates += 1;
    assert.ok(updates <= maxUpdates, 'match did not reach matchEnd in time');
    const events = match.update(inputsFor(updates));
    if (options.onUpdate) options.onUpdate(events, updates);
    for (const event of events) all.push(event);
  }
  return all;
}

test('phases change on the exact updates and the sim is frozen outside live phases', () => {
  const simFactory = makeFakeSimFactory({
    onStep(state, ctx) {
      if (ctx.roundIndex === 1 && ctx.tick === 3) koPlayer(state, 1, { points: 10 });
      if (ctx.roundIndex === 2 && ctx.tick === 1) koPlayer(state, 1, { points: 10 });
    },
  });
  const config = makeMatchConfig({
    slots: createSlots(['human', 'human', 'off', 'off']),
    roundsToWin: 2,
    rules: createMatchRules({ roundTicks: 5 }),
  });
  const match = createMatch(config, { createSim: simFactory.createSim });
  const sims = simFactory.sims;
  const eventsByUpdate = new Map();
  const phases = [];
  let ticksByUpdate = [];
  const roundWinners = [];
  const results = [];

  for (let updateNo = 1; updateNo <= 963; updateNo++) {
    const events = match.update(NO_INPUTS);
    const view = match.getView();
    validate('MatchView', view);
    for (const event of events) assert.deepEqual(validateEvent(event), []);
    eventsByUpdate.set(updateNo, events);
    phases[updateNo] = view.phase;
    ticksByUpdate[updateNo] = view.phaseTicksLeft;
    roundWinners[updateNo] = view.roundWinnerId;
    results[updateNo] = match.getResult();
    if (updateNo <= 300) {
      assert.equal(sims.length, 1);
      assert.equal(sims[0].steps.length, 0, `no sim step before live at update ${updateNo}`);
      assert.equal(view.phase, updateNo <= 120 ? 'intro' : 'countdown');
    } else if (updateNo <= 303) {
      assert.equal(sims[0].steps.length, updateNo - 300);
    } else if (updateNo <= 482) {
      assert.equal(sims[0].steps.length, 3, 'roundEnd must not step the sim');
      assert.equal(view.phase, 'roundEnd');
    } else if (updateNo <= 782) {
      assert.equal(sims.length, 2);
      assert.equal(sims[1].steps.length, 0, 'new round intro/countdown must not step');
      assert.equal(view.phase, updateNo <= 602 ? 'intro' : 'countdown');
    } else if (updateNo <= 783) {
      assert.equal(sims[1].steps.length, 1);
      assert.equal(view.phase, 'roundEnd');
    } else if (updateNo <= 962) {
      assert.equal(sims[1].steps.length, 1, 'final roundEnd must not step the sim');
      assert.equal(view.phase, 'roundEnd');
    } else {
      assert.equal(view.phase, 'matchEnd');
      assert.equal(sims[1].steps.length, 1);
    }
  }

  const typesAt = (n) => eventsByUpdate.get(n).map((event) => event.type);
  assert.deepEqual(typesAt(1), ['match_phase']);
  assert.deepEqual(eventsByUpdate.get(1)[0], {
    type: 'match_phase', tick: 0, phase: 'intro', round: 1,
  });
  assert.deepEqual(typesAt(121), ['match_phase']);
  assert.deepEqual(eventsByUpdate.get(121)[0], {
    type: 'match_phase', tick: 0, phase: 'countdown', round: 1,
  });
  assert.deepEqual(typesAt(301), ['match_phase']);
  assert.deepEqual(eventsByUpdate.get(301)[0], {
    type: 'match_phase', tick: 1, phase: 'playing', round: 1,
  });
  assert.equal(ticksByUpdate[301], 4);
  assert.equal(ticksByUpdate[302], 3);
  assert.equal(phases[120], 'intro');
  assert.equal(phases[121], 'countdown');
  assert.equal(phases[300], 'countdown');
  assert.equal(phases[301], 'playing');
  assert.deepEqual(typesAt(302), []);

  // Round 1 ends on live tick 3, at update 303.
  assert.deepEqual(typesAt(303), ['round_end', 'match_phase']);
  assert.deepEqual(eventsByUpdate.get(303)[0], {
    type: 'round_end', tick: 3, winnerId: 0, winnerTeam: null, reason: 'lastStanding',
  });
  assert.deepEqual(eventsByUpdate.get(303)[1], {
    type: 'match_phase', tick: 3, phase: 'roundEnd', round: 1,
  });
  assert.equal(phases[482], 'roundEnd');
  assert.equal(roundWinners[303], 0);
  assert.equal(roundWinners[482], 0);

  // Next round intro at 303 + 180 = 483, and round winner fields clear there.
  assert.deepEqual(typesAt(483), ['match_phase']);
  assert.deepEqual(eventsByUpdate.get(483)[0], {
    type: 'match_phase', tick: 0, phase: 'intro', round: 2,
  });
  assert.equal(match.getView().round, 2);
  assert.equal(roundWinners[483], null);

  assert.deepEqual(typesAt(603), ['match_phase']);
  assert.deepEqual(eventsByUpdate.get(603)[0], {
    type: 'match_phase', tick: 0, phase: 'countdown', round: 2,
  });
  assert.deepEqual(typesAt(783), ['match_phase', 'round_end', 'match_phase']);
  assert.equal(eventsByUpdate.get(783)[0].phase, 'playing');
  assert.equal(eventsByUpdate.get(783)[1].winnerId, 0);
  assert.equal(eventsByUpdate.get(783)[2].phase, 'roundEnd');
  assert.equal(results[783], null);
  assert.equal(results[962], null);
  assert.ok(results[963]);

  // Final roundEnd lasts 180 views (updates 783..962), then matchEnd at 963.
  assert.deepEqual(typesAt(963), ['match_phase', 'match_end']);
  assert.deepEqual(eventsByUpdate.get(963)[0], {
    type: 'match_phase', tick: 1, phase: 'matchEnd', round: 2,
  });
  assert.deepEqual(eventsByUpdate.get(963)[1], {
    type: 'match_end', tick: 1, winnerId: 0, winnerTeam: null,
  });
  const endView = match.getView();
  assert.equal(endView.phase, 'matchEnd');
  assert.equal(endView.phaseTicksLeft, 0);
  assert.equal(endView.matchWinnerId, 0);
  assert.equal(endView.matchWinnerTeam, null);
  assert.deepEqual(endView.wins, [2, 0, 0, 0, 0, 0, 0, 0]);
  const result = match.getResult();
  assert.ok(result);
  assert.deepEqual(validate('MatchResult', result), []);
  assert.equal(result.ticks, 4);

  // Later updates after matchEnd are no-ops.
  assert.deepEqual(match.update(NO_INPUTS), []);
  assert.deepEqual(match.update(NO_INPUTS), []);
  assert.equal(match.getView().phase, 'matchEnd');
});

test('best of 1 to 5 ends when a side first reaches roundsToWin', () => {
  for (let roundsToWin = 1; roundsToWin <= 5; roundsToWin++) {
    const simFactory = makeFakeSimFactory({
      onStep(state, ctx) {
        if (ctx.tick === 1) koPlayer(state, 1, { points: 5 });
      },
    });
    const config = makeMatchConfig({
      slots: createSlots(['human', 'human', 'off', 'off']),
      roundsToWin,
      rules: createMatchRules({ roundTicks: 5 }),
    });
    const match = createMatch(config, { createSim: simFactory.createSim });
    let roundEnds = 0;
    let matchEnds = 0;
    const events = runToEnd(match, () => NO_INPUTS, {
      onUpdate(updateEvents) {
        for (const event of updateEvents) {
          validateEvent(event);
          if (event.type === 'round_end') roundEnds += 1;
          if (event.type === 'match_end') matchEnds += 1;
        }
        validate('MatchView', match.getView());
      },
    });
    assert.equal(roundEnds, roundsToWin, `round_end count for best of ${roundsToWin}`);
    assert.equal(matchEnds, 1);
    assert.equal(simFactory.sims.length, roundsToWin, 'one new sim per round');
    const view = match.getView();
    assert.equal(view.matchWinnerId, 0);
    assert.equal(view.wins[0], roundsToWin);
    assert.equal(view.phaseTicksLeft, 0);
    assert.equal(match.getResult().ticks, roundsToWin, 'one live tick per round');
    assert.equal(match.getResult().mode, 'battle');
    // Every phase transition event is present for each round.
    for (let round = 1; round <= roundsToWin; round++) {
      assert.ok(events.some((e) => e.type === 'match_phase' && e.phase === 'intro' && e.round === round));
      assert.ok(events.some((e) => e.type === 'match_phase' && e.phase === 'countdown' && e.round === round));
      assert.ok(events.some((e) => e.type === 'match_phase' && e.phase === 'playing' && e.round === round));
      assert.ok(events.some((e) => e.type === 'match_phase' && e.phase === 'roundEnd' && e.round === round));
    }
  }
});

test('draws and timeUp score nobody and do not end a best-of match', () => {
  const simFactory = makeFakeSimFactory({
    onStep(state, ctx) {
      if (ctx.roundIndex === 2 && ctx.tick === 1) koPlayer(state, 1, { points: 10 });
    },
  });
  const config = makeMatchConfig({
    slots: createSlots(['human', 'human', 'off', 'off']),
    roundsToWin: 1,
    rules: createMatchRules({ roundTicks: 2, suddenDeath: false }),
  });
  const match = createMatch(config, { createSim: simFactory.createSim });
  const roundEnds = [];
  const phases = [];
  const events = runToEnd(match, () => NO_INPUTS, {
    onUpdate(updateEvents) {
      for (const event of updateEvents) {
        validateEvent(event);
        if (event.type === 'round_end') roundEnds.push(event);
      }
      const view = match.getView();
      validate('MatchView', view);
      phases.push({ update: phases.length + 1, phase: view.phase, wins: [...view.wins] });
    },
  });
  assert.equal(roundEnds.length, 2);
  assert.deepEqual(roundEnds[0], {
    type: 'round_end', tick: 2, winnerId: null, winnerTeam: null, reason: 'timeUp',
  });
  assert.deepEqual(roundEnds[1], {
    type: 'round_end', tick: 1, winnerId: 0, winnerTeam: null, reason: 'lastStanding',
  });
  // After the timeUp draw nobody has a win and a new round starts.
  const round2Intro = phases.find((entry) => entry.phase === 'intro' && entry.update > 120);
  assert.ok(round2Intro, 'round 2 intro exists after the timeUp draw');
  assert.deepEqual(round2Intro.wins, [0, 0, 0, 0, 0, 0, 0, 0]);
  const matchEnd = events.find((event) => event.type === 'match_end');
  assert.deepEqual(matchEnd, { type: 'match_end', tick: 1, winnerId: 0, winnerTeam: null });
  assert.equal(match.getResult().ticks, 3);
  assert.equal(match.getView().wins[0], 1);
});

test('a seat request replaces a bot only at the next round intro and emits seat_changed', () => {
  const simFactory = makeFakeSimFactory({
    onStep(state, ctx) {
      if (ctx.tick === 1) koPlayer(state, 1, { points: 10 });
    },
  });
  const botFactory = makeFakeBotFactory();
  const config = makeMatchConfig({
    slots: makeSlots(['human', 'bot', 'off', 'off'], {
      0: { team: 0 },
      1: { team: 1, charId: 'pipla', palette: 0 },
    }),
    roundsToWin: 2,
    rules: createMatchRules({ roundTicks: 5 }),
  });
  const match = createMatch(config, {
    createSim: simFactory.createSim,
    createBot: botFactory.createBot,
  });
  const firstSlot = {
    kind: 'human', charId: 'mox', palette: 0, team: 1, difficulty: 'normal',
    assist: 'off', startHearts: null, loadout: null,
  };
  const lastSlot = {
    kind: 'human', charId: 'dob', palette: 0, team: 1, difficulty: 'normal',
    assist: 'light', startHearts: null, loadout: null,
  };
  assertValid('PlayerSlot', firstSlot);
  assertValid('PlayerSlot', lastSlot);
  match.requestSeat(1, firstSlot);
  match.requestSeat(1, lastSlot);
  assert.throws(() => match.requestSeat(4, lastSlot), TypeError);
  assert.throws(() => match.requestSeat(-1, lastSlot), TypeError);
  assert.throws(() => match.requestSeat(1, { kind: 'human' }), TypeError);

  const frame0 = Object.freeze(createInputFrame({ moveX: -0.5, moveZ: 0 }));
  const frame1 = Object.freeze(createInputFrame({ moveX: 0.25, moveZ: -0.25 }));
  const humanInputs = Object.freeze([frame0, frame1, null, null]);
  let seatChanged = [];
  runToEnd(match, () => humanInputs, {
    onUpdate(updateEvents, updateNo) {
      for (const event of updateEvents) {
        validateEvent(event);
        if (event.type === 'seat_changed') seatChanged.push({ updateNo, event });
      }
      if (updateNo < 481) {
        assert.equal(seatChanged.length, 0, 'seat_changed must not fire during round 1');
      }
      validate('MatchView', match.getView());
    },
  });

  assert.equal(simFactory.sims.length, 2);
  // Round 1 still used the bot seat and called the bot's think().
  assert.equal(simFactory.sims[0].config.slots[1].kind, 'bot');
  assert.equal(botFactory.bots.length, 1);
  assert.deepEqual(botFactory.bots[0].thinkTicks, [0]);
  assert.equal(simFactory.sims[0].steps[0].inputs[1].moveX, 0.25);
  // Round 2 used the last requested slot (the last request per seat wins).
  assert.equal(simFactory.sims[1].config.slots[1].kind, 'human');
  assert.equal(simFactory.sims[1].config.slots[1].charId, 'dob');
  assert.equal(simFactory.sims[1].config.slots[1].assist, 'light');
  assert.deepEqual(simFactory.sims[1].steps[0].inputs[1], frame1);
  assert.deepEqual(simFactory.sims[1].steps[0].inputs[0], frame0);
  assert.equal(botFactory.bots.length, 1, 'no bot is created for the replaced seat');
  assert.equal(seatChanged.length, 1);
  assert.deepEqual(seatChanged[0].event, {
    type: 'seat_changed', tick: 0, seat: 1, kind: 'human',
  });
  // The seat event is directly after round 2's intro event.
  assert.equal(seatChanged[0].updateNo, 481);
  const result = match.getResult();
  assert.deepEqual(validate('MatchResult', result), []);
  assert.equal(result.players.find((p) => p.playerId === 1).charId, 'dob');
  assert.equal(result.assisted, true);
  assert.equal(result.winnerTeam, 0);
});

test('round 2 intro emits match_phase intro then seat_changed in order', () => {
  const simFactory = makeFakeSimFactory({
    onStep(state, ctx) {
      if (ctx.tick === 1) koPlayer(state, 1, { points: 10 });
    },
  });
  const botFactory = makeFakeBotFactory();
  const config = makeMatchConfig({
    slots: makeSlots(['human', 'bot', 'off', 'off'], { 0: { team: 0 }, 1: { team: 1 } }),
    roundsToWin: 2,
    rules: createMatchRules({ roundTicks: 5 }),
  });
  const match = createMatch(config, {
    createSim: simFactory.createSim,
    createBot: botFactory.createBot,
  });
  match.requestSeat(1, {
    kind: 'human', charId: 'tuggs', palette: 1, team: 1, difficulty: 'easy',
    assist: 'handicap', startHearts: null, loadout: null,
  });
  let boundaryEvents = [];
  runToEnd(match, () => NO_INPUTS, {
    onUpdate(updateEvents, updateNo) {
      if (updateNo === 481) boundaryEvents = updateEvents;
    },
  });
  assert.deepEqual(boundaryEvents.map((event) => event.type), ['match_phase', 'seat_changed']);
  assert.deepEqual(boundaryEvents[0], {
    type: 'match_phase', tick: 0, phase: 'intro', round: 2,
  });
  assert.deepEqual(boundaryEvents[1], {
    type: 'seat_changed', tick: 0, seat: 1, kind: 'human',
  });
  assert.equal(match.getResult().assisted, false);
});

test('sim events come first, then match events, all with the sim tick', () => {
  const simFactory = makeFakeSimFactory({
    onStep(state, ctx, emit) {
      emit('taunt', { playerId: 0 });
      emit('taunt', { playerId: 1 });
      if (ctx.tick === 1) koPlayer(state, 1, { points: 10 });
    },
  });
  const config = makeMatchConfig({
    slots: createSlots(['human', 'human', 'off', 'off']),
    roundsToWin: 1,
    rules: createMatchRules({ roundTicks: 5 }),
  });
  const match = createMatch(config, { createSim: simFactory.createSim });
  for (let i = 0; i < 300; i++) match.update(NO_INPUTS);
  const events = match.update(NO_INPUTS);
  assert.deepEqual(events.map((event) => event.type), [
    'taunt', 'taunt', 'match_phase', 'round_end', 'match_phase',
  ]);
  assert.deepEqual(events.map((event) => event.tick), [1, 1, 1, 1, 1]);
  assert.equal(events[2].phase, 'playing');
  assert.equal(events[3].winnerId, 0);
  assert.equal(events[4].phase, 'roundEnd');
  for (const event of events) assert.deepEqual(validateEvent(event), []);
});

test('suddenDeath begins when the ring leaves idle', () => {
  const simFactory = makeFakeSimFactory({ ringPhaseAfter: 2 });
  const config = makeMatchConfig({
    slots: createSlots(['human', 'human', 'off', 'off']),
    roundsToWin: 1,
    rules: createMatchRules({ roundTicks: 10 }),
  });
  const match = createMatch(config, { createSim: simFactory.createSim });
  for (let i = 0; i < 300; i++) {
    const events = match.update(NO_INPUTS);
    if (i === 0 || i === 120) {
      assert.deepEqual(events.map((event) => event.type), ['match_phase']);
    } else {
      assert.deepEqual(events, []);
    }
  }
  const playingEvents = match.update(NO_INPUTS);
  assert.deepEqual(playingEvents.map((event) => event.phase), ['playing']);
  assert.equal(match.getView().phase, 'playing');
  assert.equal(match.getView().phaseTicksLeft, 9);
  const suddenEvents = match.update(NO_INPUTS);
  assert.deepEqual(suddenEvents, [{
    type: 'match_phase', tick: 2, phase: 'suddenDeath', round: 1,
  }]);
  assert.equal(match.getView().phase, 'suddenDeath');
  assert.equal(match.getView().phaseTicksLeft, 8);
  assert.deepEqual(match.update(NO_INPUTS), []);
  assert.equal(match.getView().phase, 'suddenDeath');
});

test('getArena falls back to the graybox and throws clearly otherwise', () => {
  const simFactory = makeFakeSimFactory();
  const grayConfig = makeMatchConfig({ arenaId: 'graybox' });
  const grayMatch = createMatch(grayConfig, { createSim: simFactory.createSim });
  assert.equal(grayMatch.getArena(), GRAYBOX_ARENA);
  assert.equal(simFactory.sims[0].config.arena, GRAYBOX_ARENA);

  const missingConfig = makeMatchConfig({ arenaId: 'mossgear' });
  assert.throws(
    () => createMatch(missingConfig, { createSim: makeFakeSimFactory().createSim }),
    (error) => error instanceof TypeError && /mossgear/.test(error.message),
  );
  const nullLookup = createMatch.bind(null, missingConfig);
  assert.throws(
    () => nullLookup({ createSim: makeFakeSimFactory().createSim, getArena: () => null }),
    (error) => error instanceof TypeError && /mossgear/.test(error.message),
  );

  const customArena = { ...GRAYBOX_ARENA, id: 'mossgear', name: 'Mock Mossgear' };
  const customSim = makeFakeSimFactory();
  const customMatch = createMatch(missingConfig, {
    createSim: customSim.createSim,
    getArena(id) {
      assert.equal(id, 'mossgear');
      return customArena;
    },
  });
  assert.equal(customMatch.getArena(), customArena);
  assert.equal(customSim.sims[0].config.arena, customArena);

  assert.throws(
    () => createMatch({ ...grayConfig, roundsToWin: 0 }, { createSim: makeFakeSimFactory().createSim }),
    TypeError,
  );
  assert.throws(() => createMatch(grayConfig, {}), TypeError);
});

test('dispose is safe to call twice and releases the current round resources', () => {
  const simFactory = makeFakeSimFactory();
  const botFactory = makeFakeBotFactory();
  const config = makeMatchConfig({
    slots: makeSlots(['human', 'bot', 'off', 'off']),
    roundsToWin: 2,
  });
  const match = createMatch(config, {
    createSim: simFactory.createSim,
    createBot: botFactory.createBot,
  });
  match.dispose();
  match.dispose();
  assert.equal(simFactory.sims[0].disposeCalls, 1);
  assert.equal(botFactory.bots[0].disposeCalls, 1);
});

test('campaign match with a boss disposes its boss brain safely', () => {
  const simFactory = makeFakeSimFactory();
  const botFactory = makeFakeBotFactory();
  const bossFactory = makeFakeBossBrainFactory();
  const config = makeMatchConfig({
    mode: 'campaign',
    teamMode: 'coop',
    campaignId: 'fuse-gauntlet',
    slots: makeSlots(['human', 'off', 'off', 'off']),
    roundsToWin: 2,
  });
  const match = createMatch(config, {
    createSim: simFactory.createSim,
    createBot: botFactory.createBot,
    createBossBrain: bossFactory.createBossBrain,
    createCampaignRun(configArg) {
      return {
        setupRound(round, base) {
          return { ...base, boss: makeBossDef() };
        },
        onTick() {},
        finish() {
          return { medals: [], events: [] };
        },
      };
    },
  });
  match.dispose();
  match.dispose();
  assert.equal(simFactory.sims[0].disposeCalls, 1);
  assert.equal(bossFactory.brains[0].disposeCalls, 1);
});
