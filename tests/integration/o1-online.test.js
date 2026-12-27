// O1 online-session integration tests: real room, lockstep, match and sim over a fake relay.
import test from 'node:test';
import assert from 'node:assert/strict';

import {
  createTable, FRAME_MS, createFakeRenderer, makeConfig, modelOf, uiEventsOf, assertEqualHashes,
} from './o1-helpers.js';
import { getArena } from '../../src/arenas/index.js';
import { createMatch, toMatchConfig } from '../../src/modes/index.js';

test('two apps open, join, ready, start and agree tick for tick', async () => {
  const table = createTable({ seed: 3 });
  const host = table.addApp({ devices: ['pad:0'] });
  const guest = table.addApp({ devices: ['pad:1'] });
  assert.equal(host.online.isActive(), false);
  await table.serve(host);
  assert.equal(host.online.isActive(), true);
  assert.equal(host.online.getStatus().phase, 'lobby');
  assert.equal(host.online.getStatus().peer, 0);
  const code = host.online.getStatus().roomCode;

  await table.serve(guest, { room: code });
  assert.equal(guest.online.getStatus().phase, 'lobby');
  assert.equal(guest.online.getStatus().peer, 1);
  await table.ready(host);
  await table.ready(guest);
  assert.deepEqual(host.online.getMatch(), null);
  assert.equal(host.online.handleCommand({ type: 'start', config: null }), true);
  await table.advance(150);
  await table.frame([host, guest]);
  assert.equal(host.online.getStatus().phase, 'playing');
  assert.equal(guest.online.getStatus().phase, 'playing');
  assert.ok(host.online.getMatch());
  assert.ok(guest.online.getMatch());
  assert.equal(host.ui.state.model.net.phase, 'playing');

  host.input.hold('pad:0', 1, 0);
  guest.input.hold('pad:1', -1, 0);
  await table.play([host, guest], 180);
  assertEqualHashes([host, guest], 180);
  const hostState = host.online.getMatch().getState();
  const guestState = guest.online.getMatch().getState();
  assert.notEqual(hostState.players[0].pos.x, guestState.players[0].pos.x - 1);
  table.closeAll();
  await table.advance(50);
  assert.equal(table.clock.count(), 0);
});

test('two peers play 1,200 ticks: own sticks only, events once to UI and sound', async () => {
  const table = createTable({ seed: 4 });
  const host = table.addApp({ devices: ['pad:0'] });
  const guest = table.addApp({ devices: ['pad:1'] });
  await table.serve(host);
  const code = host.online.getStatus().roomCode;
  await table.serve(guest, { room: code });
  host.online.handleCommand({ type: 'lobby', lobby: { type: 'setBotFill', seat: null, value: false } });
  host.online.handleCommand({ type: 'lobby', lobby: { type: 'setChaos', seat: null, value: 0 } });
  await table.ready(host);
  await table.ready(guest);
  host.online.handleCommand({ type: 'start', config: null });
  await table.advance(150);
  await table.frame([host, guest]);

  await table.play([host, guest], 320);
  const hostSpawn = host.online.getMatch().getState().players[0].pos;
  const guestSpawn = guest.online.getMatch().getState().players[1].pos;
  const hostSpawnX = hostSpawn.x;
  const guestSpawnX = guestSpawn.x;
  host.input.hold('pad:0', 1, 0);
  guest.input.hold('pad:1', -1, 0);
  for (let i = 0; i < 30; i += 1) await table.frame([host, guest]);
  const hostStateMid = host.online.getMatch().getState();
  const guestStateMid = guest.online.getMatch().getState();
  assert.deepEqual(hostStateMid.players[0].pos, guestStateMid.players[0].pos);
  assert.deepEqual(hostStateMid.players[1].pos, guestStateMid.players[1].pos);
  assert.ok(hostStateMid.players[0].pos.x > hostSpawnX, 'host stick moved host seat');
  assert.ok(hostStateMid.players[1].pos.x < guestSpawnX, 'guest stick moved guest seat');
  assert.deepEqual(host.input.assignCalls.slice(-4).map(([seat]) => seat), [0, 1, 2, 3]);
  assert.deepEqual(host.input.assignCalls.slice(-4).map(([, device]) => device), ['pad:0', null, null, null]);
  assert.deepEqual(guest.input.assignCalls.slice(-4).map(([, device]) => device), [null, 'pad:1', null, null]);

  host.input.hold('pad:0', 0, 0);
  guest.input.hold('pad:1', 0, 0);
  await table.play([host, guest], 1200);
  assertEqualHashes([host, guest], 1200);

  for (const app of [host, guest]) {
    const uiEvents = uiEventsOf(app);
    assert.ok(uiEvents.length > 0, 'events reached the UI');
    assert.equal(uiEvents.length, app.sound.events.length, 'sound received the same events');
    assert.deepEqual(uiEvents, app.sound.events);
    const playingEvents = uiEvents.filter((event) => event.type === 'match_phase' && event.phase === 'playing');
    assert.equal(playingEvents.length, 1, 'the phase event was delivered once');
  }
  table.closeAll();
  await table.advance(50);
  assert.equal(table.clock.count(), 0);
});

