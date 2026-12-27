import test from 'node:test';
import assert from 'node:assert/strict';

import { createUI } from '../../../src/ui/index.js';
import { el } from '../../../src/ui/dom.js';
import { createOnlineOverlay } from '../../../src/ui/online/overlay.js';
import { createOnlineScreen } from '../../../src/ui/online/index.js';
import { createFakeDom } from '../helpers/fake-dom.js';
import {
  makeLobby, makeState, makeView, screenRoot, visibleText,
} from '../helpers/fixtures.js';

function netFixture(over = {}) {
  return {
    phase: 'lobby', delayTicks: 3, rttMs: 85, stalledTicks: 0, waitingFor: [],
    roomCode: 'BCDFG', peer: 0, ...over,
  };
}

function lobbyFixture() {
  return makeLobby({
    0: { kind: 'human', charId: 'tuggs', deviceId: 'peer:0:0', ready: true },
    1: { kind: 'human', charId: 'pipla', deviceId: 'peer:1:1', ready: true },
    2: { kind: 'human', charId: 'mox', deviceId: 'peer:1:2', ready: true },
  }, { roomCode: 'BCDFG' });
}

function makeDirectOverlay() {
  const { document: doc, root } = createFakeDom();
  const model = { net: null, lobby: null };
  const goCalls = [];
  let overlay = null;
  const ctx = {
    el: (tag, className, text) => el(doc, tag, className, text),
    getModel: () => model,
    go: (screen) => {
      goCalls.push(screen);
      // A real go() refreshes overlays again; simulate that reentrant refresh.
      if (overlay && typeof overlay.refresh === 'function') overlay.refresh(model);
    },
    back() {},
    emit() {},
  };
  overlay = createOnlineOverlay(ctx);
  root.appendChild(overlay.root);
  return { doc, root, model, goCalls, overlay };
}

function openUi() {
  const { document: doc, root } = createFakeDom();
  const commands = [];
  const ui = createUI({ root, onCommand: (c) => commands.push(c) });
  const overlayRoot = root.querySelector('.ui-online-overlay');
  return { doc, root, ui, commands, overlayRoot };
}

test('stalled overlay appears at 60 ticks and not at 59, with two missing players', () => {
  const { doc, ui, overlayRoot } = openUi();
  const lobby = lobbyFixture();
  const stalled59 = netFixture({
    phase: 'stalled', stalledTicks: 59, waitingFor: [1, 2],
  });
  ui.setModel({ net: stalled59, lobby });
  assert.equal(overlayRoot.hidden, true);
  const created = doc.createdCount;
  const writes = doc.writes;

  ui.setModel({ net: { ...stalled59, stalledTicks: 60 } });
  assert.equal(overlayRoot.hidden, false);
  assert.equal(doc.createdCount, created, 'no nodes are made for the stalled overlay');
  assert.ok(doc.writes > writes);
  const waiting = overlayRoot.querySelector('.ui-online-overlay__waiting');
  const countdown = overlayRoot.querySelector('.ui-online-overlay__countdown');
  assert.equal(waiting.textContent, 'Waiting for P2 Pipla and P3 Mox');
  assert.equal(countdown.textContent, 'A bot takes over in 9 s');
  assert.equal(visibleText(overlayRoot).includes('Waiting for P2 Pipla and P3 Mox'), true);
  assert.equal(overlayRoot.querySelector('.ui-online-overlay__room').hidden, true);

  ui.setModel({ net: netFixture({ phase: 'stalled', stalledTicks: 600, waitingFor: [1, 2] }) });
  assert.equal(countdown.textContent, 'A bot takes over in 0 s');
  ui.setModel({ net: netFixture({ phase: 'stalled', stalledTicks: 900, waitingFor: [1, 2] }) });
  assert.equal(countdown.textContent, 'A bot takes over in 0 s');

  // Shorter stalls and other phases stay hidden.
  for (const net of [
    netFixture({ phase: 'stalled', stalledTicks: 10, waitingFor: [1] }),
    netFixture({ phase: 'playing', stalledTicks: 500, waitingFor: [1] }),
    null,
  ]) {
    ui.setModel({ net });
    assert.equal(overlayRoot.hidden, true);
  }
  ui.dispose();
});

test('stalled overlay survives a missing lobby and never prints undefined', () => {
  const { ui, overlayRoot } = openUi();
  ui.setModel({
    net: netFixture({ phase: 'stalled', stalledTicks: 60, waitingFor: [1, 2] }),
    lobby: null,
  });
  assert.equal(overlayRoot.hidden, false);
  const text = visibleText(overlayRoot);
  assert.equal(text.includes('undefined'), false);
  assert.ok(text.includes('Waiting for P2'));
  ui.dispose();
});

test('lobby line sits at the bottom over other screens but not while the online screen is open', () => {
  const { ui, overlayRoot } = openUi();
  const lobby = lobbyFixture();
  const net = netFixture({ phase: 'lobby', roomCode: 'BCDFG', rttMs: 85 });
  ui.showScreen('modeSelect');
  ui.setModel({ net, lobby });
  assert.equal(overlayRoot.hidden, false);
  const roomLine = overlayRoot.querySelector('.ui-online-overlay__room');
  assert.equal(roomLine.hidden, false);
  assert.equal(roomLine.textContent, 'Room BCDFG, Good, 85 ms');
  assert.equal(overlayRoot.querySelector('.ui-online-overlay__stall').hidden, true);

  ui.showScreen('online');
  assert.equal(overlayRoot.hidden, true);
  assert.equal(roomLine.hidden, true);

  ui.showScreen('title');
  assert.equal(overlayRoot.hidden, false);
  assert.equal(roomLine.hidden, false);
  assert.equal(roomLine.textContent, 'Room BCDFG, Good, 85 ms');

  // A closed or playing phase has no lobby line.
  ui.setModel({ net: netFixture({ phase: 'playing' }) });
  assert.equal(overlayRoot.hidden, true);
  ui.dispose();
});

