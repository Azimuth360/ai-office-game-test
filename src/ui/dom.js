// Small DOM helpers for the FUSE RIOT overlay. Every node is created through the
// document that owns the UI root, so the UI works in a browser and under a fake DOM.

/**
 * Creates an element through `doc`. No browser globals are touched.
 *
 * @param {{createElement: (tag: string) => object}} doc owning document
 * @param {string} tag element tag name
 * @param {string} [className] initial class list
 * @param {string} [text] initial text content
 * @returns {object} the new element
 */
export function el(doc, tag, className = '', text = '') {
  const node = doc.createElement(tag);
  if (className) node.className = className;
  if (text !== '') node.textContent = String(text);
  return node;
}

/**
 * Binds the element helper to one owning doc.
 *
 * @param {{createElement: (tag: string) => object}} doc owning doc
 * @returns {(tag: string, className?: string, text?: string) => object} helper
 */
export function elementFactory(doc) {
  return (tag, className, text) => el(doc, tag, className ?? '', text ?? '');
}

/**
 * Writes text only when it actually changed. Reads of textContent never mutate.
 *
 * @param {object} node element whose text is managed
 * @param {string|number|null|undefined} text new text
 * @returns {boolean} true when a write happened
 */
export function setText(node, text) {
  const next = text === null || text === undefined ? '' : String(text);
  if (node.textContent === next) return false;
  node.textContent = next;
  return true;
}

/**
 * Writes hidden only when the boolean changed.
 *
 * @param {object} node element to show or hide
 * @param {boolean} hidden desired hidden state
 * @returns {boolean} true when a write happened
 */
export function setHidden(node, hidden) {
  const next = Boolean(hidden);
  if (node.hidden === next) return false;
  node.hidden = next;
  return true;
}

/**
 * Toggles one class token in node.className without touching the rest.
 *
 * @param {object} node element whose class list is managed
 * @param {string} name single class token
 * @param {boolean} on whether the token should be present
 * @returns {boolean} true when a write happened
 */
export function setClass(node, name, on) {
  const current = typeof node.className === 'string' ? node.className : '';
  const tokens = current === '' ? [] : current.split(/\s+/).filter(Boolean);
  const has = tokens.includes(name);
  if (Boolean(on) === has) return false;
  const next = on ? [...tokens, name] : tokens.filter((token) => token !== name);
  node.className = next.join(' ');
  return true;
}

/**
 * Sets an attribute only when its value changed.
 *
 * @param {object} node element whose attribute is managed
 * @param {string} name attribute name
 * @param {string|null|undefined} value attribute value, null to remove
 * @returns {boolean} true when a write happened
 */
export function setAttribute(node, name, value) {
  if (value === null || value === undefined) {
    if (typeof node.getAttribute === 'function' && node.getAttribute(name) === null) return false;
    node.removeAttribute(name);
    return true;
  }
  const next = String(value);
  if (typeof node.getAttribute === 'function' && node.getAttribute(name) === next) return false;
  node.setAttribute(name, next);
  return true;
}

/**
 * Removes every child of a node.
 *
 * @param {object} node container to empty
 * @returns {void}
 */
export function clearChildren(node) {
  while (node.firstChild) node.removeChild(node.firstChild);
}
