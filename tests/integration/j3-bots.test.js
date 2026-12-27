import test from 'node:test';
import assert from 'node:assert/strict';

import { MAX_PLAYERS, MAX_SLOTS } from '../../src/contracts/constants.js';
import { validateEvent } from '../../src/contracts/events.js';
import {
  createInputFrame, createMatchRules, createProfile, createSlots, hashState, validate,
} from '../../src/contracts/types.js';
import { createMatch } from '../../src/modes/index.js';
import { PROFILE_STORAGE_KEY } from '../../src/modes/profile.js';
import { createSim } from '../../src/sim/index.js';
import { createBot } from '../../src/ai/index.js';
import { getArena, listArenas } from '../../src/arenas/index.js';
import { createLocalTransport } from '../../src/net/index.js';
import { createBattleHarness, realFactories, TICK_MS } from './j2-helpers.js';
import { makeLobby, memoryStorage } from '../ui/helpers/fixtures.js';

const MATCH_DEPS = { createSim, createBot, getArena };
const ARENA_IDS = ['mossgear', 'tidelock', 'cinderkettle'];

/** Checks one session frame's events and snapshots against the frozen contracts. */
function assertValidFrame(frame) {
  assert.ok(frame && typeof frame === 'object', 'expected a session frame');
  assert.deepEqual(validate('SimState', frame.prev), []);
  assert.deepEqual(validate('SimState', frame.curr), []);
  for (const event of frame.events) {
    assert.deepEqual(validateEvent(event), [], `invalid event ${JSON.stringify(event)}`);
  }
}

/** Lists every mounted lobby seat card. */
function seatCards(app) {
  return app.root.querySelectorAll('.ui-lobby .ui-seat-card');
}

/** Returns the focused menu row label inside a container, or ''. */
function focusedLabel(container) {
  const item = container ? container.querySelector('.ui-item--focused') : null;
  return item ? (item.querySelector('.ui-item__label')?.textContent ?? '') : '';
}

/** Moves one seat card's focus to a named row using that seat's device. */
function focusCardRow(app, deviceId, index, label) {
  const card = seatCards(app)[index];
  assert.ok(card, `missing seat card ${index}`);
  for (let i = 0; i < 12 && focusedLabel(card) !== label; i += 1) {
    app.press(deviceId, 'down');
  }
  assert.equal(focusedLabel(card), label, `could not focus card ${index} row ${label}`);
}

/** Moves the shared setup panel's focus to a named row. */
function focusSetupRow(app, label, deviceId = 'pad:0') {
  const setup = app.root.querySelector('.ui-setup');
  assert.ok(setup, 'setup panel is not mounted');
  for (let i = 0; i < 16 && focusedLabel(setup) !== label; i += 1) {
    app.press(deviceId, 'down');
  }
  assert.equal(focusedLabel(setup), label, `could not focus setup row ${label}`);
}

/** Walks title -> mode select -> lobby with one device. */
function goToLobby(app, deviceId = 'pad:0') {
  assert.equal(app.ui.getScreen(), 'title');
  app.press(deviceId, 'confirm');
  assert.equal(app.ui.getScreen(), 'modeSelect');
  app.press(deviceId, 'confirm');
  assert.equal(app.ui.getScreen(), 'lobby');
}

/** Joins a device in an open lobby seat. */
function joinDevice(app, deviceId) {
  app.press(deviceId, 'confirm');
  const index = app.battle.getLobby().seats.findIndex(
    (seat) => seat.kind === 'human' && seat.deviceId === deviceId,
  );
  assert.ok(index >= 0, `${deviceId} did not take a seat`);
  return index;
}

/** Readies one seat's card with its own device. */
function readySeat(app, deviceId, index) {
  focusCardRow(app, deviceId, index, 'Ready');
  app.press(deviceId, 'confirm');
  assert.equal(app.battle.getLobby().seats[index].ready, true);
}

/** Enters the setup panel from seat 0's card. */
function enterSetup(app, deviceId = 'pad:0') {
  focusCardRow(app, deviceId, 0, 'Setup');
  app.press(deviceId, 'confirm');
  assert.equal(app.ui.getScreen(), 'setup');
}