test('the overlay never takes input: pause still opens over a stalled running match', () => {
  const { ui, overlayRoot } = openUi();
  ui.showScreen('hud');
  ui.setModel({
    net: netFixture({ phase: 'stalled', stalledTicks: 120, waitingFor: [1] }),
    lobby: lobbyFixture(),
  });
  assert.equal(overlayRoot.hidden, false);
  assert.equal(overlayRoot.querySelectorAll('button, input').length, 0);
  ui.handleIntents(['pause']);
  assert.equal(ui.getScreen(), 'pause');
  ui.dispose();
});

test('desync calls go(online) exactly once even when go refreshes overlays again', () => {
  const direct = makeDirectOverlay();
  direct.model.net = netFixture({ phase: 'playing' });
  direct.overlay.refresh(direct.model);
  assert.deepEqual(direct.goCalls, []);

  direct.model.net = netFixture({ phase: 'desync' });
  direct.overlay.refresh(direct.model);
  assert.deepEqual(direct.goCalls, ['online']);
  direct.overlay.refresh(direct.model);
  assert.deepEqual(direct.goCalls, ['online']);
  direct.overlay.refresh(direct.model);
  assert.deepEqual(direct.goCalls, ['online']);
});

test('closed redirects once for every reason except left, including a missing reason', () => {
  for (const reason of ['full', 'no room', 'host left', undefined]) {
    const direct = makeDirectOverlay();
    direct.model.net = netFixture({ phase: 'lobby' });
    direct.overlay.refresh(direct.model);
    assert.deepEqual(direct.goCalls, []);
    const closed = netFixture({ phase: 'closed' });
    if (reason !== undefined) closed.reason = reason;
    direct.model.net = closed;
    direct.overlay.refresh(direct.model);
    assert.deepEqual(direct.goCalls, ['online'], `closed reason ${reason}`);
    direct.overlay.refresh(direct.model);
    assert.deepEqual(direct.goCalls, ['online']);
  }
  const left = makeDirectOverlay();
  left.model.net = netFixture({ phase: 'lobby' });
  left.overlay.refresh(left.model);
  left.model.net = netFixture({ phase: 'closed', reason: 'left' });
  left.overlay.refresh(left.model);
  assert.deepEqual(left.goCalls, []);
  assert.equal(left.overlay.root.hidden, true);
});

test('desync during a match opens the online screen showing the desync text', () => {
  const { ui, root } = openUi();
  ui.showScreen('online');
  ui.setModel({ net: netFixture({ phase: 'playing' }), lobby: lobbyFixture() });
  ui.showScreen('hud');
  assert.equal(ui.getScreen(), 'hud');
  ui.setModel({ net: netFixture({ phase: 'desync' }) });
  assert.equal(ui.getScreen(), 'online');
  const onlineRoot = screenRoot(root, 'ui-online');
  assert.equal(onlineRoot.hidden, false);
  assert.ok(visibleText(onlineRoot).includes(
    'The computers no longer agree on the match. It cannot go on.',
  ));
  ui.dispose();
});

test('600 overlay updates add no nodes and write nothing when nothing changed', () => {
  const direct = makeDirectOverlay();
  const lobby = lobbyFixture();
  direct.model.lobby = lobby;
  direct.model.net = netFixture({ phase: 'stalled', stalledTicks: 120, waitingFor: [1] });
  direct.overlay.refresh(direct.model);
  assert.equal(direct.overlay.root.hidden, false);
  const created = direct.doc.createdCount;
  const writes = direct.doc.writes;
  const state = makeState();
  const view = makeView();
  for (let i = 0; i < 600; i += 1) {
    direct.overlay.update(state, view);
    direct.overlay.handleEvents([]);
    direct.overlay.refresh(direct.model);
  }
  assert.equal(direct.doc.createdCount, created);
  assert.equal(direct.doc.writes, writes);

  // The same holds for the small lobby line.
  direct.model.net = netFixture({ phase: 'lobby', roomCode: 'BCDFG', rttMs: 85 });
  direct.overlay.refresh(direct.model);
  const lobbyCreated = direct.doc.createdCount;
  const lobbyWrites = direct.doc.writes;
  for (let i = 0; i < 600; i += 1) {
    direct.overlay.update(state, view);
    direct.overlay.refresh(direct.model);
  }
  assert.equal(direct.doc.createdCount, lobbyCreated);
  assert.equal(direct.doc.writes, lobbyWrites);
});

test('both factories share the open flag through the same ctx', () => {
  const { document: doc, root } = createFakeDom();
  const model = { net: null, lobby: lobbyFixture() };
  const commands = [];
  let onlineRoot = null;
  const ctx = {
    el: (tag, className, text) => el(doc, tag, className, text),
    getModel: () => model,
    go() {},
    back() {},
    emit: (c) => commands.push(c),
  };
  const screen = createOnlineScreen(ctx);
  const overlay = createOnlineOverlay(ctx);
  onlineRoot = screen.root;
  root.append(screen.root, overlay.root);
  overlay.refresh(model);
  model.net = netFixture({ phase: 'lobby' });
  overlay.refresh(model);
  assert.equal(overlay.root.hidden, false);
  screen.enter();
  screen.refresh(model);
  overlay.refresh(model);
  assert.equal(overlay.root.hidden, true);
  screen.leave();
  overlay.refresh(model);
  assert.equal(overlay.root.hidden, false);
  assert.ok(onlineRoot.querySelector('.ui-online__room-code'));
  assert.equal(commands.length, 0);
});
