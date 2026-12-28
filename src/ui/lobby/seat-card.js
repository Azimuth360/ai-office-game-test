// One drop-in seat card. Each card owns its own focus through createMenu, so four devices
// can drive four cards at the same time without sharing a focus index.

import { CHARACTER_NAMES, ENUMS } from '../../contracts/constants.js';
import { CHARACTER_REGISTRY } from '../../contracts/characters.js';
import { perkFor, statsFor } from '../../contracts/battle-rules.js';
import { setAttribute, setClass, setHidden, setText } from '../dom.js';
import { createMenu } from '../menu.js';
import { seatDeviceName } from './device-name.js';

/** Plain-word perk names shown on a taken card. */
export const PERK_LABELS = Object.freeze({
  kettleGuard: 'Kettle Guard',
  lanternFlare: 'Lantern Flare',
  lodestone: 'Lodestone',
  parasolDrift: 'Parasol Drift',
  quickFlick: 'Quick Flick',
  demolitionCharge: 'Demolition Charge',
});

/** Short neutral assist names shown on lobby cards and value rows. */
export const ASSIST_LABELS = Object.freeze({
  handicap: 'Extra challenge',
  off: 'Standard',
  light: 'Light',
  full: 'Full',
});

/** Full neutral assist descriptions shown as the focused Assist row hint. */
export const ASSIST_HINTS = Object.freeze({
  handicap: 'Extra challenge',
  off: 'Standard',
  light: 'Extra heart, softer hits',
  full: 'Extra hearts, no self-damage, ledge guard',
});

/** Readable labels for the registry's camelCase character archetypes. */
export const ARCHETYPE_LABELS = Object.freeze({
  bruiser: 'Bruiser',
  fastPumper: 'Fast pumper',
  chainTactician: 'Chain tactician',
  defender: 'Defender',
  speedster: 'Speedster',
  heavyDemolition: 'Heavy demolition',
});

/** Colour choices with their display label and profile unlock key (null for starters). */
export const PALETTE_OPTIONS = Object.freeze([
  Object.freeze({ label: 'Colour 1', unlock: null }),
  Object.freeze({ label: 'Colour 2', unlock: null }),
  Object.freeze({ label: 'Cinderkettle', unlock: 'palette:cinderkettle' }),
  Object.freeze({ label: 'Wickwell', unlock: 'palette:wickwell' }),
  Object.freeze({ label: 'Clockloft', unlock: 'palette:clockloft' }),
]);

/** Colour choice names for the five palettes. */
export const PALETTE_LABELS = Object.freeze(PALETTE_OPTIONS.map((option) => option.label));

/** Team names, colours and non-colour patterns. */
export const TEAMS = Object.freeze({
  0: Object.freeze({
    id: 'sun', name: 'Sun', colour: '#ffd166', pattern: 'stripes',
    badgeClass: 'ui-team-badge--sun ui-team-badge--stripes',
  }),
  1: Object.freeze({
    id: 'moon', name: 'Moon', colour: '#c4cde0', pattern: 'dots',
    badgeClass: 'ui-team-badge--moon ui-team-badge--dots',
  }),
});

/**
 * Returns the team display definition for a team index.
 *
 * @param {number} team team number
 * @returns {{id: string, name: string, colour: string, pattern: string, badgeClass: string}} team info
 */
export function teamInfo(team) {
  if (team === 0 || team === 1) return TEAMS[team];
  const number = Number.isFinite(team) ? Number(team) : 0;
  return {
    id: `team-${number}`, name: `Team ${number + 1}`, colour: '#55638a', pattern: 'plain',
    badgeClass: 'ui-team-badge--other',
  };
}

/** Stat rows in display order: short label plus the range used for the bar width. */
const STAT_ROWS = Object.freeze([
  Object.freeze({ key: 'move', label: 'Move', min: 0, max: 1.5 }),
  Object.freeze({ key: 'bombs', label: 'Bombs', min: 0, max: 3 }),
  Object.freeze({ key: 'pump', label: 'Pump', min: 0, max: 1.5 }),
  Object.freeze({ key: 'throwForce', label: 'Throw', min: 0, max: 1.5 }),
  Object.freeze({ key: 'blastDelta', label: 'Blast', min: -0.5, max: 0.5 }),
  Object.freeze({ key: 'maxHearts', label: 'Hearts', min: 0, max: 5 }),
]);

