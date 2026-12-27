// Shared fixtures and tiny inspection helpers for the UI core tests.

import {
  GRAYBOX_ARENA, MUTATORS, TITLE,
} from '../../../src/contracts/constants.js';
import {
  createLobbyState, createMatchRules, createSlots, createInitialState, validate,
} from '../../../src/contracts/types.js';

export { GRAYBOX_ARENA, MUTATORS, TITLE };

/** In-memory Storage-like object for option persistence tests. */
export function memoryStorage(initial = {}) {
  const map = new Map(Object.entries(initial));
  return {
    map,
    getItem(key) { return map.has(key) ? map.get(key) : null; },
    setItem(key, value) { map.set(key, String(value)); },
    removeItem(key) { map.delete(key); },
  };
}

/** Storage whose getItem and setItem both throw. */
export function throwingStorage() {
  return {
    getItem() { throw new Error('storage refused to read'); },
    setItem() { throw new Error('storage refused to write'); },
  };
}

/** Builds a valid Battle MatchConfig fixture with createSlots and createMatchRules. */
export function validConfig(over = {}) {
  const config = {
    mode: 'battle',
    teamMode: 'ffa',
    arenaId: 'mossgear',
    seed: 0x1234abcd,
    slots: createSlots(['human', 'bot', 'off', 'off']),
    roundsToWin: 3,
    campaignId: null,
    stage: 0,
    rules: createMatchRules({ roundTicks: 7200, startHearts: 2 }),
    ...over,
  };
  return config;
}

/** Asserts a fixture is valid and returns it. */
export function checkedConfig(over = {}) {
  const config = validConfig(over);
  if (validate('MatchConfig', config).length > 0) {
    throw new Error(`fixture MatchConfig invalid: ${validate('MatchConfig', config).join('; ')}`);
  }
  return config;
}

/** Builds a LobbyState with the given seat overrides (index -> partial LobbySeat). */
export function makeLobby(seatOverrides = {}, over = {}) {
  const base = createLobbyState();
  const seats = base.seats.map((seat, index) => ({ ...seat, ...(seatOverrides[index] ?? {}) }));
  return createLobbyState({ ...over, seats });
}

/** Builds a valid MatchView fixture. */
export function makeView(over = {}) {
  const view = {
    mode: 'battle',
    teamMode: 'ffa',
    phase: 'playing',
    phaseTicksLeft: 180,
    round: 2,
    roundsToWin: 3,
    wins: [1, 0, 2, 0, 0, 0, 0, 0],
    roundWinnerId: null,
    roundWinnerTeam: null,
    matchWinnerId: null,
    matchWinnerTeam: null,
    campaignId: null,
    stage: 0,
    objective: null,
    medals: [],
    awards: [],
    ...over,
  };
  if (validate('MatchView', view).length > 0) {
    throw new Error(`fixture MatchView invalid: ${validate('MatchView', view).join('; ')}`);
  }
  return view;
}

/** Tick-0 state with four active seats (two humans, one bot, one human at seat 5). */
export function makeState(over = {}) {
  const config = {
    seed: 0x51a7c0de,
    arena: GRAYBOX_ARENA,
    slots: createSlots(['human', 'human', 'bot', 'off', 'human']),
    rules: createMatchRules({ roundTicks: 7200, startHearts: 2, chaos: 3 }),
    boss: null,
    ...over,
  };
  return createInitialState(config);
}

/** Finds a screen's root by its stable class name. */
export function screenRoot(root, className) {
  return root.querySelector(`.${className}`);
}

/** Returns all menu items inside one screen root. */
export function itemsIn(node) {
  return node ? node.querySelectorAll('.ui-item') : [];
}

/** Text of a menu item's label span. */
export function itemLabel(itemNode) {
  return itemNode.querySelector('.ui-item__label')?.textContent ?? '';
}

/** Text of a menu item's value span. */
export function itemValue(itemNode) {
  return itemNode.querySelector('.ui-item__value')?.textContent ?? '';
}

/** Finds a menu item in a screen by its label. */
export function itemByLabel(node, label) {
  return itemsIn(node).find((item) => itemLabel(item) === label) ?? null;
}

/** Finds a menu item in a screen by the id-like label prefix. */
export function itemByLabelStartingWith(node, prefix) {
  return itemsIn(node).find((item) => itemLabel(item).startsWith(prefix)) ?? null;
}

/** Text of visible descendants, skipping hidden nodes. */
export function visibleText(node) {
  if (!node || node.hidden) return '';
  if (!node.children || node.children.length === 0) return node.textContent;
  return node.children.map(visibleText).filter(Boolean).join(' ');
}

/** Checks that every command collected in a walk validates. */
export function validateCommands(commands) {
  return commands.flatMap((command, index) => validate('UICommand', command)
    .map((error) => `command[${index}]: ${error}`));
}
