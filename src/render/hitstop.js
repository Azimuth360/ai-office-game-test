// Hitstop and screen shake. Hitstop runs on real dtMs, never stacked, followed
// by 200 ms of immunity. Shake takes the largest tier amplitude and is gone
// within 400 ms. Events start the timers inside handleEvents so the next frame
// already reads time scale 0; the frame that ran before the event never costs
// either timer any of its duration.
/** Hitstop duration in real milliseconds. */
export const HITSTOP_MS = 50;
/** Immunity after a hitstop before another can start. */
export const HITSTOP_IMMUNITY_MS = 200;
/** Shake envelope duration in real milliseconds. */
export const SHAKE_MS = 400;
/** Never shake harder than this many metres. */
export const MAX_SHAKE_M = 0.2;
/** Mini, Tier 1, Tier 2, Tier 3 shake amplitudes in metres. */
export const SHAKE_AMPS = Object.freeze([0, 0.04, 0.09, 0.16]);

/**
 * @typedef {object} Hitstop
 * @property {(dtMs: number) => void} update
 * @property {(events: object[]) => void} handleEvents
 * @property {() => number} getTimeScale
 * @property {() => {x: number, y: number}} getShake  metres right and up on screen
 * @property {(on: boolean) => void} setReducedMotion
 * @property {() => void} reset
 */

const finiteNonNegative = (value) => (Number.isFinite(value) ? Math.max(0, value) : 0);

/** Shake amplitude for a blast event. */
export function shakeAmplitudeFor(event) {
  if (!event || event.type !== 'blast') return 0;
  const index = event.variant === 'mini'
    ? 0 : Math.min(3, Math.max(1, Number.isFinite(event.tier) ? Math.floor(event.tier) : 1));
  return SHAKE_AMPS[index];
}

/** True when an event should trigger hitstop. */
export function triggersHitstop(event) {
  if (!event || typeof event !== 'object') return false;
  if (event.type === 'player_ko') return true;
  return event.type === 'blast' && event.tier === 3;
}

/**
 * Creates the hitstop and shake controller.
 * @param {{ reducedMotion?: boolean }} [options]
 * @returns {Hitstop}
 */
export function createHitstop({ reducedMotion = false } = {}) {
  let reduced = reducedMotion === true;
  let stopRemaining = 0;
  let stopFresh = false;
  let stopFreshSeen = false;
  let immunityRemaining = 0;
  let shakeAmp = 0;
  let shakeRemaining = 0;
  let shakeFresh = false;
  let shakeFreshSeen = false;
  let shakeClockMs = 0;

  function clear() {
    stopRemaining = 0;
    stopFresh = false;
    stopFreshSeen = false;
    immunityRemaining = 0;
    shakeAmp = 0;
    shakeRemaining = 0;
    shakeFresh = false;
    shakeFreshSeen = false;
    shakeClockMs = 0;
  }

  function update(dtMs) {
    const dt = finiteNonNegative(dtMs);
    if (reduced) {
      // Reduced motion never holds time or shakes, and drops new triggers.
      clear();
      return;
    }

    // A trigger from the previous handleEvents starts on this update. If the
    // game already read the time scale on this frame, that frame ran at full
    // time, so its dt must not shorten the stop.
    let consumeStopDt = true;
    if (stopFresh) {
      stopFresh = false;
      consumeStopDt = !stopFreshSeen;
      stopFreshSeen = false;
    }
    if (stopRemaining > 0 && consumeStopDt) {
      stopRemaining -= dt;
      if (stopRemaining <= 0) {
        const overshoot = -stopRemaining;
        stopRemaining = 0;
        immunityRemaining = Math.max(0, HITSTOP_IMMUNITY_MS - overshoot);
      }
    } else if (stopRemaining <= 0 && immunityRemaining > 0) {
      immunityRemaining = Math.max(0, immunityRemaining - dt);
    }

    // Shake: overlapping blasts keep the largest amplitude instead of adding up.
    let consumeShakeDt = true;
    if (shakeFresh) {
      shakeFresh = false;
      consumeShakeDt = !shakeFreshSeen;
      shakeFreshSeen = false;
    }
    if (shakeRemaining > 0 && consumeShakeDt) {
      shakeRemaining -= dt;
      shakeClockMs += dt;
      if (shakeRemaining <= 0) {
        shakeRemaining = 0;
        shakeAmp = 0;
      }
    }
  }

  function handleEvents(events) {
    if (reduced || !Array.isArray(events)) return;
    for (let i = 0; i < events.length; i++) {
      const event = events[i];
      if (triggersHitstop(event) && stopRemaining <= 0 && immunityRemaining <= 0) {
        stopRemaining = HITSTOP_MS;
        stopFresh = true;
        stopFreshSeen = false;
      }
      const amp = shakeAmplitudeFor(event);
      if (amp > 0 && (amp > shakeAmp || shakeRemaining <= 0)) {
        shakeAmp = Math.min(MAX_SHAKE_M, Math.max(shakeAmp, amp));
        shakeRemaining = SHAKE_MS;
        shakeFresh = true;
        shakeFreshSeen = false;
      }
    }
  }

  function getTimeScale() {
    if (reduced) return 1;
    if (stopFresh) {
      stopFreshSeen = true;
      return 1;
    }
    return stopRemaining > 0 ? 0 : 1;
  }

  function getShake() {
    if (reduced) return { x: 0, y: 0 };
    if (shakeFresh) {
      shakeFreshSeen = true;
      return { x: 0, y: 0 };
    }
    if (shakeRemaining <= 0 || shakeAmp <= 0) return { x: 0, y: 0 };
    const decay = Math.max(0, Math.min(1, shakeRemaining / SHAKE_MS));
    const magnitude = Math.min(MAX_SHAKE_M, shakeAmp) * decay;
    const angle = shakeClockMs * 0.045;
    return {
      x: magnitude * Math.sin(angle),
      y: magnitude * Math.cos(angle),
    };
  }

  function setReducedMotion(on) {
    const next = on === true;
    if (next) clear();
    reduced = next;
  }

  function reset() {
    clear();
  }

  return { update, handleEvents, getTimeScale, getShake, setReducedMotion, reset };
}
