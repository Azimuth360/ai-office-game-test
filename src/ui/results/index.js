// Results screen: winner or draw, one line per player, awards and the three actions.
// enter({ result, view }) tolerates missing or partial data.

import { CHARACTER_NAMES } from '../../contracts/constants.js';
import { clearChildren, setAttribute, setClass, setHidden, setText } from '../dom.js';
import { createMenu } from '../menu.js';
import { teamInfo } from '../lobby/seat-card.js';

const AWARD_LABELS = Object.freeze({
  mvp: 'MVP',
  chainBoss: 'Chain Boss',
  bonkArtist: 'Bonk Artist',
  edgeLord: 'Edge Lord',
});

const MEDAL_LABELS = Object.freeze({
  swift: 'Swift',
  untouched: 'Untouched',
  chain: 'Chain',
  bonk: 'Bonk',
  wrecker: 'Wrecker',
});

const AWARD_HELP = Object.freeze({
  mvp: 'Most points scored in the match',
  chainBoss: 'Longest chain reaction',
  bonkArtist: 'Most ricochet knockouts',
  edgeLord: 'Most ring-outs',
});

const AID_ICON = '\u25C7';

const RESULT_LINE_HEIGHT = 34;
const RESULT_LINE_GAP = 4;
const RESULT_LINE_PITCH = RESULT_LINE_HEIGHT + RESULT_LINE_GAP;
const RESULT_VISIBLE_LINES = 4;

/**
 * Counts the rendered lines in a results list.
 *
 * @param {object|null} list list element
 * @returns {number} child line count
 */
function lineCount(list) {
  return list && list.children ? list.children.length : 0;
}

/**
 * Finds how many lines fit in a results list. Falls back to the stylesheet's
 * four-line window when the fake DOM has no layout metrics.
 *
 * @param {object} list list element
 * @returns {number} visible line capacity
 */
function visibleLineCapacity(list) {
  const clientHeight = Number(list && list.clientHeight);
  const scrollHeight = Number(list && list.scrollHeight);
  if (Number.isFinite(clientHeight) && Number.isFinite(scrollHeight) && clientHeight > 0) {
    return Math.max(1, Math.floor((clientHeight + RESULT_LINE_GAP) / RESULT_LINE_PITCH));
  }
  return RESULT_VISIBLE_LINES;
}

/**
 * Highest one-line scroll index for a list, or zero when every line fits.
 *
 * @param {object} list list element
 * @returns {number} maximum scroll index
 */
function maxScrollIndex(list) {
  return Math.max(0, lineCount(list) - visibleLineCapacity(list));
}

/**
 * Scrolls one list by a whole number of lines.
 *
 * @param {object} list list element
 * @param {number} delta line step, +1 down or -1 up
 * @returns {boolean} true when the list has hidden lines
 */
function scrollListByLine(list, delta) {
  const maxIndex = maxScrollIndex(list);
  if (maxIndex <= 0) return false;
  const current = Number.isFinite(list.scrollTop)
    ? Math.round(list.scrollTop / RESULT_LINE_PITCH)
    : 0;
  const next = Math.min(maxIndex, Math.max(0, current + delta));
  list.scrollTop = next * RESULT_LINE_PITCH;
  return true;
}

/**
 * Character display name for a result player, or a safe fallback.
 *
 * @param {object|null} player result player entry
 * @returns {string} display name
 */
function playerName(player) {
  if (!player || typeof player !== 'object') return 'Player';
  if (typeof player.charId === 'string' && CHARACTER_NAMES[player.charId]) {
    return CHARACTER_NAMES[player.charId];
  }
  if (typeof player.charId === 'string' && player.charId.length > 0) return player.charId;
  return Number.isInteger(player.playerId) ? `Player ${player.playerId + 1}` : 'Player';
}

/**
 * Finds a player's display name in a result's player list.
 *
 * @param {object|null} result MatchResult-shaped object
 * @param {number} playerId player id
 * @returns {string} display name
 */
function nameForPlayerId(result, playerId) {
  const players = result && Array.isArray(result.players) ? result.players : [];
  const entry = players.find((player) => player && player.playerId === playerId);
  if (entry) return playerName(entry);
  return Number.isInteger(playerId) ? `Player ${playerId + 1}` : 'Player';
}

/**
 * Works out the headline for a result/view pair.
 *
 * @param {object|null} result MatchResult-shaped object
 * @param {object|null} view MatchView-shaped object
 * @returns {{kind: string, text: string, winnerId: number|null, winnerTeam: number|null}} outcome
 */
