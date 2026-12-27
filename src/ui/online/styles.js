// Online screens and overlay styles.
// Uses only the shared --fr- tokens, clamp() sizes and never scrolls sideways.

/**
 * Returns the online screens and overlay stylesheet fragment.
 *
 * @returns {string} CSS text
 */
export function onlineStyleText() {
  return `
.ui-online [hidden],
.ui-online-overlay [hidden] {
  display: none !important;
}

.ui-online {
  justify-content: center;
  align-items: center;
  gap: clamp(0.3rem, 0.9vh, 0.6rem);
  padding: clamp(0.5rem, 2vh, 1.25rem) clamp(0.75rem, 2vw, 1.5rem);
  overflow-x: hidden;
  overflow-y: auto;
  pointer-events: none;
}

.ui-online .ui-heading {
  flex: 0 0 auto;
  font-size: clamp(1.35rem, 3vw, 2.2rem);
}

.ui-online__start,
.ui-online__code,
.ui-online__connecting,
.ui-online__room,
.ui-online__match,
.ui-online__desync,
.ui-online__closed,
.ui-online__confirm {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: clamp(0.3rem, 0.9vh, 0.55rem);
  width: min(94vw, 48rem);
  max-width: 100%;
  min-height: 0;
  pointer-events: none;
}

.ui-online .ui-menu {
  width: min(100%, 34rem);
  max-height: none;
  overflow: visible;
  gap: clamp(0.3rem, 0.85vh, 0.55rem);
  padding: 0;
  pointer-events: none;
}

.ui-online .ui-item {
  min-height: 44px;
  min-width: 44px;
  max-width: 100%;
  padding: clamp(0.35rem, 0.9vh, 0.65rem) clamp(0.65rem, 1.5vw, 1rem);
  border-radius: clamp(0.85rem, 2vw, 1.35rem);
  font-size: clamp(0.95rem, 1.45vw, 1.15rem);
  overflow-wrap: anywhere;
}

.ui-online .ui-item__label {
  min-width: 0;
  overflow-wrap: anywhere;
}

.ui-online .ui-item__hint {
  min-width: 0;
  padding-left: calc(1.15em + clamp(0.35rem, 1vw, 0.75rem));
  font-size: clamp(0.78rem, 1.15vw, 0.95rem);
  line-height: 1.3;
  white-space: normal;
  overflow-wrap: anywhere;
}

.ui-online .ui-item:focus-visible,
.ui-online .ui-item--focused {
  outline: 3px solid var(--fr-focus);
  outline-offset: 2px;
}

.ui-online__relay {
  pointer-events: auto;
  width: min(100%, 34rem);
  min-height: 44px;
  min-width: 44px;
  padding: clamp(0.4rem, 1.2vh, 0.7rem) clamp(0.65rem, 1.6vw, 1rem);
  border: 2px solid var(--fr-border);
  border-radius: 999px;
  background: var(--fr-panel);
  color: var(--fr-text);
  font: inherit;
  font-size: clamp(0.85rem, 1.35vw, 1.05rem);
  font-weight: 700;
  line-height: 1.2;
  text-align: center;
  text-overflow: ellipsis;
}

.ui-online__relay::placeholder {
  color: var(--fr-text-muted);
}

.ui-online__relay:focus-visible {
  outline: 3px solid var(--fr-focus);
  outline-offset: 2px;
  border-color: var(--fr-accent);
  background: var(--fr-button-bg);
}

.ui-online__status,
.ui-online__reason {
  margin: 0;
  max-width: min(92vw, 38rem);
  padding: clamp(0.35rem, 1vh, 0.65rem) clamp(0.75rem, 2vw, 1.25rem);
  border: 2px solid var(--fr-border);
  border-radius: clamp(0.85rem, 2vw, 1.35rem);
  background: var(--fr-panel);
  color: var(--fr-text);
  font-size: clamp(0.9rem, 1.6vw, 1.2rem);
  font-weight: 800;
  line-height: 1.3;
  text-align: center;
  overflow-wrap: anywhere;
}

.ui-online__reason--desync {
  border-color: var(--fr-danger);
  color: var(--fr-danger);
}

.ui-online__code-entry {
  position: relative;
  display: flex;
  align-items: center;
  justify-content: center;
  width: min(100%, 32rem);
  min-height: 44px;
  pointer-events: auto;
}

.ui-online__cells {
  display: flex;
  justify-content: center;
  gap: clamp(0.25rem, 0.9vw, 0.55rem);
  width: 100%;
  pointer-events: none;
}

.ui-online__cell {
  display: flex;
  flex: 0 0 auto;
  align-items: center;
  justify-content: center;
  width: clamp(2.75rem, 11vw, 4rem);
  min-width: 44px;
  height: clamp(3rem, 8vh, 4.25rem);
  min-height: 44px;
  border: 2px solid var(--fr-border);
  border-radius: clamp(0.85rem, 2vw, 1.35rem);
  background: var(--fr-panel);
  color: var(--fr-text);
  font-size: clamp(40px, 5vw, 3.25rem);
  font-weight: 900;
  line-height: 1;
}

.ui-online__cell--active {
  outline: 3px solid var(--fr-focus);
  outline-offset: 2px;
  border-color: var(--fr-accent);
  background: var(--fr-button-bg);
}

.ui-online__code-input {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  min-height: 44px;
  min-width: 44px;
  pointer-events: auto;
  border: 0;
  border-radius: clamp(0.85rem, 2vw, 1.35rem);
  background: transparent;
  color: transparent;
  caret-color: transparent;
  font: inherit;
  font-size: clamp(40px, 5vw, 3.25rem);
  line-height: 1;
  text-align: center;
  letter-spacing: clamp(0.4rem, 1.8vw, 0.9rem);
}

.ui-online__code-input:focus-visible {
  outline: 3px solid var(--fr-focus);
  outline-offset: 2px;
}

.ui-online__notice {
  margin: 0;
  max-width: min(92vw, 34rem);
  padding: clamp(0.2rem, 0.6vh, 0.4rem) clamp(0.6rem, 1.5vw, 1rem);
  border: 2px solid var(--fr-danger);
  border-radius: 999px;
  background: var(--fr-panel);
  color: var(--fr-danger);
  font-size: clamp(0.78rem, 1.2vw, 0.98rem);
  font-weight: 800;
  line-height: 1.25;
  text-align: center;
  overflow-wrap: anywhere;
}

.ui-online__room-code {
  display: flex;
  flex-wrap: nowrap;
  align-items: center;
  justify-content: center;
  gap: clamp(0.25rem, 0.9vw, 0.55rem);
  max-width: 100%;
  pointer-events: none;
}

.ui-online__code-letter {
  display: flex;
  flex: 0 0 auto;
  align-items: center;
  justify-content: center;
  width: clamp(2.75rem, 11vw, 4rem);
  min-width: 44px;
  height: clamp(3rem, 8vh, 4.25rem);
  min-height: 44px;
  border: 2px solid var(--fr-border);
  border-radius: clamp(0.85rem, 2vw, 1.35rem);
  background: var(--fr-panel);
  color: var(--fr-accent);
  font-size: clamp(40px, 5vw, 3.25rem);
  font-weight: 900;
  line-height: 1;
}

.ui-online__seats {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: clamp(0.25rem, 0.8vh, 0.5rem) clamp(0.35rem, 1vw, 0.65rem);
  width: 100%;
  max-width: 100%;
  pointer-events: none;
}

.ui-online__seat {
  display: flex;
  align-items: center;
  justify-content: center;
  min-height: 44px;
  min-width: 44px;
  padding: clamp(0.3rem, 0.8vh, 0.5rem) clamp(0.4rem, 1.1vw, 0.75rem);
  border: 2px solid var(--fr-border);
  border-radius: clamp(0.85rem, 2vw, 1.35rem);
  background: var(--fr-panel);
  color: var(--fr-text);
  font-size: clamp(0.78rem, 1.15vw, 0.98rem);
  font-weight: 800;
  line-height: 1.2;
  text-align: center;
  overflow-wrap: anywhere;
}

.ui-online__seat--own {
  border-color: var(--fr-accent);
}

.ui-online__seat--bot {
  border-style: dashed;
}

.ui-online__seat--empty {
  border-style: dashed;
  color: var(--fr-text-muted);
}

.ui-online__quality,
.ui-online__delay {
  margin: 0;
  max-width: min(92vw, 34rem);
  padding: clamp(0.2rem, 0.6vh, 0.4rem) clamp(0.6rem, 1.5vw, 1rem);
  border: 2px solid var(--fr-border);
  border-radius: 999px;
  background: var(--fr-panel);
  color: var(--fr-text);
  font-size: clamp(0.8rem, 1.25vw, 1rem);
  font-weight: 800;
  line-height: 1.2;
  text-align: center;
  overflow-wrap: anywhere;
}

.ui-online__quality {
  border-color: var(--fr-accent);
  color: var(--fr-accent);
}

.ui-online__confirm {
  width: min(94vw, 36rem);
  padding: clamp(0.65rem, 1.8vh, 1.1rem) clamp(0.75rem, 2vw, 1.35rem);
  border: 2px solid var(--fr-accent);
  border-radius: clamp(0.85rem, 2vw, 1.35rem);
  background: var(--fr-panel);
}

.ui-online__question {
  margin: 0;
  color: var(--fr-text);
  font-size: clamp(1rem, 2.2vw, 1.5rem);
  font-weight: 800;
  text-align: center;
  overflow-wrap: anywhere;
}

.ui-online__confirm-note {
  margin: 0;
  max-width: 100%;
  color: var(--fr-warning);
  font-size: clamp(0.82rem, 1.3vw, 1rem);
  font-weight: 800;
  line-height: 1.25;
  text-align: center;
  overflow-wrap: anywhere;
}

.ui-online-overlay__stall {
  width: min(92vw, 40rem);
  pointer-events: none;
}

.ui-online-overlay__waiting,
.ui-online-overlay__countdown {
  display: block;
  margin: clamp(0.15rem, 0.5vh, 0.3rem) auto;
  max-width: 100%;
  padding: clamp(0.35rem, 1vh, 0.6rem) clamp(0.8rem, 2vw, 1.4rem);
  border: 2px solid var(--fr-border);
  border-radius: 999px;
  background: var(--fr-panel);
  color: var(--fr-text);
  font-size: clamp(0.9rem, 1.7vw, 1.25rem);
  font-weight: 800;
  line-height: 1.2;
  text-align: center;
  overflow-wrap: anywhere;
  pointer-events: none;
}

.ui-online-overlay__countdown {
  border-color: var(--fr-warning);
  color: var(--fr-warning);
}

.ui-online-overlay__room {
  position: absolute;
  left: 50%;
  bottom: clamp(0.5rem, 2vh, 1.25rem);
  transform: translateX(-50%);
  margin: 0;
  max-width: min(92vw, 36rem);
  padding: clamp(0.2rem, 0.6vh, 0.4rem) clamp(0.6rem, 1.5vw, 1rem);
  border: 2px solid var(--fr-border);
  border-radius: 999px;
  background: var(--fr-panel);
  color: var(--fr-text);
  font-size: clamp(0.75rem, 1.3vw, 1rem);
  font-weight: 800;
  line-height: 1.2;
  text-align: center;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  pointer-events: none;
}

@media (max-width: 760px) {
  .ui-online__seats {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}
`;
}

export default onlineStyleText;