test('3 and 4 peers at 80 ms with jitter agree for 1,200 ticks with direct links on and off', async () => {
  for (const peers of [3, 4]) {
    for (const rtc of [true, false]) {
      const table = createTable({ seed: 20 + peers + (rtc ? 1 : 0), relayMs: 80, jitterMs: 20 });
      const apps = [];
      for (let i = 0; i < peers; i += 1) {
        apps.push(table.addApp({ devices: [`pad:${i}`], rtc }));
      }
      await table.serve(apps[0], { wait: 300 });
      const code = apps[0].online.getStatus().roomCode;
      for (let i = 1; i < peers; i += 1) {
        await table.serve(apps[i], { room: code, wait: 300 });
      }
      apps[0].online.handleCommand({ type: 'lobby', lobby: { type: 'setBotFill', seat: null, value: false } });
      apps[0].online.handleCommand({ type: 'lobby', lobby: { type: 'setChaos', seat: null, value: 0 } });
      for (const app of apps) await table.ready(app, 400);
      apps[0].online.handleCommand({ type: 'start', config: null });
      await table.advance(250);
      await table.frame(apps);
      assert.equal(apps.every((app) => app.online.getStatus().phase === 'playing'), true);
      await table.play(apps, 1200, 3000);
      assertEqualHashes(apps, 1200);
      if (rtc) assert.ok(table.world.sent.length > 0, 'direct links carried match traffic');
      else assert.equal(table.world.open().length, 0, 'no direct links were opened');
      table.closeAll();
      await table.advance(100);
      assert.equal(table.clock.count(), 0);
    }
  }
});

test('lobby copy maps own devices only, guests cannot start, and the copy stays off the net', async () => {
  const table = createTable({ seed: 30 });
  const host = table.addApp({ devices: ['pad:0', 'pad:1'], localSeats: 2, realUi: true });
  const guest = table.addApp({ devices: ['pad:2'], localSeats: 1, realUi: true });

  // The second device opens the room; it becomes the first own seat's device.
  host.input.queue('pad:1', 'confirm', { menu: false });
  host.online.advance(FRAME_MS);
  await table.serve(host);
  assert.equal(host.online.getStatus().peer, 0);
  let hostLobby = modelOf(host).lobby;
  assert.equal(hostLobby.seats[0].deviceId, 'pad:1');
  assert.equal(hostLobby.seats[1].deviceId, 'peer:0:1');

  // Another local device confirms and takes the second own seat.
  host.input.queue('pad:0', 'confirm', { menu: false });
  host.online.advance(FRAME_MS);
  hostLobby = modelOf(host).lobby;
  assert.equal(hostLobby.seats[0].deviceId, 'pad:1');
  assert.equal(hostLobby.seats[1].deviceId, 'pad:0');

  const code = host.online.getStatus().roomCode;
  await table.serve(guest, { room: code });
  await table.frame([host, guest]);
  hostLobby = modelOf(host).lobby;
  const guestLobby = modelOf(guest).lobby;
  assert.equal(hostLobby.seats[2].deviceId, 'peer:1:2');
  assert.equal(guestLobby.seats[2].deviceId, 'pad:2');
  assert.equal(guestLobby.seats[0].deviceId, 'peer:0:0');
  assert.equal(guestLobby.seats[1].deviceId, 'peer:0:1');

  // Each local device controls its own card and never another.
  host.ui.showScreen('lobby');
  guest.ui.showScreen('lobby');
  const hostCharsBefore = modelOf(host).lobby.seats.map((seat) => seat.charId);
  host.ui.handleIntents([{ deviceId: 'pad:1', intent: 'right' }]);
  let after = modelOf(host).lobby;
  assert.notEqual(after.seats[0].charId, hostCharsBefore[0]);
  assert.equal(after.seats[1].charId, hostCharsBefore[1]);
  const seat0Char = after.seats[0].charId;

  host.ui.handleIntents([{ deviceId: 'pad:0', intent: 'right' }]);
  after = modelOf(host).lobby;
  assert.equal(after.seats[0].charId, seat0Char);
  assert.notEqual(after.seats[1].charId, hostCharsBefore[1]);
  const seat1Char = after.seats[1].charId;

  guest.ui.handleIntents([{ deviceId: 'pad:2', intent: 'right' }]);
  await table.advance(100);
  await table.frame([host, guest]);
  let guestAfter = modelOf(guest).lobby;
  assert.notEqual(guestAfter.seats[2].charId, hostCharsBefore[2]);
  const seat2Char = guestAfter.seats[2].charId;
  host.input.addDevice('pad:2');
  host.ui.handleIntents([{ deviceId: 'pad:2', intent: 'right' }]);
  host.online.advance(FRAME_MS);
  await table.frame([host, guest]);
  after = modelOf(host).lobby;
  assert.equal(after.seats[0].charId, seat0Char);
  assert.equal(after.seats[1].charId, seat1Char);
  assert.equal(after.seats[2].charId, seat2Char, 'a foreign device cannot edit the guest seat');

  // A guest cannot edit a host seat either.
  guest.online.handleCommand({
    type: 'lobby',
    lobby: { type: 'setChar', seat: 0, value: 'mox' },
  });
  await table.advance(100);
  await table.frame([host, guest]);
  assert.equal(modelOf(host).lobby.seats[0].charId, seat0Char);

  // Ready seats: only the host gets a start config, and a guest start does nothing.
  await table.ready(host, 400);
  await table.ready(guest, 400);
  await table.frame([host, guest]);
  assert.ok(modelOf(host).startConfig, 'host gets the start config');
  assert.equal(modelOf(guest).startConfig, null, 'guest gets no start config');
  assert.equal(guest.online.handleCommand({ type: 'start', config: null }), true);
  await table.advance(150);
  await table.frame([host, guest]);
  assert.equal(host.online.getStatus().phase, 'lobby');
  assert.equal(guest.online.getStatus().phase, 'lobby');
  assert.equal(host.online.getMatch(), null);
  assert.equal(guest.online.getMatch(), null);

  // The UI copy is never sent: every lobby message on the wire uses peer device ids.
  assert.equal(table.sent.some((entry) => entry.text.includes('pad:')), false);
  for (const entry of table.sent) {
    let parsed;
    try {
      parsed = JSON.parse(entry.text);
    } catch {
      continue;
    }
    if (parsed?.msg?.type !== 'lobby') continue;
    for (const seat of parsed.msg.state.seats) {
      if (seat.kind !== 'human') continue;
      assert.match(seat.deviceId, /^peer:[0-9]+:[0-9]+$/);
    }
  }
  table.closeAll();
  await table.advance(50);
  assert.equal(table.clock.count(), 0);
});

