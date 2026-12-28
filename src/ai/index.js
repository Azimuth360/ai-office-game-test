// B1 bot entry point: layered navigation, danger prediction and the basic choice order.
import { createObservation, difficultyFor } from './difficulty.js';
import { botSpeed, decide } from './choice.js';
import { BOT_SOURCES, mapsFor } from './danger.js';
import { ATTACK_TIMINGS, besideBoss, dangerSources } from './boss/index.js';
export { createBossBrain } from './boss/index.js';
import { brace, createNotice, keepFooting, withEdgeRisk } from './launch.js';
import { rivalBias, weightFor } from './personality.js';
import { createWorkspace } from './search.js';
import { createTactics } from './tactics.js';

const SOURCES = Object.freeze([...BOT_SOURCES.map(besideBoss), ...dangerSources]);

const neutralFrame = () => ({ moveX: 0, moveZ: 0, held: 0, pressed: 0 });

/**
 * Wraps the shared danger map so the observation digest sees the boss attack zone.
 * The danger source paints zones; the digest only lists charges, so a small synthetic
 * charge makes a telegraph change the digest without changing what danger.at returns.
 * @param {object} danger
 * @returns {object} a danger-shaped object with setState
 */
function observationDangerFor(danger) {
  let current = null;
  const api = {
    setState(state) { current = state; },
    canStep: (from, to) => danger.canStep(from, to),
    at: (cell) => danger.at(cell),
    blasts() {
      const list = danger.blasts();
      const boss = current && current.boss;
      if (!boss || boss.phase === 'down') return list;
      if (boss.phase !== 'telegraph' && boss.phase !== 'attack') return list;
      const timing = ATTACK_TIMINGS[boss.attack];
      if (!timing) return list;
      const centre = boss.attack === 'waxSpit' ? boss.targetPos : boss.pos;
      if (!centre) return list;
      return [...list, {
        id: -1, tick: 0, radius: timing.radius, tier: 1, variant: 'standard',
        spots: [{ x: centre.x, y: centre.y, z: centre.z }],
      }];
    },
  };
  return api;
}

/**
 * Creates a bot for one seat.
 * @param {object} args
 * @param {number} args.playerId
 * @param {string} args.difficulty   easy, normal or hard
 * @param {number} args.seed
 * @param {object} args.arena        an ArenaDef
 * @returns {{think: (state: object) => object}}
 */
export function createBot({ playerId, difficulty, seed, arena }) {
  const maps = mapsFor(arena, SOURCES);
  const { nav } = maps;
  const danger = withEdgeRisk(nav, maps.danger);
  const observationDanger = observationDangerFor(danger);
  const config = difficultyFor(difficulty);
  const observation = createObservation(observationDanger, nav, config);
  const notice = createNotice(config.reaction);
  const ws = createWorkspace(nav.count);
  const rngHolder = { rng: (seed ?? 0) >>> 0 };
  const tactics = createTactics({ difficulty, seed: rngHolder.rng });
  const memory = {
    waitSince: 0, waitedAt: -1e9, roam: -1, roamUntil: 0, route: null, routeUntil: 0, routeVersion: -1, fetched: new Map(),
  };
  let lastFrame = neutralFrame();

  return {
    /**
     * One bot tick. Returns a valid InputFrame and never writes to the state.
     * @param {object} state   live SimState
     * @returns {{moveX: number, moveZ: number, held: number, pressed: number}}
     */
    think(state) {
      if (!state) return neutralFrame();
      if ((state.tick + playerId) % 2 !== 0) {
        const repeated = {
          moveX: lastFrame.moveX, moveZ: lastFrame.moveZ, held: lastFrame.held, pressed: 0,
        };
        lastFrame = repeated;
        return repeated;
      }

      danger.update(state);
      observationDanger.setState(state);
      observation.observe(state);
      const own = (blast) => state.bombs.some((b) => b.id === blast.id && b.ownerId === playerId);
      const noticed = notice(state, danger.blasts()).filter((b) => tactics.limits.bracesForAll || own(b));
      const me = state.players?.[playerId];
      if (!me || !me.active || !me.alive || me.hearts <= 0) {
        lastFrame = neutralFrame();
        return lastFrame;
      }
      const start = nav.cellAt(me.pos);
      const speed = botSpeed(me, state);
      const frame = decide({
        nav, danger, view: observation.view, ws, state, me, playerId, start, speed, rngHolder, tactics, memory, difficulty,
        weights: weightFor(me.charId),
        bias: (rival) => rivalBias(state, me, rival),
      });
      const valid = {
        moveX: Number.isFinite(frame.moveX) ? frame.moveX : 0,
        moveZ: Number.isFinite(frame.moveZ) ? frame.moveZ : 0,
        held: (frame.held ?? 0) >>> 0,
        pressed: (frame.pressed ?? 0) >>> 0,
      };
      const d = Math.sqrt(valid.moveX * valid.moveX + valid.moveZ * valid.moveZ);
      if (d > 1) {
        valid.moveX /= d;
        valid.moveZ /= d;
      }
      const stick = brace(nav, noticed, state, me, { x: valid.moveX, z: valid.moveZ }, speed);
      const kept = keepFooting(nav, state, me, stick, speed);
      valid.moveX = kept.x;
      valid.moveZ = kept.z;
      lastFrame = valid;
      return valid;
    },
  };
}
