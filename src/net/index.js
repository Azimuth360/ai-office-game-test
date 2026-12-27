/**
 * Net lane entry point. It exports only the two factories that couch play uses today.
 *
 * IMPORTANT FOR CARD J1: NEVER call pressBuffer.reset() on window blur, because that would desync
 * online players. reset() is only for a tick every peer shares, such as a new match. The graybox
 * in src/boot and src/main.js does reset on blur; do not copy that.
 */
export { createLocalTransport } from './local-transport.js';
export { createPressBuffer } from './press-buffer.js';