export function determineOutcome(result, view) {
  const hasResult = Boolean(result && typeof result === 'object');
  const hasView = Boolean(view && typeof view === 'object');
  const winnerId = hasView && Number.isInteger(view.matchWinnerId) ? view.matchWinnerId : null;
  let winnerTeam = null;
  if (hasResult && result.winnerTeam !== null && result.winnerTeam !== undefined) {
    winnerTeam = Number(result.winnerTeam);
  } else if (hasView && view.matchWinnerTeam !== null && view.matchWinnerTeam !== undefined) {
    winnerTeam = Number(view.matchWinnerTeam);
  }
  if (!Number.isFinite(winnerTeam)) winnerTeam = null;
  const teamMode = hasView && typeof view.teamMode === 'string' && view.teamMode !== 'ffa';

  if (teamMode && winnerTeam !== null) {
    return { kind: 'team', text: `Team ${winnerTeam + 1} wins`, winnerId: null, winnerTeam };
  }
  if (winnerId !== null) {
    return {
      kind: 'player',
      text: `Winner: ${nameForPlayerId(result, winnerId)}`,
      winnerId,
      winnerTeam,
    };
  }
  if (winnerTeam !== null) {
    return { kind: 'team', text: `Team ${winnerTeam + 1} wins`, winnerId: null, winnerTeam };
  }
  if (hasResult && result.cleared === true) {
    return { kind: 'cleared', text: 'Stage cleared', winnerId: null, winnerTeam: null };
  }
  if (hasResult) {
    return { kind: 'draw', text: 'Draw', winnerId: null, winnerTeam: null };
  }
  return { kind: 'none', text: 'No result', winnerId: null, winnerTeam: null };
}

/**
 * Builds the results screen.
 *
 * @param {object} ctx UI context from router.js
 * @returns {object} screen factory shape
 */