test('an open menu keeps advancing the match but sends neutral own frames', async () => {
  const table = createTable({ seed: 40 });
  const host = table.addApp({ devices: ['pad:0'] });
  const guest = table.addApp({ devices: ['pad:1'] });
  await table.serve(host);
  const code = host.online.getStatus().roomCode;
  await table.serve(guest, { room: code });
  host.online.handleCommand({ type: 'lobby', lobby: { type: 'setBotFill', seat: null, value: false } });
  host.online.handleCommand({ type: 'lobby', lobby: { type: 'setChaos', seat: null, value: 0 } });
  await table.ready(host);
  await table.ready(guest);
  host.online.handleCommand({ type: 'start', config: null });
  await table.advance(150);
  await table.frame([host, guest]);
  await table.play([host, guest], 330);
  const beforeUpdates = host.updates();
  const hostX = host.online.getMatch().getState().players[0].pos.x;
  const guestX = host.online.getMatch().getState().players[1].pos.x;

  host.ui.showScreen('pause', null);
  host.input.hold('pad:0', 1, 0);
  guest.input.hold('pad:1', 0, 0);
  await table.frames([host, guest], 90);
  assert.ok(host.updates() >= beforeUpdates + 80, 'the session advanced behind the menu');
  assert.equal(host.updates(), guest.updates());
  assertEqualHashes([host, guest], 330 + 90);
  assert.equal(host.online.getMatch().getState().players[0].pos.x, hostX, 'menu press sent neutral');
  assert.equal(host.online.getMatch().getState().players[1].pos.x, guestX);
  assert.equal(host.online.getStatus().phase, 'playing');
  assert.equal(host.online.handleCommand({ type: 'resume' }), true);
  assert.equal(host.online.handleCommand({ type: 'option', key: 'muted', value: 1 }), false);
  assert.equal(host.online.getStatus().phase, 'playing', 'resume never pauses online play');

  host.ui.showScreen('hud', null);
  host.input.hold('pad:0', 1, 0);
  await table.frames([host, guest], 30);
  assert.notEqual(host.online.getMatch().getState().players[0].pos.x, hostX, 'closing the menu resumes control');
  assertEqualHashes([host, guest], 330 + 120);
  table.closeAll();
  await table.advance(50);
  assert.equal(table.clock.count(), 0);
});

test('30, 60 and 144 Hz frames plus a hitstop renderer still produce equal hashes', async () => {
  const table = createTable({ seed: 41, relayMs: 35 });
  const hitstopRenderer = createFakeRenderer({
    timeScale: () => {
      hitstopRenderer.timeScaleCalls += 1;
      return hitstopRenderer.timeScaleCalls % 2 === 0 ? 0 : 1;
    },
  });
  hitstopRenderer.timeScaleCalls = 0;
  const apps = [
    table.addApp({ devices: ['pad:0'] }),
    table.addApp({ devices: ['pad:1'], renderer: hitstopRenderer }),
    table.addApp({ devices: ['pad:2'] }),
  ];
  await table.serve(apps[0], { wait: 200 });
  const code = apps[0].online.getStatus().roomCode;
  for (let i = 1; i < apps.length; i += 1) await table.serve(apps[i], { room: code, wait: 200 });
  apps[0].online.handleCommand({ type: 'lobby', lobby: { type: 'setBotFill', seat: null, value: false } });
  apps[0].online.handleCommand({ type: 'lobby', lobby: { type: 'setChaos', seat: null, value: 0 } });
  for (const app of apps) await table.ready(app, 300);
  apps[0].online.handleCommand({ type: 'start', config: null });
  await table.advance(200);
  await table.frame(apps);
  assert.equal(apps.every((app) => app.online.getStatus().phase === 'playing'), true);

  const frameTimes = [1000 / 30, 1000 / 60, 1000 / 144];
  await table.runRates(apps, frameTimes, (list) => {
    return list.every((app) => app.updates() >= 430);
  }, 40000);
  assert.ok(Math.min(...apps.map((app) => app.updates())) >= 430);
  assertEqualHashes(apps);
  assert.equal(apps.every((app) => !['desync', 'closed'].includes(app.online.getStatus().phase)), true);
  table.closeAll();
  await table.advance(100);
  assert.equal(table.clock.count(), 0);
});

