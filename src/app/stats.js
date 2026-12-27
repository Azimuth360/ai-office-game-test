// Step-time statistics for the debug overlay. The clock is injected so Node tests can drive it.

const SAMPLE_CAPACITY = 120;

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
  const samples = new Float64Array(SAMPLE_CAPACITY);
  const sorted = new Float64Array(SAMPLE_CAPACITY);
  let writeIndex = 0;
  let size = 0;
  let total = 0;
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
        samples[writeIndex] = Math.max(0, now() - start);
        writeIndex = (writeIndex + 1) % SAMPLE_CAPACITY;
        if (size < SAMPLE_CAPACITY) size += 1;
        total += 1;
      }
    },
    /** @returns {number} median milliseconds across the newest 120 measured updates */
    medianMs() {
      if (size === 0) return 0;
      for (let i = 0; i < size; i += 1) sorted[i] = samples[i];
      for (let i = size; i < SAMPLE_CAPACITY; i += 1) sorted[i] = Infinity;
      sorted.sort();
      const mid = size >> 1;
      return size % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
    },
    /** @returns {number} total number of measured updates */
    count() {
      return total;
    },
  };
}
