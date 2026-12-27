// Colour tokens and the single stylesheet for the FUSE RIOT overlay.
// Sizes use clamp() against the viewport and never depend on the camera.

/**
 * Rounded-pill console colour tokens. Every text token is paired with a dark
 * background in TEXT_BACKGROUND_PAIRS; the tests compute the WCAG contrast.
 */
export const COLORS = Object.freeze({
  bg: '#0a0f1a',
  panel: '#141926',
  panelRaised: '#1f2940',
  border: '#55638a',
  text: '#f6f3ea',
  textMuted: '#c4cde0',
  textDim: '#aeb8ce',
  accent: '#ffd166',
  accentText: '#141926',
  danger: '#ff9b8f',
  good: '#8be28f',
  warning: '#ffd166',
  buttonBg: '#2a3554',
  buttonText: '#f6f3ea',
  focus: '#ffe169',
  chain: '#ffe169',
  ring: '#ff9b8f',
  scrim: 'rgba(6, 9, 16, 0.82)',
});

/** Alias kept descriptive for later UI cards that import the palette. */
export const COLOR_TOKENS = COLORS;
export const TOKENS = COLORS;

/**
 * Foreground/background token pairs that must reach at least 4.5:1 contrast.
 * Kept as [foreground, background] key pairs so tests can compute every ratio.
 */
export const TEXT_BACKGROUND_PAIRS = Object.freeze([
  Object.freeze(['text', 'bg']),
  Object.freeze(['text', 'panel']),
  Object.freeze(['text', 'panelRaised']),
  Object.freeze(['text', 'buttonBg']),
  Object.freeze(['textMuted', 'bg']),
  Object.freeze(['textMuted', 'panel']),
  Object.freeze(['textMuted', 'panelRaised']),
  Object.freeze(['textMuted', 'buttonBg']),
  Object.freeze(['textDim', 'bg']),
  Object.freeze(['textDim', 'panel']),
  Object.freeze(['accentText', 'accent']),
  Object.freeze(['accentText', 'focus']),
  Object.freeze(['danger', 'bg']),
  Object.freeze(['danger', 'panel']),
  Object.freeze(['good', 'bg']),
  Object.freeze(['good', 'panel']),
  Object.freeze(['warning', 'panel']),
  Object.freeze(['buttonText', 'buttonBg']),
  Object.freeze(['chain', 'panel']),
  Object.freeze(['ring', 'panel']),
]);

/** Alias for tests or cards that look for an explicit contrast table. */
export const CONTRAST_PAIRS = TEXT_BACKGROUND_PAIRS;
export const COLOR_PAIRS = TEXT_BACKGROUND_PAIRS;