test('a stall renders the held frame with no events, then play continues', async () => {
  const table = createTable({ seed: 50 });
  const host = table.addApp({ devices: ['pad:0'] });
  const guest = table.addApp({ devices: ['pad:1'] });
  await table.serve(host);
  const code = host.online.getStatus().roomCode;
  await table.serve(guest, { room: code });
  host.online.handleCommand({ type: 'lobby', lobby: { type: 'setBotFill', seat: null, value: false } });
  host.online.handleCommand({ type: 'lobby', lobby: { type: 'setChaos', seat: null, value: 0 } });
  await table.ready(host);
  await table.ready(guest);
  host.online.handleCommand({ type: 'start', config: null });
  await table.advance(150);
  await table.frame([host, guest]);
  await table.play([host, guest], 330);

  for (let i = 0; i < 60; i += 1) {
    await table.frame([host], FRAME_MS);
    if (host.online.getStatus().phase === 'stalled') break;
  }
  assert.equal(host.online.getStatus().phase, 'stalled');
  const rendersBefore = host.renderer.renderFrames.length;
  const modelCallsAtStall = host.ui.state.modelCalls;
  const soundEventsBefore = host.sound.eventCalls;
  const uiEventsBefore = host.ui.state.eventCalls;
  const heldCurr = host.renderer.renderFrames.at(-1).curr;
  for (let i = 0; i < 5; i += 1) await table.frame([host], FRAME_MS);
  assert.ok(host.renderer.renderFrames.length > rendersBefore, 'held frames keep rendering');
  for (const frame of host.renderer.renderFrames.slice(rendersBefore)) {
    assert.deepEqual(frame.events, []);
    assert.equal(frame.curr, heldCurr);
  }
  assert.equal(host.sound.eventCalls, soundEventsBefore, 'no events reach sound during a stall');
  assert.equal(host.ui.state.eventCalls, uiEventsBefore, 'no events reach UI during a stall');
  assert.equal(host.ui.state.modelCalls, modelCallsAtStall, 'stall counters below 15 do not refresh the model');

  await table.frames([host, guest], 80);
  assert.notEqual(host.online.getStatus().phase, 'stalled');
  assert.ok(guest.updates() > 330);
  assertEqualHashes([host, guest], Math.min(host.updates(), guest.updates()));
  table.closeAll();
  await table.advance(50);
  assert.equal(table.clock.count(), 0);
});

test('a guest who disappears is played by the same bot on every remaining peer', async () => {
  const table = createTable({ seed: 51, relayMs: 35 });
  const host = table.addApp({ devices: ['pad:0'] });
  const dropper = table.addApp({ devices: ['pad:1'] });
  const survivor = table.addApp({ devices: ['pad:2'] });
  await table.serve(host, { wait: 200 });
  const code = host.online.getStatus().roomCode;
  await table.serve(dropper, { room: code, wait: 200 });
  await table.serve(survivor, { room: code, wait: 200 });
  host.online.handleCommand({ type: 'lobby', lobby: { type: 'setBotFill', seat: null, value: false } });
  host.online.handleCommand({ type: 'lobby', lobby: { type: 'setChaos', seat: null, value: 0 } });
  for (const app of [host, dropper, survivor]) await table.ready(app, 300);
  host.online.handleCommand({ type: 'start', config: null });
  await table.advance(200);
  await table.frame([host, dropper, survivor]);
  await table.play([host, dropper, survivor], 330);
  const configSeed = host.online.getMatch().getConfig().seed;

  for (const app of [host, dropper, survivor]) {
    assert.equal(app.botsCreated.length, 4, 'four stand bots exist at start on every peer');
    const standSeat1 = app.botsCreated.filter((bot) => bot.playerId === 1).at(-1);
    assert.equal(standSeat1.difficulty, 'normal');
    assert.equal(standSeat1.seed, (configSeed + 1) >>> 0);
  }
  const beforeDrop = structuredClone(host.online.getMatch().getState());

  table.dropPeer(dropper);
  dropper.online.advance(FRAME_MS);
  assert.equal(dropper.online.getStatus().phase, 'closed');
  assert.equal(dropper.online.getStatus().reason, 'lost');
  assert.equal(dropper.online.getMatch(), null);
  assert.equal(dropper.online.isActive(), true, 'the closed session waits for the user to leave');

  await table.play([host, survivor], 700, 3000);
  assert.ok(Math.min(host.updates(), survivor.updates()) >= 700);
  assertEqualHashes([host, survivor], 700);
  assert.equal(host.online.getStatus().phase, 'playing');
  assert.equal(survivor.online.getStatus().phase, 'playing');
  const afterDrop = host.online.getMatch().getState();
  assert.notDeepEqual(afterDrop.players[1].pos, beforeDrop.players[1].pos, 'the bot moved the dropped seat');
  assert.deepEqual(afterDrop.players[1].pos, survivor.online.getMatch().getState().players[1].pos);

  assert.equal(dropper.online.handleCommand({ type: 'online', relay: null, room: null }), true);
  assert.equal(dropper.online.isActive(), false);
  host.online.handleCommand({ type: 'online', relay: null, room: null });
  survivor.online.handleCommand({ type: 'online', relay: null, room: null });
  table.closeAll();
  await table.advance(100);
  assert.equal(table.clock.count(), 0);
});

