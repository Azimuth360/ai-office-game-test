// Campaign screens and HUD objective/boss-bar styles.
// Uses only the shared --fr- tokens, clamp() sizes and never scrolls sideways.

/**
 * Returns the campaign and objective-panel stylesheet fragment.
 *
 * @returns {string} CSS text
 */
export function campaignStyleText() {
  return `
.ui-campaign {
  background: var(--fr-scrim);
  justify-content: flex-start;
  align-items: center;
  gap: clamp(0.4rem, 1.2vh, 0.75rem);
  padding: clamp(0.5rem, 1.8vh, 1rem) clamp(0.75rem, 2vw, 1.5rem);
  overflow: hidden;
  pointer-events: none;
}

.ui-campaign .ui-heading {
  flex: 0 0 auto;
  font-size: clamp(1.35rem, 3.4vw, 2.4rem);
}

.ui-campaign__list,
.ui-campaign__path,
.ui-campaign__clear {
  display: flex;
  flex-direction: column;
  align-items: stretch;
  gap: clamp(0.3rem, 0.9vh, 0.55rem);
  width: min(94vw, 62rem);
  max-width: 100%;
  min-height: 0;
  pointer-events: none;
}

.ui-campaign__list {
  flex: 0 1 auto;
  max-height: calc(100vh - 8rem);
}

.ui-campaign__path {
  flex: 1 1 auto;
  min-height: 0;
  max-height: calc(100vh - 8rem);
}

.ui-campaign__clear {
  flex: 0 1 auto;
  max-height: calc(100vh - 8rem);
  overflow-y: auto;
  overflow-x: hidden;
  scrollbar-width: thin;
  scrollbar-color: var(--fr-border) transparent;
}

.ui-campaign__path-header {
  flex: 0 0 auto;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: clamp(0.1rem, 0.4vh, 0.25rem);
  max-width: 100%;
}

.ui-campaign__path-name {
  margin: 0;
  color: var(--fr-text);
  font-size: clamp(1rem, 1.9vw, 1.4rem);
  font-weight: 800;
  text-align: center;
  overflow-wrap: anywhere;
}

.ui-campaign__tagline {
  margin: 0;
  color: var(--fr-text-muted);
  font-size: clamp(0.78rem, 1.15vw, 0.95rem);
  font-weight: 700;
  text-align: center;
  overflow-wrap: anywhere;
}

.ui-campaign__scroll {
  flex: 1 1 auto;
  min-height: 0;
  width: 100%;
  max-width: 100%;
  overflow-y: auto;
  overflow-x: hidden;
  overscroll-behavior: contain;
  scroll-padding-block: 0.4rem 4.25rem;
  scrollbar-width: thin;
  scrollbar-color: var(--fr-border) transparent;
  padding: 0.1rem 0.15rem;
  pointer-events: none;
}

.ui-campaign .ui-menu {
  width: 100%;
  max-height: none;
  overflow: visible;
  gap: clamp(0.3rem, 0.85vh, 0.55rem);
  padding: 0;
  pointer-events: none;
}

.ui-campaign .ui-item {
  min-height: 44px;
  min-width: 44px;
  max-width: 100%;
  padding: clamp(0.35rem, 0.9vh, 0.65rem) clamp(0.65rem, 1.5vw, 1rem);
  border-radius: clamp(0.85rem, 2vw, 1.35rem);
  font-size: clamp(0.95rem, 1.45vw, 1.15rem);
  overflow-wrap: anywhere;
}

.ui-campaign .ui-item__label {
  min-width: 0;
  overflow-wrap: anywhere;
}

.ui-campaign .ui-item__value {
  min-width: 0;
  color: var(--fr-accent);
  font-size: clamp(0.82rem, 1.25vw, 1.05rem);
  font-weight: 800;
  white-space: normal;
  overflow-wrap: anywhere;
}

.ui-campaign .ui-item--disabled .ui-item__value {
  color: var(--fr-text-dim);
}

.ui-campaign .ui-item__hint {
  flex: 1 1 100%;
  min-width: 0;
  padding-left: calc(1.15em + clamp(0.35rem, 1vw, 0.75rem));
  color: var(--fr-text-muted);
  font-size: clamp(0.78rem, 1.15vw, 0.95rem);
  font-weight: 700;
  line-height: 1.3;
  white-space: normal;
  overflow-wrap: anywhere;
}

.ui-campaign .ui-item--disabled .ui-item__hint {
  color: var(--fr-danger);
}

.ui-campaign__path-scroll .ui-campaign__path-menu > .ui-item:last-child,
.ui-campaign__list .ui-campaign__scroll > .ui-menu > .ui-item:last-child {
  position: sticky;
  bottom: 0;
  z-index: 1;
  box-shadow: 0 -0.35rem 0.75rem var(--fr-bg);
}

.ui-campaign__empty {
  margin: 0 auto;
  max-width: min(92vw, 40rem);
  padding: clamp(0.35rem, 1vh, 0.65rem) clamp(0.75rem, 2vw, 1.25rem);
  border: 2px solid var(--fr-border);
  border-radius: 999px;
  background: var(--fr-panel);
  color: var(--fr-text);
  font-size: clamp(0.9rem, 1.5vw, 1.15rem);
  font-weight: 700;
  text-align: center;
  overflow-wrap: anywhere;
}

.ui-campaign__clear {
  align-items: stretch;
}

.ui-campaign__clear-title {
  margin: 0;
  color: var(--fr-accent);
  font-size: clamp(1.25rem, 2.8vw, 2rem);
  font-weight: 800;
  text-align: center;
}

.ui-campaign__clear-stage {
  color: var(--fr-text);
  font-size: clamp(1rem, 1.8vw, 1.4rem);
  font-weight: 800;
  text-align: center;
  overflow-wrap: anywhere;
}

.ui-campaign__stars,
.ui-campaign__medals,
.ui-campaign__time {
  border: 2px solid var(--fr-border);
  border-radius: 999px;
  background: var(--fr-panel);
  color: var(--fr-text);
  padding: clamp(0.25rem, 0.7vh, 0.5rem) clamp(0.65rem, 1.6vw, 1rem);
  font-size: clamp(0.82rem, 1.25vw, 1.05rem);
  font-weight: 700;
  text-align: center;
  overflow-wrap: anywhere;
}

.ui-campaign__stars {
  border-color: var(--fr-accent);
  color: var(--fr-accent);
}

.ui-campaign__unlocks {
  display: flex;
  flex-direction: column;
  align-items: stretch;
  gap: clamp(0.2rem, 0.6vh, 0.4rem);
  max-width: 100%;
  max-height: 30vh;
  overflow-y: auto;
  overflow-x: hidden;
  scrollbar-width: thin;
  scrollbar-color: var(--fr-border) transparent;
}

.ui-campaign__unlock {
  border: 2px solid var(--fr-good);
  border-radius: 999px;
  background: var(--fr-panel);
  color: var(--fr-good);
  padding: clamp(0.25rem, 0.7vh, 0.45rem) clamp(0.65rem, 1.6vw, 1rem);
  font-size: clamp(0.82rem, 1.3vw, 1.05rem);
  font-weight: 800;
  text-align: center;
  overflow-wrap: anywhere;
}

.ui-campaign__clear .ui-menu {
  width: 100%;
  max-height: none;
  overflow: visible;
}

.ui-objective {
  pointer-events: none;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: clamp(0.25rem, 0.8vh, 0.5rem);
  width: 100%;
  max-width: min(94vw, 60rem);
  overflow-x: hidden;
}

.ui-objective__pill {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: center;
  gap: clamp(0.25rem, 0.8vw, 0.55rem);
  max-width: 100%;
  border: 2px solid var(--fr-border);
  border-radius: 999px;
  background: var(--fr-panel);
  color: var(--fr-text);
  padding: clamp(0.25rem, 0.8vh, 0.5rem) clamp(0.65rem, 1.8vw, 1.1rem);
  font-size: clamp(0.82rem, 1.3vw, 1.05rem);
  font-weight: 800;
  line-height: 1.2;
  overflow-wrap: anywhere;
}

.ui-objective__goal {
  color: var(--fr-text);
}

.ui-objective__progress {
  color: var(--fr-accent);
  font-weight: 900;
}

.ui-objective__timer {
  color: var(--fr-text-muted);
  font-weight: 800;
}

.ui-objective__hurry {
  display: inline-flex;
  align-items: center;
  border: 2px solid var(--fr-danger);
  border-radius: 999px;
  background: var(--fr-button-bg);
  color: var(--fr-danger);
  padding: 0 0.45em;
  font-size: clamp(0.78rem, 1.2vw, 0.98rem);
  font-weight: 900;
}

.ui-objective__pill--hurry {
  border-color: var(--fr-danger);
}

.ui-objective__boss {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: center;
  gap: clamp(0.25rem, 0.8vw, 0.55rem);
  max-width: 100%;
  border: 2px solid var(--fr-border);
  border-radius: clamp(0.85rem, 2vw, 1.35rem);
  background: var(--fr-panel);
  color: var(--fr-text);
  padding: clamp(0.3rem, 0.9vh, 0.55rem) clamp(0.65rem, 1.6vw, 1rem);
  font-size: clamp(0.8rem, 1.25vw, 1rem);
  font-weight: 800;
  line-height: 1.2;
  overflow-wrap: anywhere;
}

.ui-objective__boss-header {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: center;
  gap: clamp(0.2rem, 0.7vw, 0.45rem);
  min-width: 0;
}

.ui-objective__boss-name {
  color: var(--fr-text);
  font-size: clamp(0.88rem, 1.4vw, 1.1rem);
  font-weight: 900;
}

.ui-objective__boss-stages {
  display: inline-flex;
  align-items: center;
  gap: 0.15em;
  color: var(--fr-text-muted);
  font-size: clamp(0.82rem, 1.3vw, 1.05rem);
}

.ui-objective__boss-notch--filled {
  color: var(--fr-accent);
}

.ui-objective__boss-notch--current {
  outline: 2px solid var(--fr-focus);
  outline-offset: 1px;
  border-radius: 0.25em;
}

.ui-objective__boss-hp-bar {
  flex: 1 1 clamp(4rem, 12vw, 10rem);
  min-width: clamp(4rem, 12vw, 10rem);
  height: clamp(8px, 1.4vh, 12px);
  overflow: hidden;
  border: 1px solid var(--fr-border);
  border-radius: 999px;
  background: var(--fr-button-bg);
}

.ui-objective__boss-hp-fill {
  display: block;
  height: 100%;
  width: 0;
  border-radius: 999px;
  background: var(--fr-good);
  transition: width 140ms ease;
}

.ui-objective__boss-hp-text {
  color: var(--fr-text);
  font-weight: 900;
}

.ui-objective__boss-exposed {
  border: 2px solid var(--fr-good);
  border-radius: 999px;
  color: var(--fr-good);
  padding: 0 0.45em;
  font-size: clamp(0.78rem, 1.2vw, 0.98rem);
  font-weight: 900;
}

.ui-objective__boss-attack {
  border: 2px solid var(--fr-danger);
  border-radius: 999px;
  color: var(--fr-danger);
  padding: 0 0.45em;
  font-size: clamp(0.78rem, 1.2vw, 0.98rem);
  font-weight: 900;
}
`;
}

export default campaignStyleText;
