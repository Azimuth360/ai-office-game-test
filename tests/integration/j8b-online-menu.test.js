// J8B online-menu tests: the couch and online apps behind one menu, driven through the
// real UI with menu intents and the fake relay of o1-helpers.js.
import test from 'node:test';
import assert from 'node:assert/strict';

import { createPlay } from '../../src/app/play.js';
import { deviceName } from '../../src/ui/lobby/device-name.js';
import { OPTIONS_STORAGE_KEY } from '../../src/ui/options-store.js';
import {
  FRAME_MS,
  addPlayApp,
  closePlayTable,
  createTable,
  createRoomViaMenu,
  enterLobbyScreen,
  frame,
  frames,
  joinRoomViaMenu,
  openOnlineMenu,
  press,
  pressMany,
  playMovingSticks,
  playToResultsViaSticks,
  readySeatInLobby,
  startFromReadyInLobby,
  startCouchBattleViaMenu,
  startOnlineBattleViaMenu,
  waitFor,
} from './j8b-helpers.js';

test('two players create and join a room by menu intents and play 600 equal ticks', async () => {
  const table = createTable({ seed: 201 });
  // The keyboard stands first, but the pad chooses Create room and must own the seat.
  const host = addPlayApp(table, { devices: ['kb:0', 'pad:0'] });
  const guest = addPlayApp(table, { devices: ['pad:1'] });
  const apps = [host, guest];

  await startOnlineBattleViaMenu(table, host, guest, {
    hostDevice: 'pad:0',
    guestDevice: 'pad:1',
  });

  const hostLobby = host.model.lobby;
  assert.equal(hostLobby.seats[0].deviceId, 'pad:0', 'the creating device owns the seat');
  assert.equal(host.input.assignments.get(0), 'pad:0');
  assert.notEqual(host.input.assignments.get(0), 'kb:0');
  assert.equal(guest.input.assignments.get(1), 'pad:1');
  assert.equal(host.input.assignments.get(1), undefined);
  assert.equal(guest.input.assignments.get(0), undefined);
  assert.equal(host.controlsHint.hidden, true, 'online match hides the controls hint');
  assert.equal(guest.controlsHint.hidden, true);
  assert.equal(host.audio.music.at(-1), 'battle');
  assert.equal(guest.audio.music.at(-1), 'battle');

  const hostMatch = host.play.getMatch();
  const guestMatch = guest.play.getMatch();
  const playersOf = (match) => match.getConfig().slots
    .map((slot, id) => ({ id, kind: slot.kind }))
    .filter((entry) => entry.kind === 'human')
    .map((entry) => entry.id);
  const humanIds = playersOf(hostMatch);
  assert.deepEqual(humanIds, [0, 1]);
  const stateOf = (app, id) => app.play.getMatch().getState().players.find((player) => player.id === id);
  const updates = (app) => {
    const log = app.matchLogs.at(-1);
    return log ? log.length : 0;
  };

  // Only the host stick moves seat 0 while the guest stick stays neutral.
  host.input.hold('pad:0', 1, 0);
  guest.input.hold('pad:1', 0, 0);
  await waitFor(table, apps, () => (
    host.play.getMatch().getView().phase === 'playing'
    && guest.play.getMatch().getView().phase === 'playing'
    && host.play.getMatch().getState().tick >= 4
  ), { label: 'playing phase' });
  for (const app of apps) {
    const p0 = stateOf(app, humanIds[0]);
    const p1 = stateOf(app, humanIds[1]);
    assert.ok(p0.vel.x > 0, 'host stick moves the host player');
    assert.ok(Math.abs(p0.vel.z) < 1e-6);
    assert.ok(Math.abs(p1.vel.x) < 1e-6, 'host stick does not move the guest player');
    assert.ok(Math.abs(p1.vel.z) < 1e-6);
  }

  // Only the guest stick moves seat 1 now.
  const tickNow = host.play.getMatch().getState().tick;
  host.input.hold('pad:0', 0, 0);
  guest.input.hold('pad:1', 0, 1);
  await waitFor(table, apps, () => (
    host.play.getMatch().getState().tick >= tickNow + 5
  ), { label: 'second movement ticks' });
  for (const app of apps) {
    const p0 = stateOf(app, humanIds[0]);
    const p1 = stateOf(app, humanIds[1]);
    assert.ok(Math.abs(p0.vel.z) < 1e-6, 'guest stick does not move the host player');
    assert.ok(p1.vel.z > 0, 'guest stick moves the guest player');
    assert.ok(Math.abs(p1.vel.x) < 1e-6);
  }

  await playMovingSticks(table, host, guest, 'pad:0', 'pad:1', 600);
  const hostLog = host.matchLogs.at(-1);
  const guestLog = guest.matchLogs.at(-1);
  assert.ok(hostLog.length >= 600 && guestLog.length >= 600);
  for (let tick = 0; tick < 600; tick += 1) {
    assert.equal(hostLog[tick], guestLog[tick], `hash differs at update ${tick}`);
  }
  assert.equal(host.play.isOnline(), true);
  assert.equal(guest.play.isOnline(), true);
  await closePlayTable(table, apps);
});

