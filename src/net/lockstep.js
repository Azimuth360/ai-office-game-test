/**
 * Lockstep core stub. Card N1 fills this module with input queues per seat, delay, stalls,
 * resending, hash comparison and dropping a seat at an agreed tick.
 *
 * @throws {Error} always until card N1/N3 lands
 */
export function createLockstep() {
  throw new Error('not implemented until card N1/N3');
}

/** Alias kept for card N1 callers that use the longer factory name. */
export const createLockstepCore = createLockstep;
