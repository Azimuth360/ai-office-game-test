// Drop-in lobby screen: four seat cards, one focus per device, and a small shared menu.
// The UI never edits model.lobby: every change is a lobby command and the screen
// waits for setModel to refresh it.

import { ENUMS } from '../../contracts/constants.js';
import { createLobbyState } from '../../contracts/types.js';
import { setHidden } from '../dom.js';
import { createMenu } from '../menu.js';
import { cycleCharacter, cyclePalette, createSeatCard } from './seat-card.js';

const POINTER_DEVICE = 'pointer';
const ASSIST_ORDER = ENUMS.AssistLevel;
const DIRECT_INTENTS = Object.freeze(['up', 'down', 'left', 'right', 'confirm']);

/**
 * Returns the active lobby state, falling back to a fresh Battle lobby.
 *
 * @param {object|null} model current UI model
 * @returns {object} LobbyState-shaped object (never mutated here)
 */
function lobbyOf(model) {
  return model && model.lobby ? model.lobby : createLobbyState();
}

/**
 * Finds the human seat held by a device.
 *
 * @param {object} lobby LobbyState-shaped object
 * @param {string} deviceId device identifier
 * @returns {number|null} seat index or null
 */
function seatIndexFor(lobby, deviceId) {
  if (!deviceId || !Array.isArray(lobby.seats)) return null;
  const index = lobby.seats.findIndex((seat) => seat && seat.kind === 'human'
    && seat.deviceId === deviceId);
  return index === -1 ? null : index;
}

/**
 * Picks the device id a pointer/tap acts as. Prefers a free touch device reported by the
 * app and otherwise the first free reported device, then the stable 'pointer' id.
 * Never returns a device that already holds a seat.
 *
 * @param {object} lobby LobbyState-shaped object
 * @param {object|null} model current UI model
 * @returns {string|null} device id, or null when every candidate already has a seat
 */
function pointerDeviceId(lobby, model) {
  const devices = Array.isArray(model && model.devices) ? model.devices : [];
  if (devices.includes('touch') && seatIndexFor(lobby, 'touch') === null) return 'touch';
  for (const deviceId of devices) {
    if (typeof deviceId === 'string' && deviceId.length > 0 && seatIndexFor(lobby, deviceId) === null) {
      return deviceId;
    }
  }
  if (seatIndexFor(lobby, POINTER_DEVICE) === null) return POINTER_DEVICE;
  return null;
}

/**
 * Reason Start is disabled while startConfig is null.
 *
 * @param {object} lobby LobbyState-shaped object
 * @returns {string} player-facing reason
 */
export function startDisabledReason(lobby) {
  const seats = Array.isArray(lobby && lobby.seats) ? lobby.seats : [];
  const humans = seats.filter((seat) => seat && seat.kind === 'human');
  if (humans.length === 0) return 'Nobody has joined yet';
  if (humans.some((seat) => !seat.ready)) return 'Not everyone is ready';
  if (lobby && lobby.mode !== 'campaign') {
    const freeSeat = seats.some((seat) => !seat || seat.kind === 'off');
    const hasBot = seats.some((seat) => seat && seat.kind === 'bot');
    const canAddBot = Boolean(lobby.botFill && freeSeat);
    if (lobby.teamMode === 'coop') {
      if (!hasBot && !canAddBot) return 'Co-op battle needs a free seat for a bot';
    } else if (lobby.teamMode === 'teams') {
      const teams = new Set(humans.map((seat) => seat.team));
      if (teams.size === 1 && !hasBot && !canAddBot) return 'Both teams need a player';
    }
  }
  return 'Waiting for the lobby';
}

/**
 * Builds the drop-in lobby screen.
 *
 * @param {object} ctx UI context from router.js
 * @returns {object} screen factory shape
 */
