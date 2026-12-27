// FUSE RIOT graybox entry point. Wires contracts, the fixed loop and the boot stubs.
import { GRAYBOX_ARENA, TITLE } from './contracts/constants.js';
import { createMatchRules, createSlots } from './contracts/types.js';
import { assertImplements } from './contracts/interfaces.js';
import { createFixedLoop } from './boot/loop.js';
import { createGrayboxSim } from './boot/graybox-sim.js';
import { createGrayboxView } from './boot/graybox-view.js';
import { createKeyboard } from './boot/keyboard.js';
import { createPressBuffer } from './boot/press-buffer.js';

/** Shows a human-readable failure in the page's error box. */
function showError(error) {
  const box = document.getElementById('error-box');
  if (!box) return;
  const detail = error && typeof error === 'object' && 'stack' in error
    ? String(error.stack)
    : String(error);
  box.textContent = `${TITLE} could not start: ${detail}`;
  box.hidden = false;
}

/** Builds and runs the graybox. Throws on startup failure so showError can report it. */
function start() {
  const canvas = document.getElementById('game-canvas');
  if (!canvas) throw new Error('missing #game-canvas');
  document.title = TITLE;

  const config = {
    seed: 0x51a7c0de,
    arena: GRAYBOX_ARENA,
    slots: createSlots(['human', 'off', 'off', 'off']),
    rules: createMatchRules({ chaos: 0, startHearts: 3 }),
    boss: null,
  };

  const sim = assertImplements('Sim', createGrayboxSim(config));
  const renderer = assertImplements('Renderer', createGrayboxView({ canvas }));
  const input = assertImplements('InputSource', createKeyboard({ target: window }));
  const pressBuffer = assertImplements('PressBuffer', createPressBuffer());

  renderer.loadArena(config.arena);
  renderer.setReducedMotion(
    typeof window.matchMedia === 'function'
      && window.matchMedia('(prefers-reduced-motion: reduce)').matches === true,
  );

  /** Keeps the drawing buffer matched to the full-window canvas. */
  function resize() {
    const width = canvas.clientWidth || window.innerWidth;
    const height = canvas.clientHeight || window.innerHeight;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    renderer.resize(width, height, dpr);
  }
  resize();
  window.addEventListener('resize', resize);
  window.addEventListener('blur', () => pressBuffer.reset());

  let prev = sim.snapshot();
  let curr = sim.snapshot();
  let frameEvents = [];

  // Main-loop order from the blueprint: sample, apply the press buffer, step,
  // consume used presses, snapshot and collect events, then render once per frame.
  const loop = createFixedLoop({
    step() {
      const inputs = pressBuffer.apply(input.sample());
      const events = sim.step(inputs);
      pressBuffer.consume(events);
      prev = curr;
      curr = sim.snapshot();
      frameEvents.push(...events);
    },
    render(alpha, dtMs) {
      renderer.render({ prev, curr, alpha, events: frameEvents, dtMs });
      frameEvents = [];
    },
    getTimeScale: () => renderer.getTimeScale(),
  });

  let last = performance.now();
  function frame(now) {
    const dtMs = now - last;
    last = now;
    try {
      loop.advance(dtMs);
    } catch (error) {
      showError(error);
      return;
    }
    window.requestAnimationFrame(frame);
  }
  window.requestAnimationFrame(frame);
}

window.addEventListener('error', (event) => {
  showError(event.error ?? event.message);
});
window.addEventListener('unhandledrejection', (event) => {
  showError(event.reason);
});

try {
  start();
} catch (error) {
  showError(error);
}
