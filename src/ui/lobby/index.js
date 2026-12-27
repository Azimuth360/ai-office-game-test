// Simple lobby screen. U2 replaces this file with seat cards, teams and assists.
// The UI never edits model.lobby: every change is a lobby command and the screen
// waits for setModel to refresh it.

import { ARENA_NAMES, CHARACTER_NAMES, ENUMS } from '../../contracts/constants.js';
import { createLobbyState } from '../../contracts/types.js';
import { createMenu } from '../menu.js';

const ARENAS = Object.freeze(ENUMS.ArenaId.filter((id) => id !== 'graybox'));
const DIFFICULTIES = ENUMS.Difficulty;
const POINTER_DEVICE = 'pointer';

const capitalise = (text) => (typeof text === 'string' && text.length > 0
  ? `${text[0].toUpperCase()}${text.slice(1)}`
  : String(text ?? ''));

/**
 * Returns the active lobby state, falling back to a fresh Battle lobby.
 *
 * @param {object} model current UI model
 * @returns {object} LobbyState-shaped object (never mutated here)
 */
function lobbyOf(model) {
  return model && model.lobby ? model.lobby : createLobbyState();
}

/**
 * Finds the seat held by a device.
 *
 * @param {object} lobby LobbyState-shaped object
 * @param {string} deviceId device identifier
 * @returns {number|null} seat index or null
 */
function seatIndexFor(lobby, deviceId) {
  if (!deviceId || !Array.isArray(lobby.seats)) return null;
  const index = lobby.seats.findIndex((seat) => seat && seat.kind !== 'off' && seat.deviceId === deviceId);
  return index === -1 ? null : index;
}

/**
 * Picks the device id a pointer/tap acts as. Prefers a free device reported by the
 * app and otherwise uses the stable 'pointer' id.
 *
 * @param {object} lobby LobbyState-shaped object
 * @param {object} model current UI model
 * @returns {string} device id
 */
function pointerDeviceId(lobby, model) {
  const devices = Array.isArray(model && model.devices) ? model.devices : [];
  if (devices.includes('touch') && seatIndexFor(lobby, 'touch') === null) return 'touch';
  for (const deviceId of devices) {
    if (typeof deviceId === 'string' && deviceId.length > 0 && seatIndexFor(lobby, deviceId) === null) {
      return deviceId;
    }
  }
  return POINTER_DEVICE;
}

/**
 * Describes a seat's device for the four seat lines.
 *
 * @param {object} seat LobbySeat
 * @returns {string} device text
 */
function deviceText(seat) {
  if (!seat) return 'Open';
  if (seat.kind === 'bot') return 'Bot';
  if (seat.kind === 'off') return 'Open';
  return seat.deviceId === null || seat.deviceId === undefined || seat.deviceId === ''
    ? 'Human'
    : String(seat.deviceId);
}

/**
 * Current bot difficulty shown by the simple lobby row.
 *
 * @param {object} lobby LobbyState-shaped object
 * @returns {string} Difficulty enum value
 */
