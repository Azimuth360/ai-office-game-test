// Shared setup panel: rules any device may change, built with the reusable menu.

import { ARENA_NAMES, ENUMS } from '../../contracts/constants.js';
import { createLobbyState } from '../../contracts/types.js';
import { createMenu } from '../menu.js';

const DEFAULT_ARENAS = Object.freeze(ENUMS.ArenaId.filter((id) => id !== 'graybox'));

/** Readable names for every BattlePreset enum value. */
export const PRESET_LABELS = Object.freeze({
  none: 'None',
  miniMayhem: 'Mini Mayhem',
  megaOnly: 'Mega Only',
  lowGravThrows: 'Low Gravity Throws',
  glassBridges: 'Glass Bridges',
  chainOverdrive: 'Chain Overdrive',
  suddenDeathStart: 'Sudden Death Start',
  barrelParty: 'Barrel Party',
  popPop: 'Pop Pop',
});

const TEAM_MODE_LABELS = Object.freeze({
  ffa: 'Free for all',
  teams: 'Teams',
  coop: 'Co-op vs bots',
});

const DIFFICULTY_LABELS = Object.freeze({
  easy: 'Easy',
  normal: 'Normal',
  hard: 'Hard',
});

/**
 * Returns the arena cycle list. Uses model.arenas when it is a non-empty array of
 * valid ArenaIds; otherwise every ArenaId except graybox.
 *
 * @param {object|null} model current UI model
 * @returns {string[]} arena ids to cycle through (never mutated)
 */
export function availableArenas(model) {
  const arenas = model && Array.isArray(model.arenas) ? model.arenas : null;
  if (arenas && arenas.length > 0 && arenas.every((id) => ENUMS.ArenaId.includes(id))) {
    return arenas;
  }
  return DEFAULT_ARENAS;
}

/**
 * Returns the set of locked reward keys from the model, tolerating missing fields.
 *
 * @param {object|null} model current UI model
 * @returns {Set<string>} locked reward keys
 */
function lockedSetOf(model) {
  const locked = model && Array.isArray(model.locked) ? model.locked : [];
  return new Set(locked.filter((key) => typeof key === 'string' && key !== ''));
}

/**
 * Returns the choices that are not locked, preserving their order.
 *
 * @param {string[]} choices full choice list
 * @param {Set<string>} locked locked reward keys
 * @param {'arena'|'preset'} kind reward key prefix
 * @returns {string[]} open choices
 */
function openChoices(choices, locked, kind) {
  return choices.filter((id) => !locked.has(`${kind}:${id}`));
}

/**
 * Counts how many choices of one kind are locked in the campaigns.
 *
 * @param {Set<string>} locked locked reward keys
 * @param {'arena'|'preset'} kind reward key prefix
 * @param {string[]} choices full choice list
 * @returns {number} locked choice count
 */
function lockedCount(locked, kind, choices) {
  return choices.filter((id) => locked.has(`${kind}:${id}`)).length;
}

/**
 * Builds the campaign hint for a row that has locked choices.
 *
 * @param {number} count locked choice count
 * @param {string} singular singular choice noun
 * @param {string} plural plural choice noun
 * @returns {string|undefined} hint text, or undefined when nothing is locked
 */
function campaignsHint(count, singular, plural) {
  if (count <= 0) return undefined;
  return `${count} more ${count === 1 ? singular : plural} in the campaigns`;
}

/**
 * Returns the active lobby state, falling back to a fresh Battle lobby.
 *
 * @param {object|null} model current UI model
 * @returns {object} LobbyState-shaped object
 */
function lobbyOf(model) {
  return model && model.lobby ? model.lobby : createLobbyState();
}

/**
 * Reads the shared difficulty from the active seats.
 *
 * @param {object} lobby LobbyState-shaped object
 * @returns {string} Difficulty enum value
 */
function currentDifficulty(lobby) {
  const seats = Array.isArray(lobby.seats) ? lobby.seats : [];
  const active = seats.find((seat) => seat && seat.kind !== 'off');
  const value = (active && active.difficulty) ?? seats[0]?.difficulty ?? 'normal';
  return ENUMS.Difficulty.includes(value) ? value : 'normal';
}

/**
 * Builds the setup panel screen.
 *
 * @param {object} ctx UI context from router.js
 * @returns {object} screen factory shape
 */
