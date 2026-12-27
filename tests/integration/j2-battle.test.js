import test from 'node:test';
import assert from 'node:assert/strict';

import { BUTTON, MAX_PLAYERS, TICK_RATE } from '../../src/contracts/constants.js';
import { validateEvent } from '../../src/contracts/events.js';
import {
  createMatchRules, hashState, validate,
} from '../../src/contracts/types.js';
import { createMatch } from '../../src/modes/index.js';
import { createLocalTransport, createPressBuffer } from '../../src/net/index.js';
import { listArenas } from '../../src/arenas/index.js';
import { createBattleHarness, realFactories } from './j2-helpers.js';
import { makeLobby, validateCommands } from '../ui/helpers/fixtures.js';

const TICK_MS = 1000 / TICK_RATE;
const BOMB_BUTTONS = Object.values(BUTTON).sort((a, b) => a - b);

/** Checks one session frame's events and snapshots against the frozen contracts. */
function assertValidFrame(frame) {
  assert.ok(frame && typeof frame === 'object', 'expected a session frame');
  assert.deepEqual(validate('SimState', frame.prev), []);
  assert.deepEqual(validate('SimState', frame.curr), []);
  for (const event of frame.events) {
    assert.deepEqual(validateEvent(event), [], `invalid event ${JSON.stringify(event)}`);
  }
}

