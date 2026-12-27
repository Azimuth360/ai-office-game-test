// Audio adapter for the battle app. Every call is guarded so missing, partial or broken audio
// never stops a frame. The audio lane owns all sound and scheduling; this only forwards calls.

/**
 * Wraps an AudioSystem (or null) with the small set of calls battle.js makes.
 * With no audio every method is a no-op. Music is forwarded only when the requested state changes.
 *
 * @param {import('../contracts/interfaces.js').AudioSystem|null|undefined} audio
 * @returns {{
 *   update: () => void,
 *   handleEvents: (events: object[], state: object) => void,
 *   setMusic: (state: string) => void,
 *   setArena: (arenaId: string) => void,
 *   playCue: (name: string, data?: object) => void,
 *   setVolume: (bus: 'music'|'sfx', value: number) => void,
 *   setMuted: (muted: boolean) => void,
 *   setNightMode: (on: boolean) => void,
 *   dispose: () => void,
 * }} guarded sound controller
 */
export function createSound(audio) {
  const target = audio && (typeof audio === 'object' || typeof audio === 'function') ? audio : null;
  let disposed = false;
  /** @type {string|null} */
  let lastMusic = null;

  /**
   * Calls one AudioSystem method when it exists, swallowing every error.
   *
   * @param {string} method method name on the AudioSystem
   * @param {...*} args method arguments
   * @returns {*} the method result, or undefined
   */
  function call(method, ...args) {
    if (disposed || target === null) return undefined;
    try {
      const fn = target[method];
      if (typeof fn !== 'function') return undefined;
      return fn.apply(target, args);
    } catch {
      return undefined;
    }
  }

  return {
    /** Runs the lookahead scheduler once. */
    update() {
      call('update');
    },

    /**
     * Forwards one match frame's events and current state.
     *
     * @param {object[]} events events that the UI also receives
     * @param {object} state current SimState
     * @returns {void}
     */
    handleEvents(events, state) {
      call('handleEvents', events, state);
    },

    /**
     * Changes the music state only when the requested state differs from the last one.
     *
     * @param {string} state a MusicState
     * @returns {void}
     */
    setMusic(state) {
      if (state === lastMusic) return;
      lastMusic = state;
      call('setMusic', state);
    },

    /**
     * Tells audio which arena is loaded.
     *
     * @param {string} arenaId an ArenaId
     * @returns {void}
     */
    setArena(arenaId) {
      call('setArena', arenaId);
    },

    /**
     * Plays a non-event menu or lobby cue.
     *
     * @param {string} name cue name
     * @param {object} [data] optional cue data
     * @returns {void}
     */
    playCue(name, data) {
      call('playCue', name, data);
    },

    /**
     * Sets one bus volume.
     *
     * @param {'music'|'sfx'} bus bus name
     * @param {number} value volume 0..1
     * @returns {void}
     */
    setVolume(bus, value) {
      call('setVolume', bus, value);
    },

    /**
     * Turns mute on or off.
     *
     * @param {boolean} muted mute flag
     * @returns {void}
     */
    setMuted(muted) {
      call('setMuted', muted);
    },

    /**
     * Turns night mode on or off.
     *
     * @param {boolean} on night mode flag
     * @returns {void}
     */
    setNightMode(on) {
      call('setNightMode', on);
    },

    /** Disposes the underlying audio once. */
    dispose() {
      if (disposed) return;
      disposed = true;
      if (target === null) return;
      try {
        if (typeof target.dispose === 'function') target.dispose();
      } catch {
        // Disposing audio must never stop the game.
      }
    },
  };
}

export default createSound;
