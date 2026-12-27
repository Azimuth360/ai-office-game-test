// OPUS PACK (O1F). What players do around an online match: restart, results, quit, menus, lost messages.
// Real room, lockstep, match and sim over the fake relay of o1-helpers.js.
import test from 'node:test';
import assert from 'node:assert/strict';

import { createMatch } from '../../src/modes/index.js';
import { assertEqualHashes, createFakeRenderer, createTable, FRAME_MS, modelOf } from './o1-helpers.js';

const send = (app, type, value) => app.online.handleCommand({ type: 'lobby', lobby: { type, seat: null, value } });
const screens = (app) => (app.realUi ? app.screenCalls : app.ui.state.screens).map((call) => call.screen);

/** Opens a room for all apps and starts the match. `rules` are lobby actions of the host. */
async function startRoom(table, apps, rules = {}) {
  await table.serve(apps[0], { wait: 300 });
  const room = apps[0].online.getStatus().roomCode;
  for (const app of apps.slice(1)) await table.serve(app, { room, wait: 300 });
  for (const [type, value] of Object.entries({ setBotFill: false, setChaos: 0, setRounds: 1, ...rules })) {
    send(apps[0], type, value);
  }
  for (const app of apps) await table.ready(app, 400);
  apps[0].online.handleCommand({ type: 'start', config: null });
  await table.advance(250);
  await table.frame(apps);
  assert.ok(apps.every((app) => app.online.getMatch() !== null), 'everybody plays');
}

/** All but one player walk off the edge, until everybody sees the results. */
async function playToResults(table, apps, count = 1) {
  apps.slice(0, -1).forEach((app, i) => app.input.hold(app.devices[0], i === 0 ? -1 : 1, 0));
  const seen = (app) => screens(app).filter((screen) => screen === 'results').length >= count;
  for (let i = 0; i < 3000 && !apps.every(seen); i += 1) await table.frame(apps);
  assert.ok(apps.every(seen), 'everybody sees the results');
}

async function close(table) {
  table.closeAll();
  await table.advance(500); // longer than any message is on its way
  assert.equal(table.clock.count(), 0);
}

/** Chooses one entry of the open menu with a gamepad, as a player does. */
async function choose(table, app, apps, downs) {
  for (let i = 0; i < downs; i += 1) {
    app.input.intent(app.devices[0], 'down');
    await table.frame(apps);
  }
  app.input.confirm(app.devices[0]);
  await table.frame(apps);
}

test('a guest who picks Restart in the pause menu stays in the running match', async () => {
  const table = createTable({ seed: 101 });
  const apps = [table.addApp({ realUi: true }), table.addApp({ realUi: true })];
  await startRoom(table, apps);
  await table.play(apps, 300);
  const guest = apps[1];
  const match = guest.online.getMatch();

  guest.ui.showScreen('pause');
  await choose(table, guest, apps, 1);
  assert.equal(guest.fixture.commands.at(-1).type, 'restart');
  assert.equal(guest.ui.getScreen(), 'hud');
  assert.equal(guest.online.getMatch(), match);
  await table.play(apps, 700);
  assert.equal(apps[0].online.getStatus().phase, 'playing');
  assertEqualHashes(apps, 700);
  await close(table);
});

test('the host picks Restart in the pause menu: everybody gets a new match', async () => {
  const table = createTable({ seed: 102 });
  const apps = [table.addApp({ realUi: true }), table.addApp({ realUi: true })];
  await startRoom(table, apps);
  await table.play(apps, 300);
  const old = apps.map((app) => app.online.getMatch());
  apps[0].ui.showScreen('pause');
  await choose(table, apps[0], apps, 1);
  await table.frames(apps, 30);
  apps.forEach((app, i) => assert.notEqual(app.online.getMatch(), old[i]));
  await table.play(apps, 200);
  assertEqualHashes(apps, 200);
  await close(table);
});

test('Rematch by a guest waits in the lobby of the room for the host', async () => {
  const table = createTable({ seed: 103 });
  const apps = [table.addApp({ realUi: true }), table.addApp({ realUi: true })];
  await startRoom(table, apps);
  await playToResults(table, apps);
  const guest = apps[1];
  await choose(table, guest, apps, 0);
  assert.equal(guest.fixture.commands.at(-1).type, 'restart');
  await table.frames(apps, 60);
  assert.equal(guest.ui.getScreen(), 'lobby');
  assert.equal(guest.online.getMatch(), null);
  assert.equal(guest.online.getStatus().phase, 'lobby');
  assert.equal(apps[0].ui.getScreen(), 'results', 'the host still reads the results');

  await choose(table, apps[0], apps, 0);
  await table.frames(apps, 30);
  assert.ok(apps.every((app) => app.ui.getScreen() === 'hud' && app.online.getMatch() !== null));
  await table.play(apps, 200);
  assertEqualHashes(apps, 200);
  await close(table);
});

