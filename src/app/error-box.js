// Error box helper shared by src/main.js and its tests.
import { TITLE } from '../contracts/constants.js';

/**
 * Extracts a readable cause label without assuming the cause has a stack.
 * @param {unknown} cause
 * @returns {string}
 */
function formatCause(cause) {
  if (cause && typeof cause === 'object') {
    const name = typeof cause.name === 'string' && cause.name ? cause.name : '';
    const message = 'message' in cause && cause.message !== undefined && cause.message !== null
      ? String(cause.message)
      : '';
    if (message) return name ? `${name}: ${message}` : message;
  }
  return String(cause);
}

/**
 * Renders an error for the page's error box. The name and message always come first, followed by
 * the stack when it adds information, and the cause's message when present.
 * @param {unknown} error
 * @param {string} [title]
 * @param {boolean} [stopped] true once the game has started, false during startup
 * @returns {string}
 */
export function formatError(error, title = TITLE, stopped = false) {
  let detail = String(error);
  if (error && typeof error === 'object') {
    const name = typeof error.name === 'string' && error.name ? error.name : '';
    const message = 'message' in error && error.message !== undefined && error.message !== null
      ? String(error.message)
      : '';
    const head = name && message ? `${name}: ${message}` : (message || name || String(error));
    detail = head;

    const stack = typeof error.stack === 'string' ? error.stack : '';
    if (stack) {
      let rest = stack;
      if (rest.startsWith(head)) rest = rest.slice(head.length);
      else if (message && rest.startsWith(message)) rest = rest.slice(message.length);
      else if (message) {
        const newline = rest.search(/\r?\n/);
        const firstLine = (newline === -1 ? rest : rest.slice(0, newline)).replace(/\r$/, '');
        if (firstLine === message || firstLine.endsWith(`: ${message}`)) {
          rest = newline === -1 ? '' : rest.slice(newline);
        }
      }
      if (rest.startsWith('\r\n')) rest = rest.slice(2);
      else if (rest.startsWith('\n')) rest = rest.slice(1);
      rest = rest.replace(/^\r?\n/, '');
      if (rest) detail = `${head}\n${rest}`;
    }

    if ('cause' in error && error.cause !== undefined && error.cause !== null) {
      detail = `${detail}\nCaused by: ${formatCause(error.cause)}`;
    }
  }
  const wording = stopped ? 'stopped' : 'could not start';
  return `${title} ${wording}: ${detail}`;
}

/**
 * Shows an error in a DOM-like box. Safe when the box is missing.
 * @param {{textContent: string, hidden: boolean}|null|undefined} box
 * @param {unknown} error
 * @param {string} [title]
 * @param {boolean} [stopped] true once the game has started, false during startup
 */
export function showError(box, error, title = TITLE, stopped = false) {
  if (!box) return;
  box.textContent = formatError(error, title, stopped);
  box.hidden = false;
}