export function createSetupPanelScreen(ctx) {
  const root = ctx.el('section', 'ui-screen ui-overlay ui-setup');
  const heading = ctx.el('h1', 'ui-heading', 'Setup');

  function readModel() {
    if (typeof ctx.getModel === 'function') return ctx.getModel();
    return {};
  }

  function emitLobby(type, value) {
    ctx.emit({
      type: 'lobby',
      lobby: { type, seat: null, value: value === undefined ? null : value },
    });
  }

  /**
   * Steps one shared row and emits exactly one lobby command when it changes.
   *
   * @param {string} rowId row identifier
   * @param {number} step -1, 0 or 1 from left/right
   * @returns {void}
   */
  function adjust(rowId, step) {
    const model = readModel();
    const lobby = lobbyOf(model);
    const dir = step > 0 ? 1 : step < 0 ? -1 : 0;
    if (dir === 0) return;

    if (rowId === 'teamMode') {
      const list = ENUMS.TeamMode;
      const currentIndex = list.indexOf(lobby.teamMode);
      const start = currentIndex < 0 ? (dir > 0 ? -1 : 0) : currentIndex;
      const next = list[(start + dir + list.length) % list.length];
      if (next !== lobby.teamMode) emitLobby('setTeamMode', next);
      return;
    }
    if (rowId === 'arena') {
      const list = openChoices(availableArenas(model), lockedSetOf(model), 'arena');
      if (list.length === 0) return;
      const currentIndex = list.indexOf(lobby.arenaId);
      const start = currentIndex < 0 ? (dir > 0 ? -1 : 0) : currentIndex;
      const next = list[(start + dir + list.length) % list.length];
      if (next !== lobby.arenaId) emitLobby('setArena', next);
      return;
    }
    if (rowId === 'rounds') {
      const current = Number.isFinite(lobby.roundsToWin) ? lobby.roundsToWin : 3;
      const next = Math.min(5, Math.max(1, current + dir));
      if (next !== current) emitLobby('setRounds', next);
      return;
    }
    if (rowId === 'botFill') {
      emitLobby('setBotFill', !Boolean(lobby.botFill));
      return;
    }
    if (rowId === 'difficulty') {
      const list = ENUMS.Difficulty;
      const current = currentDifficulty(lobby);
      const currentIndex = list.indexOf(current);
      const start = currentIndex < 0 ? (dir > 0 ? -1 : 0) : currentIndex;
      const next = list[(start + dir + list.length) % list.length];
      if (next !== current) emitLobby('setDifficulty', next);
      return;
    }
    if (rowId === 'preset') {
      const list = openChoices(ENUMS.BattlePreset, lockedSetOf(model), 'preset');
      if (list.length === 0) return;
      const current = lobby.rules ? lobby.rules.preset : 'none';
      const currentIndex = list.indexOf(current);
      const start = currentIndex < 0 ? (dir > 0 ? -1 : 0) : currentIndex;
      const next = list[(start + dir + list.length) % list.length];
      if (next !== current) emitLobby('setPreset', next);
      return;
    }
    if (rowId === 'chaos') {
      const current = Number.isFinite(lobby.rules && lobby.rules.chaos) ? lobby.rules.chaos : 0;
      const next = Math.min(3, Math.max(0, current + dir));
      if (next !== current) emitLobby('setChaos', next);
      return;
    }
    if (rowId === 'classicStats') {
      const current = Boolean(lobby.rules && lobby.rules.classicStats);
      emitLobby('setClassicStats', !current);
    }
  }

  function buildItems(model) {
    const current = model ?? readModel();
    const lobby = lobbyOf(current);
    const campaign = lobby.mode === 'campaign';
    const locked = lockedSetOf(current);
    const items = [];

    if (!campaign) {
      items.push({
        id: 'teamMode', label: 'Team mode', kind: 'value',
        value: TEAM_MODE_LABELS[lobby.teamMode] ?? String(lobby.teamMode ?? ''),
        onAdjust: (step) => adjust('teamMode', step),
      });
      const arenaChoices = availableArenas(current);
      const arenaHint = campaignsHint(
        lockedCount(locked, 'arena', arenaChoices), 'arena', 'arenas',
      );
      items.push({
        id: 'arena', label: 'Arena', kind: 'value',
        value: ARENA_NAMES[lobby.arenaId] ?? String(lobby.arenaId ?? ''),
        ...(arenaHint === undefined ? {} : { hint: arenaHint }),
        onAdjust: (step) => adjust('arena', step),
      });
      items.push({
        id: 'rounds', label: 'Rounds', kind: 'value',
        value: String(Number.isFinite(lobby.roundsToWin) ? lobby.roundsToWin : 3),
        onAdjust: (step) => adjust('rounds', step),
      });
    }

    items.push({
      id: 'botFill', label: 'Bot fill', kind: 'value',
      value: lobby.botFill ? 'On' : 'Off',
      onAdjust: (step) => adjust('botFill', step),
    });
    items.push({
      id: 'difficulty', label: 'Bot difficulty', kind: 'value',
      value: DIFFICULTY_LABELS[currentDifficulty(lobby)] ?? 'Normal',
      onAdjust: (step) => adjust('difficulty', step),
    });

    if (!campaign) {
      const preset = lobby.rules ? lobby.rules.preset : 'none';
      const presetHint = campaignsHint(
        lockedCount(locked, 'preset', ENUMS.BattlePreset), 'preset', 'presets',
      );
      items.push({
        id: 'preset', label: 'Preset', kind: 'value',
        value: PRESET_LABELS[preset] ?? String(preset ?? 'None'),
        ...(presetHint === undefined ? {} : { hint: presetHint }),
        onAdjust: (step) => adjust('preset', step),
      });
    }

    items.push({
      id: 'chaos', label: 'Chaos', kind: 'value',
      value: String(Number.isFinite(lobby.rules && lobby.rules.chaos) ? lobby.rules.chaos : 0),
      ...(campaign ? { hint: 'The stage sets its own chaos' } : {}),
      onAdjust: (step) => adjust('chaos', step),
    });
    items.push({
      id: 'classicStats', label: 'Classic Stats', kind: 'value',
      value: lobby.rules && lobby.rules.classicStats ? 'On' : 'Off',
      onAdjust: (step) => adjust('classicStats', step),
    });
    items.push({
      id: 'back', label: 'Back', kind: 'action',
      onConfirm: () => ctx.back(),
    });
    return items;
  }

  const menu = createMenu(ctx, { items: buildItems(readModel()) });
  root.append(heading, menu.root);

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
      menu.handleIntent(intent, deviceId ?? null);
    },
    refresh(model) {
      menu.setItems(buildItems(model ?? readModel()));
    },
  };
}

export default createSetupPanelScreen;