export function createLobbyScreen(ctx) {
  const root = ctx.el('section', 'ui-screen ui-overlay ui-lobby');
  const heading = ctx.el('h1', 'ui-heading', 'Lobby');
  const cardsRow = ctx.el('div', 'ui-lobby__cards');

  function readModel() {
    if (typeof ctx.getModel === 'function') return ctx.getModel();
    return {};
  }

  function emitLobby(type, seat, value) {
    ctx.emit({
      type: 'lobby',
      lobby: {
        type,
        seat: seat === undefined ? null : seat,
        value: value === undefined ? null : value,
      },
    });
  }

  /**
   * Applies a value-row step on one seat's own card.
   *
   * @param {string} rowId row identifier
   * @param {number} step -1, 0 or 1 from left/right
   * @param {number} index seat index
   * @returns {void}
   */
  function changeRow(rowId, step, index) {
    const model = readModel();
    const lobby = lobbyOf(model);
    const seats = Array.isArray(lobby.seats) ? lobby.seats : [];
    const seat = seats[index];
    if (!seat || seat.kind !== 'human') return;
    const dir = step > 0 ? 1 : step < 0 ? -1 : 0;
    if (dir === 0) return;

    if (rowId === 'character') {
      const next = cycleCharacter(seat.charId, dir, model);
      if (next !== seat.charId) emitLobby('setChar', index, next);
      return;
    }
    if (rowId === 'colour') {
      const current = Number.isInteger(seat.palette)
        ? (seat.palette >= 0 && seat.palette <= 4
          ? seat.palette
          : ((seat.palette % 2) + 2) % 2)
        : 0;
      const next = cyclePalette(current, dir, model);
      if (next !== current) emitLobby('setPalette', index, next);
      return;
    }
    if (rowId === 'team') {
      if (lobby.teamMode !== 'teams') return;
      const current = seat.team === 1 ? 1 : 0;
      const next = (current + dir + 2) % 2;
      if (next !== current) emitLobby('setTeam', index, next);
      return;
    }
    if (rowId === 'assist') {
      const currentIndex = ASSIST_ORDER.indexOf(seat.assist);
      const start = currentIndex < 0 ? (dir > 0 ? -1 : 0) : currentIndex;
      const next = ASSIST_ORDER[(start + dir + ASSIST_ORDER.length) % ASSIST_ORDER.length];
      if (next !== seat.assist) emitLobby('setAssist', index, next);
      return;
    }
    if (rowId === 'ready') {
      emitLobby('setReady', index, !Boolean(seat.ready));
    }
  }

  function startMatch() {
    const latest = readModel();
    if (!latest || latest.startConfig === null || latest.startConfig === undefined) return;
    ctx.emit({ type: 'start', config: latest.startConfig });
    ctx.go('hud');
  }

  function activateRow(rowId) {
    if (rowId === 'setup') {
      ctx.go('setup');
      return;
    }
    if (rowId === 'start') startMatch();
  }

  /**
   * Simulates a seat's Back: a ready human becomes not ready, otherwise the seat leaves.
   *
   * @param {number} index seat index
   * @returns {void}
   */
  function backOnSeat(index) {
    const model = readModel();
    const lobby = lobbyOf(model);
    const seats = Array.isArray(lobby.seats) ? lobby.seats : [];
    const seat = seats[index];
    if (!seat || seat.kind !== 'human') return;
    if (seat.ready) emitLobby('setReady', index, false);
    else emitLobby('leave', index, null);
  }

  function joinFromOpenCard() {
    const model = readModel();
    const lobby = lobbyOf(model);
    const deviceId = pointerDeviceId(lobby, model);
    if (deviceId === null) return;
    emitLobby('join', null, deviceId);
  }

  const handlers = {
    onChange: (rowId, step, index) => changeRow(rowId, step, index),
    onAction: (rowId) => activateRow(rowId),
    onJoin: () => joinFromOpenCard(),
    onBack: (index) => backOnSeat(index),
    startReason: (lobby) => startDisabledReason(lobby),
  };

  const cards = [];
  for (let index = 0; index < 4; index += 1) {
    const card = createSeatCard(ctx, index, handlers);
    cards.push(card);
    cardsRow.appendChild(card.root);
  }

  function buildSharedItems(model) {
    const lobby = lobbyOf(model);
    const startDisabled = !model || model.startConfig === null || model.startConfig === undefined;
    return [
      {
        id: 'setup', label: 'Setup', kind: 'action',
        onConfirm: () => ctx.go('setup'),
      },
      {
        id: 'start', label: 'Start', kind: 'action',
        disabled: startDisabled,
        hint: startDisabled ? startDisabledReason(lobby) : '',
        onConfirm: startMatch,
      },
      {
        id: 'back', label: 'Back', kind: 'action',
        onConfirm: () => ctx.back(),
      },
    ];
  }

  const sharedMenu = createMenu(ctx, {
    className: 'ui-lobby__shared',
    items: buildSharedItems(readModel()),
  });
  const sharedWrap = ctx.el('div', 'ui-lobby__shared-wrap');
  sharedWrap.appendChild(sharedMenu.root);

  root.append(heading, cardsRow, sharedWrap);

  /**
   * Refreshes cards and the shared menu from a model snapshot.
   *
   * @param {object|null} [model] current UI model
   * @returns {void}
   */
  function refresh(model) {
    const current = model ?? readModel();
    const lobby = lobbyOf(current);
    for (const card of cards) card.update(current, lobby);
    sharedMenu.setItems(buildSharedItems(current));
    setHidden(sharedWrap, false);
  }

  refresh(readModel());

  return {
    root,
    enter() {
      for (const card of cards) card.resetFocus();
      sharedMenu.resetFocus();
    },
    leave() {},
    onIntent(intent, deviceId) {
      const model = readModel();
      const lobby = lobbyOf(model);
      const fromDevice = typeof deviceId === 'string' && deviceId.length > 0 ? deviceId : null;

      if (fromDevice === null) {
        if (intent === 'back') {
          ctx.back();
          return;
        }
        sharedMenu.handleIntent(intent, null);
        return;
      }

      const seatIndex = seatIndexFor(lobby, fromDevice);
      if (seatIndex === null) {
        if (intent === 'back') {
          ctx.back();
          return;
        }
        if (intent === 'confirm') emitLobby('join', null, fromDevice);
        return;
      }

      if (intent === 'back') {
        backOnSeat(seatIndex);
        return;
      }
      if (DIRECT_INTENTS.includes(intent)) {
        cards[seatIndex].handleIntent(intent, fromDevice);
      }
    },
    refresh,
  };
}

export default createLobbyScreen;