test('option reaches audio and renderer in the menu and in a room, even before createUI returns', async () => {
  const table = createTable({ seed: 207 });
  const storage = {
    getItem(key) {
      if (key !== OPTIONS_STORAGE_KEY) return null;
      return JSON.stringify({ musicVolume: 0.4, muted: 1, reducedMotion: 1 });
    },
    setItem() {},
  };
  const host = addPlayApp(table, { devices: ['pad:0'], storage });
  const apps = [host];
  // createUI emitted these option commands before it returned.
  assert.ok(host.audio.volumes.some((entry) => entry.bus === 'music' && entry.value === 0.4));
  assert.ok(host.audio.muted.includes(true));
  assert.ok(host.reducedMotion.includes(true));

  host.play.handleCommand({ type: 'option', key: 'sfxVolume', value: 0.2 });
  assert.deepEqual(host.audio.volumes.at(-1), { bus: 'sfx', value: 0.2 });
  host.play.handleCommand({ type: 'option', key: 'reducedMotion', value: 0 });
  assert.equal(host.reducedMotion.at(-1), false);

  await createRoomViaMenu(table, host, apps, 'pad:0');
  assert.equal(host.play.isOnline(), true);
  host.play.handleCommand({ type: 'option', key: 'musicVolume', value: 0.1 });
  assert.deepEqual(host.audio.volumes.at(-1), { bus: 'music', value: 0.1 });
  host.play.handleCommand({ type: 'option', key: 'nightMode', value: 1 });
  assert.equal(host.audio.nightMode.at(-1), true);
  host.play.handleCommand({ type: 'option', key: 'reducedMotion', value: 1 });
  assert.equal(host.reducedMotion.at(-1), true);
  await closePlayTable(table, apps);
});

