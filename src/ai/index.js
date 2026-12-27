// B1 bot entry point: layered navigation, danger prediction and the basic choice order.
import { createObservation, difficultyFor } from './difficulty.js';
import { botSpeed, decide } from './choice.js';
import { DANGER_SOURCES, mapsFor } from './danger.js';
import { dangerSources } from './boss/index.js';
import { createWorkspace } from './search.js';

const SOURCES = Object.freeze([...DANGER_SOURCES, ...dangerSources]);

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
  const { nav, danger } = mapsFor(arena, SOURCES);
  const config = difficultyFor(difficulty);
  const observation = createObservation(danger, nav, config);
  const ws = createWorkspace(nav.count);
  const rngHolder = { rng: (seed ?? 0) >>> 0 };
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
      const me = state.players?.[playerId];
      if (!me || !me.active || !me.alive || me.hearts <= 0) {
        lastFrame = neutralFrame();
        return lastFrame;
      }
      const start = nav.cellAt(me.pos);
      const speed = botSpeed(me, state);
      const frame = decide({
        nav, danger, view: observation.view, ws, state, me, playerId, start, speed, rngHolder,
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
