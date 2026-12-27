// Debug overlay formatting. The DOM element is passed in so tests can use a plain object.

/**
 * @param {{tick: number, medianStepMs: number, drawCalls: number}} stats
 * @returns {string}
 */
export function formatOverlay({ tick, medianStepMs, drawCalls }) {
  const step = Number.isFinite(medianStepMs) ? medianStepMs : 0;
  const draws = Number.isFinite(drawCalls) ? drawCalls : 0;
  const tickValue = Number.isFinite(tick) ? tick : 0;
  return `tick ${tickValue} | step ${step.toFixed(3)} ms | draw ${draws}`;
}

/**
 * Writes the current overlay text into `element`.
 * @param {{textContent: string}|null|undefined} element
 * @param {{tick: number, medianStepMs: number, drawCalls: number}} stats
 */
export function updateOverlay(element, stats) {
  if (!element) return;
  element.textContent = formatOverlay(stats);
}