/** Clicks the Start row on seat 0's card and asserts the HUD opened. */
function startMatch(app) {
  app.clickRow(seatCards(app)[0], 'Start');
  assert.equal(app.ui.getScreen(), 'hud');
  assert.ok(app.battle.getMatch(), 'Start creates a match');
}

/** Returns eight fresh idle InputFrames. */
function idleSlots() {
  return Array.from({ length: MAX_SLOTS }, () => createInputFrame());
}

/** Builds a valid all-bot Battle MatchConfig. */
function allBotConfig(arenaId, seed, overrides = {}) {
  return {
    mode: 'battle',
    teamMode: 'ffa',
    arenaId,
    seed,
    slots: createSlots(['bot', 'bot', 'bot', 'bot'], 'normal'),
    roundsToWin: 1,
    campaignId: null,
    stage: 0,
    rules: createMatchRules({ chaos: 0 }),
    ...overrides,
  };
}

/** Runs an all-bot match with idle frames until it ends. */
function runMatchToEnd(config, limit = 100000) {
  assert.deepEqual(validate('MatchConfig', config), []);
  const match = createMatch(config, MATCH_DEPS);
  let updates = 0;
  while (!match.getResult() && updates < limit) {
    const events = match.update(idleSlots());
    updates += 1;
    for (const event of events) {
      assert.deepEqual(validateEvent(event), [], `invalid event ${JSON.stringify(event)}`);
    }
  }
  const result = match.getResult();
  assert.ok(result, `match on ${config.arenaId} did not end within ${limit} updates`);
  const snapshot = match.snapshot();
  const view = match.getView();
  match.dispose();
  return { updates, result, snapshot, view };
}

/** Builds a ready four-human lobby with the given rules. */
function fourHumanLobby(rules) {
  return makeLobby({
    0: {
      kind: 'human', deviceId: 'pad:0', charId: 'tuggs', palette: 0, team: 0, assist: 'off', ready: true,
    },
    1: {
      kind: 'human', deviceId: 'pad:1', charId: 'pipla', palette: 0, team: 1, assist: 'off', ready: true,
    },
    2: {
      kind: 'human', deviceId: 'pad:2', charId: 'mox', palette: 0, team: 2, assist: 'off', ready: true,
    },
    3: {
      kind: 'human', deviceId: 'pad:3', charId: 'dob', palette: 0, team: 3, assist: 'off', ready: true,
    },
  }, {
    mode: 'battle',
    teamMode: 'ffa',
    arenaId: 'mossgear',
    botFill: false,
    roundsToWin: 1,
    rules,
  });
}