test('a vanished host gives a clear closed end and the overlay opens the online screen', async () => {
  const table = createTable({ seed: 52, relayMs: 35 });
  const host = table.addApp({ devices: ['pad:0'] });
  const guest = table.addApp({ devices: ['pad:1'], realUi: true });
  await table.serve(host, { wait: 200 });
  const code = host.online.getStatus().roomCode;
  await table.serve(guest, { room: code, wait: 200 });
  host.online.handleCommand({ type: 'lobby', lobby: { type: 'setBotFill', seat: null, value: false } });
  host.online.handleCommand({ type: 'lobby', lobby: { type: 'setChaos', seat: null, value: 0 } });
  await table.ready(host, 300);
  await table.ready(guest, 300);
  host.online.handleCommand({ type: 'start', config: null });
  await table.advance(200);
  await table.frame([host, guest]);
  await table.play([host, guest], 330);
  guest.ui.showScreen('hud');
  assert.equal(guest.ui.getScreen(), 'hud');

  table.dropPeer(host);
  await table.advance(200);
  const rendersBefore = guest.renderer.renderFrames.length;
  assert.equal(guest.online.advance(FRAME_MS), null);
  await table.advance(50);
  assert.equal(guest.online.advance(FRAME_MS), null);
  assert.equal(guest.online.getMatch(), null, 'the match is put away');
  assert.equal(guest.online.getStatus().phase, 'closed');
  assert.equal(guest.online.getStatus().reason, 'host left');
  assert.equal(modelOf(guest).net.phase, 'closed');
  assert.equal(modelOf(guest).net.reason, 'host left');
  assert.equal(guest.renderer.renderFrames.length, rendersBefore, 'no hanging frame');
  assert.equal(guest.ui.getScreen(), 'online', 'the overlay opened the online screen');
  assert.equal(guest.online.isActive(), true);
  assert.equal(guest.online.handleCommand({ type: 'online', relay: null, room: null }), true);
  assert.equal(guest.online.isActive(), false);
  host.online.dispose();
  table.closeAll();
  await table.advance(100);
  assert.equal(table.clock.count(), 0);
});

test('a forced different state on one peer ends in desync on both screens', async () => {
  const table = createTable({ seed: 53 });
  const host = table.addApp({ devices: ['pad:0'], realUi: true });
  const guest = table.addApp({ devices: ['pad:1'], realUi: true });
  await table.serve(host);
  const code = host.online.getStatus().roomCode;
  await table.serve(guest, { room: code });
  host.online.handleCommand({ type: 'lobby', lobby: { type: 'setBotFill', seat: null, value: false } });
  host.online.handleCommand({ type: 'lobby', lobby: { type: 'setChaos', seat: null, value: 0 } });
  await table.ready(host);
  await table.ready(guest);
  host.online.handleCommand({ type: 'start', config: null });
  await table.advance(150);
  await table.frame([host, guest]);
  await table.play([host, guest], 100);
  const inner = guest.innerMatches.at(-1);
  const state = inner.getState();
  state.rng = (state.rng + 0x12345) >>> 0;
  state.players[0].pos.x += 4;

  for (let i = 0; i < 300; i += 1) {
    await table.frame([host, guest]);
    if (modelOf(host).net.phase === 'desync' && modelOf(guest).net.phase === 'desync') break;
  }
  assert.equal(modelOf(host).net.phase, 'desync');
  assert.equal(modelOf(guest).net.phase, 'desync');
  assert.equal(host.online.getStatus().phase, 'desync');
  assert.equal(guest.online.getStatus().phase, 'desync');
  assert.equal(host.ui.getScreen(), 'online');
  assert.equal(guest.ui.getScreen(), 'online');
  assert.equal(host.online.getMatch(), null);
  assert.equal(guest.online.getMatch(), null);
  assert.equal(host.online.advance(FRAME_MS), null);
  assert.equal(guest.online.advance(FRAME_MS), null);
  assert.equal(host.online.isActive(), true);
  assert.equal(guest.online.isActive(), true);
  host.online.handleCommand({ type: 'online', relay: null, room: null });
  guest.online.handleCommand({ type: 'online', relay: null, room: null });
  assert.equal(host.online.isActive(), false);
  assert.equal(guest.online.isActive(), false);
  table.closeAll();
  await table.advance(100);
  assert.equal(table.clock.count(), 0);
});

