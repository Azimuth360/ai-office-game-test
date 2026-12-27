// One walkabout: a sim and the session that runs it. Build a new one when a seat joins or everyone is out.
import { assertImplements } from '../contracts/interfaces.js';
import { createMatchRules, createSlots } from '../contracts/types.js';
import { createLocalTransport, createPressBuffer } from '../net/index.js';
import { createSim } from '../sim/index.js';
import { createSession } from './session.js';
import { createStepTimer, defaultNow } from './stats.js';

/**
 * @param {{arena: object, kinds: string[], seed: number, input: object,
 *   getTimeScale?: () => number, now?: () => number}} options
 * @returns {{sim: object, advance: (dtMs: number) => object, dispose: () => void,
 *   medianStepMs: () => number}}
 */
export function startWalkabout({ arena, kinds, seed, input, getTimeScale, now = defaultNow }) {
  const timer = createStepTimer(now);
  const sim = assertImplements('Sim', createSim({
    seed, arena, slots: createSlots(kinds), rules: createMatchRules({ chaos: 0 }), boss: null,
  }));
  const transport = assertImplements('InputTransport', createLocalTransport());
  const pressBuffer = assertImplements('PressBuffer', createPressBuffer());
  input.sample(); // one ignored sample: drop older presses, or the button that joined also places a bomb
  const session = createSession({
    match: {
      update: (inputs) => timer.measure(() => sim.step(inputs)), // time the update wrapper for the overlay
      snapshot: () => sim.snapshot(),
    }, // J2 passes a real Match instead
    input, transport, pressBuffer, getTimeScale,
  });
  return {
    sim,
    advance: session.advance,
    dispose: () => transport.dispose(),
    medianStepMs: () => timer.medianMs(),
  };
}