/**
 * Formats a stat number without floating point noise.
 *
 * @param {number} value numeric stat value
 * @returns {string} short display number
 */
function formatStat(value) {
  const number = Number.isFinite(value) ? value : 0;
  if (Number.isInteger(number)) return String(number);
  return String(Math.round(number * 100) / 100);
}

/**
 * Lists the characters this profile may pick: starters plus unlocked entries.
 *
 * @param {object|null} model current UI model
 * @returns {string[]} available CharId list
 */
export function availableCharacters(model) {
  const unlocked = model && model.profile && Array.isArray(model.profile.unlocked)
    ? model.profile.unlocked
    : [];
  return ENUMS.CharId.filter((id) => {
    const def = CHARACTER_REGISTRY[id];
    return Boolean(def) && (def.unlock === null || def.unlock === undefined || unlocked.includes(def.unlock));
  });
}

/**
 * Moves through only the characters the profile owns.
 *
 * @param {string} current current CharId
 * @param {number} direction +1 for right, -1 for left
 * @param {object|null} model current UI model
 * @returns {string} next CharId (unchanged if there is nothing to pick)
 */
export function cycleCharacter(current, direction, model) {
  const list = availableCharacters(model);
  if (list.length === 0) return current;
  const dir = direction > 0 ? 1 : direction < 0 ? -1 : 0;
  if (dir === 0) return current;
  const index = list.indexOf(current);
  const start = index < 0 ? (dir > 0 ? -1 : 0) : index;
  return list[(start + dir + list.length) % list.length];
}

/**
 * Lists the colour palettes this profile may pick: the two starters plus
 * unlocked reward colours. A damaged profile unlocks nothing.
 *
 * @param {object|null} model current UI model
 * @returns {number[]} available palette indices
 */
export function availablePalettes(model) {
  const unlocked = model && model.profile && Array.isArray(model.profile.unlocked)
    ? model.profile.unlocked
    : [];
  const available = [];
  for (let index = 0; index < PALETTE_OPTIONS.length; index++) {
    const option = PALETTE_OPTIONS[index];
    if (option.unlock === null || option.unlock === undefined || unlocked.includes(option.unlock)) {
      available.push(index);
    }
  }
  return available;
}

/**
 * Moves through only the colour palettes the profile owns.
 *
 * @param {number} current current palette index
 * @param {number} direction +1 for right, -1 for left
 * @param {object|null} model current UI model
 * @returns {number} next palette index (unchanged if there is nothing to pick)
 */
export function cyclePalette(current, direction, model) {
  const list = availablePalettes(model);
  if (list.length === 0) return current;
  const dir = direction > 0 ? 1 : direction < 0 ? -1 : 0;
  if (dir === 0) return current;
  const index = list.indexOf(current);
  const start = index < 0 ? (dir > 0 ? -1 : 0) : index;
  return list[(start + dir + list.length) % list.length];
}

/**
 * Normalises a seat palette to a display index 0-4. Values outside that range
 * fold by parity like the character palette rule.
 *
 * @param {*} value raw seat palette
 * @returns {number} palette index 0-4
 */
function displayPalette(value) {
  if (!Number.isInteger(value)) return 0;
  if (value >= 0 && value <= 4) return value;
  return ((value % 2) + 2) % 2;
}

/**
 * Builds a team badge element. Its text is the team name and its CSS class supplies the pattern.
 *
 * @param {object} ctx UI context with el
 * @param {number} team team index
 * @returns {object} badge element
 */
export function createTeamBadge(ctx, team) {
  const info = teamInfo(team);
  const badge = ctx.el('span', `ui-team-badge ${info.badgeClass}`);
  setAttribute(badge, 'data-team', info.id);
  setAttribute(badge, 'data-pattern', info.pattern);
  setAttribute(badge, 'data-colour', info.colour);
  badge.appendChild(ctx.el('span', 'ui-team-badge__name', info.name));
  return badge;
}