/** Builds the stylesheet text from the exported tokens. */
export function styleText() {
  return `
.ui-root {
  --fr-bg: ${COLORS.bg};
  --fr-panel: ${COLORS.panel};
  --fr-panel-raised: ${COLORS.panelRaised};
  --fr-border: ${COLORS.border};
  --fr-text: ${COLORS.text};
  --fr-text-muted: ${COLORS.textMuted};
  --fr-text-dim: ${COLORS.textDim};
  --fr-accent: ${COLORS.accent};
  --fr-accent-text: ${COLORS.accentText};
  --fr-danger: ${COLORS.danger};
  --fr-good: ${COLORS.good};
  --fr-warning: ${COLORS.warning};
  --fr-button-bg: ${COLORS.buttonBg};
  --fr-button-text: ${COLORS.buttonText};
  --fr-focus: ${COLORS.focus};
  --fr-chain: ${COLORS.chain};
  --fr-ring: ${COLORS.ring};
  --fr-scrim: ${COLORS.scrim};
  position: fixed;
  inset: 0;
  z-index: 10;
  pointer-events: none;
  color: var(--fr-text);
  font-family: ui-rounded, "Segoe UI", system-ui, -apple-system, sans-serif;
  font-variant-numeric: tabular-nums;
  line-height: 1.25;
  -webkit-user-select: none;
  user-select: none;
}

.ui-root *,
.ui-root *::before,
.ui-root *::after {
  box-sizing: border-box;
}

.ui-root [hidden] {
  display: none !important;
}

.ui-stage,
.ui-overlay-layer {
  position: absolute;
  inset: 0;
  pointer-events: none;
}

.ui-overlay-layer {
  z-index: 20;
}

.ui-screen,
.ui-overlay {
  position: absolute;
  inset: 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: clamp(0.45rem, 1.4vh, 1rem);
  padding: clamp(0.75rem, 3vw, 2.25rem);
  color: var(--fr-text);
  text-align: center;
  pointer-events: none;
}

.ui-heading,
.ui-title__heading {
  margin: 0;
  font-size: clamp(1.6rem, 5.2vw, 4rem);
  font-weight: 800;
  letter-spacing: clamp(0.02em, 0.35vw, 0.08em);
  line-height: 1.05;
  color: var(--fr-text);
}

.ui-title__heading {
  color: var(--fr-accent);
  text-shadow: 0 0.12em 0 var(--fr-panel);
}

.ui-subheading {
  margin: 0;
  font-size: clamp(1rem, 2.2vw, 1.6rem);
  font-weight: 700;
  color: var(--fr-text-muted);
}

.ui-menu {
  display: flex;
  flex-direction: column;
  align-items: stretch;
  gap: clamp(0.3rem, 1vh, 0.65rem);
  width: min(92vw, 44rem);
  max-height: 78vh;
  overflow-y: auto;
  padding: 0.25rem;
  pointer-events: none;
}

.ui-item {
  pointer-events: auto;
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: clamp(0.35rem, 1vw, 0.75rem);
  width: 100%;
  min-height: 44px;
  min-width: 44px;
  padding: clamp(0.4rem, 1.2vh, 0.8rem) clamp(0.75rem, 2vw, 1.4rem);
  border: 2px solid var(--fr-border);
  border-radius: 999px;
  background: var(--fr-panel);
  color: var(--fr-text);
  font: inherit;
  font-size: clamp(0.95rem, 1.8vw, 1.35rem);
  font-weight: 700;
  line-height: 1.2;
  text-align: left;
  cursor: pointer;
  transition: background-color 140ms ease, border-color 140ms ease, transform 140ms ease;
}

.ui-item:hover {
  border-color: var(--fr-accent);
}

.ui-item:focus-visible,
.ui-item--focused {
  outline: 3px solid var(--fr-focus);
  outline-offset: 2px;
  background: var(--fr-button-bg);
}

.ui-item--disabled {
  color: var(--fr-text-dim);
  border-style: dashed;
  cursor: not-allowed;
}

.ui-item__marker {
  flex: 0 0 1.15em;
  color: var(--fr-focus);
  font-weight: 900;
  text-align: center;
}

.ui-item__label {
  flex: 1 1 auto;
}

.ui-item__value {
  flex: 0 1 auto;
  color: var(--fr-accent);
  font-weight: 800;
  text-align: right;
}

.ui-item--disabled .ui-item__value {
  color: var(--fr-text-dim);
}

.ui-step {
  pointer-events: auto;
  flex: 0 0 auto;
  min-height: 44px;
  min-width: 44px;
  padding: 0 clamp(0.45rem, 1.2vw, 0.8rem);
  border: 1px solid var(--fr-border);
  border-radius: 999px;
  background: var(--fr-button-bg);
  color: var(--fr-text);
  font: inherit;
  font-size: clamp(0.95rem, 1.7vw, 1.25rem);
  font-weight: 900;
  line-height: 1;
  cursor: pointer;
}

.ui-step:hover {
  border-color: var(--fr-accent);
}

.ui-step:focus-visible {
  outline: 3px solid var(--fr-focus);
  outline-offset: 2px;
}

.ui-item--disabled .ui-step {
  color: var(--fr-text-dim);
  cursor: not-allowed;
}

.ui-item__hint {
  flex: 0 0 100%;
  padding-left: calc(1.15em + clamp(0.35rem, 1vw, 0.75rem));
  color: var(--fr-danger);
  font-size: clamp(0.78rem, 1.35vw, 1rem);
  font-weight: 700;
}

.ui-seat-line {
  width: min(92vw, 46rem);
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  gap: clamp(0.25rem, 0.8vw, 0.5rem);
  pointer-events: none;
}

.ui-pill {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: clamp(0.2rem, 0.6vw, 0.45rem);
  border: 2px solid var(--fr-border);
  border-radius: 999px;
  background: var(--fr-panel);
  color: var(--fr-text);
  padding: clamp(0.2rem, 0.7vh, 0.5rem) clamp(0.55rem, 1.6vw, 1rem);
  font-size: clamp(0.78rem, 1.35vw, 1.1rem);
  font-weight: 700;
  line-height: 1.15;
}

.ui-hud {
  justify-content: space-between;
  align-items: stretch;
  gap: clamp(0.3rem, 1.2vh, 0.9rem);
  padding: clamp(0.5rem, 1.8vw, 1.4rem);
  text-align: left;
}

.ui-hud__top {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: center;
  gap: clamp(0.25rem, 1vw, 0.7rem);
  pointer-events: none;
}

.ui-hud__timer {
  font-weight: 800;
  color: var(--fr-text);
}

.ui-hud__round {
  color: var(--fr-text-muted);
}

.ui-hud__phase {
  color: var(--fr-accent);
}

.ui-hud__pause {
  align-self: center;
  width: auto;
  min-width: 44px;
  flex: 0 0 auto;
  justify-content: center;
  text-align: center;
}

.ui-hud__players {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: clamp(0.25rem, 0.8vw, 0.6rem);
  pointer-events: none;
}

.ui-hud__bottom {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: clamp(0.25rem, 0.9vh, 0.6rem);
  pointer-events: none;
}

.ui-player {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: flex-start;
  gap: clamp(0.15rem, 0.5vw, 0.4rem);
  border-radius: clamp(0.85rem, 2vw, 1.35rem);
  padding: clamp(0.25rem, 0.8vh, 0.55rem) clamp(0.4rem, 1.1vw, 0.75rem);
  font-size: clamp(0.68rem, 1.05vw, 0.95rem);
  line-height: 1.12;
  text-align: left;
  pointer-events: none;
}

.ui-player__seat {
  font-weight: 900;
  color: var(--fr-focus);
}

.ui-player__shape {
  font-size: 1.1em;
  color: var(--fr-accent);
}

.ui-player__char {
  font-weight: 800;
  color: var(--fr-text);
}

.ui-player__hearts {
  color: var(--fr-danger);
  font-weight: 800;
}

.ui-player__wins {
  color: var(--fr-good);
  font-weight: 800;
}

.ui-flag {
  border-radius: 999px;
  border: 1px solid var(--fr-border);
  background: var(--fr-button-bg);
  color: var(--fr-button-text);
  padding: 0 0.4em;
  font-size: 0.88em;
  font-weight: 700;
}

.ui-flag--overcharged {
  color: var(--fr-chain);
  border-color: var(--fr-chain);
}

.ui-flag--curse {
  color: var(--fr-danger);
  border-color: var(--fr-danger);
}

.ui-flag--ko {
  color: var(--fr-bg);
  background: var(--fr-danger);
  border-color: var(--fr-danger);
}

.ui-flag--carried {
  color: var(--fr-accent);
  border-color: var(--fr-accent);
}

.ui-hud__mutators {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: center;
  gap: clamp(0.2rem, 0.7vw, 0.5rem);
  max-width: min(94vw, 68rem);
  border-radius: clamp(0.85rem, 2vw, 1.35rem);
}

.ui-mutator {
  display: inline-flex;
  align-items: center;
  border-radius: 999px;
  border: 1px solid var(--fr-border);
  background: var(--fr-button-bg);
  color: var(--fr-button-text);
  padding: 0.1em 0.6em;
  font-size: clamp(0.72rem, 1.15vw, 0.98rem);
  font-weight: 700;
}

.ui-mutator--next {
  color: var(--fr-bg);
  background: var(--fr-accent);
  border-color: var(--fr-accent);
}

.ui-chain {
  border-color: var(--fr-focus);
  color: var(--fr-chain);
  font-weight: 900;
  transition: font-size 160ms ease;
}

.ui-chain--tier-1 { font-size: clamp(0.95rem, 1.7vw, 1.4rem); }
.ui-chain--tier-2 { font-size: clamp(1.1rem, 2.1vw, 1.8rem); }
.ui-chain--tier-3 { font-size: clamp(1.3rem, 2.7vw, 2.2rem); }
.ui-chain--tier-4 { font-size: clamp(1.55rem, 3.4vw, 2.7rem); }
.ui-chain--tier-5 { font-size: clamp(1.8rem, 4.4vw, 3.3rem); }
.ui-chain--tier-6 { font-size: clamp(2.05rem, 5.2vw, 3.9rem); }

.ui-ring {
  border-color: var(--fr-ring);
  color: var(--fr-ring);
  font-weight: 900;
}

.ui-ring--final {
  outline: 3px solid var(--fr-ring);
  outline-offset: 2px;
}

.ui-objective {
  pointer-events: none;
}

.ui-results {
  justify-content: center;
}

.ui-results__winner {
  margin: 0;
  font-size: clamp(1.3rem, 3.6vw, 2.6rem);
  font-weight: 800;
  color: var(--fr-accent);
}

.ui-results__lines,
.ui-results__awards {
  display: flex;
  flex-direction: column;
  align-items: stretch;
  gap: clamp(0.2rem, 0.7vh, 0.45rem);
  width: min(94vw, 54rem);
  max-height: 42vh;
  overflow-y: auto;
  pointer-events: none;
}

.ui-result-line,
.ui-award-line,
.ui-results__empty {
  display: block;
  border-radius: 999px;
  border: 2px solid var(--fr-border);
  background: var(--fr-panel);
  color: var(--fr-text);
  padding: clamp(0.25rem, 0.8vh, 0.5rem) clamp(0.65rem, 2vw, 1.2rem);
  font-size: clamp(0.8rem, 1.5vw, 1.1rem);
  font-weight: 700;
}

.ui-result-line--winner {
  border-color: var(--fr-accent);
}

.ui-result-line--draw {
  color: var(--fr-text-muted);
}

.ui-award-line {
  color: var(--fr-accent);
}

.ui-result-label {
  font-size: clamp(0.85rem, 1.4vw, 1.05rem);
  font-weight: 800;
  color: var(--fr-text-muted);
}

.ui-online-overlay,
.ui-prompts {
  position: absolute;
  inset: 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: clamp(0.35rem, 1.2vh, 0.8rem);
  pointer-events: none;
}

.ui-overlay .ui-item {
  pointer-events: auto;
}

@media (max-width: 720px) {
  .ui-hud__players {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}

@media (prefers-reduced-motion: reduce) {
  .ui-root *,
  .ui-root *::before,
  .ui-root *::after {
    animation: none !important;
    transition: none !important;
    scroll-behavior: auto !important;
  }
}

.ui-root.ui-reduced-motion *,
.ui-root.ui-reduced-motion *::before,
.ui-root.ui-reduced-motion *::after {
  animation: none !important;
  transition: none !important;
  scroll-behavior: auto !important;
}
`;
}

/**
 * Creates the one style element for a UI root. The caller appends it to root.
 *
 * @param {{createElement: (tag: string) => object}} doc owning document
 * @returns {object} style element
 */
export function createStyles(doc) {
  const style = doc.createElement('style');
  style.className = 'ui-styles';
  style.textContent = styleText();
  return style;
}
