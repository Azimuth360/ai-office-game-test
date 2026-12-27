// No-op hazards view (card R3 fills in conveyor, pads, lava, tide and gusts).
import { createNoopView } from './common.js';

/** @param {object} _ctx */
export function createHazardsView(_ctx) {
  return createNoopView('hazards');
}