test('frames advance exactly one game and the wrapped inputs keep the real this', () => {
  const input = {
    devices: ['pad:0'],
    sampleCount: 0,
    pollDevicesCount: 0,
    assignCount: 0,
    listDevicesCount: 0,
    sample() { this.sampleCount += 1; return []; },
    pollMenu() { return []; },
    pollDevices() {
      this.pollDevicesCount += 1;
      return [{ deviceId: 'd1', intent: 'confirm' }];
    },
    listDevices() { this.listDevicesCount += 1; return this.devices; },
    assign() { this.assignCount += 1; },
    dispose() {},
  };
  const uiState = { screen: 'lobby' };
  const ui = {
    getScreen: () => uiState.screen,
    setModel() {},
    showScreen(screen) { uiState.screen = screen; },
    dispose() {},
  };
  const renderer = { setReducedMotion() {}, dispose() {} };
  const counts = {
    battleAdvance: 0,
    onlineAdvance: 0,
    battleHandle: [],
    onlineHandle: [],
    observe: [],
    battleDispose: 0,
    onlineDispose: 0,
  };
  let onlineActive = false;
  let onlineOptions = null;
  let battleOptions = null;
  const onlineMatch = { id: 'online-match' };
  const createOnline = (options) => {
    onlineOptions = options;
    return {
      isActive: () => onlineActive,
      handleCommand(command) {
        counts.onlineHandle.push(command.type);
        if (command.type === 'online') {
          onlineActive = command.relay !== null && command.relay !== undefined;
          return true;
        }
        return onlineActive && command.type === 'lobby';
      },
      advance() { counts.onlineAdvance += 1; return null; },
      observeIntents(entries) { counts.observe.push(entries); },
      getMatch: () => (onlineActive ? onlineMatch : null),
      dispose() { counts.onlineDispose += 1; onlineActive = false; },
    };
  };
  const createBattle = (options) => {
    battleOptions = options;
    return {
      handleCommand(command) { counts.battleHandle.push(command.type); },
      advance() { counts.battleAdvance += 1; return null; },
      getMatch: () => 'battle-match',
      getReplay: () => 'battle-replay',
      dispose() { counts.battleDispose += 1; },
    };
  };
  const play = createPlay({
    input,
    renderer,
    ui,
    audio: null,
    createBattle,
    createOnline,
    online: {},
  });
  assert.equal(onlineOptions.ui, ui);
  assert.equal(onlineOptions.renderer, renderer);
  assert.equal(battleOptions.ui, ui);
  assert.equal(battleOptions.renderer, renderer);

  // Every method on both wrappers runs on the real input.
  battleOptions.input.sample();
  battleOptions.input.assign(0, 'pad:0');
  assert.deepEqual(battleOptions.input.listDevices(), ['pad:0']);
  assert.equal(input.sampleCount, 1);
  assert.equal(input.assignCount, 1);
  assert.equal(input.listDevicesCount, 1);
  battleOptions.input.pollDevices();
  assert.equal(input.pollDevicesCount, 1);
  assert.deepEqual(counts.observe.at(-1), [{ deviceId: 'd1', intent: 'confirm' }]);
  onlineOptions.input.pollDevices();
  assert.equal(input.pollDevicesCount, 2);

  play.advance(16);
  assert.equal(counts.battleAdvance, 1);
  assert.equal(counts.onlineAdvance, 0);
  assert.equal(play.getMatch(), 'battle-match');
  assert.equal(play.getReplay(), 'battle-replay');

  // Inactive lobby command falls through online to battle; option goes only to battle.
  play.handleCommand({ type: 'lobby', lobby: { type: 'setReady', seat: 0, value: true } });
  assert.deepEqual(counts.onlineHandle.slice(-1), ['lobby']);
  assert.deepEqual(counts.battleHandle.slice(-1), ['lobby']);
  const onlineBeforeOption = counts.onlineHandle.length;
  play.handleCommand({ type: 'option', key: 'musicVolume', value: 0.5 });
  assert.equal(counts.onlineHandle.length, onlineBeforeOption);
  assert.equal(counts.battleHandle.at(-1), 'option');

  // Entering a room sends quit to the couch game and makes online the only active game.
  play.handleCommand({ type: 'online', relay: 'ws://relay.test', room: null });
  assert.equal(play.isOnline(), true);
  assert.equal(counts.battleHandle.at(-1), 'quit');
  assert.equal(play.getMatch(), onlineMatch);
  assert.equal(play.getReplay(), null);
  play.advance(16);
  assert.equal(counts.battleAdvance, 1);
  assert.equal(counts.onlineAdvance, 1);
  play.handleCommand({ type: 'lobby', lobby: { type: 'setReady', seat: 0, value: true } });
  assert.equal(counts.onlineHandle.at(-1), 'lobby');
  play.handleCommand({ type: 'option', key: 'musicVolume', value: 0.4 });
  assert.equal(counts.onlineHandle.at(-1), 'lobby');
  assert.equal(counts.battleHandle.at(-1), 'option');

  // Campaign lobby commands go to nobody while a room is open.
  const onlineCount = counts.onlineHandle.length;
  const battleCount = counts.battleHandle.length;
  play.handleCommand({ type: 'lobby', lobby: { type: 'setMode', seat: null, value: 'campaign' } });
  play.handleCommand({ type: 'lobby', lobby: { type: 'setCampaign', seat: null, value: 'x' } });
  play.handleCommand({ type: 'lobby', lobby: { type: 'setStage', seat: null, value: 1 } });
  assert.equal(counts.onlineHandle.length, onlineCount);
  assert.equal(counts.battleHandle.length, battleCount);

  // Leaving restores the couch lobby model and switches frames back to battle.
  play.handleCommand({ type: 'online', relay: null, room: null });
  assert.equal(play.isOnline(), false);
  assert.equal(counts.battleHandle.at(-1), 'lobby');
  play.advance(16);
  assert.equal(counts.battleAdvance, 2);
  assert.equal(counts.onlineAdvance, 1);

  play.dispose();
  assert.equal(counts.onlineDispose, 1);
  assert.equal(counts.battleDispose, 1);
  assert.doesNotThrow(() => play.advance(16));
  assert.doesNotThrow(() => play.handleCommand({ type: 'online', relay: 'ws://x', room: null }));
  assert.doesNotThrow(() => play.dispose());
});

