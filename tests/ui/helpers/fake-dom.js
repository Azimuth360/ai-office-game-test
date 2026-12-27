// A small fake DOM for the UI tests. It counts created nodes, tracks writes and
// supports click dispatch with bubbling. No browser globals are involved.

function splitClasses(value) {
  return typeof value === 'string' && value.trim() !== '' ? value.trim().split(/\s+/) : [];
}

function parseSimple(part) {
  let rest = part.trim();
  const attrs = [];
  rest = rest.replace(/\[([^\]]+)\]/g, (_, inner) => {
    attrs.push(inner);
    return '';
  });
  const tokens = rest.split('.');
  const first = tokens.shift() ?? '';
  let tag = null;
  let id = null;
  if (first.startsWith('#')) {
    id = first.slice(1);
  } else if (first && first !== '*') {
    const hash = first.indexOf('#');
    if (hash >= 0) {
      tag = first.slice(0, hash);
      id = first.slice(hash + 1);
    } else {
      tag = first;
    }
  }
  const classes = tokens.filter(Boolean);
  return { tag: tag ? tag.toLowerCase() : null, id, classes, attrs };
}

function parseSelector(selector) {
  return String(selector).split(',').map((group) => group.trim().split(/\s+/).map(parseSimple));
}

function matchesSimple(el, simple) {
  if (!el || !el.tagName) return false;
  if (simple.tag && el.localName !== simple.tag) return false;
  if (simple.id) {
    const id = el.id || el.getAttribute('id');
    if (id !== simple.id) return false;
  }
  if (simple.classes.length > 0) {
    const classes = splitClasses(el.className);
    for (const name of simple.classes) if (!classes.includes(name)) return false;
  }
  for (const attr of simple.attrs) {
    const eq = attr.indexOf('=');
    if (eq === -1) {
      if (el.getAttribute(attr.trim()) === null) return false;
    } else {
      const name = attr.slice(0, eq).trim();
      let expected = attr.slice(eq + 1).trim();
      if ((expected.startsWith('"') && expected.endsWith('"'))
        || (expected.startsWith("'") && expected.endsWith("'"))) {
        expected = expected.slice(1, -1);
      }
      if (el.getAttribute(name) !== expected) return false;
    }
  }
  return true;
}

function matchesChain(el, parts, scope) {
  if (!matchesSimple(el, parts[parts.length - 1])) return false;
  let partIndex = parts.length - 2;
  let node = el.parentNode;
  while (partIndex >= 0 && node && node !== scope.parentNode) {
    if (matchesSimple(node, parts[partIndex])) partIndex -= 1;
    node = node.parentNode;
  }
  return partIndex < 0;
}

class FakeElement {
  constructor(tag, ownerDocument) {
    this.tagName = String(tag).toUpperCase();
    this.localName = String(tag).toLowerCase();
    this.ownerDocument = ownerDocument;
    this.parentNode = null;
    this.children = [];
    this._text = '';
    this._hidden = false;
    this._className = '';
    this._id = '';
    this._disabled = false;
    this._attributes = new Map();
    this._listeners = new Map();
    this._writes = 0;

    const element = this;
    this.style = new Proxy({}, {
      get(target, prop) {
        if (prop === 'setProperty') {
          return (name, value) => {
            if (target[name] !== String(value)) {
              target[name] = String(value);
              element._touch();
            }
          };
        }
        if (prop === 'getPropertyValue') return (name) => target[name] ?? '';
        if (prop === 'removeProperty') {
          return (name) => {
            if (Object.hasOwn(target, name)) {
              delete target[name];
              element._touch();
            }
          };
        }
        return target[prop];
      },
      set(target, prop, value) {
        const next = String(value);
        if (target[prop] !== next) {
          target[prop] = next;
          element._touch();
        }
        return true;
      },
    });

    this.classList = {
      add: (...names) => {
        const tokens = new Set(splitClasses(this._className));
        let changed = false;
        for (const name of names) {
          if (!tokens.has(name)) { tokens.add(name); changed = true; }
        }
        if (changed) { this._className = [...tokens].join(' '); this._touch(); }
      },
      remove: (...names) => {
        const tokens = splitClasses(this._className);
        const next = tokens.filter((token) => !names.includes(token));
        if (next.length !== tokens.length) { this._className = next.join(' '); this._touch(); }
      },
      contains: (name) => splitClasses(this._className).includes(name),
      toggle: (name, force) => {
        const has = splitClasses(this._className).includes(name);
        const on = force === undefined ? !has : Boolean(force);
        if (on === has) return on;
        if (on) this.classList.add(name);
        else this.classList.remove(name);
        return on;
      },
      get length() { return splitClasses(this._className).length; },
      toString: () => this._className,
    };
  }

