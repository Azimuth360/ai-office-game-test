// The playable walkabout host: seats, joining, restarting and the debug overlay, with no DOM globals.
import { MAX_PLAYERS } from '../contracts/constants.js';
import { getArena } from '../arenas/index.js';
import { defaultNow } from './stats.js';
import { updateOverlay } from './overlay.js';
import { startWalkabout } from './walkabout.js';

/** Ticks every joined player must stay out before the walkabout restarts. */
export const OUT_TICKS = 120;

const ARENA_ID = 'mossgear';
const JOIN_INTENT = 'confirm';
const DEFAULT_SEED = 0x51a7c0de;

/**
 * Creates the walkabout game. Each animation frame calls `advance` once.
 * @param {{input: object, renderer: object, overlay?: {textContent: string}|null,
 *   seed?: number, now?: () => number, getTimeScale?: () => number}} options
 * @returns {{advance: (dtMs: number) => object, getSeats: () => (string|null)[],
 *   getKinds: () => string[], getWalkabout: () => object, dispose: () => void}}
 */
export function createGame({
  input, renderer, overlay = null, seed = DEFAULT_SEED, now = defaultNow,
  getTimeScale = () => renderer.getTimeScale(),
}) {
  const arena = getArena(ARENA_ID);
  /** @type {(string|null)[]} deviceId per seat, or null while the seat is empty */
  const seats = new Array(MAX_PLAYERS).fill(null);
  /** @type {ReturnType<typeof startWalkabout>|null} */
  let walkabout = null;
  let outTicks = 0;
  let lastAllOut = false;
  let lastTick = 0;
  let disposed = false;

  renderer.loadArena(arena);

  function getSeats() {
    return seats.slice();
  }

  function getKinds() {
    return seats.map((deviceId) => (deviceId ? 'human' : 'off'));
  }

  function joinedSeats() {
    const result = [];
    for (let seat = 0; seat < seats.length; seat++) if (seats[seat]) result.push(seat);
    return result;
  }

  function restart() {
    if (walkabout) {
      const old = walkabout;
      walkabout = null;
      old.dispose();
    }
    outTicks = 0;
    lastAllOut = false;
    lastTick = 0;
    walkabout = startWalkabout({
      arena,
      kinds: getKinds(),
      seed,
      input,
      getTimeScale,
      now,
    });
  }

  function allJoinedOut(state) {
    const joined = joinedSeats();
    if (joined.length === 0) return false;
    return joined.every((seat) => {
      const player = state.players[seat];
      return !player || !player.alive || player.hearts <= 0;
    });
  }

  function applyJoin(deviceId) {
    if (typeof deviceId !== 'string' || deviceId.length === 0) return;
    if (seats.includes(deviceId)) return; // already seated: ignore
    const seat = seats.indexOf(null);
    if (seat < 0) return; // all four seats are taken
    input.assign(seat, deviceId);
    seats[seat] = deviceId;
    restart();
  }

  restart();

  function frameTick(dtMs) {
    if (disposed) throw new Error('walkabout game is disposed');
    // Poll both queues every frame, including during play, so old menu intents cannot pile up.
    input.pollMenu();
    const deviceIntents = input.pollDevices();
    for (const entry of deviceIntents) {
      if (entry && entry.intent === JOIN_INTENT) applyJoin(entry.deviceId);
    }

    const frame = walkabout.advance(dtMs);
    renderer.render(frame);
    updateOverlay(overlay, {
      tick: frame.curr.tick,
      medianStepMs: walkabout.medianStepMs(),
      drawCalls: renderer.getStats().drawCalls,
    });

    const joined = joinedSeats();
    if (joined.length === 0) {
      outTicks = 0;
      lastAllOut = false;
      lastTick = frame.curr.tick;
      return frame;
    }

    const allOut = allJoinedOut(frame.curr);
    if (allOut) {
      if (!lastAllOut) outTicks = 1;
      else outTicks += Math.max(0, frame.curr.tick - lastTick);
      if (outTicks >= OUT_TICKS) {
        restart();
        return frame;
      }
    } else {
      outTicks = 0;
    }
    lastAllOut = allOut;
    lastTick = frame.curr.tick;
    return frame;
  }

  return {
    advance: frameTick,
    getSeats,
    getKinds,
    getWalkabout: () => walkabout,
    dispose() {
      if (disposed) return;
      disposed = true;
      const old = walkabout;
      walkabout = null;
      if (old) old.dispose();
    },
  };
}