test('dispose is safe and complete in the menu, in a room lobby and in an online match', async () => {
  const assertDisposed = async (table, app) => {
    assert.equal(app.audio.disposeCalls, 1, 'audio is disposed once');
    assert.equal(table.world.open().length, 0, 'no direct connection stays open');
    for (const socket of app.sockets) {
      assert.notEqual(socket.readyState, 1, 'no socket stays open');
    }
    await table.advance(500);
    assert.equal(table.clock.count(), 0, 'no timer stays pending');
    for (const socket of app.sockets) {
      assert.notEqual(socket.readyState, 1, 'no socket reopens');
    }
    assert.doesNotThrow(() => app.play.advance(FRAME_MS));
    assert.doesNotThrow(() => app.play.handleCommand({ type: 'online', relay: 'ws://x', room: null }));
    assert.doesNotThrow(() => app.play.handleCommand({ type: 'option', key: 'muted', value: 1 }));
    assert.equal(app.play.advance(FRAME_MS), null);
    assert.equal(app.play.getMatch(), null);
  };

  // Menu.
  {
    const table = createTable({ seed: 208 });
    const app = addPlayApp(table, { devices: ['pad:0'] });
    await frames(table, [app], 2);
    app.play.dispose();
    await assertDisposed(table, app);
  }

  // Lobby of a room.
  {
    const table = createTable({ seed: 209 });
    const host = addPlayApp(table, { devices: ['pad:0'] });
    await createRoomViaMenu(table, host, [host], 'pad:0');
    assert.equal(host.play.isOnline(), true);
    host.play.dispose();
    await assertDisposed(table, host);
  }

  // Online match with a direct connection between two players.
  {
    const table = createTable({ seed: 210 });
    const host = addPlayApp(table, { devices: ['pad:0'] });
    const guest = addPlayApp(table, { devices: ['pad:1'] });
    await startOnlineBattleViaMenu(table, host, guest, {
      hostDevice: 'pad:0',
      guestDevice: 'pad:1',
    });
    await playMovingSticks(table, host, guest, 'pad:0', 'pad:1', 10);
    host.play.dispose();
    guest.play.dispose();
    await assertDisposed(table, host);
    await assertDisposed(table, guest);
    assert.equal(table.clock.count(), 0);
    assert.equal(table.world.open().length, 0);
  }
});