test('results show once, rematch uses a new seed, and two matches run one after another', async () => {
  const table = createTable({ seed: 60 });
  const host = table.addApp({ devices: ['pad:0'] });
  const guest = table.addApp({ devices: ['pad:1'] });
  await table.serve(host);
  const code = host.online.getStatus().roomCode;
  await table.serve(guest, { room: code });
  host.online.handleCommand({ type: 'lobby', lobby: { type: 'setBotFill', seat: null, value: false } });
  host.online.handleCommand({ type: 'lobby', lobby: { type: 'setChaos', seat: null, value: 0 } });
  host.online.handleCommand({ type: 'lobby', lobby: { type: 'setRounds', seat: null, value: 1 } });
  await table.ready(host);
  await table.ready(guest);
  host.online.handleCommand({ type: 'start', config: null });
  await table.advance(150);
  await table.frame([host, guest]);

  async function playToResults(target = 1, maxFrames = 2500) {
    for (let i = 0; i < maxFrames; i += 1) {
      await table.frame([host, guest]);
      const hostCount = host.ui.state.screens.filter((call) => call.screen === 'results').length;
      const guestCount = guest.ui.state.screens.filter((call) => call.screen === 'results').length;
      if (hostCount >= target && guestCount >= target) return;
    }
    throw new Error('results screen did not appear');
  }
  async function waitLobby(maxFrames = 500) {
    for (let i = 0; i < maxFrames; i += 1) {
      await table.frame([host, guest]);
      if (host.online.getStatus().phase === 'lobby'
        && guest.online.getStatus().phase === 'lobby') return;
    }
    throw new Error('room did not return to lobby');
  }

  host.input.hold('pad:0', -1, 0);
  guest.input.hold('pad:1', 0, 0);
  await playToResults(1);
  const firstHostResults = host.ui.state.screens.filter((call) => call.screen === 'results');
  const firstGuestResults = guest.ui.state.screens.filter((call) => call.screen === 'results');
  assert.equal(firstHostResults.length, 1, 'results showed once on host');
  assert.equal(firstGuestResults.length, 1, 'results showed once on guest');
  assert.deepEqual(firstHostResults[0].data.result, firstGuestResults[0].data.result);
  assert.equal(firstHostResults[0].data.view.phase, 'matchEnd');
  assertEqualHashes([host, guest], Math.min(host.updates(), guest.updates()));
  const oldSeed = host.online.getMatch().getConfig().seed;
  assert.equal(guest.online.getMatch().getConfig().seed, oldSeed);
  const oldHostMatch = host.online.getMatch();
  const oldGuestMatch = guest.online.getMatch();

  await waitLobby();
  assert.equal(host.online.getMatch(), oldHostMatch, 'the old match stays for results until replaced');
  assert.equal(guest.online.getMatch(), oldGuestMatch);
  const hostScreensBeforeRematch = host.ui.state.screens.length;

  assert.equal(host.online.handleCommand({ type: 'restart' }), true);
  await table.advance(150);
  await table.frame([host, guest]);
  assert.notEqual(host.online.getMatch(), oldHostMatch, 'rematch builds a new match');
  assert.notEqual(guest.online.getMatch(), oldGuestMatch);
  const newSeed = host.online.getMatch().getConfig().seed;
  assert.notEqual(newSeed, oldSeed, 'rematch has a new seed');
  assert.equal(guest.online.getMatch().getConfig().seed, newSeed);
  assert.equal(host.ui.state.screen, 'hud');
  assert.equal(guest.ui.state.screen, 'hud');
  assert.ok(host.ui.state.screens.length > hostScreensBeforeRematch);
  assert.ok(host.renderer.loads.length >= 2, 'the rematch loaded its arena again');

  // The second match also ends with results, once, on both peers.
  await playToResults(2);
  assert.equal(host.ui.state.screens.filter((call) => call.screen === 'results').length, 2);
  assert.equal(guest.ui.state.screens.filter((call) => call.screen === 'results').length, 2);
  assertEqualHashes([host, guest], Math.min(host.updates(), guest.updates()));
  await waitLobby();
  table.closeAll();
  await table.advance(50);
  assert.equal(table.clock.count(), 0);
});

test('leaving in the middle: quit leaves the room and the other peer plays on with a bot', async () => {
  const table = createTable({ seed: 61, relayMs: 30 });
  const host = table.addApp({ devices: ['pad:0'] });
  const guest = table.addApp({ devices: ['pad:1'] });
  await table.serve(host, { wait: 150 });
  const code = host.online.getStatus().roomCode;
  await table.serve(guest, { room: code, wait: 150 });
  host.online.handleCommand({ type: 'lobby', lobby: { type: 'setBotFill', seat: null, value: false } });
  host.online.handleCommand({ type: 'lobby', lobby: { type: 'setChaos', seat: null, value: 0 } });
  await table.ready(host, 300);
  await table.ready(guest, 300);
  host.online.handleCommand({ type: 'start', config: null });
  await table.advance(150);
  await table.frame([host, guest]);
  await table.play([host, guest], 330);
  const hostMatch = host.online.getMatch();

  assert.equal(guest.online.handleCommand({ type: 'quit' }), true);
  assert.equal(guest.online.isActive(), false);
  assert.equal(guest.online.getStatus().phase, 'closed');
  assert.equal(guest.online.getStatus().reason, 'left');
  assert.equal(guest.online.getMatch(), null);
  await table.advance(100);
  await table.play([host], 600, 2500);
  assert.equal(host.online.isActive(), true);
  assert.equal(host.online.getStatus().phase, 'playing');
  assert.equal(host.online.getMatch(), hostMatch, 'the host keeps its match');
  assert.ok(host.updates() >= 600);

  assert.equal(host.online.handleCommand({ type: 'quit' }), true);
  assert.equal(host.online.isActive(), false);
  assert.equal(host.online.getStatus().phase, 'closed');
  assert.equal(host.online.getStatus().reason, 'left');
  assert.equal(host.online.getMatch(), null);
  table.closeAll();
  await table.advance(100);
  assert.equal(table.clock.count(), 0);
});