test('from the results, Lobby stays in the room and Title leaves it', async () => {
  const table = createTable({ seed: 104 });
  const apps = [table.addApp({ realUi: true }), table.addApp({ realUi: true }), table.addApp({ realUi: true })];
  await startRoom(table, apps);
  await playToResults(table, apps);
  // At once: the others may still need the last frames of these two.
  await choose(table, apps[1], apps, 1);
  await choose(table, apps[2], apps, 2);
  await table.frames(apps, 60);

  assert.equal(apps[1].ui.getScreen(), 'lobby');
  assert.equal(apps[1].online.isActive(), true);
  assert.equal(apps[1].online.getMatch(), null);
  assert.equal(modelOf(apps[1]).net.phase, 'lobby');

  assert.equal(apps[2].ui.getScreen(), 'title');
  assert.equal(apps[2].online.isActive(), false);
  assert.equal(modelOf(apps[2]).net.reason, 'left');

  assert.deepEqual(apps[0].online.getStatus().phase, 'lobby');
  assert.deepEqual(modelOf(apps[0]).lobby.seats.map((seat) => seat.kind === 'human'), [true, true, false, false]);
  await close(table);
});

test('events of a frame that runs ticks and then waits still reach picture, sound and UI, once', async () => {
  const table = createTable({ seed: 105, relayMs: 60, jitterMs: 90 });
  const made = [];
  const createLogged = (config, deps) => {
    const match = createMatch(config, deps);
    const log = [];
    made.push(log);
    const update = match.update.bind(match);
    match.update = (inputs) => { const events = update(inputs); log.push(...events); return events; };
    return match;
  };
  const apps = [0, 1].map(() => table.addApp({ rtc: false, factoryOverrides: { createMatch: createLogged } }));
  await startRoom(table, apps, { setBotFill: true }); // bots make many events
  let mixed = 0; // events of frames of the first app that ran a tick and ended waiting
  for (let i = 0; i < 600; i += 1) {
    apps[0].input.hold('pad:0', i % 40 < 20 ? 1 : -1, 0);
    if (i % 25 === 0) for (const app of apps) app.input.tapBomb(app.devices[0]);
    const before = made[0].length;
    // The other computer hangs for a moment again and again, so the first one runs out of its frames.
    await table.frame(i % 30 < 20 + (i % 4) ? apps : [apps[0]], 1000 / 30);
    if (apps[0].online.getStatus().phase === 'stalled') mixed += made[0].length - before;
    if (apps.some((app) => screens(app).includes('results'))) break;
  }
  assert.ok(mixed > 0, `the pauses hit frames with events: ${mixed}`);
  apps.forEach((app, i) => {
    assert.ok(made[i].length > 100);
    assert.deepEqual(app.ui.state.events, made[i]);
    assert.deepEqual(app.sound.events, made[i]);
    assert.deepEqual(app.renderer.renderFrames.flatMap((frame) => frame.events), made[i]);
  });
  await close(table);
});

test('the winner hears victory and the loser defeat', async () => {
  const table = createTable({ seed: 106 });
  const apps = [table.addApp(), table.addApp()];
  await startRoom(table, apps);
  await playToResults(table, apps);
  const winnerId = apps[0].ui.state.screens.at(-1).data.view.matchWinnerId;
  assert.ok(winnerId === 0 || winnerId === 1, `a clear winner: ${winnerId}`);
  apps.forEach((app, seat) => assert.equal(app.sound.music.at(-1), seat === winnerId ? 'victory' : 'defeat'));
  await close(table);
});

test('the press that closes the pause menu places no bomb', async () => {
  const table = createTable({ seed: 107 });
  const apps = [table.addApp({ realUi: true }), table.addApp({ realUi: true })];
  await startRoom(table, apps);
  await table.play(apps, 330);
  const bombs = () => apps[1].online.getMatch().getState().bombs.filter((bomb) => bomb.active !== false).length;
  apps[0].ui.showScreen('pause');
  await table.frames(apps, 5);
  assert.equal(bombs(), 0);
  apps[0].input.confirm('pad:0', { pressBomb: true });
  await table.frames(apps, 30);
  assert.equal(apps[0].ui.getScreen(), 'hud');
  assert.equal(bombs(), 0);
  apps[0].input.tapBomb('pad:0');
  await table.frames(apps, 30);
  assert.equal(bombs(), 1, 'the next press counts');
  await close(table);
});