test('the room sends devices while open and online menu intents play one cue per frame', async () => {
  const table = createTable({ seed: 206 });
  const host = addPlayApp(table, { devices: ['pad:0'] });
  const apps = [host];
  await openOnlineMenu(table, host, apps, 'pad:0');
  host.setModelCalls.length = 0;
  await press(table, host, apps, 'confirm', 'pad:0'); // Create room
  await waitFor(table, apps, () => (
    host.model.net && host.model.net.phase === 'lobby' && host.model.lobby
  ), { label: 'room lobby for devices' });
  const deviceCalls = () => host.setModelCalls.filter((partial) => (
    partial && Object.hasOwn(partial, 'devices')
  ));
  assert.equal(deviceCalls().length, 1, 'devices are sent once on entering');
  assert.deepEqual(deviceCalls()[0].devices, ['pad:0']);

  host.input.addDevice('kb:new');
  await frame(table, apps);
  assert.equal(deviceCalls().length, 2, 'a device change sends the list');
  assert.ok(host.model.devices.includes('kb:new'));
  await frames(table, apps, 3);
  assert.equal(deviceCalls().length, 2, 'quiet frames send no device list');

  // Two intents in one frame still play one cue.
  host.audio.cues.length = 0;
  host.input.intent('pad:0', 'down');
  host.input.intent('pad:0', 'up');
  await frame(table, apps);
  assert.equal(host.audio.cues.length, 1);
  assert.equal(host.audio.cues[0].name, 'move');
  await press(table, host, apps, 'back', 'pad:0'); // open the leave question
  assert.equal(host.audio.cues.at(-1).name, 'back');
  await press(table, host, apps, 'back', 'pad:0'); // stay
  assert.equal(host.audio.cues.at(-1).name, 'back');
  await press(table, host, apps, 'confirm', 'pad:0'); // Go to lobby
  assert.equal(host.ui.getScreen(), 'lobby');
  assert.equal(host.audio.cues.at(-1).name, 'confirm');

  // Start a host-plus-bots match; while the HUD is open no menu cue plays.
  await readySeatInLobby(table, host, apps, 'pad:0');
  await waitFor(table, apps, () => (
    host.model.startConfig !== null && host.model.startConfig !== undefined
  ), { label: 'host start config' });
  await startFromReadyInLobby(table, host, apps, 'pad:0');
  await waitFor(table, apps, () => (
    host.play.getMatch() !== null && host.ui.getScreen() === 'hud'
  ), { label: 'host online match' });
  const cuesBefore = host.audio.cues.length;
  host.input.intent('pad:0', 'down');
  await frame(table, apps);
  assert.equal(host.audio.cues.length, cuesBefore, 'no menu cue while the HUD is open');
  assert.equal(host.controlsHint.hidden, true);
  await closePlayTable(table, apps);
});

test('campaign is blocked while a room is open and works again after leaving', async () => {
  const table = createTable({ seed: 205 });
  const host = addPlayApp(table, { devices: ['pad:0'] });
  const apps = [host];
  await createRoomViaMenu(table, host, apps, 'pad:0');
  assert.equal(host.play.isOnline(), true);
  const roomLobby = host.model.lobby;
  assert.equal(roomLobby.mode, 'battle');

  // Blocked lobby commands reach neither the room nor the couch lobby.
  host.play.handleCommand({ type: 'lobby', lobby: { type: 'setMode', seat: null, value: 'campaign' } });
  host.play.handleCommand({ type: 'lobby', lobby: { type: 'setCampaign', seat: null, value: 'fuse-gauntlet' } });
  host.play.handleCommand({ type: 'lobby', lobby: { type: 'setStage', seat: null, value: 2 } });
  await frame(table, apps);
  assert.equal(host.play.isOnline(), true);
  assert.equal(host.model.lobby.mode, 'battle');
  assert.equal(host.model.lobby.campaignId, null);
  assert.equal(host.model.lobby.stage, 0);
  // Setting battle still works while the room is open.
  host.play.handleCommand({ type: 'lobby', lobby: { type: 'setMode', seat: null, value: 'battle' } });
  await frame(table, apps);
  assert.equal(host.play.isOnline(), true);
  assert.equal(host.model.lobby.mode, 'battle');

  // Opening the campaign screen while the room is open sends the UI to the lobby.
  host.ui.showScreen('campaign');
  await frame(table, apps);
  assert.equal(host.ui.getScreen(), 'lobby');

  // Back to Mode Select, Online again, then Leave room through the room menu.
  await press(table, host, apps, 'back', 'kb:99');
  assert.equal(host.ui.getScreen(), 'modeSelect');
  await pressMany(table, host, apps, 'down', 2, 'pad:0');
  await press(table, host, apps, 'confirm', 'pad:0');
  assert.equal(host.ui.getScreen(), 'online');
  const onlineLobby = host.model.lobby;
  assert.equal(onlineLobby.mode, 'battle');
  await press(table, host, apps, 'down', 'pad:0');
  await press(table, host, apps, 'confirm', 'pad:0'); // Leave room
  await press(table, host, apps, 'down', 'pad:0');
  await press(table, host, apps, 'confirm', 'pad:0'); // Leave
  assert.equal(host.play.isOnline(), false);
  assert.equal(host.audio.music.at(-1), 'menu');
  assert.equal(host.model.net.reason, 'left');
  assert.ok(host.model.lobby.seats.every((seat) => (
    seat.deviceId === null || !String(seat.deviceId).startsWith('peer:')
  )));

  // The couch campaign now works from the menus.
  await press(table, host, apps, 'back', 'pad:0');
  assert.equal(host.ui.getScreen(), 'title');
  await press(table, host, apps, 'confirm', 'pad:0'); // Start -> mode select
  assert.equal(host.ui.getScreen(), 'modeSelect');
  await press(table, host, apps, 'down', 'pad:0');
  await press(table, host, apps, 'confirm', 'pad:0'); // Campaign
  assert.equal(host.ui.getScreen(), 'campaign');
  await press(table, host, apps, 'confirm', 'pad:0'); // first campaign
  await press(table, host, apps, 'confirm', 'pad:0'); // first stage
  assert.equal(host.ui.getScreen(), 'lobby');
  assert.equal(host.model.lobby.mode, 'campaign');
  await press(table, host, apps, 'confirm', 'pad:0'); // join the open seat
  await waitFor(table, apps, () => (
    host.model.lobby.seats.some((seat) => seat.kind === 'human' && seat.deviceId === 'pad:0')
  ), { label: 'campaign seat joined' });
  await readySeatInLobby(table, host, apps, 'pad:0');
  await waitFor(table, apps, () => (
    host.model.startConfig !== null && host.model.startConfig !== undefined
  ), { label: 'campaign start config' });
  await startFromReadyInLobby(table, host, apps, 'pad:0');
  await waitFor(table, apps, () => (
    host.play.getMatch() !== null && host.ui.getScreen() === 'hud'
  ), { label: 'campaign match start' });
  const match = host.play.getMatch();
  assert.equal(host.play.isOnline(), false);
  assert.equal(match.getConfig().mode, 'campaign');
  await closePlayTable(table, apps);
});

