// Fixed-step loop with no DOM dependency. Units: milliseconds and ticks.
import { TICK_RATE } from '../contracts/constants.js';

const TICK_MS = 1000 / TICK_RATE;
const MAX_FRAME_MS = 100;
const MAX_TICKS_PER_ADVANCE = 5;
const EPSILON = 1e-9;

/**
 * Builds the fixed-step driver used by main.js and by headless tests.
 *
 * @param {object} options
 * @param {() => void} options.step Runs exactly one simulation tick.
 * @param {(alpha: number, dtMs: number) => void} [options.render] Runs once per advance.
 * @param {() => number} [options.getTimeScale] Time scale in 0..1 (0 is hitstop).
 * @returns {{advance: (dtMs: number) => number}} The loop API; advance returns ticks run.
 */
export function createFixedLoop({ step, render = () => {}, getTimeScale = () => 1 } = {}) {
  if (typeof step !== 'function') throw new TypeError('createFixedLoop: step must be a function');
  let acc = 0;

  /**
   * Advances the accumulator by one clamped frame and runs at most five ticks.
   * Any leftover backlog after the fifth tick is dropped so slow frames never spiral.
   *
   * @param {number} dtMs Frame delta in milliseconds.
   * @returns {number} Number of ticks run during this advance.
   */
  function advance(dtMs) {
    const raw = typeof dtMs === 'number' && !Number.isNaN(dtMs) ? dtMs : 0;
    const clamped = Math.max(0, Math.min(MAX_FRAME_MS, raw));
    const rawScale = getTimeScale();
    const scale = Math.max(0, Math.min(1, Number.isFinite(rawScale) ? rawScale : 1));
    acc += clamped * scale;

    let ticks = 0;
    while (ticks < MAX_TICKS_PER_ADVANCE && acc + EPSILON >= TICK_MS) {
      acc -= TICK_MS;
      if (acc < 0 && acc > -EPSILON) acc = 0;
      step();
      ticks += 1;
    }
    if (ticks === MAX_TICKS_PER_ADVANCE) acc = 0;

    const alpha = Math.max(0, Math.min(1, acc / TICK_MS));
    render(alpha, clamped);
    return ticks;
  }

  return { advance };
}
