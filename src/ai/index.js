// B1 bot entry point: layered navigation, danger prediction and the basic choice order.
import { createObservation, difficultyFor } from './difficulty.js';
import { botSpeed, decide } from './choice.js';
import { BOT_SOURCES, mapsFor } from './danger.js';
import { dangerSources } from './boss/index.js';
import { brace, createNotice, keepFooting, withEdgeRisk } from './launch.js';
import { rivalBias, weightFor } from './personality.js';
import { createWorkspace } from './search.js';
import { createTactics } from './tactics.js';

const SOURCES = Object.freeze([...BOT_SOURCES, ...dangerSources]);

const neutralFrame = () => ({ moveX: 0, moveZ: 0, held: 0, pressed: 0 });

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
  const config = difficultyFor(difficulty);
  const observation = createObservation(danger, nav, config);
  const notice = createNotice(config.reaction);
  const ws = createWorkspace(nav.count);
  const rngHolder = { rng: (seed ?? 0) >>> 0 };
  const tactics = createTactics({ difficulty, seed: rngHolder.rng });
  const memory = { waitSince: 0, waitedAt: -1e9, roam: -1, roamUntil: 0, route: null, routeUntil: 0, routeVersion: -1 };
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
        nav, danger, view: observation.view, ws, state, me, playerId, start, speed, rngHolder, tactics, memory,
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

/**
 * Creates the boss brain stub. It idles with a valid BossCommand.
 * @param {object} args
 * @param {number} args.seed
 * @param {object} args.arena
 * @param {object|null} [args.boss]
 * @returns {{think: (state: object) => object}}
 */
export function createBossBrain({ seed: _seed, arena: _arena, boss: _boss = null }) {
  return {
    /**
     * @param {object} _state
     * @returns {{moveX: number, moveZ: number, attack: string|null, targetPos: null}}
     */
    think(_state) {
      return { moveX: 0, moveZ: 0, attack: null, targetPos: null };
    },
  };
}