test('going Online after a couch match was open behind Pause drops the couch match', async () => {
  const table = createTable({ seed: 203 });
  const host = addPlayApp(table, { devices: ['pad:0'] });
  const apps = [host];
  const couchMatch = await startCouchBattleViaMenu(table, host, apps, 'pad:0');
  await press(table, host, apps, 'pause', 'pad:0');
  assert.equal(host.ui.getScreen(), 'pause');
  assert.equal(host.play.getMatch(), couchMatch, 'the couch match stays behind Pause');

  host.ui.showScreen('online');
  await frame(table, apps);
  assert.equal(host.ui.getScreen(), 'online');
  assert.equal(host.play.getMatch(), couchMatch);

  await press(table, host, apps, 'confirm', 'pad:0'); // Create room
  assert.equal(host.play.isOnline(), true);
  assert.equal(host.play.getMatch(), null, 'the own couch match is gone once Online is active');
  await waitFor(table, apps, () => (
    host.model.net && host.model.net.phase === 'lobby'
  ), { label: 'room after pause' });
  assert.equal(host.play.getMatch(), null);
  await closePlayTable(table, apps);
});

test('results: Rematch by the host starts a new match for both, Lobby stays, Title leaves', async () => {
  const table = createTable({ seed: 204 });
  const host = addPlayApp(table, { devices: ['pad:0'] });
  const guest = addPlayApp(table, { devices: ['pad:1'] });
  const apps = [host, guest];
  await startOnlineBattleViaMenu(table, host, guest, {
    hostDevice: 'pad:0',
    guestDevice: 'pad:1',
  });
  await playToResultsViaSticks(table, apps, host, 'pad:0', guest, 'pad:1');
  assert.equal(host.ui.getScreen(), 'results');
  assert.equal(guest.ui.getScreen(), 'results');
  const oldHost = host.play.getMatch();
  const oldGuest = guest.play.getMatch();
  assert.ok(oldHost !== null && oldGuest !== null);

  // Host chooses Rematch (first row).
  await press(table, host, apps, 'confirm', 'pad:0');
  await waitFor(table, apps, () => (
    host.ui.getScreen() === 'hud' && guest.ui.getScreen() === 'hud'
    && host.play.getMatch() !== null && guest.play.getMatch() !== null
    && host.play.getMatch() !== oldHost && guest.play.getMatch() !== oldGuest
  ), { label: 'host rematch' });
  assert.equal(host.play.isOnline(), true);
  assert.equal(guest.play.isOnline(), true);
  await frames(table, apps, 2);
  assert.equal(host.audio.music.at(-1), 'battle');
  assert.equal(guest.audio.music.at(-1), 'battle');

  await playToResultsViaSticks(table, apps, host, 'pad:0', guest, 'pad:1');
  assert.equal(host.ui.getScreen(), 'results');
  assert.equal(guest.ui.getScreen(), 'results');

  // Guest chooses Lobby (second row) and the room stays open.
  await press(table, guest, apps, 'down', 'pad:1');
  await press(table, guest, apps, 'confirm', 'pad:1');
  await waitFor(table, apps, () => (
    guest.ui.getScreen() === 'lobby'
    && guest.play.getMatch() === null
    && guest.model.net && guest.model.net.phase === 'lobby'
  ), { label: 'guest stays in lobby' });
  assert.equal(guest.play.isOnline(), true);
  assert.equal(guest.model.lobby.seats.some((seat) => seat.deviceId === 'pad:1'), true);

  // Host chooses Title (third row) and leaves the room.
  await pressMany(table, host, apps, 'down', 2, 'pad:0');
  await press(table, host, apps, 'confirm', 'pad:0');
  assert.equal(host.ui.getScreen(), 'title');
  assert.equal(host.play.isOnline(), false);
  assert.equal(host.play.getMatch(), null);
  assert.equal(host.model.net.phase, 'closed');
  assert.equal(host.model.net.reason, 'left');
  assert.equal(host.audio.music.at(-1), 'menu');
  assert.ok(host.model.lobby.seats.every((seat) => (
    seat.deviceId === null || !String(seat.deviceId).startsWith('peer:')
  )));
  await closePlayTable(table, apps);
});