/** Checks every recorded UI command against UICommand. */
function assertValidCommands(app) {
  assert.deepEqual(validateCommands(app.commands), []);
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

/** Builds a ready two-human FFA lobby with optional overrides. */
function readyLobby(overrides = {}) {
  return makeLobby({
    0: {
      kind: 'human', deviceId: 'pad:0', charId: 'tuggs', palette: 0, team: 0, assist: 'off', ready: true,
    },
    1: {
      kind: 'human', deviceId: 'pad:1', charId: 'pipla', palette: 0, team: 1, assist: 'off', ready: true,
    },
  }, {
    mode: 'battle',
    teamMode: 'ffa',
    arenaId: 'mossgear',
    botFill: false,
    roundsToWin: 3,
    ...overrides,
  });
}

/** Counts event listeners on every node reachable from a fake DOM node. */
function countListeners(node) {
  let total = 0;
  if (node && node._listeners) {
    for (const listeners of node._listeners.values()) total += listeners.length;
  }
  for (const child of node?.children ?? []) total += countListeners(child);
  return total;
}

test('two devices go from title through lobby, setup, a scripted match and results to a rematch', () => {
  const active = {
    matches: 0, transports: 0, disposedMatches: 0, disposedTransports: 0,
  };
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
  const app = createBattleHarness({ devices: ['pad:0', 'pad:1'], factories });
  assert.equal(app.battle.getMatch(), null);
  assert.deepEqual(app.getModel().arenas, listArenas());
  assert.equal(app.getModel().lobby.seats.every((seat) => seat.kind === 'off'), true);

  goToLobby(app, 'pad:0');
  joinDevice(app, 'pad:0');
  joinDevice(app, 'pad:1');
  assert.deepEqual(
    app.battle.getLobby().seats.slice(0, 2).map((seat) => seat.deviceId),
    ['pad:0', 'pad:1'],
  );
  assert.equal(app.getModel().startConfig, null, 'not ready means Start is disabled');

  readySeat(app, 'pad:0', 0);
  readySeat(app, 'pad:1', 1);
  assert.ok(app.getModel().startConfig, 'ready seats build a start config');
  assert.deepEqual(validate('MatchConfig', app.getModel().startConfig), []);

  enterSetup(app, 'pad:0');
  focusSetupRow(app, 'Arena');
  const arenaBefore = app.battle.getLobby().arenaId;
  app.press('pad:0', 'right');
  const arenaAfter = app.battle.getLobby().arenaId;
  assert.notEqual(arenaAfter, arenaBefore);
  assert.equal(app.commands.at(-1).type, 'lobby');
  assert.equal(app.commands.at(-1).lobby.type, 'setArena');
  assert.equal(app.commands.at(-1).lobby.value, arenaAfter);
  assert.deepEqual(app.getModel().arenas, listArenas(), 'setup cycles the model arena list');
  app.press('pad:0', 'left');
  assert.equal(app.battle.getLobby().arenaId, arenaBefore);

  focusSetupRow(app, 'Rounds');
  app.press('pad:0', 'left');
  assert.equal(app.battle.getLobby().roundsToWin, 2);
  app.press('pad:0', 'left');
  assert.equal(app.battle.getLobby().roundsToWin, 1);

  focusSetupRow(app, 'Bot fill');
  app.press('pad:0', 'left');
  assert.equal(app.battle.getLobby().botFill, false);

  app.press('pad:0', 'back');
  assert.equal(app.ui.getScreen(), 'lobby');
  const lobby = app.battle.getLobby();
  assert.equal(lobby.arenaId, 'mossgear');
  assert.equal(lobby.roundsToWin, 1);
  assert.equal(lobby.botFill, false);
  assert.equal(lobby.seats[0].ready, true);
  assert.equal(lobby.seats[1].ready, true);
  const startConfig = app.getModel().startConfig;
  assert.deepEqual(validate('MatchConfig', startConfig), []);
  assert.equal(startConfig.roundsToWin, 1);
  assert.equal(startConfig.slots[2].kind, 'off');

  focusCardRow(app, 'pad:0', 0, 'Start');
  const startFrame = app.press('pad:0', 'confirm');
  assert.equal(app.ui.getScreen(), 'hud');
  const match = app.battle.getMatch();
  assert.ok(match, 'Start creates the match');
  assertValidFrame(startFrame);
  assert.equal(active.matches, 1);
  assert.equal(active.transports, 1);
  assert.deepEqual(app.input.assignCalls.slice(-MAX_PLAYERS), [
    [0, 'pad:0'], [1, 'pad:1'], [2, null], [3, null],
  ]);

  const config = app.battle.getConfig();
  assert.deepEqual(validate('MatchConfig', config), []);
  assert.equal(config.arenaId, 'mossgear');
  assert.equal(config.roundsToWin, 1);
  assert.equal(config.teamMode, 'ffa');
  assert.equal(config.slots[0].kind, 'human');
  assert.equal(config.slots[1].kind, 'human');
  assert.equal(config.slots[2].kind, 'off');
  assert.equal(config.rules.suddenDeath, true, 'lobby suddenDeath default passes through');
  assert.equal(config.rules.chaos, 2, 'lobby chaos default passes through');
  assert.equal(app.renderer.loads.length, 1);
  assert.equal(app.renderer.loads[0].id, 'mossgear');
  assert.equal(match.getState().bombs.length, 0, 'the Start press places no bomb');

  app.input.hold('pad:0', -1, 0); // seat 0 walks off the west edge of Mossgear
  const events = [...startFrame.events];
  app.runUntil(() => app.ui.getScreen() === 'results', 2000, (frame) => {
    assertValidFrame(frame);
    events.push(...frame.events);
  });

  const resultsCall = app.screenCalls.find((call) => call.screen === 'results');
  assert.ok(resultsCall, 'matchEnd shows the results screen');
  const { result, view } = resultsCall.data;
  assert.deepEqual(validate('MatchResult', result), []);
  assert.deepEqual(validate('MatchView', view), []);
  assert.equal(view.phase, 'matchEnd');
  assert.equal(view.matchWinnerId, 1);
  assert.equal(result.mode, 'battle');
  assert.ok(result.ticks > 0);
  const roundEnd = events.find((event) => event.type === 'round_end');
  assert.ok(roundEnd);
  assert.equal(roundEnd.winnerId, 1);
  assert.equal(roundEnd.reason, 'lastStanding');
  const matchEnd = events.find((event) => event.type === 'match_end');
  assert.ok(matchEnd);
  assert.equal(matchEnd.winnerId, 1);
  assert.equal(events.some((event) => event.type === 'bomb_placed'), false);
  assert.equal(app.root.querySelector('.ui-results').hidden, false);
  assert.ok(app.root.querySelector('.ui-results__winner').textContent.includes('Pipla Lampwick'));
  assert.deepEqual(validate('SimState', match.snapshot()), []);

  // Rematch: same config, new seed, fresh match/transport/session, old ones disposed.
  app.input.hold('pad:0', 0, 0);
  app.input.hold('pad:1', 0, 0);
  const oldMatch = match;
  const oldSession = app.battle.getSession();
  const oldConfig = config;
  const rematchFrame = app.press('pad:0', 'confirm');
  assert.equal(app.ui.getScreen(), 'hud');
  const newMatch = app.battle.getMatch();
  assert.ok(newMatch);
  assert.notEqual(newMatch, oldMatch);
  assert.notEqual(app.battle.getSession(), oldSession);
  assertValidFrame(rematchFrame);
  assert.equal(active.disposedMatches, 1);
  assert.equal(active.disposedTransports, 1);
  assert.equal(active.matches, 1);
  assert.equal(active.transports, 1);
  const newConfig = app.battle.getConfig();
  assert.notEqual(newConfig.seed, oldConfig.seed);
  assert.equal(newConfig.arenaId, oldConfig.arenaId);
  assert.equal(newConfig.mode, oldConfig.mode);
  assert.equal(newConfig.teamMode, oldConfig.teamMode);
  assert.equal(newConfig.roundsToWin, oldConfig.roundsToWin);
  assert.deepEqual(newConfig.slots, oldConfig.slots);
  assert.equal(newConfig.rules.suddenDeath, true);
  assert.equal(newConfig.rules.chaos, 2);
  assert.equal(app.renderer.loads.length, 2, 'a new match loads its arena once');
  assert.equal(app.renderer.loads[1].id, 'mossgear');
  assert.equal(newMatch.getState().bombs.length, 0, 'the Rematch press places no bomb');
  for (let i = 0; i < 5; i += 1) assertValidFrame(app.battle.advance(TICK_MS));

  assertValidCommands(app);
  app.battle.dispose();
  assert.equal(active.matches, 0);
  assert.equal(active.transports, 0);
  assert.equal(active.disposedMatches, 2);
  assert.equal(active.disposedTransports, 2);
});

test('time runs out: the round is a draw and the next one starts in the same match', () => {
  const lobby = readyLobby({
    roundsToWin: 2,
    rules: createMatchRules({ roundTicks: 120, suddenDeath: false, chaos: 2 }),
  });
  let matchCreates = 0;
  let transportCreates = 0;
  const factories = realFactories({
    createMatch(config, deps) {
      matchCreates += 1;
      return createMatch(config, deps);
    },
    createLocalTransport() {
      transportCreates += 1;
      return createLocalTransport();
    },
  });
  const app = createBattleHarness({ devices: ['pad:0', 'pad:1'], lobby, factories });
  app.ui.showScreen('lobby');
  app.clickRow(seatCards(app)[0], 'Start');
  assert.equal(app.ui.getScreen(), 'hud');

  const match = app.battle.getMatch();
  const session = app.battle.getSession();
  assert.ok(match);
  assert.equal(matchCreates, 1);
  assert.equal(transportCreates, 1);
  const config = app.battle.getConfig();
  assert.equal(config.rules.roundTicks, 120);
  assert.equal(config.rules.suddenDeath, false);
  assert.equal(config.rules.chaos, 2);

  const events = [];
  app.runUntil(() => {
    const view = app.battle.getMatch().getView();
    return view.round === 2 && view.phase === 'intro';
  }, 2000, (frame) => {
    assertValidFrame(frame);
    events.push(...frame.events);
  });

  assert.equal(app.battle.getMatch(), match, 'new rounds keep the same match');
  assert.equal(app.battle.getSession(), session, 'new rounds keep the same session');
  assert.equal(matchCreates, 1, 'new rounds keep the same sim through the match');
  assert.equal(transportCreates, 1, 'new rounds keep the same transport');
  const roundEnd = events.find((event) => event.type === 'round_end');
  assert.ok(roundEnd);
  assert.equal(roundEnd.reason, 'timeUp');
  assert.equal(roundEnd.winnerId, null);
  assert.equal(roundEnd.winnerTeam, null);
  assert.ok(events.some(
    (event) => event.type === 'match_phase' && event.phase === 'intro' && event.round === 2,
  ));
  assert.equal(events.some((event) => event.type === 'match_end'), false);
  const view = match.getView();
  assert.deepEqual(validate('MatchView', view), []);
  assert.equal(view.round, 2);
  assert.equal(view.phase, 'intro');
  assert.deepEqual(view.wins, new Array(8).fill(0));
  assert.equal(match.getResult(), null);
  assert.equal(app.commands.filter((command) => command.type === 'start').length, 1);
  assertValidCommands(app);
  app.battle.dispose();
});

test('four humans play FFA and Teams; four humans in co-op battle cannot start and the reason is shown', () => {
  const devices = ['p0', 'p1', 'p2', 'p3'];

  for (const teamMode of ['ffa', 'teams']) {
    const app = createBattleHarness({ devices });
    goToLobby(app, devices[0]);
    for (let i = 0; i < 4; i += 1) {
      assert.equal(joinDevice(app, devices[i]), i);
    }
    for (let i = 0; i < 4; i += 1) readySeat(app, devices[i], i);

    if (teamMode === 'teams') {
      enterSetup(app, devices[0]);
      focusSetupRow(app, 'Team mode');
      app.press(devices[0], 'right');
      assert.equal(app.battle.getLobby().teamMode, 'teams');
      assert.deepEqual(app.battle.getLobby().seats.map((seat) => seat.team), [0, 1, 0, 1]);
      app.press(devices[0], 'back');
      assert.equal(app.ui.getScreen(), 'lobby');
    }

    const startConfig = app.getModel().startConfig;
    assert.ok(startConfig, `${teamMode} with four humans can start`);
    assert.deepEqual(validate('MatchConfig', startConfig), []);
    app.clickRow(seatCards(app)[0], 'Start');
    assert.equal(app.ui.getScreen(), 'hud');
    const config = app.battle.getConfig();
    assert.deepEqual(validate('MatchConfig', config), []);
    assert.equal(config.teamMode, teamMode);
    assert.equal(config.rules.suddenDeath, true);
    assert.equal(config.rules.chaos, 2);
    for (let i = 0; i < MAX_PLAYERS; i += 1) {
      assert.equal(config.slots[i].kind, 'human', `${teamMode} slot ${i}`);
      assert.equal(config.slots[i].team, teamMode === 'ffa' ? i : i % 2);
    }
    assert.equal(config.slots[4].kind, 'off');
    assert.equal(app.renderer.loads.length, 1);

    app.runUntil(() => app.battle.getMatch().getView().phase === 'playing', 1000, (frame) => {
      assertValidFrame(frame);
    });
    const match = app.battle.getMatch();
    const view = match.getView();
    assert.deepEqual(validate('MatchView', view), []);
    assert.equal(view.phase, 'playing');
    assert.equal(view.round, 1);
    const state = match.getState();
    assert.deepEqual(validate('SimState', state), []);
    for (let i = 0; i < MAX_PLAYERS; i += 1) {
      assert.equal(state.players[i].active, true);
      assert.equal(state.players[i].kind, 'human');
      assert.equal(state.players[i].alive, true);
    }
    assertValidCommands(app);
    app.battle.dispose();
  }

  const app = createBattleHarness({ devices });
  goToLobby(app, devices[0]);
  for (let i = 0; i < 4; i += 1) assert.equal(joinDevice(app, devices[i]), i);
  for (let i = 0; i < 4; i += 1) readySeat(app, devices[i], i);
  enterSetup(app, devices[0]);
  focusSetupRow(app, 'Team mode');
  app.press(devices[0], 'right'); // ffa -> teams
  app.press(devices[0], 'right'); // teams -> coop
  assert.equal(app.battle.getLobby().teamMode, 'coop');
  app.press(devices[0], 'back');
  assert.equal(app.ui.getScreen(), 'lobby');

  assert.equal(app.battle.getLobby().seats.filter((seat) => seat.kind === 'human').length, 4);
  assert.equal(app.getModel().startConfig, null, 'co-op battle with four humans cannot start');
  const reason = 'Co-op battle needs a free seat for a bot';
  const cardStart = seatCards(app)[0].querySelectorAll('.ui-item').find(
    (item) => (item.querySelector('.ui-item__label')?.textContent ?? '') === 'Start',
  );
  assert.ok(cardStart);
  assert.equal(cardStart.classList.contains('ui-item--disabled'), true);
  assert.equal(cardStart.querySelector('.ui-item__hint').textContent, reason);
  const sharedStart = app.root.querySelector('.ui-lobby__shared-wrap').querySelectorAll('.ui-item').find(
    (item) => (item.querySelector('.ui-item__label')?.textContent ?? '') === 'Start',
  );
  assert.ok(sharedStart);
  assert.equal(sharedStart.classList.contains('ui-item--disabled'), true);
  assert.equal(sharedStart.querySelector('.ui-item__hint').textContent, reason);

  const commandCount = app.commands.length;
  app.clickRow(seatCards(app)[0], 'Start');
  assert.equal(app.ui.getScreen(), 'lobby', 'a disabled Start does not open the HUD');
  assert.equal(app.battle.getMatch(), null);
  assert.equal(app.commands.length, commandCount);
  assert.equal(app.commands.some((command) => command.type === 'start'), false);
  assertValidCommands(app);
  app.battle.dispose();
});

test('the press that starts or resumes a match places no bomb, and pausing 200 frames changes no hash', () => {
  const consumeCalls = [];
  const submitted = [];
  let resetCalls = 0;
  const factories = realFactories({
    createPressBuffer() {
      const inner = createPressBuffer();
      return {
        apply: (frames) => inner.apply(frames),
        consume: (events) => {
          consumeCalls.push(events.map((event) => ({ ...event })));
          inner.consume(events);
        },
        reset: () => {
          resetCalls += 1;
          inner.reset();
        },
      };
    },
    createLocalTransport() {
      const inner = createLocalTransport();
      return {
        submit(tick, frames) {
          submitted.push({
            tick,
            frames: Array.isArray(frames) ? frames.map((frame) => (frame ? { ...frame } : frame)) : frames,
          });
          inner.submit(tick, frames);
        },
        take: (tick) => inner.take(tick),
        status: () => inner.status(),
        dispose: () => inner.dispose(),
      };
    },
  });
  const app = createBattleHarness({
    devices: ['pad:0', 'pad:1'], lobby: readyLobby(), factories,
  });
  app.ui.showScreen('lobby');
  focusCardRow(app, 'pad:0', 0, 'Start');
  const startFrame = app.press('pad:0', 'confirm', { pressBomb: true });
  assert.equal(app.ui.getScreen(), 'hud');
  assertValidFrame(startFrame);

  const tick0 = submitted.find((entry) => entry.tick === 0);
  assert.ok(tick0, 'the session submitted tick 0');
  for (const frame of tick0.frames) assert.equal(frame ? frame.pressed : 0, 0, 'menu press dropped');

  let bombEvents = 0;
  const inspect = (frame) => {
    assertValidFrame(frame);
    for (const event of frame.events) if (event.type === 'bomb_placed') bombEvents += 1;
  };
  app.runUntil(() => app.battle.getMatch().getView().phase === 'playing', 1000, inspect);
  for (let i = 0; i < 20; i += 1) inspect(app.battle.advance(TICK_MS));
  const match = app.battle.getMatch();
  assert.equal(bombEvents, 0);
  assert.equal(match.getState().bombs.length, 0);

  const pausedHash = hashState(match.snapshot());
  const pausedTick = match.getState().tick;
  app.input.tapBomb('pad:0'); // a press made just before pause must not survive resume
  app.press('pad:0', 'pause');
  assert.equal(app.ui.getScreen(), 'pause');
  assert.equal(hashState(match.snapshot()), pausedHash, 'the pause frame does not advance');
  assert.equal(match.getState().tick, pausedTick);
  const lastRendered = app.renderer.renderFrames.at(-1);
  assert.deepEqual(lastRendered.events, []);

  const renderStart = app.renderer.renderFrames.length;
  app.advance(200);
  assert.equal(app.ui.getScreen(), 'pause');
  assert.equal(app.battle.getMatch(), match);
  assert.equal(hashState(match.snapshot()), pausedHash, '200 paused frames change no hash');
  assert.equal(match.getState().tick, pausedTick);
  assert.equal(app.renderer.renderFrames.length, renderStart + 200);
  for (const frame of app.renderer.renderFrames.slice(renderStart)) {
    assert.deepEqual(frame.events, [], 'paused frames carry no events');
    assert.equal(hashState(frame.curr), pausedHash);
  }

  const consumeStart = consumeCalls.length;
  const submitStart = submitted.length;
  const resetStart = resetCalls;
  const resumeFrame = app.press('pad:0', 'confirm', { pressBomb: true });
  assert.equal(app.ui.getScreen(), 'hud');
  assertValidFrame(resumeFrame);

  const release = consumeCalls.slice(consumeStart).find(
    (events) => events.length === MAX_PLAYERS * BOMB_BUTTONS.length
      && events.every((event) => event.type === 'input_consumed'),
  );
  assert.ok(release, 'resume clears every seat and button through pressBuffer.consume');
  assert.deepEqual(
    [...new Set(release.map((event) => event.playerId))].sort((a, b) => a - b),
    [0, 1, 2, 3],
  );
  assert.deepEqual(
    [...new Set(release.map((event) => event.button))].sort((a, b) => a - b),
    BOMB_BUTTONS,
  );
  assert.equal(resetCalls, resetStart);
  assert.equal(resetCalls, 0, 'the press buffer is never reset');

  const afterResume = submitted.slice(submitStart);
  assert.ok(afterResume.length >= 1, 'the resumed session submits its next tick');
  for (const entry of afterResume) {
    for (const frame of entry.frames) {
      assert.equal(frame ? frame.pressed : 0, 0, 'the resume press never reaches the game');
    }
  }

  for (let i = 0; i < 30; i += 1) inspect(app.battle.advance(TICK_MS));
  assert.equal(bombEvents, 0);
  assert.equal(match.getState().bombs.length, 0);
  assert.ok(match.getState().tick > pausedTick, 'the match advances again after resume');
  assert.equal(match.getView().phase, 'playing');
  assertValidCommands(app);
  app.battle.dispose();
});

test('each device press reaches the UI exactly once and pollMenu is drained but never fed to the UI', () => {
  const app = createBattleHarness({ devices: ['pad:0', 'pad:1'] });
  app.ui.showScreen('modeSelect');
  const menu = app.root.querySelector('.ui-mode-select');
  assert.equal(focusedLabel(menu), 'Battle');

  app.input.intent('pad:0', 'down');
  app.battle.advance(TICK_MS);
  assert.equal(app.input.counts.pollDevices, 1);
  assert.equal(app.input.counts.pollMenu, 1);
  assert.equal(app.input.menuQueueLength(), 0);
  assert.deepEqual(app.intents, [{ deviceId: 'pad:0', intent: 'down' }]);
  assert.equal(focusedLabel(menu), 'Campaign', 'one press moves focus once, not twice');

  app.input.queueMenuOnly('down');
  app.battle.advance(TICK_MS);
  assert.equal(app.input.counts.pollDevices, 2);
  assert.equal(app.input.counts.pollMenu, 2);
  assert.equal(app.input.menuQueueLength(), 0);
  assert.equal(app.intents.length, 1, 'generic pollMenu intents are ignored');
  assert.equal(focusedLabel(menu), 'Campaign');

  app.input.intent('pad:0', 'down');
  app.input.intent('pad:1', 'down');
  app.battle.advance(TICK_MS);
  assert.equal(app.input.counts.pollDevices, 3);
  assert.equal(app.input.counts.pollMenu, 3);
  assert.equal(app.input.menuQueueLength(), 0);
  assert.equal(app.intents.length, 3);
  assert.deepEqual(app.intents.slice(1), [
    { deviceId: 'pad:0', intent: 'down' },
    { deviceId: 'pad:1', intent: 'down' },
  ]);
  assert.equal(focusedLabel(menu), 'Options', 'two device presses reach the UI once each');

  app.battle.dispose();
});

test('20 matches in a row leave no transport, listener or renderer count behind', () => {
  const active = { matches: 0, transports: 0 };
  let matchesCreated = 0;
  let transportsCreated = 0;
  let buffersCreated = 0;
  let resetCalls = 0;
  const factories = realFactories({
    createMatch(config, deps) {
      const match = createMatch(config, deps);
      matchesCreated += 1;
      active.matches += 1;
      const original = match.dispose.bind(match);
      let closed = false;
      match.dispose = () => {
        if (!closed) {
          closed = true;
          active.matches -= 1;
        }
        original();
      };
      return match;
    },
    createLocalTransport() {
      const transport = createLocalTransport();
      transportsCreated += 1;
      active.transports += 1;
      const original = transport.dispose.bind(transport);
      let closed = false;
      transport.dispose = () => {
        if (!closed) {
          closed = true;
          active.transports -= 1;
        }
        original();
      };
      return transport;
    },
    createPressBuffer() {
      const buffer = createPressBuffer();
      buffersCreated += 1;
      return {
        apply: (frames) => buffer.apply(frames),
        consume: (events) => buffer.consume(events),
        reset: () => {
          resetCalls += 1;
          buffer.reset();
        },
      };
    },
  });
  const app = createBattleHarness({
    devices: ['pad:0', 'pad:1'], lobby: readyLobby(), factories,
  });
  app.ui.showScreen('lobby');
  const baselineListeners = countListeners(app.root);

  for (let i = 0; i < 20; i += 1) {
    if (i > 0) app.ui.showScreen('lobby');
    app.clickRow(seatCards(app)[0], 'Start');
    assert.equal(app.ui.getScreen(), 'hud');
    assert.ok(app.battle.getMatch());
    assertValidFrame(app.battle.advance(TICK_MS));
    app.battle.handleCommand({ type: 'quit' });
    assert.equal(app.battle.getMatch(), null);
    assert.equal(active.matches, 0);
    assert.equal(active.transports, 0);
  }

  assert.equal(matchesCreated, 20);
  assert.equal(transportsCreated, 20);
  assert.equal(buffersCreated, 20);
  assert.equal(resetCalls, 0);
  assert.equal(active.matches, 0);
  assert.equal(active.transports, 0);
  assert.equal(app.renderer.loads.length, 20, 'one arena load per match, none per frame');
  assert.equal(app.renderer.renderFrames.length, 20);
  assert.equal(countListeners(app.root), baselineListeners, 'matches add no listeners');
  assert.equal(app.renderer.disposed, false);
  assertValidCommands(app);

  app.battle.dispose();
  assert.equal(app.renderer.disposed, true);
  assert.equal(app.renderer.disposeCalls, 1);
  assert.equal(app.input.disposed, true);
  assert.equal(app.input.disposeCalls, 1);
  assert.equal(active.matches, 0);
  assert.equal(active.transports, 0);
});

test('?bomb=1,2,3 starts every player at that tier and mini writes a complete loadout through the config', () => {
  for (const bomb of ['1', '2', '3', 'mini']) {
    const configs = [];
    const factories = realFactories({
      createMatch(config, deps) {
        configs.push(structuredClone(config));
        return createMatch(config, deps);
      },
    });
    const app = createBattleHarness({
      devices: ['pad:0', 'pad:1'], lobby: readyLobby(), factories, bomb,
    });
    app.ui.showScreen('lobby');
    app.clickRow(seatCards(app)[0], 'Start');
    assert.equal(app.ui.getScreen(), 'hud');
    assert.equal(configs.length, 1);
    const config = configs[0];
    assert.deepEqual(validate('MatchConfig', config), []);
    assert.equal(config.rules.suddenDeath, true);
    assert.equal(config.rules.chaos, 2);
    const activeSlots = config.slots.filter((slot) => slot.kind !== 'off');
    assert.ok(activeSlots.length >= 2);

    if (bomb === 'mini') {
      for (const slot of activeSlots) {
        assert.ok(slot.loadout, 'mini debug needs a slot loadout');
        assert.deepEqual(validate('PlayerStats', slot.loadout), []);
        assert.deepEqual(Object.keys(slot.loadout).sort(), [
          'bombs', 'fire', 'kick', 'megaCore', 'mini', 'remote', 'speed',
        ]);
        assert.ok(slot.loadout.mini >= 1000, 'mini count is high enough for the whole match');
      }
      assert.equal(config.slots.filter((slot) => slot.kind === 'off').every(
        (slot) => slot.loadout === null,
      ), true);
    } else {
      assert.equal(config.rules.startTier, Number(bomb));
      assert.equal(config.slots.every((slot) => slot.loadout === null), true);
    }

    app.runUntil(() => app.battle.getMatch().getView().phase === 'playing', 1000, (frame) => {
      assertValidFrame(frame);
    });
    const match = app.battle.getMatch();
    const before = match.snapshot();
    const miniBefore = before.players[0].stats.mini;
    if (bomb === 'mini') assert.ok(miniBefore >= 1000);
    else assert.equal(miniBefore, 0);

    app.input.tapBomb('pad:0');
    const placedEvents = [];
    for (let i = 0; i < 6 && match.getState().bombs.length === 0; i += 1) {
      const frame = app.battle.advance(TICK_MS);
      assertValidFrame(frame);
      placedEvents.push(...frame.events);
    }
    assert.equal(match.getState().bombs.length, 1);
    const placed = match.getState().bombs[0];
    const event = placedEvents.find((entry) => entry.type === 'bomb_placed');
    assert.ok(event);
    if (bomb === 'mini') {
      assert.equal(placed.variant, 'mini');
      assert.equal(event.variant, 'mini');
      assert.equal(match.getState().players[0].stats.mini, miniBefore - 1);
    } else {
      assert.equal(placed.variant, 'standard');
      assert.equal(placed.tier, Number(bomb));
      assert.equal(event.tier, Number(bomb));
    }
    assertValidCommands(app);
    app.battle.dispose();
  }
});
