// Six-tick press buffer for the graybox InputSource-to-sim boundary.
import { INPUT_BUFFER_TICKS } from '../contracts/constants.js';

/**
 * Creates the small press buffer used between input sampling and the simulation.
 * Each newly pressed button is held for INPUT_BUFFER_TICKS applies, or until an
 * input_consumed event clears that button for that seat.
 *
 * @returns {{
 *   apply: (frames: (object|null)[]) => (object|null)[],
 *   consume: (events: object[]) => void,
 *   reset: () => void,
 * }} A PressBuffer implementation.
 */
export function createPressBuffer() {
  /** @type {Map<number, Map<number, number>>} seat -> button bit -> remaining applies */
  const seats = new Map();

  /** @param {number} seat @returns {Map<number, number>} */
  function seatBuffer(seat) {
    let map = seats.get(seat);
    if (!map) {
      map = new Map();
      seats.set(seat, map);
    }
    return map;
  }

  /**
   * Adds this tick's new presses to the buffer and returns frames carrying the
   * still-buffered bits. A fresh press is visible for exactly six applies.
   *
   * @param {(object|null)[]} frames Four InputFrames, indexed by seat.
   * @returns {(object|null)[]} Frames with buffered presses OR'd into `pressed`.
   */
  function apply(frames) {
    if (!Array.isArray(frames)) return [];
    return frames.map((frame, seat) => {
      if (frame === null || typeof frame !== 'object') return frame ?? null;
      const buffered = seatBuffer(seat);
      const fresh = Number.isInteger(frame.pressed) ? frame.pressed & 255 : 0;
      for (let bit = 1; bit <= 128; bit <<= 1) {
        if ((fresh & bit) !== 0) buffered.set(bit, INPUT_BUFFER_TICKS);
      }
      let bits = 0;
      for (const [button, ticks] of [...buffered]) {
        if (ticks > 0) bits |= button;
        const next = ticks - 1;
        if (next <= 0) buffered.delete(button);
        else buffered.set(button, next);
      }
      return { ...frame, pressed: (fresh | bits) & 255 };
    });
  }

  /**
   * Clears the presses named by input_consumed events.
   * @param {object[]} events
   */
  function consume(events) {
    if (!Array.isArray(events)) return;
    for (const event of events) {
      if (!event || event.type !== 'input_consumed') continue;
      if (!Number.isInteger(event.playerId) || !Number.isInteger(event.button)) continue;
      seats.get(event.playerId)?.delete(event.button);
    }
  }

  /** Drops every buffered press. */
  function reset() {
    seats.clear();
  }

  return { apply, consume, reset };
}