/** One match in which the direct link loses everything from the host for a while. Returns the facts of its end. */
async function playWithLoss(loseFrom, loseMs) {
  const table = createTable({ seed: 108 });
  const apps = [table.addApp(), table.addApp()];
  await startRoom(table, apps);
  apps[0].input.hold('pad:0', -1, 0);
  let lostSince = null;
  table.world.net.lose = (from) => {
    if (from !== 0 || apps[0].updates() < loseFrom) return false;
    lostSince ??= table.clock.now();
    return table.clock.now() - lostSince < loseMs;
  };
  let resultUpdates = null;
  for (let i = 0; i < 3000 && resultUpdates === null; i += 1) {
    await table.frame(apps);
    if (screens(apps[0]).includes('results')) resultUpdates = apps[0].updates();
  }
  const { delayTicks } = apps[0].online.getStatus();
  await table.frames(apps, 480);
  const ends = apps.map((app) => ({
    phase: app.online.getStatus().phase, reason: app.online.getStatus().reason,
    result: app.ui.state.screens.find((call) => call.screen === 'results')?.data.result,
  }));
  await close(table);
  return { resultUpdates, delayTicks, ends, lost: lostSince !== null };
}

test('a direct link that loses messages around the last tick keeps nobody out of the results', async () => {
  const { resultUpdates, delayTicks, ends: [{ result }] } = await playWithLoss(Infinity, 0);
  assert.ok(result && delayTicks > 0);
  for (const loseFrom of [resultUpdates - delayTicks - 2, resultUpdates - 1, resultUpdates + 1]) {
    for (const loseMs of [400, 60000]) {
      const label = `lost from update ${loseFrom} for ${loseMs} ms`;
      const { ends, lost } = await playWithLoss(loseFrom, loseMs);
      assert.ok(lost, label);
      // A link that never comes back before the result is a real disconnect, which has its own tests.
      if (loseMs > 400 && loseFrom < resultUpdates) continue;
      for (const end of ends) assert.deepEqual(end, { phase: 'lobby', reason: null, result }, label);
    }
  }
});

test('the room opens for the device that the player holds', async () => {
  const table = createTable({ seed: 109 });
  const host = table.addApp({ devices: ['kb:0', 'pad:0'] });
  // The couch game polls the devices while no room is open. It hands the intents on.
  host.online.observeIntents([{ deviceId: 'pad:0', intent: 'confirm' }]);
  assert.equal(host.online.isActive(), false);
  await table.serve(host);
  assert.equal(modelOf(host).lobby.seats[0].deviceId, 'pad:0');
  await close(table);
});

test('the final status arrives also when the model already changed in the same frame', async () => {
  const table = createTable({ seed: 110 });
  const host = table.addApp();
  const guest = table.addApp();
  await table.serve(host);
  host.ui.state.commandHandler = () => host.online.handleCommand({ type: 'online', relay: null, room: null });
  guest.online.handleCommand({ type: 'online', relay: 'relay.test', room: host.online.getStatus().roomCode });
  await table.advance(150); // the new guest changes the lobby
  host.input.intent('pad:0', 'back');
  host.online.advance(FRAME_MS);
  assert.equal(host.online.isActive(), false); // the app does not call advance again
  assert.equal(modelOf(host).net.phase, 'closed');
  assert.equal(modelOf(host).net.reason, 'left');
  await close(table);
});

test('a broken renderer is an error that the page can show, not a silent frozen picture', async () => {
  const table = createTable({ seed: 111 });
  const renderer = createFakeRenderer();
  const apps = [table.addApp({ renderer }), table.addApp()];
  await startRoom(table, apps);
  renderer.render = () => { throw new Error('context lost'); };
  assert.throws(() => apps[0].online.advance(FRAME_MS), /context lost/);
  await close(table);
});

test('chaos and bots: three peers with busy sticks stay equal for two rounds', async () => {
  const table = createTable({ seed: 112, relayMs: 50, jitterMs: 30 });
  const apps = [table.addApp(), table.addApp(), table.addApp({ rtc: false })];
  await startRoom(table, apps, { setBotFill: true, setChaos: 3, setRounds: 2 });
  assert.equal(apps[1].online.getMatch().getConfig().rules.chaos, 3);
  const seen = new Set();
  for (let i = 0; i < 2400; i += 1) {
    apps.forEach((app, seat) => {
      const turn = Math.floor(i / (17 + 6 * seat)) + seat;
      app.input.hold(app.devices[0], [1, 0, -1, 0][turn % 4], [0, 1, 0, -1][turn % 4]);
      if (i % (70 + 20 * seat) === 0) app.input.tapBomb(app.devices[0]);
    });
    await table.frame(apps);
    for (const event of apps[0].ui.state.events.splice(0)) if (event.type.startsWith('mutator')) seen.add(event.type);
    if (apps.every((app) => screens(app).includes('results'))) break;
  }
  assert.ok(seen.size > 0, 'mutators ran');
  assertEqualHashes(apps);
  assert.ok(apps.every((app) => app.online.getStatus().phase !== 'desync'));
  await close(table);
});