test('the host leaves mid-match by Pause Quit and both can start a couch Battle again', async () => {
  const table = createTable({ seed: 202 });
  const host = addPlayApp(table, { devices: ['pad:0'] });
  const guest = addPlayApp(table, { devices: ['pad:1'] });
  const apps = [host, guest];
  await startOnlineBattleViaMenu(table, host, guest, {
    hostDevice: 'pad:0',
    guestDevice: 'pad:1',
  });
  await playMovingSticks(table, host, guest, 'pad:0', 'pad:1', 20);
  assert.equal(host.audio.music.at(-1), 'battle');
  assert.equal(guest.audio.music.at(-1), 'battle');

  // Pause -> Quit from the online match.
  await press(table, host, apps, 'pause', 'pad:0');
  assert.equal(host.ui.getScreen(), 'pause');
  await pressMany(table, host, apps, 'down', 3, 'pad:0');
  await press(table, host, apps, 'confirm', 'pad:0');

  assert.equal(host.ui.getScreen(), 'title');
  assert.equal(host.play.isOnline(), false);
  assert.equal(host.play.getMatch(), null);
  assert.equal(host.audio.music.at(-1), 'menu', 'menu music starts after leaving');
  assert.equal(host.controlsHint.hidden, false, 'the title shows the controls hint again');
  assert.equal(host.model.net.phase, 'closed');
  assert.equal(host.model.net.reason, 'left');
  assert.ok(Array.isArray(host.model.lobby.seats), 'the couch lobby model is back');
  assert.ok(host.model.lobby.seats.every((seat) => (
    seat.deviceId === null || !String(seat.deviceId).startsWith('peer:')
  )), 'no room peer ids remain in the couch lobby');

  // The guest sees the closed screen and leaves it.
  await waitFor(table, apps, () => (
    guest.model.net && guest.model.net.phase === 'closed'
    && guest.ui.getScreen() === 'online'
  ), { label: 'guest closed screen' });
  assert.equal(guest.play.isOnline(), true, 'the closed room still owns the screen');
  assert.equal(guest.play.getMatch(), null);
  await press(table, guest, apps, 'down', 'pad:1');
  await press(table, guest, apps, 'confirm', 'pad:1'); // Main menu
  assert.equal(guest.ui.getScreen(), 'title');
  assert.equal(guest.play.isOnline(), false);
  assert.equal(guest.play.getMatch(), null);
  assert.equal(guest.audio.music.at(-1), 'menu');
  assert.equal(guest.controlsHint.hidden, false);
  assert.equal(guest.model.net.phase, 'closed');
  assert.ok(guest.model.lobby.seats.every((seat) => (
    seat.deviceId === null || !String(seat.deviceId).startsWith('peer:')
  )));

  // A couch Battle starts and runs on the host page with battle music.
  const couchMatch = await startCouchBattleViaMenu(table, host, apps, 'pad:0');
  assert.equal(host.play.getMatch(), couchMatch);
  assert.equal(host.play.isOnline(), false);
  await frames(table, apps, 12);
  const hostLog = host.matchLogs.at(-1);
  assert.ok(hostLog.length > 0, 'the couch match runs');
  assert.equal(host.audio.music.at(-1), 'battle');
  assert.equal(host.controlsHint.hidden, true);

  // The guest can also start a couch Battle.
  const guestCouch = await startCouchBattleViaMenu(table, guest, apps, 'pad:1');
  assert.equal(guest.play.getMatch(), guestCouch);
  assert.equal(guest.play.isOnline(), false);
  await frames(table, apps, 12);
  const guestLog = guest.matchLogs.at(-1);
  assert.ok(guestLog.length > 0, 'the guest couch match runs');
  assert.equal(guest.audio.music.at(-1), 'battle');
  await closePlayTable(table, apps);
});

