// A* over the layered walk grid. Edges follow the B1 arrival rule in the card.
import { PLAYER, TICK_RATE } from '../contracts/constants.js';
import { len2 } from '../contracts/dmath.js';
import { SAFE } from './danger.js';
import { LINK } from './nav.js';

/**
 * Ticks at the far cell of a link, or -1 when the link must not be used.
 * @param {object} nav
 * @param {{at: (cell: number) => number, canStep: (a: number, b: number) => boolean}} view
 * @param {number} slot   cell * 8 + direction
 * @param {number} t      ticks from now at the near cell
 * @param {number} speed  metres per second
 * @returns {number}
 */
export function arrival(nav, view, slot, t, speed) {
  const a = slot >> 3;
  const b = nav.to[slot];
  if (b < 0 || nav.kind[slot] === LINK.RISKY_DROP || !view.canStep(a, b)) return -1;
  const there = t + (nav.len[slot] * TICK_RATE) / speed;
  const deadly = Math.min(view.at(a), view.at(b));
  return deadly !== SAFE && there + 4 >= deadly ? -1 : there;
}

/** Ticks for a link ignoring deadly cells, still refusing missing and risky links. */
function blindArrival(nav, slot, t, speed) {
  const b = nav.to[slot];
  if (b < 0 || nav.kind[slot] === LINK.RISKY_DROP) return -1;
  return t + (nav.len[slot] * TICK_RATE) / speed;
}

/**
 * Per-bot scratch space for searches. Typed arrays are reused with a generation stamp.
 * @param {number} count
 * @returns {object}
 */
export function createWorkspace(count) {
  return {
    count, generation: 0,
    keyStamp: new Uint32Array(count), bestKey: new Float64Array(count),
    timeStamp: new Uint32Array(count), bestTime: new Float64Array(count),
    prevCell: new Int32Array(count), prevStamp: new Uint32Array(count),
    heapKey: [], heapCell: [],
  };
}

function heapPush(ws, key, cell) {
  const keys = ws.heapKey;
  const cells = ws.heapCell;
  let i = keys.length;
  keys.push(key);
  cells.push(cell);
  while (i > 0) {
    const p = (i - 1) >> 1;
    if (keys[p] < key || (keys[p] === key && cells[p] <= cell)) break;
    keys[i] = keys[p];
    cells[i] = cells[p];
    i = p;
  }
  keys[i] = key;
  cells[i] = cell;
}

function heapPop(ws) {
  const keys = ws.heapKey;
  const cells = ws.heapCell;
  const topKey = keys[0];
  const topCell = cells[0];
  const lastKey = keys.pop();
  const lastCell = cells.pop();
  const n = keys.length;
  if (n > 0) {
    let i = 0;
    for (;;) {
      const l = i * 2 + 1;
      if (l >= n) break;
      const r = l + 1;
      let c = l;
      if (r < n && (keys[r] < keys[l] || (keys[r] === keys[l] && cells[r] < cells[l]))) c = r;
      if (lastKey < keys[c] || (lastKey === keys[c] && lastCell <= cells[c])) break;
      keys[i] = keys[c];
      cells[i] = cells[c];
      i = c;
    }
    keys[i] = lastKey;
    cells[i] = lastCell;
  }
  return { key: topKey, cell: topCell };
}

function rebuildPath(ws, start, goal) {
  const path = [];
  let cell = goal;
  while (cell >= 0) {
    path.push(cell);
    if (cell === start) break;
    cell = ws.prevStamp[cell] === ws.generation ? ws.prevCell[cell] : -1;
  }
  path.reverse();
  return path[0] === start ? path : [start];
}

/**
 * Searches from `start` for a cell accepted by `goal`.
 * `mode` is 'time' (priority is arrival time) or 'cost' (priority is nav.cost).
 * Ties break by the lower cell number.
 * @param {object} ws               from createWorkspace
 * @param {object} nav
 * @param {{at: (cell: number) => number, canStep: (a: number, b: number) => boolean}} view
 * @param {number} start
 * @param {number} speed
 * @param {object} opts
 * @param {(cell: number) => boolean} opts.goal
 * @param {'time'|'cost'} [opts.mode]
 * @param {boolean} [opts.ignoreDeadly]
 * @param {(cell: number) => number} [opts.heuristic]  in ticks for 'time', metres for 'cost'
 * @param {number} [opts.startTime]
 * @param {number} [opts.maxCost]
 * @returns {{path: number[], time: number, cost: number}|null}
 */
