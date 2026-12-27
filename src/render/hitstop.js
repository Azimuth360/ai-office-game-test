// Hitstop and screen shake stub (card R2 fills in the timers and shake curves).
// The interface and call sites are fixed from R1 so R2 never edits index.js.

/**
 * @typedef {object} Hitstop
 * @property {(dtMs: number) => void} update
 * @property {(events: object[]) => void} handleEvents
 * @property {() => number} getTimeScale
 * @property {() => {x: number, y: number}} getShake  metres right and up on screen
 * @property {(on: boolean) => void} setReducedMotion
 * @property {() => void} reset
 */

/**
 * Creates the fixed-timestep hitstop controller. R1 ships a neutral stub:
 * time always runs at scale 1 and there is no shake.
 * @param {{ reducedMotion?: boolean }} [options]
 * @returns {Hitstop}
 */
export function createHitstop({ reducedMotion = false } = {}) {
  let reduced = reducedMotion === true;

  function update(_dtMs) {}
  function handleEvents(_events) {}
  function getTimeScale() { return 1; }
  function getShake() { return { x: 0, y: 0 }; }
  function setReducedMotion(on) { reduced = on === true; }
  function reset() {}

  return { update, handleEvents, getTimeScale, getShake, setReducedMotion, reset };
}
