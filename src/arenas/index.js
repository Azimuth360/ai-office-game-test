// Arena registry. Finished arenas are deep-frozen ArenaDefs; unfinished arena
// files are null stubs that listArenas skips.
import { ENUMS, GRAYBOX_ARENA, deepFreeze } from '../contracts/constants.js';
import mossgear from './mossgear.js';
import tidelock from './tidelock.js';
import cinderkettle from './cinderkettle.js';
import nullspire from './nullspire.js';
import wickwell from './wickwell.js';
import clockloft from './clockloft.js';

const MODULES = { mossgear, tidelock, cinderkettle, nullspire, wickwell, clockloft };
const FINISHED = {};
for (const id of ENUMS.ArenaId) {
  if (id === 'graybox') continue;
  const arena = MODULES[id];
  if (arena !== null && arena !== undefined) FINISHED[id] = deepFreeze(arena);
}

const FINISHED_IDS = deepFreeze(ENUMS.ArenaId.filter((id) => id !== 'graybox' && FINISHED[id] !== undefined));

/**
 * Returns the deep-frozen ArenaDef for a finished arena. 'graybox' returns the
 * contract-owned graybox arena. Unknown and unfinished ids throw a clear error.
 * @param {string} id an ArenaId
 * @returns {object} a deep-frozen ArenaDef
 */
export function getArena(id) {
  if (typeof id !== 'string' || !ENUMS.ArenaId.includes(id)) {
    throw new RangeError(`arenas: unknown arena id "${String(id)}"`);
  }
  if (id === 'graybox') return GRAYBOX_ARENA;
  if (FINISHED[id] === undefined) {
    throw new Error(`arenas: arena "${id}" is not finished yet`);
  }
  return FINISHED[id];
}

/**
 * Finished playable arenas in ArenaId order, without 'graybox'.
 * @returns {string[]} a deep-frozen array of ArenaIds
 */
export function listArenas() {
  return FINISHED_IDS;
}

export default { getArena, listArenas };
