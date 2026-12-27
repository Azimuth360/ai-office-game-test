// Debug overlay formatting. The DOM element is passed in so tests can use a plain object.

/**
 * Formats the overlay line. A missing worst-frame reading is shown as 0.
 *
 * @param {{tick: number, medianStepMs: number, drawCalls: number,
 *   worstFrameMs?: number, worstMs?: number, worst?: number}} stats
 * @returns {string}
 */
export function formatOverlay(stats) {
  const values = stats && typeof stats === 'object' ? stats : {};
  const tickValue = Number.isFinite(values.tick) ? values.tick : 0;
  const step = Number.isFinite(values.medianStepMs) ? values.medianStepMs : 0;
  const candidates = [
    values.worstFrameMs, values.worstMs, values.worst, values.maxFrameMs,
    values.worstFrameTimeMs, values.longestFrameMs, values.maxDtMs,
  ];
  const worstReading = candidates.find((value) => Number.isFinite(value));
  const worst = worstReading === undefined ? 0 : Math.max(0, worstReading);
  const draws = Number.isFinite(values.drawCalls) ? values.drawCalls : 0;
  return `tick ${tickValue} | step ${step.toFixed(3)} ms | worst ${worst.toFixed(0)} ms | draw ${draws}`;
}

/**
 * Writes the current overlay text into `element`.
 * @param {{textContent: string}|null|undefined} element
 * @param {{tick: number, medianStepMs: number, drawCalls: number,
 *   worstFrameMs?: number, worstMs?: number, worst?: number}} stats
 */
export function updateOverlay(element, stats) {
  if (!element) return;
  element.textContent = formatOverlay(stats);
}
