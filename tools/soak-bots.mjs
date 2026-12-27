#!/usr/bin/env node
// Hard-against-Easy bot soak: 192 real, headless, two-bot matches with fixed seeds.
//
//   node tools/soak-bots.mjs [--matches 192] [--jobs N] [--json PATH] [--help]
//
// Plan      Every arena from listArenas(), first to 3 rounds, chaos 0. Each arena gets the same number of seat-swapped
//           pairs, so Hard sits on seat 0 and seat 1 equally often. Pairs that do not divide evenly go one each to the
//           first arenas in listArenas() order. Match m on an arena uses seed (index in ENUMS.ArenaId) * 1000 + m + 1,
//           so finishing a new arena never changes the seeds of the others.
// Pass bar  Exit 0 only if Hard wins at least 65% of all matches (125 of 192; draws and timeouts are not wins) and
//           there are no walk-offs. Exit 1 if the bar is missed, 2 if the tool itself fails.
// Output    stdout and the JSON file depend only on the code and the seeds. Wall time goes to stderr.
//
// Walk-off  A bot that dies by leaving the arena (KO cause `ringOut`) or by falling into lava (KO cause `hazard`)
//           although nothing had pushed it. The events alone cannot say this: `byId: null` also covers a bot blasted
//           out by its own bomb, and gusts, bomb hops and collapsing floors have no event that names the player. So
//           every tick a tracker reads the events and the state and remembers the last outside push:
//             blast      player_knocked: any shockwave, its own bomb included
//             pad        player_launched: a bounce pad
//             bombHop    the action turned `launched` with neither event: it landed on a resting bomb
//             debris     debris_hit that touches the body
//             pillar     moved farther in one tick than any speed allows: a toppling pillar shoved it aside
//             gust, tide, conveyor   inside the active hazard box
//             floorLost  a bridge or walkway it stood on collapsed
//           The push is forgotten once the bot has itself under control again: grounded, not stunned, outside those
//           hazards, and either standing still or moving where its stick points. A fall with no push left is a
//           walk-off. Every fall is counted under its push, so nothing is dropped silently.
import { realpathSync, writeFileSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { pathToFileURL } from 'node:url';
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { createBot } from '../src/ai/index.js';
import { getArena, listArenas } from '../src/arenas/index.js';
import { DEBRIS, DT, ENUMS, MAX_SLOTS, PLAYER, SHOCKWAVE } from '../src/contracts/constants.js';
import { len2 } from '../src/contracts/dmath.js';
import { boxDistanceXZ, createInputFrame, createMatchRules, createSlots, hashState } from '../src/contracts/types.js';
import { createMatch } from '../src/modes/index.js';
import { createSim } from '../src/sim/index.js';

export const DEFAULT_MATCHES = 192;
export const HARD_WIN_RATE = 0.65;
/** A match that has not ended after this many updates counts as a timeout. The longest known match takes 32,000. */
export const MAX_UPDATES = 100000;
const ROUNDS_TO_WIN = 3;
const MAX_JOBS = 8; // by default. Other work shares the machine
const WIND = ['gust', 'tide', 'conveyor'];
const FALLS = ['ringOut', 'hazard'];

export const HELP = `Usage: node tools/soak-bots.mjs [options]

Plays Hard against Easy bots on every finished arena and checks the ${HARD_WIN_RATE * 100}% bar.

  --matches N   total matches, an even number (default ${DEFAULT_MATCHES})
  --jobs N      worker threads (default: CPU threads, at most ${MAX_JOBS}). Does not change the result
  --json PATH   also write the full report to PATH
  --help        show this text

Exit code: 0 bar met and no walk-offs, 1 bar missed, 2 tool failure.`;

/** @returns {{help: boolean, matches: number, jobs: number, json: string|null}} */
export function parseSoakArgs(argv) {
  const options = { help: false, matches: DEFAULT_MATCHES, jobs: Math.min(MAX_JOBS, availableParallelism()), json: null };
  for (let i = 0; i < argv.length; i++) {
    const name = argv[i];
    if (name === '--help' || name === '-h') { options.help = true; continue; }
    if (!['--matches', '--jobs', '--json'].includes(name)) throw new Error(`unknown option "${name}"`);
    const value = argv[++i];
    if (value === undefined || value.startsWith('--')) throw new Error(`${name} needs a value`);
    if (name === '--json') { options.json = value; continue; }
    if (!/^[1-9]\d*$/.test(value)) throw new Error(`${name} needs a whole number above 0, got "${value}"`);
    options[name.slice(2)] = Number(value);
  }
  if (options.matches % 2 !== 0) throw new Error('--matches must be even, because seats are swapped in pairs');
  return options;
}

/** @returns {{arenaId: string, seed: number, hardSeat: 0|1}[]} the fixed match list */
export function planMatches(arenas, total) {
  if (arenas.length === 0) throw new Error('listArenas() is empty');
  const pairs = total / 2;
  return arenas.flatMap((arenaId, i) => {
    const count = 2 * (Math.floor(pairs / arenas.length) + (i < pairs % arenas.length ? 1 : 0));
    return Array.from({ length: count }, (_, m) => ({
      arenaId, seed: ENUMS.ArenaId.indexOf(arenaId) * 1000 + m + 1, hardSeat: m % 2,
    }));
  });
}

const inBox = (box, p) => p.x >= box.min.x && p.x <= box.max.x && p.y >= box.min.y - 1e-6 && p.y <= box.max.y + 1e-6
  && p.z >= box.min.z && p.z <= box.max.z;

/** True when a grounded body moves the way its own stick points, or stands still. */
export function isUnderControl(player, stick) {
  if (!player.grounded || player.stunTicks > 0) return false;
  const speed = len2(player.vel.x, player.vel.z);
  if (speed < 0.1) return true;
  const push = len2(stick.moveX, stick.moveZ);
  if (push < 0.1) return false; // sliding
  return player.vel.x * stick.moveX + player.vel.z * stick.moveZ >= 0.95 * speed * push;
}

/**
 * Remembers per player what last pushed it. Make a new one every round.
 * @param {object} arena   the ArenaDef
 * @returns {{update: (state: object, events: object[], sticks: object[]) => void, pushOf: (id: number) => string|null}}
 */
export function createPushTracker(arena) {
  const pushes = new Map();
  const before = new Map(); // last tick's position, action and footing
  const wind = arena.hazards.filter((h) => WIND.includes(h.kind));
  const decks = new Map(arena.solids.filter((s) => s.destructible).map((s) => [s.id, s]));

  function pushNow(p, state, events) {
    const last = before.get(p.id);
    if (events.some((e) => e.type === 'player_knocked' && e.playerId === p.id)) return 'blast';
    if (events.some((e) => e.type === 'player_launched' && e.playerId === p.id)) return 'pad';
    if (p.action === 'launched' && last && last.action !== 'launched') return 'bombHop';
    if (last && len2(p.pos.x - last.x, p.pos.z - last.z) > SHOCKWAVE.maxSpeed * DT * 1.5) return 'pillar';
    const lost = events.some((e) => e.type === 'solid_changed' && e.status === 'gone' && last?.grounded
      && decks.has(e.solidId) && Math.abs(decks.get(e.solidId).max.y - last.y) < PLAYER.stepHeight
      && boxDistanceXZ(decks.get(e.solidId), last.x, last.z) < PLAYER.radius);
    if (lost) return 'floorLost';
    // The event gives where the piece is after its move, so allow for one tick of flight.
    const reach = PLAYER.radius + DEBRIS.radius;
    if (events.some((e) => e.type === 'debris_hit' && len2(e.pos.x - p.pos.x, e.pos.z - p.pos.z) <= reach + e.speed * DT
      && e.pos.y >= p.pos.y - 0.5 && e.pos.y <= p.pos.y + PLAYER.height + 0.5)) return 'debris';
    const blowing = wind.find((h) => (h.periodTicks === 0 || state.tick % h.periodTicks < h.activeTicks) && inBox(h, p.pos));
    return blowing ? blowing.kind : null;
  }

  return {
    update(state, events, sticks) {
      for (const p of state.players) {
        if (!p.active) continue;
        const push = pushNow(p, state, events);
        if (push !== null) pushes.set(p.id, push);
        else if (isUnderControl(p, sticks[p.id] ?? createInputFrame())) pushes.delete(p.id);
        before.set(p.id, { x: p.pos.x, y: p.pos.y, z: p.pos.z, action: p.action, grounded: p.grounded });
      }
    },
    pushOf: (id) => pushes.get(id) ?? null,
  };
}

const add = (counts, key, n = 1) => { counts[key] = (counts[key] ?? 0) + n; };

/** Plays one match. Pure: the same job always gives the same report. */
export function playMatch({ arenaId, seed, hardSeat }, maxUpdates = MAX_UPDATES) {
  const slots = createSlots(['bot', 'bot'], 'easy');
  slots[hardSeat].difficulty = 'hard';
  const sticks = [];
  const spyBot = (options) => {
    const bot = createBot(options);
    return { think(state) { return (sticks[options.playerId] = bot.think(state)); } };
  };
  const match = createMatch({
    mode: 'battle', teamMode: 'ffa', arenaId, seed, slots, roundsToWin: ROUNDS_TO_WIN,
    campaignId: null, stage: 0, rules: createMatchRules({ chaos: 0 }),
  }, { createSim, createBot: spyBot, getArena });

  const report = { arenaId, seed, hardSeat, winner: 'timeout', updates: 0, deaths: {}, falls: {}, walkOffs: [] };
  let tracker = createPushTracker(match.getArena());
  while (match.getResult() === null && report.updates < maxUpdates) {
    const events = match.update(Array.from({ length: MAX_SLOTS }, () => createInputFrame()));
    report.updates += 1;
    if (events.some((e) => e.type === 'match_phase' && e.phase === 'intro')) {
      tracker = createPushTracker(match.getArena());
      sticks.length = 0;
    }
    const state = match.getState();
    tracker.update(state, events, sticks);
    for (const e of events) {
      if (e.type !== 'player_ko') continue;
      const credit = e.byId === null ? 'uncredited' : 'credited';
      add(report.deaths, `${e.cause}, ${credit}`);
      if (!FALLS.includes(e.cause)) continue;
      const push = tracker.pushOf(e.playerId);
      add(report.falls, push ?? 'walkOff');
      if (push === null) {
        report.walkOffs.push({
          arenaId, seed, round: match.getView().round, tick: e.tick, cause: e.cause,
          bot: e.playerId === hardSeat ? 'hard' : 'easy', pos: e.pos,
        });
      }
    }
  }
  if (match.getResult() !== null) {
    const id = match.getView().matchWinnerId;
    report.winner = id === null ? 'draw' : id === hardSeat ? 'hard' : 'easy';
  }
  match.dispose();
  return report;
}

const emptyRow = (arenaId) => ({
  arenaId, matches: 0, hard: 0, easy: 0, draws: 0, timeouts: 0, hardSeat0: 0, longest: 0, deaths: {}, falls: {}, walkOffs: 0,
});

/** Adds up match reports, per arena and in total, and applies the bar. */
export function summarizeSoak(reports) {
  const total = emptyRow('total');
  const arenas = new Map();
  for (const r of reports) {
    if (!arenas.has(r.arenaId)) arenas.set(r.arenaId, emptyRow(r.arenaId));
    for (const row of [arenas.get(r.arenaId), total]) {
      row.matches += 1;
      row[{ hard: 'hard', easy: 'easy', draw: 'draws', timeout: 'timeouts' }[r.winner]] += 1;
      if (r.winner === 'hard' && r.hardSeat === 0) row.hardSeat0 += 1;
      row.longest = Math.max(row.longest, r.updates);
      row.walkOffs += r.walkOffs.length;
      for (const key of ['deaths', 'falls']) for (const [k, n] of Object.entries(r[key])) add(row[key], k, n);
    }
  }
  const needed = Math.ceil(HARD_WIN_RATE * total.matches - 1e-9);
  return {
    pass: total.matches > 0 && total.hard >= needed && total.walkOffs === 0,
    needed, total, arenas: [...arenas.values()],
    walkOffs: reports.flatMap((r) => r.walkOffs),
    fingerprint: hashState(reports),
  };
}

const counts = (o) => Object.keys(o).sort().map((k) => `${k} ${o[k]}`).join('; ') || 'none';

/** @returns {string} the text printed on stdout */
export function formatSoak(s) {
  const row = (r) => `${r.arenaId.padEnd(13)}${[r.matches, r.hard, r.easy, r.draws, r.timeouts, r.walkOffs, r.longest]
    .map((v) => String(v).padStart(9)).join('')}`;
  const rate = ((100 * s.total.hard) / Math.max(1, s.total.matches)).toFixed(1);
  return [
    `${s.pass ? 'PASS' : 'FAIL'}: Hard won ${s.total.hard} of ${s.total.matches} (${rate}%), needs ${s.needed}. `
      + `Walk-offs: ${s.total.walkOffs}, needs 0. Fingerprint ${s.fingerprint}.`,
    '',
    `${'arena'.padEnd(13)}${['matches', 'hard', 'easy', 'draws', 'timeouts', 'walkOffs', 'longest'].map((h) => h.padStart(9)).join('')}`,
    ...s.arenas.map(row),
    row(s.total),
    '',
    `Hard wins on seat 0: ${s.total.hardSeat0}, on seat 1: ${s.total.hard - s.total.hardSeat0}`,
    ...[...s.arenas, s.total].flatMap((r) => [
      `${r.arenaId}: deaths: ${counts(r.deaths)}`, `${r.arenaId}: falls by last push: ${counts(r.falls)}`,
    ]),
    ...s.walkOffs.map((w) => `walk-off: ${w.bot} on ${w.arenaId}, seed ${w.seed}, round ${w.round}, tick ${w.tick}, `
      + `${w.cause} at ${['x', 'y', 'z'].map((k) => w.pos[k].toFixed(2)).join(', ')}`),
  ].join('\n');
}

/** Plays every job on worker threads. Reports come back in job order, so the thread count changes nothing. */
export function playAll(jobs, threads) {
  const reports = new Array(jobs.length);
  let next = 0;
  const runWorker = () => new Promise((resolve, reject) => {
    const worker = new Worker(new URL(import.meta.url), { workerData: { soakBots: true } });
    const feed = () => {
      if (next >= jobs.length) { worker.terminate().then(() => resolve(), reject); return; }
      const index = next++;
      worker.postMessage({ index, job: jobs[index] });
    };
    worker.on('error', reject);
    worker.on('message', ({ index, report }) => { reports[index] = report; feed(); });
    feed();
  });
  return Promise.all(Array.from({ length: Math.min(threads, jobs.length) }, runWorker)).then(() => reports);
}

async function main() {
  const started = performance.now();
  const options = parseSoakArgs(process.argv.slice(2));
  if (options.help) { console.log(HELP); return 0; }
  const summary = summarizeSoak(await playAll(planMatches(listArenas(), options.matches), options.jobs));
  console.log(formatSoak(summary));
  if (options.json !== null) writeFileSync(options.json, `${JSON.stringify(summary, null, 2)}\n`);
  console.error(`Wall time ${((performance.now() - started) / 1000).toFixed(1)} s on ${options.jobs} threads`);
  return summary.pass ? 0 : 1;
}

if (!isMainThread && workerData?.soakBots === true) {
  parentPort.on('message', ({ index, job }) => parentPort.postMessage({ index, report: playMatch(job) }));
} else if (isMainThread && process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  main().then((code) => { process.exitCode = code; }, (error) => {
    console.error(`soak-bots: ${error.message}`);
    process.exitCode = 2;
  });
}
