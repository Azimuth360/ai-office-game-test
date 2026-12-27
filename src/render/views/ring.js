// No-op ring view (card R3 fills in the shrinking ring wall).
import { createNoopView } from './common.js';

/** @param {object} _ctx */
export function createRingView(_ctx) {
  return createNoopView('ring');
}
