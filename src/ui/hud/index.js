// HUD screen. Every node is created once at mount and afterwards only changed when a
// displayed value changes: no DOM nodes are created during update().

import { CHARACTER_NAMES, ENUMS, MUTATORS } from '../../contracts/constants.js';
import { CHARACTER_REGISTRY } from '../../contracts/characters.js';
import { setClass, setHidden, setText } from '../dom.js';
import { createObjectivePanel } from './objective.js';

const SHAPE_SYMBOLS = Object.freeze({
  barrel: '\u25A3',
  cone: '\u25B2',
  horseshoe: 'U',
  umbrella: '\u2602',
  bobbin: '\u25C6',
  gear: '\u2699',
});

const PHASE_LABELS = Object.freeze({
  intro: 'Intro',
  countdown: 'Countdown',
  playing: 'Playing',
  suddenDeath: 'Sudden Death',
  roundEnd: 'Round End',
  matchEnd: 'Match End',
});

const RING_LABELS = Object.freeze({
  warn: 'Warn',
  shrink: 'Shrink',
  final: 'Final',
});

const CURSE_LABELS = Object.freeze({
  slowpoke: 'Slowpoke',
  butterfingers: 'Butterfingers',
  leakyFuse: 'Leaky Fuse',
});

const TIER_CLASSES = Object.freeze([
  'ui-chain--tier-1',
  'ui-chain--tier-2',
  'ui-chain--tier-3',
  'ui-chain--tier-4',
  'ui-chain--tier-5',
  'ui-chain--tier-6',
]);

/**
 * Formats roundTicksLeft (60 ticks per second) as m:ss.
 *
 * @param {number} ticks remaining ticks
 * @returns {string} m:ss
 */
