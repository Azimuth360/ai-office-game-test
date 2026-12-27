/**
 * Online client stub. Card N3 fills this directory with the WebSocket path, WebRTC fallback and
 * connection quality measurement. Couch play never imports this module.
 *
 * @throws {Error} always until card N1/N3 lands
 */
export function createOnlineClient() {
  throw new Error('not implemented until card N1/N3');
}

/** Aliases kept for card N3 callers. */
export const createNetClient = createOnlineClient;
export const createClient = createOnlineClient;