export function createResultsScreen(ctx) {
  const root = ctx.el('section', 'ui-screen ui-overlay ui-results');
  const heading = ctx.el('h1', 'ui-heading', 'Results');
  const winnerNode = ctx.el('h2', 'ui-results__winner');
  const teamRow = ctx.el('div', 'ui-results__team');
  const teamBadge = ctx.el('span', 'ui-team-badge');
  const teamNameNode = ctx.el('span', 'ui-team-badge__name');
  teamBadge.appendChild(teamNameNode);
  teamRow.append(ctx.el('span', 'ui-results__team-label', 'Winning team: '), teamBadge);
  const classicTag = ctx.el('div', 'ui-results__tag ui-results__tag--classic', 'Classic Stats');
  const playersList = ctx.el('div', 'ui-results__lines');
  const awardsHeading = ctx.el('h2', 'ui-subheading', 'Awards');
  const awardsList = ctx.el('div', 'ui-results__awards');
  const awardLegend = ctx.el('div', 'ui-results__legend');
  const medalsNode = ctx.el('div', 'ui-results__empty');
  let lastData = null;

  /**
   * Returns the first list that has more lines than fit, if any.
   *
   * @returns {object|null} scrollable list element
   */
  function overflowList() {
    if (maxScrollIndex(playersList) > 0) return playersList;
    if (maxScrollIndex(awardsList) > 0) return awardsList;
    return null;
  }

  for (const [award, label] of Object.entries(AWARD_LABELS)) {
    const guide = ctx.el('div', 'ui-award-guide');
    const nameNode = ctx.el('span', 'ui-award-guide__name', label);
    const noteNode = ctx.el('span', 'ui-award-guide__note', AWARD_HELP[award] ?? '');
    guide.append(nameNode, noteNode);
    awardLegend.appendChild(guide);
  }

  function render(data) {
    const payload = data && typeof data === 'object' ? data : {};
    const result = payload.result && typeof payload.result === 'object' ? payload.result : null;
    const view = payload.view && typeof payload.view === 'object' ? payload.view : null;
    const outcome = determineOutcome(result, view);
    const model = typeof ctx.getModel === 'function' ? ctx.getModel() : null;
    const startConfig = model && model.startConfig && typeof model.startConfig === 'object'
      ? model.startConfig
      : null;
    const slots = startConfig && Array.isArray(startConfig.slots) ? startConfig.slots : [];

    setText(winnerNode, outcome.text);
    setClass(winnerNode, 'ui-results__winner--draw', outcome.kind === 'draw');
    setClass(winnerNode, 'ui-results__winner--team', outcome.kind === 'team');

    if (outcome.kind === 'team' && outcome.winnerTeam !== null) {
      const info = teamInfo(outcome.winnerTeam);
      teamBadge.className = `ui-team-badge ${info.badgeClass}`;
      setAttribute(teamBadge, 'data-team', info.id);
      setAttribute(teamBadge, 'data-pattern', info.pattern);
      setAttribute(teamBadge, 'data-colour', info.colour);
      setText(teamNameNode, info.name);
      setHidden(teamRow, false);
    } else {
      setText(teamNameNode, '');
      setHidden(teamRow, true);
    }

    setHidden(classicTag, !(result && result.classicStats === true));

    clearChildren(playersList);
    const players = result && Array.isArray(result.players) ? result.players : [];
    for (const player of players) {
      if (!player || typeof player !== 'object') continue;
      const line = playerName(player) +
        ` \u2014 Points ${player.points ?? 0}` +
        ` \u00B7 KOs ${player.kos ?? 0}` +
        ` \u00B7 Ring-outs ${player.ringOuts ?? 0}` +
        ` \u00B7 Bonk KOs ${player.bonkKos ?? 0}` +
        ` \u00B7 Best chain ${player.bestChain ?? 0}`;
      const isWinner = outcome.kind === 'player' && player.playerId === outcome.winnerId;
      const lineNode = ctx.el('div', isWinner ? 'ui-result-line ui-result-line--winner' : 'ui-result-line', line);
      const slot = Number.isInteger(player.playerId) ? slots[player.playerId] : null;
      const assistOn = Boolean(slot) && typeof slot.assist === 'string' && slot.assist !== 'off';
      if (assistOn) {
        const flag = ctx.el('span', 'ui-assist-flag');
        setAttribute(flag, 'aria-label', 'Assist on');
        const icon = ctx.el('span', 'ui-assist-flag__icon', AID_ICON);
        setAttribute(icon, 'aria-hidden', 'true');
        const label = ctx.el('span', 'ui-assist-flag__label', 'Assist on');
        flag.append(icon, label);
        lineNode.appendChild(flag);
      }
      playersList.appendChild(lineNode);
    }

    clearChildren(awardsList);
    const awards = view && Array.isArray(view.awards) ? view.awards : [];
    let awardCount = 0;
    for (const award of awards) {
      if (!award || typeof award !== 'object') continue;
      const label = AWARD_LABELS[award.award] ?? String(award.award ?? 'Award');
      const line = `${label}: ${nameForPlayerId(result, award.playerId)}`;
      awardsList.appendChild(ctx.el('div', 'ui-award-line', line));
      awardCount += 1;
    }
    if (awardCount === 0) {
      awardsList.appendChild(ctx.el('div', 'ui-results__empty', 'No awards'));
    }

    const medals = result && Array.isArray(result.medals) ? result.medals : [];
    if (medals.length > 0) {
      clearChildren(medalsNode);
      setText(medalsNode, `Medals: ${medals.map((medal) => MEDAL_LABELS[medal] ?? String(medal)).join(', ')}`);
      setHidden(medalsNode, false);
    } else {
      setText(medalsNode, '');
      setHidden(medalsNode, true);
    }

    playersList.scrollTop = 0;
    awardsList.scrollTop = 0;
  }

  function rematch() {
    ctx.emit({ type: 'restart' });
    ctx.go('hud');
  }

  function toLobby() {
    ctx.emit({ type: 'quit' });
    ctx.go('lobby');
  }

  function toTitle() {
    ctx.emit({ type: 'quit' });
    ctx.go('title');
  }

  const menu = createMenu(ctx, {
    className: 'ui-results__actions',
    items: [
      { id: 'rematch', label: 'Rematch', kind: 'action', onConfirm: rematch },
      { id: 'lobby', label: 'Lobby', kind: 'action', onConfirm: toLobby },
      { id: 'title', label: 'Title', kind: 'action', onConfirm: toTitle },
    ],
  });

  root.append(heading, winnerNode, teamRow, classicTag, playersList, awardsHeading, awardsList,
    awardLegend, medalsNode, menu.root);
  setHidden(teamRow, true);
  setHidden(classicTag, true);
  setHidden(medalsNode, true);

  return {
    root,
    enter(data) {
      menu.resetFocus();
      lastData = data && typeof data === 'object' ? data : {};
      render(lastData);
    },
    leave() {
      clearChildren(playersList);
      clearChildren(awardsList);
    },
    onIntent(intent, deviceId) {
      if (intent === 'back') {
        toTitle();
        return;
      }
      const overflow = overflowList();
      if (overflow) {
        if (intent === 'up' || intent === 'down') {
          scrollListByLine(overflow, intent === 'down' ? 1 : -1);
          return;
        }
        if (intent === 'left' || intent === 'right') {
          menu.handleIntent(intent === 'left' ? 'up' : 'down', deviceId ?? null);
          return;
        }
      }
      menu.handleIntent(intent, deviceId ?? null);
    },
    refresh() {
      if (lastData !== null) render(lastData);
    },
  };
}

export default createResultsScreen;
