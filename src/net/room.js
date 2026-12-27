/**
 * Room authority stub. Card N1 fills this module with host lobby authority and message handling
 * over the room relay.
 *
 * @throws {Error} always until card N1/N3 lands
 */
export function createRoom() {
  throw new Error('not implemented until card N1/N3');
}

/** Aliases kept for card N1 callers that use the authority name. */
export const createRoomAuthority = createRoom;
export const createRoomManager = createRoom;