/** Runs one 600-tick lobby scenario and returns the app plus observations. */
function playPeopleScenario(count, { botFill = true } = {}) {
  const devices = Array.from({ length: count }, (_, i) => `pad:${i}`);
  const botCalls = [];
  const factories = realFactories({
    createBot(args) {
      botCalls.push(args.playerId);
      return createBot(args);
    },
  });
  const app = createBattleHarness({ devices, factories });
  goToLobby(app, devices[0]);
  for (let i = 0; i < count; i += 1) assert.equal(joinDevice(app, devices[i]), i);
  for (let i = 0; i < count; i += 1) readySeat(app, devices[i], i);

  if (!botFill) {
    enterSetup(app, devices[0]);
    focusSetupRow(app, 'Bot fill', devices[0]);
    app.press(devices[0], 'left');
    assert.equal(app.battle.getLobby().botFill, false);
    app.press(devices[0], 'back');
    assert.equal(app.ui.getScreen(), 'lobby');
  }

  startMatch(app);
  const config = app.battle.getConfig();
  assert.deepEqual(validate('MatchConfig', config), []);
  assert.equal(config.rules.chaos, 2, 'lobby chaos default passes through');
  assert.equal(config.rules.suddenDeath, true, 'lobby suddenDeath passes through');
  for (let i = 0; i < MAX_PLAYERS; i += 1) {
    assert.equal(config.slots[i].kind, i < count ? 'human' : (botFill ? 'bot' : 'off'), `slot ${i}`);
  }
  for (let i = MAX_PLAYERS; i < MAX_SLOTS; i += 1) {
    assert.equal(config.slots[i].kind, 'off', `slot ${i}`);
  }
  if (botFill) {
    const chars = config.slots.slice(0, MAX_PLAYERS).map((slot) => slot.charId);
    assert.equal(new Set(chars).size, MAX_PLAYERS, 'each bot has its own character');
  } else {
    assert.equal(config.slots.some((slot) => slot.kind === 'bot'), false, 'no bot seat');
  }

  const botSeats = config.slots
    .map((slot, id) => (slot.kind === 'bot' ? id : -1))
    .filter((id) => id >= 0);
  const moved = new Set();
  const lastPos = new Map();
  for (let i = 0; i < 600; i += 1) {
    const frame = app.battle.advance(TICK_MS);
    assertValidFrame(frame);
    const state = frame.curr;
    if (state.tick === 0) {
      lastPos.clear();
      continue;
    }
    for (const id of botSeats) {
      const player = state.players[id];
      if (!player || !player.active) continue;
      const previous = lastPos.get(id);
      if (previous && state.tick > previous.tick) {
        const dx = player.pos.x - previous.pos.x;
        const dy = player.pos.y - previous.pos.y;
        const dz = player.pos.z - previous.pos.z;
        if (Math.abs(dx) + Math.abs(dy) + Math.abs(dz) > 1e-9) moved.add(id);
      }
      lastPos.set(id, { tick: state.tick, pos: { ...player.pos } });
    }
  }
  for (const id of botSeats) {
    assert.ok(moved.has(id), `bot in seat ${id} moved during the 600 ticks`);
  }
  for (const id of botSeats) {
    assert.ok(botCalls.includes(id), `bot factory was called for seat ${id}`);
  }
  if (!botFill) {
    assert.equal(botCalls.length, 0, 'no bot is created when bot fill is off');
    const state = app.battle.getMatch().getState();
    assert.equal(state.players[2].active, false);
    assert.equal(state.players[3].active, false);
  }
  app.battle.dispose();
}

test('one pad joins from the title, fills three bot seats with distinct characters and plays 600 valid ticks', () => {
  playPeopleScenario(1);
});

test('two, three and four people fill two, one and zero bot seats', () => {
  for (const count of [2, 3, 4]) playPeopleScenario(count);
});

test('bot fill switched off in the setup panel leaves two people playing with no bots', () => {
  playPeopleScenario(2, { botFill: false });
});

test('every finished arena can be chosen through the setup panel and loads into the match', () => {
  const arenas = listArenas();
  assert.ok(arenas.length >= 2, 'there are arenas to choose');
  // Some arenas are campaign rewards, so this player has earned them all.
  const saved = JSON.stringify(createProfile({ unlocked: arenas.map((id) => `arena:${id}`) }));
  for (const arenaId of arenas) {
    const app = createBattleHarness({
      devices: ['pad:0'], profileStorage: memoryStorage({ [PROFILE_STORAGE_KEY]: saved }),
    });
    goToLobby(app, 'pad:0');
    joinDevice(app, 'pad:0');
    readySeat(app, 'pad:0', 0);
    enterSetup(app, 'pad:0');
    focusSetupRow(app, 'Arena');
    assert.equal(focusedLabel(app.root.querySelector('.ui-setup')), 'Arena');

    // Leave the default arena first so every target is actively chosen through the row.
    app.press('pad:0', 'right');
    for (let i = 0; i < arenas.length && app.battle.getLobby().arenaId !== arenaId; i += 1) {
      app.press('pad:0', 'right');
    }
    assert.equal(app.battle.getLobby().arenaId, arenaId, `setup row chose ${arenaId}`);
    assert.ok(
      app.commands.some((command) => command.type === 'lobby'
        && command.lobby.type === 'setArena' && command.lobby.value === arenaId),
      `setup row emitted setArena for ${arenaId}`,
    );
    app.press('pad:0', 'back');
    assert.equal(app.ui.getScreen(), 'lobby');
    startMatch(app);

    const config = app.battle.getConfig();
    assert.deepEqual(validate('MatchConfig', config), []);
    assert.equal(config.arenaId, arenaId);
    assert.equal(app.battle.getMatch().getArena().id, arenaId);
    assert.equal(app.renderer.loads.length, 1, 'the new match loads its arena once');
    assert.equal(app.renderer.loads[0].id, arenaId);
    app.battle.dispose();
  }
});

