// Small dependency-free room relay: node:http + WebSocket framing + the pure room manager.
// It stores nothing, writes no files, and logs only the listening port and room/connection counts.
import http from 'node:http';
import { randomInt } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import { pathToFileURL } from 'node:url';
import { CLOSE, acceptWebSocket } from './ws-frame.mjs';
import { createRoomManager } from './rooms.mjs';

const SWEEP_INTERVAL_MS = 1000;
const HEARTBEAT_INTERVAL_MS = 15000;
const DEFAULT_PORT = 8787;

/**
 * @typedef {object} RelayOptions
 * @property {() => number} [now]       Clock for the room manager; defaults to performance.now.
 * @property {(handler: () => void, ms: number) => any} [setInterval]  Timer source; defaults to the global one.
 * @property {(timer: any) => void} [clearInterval]  Timer canceller; defaults to the global one.
 * @property {number} [sweepIntervalMs]      Defaults to 1000.
 * @property {number} [heartbeatIntervalMs]  Defaults to 15000.
 * @property {(line: string) => void} [log]  Startup log sink; defaults to console.log.
 */

/**
 * Build the relay HTTP server and its timers without listening.
 * @param {RelayOptions} [options]
 * @returns {{ server: import('node:http').Server, stop: () => void }}
 */
export function createRelay({
  now = () => performance.now(),
  setInterval: setTimer = setInterval,
  clearInterval: clearTimer = clearInterval,
  sweepIntervalMs = SWEEP_INTERVAL_MS,
  heartbeatIntervalMs = HEARTBEAT_INTERVAL_MS,
  log = (line) => console.log(line),
} = {}) {
  const rooms = createRoomManager({ now: () => now(), randomInt: (n) => randomInt(n) });
  /** @type {Map<number, import('./ws-frame.mjs').WebSocketConnection>} */
  const conns = new Map();
  let nextId = 0;

  const apply = (actions) => {
    for (const a of actions) {
      if (Object.hasOwn(a, 'close')) {
        conns.get(a.close)?.close(a.reason === 'bye' ? CLOSE.normal : CLOSE.policy, a.reason);
      } else {
        conns.get(a.to)?.send(a.text);
      }
    }
  };

  const server = http.createServer((req, res) => {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Not Found');
  });

  server.on('upgrade', (req, socket, head) => {
    const id = nextId++;
    const conn = acceptWebSocket(req, socket, head, {
      onMessage: (text) => {
        let actions;
        try {
          actions = rooms.receive(id, text);
        } catch {
          conn.close(CLOSE.policy, 'bad message');
          return;
        }
        apply(actions);
      },
      onClose: () => {
        conns.delete(id);
        apply(rooms.disconnect(id));
      },
    });
    if (!conn) return;
    conns.set(id, conn);
    apply(rooms.connect(id, req.socket.remoteAddress));
  });

  server.on('listening', () => {
    const address = server.address();
    const port = typeof address === 'object' && address !== null ? address.port : DEFAULT_PORT;
    const { rooms: roomCount, connections: connectionCount } = rooms.stats();
    log(`relay listening on port ${port} (rooms ${roomCount}, connections ${connectionCount})`);
  });

  const sweepTimer = setTimer(() => apply(rooms.sweep()), sweepIntervalMs);
  const heartbeatTimer = setTimer(() => {
    for (const conn of conns.values()) conn.heartbeat();
  }, heartbeatIntervalMs);
  sweepTimer?.unref?.();
  heartbeatTimer?.unref?.();

  let stopped = false;
  const stop = () => {
    if (stopped) return;
    stopped = true;
    clearTimer(sweepTimer);
    clearTimer(heartbeatTimer);
    for (const conn of conns.values()) conn.close(CLOSE.goingAway, 'shutdown');
    server.close();
  };

  return { server, stop };
}

const isMain = process.argv[1] !== undefined
  && import.meta.url === pathToFileURL(process.argv[1]).href;

if (isMain) {
  const rawPort = process.argv[2] ?? process.env.PORT ?? String(DEFAULT_PORT);
  const port = Number(rawPort);
  if (!Number.isInteger(port) || port < 0 || port > 65535) {
    console.error('relay: PORT must be an integer between 0 and 65535');
    process.exitCode = 1;
  } else {
    const { server, stop } = createRelay();
    const shutdown = () => { stop(); };
    process.once('SIGINT', shutdown);
    process.once('SIGTERM', shutdown);
    server.on('error', () => {
      console.error('relay: could not listen on that port');
      stop();
      process.exitCode = 1;
    });
    server.listen(port);
  }
}
