// The one press buffer in the game. It sits after the transport, so every peer runs it on the same data.
import { INPUT_BUFFER_TICKS, MAX_PLAYERS } from '../contracts/constants.js';
import { createInputFrame } from '../contracts/types.js';

const BUTTON_BITS = 8; // packFrame carries eight button bits

/**
 * Keeps each new press visible to the sim for INPUT_BUFFER_TICKS ticks, or until the sim uses it.
 *
 * Its contents depend only on the calls made to it, so online peers stay equal if they make the same calls:
 * - `apply` exactly once per simulated tick, and not at all while the transport stalls.
 * - `consume` with that tick's events, before the next `apply`.
 * - `reset` only at a tick all peers share, such as a round start. A local blur is not one.
 *
 * Incoming `pressed` bits must be new presses only. A source that repeats a bit while the button is held
 * makes one press act more than once.
 *
 * @returns {import('../contracts/interfaces.js').PressBuffer}
 */
export function createPressBuffer() {
  /** ticksLeft[seat][bit]: how many more `apply` calls will show the press. */
  const ticksLeft = Array.from({ length: MAX_PLAYERS }, () => new Array(BUTTON_BITS).fill(0));

  return {
    /** Returns four new frames. A null or absent seat counts as neutral, and its earlier presses still age. */
    apply(frames) {
      if (!Array.isArray(frames) || frames.length > MAX_PLAYERS) {
        throw new TypeError(`press buffer: expected up to ${MAX_PLAYERS} frames; skip apply while stalled`);
      }
      return ticksLeft.map((left, seat) => {
        const frame = frames[seat] ?? createInputFrame();
        let pressed = 0;
        for (let bit = 0; bit < BUTTON_BITS; bit++) {
          if (frame.pressed & (1 << bit)) left[bit] = INPUT_BUFFER_TICKS;
          if (left[bit] > 0) {
            pressed |= 1 << bit;
            left[bit] -= 1;
          }
        }
        return { ...frame, pressed };
      });
    },

    /** Clears only the named button of the named seat. Rivals (ids 4-7) have no buffer and are skipped. */
    consume(events) {
      for (const event of events) {
        if (event.type !== 'input_consumed' || event.playerId >= MAX_PLAYERS) continue;
        const left = ticksLeft[event.playerId];
        for (let bit = 0; bit < BUTTON_BITS; bit++) if (event.button & (1 << bit)) left[bit] = 0;
      }
    },

    reset() {
      for (const left of ticksLeft) left.fill(0);
    },
  };
}
