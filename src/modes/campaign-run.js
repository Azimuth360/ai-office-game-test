// Campaign run hook. M1 provides the pass-through stub; C1 replaces this module.

/**
 * Creates the campaign run state for one match.
 *
 * The match calls this module only in campaign mode. It uses every field returned by
 * setupRound() to build the round's sim, creates the objective from the returned
 * objective, forwards each tick's state and events to onTick(), and calls finish() once
 * at matchEnd. Events returned by finish() are [type, payload] pairs and are emitted by
 * the match after match_end. The M1 stub passes the base through and returns no extras.
 *
 * @param {object} config The validated MatchConfig.
 * @returns {{
 *   setupRound: (round: number, base: object) => object,
 *   onTick: (state: object, events: object[]) => void,
 *   finish: (result: object) => {medals: string[], events: [string, object][]}
 * }} The campaign run hooks.
 */
export function createCampaignRun(config) {
  return {
    /**
     * Adjusts the round setup. The base is
     * `{ arena, slots, rules, boss: null, objective: { kind: 'lastStanding', target: 1, clockTicks: 0 } }`.
     * @param {number} round The round number, starting at 1.
     * @param {object} base The match's base round setup.
     * @returns {object} The round setup the match will use.
     */
    setupRound(round, base) {
      return base;
    },
    /**
     * Observes each tick of the match. The stub does nothing.
     * @param {object} state The current SimState.
     * @param {object[]} events This update's events.
     * @returns {void}
     */
    onTick(state, events) {},
    /**
     * Finishes the run at matchEnd. The stub awards no medals and emits no events.
     * @param {object} result The MatchResult being assembled.
     * @returns {{medals: string[], events: [string, object][]}} Medals and extra events.
     */
    finish(result) {
      return { medals: [], events: [] };
    },
  };
}
