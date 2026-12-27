// No-op boss view (card R5 fills in the boss rig and telegraphs).
import { createNoopView } from './common.js';

/** @param {object} _ctx */
export function createBossView(_ctx) {
  return createNoopView('boss');
}