export function findPath(ws, nav, view, start, speed, opts) {
  if (start < 0 || start >= nav.count) return null;
  const mode = opts.mode === 'time' ? 'time' : 'cost';
  const ignoreDeadly = opts.ignoreDeadly === true;
  const goal = opts.goal;
  const heuristic = opts.heuristic ?? null;
  const t0 = opts.startTime ?? 0;
  const maxCost = opts.maxCost ?? Infinity;
  ws.generation = (ws.generation + 1) >>> 0;
  if (ws.generation === 0) {
    ws.generation = 1;
    ws.keyStamp.fill(0);
    ws.timeStamp.fill(0);
    ws.prevStamp.fill(0);
  }
  const gen = ws.generation;
  ws.heapKey.length = 0;
  ws.heapCell.length = 0;

  const startKey = t0;
  ws.keyStamp[start] = gen;
  ws.bestKey[start] = startKey;
  ws.timeStamp[start] = gen;
  ws.bestTime[start] = t0;
  ws.prevStamp[start] = gen;
  ws.prevCell[start] = -1;
  const h0 = heuristic === null ? 0 : heuristic(start);
  heapPush(ws, startKey + h0, start);

  while (ws.heapKey.length > 0) {
    const { key, cell } = heapPop(ws);
    const f = heuristic === null ? 0 : heuristic(cell);
    if (ws.keyStamp[cell] !== gen || key !== ws.bestKey[cell] + f) continue;
    if (goal(cell)) {
      const cost = mode === 'cost' ? ws.bestKey[cell] : ws.bestTime[cell];
      return { path: rebuildPath(ws, start, cell), time: ws.bestTime[cell], cost };
    }
    const time = ws.bestTime[cell];
    const baseCost = mode === 'cost' ? ws.bestKey[cell] : 0;
    for (let d = 0; d < 8; d++) {
      const slot = cell * 8 + d;
      let there;
      if (ignoreDeadly) there = blindArrival(nav, slot, time, speed);
      else there = arrival(nav, view, slot, time, speed);
      if (there < 0) continue;
      const next = nav.to[slot];
      const edgeCost = nav.cost[slot];
      const nextCost = baseCost + edgeCost;
      if (nextCost > maxCost) continue;
      const nextKey = mode === 'time' ? there : nextCost;
      let keep = false;
      if (ws.keyStamp[next] !== gen) keep = true;
      else if (nextKey < ws.bestKey[next]) keep = true;
      else if (nextKey === ws.bestKey[next]) {
        const prev = ws.prevStamp[next] === gen ? ws.prevCell[next] : -1;
        if (cell < prev) keep = true;
      }
      if (!keep) continue;
      ws.keyStamp[next] = gen;
      ws.bestKey[next] = nextKey;
      ws.timeStamp[next] = gen;
      ws.bestTime[next] = there;
      ws.prevStamp[next] = gen;
      ws.prevCell[next] = cell;
      const h = heuristic === null ? 0 : heuristic(next);
      heapPush(ws, nextKey + h, next);
    }
  }
  return null;
}

/**
 * Finds the nearest cell whose view.at() is SAFE. Falls back to a path ignoring deadly cells
 * when every safe route is cut off, and finally to the reachable cell that stays safe longest.
 * @param {object} ws
 * @param {object} nav
 * @param {object} view
 * @param {number} start
 * @param {number} speed
 * @param {number} [startTime]
 * @returns {{path: number[], time: number, cost: number}|null}
 */
export function findEscape(ws, nav, view, start, speed, startTime = 0) {
  const safe = (cell) => view.at(cell) === SAFE;
  let found = findPath(ws, nav, view, start, speed, {
    goal: safe, mode: 'time', startTime,
  });
  if (found !== null) return found;
  found = findPath(ws, nav, view, start, speed, {
    goal: safe, mode: 'time', startTime, ignoreDeadly: true,
  });
  if (found !== null) return found;
  // No cell is safe at all: walk to the reachable cell that stays deadly latest.
  let bestCell = start;
  let bestAt = view.at(start);
  const seen = new Uint8Array(nav.count);
  const queue = [start];
  seen[start] = 1;
  for (let head = 0; head < queue.length; head++) {
    const cell = queue[head];
    const at = view.at(cell);
    if (at > bestAt || (at === bestAt && cell < bestCell)) {
      bestAt = at;
      bestCell = cell;
    }
    for (let d = 0; d < 8; d++) {
      const slot = cell * 8 + d;
      const next = nav.to[slot];
      if (next < 0 || nav.kind[slot] === LINK.RISKY_DROP || seen[next]) continue;
      seen[next] = 1;
      queue.push(next);
    }
  }
  if (bestCell === start) return { path: [start], time: startTime, cost: 0 };
  // Reconstruct a BFS route to the chosen cell.
  const prev = new Int32Array(nav.count).fill(-1);
  const seen2 = new Uint8Array(nav.count);
  const q = [start];
  seen2[start] = 1;
  for (let head = 0; head < q.length && head < nav.count; head++) {
    const cell = q[head];
    if (cell === bestCell) break;
    for (let d = 0; d < 8; d++) {
      const slot = cell * 8 + d;
      const next = nav.to[slot];
      if (next < 0 || nav.kind[slot] === LINK.RISKY_DROP || seen2[next]) continue;
      seen2[next] = 1;
      prev[next] = cell;
      q.push(next);
    }
  }
  const path = [];
  let cell = bestCell;
  while (cell >= 0) {
    path.push(cell);
    if (cell === start) break;
    cell = prev[cell];
  }
  path.reverse();
  return { path: path[0] === start ? path : [start], time: startTime, cost: 0 };
}

/**
 * Distance in metres between two cells' standing points, horizontally.
 * @param {object} nav
 * @param {number} a
 * @param {number} b
 * @returns {number}
 */
export function cellDistance(nav, a, b) {
  return len2(nav.x[b] - nav.x[a], nav.z[b] - nav.z[a]);
}

/** Speed in metres per second for a player, matching the formula in the card. */
export function speedOf(me, state, characterMove) {
  const ups = Math.min(PLAYER.maxSpeedUps, Math.max(0, me.stats?.speed ?? 0));
  let speed = (PLAYER.speed + PLAYER.speedPerUp * ups) * characterMove;
  if (me.curse && me.curse.kind === 'slowpoke') speed *= 0.5;
  if (me.carryingId !== null && me.carryingId !== undefined) {
    const bomb = state.bombs.find((b) => b.id === me.carryingId);
    if (bomb) {
      if (bomb.variant === 'mini') speed *= 1.05;
      else speed *= [1, 0.85, 0.65][Math.min(3, Math.max(1, bomb.tier)) - 1];
    }
  }
  return Math.max(0.5, speed);
}