  _touch() {
    this._writes += 1;
    if (this.ownerDocument) this.ownerDocument.writes += 1;
  }

  get writes() { return this._writes; }

  get textContent() {
    if (this.children.length === 0) return this._text;
    return this._text + this.children.map((child) => child.textContent).join('');
  }

  set textContent(value) {
    const next = value === null || value === undefined ? '' : String(value);
    if (this.children.length === 0 && this._text === next) return;
    for (const child of this.children) child.parentNode = null;
    this.children = [];
    this._text = next;
    this._touch();
  }

  get hidden() { return this._hidden; }

  set hidden(value) {
    const next = Boolean(value);
    if (this._hidden === next) return;
    this._hidden = next;
    this._touch();
  }

  get className() { return this._className; }

  set className(value) {
    const next = value === null || value === undefined ? '' : String(value);
    if (this._className === next) return;
    this._className = next;
    this._touch();
  }

  get id() { return this._id; }

  set id(value) {
    const next = value === null || value === undefined ? '' : String(value);
    if (this._id === next) return;
    this._id = next;
    this._touch();
  }

  get disabled() { return this._disabled; }

  set disabled(value) {
    const next = Boolean(value);
    if (this._disabled === next) return;
    this._disabled = next;
    this._touch();
  }

  get childNodes() { return this.children; }

  get firstChild() { return this.children.length > 0 ? this.children[0] : null; }

  get lastChild() { return this.children.length > 0 ? this.children[this.children.length - 1] : null; }

  get childElementCount() { return this.children.length; }

  get firstElementChild() { return this.firstChild; }

  get lastElementChild() { return this.lastChild; }

  appendChild(child) {
    if (!child) throw new TypeError('appendChild needs a node');
    if (child.parentNode) child.parentNode.removeChild(child);
    child.parentNode = this;
    this.children.push(child);
    this._touch();
    return child;
  }

  append(...nodes) {
    for (const node of nodes) if (node) this.appendChild(node);
  }

  insertBefore(child, reference) {
    if (!reference) return this.appendChild(child);
    if (child.parentNode) child.parentNode.removeChild(child);
    const index = this.children.indexOf(reference);
    if (index < 0) return this.appendChild(child);
    child.parentNode = this;
    this.children.splice(index, 0, child);
    this._touch();
    return child;
  }

  removeChild(child) {
    const index = this.children.indexOf(child);
    if (index < 0) throw new Error('removeChild: not a child');
    this.children.splice(index, 1);
    child.parentNode = null;
    this._touch();
    return child;
  }

  remove() {
    if (this.parentNode) this.parentNode.removeChild(this);
  }

  replaceChildren(...nodes) {
    for (const child of this.children) child.parentNode = null;
    this.children = [];
    this._text = '';
    for (const node of nodes) {
      if (!node) continue;
      if (node.parentNode) node.parentNode.removeChild(node);
      node.parentNode = this;
      this.children.push(node);
    }
    this._touch();
  }

  contains(node) {
    let current = node;
    while (current) {
      if (current === this) return true;
      current = current.parentNode;
    }
    return false;
  }

  setAttribute(name, value) {
    const key = String(name);
    const next = String(value);
    if (key === 'class') { this.className = next; return; }
    if (key === 'hidden') { this.hidden = true; return; }
    if (key === 'id') { this.id = next; return; }
    const previous = this._attributes.get(key);
    if (previous === next) return;
    this._attributes.set(key, next);
    this._touch();
  }