/**
 * Creates one seat card controller. The card is updated in place so its focus survives refreshes.
 *
 * @param {object} ctx UI context from router.js
 * @param {number} index seat index 0-3
 * @param {{onChange: Function, onAction: Function, onJoin: Function,
 *   onBack: Function, startReason: Function}} handlers card callbacks
 * @returns {{root: object, update: Function, handleIntent: Function, resetFocus: Function,
 *   getMenu: Function}} seat card controller
 */
export function createSeatCard(ctx, index, handlers) {
  const root = ctx.el('article', 'ui-seat-card');
  const header = ctx.el('div', 'ui-seat-card__header');
  const seatNode = ctx.el('span', 'ui-seat-card__seat', `Seat ${index + 1}`);
  const teamBadge = ctx.el('span', 'ui-team-badge');
  const teamBadgeName = ctx.el('span', 'ui-team-badge__name');
  teamBadge.appendChild(teamBadgeName);
  const deviceNode = ctx.el('span', 'ui-seat-card__device');
  header.append(seatNode, teamBadge, deviceNode);

  const openBox = ctx.el('div', 'ui-seat-card__open');
  const openPrompt = ctx.el('div', 'ui-seat-card__open-title', 'Press a button to join');
  const openNote = ctx.el('div', 'ui-seat-card__open-note');
  openBox.append(openPrompt, openNote);

  const body = ctx.el('div', 'ui-seat-card__body');
  const identity = ctx.el('div', 'ui-seat-card__identity');
  const charNode = ctx.el('span', 'ui-seat-card__char');
  const archetypeNode = ctx.el('span', 'ui-seat-card__archetype');
  identity.append(charNode, archetypeNode);

  const statsBox = ctx.el('div', 'ui-seat-card__stats');
  const statNodes = STAT_ROWS.map((row) => {
    const stat = ctx.el('div', `ui-stat ui-stat--${row.key}`);
    setAttribute(stat, 'data-stat', row.key);
    const label = ctx.el('span', 'ui-stat__label', row.label);
    const bar = ctx.el('span', 'ui-stat__bar');
    const fill = ctx.el('span', 'ui-stat__fill');
    bar.appendChild(fill);
    const value = ctx.el('span', 'ui-stat__value');
    stat.append(label, bar, value);
    statsBox.appendChild(stat);
    return { ...row, stat, fill, value };
  });

  const info = ctx.el('div', 'ui-seat-card__info');
  const perkLine = ctx.el('div', 'ui-seat-card__line ui-seat-card__perk');
  const colourLine = ctx.el('div', 'ui-seat-card__line ui-seat-card__colour');
  const teamLine = ctx.el('div', 'ui-seat-card__line ui-seat-card__team');
  const assistLine = ctx.el('div', 'ui-seat-card__line ui-seat-card__assist');
  const readyLine = ctx.el('div', 'ui-seat-card__line ui-seat-card__ready');
  const botLine = ctx.el('div', 'ui-seat-card__line ui-seat-card__difficulty');

  const teamNameNode = ctx.el('span', 'ui-seat-card__team-name');
  teamLine.append(ctx.el('span', '', 'Team: '), teamNameNode);

  info.append(perkLine, colourLine, teamLine, assistLine, readyLine, botLine);
  body.append(identity, statsBox, info);

  const menu = createMenu(ctx, { className: 'ui-seat-card__menu', items: [] });
  root.append(header, openBox, body, menu.root);

  let currentKind = 'off';
  let lastOwner = null;
  let lastKind = 'off';
  let lastItems = [];
  let currentAssistKey = 'off';
  let currentStartHint = '';

  /**
   * Shows the full assist sentence as the Assist row hint only while that row
   * owns this card's focus. The hint is absolutely placed in the reserved bottom
   * line by CSS, so showing or hiding it never changes the card height.
   *
   * @returns {void}
   */
  function syncAssistHint() {
    const focused = typeof menu.getFocusedItem === 'function' ? menu.getFocusedItem() : null;
    const focusedId = focused && typeof focused.id === 'string' ? focused.id : '';
    const showAssist = currentKind === 'human' && focusedId === 'assist';
    const assistText = showAssist ? (ASSIST_HINTS[currentAssistKey] ?? '') : '';
    const startText = showAssist ? '' : currentStartHint;
    let changed = false;
    for (const item of lastItems) {
      if (item.id === 'assist' && item.hint !== assistText) {
        item.hint = assistText;
        changed = true;
      }
      if (item.id === 'start' && item.hint !== startText) {
        item.hint = startText;
        changed = true;
      }
    }
    if (changed) menu.refresh();
  }

  menu.root.addEventListener('click', () => {
    syncAssistHint();
  });

  root.addEventListener('click', () => {
    if (currentKind === 'off') handlers.onJoin(index);
  });
  header.addEventListener('click', (event) => {
    if (currentKind !== 'human') return;
    if (event && typeof event.stopPropagation === 'function') event.stopPropagation();
    handlers.onBack(index);
  });

  /**
   * Updates the card for a lobby and model snapshot.
   *
   * @param {object|null} model current UI model
   * @param {object} lobby LobbyState-shaped object
   * @returns {void}
   */
  function update(model, lobby) {
    const seats = Array.isArray(lobby && lobby.seats) ? lobby.seats : [];
    const seat = seats[index] ?? {};
    const kind = seat.kind === 'human' || seat.kind === 'bot' ? seat.kind : 'off';
    currentKind = kind;

    setClass(root, 'ui-seat-card--human', kind === 'human');
    setClass(root, 'ui-seat-card--bot', kind === 'bot');
    setClass(root, 'ui-seat-card--open', kind === 'off');
    setAttribute(root, 'role', kind === 'off' ? 'button' : 'group');
    setAttribute(root, 'aria-label', `Seat ${index + 1}`);
    setText(deviceNode, seatDeviceName(kind === 'off' ? null : seat));
    const isFfa = Boolean(lobby && lobby.teamMode === 'ffa');
    setHidden(teamBadge, isFfa);

    const showOpen = kind === 'off';
    const human = kind === 'human';
    setHidden(openBox, !showOpen);
    setHidden(body, showOpen);
    setHidden(menu.root, !human);
    if (showOpen) {
      const botFill = Boolean(lobby && lobby.botFill);
      setHidden(openNote, !botFill);
      if (botFill) {
        const raw = seat.difficulty ?? 'normal';
        const difficulty = String(raw ?? 'normal');
        const label = difficulty.length > 0
          ? `${difficulty[0].toUpperCase()}${difficulty.slice(1)}`
          : 'Normal';
        setText(openNote, `Bot fills this seat \u00B7 ${label}`);
      } else {
        setText(openNote, '');
      }
    }

    if (showOpen) {
      menu.setItems([]);
      lastItems = [];
      lastOwner = null;
      lastKind = kind;
      return;
    }

    // Bot cards have no menu, so their lines carry the colour, team, assist and
    // ready values. Human cards repeat those as menu rows and keep only the perk line.
    const showLines = kind === 'bot';
    setHidden(colourLine, !showLines);
    setHidden(teamLine, !showLines || isFfa);
    setHidden(assistLine, !showLines);
    setHidden(readyLine, !showLines);
    setHidden(perkLine, false);

    const classic = Boolean(lobby && lobby.rules && lobby.rules.classicStats);
    const registry = CHARACTER_REGISTRY[seat.charId] ?? null;
    const charId = registry ? seat.charId : 'tuggs';
    const stats = statsFor(charId, classic);
    setText(charNode, CHARACTER_NAMES[charId] ?? String(seat.charId ?? ''));
    const rawArchetype = registry ? registry.archetype : '';
    setText(archetypeNode, ARCHETYPE_LABELS[rawArchetype] ?? rawArchetype);
    setClass(charNode, 'ui-seat-card__char', true);
    setClass(archetypeNode, 'ui-seat-card__archetype', true);

    for (const row of statNodes) {
      const value = stats && typeof stats[row.key] === 'number' ? stats[row.key] : 0;
      const ratio = Math.min(1, Math.max(0, (value - row.min) / (row.max - row.min)));
      setText(row.value, formatStat(value));
      row.fill.style.width = `${Math.round(ratio * 100)}%`;
    }

    const perk = registry && !classic ? perkFor(charId, classic) : null;
    if (classic) {
      setText(perkLine, 'Classic Stats');
    } else {
      const perkName = perk ? (PERK_LABELS[perk] ?? String(perk)) : '';
      setText(perkLine, perkName === '' ? '' : `Perk: ${perkName}`);
    }

    const palette = displayPalette(seat.palette);
    setText(colourLine, `Colour: ${PALETTE_LABELS[palette]}`);

    const team = teamInfo(seat.team ?? 0);
    teamBadge.className = `ui-team-badge ${team.badgeClass}`;
    setAttribute(teamBadge, 'data-team', team.id);
    setAttribute(teamBadge, 'data-pattern', team.pattern);
    setAttribute(teamBadge, 'data-colour', team.colour);
    setText(teamBadgeName, team.name);
    setText(teamNameNode, team.name);

    const assistKey = Object.hasOwn(ASSIST_LABELS, seat.assist) ? seat.assist : 'off';
    currentAssistKey = assistKey;
    setText(assistLine, `Assist: ${ASSIST_LABELS[assistKey]}`);

    const ready = Boolean(seat.ready);
    setText(readyLine, ready ? 'Ready' : 'Not ready');
    setClass(root, 'ui-seat-card--ready', ready);

    if (kind === 'bot') {
      const raw = seat.difficulty ?? 'normal';
      const diff = String(raw ?? 'normal');
      const label = diff.length > 0 ? `${diff[0].toUpperCase()}${diff.slice(1)}` : 'Normal';
      setText(botLine, `Bot difficulty: ${label}`);
      setHidden(botLine, false);
    } else {
      setText(botLine, '');
      setHidden(botLine, true);
    }

    if (!human) {
      menu.setItems([]);
      lastItems = [];
      lastOwner = null;
      lastKind = kind;
      return;
    }

    const startDisabled = !model || model.startConfig === null || model.startConfig === undefined;
    const startHint = startDisabled && typeof handlers.startReason === 'function'
      ? handlers.startReason(lobby)
      : '';
    currentStartHint = startHint;
    const teamRow = lobby && lobby.teamMode === 'teams'
      ? [{
        id: 'team', label: 'Team', kind: 'value', value: teamInfo(seat.team ?? 0).name,
        onAdjust: (step) => handlers.onChange('team', step, index),
      }]
      : [];
    const disabled = kind !== 'human';
    const items = [
      {
        id: 'character', label: 'Character', kind: 'value',
        value: CHARACTER_NAMES[charId] ?? String(seat.charId ?? ''),
        disabled, hint: '',
        onAdjust: (step) => handlers.onChange('character', step, index),
      },
      {
        id: 'colour', label: 'Colour', kind: 'value', value: PALETTE_LABELS[palette],
        disabled, hint: '',
        onAdjust: (step) => handlers.onChange('colour', step, index),
      },
      ...teamRow.map((item) => ({ ...item, disabled, hint: '' })),
      {
        id: 'assist', label: 'Assist', kind: 'value', value: ASSIST_LABELS[assistKey],
        disabled, hint: '',
        onAdjust: (step) => handlers.onChange('assist', step, index),
      },
      {
        id: 'ready', label: 'Ready', kind: 'value', value: ready ? 'Ready' : 'Not ready',
        disabled, hint: '',
        onAdjust: (step) => handlers.onChange('ready', step, index),
      },
      {
        id: 'setup', label: 'Setup', kind: 'action',
        onConfirm: () => handlers.onAction('setup', index),
      },
      {
        id: 'start', label: 'Start', kind: 'action',
        disabled: startDisabled,
        hint: startHint,
        onConfirm: () => handlers.onAction('start', index),
      },
    ];

    menu.setItems(items);
    lastItems = items;
    const owner = human ? (seat.deviceId ?? null) : null;
    if (owner !== lastOwner || kind !== lastKind) {
      menu.resetFocus();
      lastOwner = owner;
    }
    lastKind = kind;
    syncAssistHint();
  }

  return {
    root,
    update,
    handleIntent(intent, deviceId) {
      const consumed = menu.handleIntent(intent, deviceId ?? null);
      syncAssistHint();
      return consumed;
    },
    resetFocus() {
      menu.resetFocus();
      syncAssistHint();
    },
    getMenu() {
      return menu;
    },
  };
}
