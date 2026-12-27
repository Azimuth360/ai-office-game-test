// Error box helper shared by src/main.js and its tests.
import { TITLE } from '../contracts/constants.js';

/**
 * Renders an error for the page's error box. The stack is kept because it names the failing lane.
 * @param {unknown} error
 * @param {string} [title]
 * @returns {string}
 */
export function formatError(error, title = TITLE) {
  let detail;
  if (error && typeof error === 'object' && 'stack' in error && error.stack) {
    detail = String(error.stack);
  } else if (error && typeof error === 'object' && 'message' in error && error.message) {
    detail = String(error.message);
  } else {
    detail = String(error);
  }
  return `${title} could not start: ${detail}`;
}

/**
 * Shows an error in a DOM-like box. Safe when the box is missing.
 * @param {{textContent: string, hidden: boolean}|null|undefined} box
 * @param {unknown} error
 * @param {string} [title]
 */
export function showError(box, error, title = TITLE) {
  if (!box) return;
  box.textContent = formatError(error, title);
  box.hidden = false;
}