function currentDifficulty(lobby) {
  const seats = Array.isArray(lobby.seats) ? lobby.seats : [];
  const active = seats.find((seat) => seat && seat.kind !== 'off');
  const value = (active && active.difficulty) ?? seats[0]?.difficulty ?? 'normal';
  return DIFFICULTIES.includes(value) ? value : 'normal';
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
 * Builds the simple lobby screen.
 *
 * @param {object} ctx UI context from router.js
 * @returns {object} screen factory shape
 */
export function createLobbyScreen(ctx) {
  const root = ctx.el('section', 'ui-screen ui-overlay ui-lobby');
  const heading = ctx.el('h1', 'ui-heading', 'Lobby');

  function emitLobby(type, seat, value) {
    ctx.emit({
      type: 'lobby',
      lobby: { type, seat: seat === undefined ? null : seat, value },
    });
  }

  function adjustRow(rowId, step) {
    const model = ctx.getModel();
    const lobby = lobbyOf(model);
    const direction = step > 0 ? 1 : step < 0 ? -1 : 0;
    if (direction === 0) return;

    if (rowId === 'arena') {
      const currentIndex = ARENAS.indexOf(lobby.arenaId);
      const start = currentIndex < 0 ? 0 : currentIndex;
      const next = ARENAS[(start + direction + ARENAS.length) % ARENAS.length];
      if (next !== lobby.arenaId) emitLobby('setArena', null, next);
      return;
    }
    if (rowId === 'rounds') {
      const current = Number.isFinite(lobby.roundsToWin) ? lobby.roundsToWin : 3;
      const next = Math.min(5, Math.max(1, current + direction));
      if (next !== current) emitLobby('setRounds', null, next);
      return;
    }
    if (rowId === 'chaos') {
      const current = Number.isFinite(lobby.rules && lobby.rules.chaos) ? lobby.rules.chaos : 0;
      const next = Math.min(3, Math.max(0, current + direction));
      if (next !== current) emitLobby('setChaos', null, next);
      return;
    }
    if (rowId === 'botFill') {
      emitLobby('setBotFill', null, !Boolean(lobby.botFill));
      return;
    }
    if (rowId === 'difficulty') {
      const current = currentDifficulty(lobby);
      const currentIndex = DIFFICULTIES.indexOf(current);
      const next = DIFFICULTIES[(currentIndex + direction + DIFFICULTIES.length) % DIFFICULTIES.length];
      if (next !== current) emitLobby('setDifficulty', null, next);
    }
  }

  function handleSeatConfirm(index, deviceId) {
    const model = ctx.getModel();
    const lobby = lobbyOf(model);
    const seat = Array.isArray(lobby.seats) ? lobby.seats[index] : null;
    if (!seat) return;
    if (deviceId === null || deviceId === undefined) {
      if (seat.kind === 'human') {
        emitLobby('setReady', index, !seat.ready);
      } else if (seat.kind === 'off') {
        emitLobby('join', null, pointerDeviceId(lobby, model));
      }
      return;
    }
    const actingDevice = deviceId;
    const ownSeat = seatIndexFor(lobby, actingDevice);
    if (ownSeat === null) {
      if (seat.kind === 'off' || seat.deviceId === null || seat.deviceId === undefined) {
        emitLobby('join', null, actingDevice);
      }
      return;
    }
    if (ownSeat === index && seat.kind === 'human') {
      emitLobby('setReady', index, !seat.ready);
    }
  }

  function buildItems(model) {
    const lobby = lobbyOf(model);
    const seats = Array.isArray(lobby.seats) ? lobby.seats : [];
    const items = [];

    for (let index = 0; index < 4; index += 1) {
      const seat = seats[index] ?? {};
      const character = CHARACTER_NAMES[seat.charId] ?? String(seat.charId ?? '');
      const ready = seat.ready ? 'Ready' : 'Not ready';
      items.push({
        id: `seat-${index}`,
        label: `Seat ${index + 1}: ${character} \u00B7 ${deviceText(seat)} \u00B7 ${ready}`,
        kind: 'action',
        onConfirm: (deviceId) => handleSeatConfirm(index, deviceId),
      });
    }

    items.push({
      id: 'arena',
      label: 'Arena',
      kind: 'value',
      value: ARENA_NAMES[lobby.arenaId] ?? String(lobby.arenaId ?? ''),
      onAdjust: (step) => adjustRow('arena', step),
    });
    items.push({
      id: 'rounds',
      label: 'Rounds',
      kind: 'value',
      value: String(Number.isFinite(lobby.roundsToWin) ? lobby.roundsToWin : 3),
      onAdjust: (step) => adjustRow('rounds', step),
    });
    items.push({
      id: 'chaos',
      label: 'Chaos',
      kind: 'value',
      value: String(Number.isFinite(lobby.rules && lobby.rules.chaos) ? lobby.rules.chaos : 0),
      onAdjust: (step) => adjustRow('chaos', step),
    });
    items.push({
      id: 'botFill',
      label: 'Bot fill',
      kind: 'value',
      value: lobby.botFill ? 'On' : 'Off',
      onAdjust: (step) => adjustRow('botFill', step),
    });
    items.push({
      id: 'difficulty',
      label: 'Difficulty',
      kind: 'value',
      value: capitalise(currentDifficulty(lobby)),
      onAdjust: (step) => adjustRow('difficulty', step),
    });
    items.push({
      id: 'setup',
      label: 'Setup',
      kind: 'action',
      onConfirm: () => ctx.go('setup'),
    });

    const startConfig = model ? model.startConfig : null;
    const startDisabled = startConfig === null || startConfig === undefined;
    items.push({
      id: 'start',
      label: 'Start',
      kind: 'action',
      disabled: startDisabled,
      hint: startDisabled ? startDisabledReason(lobby) : '',
      onConfirm: () => {
        const latest = ctx.getModel();
        if (!latest || latest.startConfig === null || latest.startConfig === undefined) return;
        ctx.emit({ type: 'start', config: latest.startConfig });
        ctx.go('hud');
      },
    });
    return items;
  }

  const menu = createMenu(ctx, { items: buildItems(ctx.getModel()) });
  root.append(heading, menu.root);

  function refresh(model) {
    menu.setItems(buildItems(model ?? ctx.getModel()));
  }

  return {
    root,
    enter() {
      menu.resetFocus();
    },
    leave() {},
    onIntent(intent, deviceId) {
      if (intent === 'back') {
        ctx.back();
        return;
      }
      const model = ctx.getModel();
      const lobby = lobbyOf(model);
      const fromDevice = typeof deviceId === 'string' && deviceId.length > 0 ? deviceId : null;
      if (intent === 'confirm' && fromDevice !== null && seatIndexFor(lobby, fromDevice) === null) {
        emitLobby('join', null, fromDevice);
        return;
      }
      menu.handleIntent(intent, fromDevice);
    },
    refresh,
  };
}

export default createLobbyScreen;
