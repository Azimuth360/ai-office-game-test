// Hitstop and screen shake. Hitstop runs on real dtMs, never stacked, followed
// by 200 ms of immunity. Shake takes the largest tier amplitude and is gone
// within 400 ms. Events are staged here and start on the next update, matching
// the fixed render order (update, then handleEvents).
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
  let pendingStop = false;
  let stopRemaining = 0;
  let immunityRemaining = 0;
  let pendingShake = 0;
  let shakeAmp = 0;
  let shakeRemaining = 0;
  let shakeClockMs = 0;

  function clear() {
    pendingStop = false;
    stopRemaining = 0;
    immunityRemaining = 0;
    pendingShake = 0;
    shakeAmp = 0;
    shakeRemaining = 0;
    shakeClockMs = 0;
  }

  function update(dtMs) {
    const dt = finiteNonNegative(dtMs);
    if (reduced) {
      // Reduced motion never holds time or shakes, and drops pending triggers.
      pendingStop = false;
      pendingShake = 0;
      stopRemaining = 0;
      shakeAmp = 0;
      shakeRemaining = 0;
      return;
    }

    // Hitstop: a pending event starts only when no hitstop or immunity is active.
    if (pendingStop) {
      if (stopRemaining <= 0 && immunityRemaining <= 0) stopRemaining = HITSTOP_MS;
      pendingStop = false;
    }
    if (stopRemaining > 0) {
      stopRemaining -= dt;
      if (stopRemaining <= 0) {
        const overshoot = -stopRemaining;
        stopRemaining = 0;
        immunityRemaining = Math.max(0, HITSTOP_IMMUNITY_MS - overshoot);
      }
    } else if (immunityRemaining > 0) {
      immunityRemaining = Math.max(0, immunityRemaining - dt);
    }

    // Shake: overlapping blasts keep the largest amplitude instead of adding up.
    if (pendingShake > 0) {
      if (pendingShake > shakeAmp || shakeRemaining <= 0) {
        shakeAmp = Math.min(MAX_SHAKE_M, Math.max(shakeAmp, pendingShake));
        shakeRemaining = SHAKE_MS;
      }
      pendingShake = 0;
    }
    if (shakeRemaining > 0) {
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
      if (triggersHitstop(event)) pendingStop = true;
      const amp = shakeAmplitudeFor(event);
      if (amp > pendingShake) pendingShake = amp;
    }
  }

  function getTimeScale() {
    if (reduced) return 1;
    return stopRemaining > 0 ? 0 : 1;
  }

  function getShake() {
    if (reduced || shakeRemaining <= 0 || shakeAmp <= 0) return { x: 0, y: 0 };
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
