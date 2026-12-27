// S1 sim entry point. Only this file imports step.js.
import { createInitialState, hashState } from '../contracts/types.js';
import { createContext, initRound, stepTick } from './step.js';

/**
 * Creates a headless simulation for one round.
 * @param {object} config   a valid SimConfig
 * @returns {{step: (inputs?: (object|null)[], bossCommand?: object|null) => object[],
 *   getState: () => object, snapshot: () => object, hash: () => string}}
 */
export function createSim(config) {
  const state = createInitialState(config);
  const ctx = createContext(config, state);
  initRound(ctx);
  return {
    step: (inputs, bossCommand = null) => stepTick(ctx, inputs, bossCommand),
    getState: () => state,
    snapshot: () => structuredClone(state),
    hash: () => hashState(state),
  };
}