test('a refused join gives the final closed status and stays active until the user leaves', async () => {
  const table = createTable({ seed: 62 });
  const guest = table.addApp({ devices: ['pad:0'], realUi: true });
  await table.serve(guest, { room: 'BCDFG' });
  guest.online.advance(FRAME_MS);
  assert.equal(guest.online.getStatus().phase, 'closed');
  assert.equal(guest.online.getStatus().reason, 'no room');
  assert.equal(modelOf(guest).net.phase, 'closed');
  assert.equal(modelOf(guest).net.reason, 'no room');
  assert.equal(guest.ui.getScreen(), 'online');
  assert.equal(guest.online.isActive(), true);
  assert.equal(guest.online.getMatch(), null);
  assert.equal(guest.online.advance(FRAME_MS), null);
  assert.equal(guest.online.handleCommand({ type: 'online', relay: null, room: null }), true);
  assert.equal(guest.online.isActive(), false);
  table.closeAll();
  await table.advance(50);
  assert.equal(table.clock.count(), 0);
});

test('dispose in every phase leaves no timer, socket, match or transport', async () => {
  for (const moment of ['before connect', 'connecting', 'lobby', 'match', 'results', 'desync', 'closed']) {
    const table = createTable({ seed: 70 + moment.length });
    let apps = [];
    const host = table.addApp({ devices: ['pad:0'] });
    const guest = table.addApp({ devices: ['pad:1'] });
    if (moment === 'before connect') {
      apps = [host, guest];
    } else if (moment === 'connecting') {
      host.online.handleCommand({ type: 'online', relay: 'relay.test', room: null });
      apps = [host, guest];
    } else if (moment === 'lobby') {
      await table.serve(host, { wait: 150 });
      const code = host.online.getStatus().roomCode;
      await table.serve(guest, { room: code, wait: 150 });
      await table.frame([host, guest]);
      apps = [host, guest];
    } else if (moment === 'closed') {
      await table.serve(host, { wait: 150 });
      const code = host.online.getStatus().roomCode;
      await table.serve(guest, { room: code, wait: 150 });
      host.online.handleCommand({ type: 'online', relay: null, room: null });
      await table.advance(100);
      await table.frame([host, guest]);
      apps = [host, guest];
    } else {
      await table.serve(host, { wait: 150 });
      const code = host.online.getStatus().roomCode;
      await table.serve(guest, { room: code, wait: 150 });
      host.online.handleCommand({ type: 'lobby', lobby: { type: 'setBotFill', seat: null, value: false } });
      host.online.handleCommand({ type: 'lobby', lobby: { type: 'setChaos', seat: null, value: 0 } });
      host.online.handleCommand({ type: 'lobby', lobby: { type: 'setRounds', seat: null, value: 1 } });
      await table.ready(host, 300);
      await table.ready(guest, 300);
      host.online.handleCommand({ type: 'start', config: null });
      await table.advance(150);
      await table.frame([host, guest]);
      if (moment === 'match') {
        await table.play([host, guest], 330);
      } else if (moment === 'results') {
        host.input.hold('pad:0', -1, 0);
        for (let i = 0; i < 2500; i += 1) {
          await table.frame([host, guest]);
          if (host.ui.state.screens.some((call) => call.screen === 'results')) break;
        }
        assert.ok(host.ui.state.screens.some((call) => call.screen === 'results'));
      } else if (moment === 'desync') {
        await table.play([host, guest], 100);
        const state = guest.innerMatches.at(-1).getState();
        state.rng = (state.rng + 0x12345) >>> 0;
        state.players[0].pos.x += 4;
        for (let i = 0; i < 300; i += 1) {
          await table.frame([host, guest]);
          if (host.online.getStatus().phase === 'desync' && guest.online.getStatus().phase === 'desync') break;
        }
        assert.equal(host.online.getStatus().phase, 'desync');
      }
      apps = [host, guest];
    }

    for (const app of apps) app.online.dispose();
    for (const app of apps) {
      assert.equal(app.online.isActive(), false, `${moment}: inactive after dispose`);
      assert.equal(app.online.getMatch(), null, `${moment}: match gone`);
      assert.equal(app.online.advance(FRAME_MS), null, `${moment}: advance is safe`);
      assert.equal(app.online.handleCommand({ type: 'start' }), false, `${moment}: command is ignored`);
    }
    for (const sock of table.sockets) assert.equal(sock.readyState, 3, `${moment}: socket closed`);
    assert.equal(table.world.open().length, 0, `${moment}: no direct connection open`);
    assert.doesNotThrow(() => table.advance(100));
    await table.advance(100);
    assert.equal(table.clock.count(), 0, `${moment}: no timers remain`);
    for (const sock of table.sockets) assert.equal(sock.readyState, 3, `${moment}: socket stays closed`);
  }
});

