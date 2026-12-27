// Waiting, room and desync overlay, mounted over every screen.
// It never takes input: the pause menu still opens over the running game.

import { setHidden, setText } from '../dom.js';
import {
  formatCountdown, formatRoomLine, formatWaitingFor, waitNoticeTicks,
} from './messages.js';
import { onlineShared } from './shared.js';

const WAIT_TICKS = waitNoticeTicks();

/**
 * Reads the current model through ctx, tolerating a missing reader.
 *
 * @param {*} ctx UI context
 * @returns {object} model object
 */
function readModel(ctx) {
  try {
    if (ctx && typeof ctx.getModel === 'function') {
      const model = ctx.getModel();
      if (model && typeof model === 'object') return model;
    }
  } catch {
    // A broken model reader is treated as an empty model.
  }
  return {};
}

/**
 * Builds the online waiting, room and desync overlay.
 *
 * @param {object} ctx UI context from router.js
 * @returns {{root: object, refresh: Function, update: Function, handleEvents: Function}}
 *   overlay factory shape
 */
export function createOnlineOverlay(ctx) {
  const root = ctx.el('div', 'ui-overlay ui-online-overlay');
  const stall = ctx.el('div', 'ui-online-overlay__stall');
  const waiting = ctx.el('p', 'ui-online-overlay__waiting');
  const countdown = ctx.el('p', 'ui-online-overlay__countdown');
  const roomLine = ctx.el('p', 'ui-online-overlay__room');
  stall.append(waiting, countdown);
  root.append(stall, roomLine);
  root.hidden = true;
  stall.hidden = true;
  roomLine.hidden = true;

  /** @type {string|null} phase seen on the previous refresh */
  let lastPhase = null;

  /**
   * Follows the model's net status. Changing into desync, or into a closed phase
   * for any reason other than leaving, opens the online screen exactly once.
   *
   * @param {object} [nextModel] model from the router
   * @returns {void}
   */
  function refresh(nextModel) {
    const model = nextModel && typeof nextModel === 'object' ? nextModel : readModel(ctx);
    const rawNet = model.net;
    const net = rawNet && typeof rawNet === 'object' ? rawNet : null;
    const phase = net && typeof net.phase === 'string' ? net.phase : null;
    const reason = net ? net.reason : undefined;
    const previous = lastPhase;
    const turnedDesync = phase === 'desync' && previous !== 'desync';
    const turnedClosed = phase === 'closed' && previous !== 'closed' && reason !== 'left';
    // Remember the new phase before go(), because go() refreshes overlays again.
    lastPhase = phase;
    if (turnedDesync || turnedClosed) {
      if (ctx && typeof ctx.go === 'function') ctx.go('online');
    }

    const shared = onlineShared(ctx);
    const stalledTicks = net && Number.isFinite(net.stalledTicks)
      ? Math.max(0, net.stalledTicks)
      : 0;
    const stallVisible = phase === 'stalled' && stalledTicks >= WAIT_TICKS;
    const lobbyVisible = phase === 'lobby' && !shared.onlineOpen;

    if (stallVisible) {
      setText(waiting, formatWaitingFor(net.waitingFor, model.lobby));
      setText(countdown, formatCountdown(stalledTicks));
    } else {
      setText(waiting, '');
      setText(countdown, '');
    }
    setHidden(stall, !stallVisible);

    if (lobbyVisible) {
      setText(roomLine, formatRoomLine(net, model.lobby));
    } else {
      setText(roomLine, '');
    }
    setHidden(roomLine, !lobbyVisible);
    setHidden(root, !(stallVisible || lobbyVisible));
  }

  return {
    root,
    refresh,
    update() {},
    handleEvents() {},
  };
}

export default createOnlineOverlay;
