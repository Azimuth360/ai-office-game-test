// Audio music stub for card A1. Card A2 replaces this with the look-ahead scheduler,
// patterns, instruments and stings. Until then every method is a safe no-op.

/**
 * Creates a silent music backend. It creates no audio nodes, so the A1 mix graph
 * and its node-count guarantees are unaffected.
 *
 * @param {{ ctx?: BaseAudioContext|null, output?: AudioNode|null }} [options]
 * @returns {{ setState: (state: string) => void, update: () => void, getStats: () => object, dispose: () => void }}
 */
export function createMusic(options = {}) {
  const { ctx = null, output = null } = options ?? {};
  void ctx;
  void output;
  let state = 'silent';
  let disposed = false;
  return {
    setState(next) {
      if (disposed || typeof next !== 'string') return;
      state = next;
    },
    update() {},
    getStats() {
      return { state, playing: false, voices: 0 };
    },
    dispose() {
      disposed = true;
    },
  };
}

export default createMusic;