export function formatTime(ticks) {
  const safeTicks = Math.max(0, Math.floor(Number(ticks) || 0));
  const totalSeconds = Math.floor(safeTicks / 60);
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${minutes}:${String(seconds).padStart(2, '0')}`;
}

/**
 * Formats a countdown as whole seconds, rounded up so a live timer never reads 0 early.
 *
 * @param {number} ticks remaining ticks
 * @returns {number} whole seconds
 */
export function formatSeconds(ticks) {
  return Math.ceil(Math.max(0, Number(ticks) || 0) / 60);
}

/**
 * Formats a chain multiplier without floating point noise.
 *
 * @param {number} multiplier chain multiplier
 * @returns {string} display text
 */
export function formatMultiplier(multiplier) {
  if (typeof multiplier !== 'number' || !Number.isFinite(multiplier)) return '1';
  return String(Math.round(multiplier * 100) / 100);
}

/**
 * Maps a carried bomb to its size label.
 * Mini comes from the variant; standard tiers 1, 2 and 3 are Pop, Bang and Mega.
 *
 * @param {{variant?: string, tier?: number}|null|undefined} bomb carried bomb
 * @returns {string} 'Mini', 'Pop', 'Bang' or 'Mega', or '' for no valid bomb
 */
export function bombSizeLabel(bomb) {
  if (!bomb || typeof bomb !== 'object') return '';
  if (bomb.variant === 'mini') return 'Mini';
  if (bomb.tier === 1) return 'Pop';
  if (bomb.tier === 2) return 'Bang';
  if (bomb.tier === 3) return 'Mega';
  return '';
}

/**
 * Picks the visual size tier for the chain counter from its multiplier.
 *
 * @param {number} multiplier chain multiplier
 * @returns {1|2|3|4|5|6} increasing tier
 */
export function chainTierFor(multiplier) {
  const value = typeof multiplier === 'number' && Number.isFinite(multiplier) ? multiplier : 1;
  if (value <= 1) return 1;
  if (value <= 1.25) return 2;
  if (value <= 1.5) return 3;
  if (value <= 2) return 4;
  if (value <= 2.5) return 5;
  return 6;
}

/** Sets a flag pill's label and hidden state without writing unchanged values. */
function setFlag(node, on, label) {
  setText(node, on ? label : '');
  setHidden(node, !on);
}

/**
 * Builds the HUD screen.
 *
 * @param {object} ctx UI context from router.js
 * @returns {object} screen factory shape plus update(state, view) and handleEvents(events)
 */
export function createHudScreen(ctx) {
  const root = ctx.el('section', 'ui-screen ui-overlay ui-hud');
  root.setAttribute('aria-label', 'Heads-up display');

  const top = ctx.el('div', 'ui-hud__top');
  const timerNode = ctx.el('span', 'ui-pill ui-hud__timer', '0:00');
  const roundNode = ctx.el('span', 'ui-pill ui-hud__round', 'Round 1, first to 1');
  const phaseNode = ctx.el('span', 'ui-pill ui-hud__phase', 'Intro');
  top.append(timerNode, roundNode, phaseNode);

  const pauseButton = ctx.el('button', 'ui-item ui-hud__pause', 'Pause');
  pauseButton.setAttribute('type', 'button');
  pauseButton.addEventListener('click', (event) => {
    if (event && typeof event.preventDefault === 'function') event.preventDefault();
    onIntent('pause', null);
  });

  const playersRoot = ctx.el('div', 'ui-hud__players');
  const pills = [];
  for (let index = 0; index < 8; index += 1) {
    const pillRoot = ctx.el('div', 'ui-pill ui-player');
    pillRoot.hidden = true;
    const seatNode = ctx.el('span', 'ui-player__seat', String(index + 1));
    const shapeNode = ctx.el('span', 'ui-player__shape');
    const charNode = ctx.el('span', 'ui-player__char');
    const heartsNode = ctx.el('span', 'ui-player__hearts');
    const winsNode = ctx.el('span', 'ui-player__wins');
    const bombsNode = ctx.el('span', 'ui-player__bombs');
    const fireNode = ctx.el('span', 'ui-player__fire');
    const speedNode = ctx.el('span', 'ui-player__speed');
    const kickNode = ctx.el('span', 'ui-flag ui-flag--kick');
    const remoteNode = ctx.el('span', 'ui-flag ui-flag--remote');
    const megaCoreNode = ctx.el('span', 'ui-flag ui-flag--megacore');
    const minisNode = ctx.el('span', 'ui-flag ui-flag--minis');
    const overchargedNode = ctx.el('span', 'ui-flag ui-flag--overcharged');
    const curseNode = ctx.el('span', 'ui-flag ui-flag--curse');
    const koNode = ctx.el('span', 'ui-flag ui-flag--ko');
    const carriedNode = ctx.el('span', 'ui-flag ui-flag--carried');
    for (const flag of [kickNode, remoteNode, megaCoreNode, minisNode, overchargedNode, curseNode, koNode, carriedNode]) {
      flag.hidden = true;
    }
    const firstLine = ctx.el('div', 'ui-player__line ui-player__line--first');
    firstLine.append(
      seatNode, shapeNode, charNode, heartsNode, winsNode,
    );
    const secondLine = ctx.el('div', 'ui-player__line ui-player__line--second');
    secondLine.append(
      bombsNode, fireNode, speedNode,
      kickNode, remoteNode, megaCoreNode, minisNode, overchargedNode, curseNode, koNode, carriedNode,
    );
    pillRoot.append(firstLine, secondLine);
    playersRoot.appendChild(pillRoot);
    pills.push({
      root: pillRoot,
      shape: shapeNode,
      char: charNode,
      hearts: heartsNode,
      wins: winsNode,
      bombs: bombsNode,
      fire: fireNode,
      speed: speedNode,
      kick: kickNode,
      remote: remoteNode,
      megaCore: megaCoreNode,
      minis: minisNode,
      overcharged: overchargedNode,
      curse: curseNode,
      ko: koNode,
      carried: carriedNode,
    });
  }

  const bottom = ctx.el('div', 'ui-hud__bottom');
  const mutatorBanner = ctx.el('div', 'ui-pill ui-hud__mutators');
  mutatorBanner.hidden = true;
  const nextMutatorNode = ctx.el('span', 'ui-mutator ui-mutator--next');
  nextMutatorNode.hidden = true;
  mutatorBanner.appendChild(nextMutatorNode);
  /** @type {Map<string, object>} */
  const mutatorRows = new Map();
  for (const id of ENUMS.MutatorId) {
    const row = ctx.el('span', 'ui-mutator ui-mutator--active');
    row.hidden = true;
    mutatorRows.set(id, row);
    mutatorBanner.appendChild(row);
  }

  const chainNode = ctx.el('div', 'ui-pill ui-hud__chain ui-chain');
  chainNode.hidden = true;
  const ringNode = ctx.el('div', 'ui-pill ui-hud__ring ui-ring');
  ringNode.hidden = true;

  const objective = createObjectivePanel(ctx);
  bottom.append(mutatorBanner, chainNode, ringNode, objective.root);
  root.append(top, pauseButton, playersRoot, bottom);

  function update(state, view) {
    if (!state || typeof state !== 'object') return;
    const viewObj = view && typeof view === 'object' ? view : {};
    const players = Array.isArray(state.players) ? state.players : [];
    const wins = Array.isArray(viewObj.wins) ? viewObj.wins : [];
    const bombs = Array.isArray(state.bombs) ? state.bombs : [];

    for (let index = 0; index < pills.length; index += 1) {
      const pill = pills[index];
      const player = players[index];
      const active = Boolean(player && player.active);
      setHidden(pill.root, !active);
      if (!active) continue;

      const charId = player.charId;
      const charName = CHARACTER_NAMES[charId] ?? String(charId ?? '');
      const shapeName = CHARACTER_REGISTRY[charId]?.shape;
      setText(pill.shape, SHAPE_SYMBOLS[shapeName] ?? '\u25CF');
      setText(pill.char, charName);

      const hearts = Number.isFinite(player.hearts) ? player.hearts : 0;
      setText(pill.hearts, `\u2665 ${hearts}`);
      const winCount = Number.isFinite(wins[index]) ? wins[index] : 0;
      setText(pill.wins, `Wins ${winCount}`);

      const stats = player.stats && typeof player.stats === 'object' ? player.stats : {};
      setText(pill.bombs, `Bombs ${stats.bombs ?? 0}`);
      setText(pill.fire, `Fire ${stats.fire ?? 0}`);
      setText(pill.speed, `Speed ${stats.speed ?? 0}`);
      setFlag(pill.kick, Boolean(stats.kick), 'Kick');
      setFlag(pill.remote, Boolean(stats.remote), 'Remote');
      setFlag(pill.megaCore, Boolean(stats.megaCore), 'Mega Core');
      const minis = Number.isFinite(stats.mini) ? stats.mini : 0;
      setFlag(pill.minis, minis > 0, `Minis ${minis}`);
      setFlag(
        pill.overcharged,
        Number.isFinite(player.overchargeTicks) && player.overchargeTicks > 0,
        'Overcharged',
      );
      const curseKind = player.curse && typeof player.curse === 'object' ? player.curse.kind : null;
      setFlag(
        pill.curse,
        Boolean(curseKind),
        curseKind ? `Curse ${CURSE_LABELS[curseKind] ?? String(curseKind)}` : '',
      );
      setFlag(pill.ko, player.alive === false, "KO'd");

      let carriedText = '';
      if (player.carryingId !== null && player.carryingId !== undefined) {
        const carried = bombs.find((bomb) => bomb && bomb.id === player.carryingId);
        const size = bombSizeLabel(carried);
        if (size) carriedText = `Carrying: ${size}`;
      }
      setFlag(pill.carried, carriedText !== '', carriedText);
    }

    setText(timerNode, formatTime(state.roundTicksLeft ?? 0));

    const round = Number.isFinite(viewObj.round) ? viewObj.round : 1;
    const roundsToWin = Number.isFinite(viewObj.roundsToWin) ? viewObj.roundsToWin : 1;
    setText(roundNode, `Round ${round}, first to ${roundsToWin}`);
    const phase = typeof viewObj.phase === 'string' ? viewObj.phase : 'intro';
    const phaseTicks = Number.isFinite(viewObj.phaseTicksLeft) ? viewObj.phaseTicksLeft : 0;
    const phaseLabel = PHASE_LABELS[phase] ?? phase;
    setText(phaseNode, phaseTicks > 0 ? `${phaseLabel} ${formatSeconds(phaseTicks)}s` : phaseLabel);

    const activeMutators = Array.isArray(state.mutators) ? state.mutators : [];
    let activeMutatorCount = 0;
    for (const id of ENUMS.MutatorId) {
      const row = mutatorRows.get(id);
      const found = activeMutators.find((mutator) => mutator && mutator.id === id);
      if (found) {
        activeMutatorCount += 1;
        const name = MUTATORS[id]?.name ?? id;
        setText(row, `${name} ${formatSeconds(found.ticksLeft)}s`);
        setHidden(row, false);
      } else {
        setText(row, '');
        setHidden(row, true);
      }
    }
    const next = state.nextMutator && typeof state.nextMutator === 'object' ? state.nextMutator : null;
    if (next && next.id) {
      const name = MUTATORS[next.id]?.name ?? String(next.id);
      setText(nextMutatorNode, `Next: ${name} ${formatSeconds(next.ticksLeft)}s`);
      setHidden(nextMutatorNode, false);
    } else {
      setText(nextMutatorNode, '');
      setHidden(nextMutatorNode, true);
    }
    setHidden(mutatorBanner, activeMutatorCount === 0 && !(next && next.id));

    const chains = Array.isArray(state.chains) ? state.chains.filter((chain) => chain && chain.ticksLeft > 0) : [];
    let bestChain = null;
    for (const chain of chains) {
      if (!bestChain
        || chain.multiplier > bestChain.multiplier
        || (chain.multiplier === bestChain.multiplier && chain.count > bestChain.count)) {
        bestChain = chain;
      }
    }
    if (bestChain) {
      const multiplier = Number.isFinite(bestChain.multiplier) ? bestChain.multiplier : 1;
      setText(chainNode, `Chain \u00D7${formatMultiplier(multiplier)} \u00B7 ${bestChain.count ?? 0} links`);
      setHidden(chainNode, false);
      const tier = chainTierFor(multiplier);
      for (let level = 1; level <= TIER_CLASSES.length; level += 1) {
        setClass(chainNode, TIER_CLASSES[level - 1], level === tier);
      }
    } else {
      setText(chainNode, '');
      setHidden(chainNode, true);
      for (let level = 1; level <= TIER_CLASSES.length; level += 1) {
        setClass(chainNode, TIER_CLASSES[level - 1], false);
      }
    }

    const ring = state.ring && typeof state.ring === 'object' ? state.ring : null;
    if (ring && ring.phase && ring.phase !== 'idle') {
      const label = RING_LABELS[ring.phase] ?? String(ring.phase);
      setText(ringNode, `Ring warning: ${label} ${formatSeconds(ring.ticksLeft)}s`);
      setHidden(ringNode, false);
      setClass(ringNode, 'ui-ring--final', ring.phase === 'final');
    } else {
      setText(ringNode, '');
      setHidden(ringNode, true);
      setClass(ringNode, 'ui-ring--final', false);
    }

    if (objective && typeof objective.update === 'function') objective.update(state, view);
  }

  function handleEvents(events) {
    if (objective && typeof objective.handleEvents === 'function') objective.handleEvents(events);
  }

  function refresh(model) {
    if (objective && typeof objective.refresh === 'function') objective.refresh(model);
  }

  function onIntent(intent) {
    if (intent === 'pause') ctx.go('pause');
  }

  return {
    root,
    enter() {},
    leave() {},
    onIntent,
    refresh,
    update,
    handleEvents,
  };
}

export default createHudScreen;
