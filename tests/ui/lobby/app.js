// Test harness that wires createUI to the real lobby reducer, like the app does.
import { createUI } from '../../../src/ui/index.js';
import { reduceLobby, canStart, toMatchConfig } from '../../../src/modes/lobby.js';
import { createLobbyState, createProfile } from '../../../src/contracts/types.js';
import { createFakeDom } from '../helpers/fake-dom.js';

const SEED = 0x51a7c0de;

/**
 * Builds a UI connected to the real lobby reducer.
 *
 * @param {object} [options] initial model pieces
 * @returns {object} app controller for tests
 */
export function createLobbyApp(options = {}) {
  const {
    lobby: initialLobby = createLobbyState(),
    profile = createProfile(),
    devices = [],
    arenas = null,
    startConfig = null,
    screen = 'lobby',
  } = options;
  const { root } = createFakeDom();
  const commands = [];
  let lobbyState = initialLobby;
  let profileState = profile;
  let devicesState = devices;
  let arenasState = arenas;
  let startConfigState = startConfig;
  let ui = null;

  function onCommand(command) {
    commands.push(command);
    if (command.type === 'lobby' && command.lobby) {
      lobbyState = reduceLobby(lobbyState, command.lobby);
      startConfigState = canStart(lobbyState) ? toMatchConfig(lobbyState, SEED) : null;
      if (ui) ui.setModel({ lobby: lobbyState, startConfig: startConfigState });
    }
  }

  ui = createUI({ root, onCommand });
  ui.setModel({
    lobby: lobbyState,
    startConfig: startConfigState,
    profile: profileState,
    devices: devicesState,
    arenas: arenasState,
  });
  if (screen) ui.showScreen(screen);

  function press(intent, deviceId = null, times = 1) {
    for (let i = 0; i < times; i += 1) {
      ui.handleIntents(deviceId === null ? [intent] : [{ deviceId, intent }]);
    }
  }

  function setLobby(next) {
    lobbyState = next;
    startConfigState = canStart(lobbyState) ? toMatchConfig(lobbyState, SEED) : null;
    ui.setModel({ lobby: lobbyState, startConfig: startConfigState });
  }

  function setDevices(next) {
    devicesState = next;
    ui.setModel({ devices: devicesState });
  }

  function setProfile(next) {
    profileState = next;
    ui.setModel({ profile: profileState });
  }

  function setArenas(next) {
    arenasState = next;
    ui.setModel({ arenas: arenasState });
  }

  function setStartConfig(next) {
    startConfigState = next;
    ui.setModel({ startConfig: startConfigState });
  }

  function lobbyRoot() {
    return root.querySelector('.ui-lobby');
  }

  function setupRoot() {
    return root.querySelector('.ui-setup');
  }

  function seatCards() {
    return root.querySelectorAll('.ui-lobby .ui-seat-card');
  }

  function card(index) {
    return seatCards()[index] ?? null;
  }

  function focusedItem(container) {
    return container ? container.querySelector('.ui-item--focused') : null;
  }

  function focusedLabel(container) {
    const item = focusedItem(container);
    return item ? (item.querySelector('.ui-item__label')?.textContent ?? '') : null;
  }

  function rowIn(container, label) {
    if (!container) return null;
    return container.querySelectorAll('.ui-item')
      .find((item) => (item.querySelector('.ui-item__label')?.textContent ?? '') === label) ?? null;
  }

  function focusCardRow(deviceId, cardIndex, label) {
    const cardNode = card(cardIndex);
    for (let i = 0; i < 12 && focusedLabel(cardNode) !== label; i += 1) {
      press('down', deviceId);
    }
    if (focusedLabel(cardNode) !== label) {
      throw new Error(`could not focus card ${cardIndex} row ${label}`);
    }
  }

  function focusSetupRow(deviceId, label) {
    const setupNode = setupRoot();
    for (let i = 0; i < 16 && focusedLabel(setupNode) !== label; i += 1) {
      press('down', deviceId);
    }
    if (focusedLabel(setupNode) !== label) {
      throw new Error(`could not focus setup row ${label}`);
    }
  }

  function clickRow(container, label) {
    const row = rowIn(container, label);
    if (!row) throw new Error(`missing row ${label}`);
    row.click();
    return row;
  }

  function clickCardRow(cardIndex, label) {
    return clickRow(card(cardIndex), label);
  }

  function clickSetupRow(label) {
    return clickRow(setupRoot(), label);
  }

  function openSetup() {
    press('confirm', null);
  }

  function close() {
    ui.dispose();
  }

  return {
    ui,
    root,
    commands,
    press,
    setLobby,
    setDevices,
    setProfile,
    setArenas,
    setStartConfig,
    getLobby: () => lobbyState,
    getProfile: () => profileState,
    getStartConfig: () => startConfigState,
    getDevices: () => devicesState,
    lobbyRoot,
    setupRoot,
    seatCards,
    card,
    focusedItem,
    focusedLabel,
    rowIn,
    focusCardRow,
    focusSetupRow,
    clickRow,
    clickCardRow,
    clickSetupRow,
    openSetup,
    close,
  };
}