test('a short all-human round reaches Sudden Death, the ring closes and round_end fires with no bomb', () => {
  const app = createBattleHarness({
    devices: ['pad:0', 'pad:1', 'pad:2', 'pad:3'],
    lobby: fourHumanLobby(createMatchRules({ roundTicks: 600 })),
  });
  app.ui.showScreen('lobby');
  startMatch(app);
  const match = app.battle.getMatch();
  const config = app.battle.getConfig();
  assert.equal(config.rules.roundTicks, 600);
  assert.equal(config.rules.suddenDeath, true);
  assert.equal(config.rules.chaos, 2);

  const initialRadius = match.getState().ring.radius;
  let sawSuddenDeath = false;
  let minRadius = initialRadius;
  let roundEnd = null;
  let bombPlaced = 0;
  let frames = 0;
  while (!roundEnd && frames < 2000) {
    const frame = app.battle.advance(TICK_MS);
    frames += 1;
    assertValidFrame(frame);
    if (match.getView().phase === 'suddenDeath') sawSuddenDeath = true;
    minRadius = Math.min(minRadius, frame.curr.ring.radius);
    for (const event of frame.events) {
      if (event.type === 'bomb_placed') bombPlaced += 1;
      if (event.type === 'round_end') roundEnd = event;
    }
  }
  assert.ok(sawSuddenDeath, 'the match entered the suddenDeath phase');
  assert.ok(minRadius < initialRadius, 'the ring closed below its starting radius');
  assert.ok(roundEnd, `the round ended within the bounded loop (frames=${frames})`);
  assert.equal(bombPlaced, 0, 'no bomb was placed');
  app.battle.dispose();
});

test('one all-bot match on each arena ends with a valid MatchResult', () => {
  for (const arenaId of ARENA_IDS) {
    const config = allBotConfig(arenaId, 0x51a7c0de, { roundsToWin: 1 });
    assert.deepEqual(validate('MatchConfig', config), []);
    const match = createMatch(config, MATCH_DEPS);
    let setupTicks = 0;
    while (match.getView().phase !== 'playing' && !match.getResult() && setupTicks < 1000) {
      match.update(idleSlots());
      setupTicks += 1;
    }
    assert.equal(match.getView().phase, 'playing', `${arenaId} reached playing`);
    const beforeTick = match.getState().tick;
    match.update(idleSlots());
    assert.equal(match.getState().tick, beforeTick + 1, 'one update runs one tick');

    let updates = 0;
    while (!match.getResult() && updates < 100000) {
      const events = match.update(idleSlots());
      updates += 1;
      for (const event of events) {
        assert.deepEqual(validateEvent(event), [], `invalid event ${JSON.stringify(event)}`);
      }
    }
    const result = match.getResult();
    assert.ok(result, `${arenaId} all-bot match ends`);
    assert.deepEqual(validate('MatchResult', result), []);
    assert.deepEqual(validate('MatchView', match.getView()), []);
    assert.equal(match.getView().phase, 'matchEnd');
    assert.equal(result.mode, 'battle');
    assert.ok(result.ticks > 0);
    assert.equal(result.players.length, 4);
    match.dispose();
  }
});

test('the same seed and config gives the same ticks, winner and final snapshot', () => {
  const config = allBotConfig('mossgear', 0x13579bdf, { roundsToWin: 1 });
  const first = runMatchToEnd(config);
  const second = runMatchToEnd(config);
  assert.deepEqual(validate('MatchResult', first.result), []);
  assert.equal(first.updates, second.updates, 'update count matches');
  assert.equal(first.result.ticks, second.result.ticks, 'result ticks match');
  assert.equal(first.view.matchWinnerId, second.view.matchWinnerId, 'winner id matches');
  assert.equal(first.view.matchWinnerTeam, second.view.matchWinnerTeam, 'winner team matches');
  assert.equal(hashState(first.snapshot), hashState(second.snapshot), 'snapshot hash matches');
  assert.deepEqual(first.snapshot, second.snapshot, 'final snapshot matches');
  assert.deepEqual(first.result, second.result, 'MatchResult matches');
});

