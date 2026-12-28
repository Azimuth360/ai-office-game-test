// The boss attack danger source: deadly discs while an attack is winding up or running.
import { BOSS } from '../../contracts/constants.js';
import { ATTACK_TIMINGS, BOSS_ATTACK_HEIGHT } from './table.js';

/**
 * Reports the area of a boss attack as a disc that becomes deadly when the attack starts.
 * Round the boss for slam and spin, round targetPos for waxSpit. The danger map adds the
 * player radius to a zone radius, exactly as the sim's inAttackArea does.
 * @param {object} state
 * @param {object} sink
 * @returns {void}
 */
export function bossSource(state, sink) {
  const boss = state.boss;
  if (!boss || boss.phase === 'down') return;
  if (boss.phase !== 'telegraph' && boss.phase !== 'attack') return;
  const timing = ATTACK_TIMINGS[boss.attack];
  if (!timing) return;
  let centre = boss.pos;
  if (boss.attack === 'waxSpit') {
    if (!boss.targetPos) return;
    centre = boss.targetPos;
  }
  let tick;
  if (boss.phase === 'attack') {
    tick = state.tick;
  } else {
    const remaining = timing.telegraphTicks - boss.phaseTicks;
    tick = state.tick + (remaining > 0 ? remaining : 1);
  }
  sink.zone({
    tick,
    min: { x: centre.x, y: centre.y - BOSS_ATTACK_HEIGHT, z: centre.z },
    max: { x: centre.x, y: centre.y + BOSS_ATTACK_HEIGHT, z: centre.z },
    radius: timing.radius,
  });
}

/** The nav with the boss's body as one more wall: a bomb bounces off him as it does off a pillar. */
export function navWithBoss(nav, boss) {
  const { x, y, z } = boss.pos;
  const body = {
    min: { x: x - BOSS.radius, y, z: z - BOSS.radius },
    max: { x: x + BOSS.radius, y: y + BOSS.height, z: z + BOSS.radius },
  };
  return { ...nav, walls: [...nav.walls, body], body };
}

/**
 * Lets a danger source see the boss as a wall. Without it the crew runs from the place where a bomb would land if it
 * flew through him, and into the place where it does land. With no boss the source gets just what it got before.
 * @param {import('../danger.js').DangerSource} source
 * @returns {import('../danger.js').DangerSource}
 */
export const besideBoss = (source) => (state, sink, nav) => {
  const { boss } = state;
  source(state, sink, boss && boss.phase !== 'down' ? navWithBoss(nav, boss) : nav);
};