test('a new start while a guest is still on results replaces the old match cleanly', async () => {
  const table = createTable({ seed: 80 });
  const host = table.addApp({ devices: ['pad:0'] });
  const guest = table.addApp({ devices: ['pad:1'] });
  await table.serve(host);
  const code = host.online.getStatus().roomCode;
  await table.serve(guest, { room: code });
  host.online.handleCommand({ type: 'lobby', lobby: { type: 'setBotFill', seat: null, value: false } });
  host.online.handleCommand({ type: 'lobby', lobby: { type: 'setChaos', seat: null, value: 0 } });
  host.online.handleCommand({ type: 'lobby', lobby: { type: 'setRounds', seat: null, value: 1 } });
  await table.ready(host);
  await table.ready(guest);
  host.online.handleCommand({ type: 'start', config: null });
  await table.advance(150);
  await table.frame([host, guest]);
  host.input.hold('pad:0', -1, 0);
  for (let i = 0; i < 2500; i += 1) {
    await table.frame([host, guest]);
    if (host.ui.state.screens.some((call) => call.screen === 'results')
      && guest.ui.state.screens.some((call) => call.screen === 'results')) break;
  }
  const oldHostMatch = host.online.getMatch();
  const oldGuestMatch = guest.online.getMatch();
  const oldSeed = oldHostMatch.getConfig().seed;
  const oldGuestInner = guest.innerMatches.at(-1);

  // Only the host advances through the end-of-match grace and starts again.
  for (let i = 0; i < 200 && host.online.getStatus().phase !== 'lobby'; i += 1) {
    await table.frame([host]);
  }
  assert.equal(host.online.getStatus().phase, 'lobby');
  assert.notEqual(guest.online.getStatus().phase, 'lobby');
  assert.equal(host.online.handleCommand({ type: 'restart' }), true);
  await table.advance(150);
  assert.notEqual(guest.online.getMatch(), oldGuestMatch, 'the guest switched to the new match');
  assert.notEqual(host.online.getMatch(), oldHostMatch);
  assert.equal(oldGuestInner.disposed, true, 'the guest old match was disposed');
  const newSeed = host.online.getMatch().getConfig().seed;
  assert.notEqual(newSeed, oldSeed);
  assert.equal(guest.online.getMatch().getConfig().seed, newSeed);
  assert.equal(host.ui.state.screen, 'hud');
  assert.equal(guest.ui.state.screen, 'hud');
  await table.play([host, guest], 150);
  assertEqualHashes([host, guest], 150);
  table.closeAll();
  await table.advance(50);
  assert.equal(table.clock.count(), 0);
});

test('two rounds with a breaking arena load the whole second-round arena on every peer', async () => {
  const table = createTable({ seed: 81 });
  const arenaIds = [];
  const makeFactory = () => {
    const full = structuredClone(getArena('mossgear'));
    const broken = {
      ...structuredClone(full),
      solids: full.solids.slice(0, Math.max(0, Math.floor(full.solids.length / 2))),
    };
    arenaIds.push({ full: full.solids.length, broken: broken.solids.length });
    return function arenaBreakMatch(config, deps) {
      const inner = createMatch(config, deps);
      return {
        update: (inputs) => inner.update(inputs),
        snapshot: () => inner.snapshot(),
        getState: () => inner.getState(),
        getView: () => inner.getView(),
        getResult: () => inner.getResult(),
        getArena: () => (inner.getView().round >= 2 ? full : broken),
        dispose: () => inner.dispose(),
      };
    };
  };
  const shortConfig = (lobby, seed) => {
    const base = toMatchConfig(lobby, seed);
    return {
      ...base,
      roundsToWin: 2,
      rules: {
        ...base.rules,
        roundTicks: 20,
        suddenDeath: false,
        chaos: 0,
        mutators: [],
        preset: 'none',
      },
    };
  };
  const host = table.addApp({
    devices: ['pad:0'],
    factoryOverrides: { createMatch: makeFactory() },
    onlineOptions: { toMatchConfig: shortConfig },
  });
  const guest = table.addApp({
    devices: ['pad:1'],
    factoryOverrides: { createMatch: makeFactory() },
  });
  await table.serve(host);
  const code = host.online.getStatus().roomCode;
  await table.serve(guest, { room: code });
  host.online.handleCommand({ type: 'lobby', lobby: { type: 'setBotFill', seat: null, value: false } });
  await table.ready(host);
  await table.ready(guest);
  host.online.handleCommand({ type: 'start', config: null });
  await table.advance(150);
  await table.frame([host, guest]);
  assert.equal(host.online.getMatch().getView().round, 1);
  assert.equal(host.renderer.loads.at(-1).solids.length, arenaIds[0].broken);
  assert.equal(guest.renderer.loads.at(-1).solids.length, arenaIds[0].broken);

  for (let i = 0; i < 1200; i += 1) {
    await table.frame([host, guest]);
    if (host.online.getMatch().getView().round >= 2
      && guest.online.getMatch().getView().round >= 2
      && host.online.getMatch().getView().phase === 'playing'
      && guest.online.getMatch().getView().phase === 'playing') break;
  }
  for (const app of [host, guest]) {
    const match = app.online.getMatch();
    assert.ok(match.getView().round >= 2, 'round two started');
    const arenaNow = match.getArena();
    assert.equal(arenaNow.solids.length, arenaIds[0].full, 'the whole arena is back');
    assert.equal(app.renderer.loads.at(-1), arenaNow, 'the new arena was loaded last');
    assert.equal(app.renderer.loads.at(-1).solids.length, arenaIds[0].full);
    const newestBots = app.botsCreated.slice(-4);
    assert.equal(newestBots.every((bot) => bot.arena === arenaNow), true, 'new bots use the current round arena');
  }
  assertEqualHashes([host, guest], Math.min(host.updates(), guest.updates()));
  table.closeAll();
  await table.advance(50);
  assert.equal(table.clock.count(), 0);
});