test('rematch and quit in the middle of Sudden Death throw nothing and leave no match or transport', () => {
  const active = { matches: 0, transports: 0, disposedMatches: 0, disposedTransports: 0 };
  const factories = realFactories({
    createMatch(config, deps) {
      const match = createMatch(config, deps);
      active.matches += 1;
      const original = match.dispose.bind(match);
      let closed = false;
      match.dispose = () => {
        if (!closed) {
          closed = true;
          active.matches -= 1;
          active.disposedMatches += 1;
        }
        original();
      };
      return match;
    },
    createLocalTransport() {
      const transport = createLocalTransport();
      active.transports += 1;
      const original = transport.dispose.bind(transport);
      let closed = false;
      transport.dispose = () => {
        if (!closed) {
          closed = true;
          active.transports -= 1;
          active.disposedTransports += 1;
        }
        original();
      };
      return transport;
    },
  });
  const app = createBattleHarness({
    devices: ['pad:0', 'pad:1', 'pad:2', 'pad:3'],
    lobby: fourHumanLobby(createMatchRules({ roundTicks: 600 })),
    factories,
  });
  app.ui.showScreen('lobby');

  /** Advances a match into suddenDeath with a bounded loop. */
  function advanceToSuddenDeath(match) {
    let frames = 0;
    while (frames < 2000 && match.getView().phase !== 'suddenDeath') {
      assertValidFrame(app.battle.advance(TICK_MS));
      frames += 1;
    }
    assert.equal(match.getView().phase, 'suddenDeath', 'reached sudden death within the bound');
  }

  startMatch(app);
  const oldMatch = app.battle.getMatch();
  assert.equal(active.matches, 1);
  assert.equal(active.transports, 1);
  advanceToSuddenDeath(oldMatch);
  assert.doesNotThrow(() => app.press('pad:0', 'pause'));
  assert.equal(app.ui.getScreen(), 'pause');
  assert.equal(oldMatch.getView().phase, 'suddenDeath', 'paused in the middle of Sudden Death');
  assert.doesNotThrow(() => app.clickRow(app.root.querySelector('.ui-pause'), 'Restart'));
  assert.equal(app.ui.getScreen(), 'hud');
  const newMatch = app.battle.getMatch();
  assert.ok(newMatch && newMatch !== oldMatch, 'rematch creates a fresh match');
  assert.equal(active.matches, 1);
  assert.equal(active.transports, 1);
  assert.equal(active.disposedMatches, 1);
  assert.equal(active.disposedTransports, 1);
  assert.equal(app.battle.getConfig().rules.roundTicks, 600);
  assert.equal(app.battle.getConfig().rules.suddenDeath, true);

  advanceToSuddenDeath(newMatch);
  assert.doesNotThrow(() => app.press('pad:0', 'pause'));
  assert.equal(app.ui.getScreen(), 'pause');
  assert.equal(newMatch.getView().phase, 'suddenDeath');
  assert.doesNotThrow(() => app.clickRow(app.root.querySelector('.ui-pause'), 'Quit'));
  assert.equal(app.ui.getScreen(), 'title');
  assert.equal(app.battle.getMatch(), null, 'quit clears the match');
  assert.equal(app.battle.getSession(), null, 'quit clears the session');
  assert.equal(active.matches, 0, 'no match is left behind');
  assert.equal(active.transports, 0, 'no transport is left behind');
  assert.equal(active.disposedMatches, 2);
  assert.equal(active.disposedTransports, 2);
  assert.doesNotThrow(() => app.advance(5));
  app.battle.dispose();
  assert.equal(active.matches, 0);
  assert.equal(active.transports, 0);
});
