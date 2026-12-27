// Step-time statistics for the debug overlay. The clock is injected so Node tests can drive it.

/**
 * Median of a numeric list. Returns 0 for an empty list and averages the two middle values for even lengths.
 * @param {number[]} values
 * @returns {number}
 */
export function median(values) {
  if (!Array.isArray(values) || values.length === 0) return 0;
  const sorted = values.slice().sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

/** Milliseconds from a browser or injected clock. */
export function defaultNow() {
  return typeof performance !== 'undefined' && typeof performance.now === 'function'
    ? performance.now()
    : 0;
}

/**
 * Times update wrappers and exposes their median.
 * @param {() => number} [now] monotonic milliseconds
 */
export function createStepTimer(now = defaultNow) {
  const samples = [];
  return {
    /**
     * Runs `fn` once and records how long it took.
     * @template T
     * @param {() => T} fn
     * @returns {T}
     */
    measure(fn) {
      const start = now();
      try {
        return fn();
      } finally {
        samples.push(Math.max(0, now() - start));
      }
    },
    /** @returns {number} median milliseconds across every measured update */
    medianMs() {
      return median(samples);
    },
    /** @returns {number} number of measured updates */
    count() {
      return samples.length;
    },
  };
}
