// No-op pickups view (card R3 fills in pickup visuals).
import { createNoopView } from './common.js';

/** @param {object} _ctx */
export function createPickupsView(_ctx) {
  return createNoopView('pickups');
}