  getAttribute(name) {
    const key = String(name);
    if (key === 'class') return this._className === '' ? null : this._className;
    if (key === 'hidden') return this._hidden ? '' : null;
    if (key === 'id') return this._id === '' ? null : this._id;
    return this._attributes.has(key) ? this._attributes.get(key) : null;
  }

  hasAttribute(name) { return this.getAttribute(name) !== null; }

  removeAttribute(name) {
    const key = String(name);
    if (key === 'class') { this.className = ''; return; }
    if (key === 'hidden') { this.hidden = false; return; }
    if (key === 'id') { this.id = ''; return; }
    if (this._attributes.has(key)) {
      this._attributes.delete(key);
      this._touch();
    }
  }

  addEventListener(type, listener) {
    if (!this._listeners.has(type)) this._listeners.set(type, []);
    this._listeners.get(type).push(listener);
  }

  removeEventListener(type, listener) {
    const list = this._listeners.get(type);
    if (!list) return;
    const index = list.indexOf(listener);
    if (index >= 0) list.splice(index, 1);
  }

  dispatchEvent(event) {
    const evt = event || {};
    if (!evt.target) evt.target = this;
    evt.currentTarget = this;
    const listeners = (this._listeners.get(evt.type) ?? []).slice();
    for (const listener of listeners) listener.call(this, evt);
    if (evt.bubbles !== false && !evt.propagationStopped && this.parentNode) {
      this.parentNode.dispatchEvent(evt);
    }
    return !evt.defaultPrevented;
  }

  click() {
    if (this._disabled) return;
    const event = {
      type: 'click',
      bubbles: true,
      defaultPrevented: false,
      propagationStopped: false,
      target: null,
      currentTarget: null,
      preventDefault() { this.defaultPrevented = true; },
      stopPropagation() { this.propagationStopped = true; },
    };
    this.dispatchEvent(event);
  }

  focus() {
    if (this.ownerDocument) this.ownerDocument.activeElement = this;
  }

  blur() {
    if (this.ownerDocument && this.ownerDocument.activeElement === this) {
      this.ownerDocument.activeElement = null;
    }
  }

  querySelectorAll(selector) {
    const groups = parseSelector(selector);
    const out = [];
    const walk = (node) => {
      for (const child of node.children) {
        if (groups.some((parts) => matchesChain(child, parts, this))) out.push(child);
        walk(child);
      }
    };
    walk(this);
    return out;
  }

  querySelector(selector) {
    return this.querySelectorAll(selector)[0] ?? null;
  }

  matches(selector) {
    const groups = parseSelector(selector);
    return groups.some((parts) => matchesChain(this, parts, this.parentNode ?? this));
  }
}

class FakeDocument {
  constructor() {
    this.createdNodes = [];
    this.writes = 0;
    this.activeElement = null;
  }

  createElement(tag) {
    const node = new FakeElement(tag, this);
    this.createdNodes.push(node);
    return node;
  }

  createTextNode(text) {
    const node = new FakeElement('#text', this);
    node.localName = '#text';
    node.tagName = '#TEXT';
    node._text = String(text ?? '');
    this.createdNodes.push(node);
    return node;
  }

  get createdCount() { return this.createdNodes.length; }

  get nodesCreated() { return this.createdNodes.length; }

  get created() { return this.createdNodes; }
}

/**
 * Creates an isolated fake document and root element.
 *
 * @param {string} [rootTag] root tag name
 * @returns {{document: FakeDocument, root: FakeElement}} fake DOM fixture
 */
export function createFakeDom(rootTag = 'div') {
  const document = new FakeDocument();
  const root = document.createElement(rootTag);
  return { document, root };
}

/** Alias for tests that only need the document. */
export function createFakeDocument() {
  return new FakeDocument();
}

/** Alias for tests that only need a fresh root element with its document. */
export function createFakeRoot(tag = 'div') {
  return createFakeDom(tag);
}

export { FakeDocument, FakeElement };
