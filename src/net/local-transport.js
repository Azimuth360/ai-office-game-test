// Couch play's InputTransport: no peers and no delay, but the same packed frames that online play sends.
import { MAX_PLAYERS } from '../contracts/constants.js';
import { packFrame, unpackFrame } from '../contracts/net.js';
import { assertValid, createInputFrame } from '../contracts/types.js';

function assertTick(tick) {
  if (!Number.isSafeInteger(tick) || tick < 0) throw new TypeError(`local transport: bad tick ${tick}`);
}

/**
 * Delivers each submitted tick exactly once. Misuse throws, because a repeated tick would fire presses twice
 * or lose them. `null` from `take` only ever means "not submitted yet".
 *
 * Ticks must rise for the life of the transport. To start again at tick 0, dispose it and create another.
 *
 * @returns {import('../contracts/interfaces.js').InputTransport}
 */
export function createLocalTransport() {
  /** @type {Map<number, number[]>} tick -> four packed frames, in rising tick order */
  const queue = new Map();
  let lastSubmitted = -1;
  let lastTaken = -1;
  let disposed = false;

  return {
    /**
     * Packs the frames at once, so later changes to them have no effect. A null or absent seat becomes neutral.
     * Call it once per tick with a fresh `sample()`; do not sample again for a tick that was already submitted.
     */
    submit(tick, frames) {
      if (disposed) return;
      assertTick(tick);
      if (tick <= lastSubmitted) {
        throw new RangeError(`local transport: tick ${tick} submitted after tick ${lastSubmitted}`);
      }
      if (!Array.isArray(frames) || frames.length > MAX_PLAYERS) {
        throw new TypeError(`local transport: expected up to ${MAX_PLAYERS} frames`);
      }
      // Validate first: packFrame would wrap a move above 1 into the opposite direction.
      const packed = Array.from({ length: MAX_PLAYERS }, (_, seat) => {
        const frame = frames[seat] ?? createInputFrame();
        assertValid('InputFrame', frame);
        return packFrame(frame);
      });
      queue.set(tick, packed);
      lastSubmitted = tick;
    },

    /** Four new frames, or null if the tick has not been submitted. Skipped older ticks are dropped. */
    take(tick) {
      if (disposed) return null;
      assertTick(tick);
      if (tick <= lastTaken) throw new RangeError(`local transport: tick ${tick} taken after tick ${lastTaken}`);
      const packed = queue.get(tick);
      if (!packed) return null;
      for (const queued of queue.keys()) {
        if (queued > tick) break;
        queue.delete(queued);
      }
      lastTaken = tick;
      return packed.map(unpackFrame);
    },

    status() {
      return {
        phase: disposed ? 'closed' : 'local', delayTicks: 0, rttMs: 0, stalledTicks: 0, waitingFor: [], roomCode: null,
      };
    },

    /** Safe to repeat. Afterwards `submit` does nothing and `take` returns null. */
    dispose() {
      disposed = true;
      queue.clear();
    },
  };
}
