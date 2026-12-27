/**
 * One WebSocket relay connection with injected browser parts.
 *
 * This module never opens anything by itself: the socket is created when createRelaySocket is called.
 * Only the state that the online client needs is exposed: send a protocol message and close silently.
 * A socket that cannot be created, or that does not open in time, is reported as lost. The closed
 * callback fires at most once, never synchronously from createRelaySocket and never after close().
 */

/** Milliseconds a new socket has to open before it counts as lost. */
const OPEN_TIMEOUT_MS = 8000;

/**
 * Opens one relay socket.
 *
 * @param {object} options
 * @param {string} options.url Relay address handed to the WebSocket constructor.
 * @param {Function} [options.WebSocket] WebSocket constructor; defaults to the browser one.
 * @param {(run: () => void, ms: number) => any} [options.setTimeout] Timer source.
 * @param {(timer: any) => void} [options.clearTimeout] Timer canceller.
 * @param {() => void} [options.onOpen] Called once when the socket opens.
 * @param {(text: any) => void} [options.onText] Called for each text message.
 * @param {(reason: string) => void} [options.onClosed] Called once when the socket ends unexpectedly.
 * @returns {{send: (msg: object) => void, close: () => void}} The relay socket handle.
 */
export function createRelaySocket({
  url,
  WebSocket: Socket = globalThis.WebSocket,
  setTimeout: startTimer = (run, ms) => globalThis.setTimeout(run, ms),
  clearTimeout: stopTimer = (timer) => globalThis.clearTimeout(timer),
  onOpen = () => {},
  onText = () => {},
  onClosed = () => {},
} = {}) {
  /** @type {any} */
  let socket = null;
  let openTimer = null;
  let lostTimer = null;
  let opened = false;
  let ended = false;

  /** Removes every handler and timer that this handle installed. */
  function clean() {
    if (openTimer !== null) {
      stopTimer(openTimer);
      openTimer = null;
    }
    if (lostTimer !== null) {
      stopTimer(lostTimer);
      lostTimer = null;
    }
    if (socket !== null) {
      socket.onopen = null;
      socket.onmessage = null;
      socket.onclose = null;
      socket.onerror = null;
    }
  }

  /** Closes the underlying socket, if it exists, without allowing a close event through. */
  function closeUnderlying() {
    if (socket === null || typeof socket.close !== 'function') return;
    try {
      socket.close();
    } catch {
      // already closing or closed
    }
  }

  /** Ends without a user close. The callback is never run twice nor after close(). */
  function lose(reason, fromEvent = false) {
    if (ended) return;
    ended = true;
    clean();
    if (!fromEvent) closeUnderlying();
    onClosed(reason);
  }

  /** Sends one JSON protocol message. Nothing happens unless the socket is open. */
  function send(msg) {
    if (ended || socket === null || socket.readyState !== 1) return;
    let text;
    try {
      text = JSON.stringify(msg);
    } catch {
      return;
    }
    if (typeof text !== 'string') return;
    try {
      socket.send(text);
    } catch {
      // A socket can close between the readyState check and the send.
    }
  }

  /** Closes the socket without a closed callback. Safe to repeat. */
  function close() {
    if (ended) return;
    ended = true;
    clean();
    closeUnderlying();
  }

  try {
    if (typeof Socket !== 'function') throw new TypeError('createRelaySocket: no WebSocket');
    socket = new Socket(url);
  } catch {
    // A constructor fault is reported on the next turn, never inside createRelaySocket.
    lostTimer = startTimer(() => {
      lostTimer = null;
      if (ended) return;
      ended = true;
      clean();
      onClosed('lost');
    }, 0);
    return { send, close };
  }

  socket.onopen = () => {
    if (ended || opened) return;
    opened = true;
    if (openTimer !== null) {
      stopTimer(openTimer);
      openTimer = null;
    }
    onOpen();
  };

  socket.onmessage = (event) => {
    if (ended) return;
    onText(typeof event === 'string' ? event : event?.data);
  };

  socket.onclose = (event) => {
    if (ended) return;
    const raw = typeof event === 'string' ? event : event?.reason;
    const reason = typeof raw === 'string' && raw.length > 0 ? raw : 'lost';
    lose(reason, true);
  };

  socket.onerror = () => {};

  openTimer = startTimer(() => {
    openTimer = null;
    if (ended || opened) return;
    lose('lost');
  }, OPEN_TIMEOUT_MS);

  return { send, close };
}