test('Try again and Back on an ended room free the page for a new room or a couch Battle', async () => {
  const table = createTable({ seed: 211 });
  const first = addPlayApp(table, { devices: ['pad:0'] });
  const second = addPlayApp(table, { devices: ['pad:1'] });
  const apps = [first, second];
  const hostLeaves = async (host, guest) => {
    host.play.handleCommand({ type: 'online', relay: null, room: null });
    await waitFor(table, apps, () => guest.model.net.phase === 'closed', { label: 'closed room' });
    await frames(table, apps, 5);
    assert.equal(guest.ui.getScreen(), 'online', 'the reason stays on the screen');
    assert.equal(guest.model.net.reason, 'host left');
  };
  await createRoomViaMenu(table, first, apps, 'pad:0');
  await joinRoomViaMenu(table, second, apps, 'pad:1', first.model.net.roomCode);
  await hostLeaves(first, second);

  // Try again, then Create room: a new room opens, and the first player joins it.
  await press(table, second, apps, 'confirm', 'pad:1');
  await press(table, second, apps, 'confirm', 'pad:1');
  await waitFor(table, apps, () => second.model.net.phase === 'lobby', { label: 'new room' });
  // The host who left still has "You left the room" there, so that player tries again first.
  first.ui.showScreen('online');
  await frames(table, apps, 2);
  await press(table, first, apps, 'confirm', 'pad:0');
  await press(table, first, apps, 'back', 'pad:0');
  first.ui.showScreen('title');
  await joinRoomViaMenu(table, first, apps, 'pad:0', second.model.net.roomCode);
  await hostLeaves(second, first);

  // Try again, then Back: the couch game has the page again.
  await press(table, first, apps, 'confirm', 'pad:0');
  assert.equal(first.ui.getScreen(), 'online');
  await press(table, first, apps, 'back', 'pad:0');
  assert.notEqual(first.ui.getScreen(), 'online');
  assert.equal(first.play.isOnline(), false, 'the ended room is left');
  if (first.ui.getScreen() !== 'title') await press(table, first, apps, 'back', 'pad:0');
  const couchMatch = await startCouchBattleViaMenu(table, first, apps, 'pad:0');
  await frames(table, apps, 12);
  assert.equal(first.play.getMatch(), couchMatch);
  assert.ok(first.matchLogs.at(-1).length > 0, 'the couch match runs');
  assert.equal(first.audio.music.at(-1), 'battle');
  await closePlayTable(table, apps);
});

test('a seat of another computer has a readable name', () => {
  assert.equal(deviceName('peer:0:0'), 'Online');
  assert.equal(deviceName('peer:12:3'), 'Online');
});
