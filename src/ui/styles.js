// Colour tokens and the single stylesheet for the FUSE RIOT overlay.
// Sizes use clamp() against the viewport and never depend on the camera.

import { campaignStyleText } from './campaign/styles.js';
import { onlineStyleText } from './online/styles.js';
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

.ui-title__version {
  margin: 0;
  font-size: 0.875rem;
  color: var(--fr-text-muted);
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

/* The setup list scrolls instead of squeezing its rows: a squeezed row cuts its hint off. */
.ui-setup .ui-item {
  flex-shrink: 0;
  row-gap: 0;
  padding-top: 1px;
  padding-bottom: 1px;
}

.ui-setup .ui-item__hint {
  padding-bottom: 4px;
  color: var(--fr-text-muted);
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
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto minmax(0, 1fr);
  grid-template-rows: auto minmax(0, 1fr) auto auto;
  align-items: stretch;
  justify-items: stretch;
  gap: clamp(0.3rem, 1.2vh, 0.9rem);
  padding: clamp(0.5rem, 1.8vw, 1.4rem);
  text-align: left;
}

.ui-hud__top {
  grid-column: 2;
  grid-row: 1;
  justify-self: center;
  display: flex;
  flex-wrap: nowrap;
  align-items: center;
  justify-content: center;
  gap: clamp(0.25rem, 1vw, 0.7rem);
  min-width: 0;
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
  grid-column: 3;
  grid-row: 1;
  justify-self: end;
  align-self: center;
  width: auto;
  min-width: 44px;
  min-height: 44px;
  flex: 0 0 auto;
  justify-content: center;
  text-align: center;
  white-space: nowrap;
}

.ui-hud__players {
  --fr-hud-gap: clamp(0.25rem, 0.8vw, 0.6rem);
  grid-column: 1 / -1;
  grid-row: 4;
  display: flex;
  flex-wrap: wrap;
  align-items: stretch;
  justify-content: center;
  gap: var(--fr-hud-gap);
  width: 100%;
  min-width: 0;
  pointer-events: none;
}

.ui-hud__bottom {
  grid-column: 1 / -1;
  grid-row: 3;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: clamp(0.25rem, 0.9vh, 0.6rem);
  min-width: 0;
  max-width: 100%;
  pointer-events: none;
}

.ui-player {
  display: flex;
  flex: 0 0 calc((100% - (3 * var(--fr-hud-gap))) / 4);
  flex-direction: column;
  flex-wrap: nowrap;
  align-items: stretch;
  justify-content: center;
  gap: 2px;
  min-width: 0;
  overflow: hidden;
  border-radius: clamp(0.85rem, 2vw, 1.35rem);
  padding: clamp(0.15rem, 0.4vh, 0.3rem) clamp(0.4rem, 1.1vw, 0.75rem);
  font-size: clamp(0.75rem, 1.05vw, 0.95rem);
  line-height: 1.12;
  text-align: left;
  pointer-events: none;
}

.ui-player__line {
  display: flex;
  flex-wrap: nowrap;
  align-items: center;
  gap: clamp(0.15rem, 0.5vw, 0.4rem);
  min-width: 0;
  overflow: hidden;
  white-space: nowrap;
}

.ui-player__seat {
  font-weight: 900;
  color: var(--fr-focus);
}

.ui-player__shape {
  font-size: clamp(0.85rem, 1.15vw, 1.05rem);
  color: var(--fr-accent);
}

.ui-player__char {
  flex: 1 1 auto;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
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
  flex: 0 0 auto;
  border-radius: 999px;
  border: 1px solid var(--fr-border);
  background: var(--fr-button-bg);
  color: var(--fr-button-text);
  padding: 0 0.4em;
  font-size: clamp(0.75rem, 1.05vw, 0.95rem);
  font-weight: 700;
  line-height: 1.1;
  white-space: nowrap;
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
  font-size: clamp(0.75rem, 1.15vw, 0.98rem);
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
  gap: clamp(0.25rem, 0.9vh, 0.6rem);
  padding: clamp(0.5rem, 2vh, 1.25rem) clamp(0.75rem, 3vw, 2.25rem);
  background: var(--fr-scrim);
  overflow: hidden;
}

.ui-pause {
  background: var(--fr-scrim);
}

.ui-results .ui-heading {
  font-size: clamp(1.3rem, 3.4vw, 2.4rem);
}

.ui-results__winner {
  margin: 0;
  font-size: clamp(1.05rem, 2.4vw, 1.8rem);
  font-weight: 800;
  line-height: 1.1;
  color: var(--fr-accent);
}

.ui-results__lines,
.ui-results__awards {
  display: flex;
  flex-direction: column;
  align-items: stretch;
  gap: 4px;
  width: min(94vw, 54rem);
  flex: 0 1 auto;
  min-height: 0;
  max-height: clamp(4rem, 20.6vh, 148px);
  overflow-x: hidden;
  overflow-y: auto;
  scrollbar-color: var(--fr-panel-raised) var(--fr-panel);
  pointer-events: auto;
}

.ui-results .ui-menu {
  flex: 0 0 auto;
  flex-shrink: 0;
  flex-direction: row;
  flex-wrap: nowrap;
  align-items: stretch;
  justify-content: center;
  width: min(94vw, 44rem);
  max-height: none;
  gap: clamp(0.3rem, 1vw, 0.65rem);
  padding: 5px;
  overflow: visible;
}

.ui-results__actions {
  flex: 0 0 auto;
  flex-shrink: 0;
  overflow: visible;
}

.ui-results .ui-menu .ui-item {
  flex: 1 1 0;
  width: auto;
  min-width: 0;
  height: 48px;
  min-height: 44px;
  max-height: 48px;
  padding: 0 clamp(0.4rem, 1vw, 0.7rem);
  padding-top: 0;
  padding-bottom: 0;
  flex-wrap: nowrap;
  justify-content: center;
  text-align: center;
  white-space: nowrap;
  font-size: clamp(0.75rem, 1vw, 0.95rem);
}

.ui-results .ui-menu .ui-item__label {
  flex: 0 0 auto;
}

.ui-result-line,
.ui-award-line,
.ui-results__empty {
  display: block;
  flex: 0 0 34px;
  height: 34px;
  max-height: 34px;
  border-radius: 999px;
  border: 2px solid var(--fr-border);
  background: var(--fr-panel);
  color: var(--fr-text);
  padding: 0 clamp(0.65rem, 2vw, 1.2rem);
  font-size: clamp(0.75rem, 1.3vw, 1.05rem);
  font-weight: 700;
  line-height: 30px;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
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

.ui-online-overlay {
  position: absolute;
  inset: 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: clamp(0.35rem, 1.2vh, 0.8rem);
  pointer-events: none;
}

.ui-prompts {
  position: absolute;
  inset: 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: flex-start;
  gap: clamp(0.35rem, 1.2vh, 0.8rem);
  padding-top: clamp(0.5rem, 2.5vh, 1.5rem);
  pointer-events: none;
}

.ui-overlay .ui-item {
  pointer-events: auto;
}

@media (max-width: 720px) {
  .ui-hud__players .ui-player {
    flex-basis: calc((100% - var(--fr-hud-gap)) / 2);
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

.ui-lobby {
  justify-content: center;
  gap: clamp(0.35rem, 1.1vh, 0.75rem);
  padding: clamp(0.5rem, 2vw, 1.5rem);
  overflow-x: hidden;
  overflow-y: auto;
}

.ui-lobby .ui-heading {
  font-size: clamp(1.15rem, 3vw, 2.4rem);
}

.ui-lobby__cards {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: clamp(0.35rem, 1.1vw, 0.85rem);
  width: min(100%, 78rem);
  align-items: stretch;
  pointer-events: none;
}

.ui-seat-card {
  position: relative;
  pointer-events: auto;
  display: flex;
  flex-direction: column;
  align-items: stretch;
  gap: clamp(0.18rem, 0.5vh, 0.35rem);
  min-height: 44px;
  min-width: 44px;
  padding: clamp(0.4rem, 1.2vh, 0.75rem) clamp(0.45rem, 1.2vw, 0.85rem);
  padding-bottom: calc(clamp(0.4rem, 1.2vh, 0.75rem) + 18px);
  border: 2px solid var(--fr-border);
  border-radius: clamp(0.85rem, 2vw, 1.35rem);
  background: var(--fr-panel);
  color: var(--fr-text);
  font-size: clamp(0.75rem, 1vw, 0.95rem);
  line-height: 1.2;
  text-align: left;
  transition: border-color 140ms ease, background-color 140ms ease;
}

.ui-seat-card--open {
  justify-content: center;
  text-align: center;
  cursor: pointer;
}

.ui-seat-card:hover {
  border-color: var(--fr-accent);
}

.ui-seat-card:focus-visible,
.ui-seat-card--open:focus-visible {
  outline: 3px solid var(--fr-focus);
  outline-offset: 2px;
}

.ui-seat-card__header {
  display: flex;
  flex-wrap: nowrap;
  align-items: center;
  justify-content: space-between;
  gap: clamp(0.25rem, 0.5vw, 0.4rem);
  height: 32px;
  min-height: 32px;
  padding: 0 clamp(0.15rem, 0.4vw, 0.3rem);
  border-radius: 999px;
  font-size: clamp(0.75rem, 0.9vw, 0.82rem);
  cursor: pointer;
}

.ui-seat-card__header .ui-team-badge {
  flex: 0 0 auto;
  height: 20px;
  min-height: 20px;
  padding: 0 0.45rem;
  font-size: clamp(0.75rem, 0.9vw, 0.82rem);
  line-height: 1;
}

.ui-seat-card__header:focus-visible {
  outline: 3px solid var(--fr-focus);
  outline-offset: 2px;
}

.ui-seat-card__seat {
  flex: 0 0 auto;
  color: var(--fr-focus);
  font-weight: 900;
  font-size: clamp(0.78rem, 1.25vw, 1.05rem);
  white-space: nowrap;
}

.ui-seat-card__device {
  flex: 1 1 auto;
  min-width: 0;
  overflow: hidden;
  color: var(--fr-text-muted);
  font-weight: 700;
  font-size: clamp(0.75rem, 0.9vw, 0.82rem);
  white-space: nowrap;
  text-align: right;
  text-overflow: ellipsis;
}

.ui-seat-card__open-title {
  color: var(--fr-text);
  font-weight: 800;
  font-size: clamp(0.8rem, 1.35vw, 1.15rem);
}

.ui-seat-card__open-note {
  color: var(--fr-text-muted);
  font-weight: 700;
  font-size: clamp(0.75rem, 1.05vw, 0.92rem);
}

.ui-seat-card__body {
  display: flex;
  flex-direction: column;
  gap: clamp(0.15rem, 0.45vh, 0.3rem);
}

.ui-seat-card__identity {
  display: flex;
  flex-wrap: nowrap;
  align-items: baseline;
  gap: clamp(0.15rem, 0.5vw, 0.4rem);
  line-height: 1.15;
}

.ui-seat-card__char {
  flex: 0 0 auto;
  color: var(--fr-text);
  font-weight: 800;
  font-size: clamp(0.78rem, 1.25vw, 1.05rem);
  white-space: nowrap;
}

.ui-seat-card__archetype {
  flex: 0 1 auto;
  min-width: 0;
  overflow: hidden;
  color: var(--fr-text-muted);
  font-size: clamp(0.75rem, 0.95vw, 0.86rem);
  white-space: nowrap;
  text-overflow: ellipsis;
}

.ui-seat-card__stats {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: clamp(0.1rem, 0.45vh, 0.28rem) clamp(0.25rem, 0.8vw, 0.55rem);
}

.ui-stat {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr) auto;
  align-items: center;
  gap: clamp(0.12rem, 0.4vw, 0.3rem);
  font-size: clamp(0.75rem, 0.95vw, 0.85rem);
  line-height: 1.15;
}

.ui-stat__label {
  color: var(--fr-text-muted);
  font-weight: 700;
}

.ui-stat__bar {
  display: block;
  height: clamp(4px, 0.8vh, 8px);
  min-width: 0;
  overflow: hidden;
  border: 1px solid var(--fr-border);
  border-radius: 999px;
  background: var(--fr-button-bg);
}

.ui-stat__fill {
  display: block;
  height: 100%;
  width: 0;
  border-radius: 999px;
  background: var(--fr-accent);
  transition: width 140ms ease;
}

.ui-stat__value {
  min-width: 2.2em;
  color: var(--fr-text);
  font-weight: 800;
  text-align: right;
}

.ui-seat-card__info {
  display: flex;
  flex-direction: column;
  gap: clamp(0.1rem, 0.4vh, 0.28rem);
}

.ui-seat-card__line {
  display: flex;
  flex-wrap: nowrap;
  align-items: center;
  min-width: 0;
  gap: clamp(0.15rem, 0.5vw, 0.35rem);
  overflow: hidden;
  color: var(--fr-text-muted);
  font-size: clamp(0.75rem, 0.98vw, 0.88rem);
  font-weight: 700;
  white-space: nowrap;
  text-overflow: ellipsis;
}

.ui-seat-card--ready .ui-seat-card__ready {
  color: var(--fr-good);
}

@media (max-height: 760px) {
  .ui-lobby {
    justify-content: flex-start;
    padding-top: clamp(0.35rem, 1.2vh, 0.8rem);
    padding-bottom: clamp(0.35rem, 1.2vh, 0.8rem);
  }
}

.ui-seat-card__menu {
  width: 100%;
  max-height: none;
  overflow: visible;
  gap: 4px;
  padding: 0;
}

.ui-seat-card__menu .ui-item {
  flex-wrap: nowrap;
  align-items: center;
  gap: 0.2rem;
  height: 44px;
  min-height: 44px;
  max-height: 44px;
  padding: 0 clamp(0.3rem, 0.7vw, 0.5rem);
  padding-top: 0;
  padding-bottom: 0;
  overflow: visible;
  font-size: clamp(0.75rem, 0.95vw, 0.86rem);
}

.ui-seat-card__menu .ui-item__marker {
  flex: 0 0 0.9em;
}

.ui-seat-card__menu .ui-item__label {
  flex: 0 0 auto;
  white-space: nowrap;
}

.ui-seat-card__menu .ui-item__value {
  flex: 1 1 auto;
  min-width: 0;
  max-width: 100%;
  overflow: hidden;
  text-align: right;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.ui-seat-card__menu .ui-item__hint {
  position: absolute;
  left: clamp(0.45rem, 1.2vw, 0.85rem);
  right: clamp(0.45rem, 1.2vw, 0.85rem);
  bottom: 4px;
  flex: none;
  height: 18px;
  padding: 0;
  overflow: hidden;
  color: var(--fr-text-muted);
  font-size: clamp(0.75rem, 0.9vw, 0.82rem);
  font-weight: 700;
  line-height: 18px;
  text-align: left;
  text-overflow: ellipsis;
  white-space: nowrap;
  pointer-events: none;
}

.ui-seat-card__menu .ui-item--disabled .ui-item__hint {
  color: var(--fr-danger);
}

.ui-seat-card__menu .ui-step {
  width: 44px;
  height: 44px;
  min-width: 44px;
  min-height: 44px;
  padding: 0;
  font-size: clamp(0.75rem, 0.95vw, 0.86rem);
}

.ui-lobby__shared-wrap {
  width: min(100%, 64rem);
  overflow-x: hidden;
  pointer-events: none;
}

.ui-lobby__shared {
  width: 100%;
  flex-direction: row;
  flex-wrap: nowrap;
  max-height: none;
  gap: clamp(0.3rem, 0.8vw, 0.6rem);
  padding: 6px;
  overflow-x: hidden;
  overflow-y: hidden;
}

.ui-lobby__shared .ui-item {
  flex: 1 1 0;
  width: auto;
  min-width: 0;
  height: 48px;
  min-height: 44px;
  max-height: 48px;
  padding: 0 clamp(0.4rem, 1vw, 0.7rem);
  padding-top: 0;
  padding-bottom: 0;
  flex-wrap: nowrap;
  justify-content: center;
  text-align: center;
  white-space: nowrap;
  overflow: hidden;
  font-size: clamp(0.75rem, 1vw, 0.95rem);
}

.ui-lobby__shared .ui-item__marker {
  flex: 0 0 auto;
  min-width: 0;
}

.ui-lobby__shared .ui-item__label {
  flex: 0 0 auto;
  white-space: nowrap;
}

.ui-lobby__shared .ui-item__value {
  flex: 0 1 auto;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.ui-lobby__shared .ui-item__hint {
  flex: 0 1 auto;
  min-width: 0;
  padding-left: 0;
  overflow: hidden;
  font-size: clamp(0.75rem, 0.9vw, 0.82rem);
  text-overflow: ellipsis;
  white-space: nowrap;
}

.ui-team-badge {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 0.25em;
  min-height: clamp(1.45rem, 3vh, 2rem);
  padding: clamp(0.08rem, 0.3vh, 0.2rem) clamp(0.45rem, 1.1vw, 0.8rem);
  border: 2px solid var(--fr-border);
  border-radius: 999px;
  background-color: var(--fr-panel-raised);
  background-size: 12px 12px;
  color: var(--fr-text);
  font-size: clamp(0.75rem, 0.98vw, 0.86rem);
  font-weight: 800;
  line-height: 1.15;
}

.ui-team-badge--sun,
.ui-team-badge--stripes {
  border-color: var(--fr-accent);
  background-image: repeating-linear-gradient(
    135deg,
    rgba(255, 209, 102, 0.28) 0 4px,
    transparent 4px 8px
  );
}

.ui-team-badge--moon,
.ui-team-badge--dots {
  border-color: var(--fr-text-muted);
  background-image: radial-gradient(
    circle at 4px 4px,
    rgba(196, 205, 224, 0.3) 0 2px,
    transparent 2.5px
  );
}

.ui-prompts__line {
  max-width: min(92vw, 46rem);
  padding: clamp(0.35rem, 1vh, 0.6rem) clamp(0.8rem, 2vw, 1.4rem);
  border: 2px solid var(--fr-border);
  border-radius: 999px;
  background: var(--fr-panel);
  color: var(--fr-text);
  font-size: clamp(0.85rem, 1.7vw, 1.25rem);
  font-weight: 800;
  line-height: 1.2;
  pointer-events: none;
}

.ui-prompts__line--lost {
  border-color: var(--fr-warning);
  color: var(--fr-text);
}

.ui-prompts__line--welcome {
  border-color: var(--fr-good);
  color: var(--fr-good);
}

.ui-results__team {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: center;
  gap: clamp(0.2rem, 0.7vw, 0.5rem);
  color: var(--fr-text-muted);
  font-size: clamp(0.78rem, 1.35vw, 1.05rem);
  font-weight: 700;
  pointer-events: none;
}

.ui-results__tag {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  padding: clamp(0.15rem, 0.5vh, 0.35rem) clamp(0.6rem, 1.5vw, 1rem);
  border: 2px solid var(--fr-border);
  border-radius: 999px;
  background: var(--fr-panel);
  color: var(--fr-text);
  font-size: clamp(0.75rem, 1.15vw, 0.95rem);
  font-weight: 800;
  pointer-events: none;
}

.ui-results__tag--classic {
  border-color: var(--fr-accent);
  color: var(--fr-accent);
}

.ui-results__legend {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: clamp(0.15rem, 0.5vh, 0.35rem) clamp(0.35rem, 1vw, 0.7rem);
  width: min(94vw, 54rem);
  pointer-events: none;
}

.ui-award-guide {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: clamp(0.15rem, 0.5vw, 0.35rem);
  padding: clamp(0.15rem, 0.5vh, 0.32rem) clamp(0.5rem, 1.2vw, 0.85rem);
  border: 1px solid var(--fr-border);
  border-radius: 999px;
  background: var(--fr-panel);
  font-size: clamp(0.75rem, 1vw, 0.86rem);
  font-weight: 700;
}

.ui-award-guide__name {
  color: var(--fr-accent);
  font-weight: 800;
}

.ui-award-guide__note {
  color: var(--fr-text-muted);
}

.ui-assist-flag {
  display: inline-flex;
  align-items: center;
  gap: 0.25em;
  margin-left: 0.45em;
  padding: 0 0.45em;
  border: 1px solid var(--fr-border);
  border-radius: 999px;
  background: var(--fr-panel-raised);
  color: var(--fr-text-muted);
  font-size: 0.85em;
  font-weight: 700;
}

.ui-assist-flag__icon {
  color: var(--fr-text-muted);
  font-size: 0.9em;
}

.ui-assist-flag__label {
  color: var(--fr-text-muted);
}

@media (max-width: 820px) {
  .ui-lobby__cards {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
  .ui-results__legend {
    grid-template-columns: 1fr;
  }
  }

.ui-touch-overlay {
  position: fixed;
  inset: 0;
  z-index: 6; /* above #ui-root: the player cards would hide the Detonate button */
  overflow: hidden;
  pointer-events: none;
}

.ui-touch-overlay[hidden] {
  display: none;
}

.ui-touch-stick {
  position: absolute;
  inset: 0;
  pointer-events: none;
}

.ui-touch-stick__base,
.ui-touch-stick__knob,
.ui-touch-button {
  position: absolute;
  pointer-events: none;
  border-radius: 50%;
}

.ui-touch-stick__base {
  border: 2px solid rgba(246, 243, 234, 0.55);
  background: rgba(20, 25, 38, 0.28);
}

.ui-touch-stick__knob {
  border: 2px solid ${COLORS.panelRaised};
  background: rgba(255, 209, 102, 0.78);
}

.ui-touch-stick--active .ui-touch-stick__base {
  border-color: ${COLORS.accent};
}

.ui-touch-button {
  display: flex;
  align-items: center;
  justify-content: center;
  border: 2px solid rgba(246, 243, 234, 0.55);
  background: rgba(42, 53, 84, 0.68);
  color: ${COLORS.text};
  font-size: clamp(0.75rem, 3.4vmin, 1.4rem);
  font-weight: 800;
  line-height: 1;
  text-shadow: 0 1px 2px rgba(10, 15, 26, 0.85);
}

.ui-touch-button--held {
  border-color: ${COLORS.focus};
  background: rgba(255, 209, 102, 0.85);
  color: ${COLORS.accentText};
}

.ui-touch-button__label {
  pointer-events: none;
}

${campaignStyleText()}${onlineStyleText()}`;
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
