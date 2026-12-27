// Online screen: room creation, five-cell code entry, room seats, match, desync and closed.
// Every state follows model.net.phase and every screen has a working way out.

import { NET } from '../../contracts/net.js';
import { createMenu } from '../menu.js';
import { setAttribute, setClass, setHidden, setText } from '../dom.js';
import {
  checkRelay, defaultRelay, formatDelay, formatQuality, isSecurePage, peerOfSeat,
  reasonMessage, roomCodeAriaLabel, roomCodeOf, seatLine,
} from './messages.js';
import { onlineShared } from './shared.js';

const CODE_LENGTH = NET.roomCodeLength;
const ALPHABET = NET.roomCodeAlphabet;
const MAX_RELAY_LENGTH = 200;
const MAX_SEATS = 4;
const CODE_NOTICE = 'Enter all five characters';
const HOST_NOTE = 'Everyone else will be sent out';

/**
 * True for a plain object value.
 *
 * @param {*} value candidate value
 * @returns {boolean} whether it is a non-array object
 */
function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/**
 * Reads the current model through ctx, tolerating a missing reader.
 *
 * @param {object} ctx UI context
 * @returns {object} model object
 */
function readModel(ctx) {
  try {
    if (ctx && typeof ctx.getModel === 'function') {
      const model = ctx.getModel();
      if (isObject(model)) return model;
    }
  } catch {
    // A broken model reader is treated as an empty model.
  }
  return {};
}

/**
 * Returns the net status from a model, or null.
 *
 * @param {object} model UI model
 * @returns {object|null} NetStatus-like object or null
 */
function netOf(model) {
  return isObject(model) && isObject(model.net) ? model.net : null;
}

/**
 * Normalizes a net status to one of the screen phases. Missing status means local.
 *
 * @param {object|null} net NetStatus-like object
 * @returns {string} phase name
 */
function phaseOf(net) {
  if (net && typeof net.phase === 'string' && net.phase !== '') return net.phase;
  return 'local';
}

/**
 * Value signature used to notice when the net status really changed after a leave.
 *
 * @param {object|null} net NetStatus-like object
 * @returns {string} stable signature
 */
function netSignature(net) {
  if (!isObject(net)) return 'null';
  const waiting = Array.isArray(net.waitingFor) ? net.waitingFor.join(',') : '';
  return [
    net.phase, net.reason, net.peer, net.roomCode, net.rttMs, net.delayTicks,
    net.stalledTicks, waiting,
  ].map((value) => String(value)).join('|');
}

/**
 * True when the seat belongs to this computer in the current net status.
 *
 * @param {object} seat LobbySeat-shaped seat
 * @param {object|null} net NetStatus-like object
 * @returns {boolean} whether this computer owns the seat
 */
function isOwnSeat(seat, net) {
  if (!isObject(seat) || seat.kind !== 'human') return false;
  if (!isObject(net) || !Number.isInteger(net.peer)) return false;
  const peer = peerOfSeat(seat);
  return peer === null || peer === net.peer;
}

/**
 * Builds the online screen.
 *
 * @param {object} ctx UI context from router.js
 * @returns {object} screen factory shape
 */
export function createOnlineScreen(ctx) {
  const root = ctx.el('section', 'ui-screen ui-overlay ui-online');
  const heading = ctx.el('h1', 'ui-heading', 'Online');
  const shared = onlineShared(ctx);
  const pageDoc = root.ownerDocument;

  let model = readModel(ctx);
  let net = netOf(model);
  let lastPhase = null;
  let view = 'start';
  let activeView = null;
  /** @type {string[]} five code cells, each empty or one alphabet character */
  let code = Array.from({ length: CODE_LENGTH }, () => '');
  let cellIndex = 0;
  let codeNotice = '';
  let openingGuard = false;
  let pendingStart = null;
  let confirmFrom = 'room';
  let focusBeforeConfirm = 0;

  // ---------- shared node helpers ----------

  /**
   * Sets the one active view container under the root. Existing nodes are moved, never remade.
   *
   * @param {string} name view id
   * @returns {void}
   */
  function showView(name) {
    const target = containerFor(name);
    if (activeView !== target) {
      if (activeView && activeView.parentNode === root) root.removeChild(activeView);
      root.appendChild(target);
      activeView = target;
    }
    view = name;
  }

  /**
   * Chooses the container node for a view id.
   *
   * @param {string} name view id
   * @returns {object} container node
   */
  function containerFor(name) {
    if (name === 'code') return codeView;
    if (name === 'connecting') return connectingView;
    if (name === 'room') return roomView;
    if (name === 'match') return matchView;
    if (name === 'desync') return desyncView;
    if (name === 'closed') return closedView;
    if (name === 'confirm') return confirmView;
    return startView;
  }

  /**
   * Stops the browser default and bubbling for a handled key event when available.
   *
   * @param {object} event key event
   * @returns {void}
   */
  function stopEvent(event) {
    if (!event) return;
    if (typeof event.preventDefault === 'function') event.preventDefault();
    if (typeof event.stopPropagation === 'function') event.stopPropagation();
  }

  // ---------- relay address ----------

  const relayInput = ctx.el('input', 'ui-online__relay ui-online__relay-input');
  setAttribute(relayInput, 'type', 'text');
  setAttribute(relayInput, 'maxlength', String(MAX_RELAY_LENGTH));
  setAttribute(relayInput, 'aria-label', 'Relay address');
  setAttribute(relayInput, 'autocomplete', 'off');
  setAttribute(relayInput, 'spellcheck', 'false');
  relayInput.maxLength = MAX_RELAY_LENGTH;
  const initialRelay = defaultRelay(pageDoc).slice(0, MAX_RELAY_LENGTH);
  relayInput.value = initialRelay;

  /**
   * Reads the relay address, enforcing the 200 character limit.
   *
   * @returns {string} current address text
   */
  function relayAddress() {
    let address = typeof relayInput.value === 'string' ? relayInput.value : '';
    if (address.length > MAX_RELAY_LENGTH) {
      address = address.slice(0, MAX_RELAY_LENGTH);
      relayInput.value = address;
    }
    return address;
  }

  /**
   * Checks the current relay address on the current page.
   *
   * @returns {{url: string}|{error: string}} checked relay result
   */
  function checkedRelay() {
    return checkRelay(relayAddress(), isSecurePage(pageDoc));
  }

  /**
   * Focuses the relay field when the element supports focus.
   *
   * @returns {void}
   */
  function focusRelayInput() {
    if (typeof relayInput.focus === 'function') relayInput.focus();
  }

  /**
   * Blurs the relay field when the element supports blur.
   *
   * @returns {void}
   */
  function blurRelayInput() {
    if (typeof relayInput.blur === 'function') relayInput.blur();
  }

  /**
   * Keeps the relay field within its limit and refreshes the start menu hint.
   *
   * @returns {void}
   */
  function onRelayInput() {
    relayAddress();
    renderStart();
  }

  /**
   * Leaves the relay field with Escape without sending the key to the menu.
   *
   * @param {object} event key event
   * @returns {void}
   */
  function onRelayKeyDown(event) {
    if (!event) return;
    const key = typeof event.key === 'string' ? event.key : '';
    const codeName = typeof event.code === 'string' ? event.code : '';
    if (key !== 'Escape' && codeName !== 'Escape') return;
    if (event.repeat === true) return;
    stopEvent(event);
    blurRelayInput();
  }

  relayInput.addEventListener('input', onRelayInput);
  relayInput.addEventListener('keydown', onRelayKeyDown);

  // ---------- start view ----------

  const startMenu = createMenu(ctx, { className: 'ui-online__menu' });
  const startView = ctx.el('div', 'ui-online__start');
  startView.append(relayInput, startMenu.root);

  /**
   * Emits the create command after re-checking the relay address.
   *
   * @returns {void}
   */
  function createRoom() {
    const result = checkedRelay();
    if (result.error) return;
    ctx.emit({ type: 'online', relay: result.url, room: null });
  }

  /**
   * Renders the start menu, disabling Create and Join while the address has an error.
   *
   * @returns {{url: string}|{error: string}} current relay result
   */
  function renderStart() {
    const result = checkedRelay();
    const error = result.error ?? '';
    const disabled = error !== '';
    startMenu.setItems([
      {
        id: 'create',
        label: 'Create room',
        kind: 'action',
        disabled,
        hint: error,
        onConfirm: () => createRoom(),
      },
      {
        id: 'join-code',
        label: 'Join with a code',
        kind: 'action',
        disabled,
        hint: error,
        onConfirm: (deviceId) => openCodeEntry(deviceId ?? null),
      },
      {
        id: 'relay',
        label: 'Relay address',
        kind: 'action',
        onConfirm: () => focusRelayInput(),
      },
      {
        id: 'back',
        label: 'Back',
        kind: 'action',
        onConfirm: () => ctx.back(),
      },
    ]);
    return result;
  }

  // ---------- code entry view ----------

  const codeView = ctx.el('div', 'ui-online__code');
  const codeEntry = ctx.el('div', 'ui-online__code-entry');
  const cellsRoot = ctx.el('div', 'ui-online__cells');
  /** @type {object[]} */
  const cellNodes = [];
  for (let i = 0; i < CODE_LENGTH; i += 1) {
    const cell = ctx.el('span', 'ui-online__cell');
    setAttribute(cell, 'aria-label', `Code character ${i + 1}`);
    cellNodes.push(cell);
    cellsRoot.appendChild(cell);
  }
  const codeInput = ctx.el('input', 'ui-online__code-input');
  setAttribute(codeInput, 'type', 'text');
  setAttribute(codeInput, 'maxlength', String(CODE_LENGTH));
  setAttribute(codeInput, 'aria-label', 'Room code');
  setAttribute(codeInput, 'autocomplete', 'off');
  setAttribute(codeInput, 'spellcheck', 'false');
  codeInput.maxLength = CODE_LENGTH;
  codeInput.value = '';
  const codeNoticeNode = ctx.el('p', 'ui-online__notice');
  codeNoticeNode.hidden = true;
  codeEntry.append(cellsRoot, codeInput);
  codeView.append(codeEntry, codeNoticeNode);

  /**
   * Filters text to upper-case room-code characters, at most five.
   *
   * @param {*} raw raw typed or pasted text
   * @returns {string} filtered code text
   */
  function sanitizeCode(raw) {
    if (typeof raw !== 'string') return '';
    const upper = raw.toUpperCase();
    let out = '';
    for (const ch of upper) {
      if (!ALPHABET.includes(ch)) continue;
      out += ch;
      if (out.length >= CODE_LENGTH) break;
    }
    return out;
  }

  /**
   * Current code text from the five cells.
   *
   * @returns {string} code text
   */
  function codeString() {
    return code.join('');
  }

  /**
   * True when every cell holds one allowed character.
   *
   * @returns {boolean} whether the code is complete
   */
  function codeComplete() {
    return code.length === CODE_LENGTH
      && code.every((ch) => typeof ch === 'string' && ch.length === 1 && ALPHABET.includes(ch));
  }

  /**
   * Focuses the code field when the element supports focus.
   *
   * @returns {void}
   */
  function focusCodeInput() {
    if (typeof codeInput.focus === 'function') codeInput.focus();
  }

  /**
   * Blurs the code field when the element supports blur.
   *
   * @returns {void}
   */
  function blurCodeInput() {
    if (typeof codeInput.blur === 'function') codeInput.blur();
  }

  /**
   * Writes the cells and notice from the current code state.
   *
   * @returns {void}
   */
  function renderCode() {
    for (let i = 0; i < CODE_LENGTH; i += 1) {
      setText(cellNodes[i], code[i] ?? '');
      setClass(cellNodes[i], 'ui-online__cell--active', i === cellIndex);
    }
    setText(codeNoticeNode, codeNotice);
    setHidden(codeNoticeNode, codeNotice === '');
  }

  /**
   * Copies the code state into the real input when it differs.
   *
   * @returns {void}
   */
  function syncCodeInput() {
    const text = codeString();
    if (codeInput.value !== text) codeInput.value = text;
  }

  /**
   * Replaces the code cells from filtered input text.
   *
   * @param {string} raw text from typing or pasting
   * @returns {void}
   */
  function setCodeFromString(raw) {
    const filtered = sanitizeCode(raw);
    code = Array.from({ length: CODE_LENGTH }, (_, i) => filtered[i] ?? '');
    if (codeInput.value !== filtered) codeInput.value = filtered;
    codeNotice = '';
    cellIndex = Math.min(filtered.length, CODE_LENGTH - 1);
    renderCode();
  }

  /**
   * Appends one typed character to the code cells.
   *
   * @param {string} ch typed character
   * @returns {void}
   */
  function appendCodeChar(ch) {
    const next = sanitizeCode(codeString() + ch);
    setCodeFromString(next);
  }

  /**
   * Removes the last entered character.
   *
   * @returns {void}
   */
  function removeLastCodeChar() {
    const next = sanitizeCode(codeString()).slice(0, -1);
    setCodeFromString(next);
  }

  /**
   * Applies whatever is currently in the real input, filtering it first.
   *
   * @returns {void}
   */
  function onCodeInput() {
    openingGuard = false;
    const raw = typeof codeInput.value === 'string' ? codeInput.value : '';
    setCodeFromString(raw);
  }

  /**
   * Handles paste on the code field directly for clipboards in tests and browsers.
   *
   * @param {object} event paste event
   * @returns {void}
   */
  function onCodePaste(event) {
    openingGuard = false;
    const clip = event && event.clipboardData ? event.clipboardData : null;
    if (!clip || typeof clip.getData !== 'function') {
      const raw = typeof codeInput.value === 'string' ? codeInput.value : '';
      setCodeFromString(raw);
      return;
    }
    let text = '';
    try {
      text = clip.getData('text/plain');
    } catch {
      text = '';
    }
    if (typeof text !== 'string' || text === '') {
      try {
        text = clip.getData('text');
      } catch {
        text = '';
      }
    }
    if (typeof text !== 'string' || text === '') {
      const raw = typeof codeInput.value === 'string' ? codeInput.value : '';
      setCodeFromString(raw);
      return;
    }
    stopEvent(event);
    // A whole code replaces the old one, so a kept code never blocks a new one.
    const pasted = sanitizeCode(text);
    setCodeFromString(pasted.length === CODE_LENGTH ? pasted : codeString() + pasted);
  }

  /**
   * Derives a single printable character from a key event, including code-only events.
   *
   * @param {object} event key event
   * @returns {string} one character, or an empty string
   */
  function charFromEvent(event) {
    const key = event && typeof event.key === 'string' ? event.key : '';
    if (key.length === 1) return key;
    const codeName = event && typeof event.code === 'string' ? event.code : '';
    if (/^Key[A-Z]$/.test(codeName)) return codeName.slice(3).toLowerCase();
    if (/^Digit[0-9]$/.test(codeName)) return codeName.slice(5);
    if (codeName === 'Minus') return '-';
    if (codeName === 'Space') return ' ';
    if (/^Numpad[0-9]$/.test(codeName)) return codeName.slice(6);
    return '';
  }

  /**
   * Handles keys on the code field: Enter joins, Escape leaves the field, typing filters.
   *
   * @param {object} event key event
   * @returns {void}
   */
  function onCodeKeyDown(event) {
    if (!event) return;
    // Shortcuts such as Ctrl+V belong to the browser. The paste and input listeners filter what they bring.
    if (event.ctrlKey === true || event.metaKey === true || event.altKey === true) return;
    const key = typeof event.key === 'string' ? event.key : '';
    const codeName = typeof event.code === 'string' ? event.code : '';
    const isEscape = key === 'Escape' || codeName === 'Escape';
    const isEnter = key === 'Enter' || codeName === 'Enter' || codeName === 'NumpadEnter';
    const isBackspace = key === 'Backspace' || codeName === 'Backspace';
    const isConfirmKey = isEnter || key === ' ' || codeName === 'Space' || codeName === 'Numpad0';
    const ch = charFromEvent(event);
    const isChar = ch !== '';
    if (event.repeat === true) {
      if (isEscape || isEnter || isBackspace || isChar) stopEvent(event);
      return;
    }
    if (openingGuard && isConfirmKey && !codeComplete()) {
      stopEvent(event);
      openingGuard = false;
      return;
    }
    if (isEscape || isEnter || isBackspace || isChar) openingGuard = false;
    if (isEscape) {
      stopEvent(event);
      blurCodeInput();
      return;
    }
    if (isEnter) {
      stopEvent(event);
      attemptJoinFromCode();
      return;
    }
    // With text selected, the browser replaces or deletes it, and onCodeInput filters the result.
    if ((isBackspace || isChar) && codeInput.selectionStart !== codeInput.selectionEnd) return;
    if (isBackspace) {
      stopEvent(event);
      removeLastCodeChar();
      return;
    }
    if (isChar) {
      stopEvent(event);
      appendCodeChar(ch);
    }
  }

  codeInput.addEventListener('input', onCodeInput);
  codeInput.addEventListener('keydown', onCodeKeyDown);
  codeInput.addEventListener('paste', onCodePaste);

  /**
   * Opens code entry. Keyboard input and pointer clicks focus the real input; gamepads do not.
   *
   * @param {string|null} deviceId originating device id, null for a click
   * @returns {void}
   */
  function openCodeEntry(deviceId) {
    const fromKeyboard = typeof deviceId === 'string' && deviceId.startsWith('kb:');
    const fromClick = deviceId === null || deviceId === undefined;
    cellIndex = 0;
    openingGuard = fromKeyboard;
    codeNotice = '';
    syncCodeInput();
    showView('code');
    renderCode();
    if (fromKeyboard || fromClick) focusCodeInput();
  }

  /**
   * Returns from code entry to the start view, keeping the typed code and address.
   *
   * @returns {void}
   */
  function backToStart() {
    blurCodeInput();
    renderStart();
    showView('start');
  }

  /**
   * Changes the focused letter up or down and wraps, starting from the alphabet ends when empty.
   *
   * @param {number} step -1 for up, 1 for down
   * @returns {void}
   */
  function changeCell(step) {
    const current = code[cellIndex] ?? '';
    const length = ALPHABET.length;
    let next = 0;
    if (current === '' || !ALPHABET.includes(current)) {
      next = step > 0 ? 0 : length - 1;
    } else {
      next = (ALPHABET.indexOf(current) + step + length) % length;
    }
    code[cellIndex] = ALPHABET[next];
    codeNotice = '';
    syncCodeInput();
    renderCode();
  }

  /**
   * Moves the focused cell left or right within the five cells.
   *
   * @param {number} step -1 for left, 1 for right
   * @returns {void}
   */
  function moveCell(step) {
    const next = Math.min(CODE_LENGTH - 1, Math.max(0, cellIndex + step));
    if (next === cellIndex) return;
    cellIndex = next;
    renderCode();
  }

  /**
   * Moves to the next cell on confirm, or joins from the last cell.
   *
   * @returns {void}
   */
  function confirmCell() {
    if (cellIndex < CODE_LENGTH - 1) {
      cellIndex += 1;
      renderCode();
      return;
    }
    attemptJoinFromCode();
  }

  /**
   * Joins with the five-character code, or says what is missing.
   *
   * @returns {void}
   */
  function attemptJoinFromCode() {
    if (typeof codeInput.value === 'string' && codeInput.value !== codeString()) {
      setCodeFromString(codeInput.value);
    }
    if (!codeComplete()) {
      codeNotice = CODE_NOTICE;
      renderCode();
      return;
    }
    const result = checkedRelay();
    if (result.error) {
      codeNotice = result.error;
      renderCode();
      return;
    }
    codeNotice = '';
    renderCode();
    ctx.emit({ type: 'online', relay: result.url, room: codeString() });
  }

  // ---------- connecting view ----------

  const connectingView = ctx.el('div', 'ui-online__connecting');
  const connectingText = ctx.el('p', 'ui-online__status', 'Connecting...');
  const connectingMenu = createMenu(ctx, {
    className: 'ui-online__menu',
    items: [{
      id: 'cancel',
      label: 'Cancel',
      kind: 'action',
      onConfirm: () => leaveRoom(false),
    }],
  });
  connectingView.append(connectingText, connectingMenu.root);

  // ---------- room view ----------

  const roomView = ctx.el('div', 'ui-online__room');
  const roomCodeNode = ctx.el('div', 'ui-online__room-code');
  setAttribute(roomCodeNode, 'role', 'group');
  setAttribute(roomCodeNode, 'aria-label', 'Room code');
  /** @type {object[]} */
  const codeLetterNodes = [];
  for (let i = 0; i < CODE_LENGTH; i += 1) {
    const letter = ctx.el('span', 'ui-online__code-letter');
    codeLetterNodes.push(letter);
    roomCodeNode.appendChild(letter);
  }
  const seatsRoot = ctx.el('div', 'ui-online__seats');
  /** @type {object[]} */
  const seatNodes = [];
  for (let i = 0; i < MAX_SEATS; i += 1) {
    const seat = ctx.el('div', 'ui-online__seat');
    seatNodes.push(seat);
    seatsRoot.appendChild(seat);
  }
  const qualityNode = ctx.el('p', 'ui-online__quality');
  const delayNode = ctx.el('p', 'ui-online__delay');
  const roomMenu = createMenu(ctx, {
    className: 'ui-online__menu',
    items: [
      {
        id: 'go-lobby',
        label: 'Go to lobby',
        kind: 'action',
        onConfirm: () => ctx.go('lobby'),
      },
      {
        id: 'leave',
        label: 'Leave room',
        kind: 'action',
        onConfirm: () => openConfirm('room'),
      },
    ],
  });
  roomView.append(roomCodeNode, seatsRoot, qualityNode, delayNode, roomMenu.root);

  /**
   * Updates the room code letters, four seat lines, quality and delay in place.
   *
   * @returns {void}
   */
  function renderRoom() {
    const lobby = isObject(model.lobby) ? model.lobby : null;
    const roomCode = roomCodeOf(net, lobby);
    const letters = [...roomCode];
    for (let i = 0; i < CODE_LENGTH; i += 1) {
      setText(codeLetterNodes[i], letters[i] ?? '');
    }
    setAttribute(roomCodeNode, 'aria-label', roomCodeAriaLabel(roomCode));
    const seats = lobby && Array.isArray(lobby.seats) ? lobby.seats : [];
    for (let i = 0; i < MAX_SEATS; i += 1) {
      const seat = seats[i];
      const kind = isObject(seat) && typeof seat.kind === 'string' ? seat.kind : 'off';
      setText(seatNodes[i], seatLine(seat, i, net));
      setClass(seatNodes[i], 'ui-online__seat--bot', kind === 'bot');
      setClass(seatNodes[i], 'ui-online__seat--own', isOwnSeat(seat, net));
      setClass(seatNodes[i], 'ui-online__seat--empty', kind !== 'human' && kind !== 'bot');
    }
    setText(qualityNode, formatQuality(net ? net.rttMs : 0));
    setText(delayNode, formatDelay(net ? net.delayTicks : 0));
  }

  // ---------- match view ----------

  const matchView = ctx.el('div', 'ui-online__match');
  const matchText = ctx.el('p', 'ui-online__status', 'Match running');
  const matchMenu = createMenu(ctx, {
    className: 'ui-online__menu',
    items: [
      {
        id: 'return',
        label: 'Return to match',
        kind: 'action',
        onConfirm: () => ctx.go('hud'),
      },
      {
        id: 'leave',
        label: 'Leave room',
        kind: 'action',
        onConfirm: () => openConfirm('match'),
      },
    ],
  });
  matchView.append(matchText, matchMenu.root);

  // ---------- desync view ----------

  const desyncView = ctx.el('div', 'ui-online__desync');
  const desyncText = ctx.el(
    'p',
    'ui-online__reason ui-online__reason--desync',
    'The computers no longer agree on the match. It cannot go on.',
  );
  const desyncMenu = createMenu(ctx, {
    className: 'ui-online__menu',
    items: [
      {
        id: 'leave',
        label: 'Leave room',
        kind: 'action',
        onConfirm: () => leaveRoom(false),
      },
      {
        id: 'main-menu',
        label: 'Main menu',
        kind: 'action',
        onConfirm: () => leaveToTitle(),
      },
    ],
  });
  desyncView.append(desyncText, desyncMenu.root);

  // ---------- closed view ----------

  const closedView = ctx.el('div', 'ui-online__closed');
  const closedReasonNode = ctx.el('p', 'ui-online__reason');
  const closedMenu = createMenu(ctx, {
    className: 'ui-online__menu',
    items: [
      {
        id: 'retry',
        label: 'Try again',
        kind: 'action',
        onConfirm: () => retryFromClosed(),
      },
      {
        id: 'main-menu',
        label: 'Main menu',
        kind: 'action',
        onConfirm: () => leaveToTitle(),
      },
    ],
  });
  closedView.append(closedReasonNode, closedMenu.root);

  /**
   * Writes the plain-words closed reason in place.
   *
   * @returns {void}
   */
  function renderClosed() {
    setText(closedReasonNode, reasonMessage(net ? net.reason : undefined));
  }

  /**
   * Dismisses the closed screen back to start while keeping address and code.
   *
   * @returns {void}
   */
  function retryFromClosed() {
    pendingStart = { signature: netSignature(net) };
    renderStart();
    showView('start');
    startMenu.resetFocus();
  }

  // ---------- leave question ----------

  const confirmView = ctx.el('div', 'ui-online__confirm');
  const confirmQuestion = ctx.el('h2', 'ui-online__question', 'Leave the room?');
  const confirmNote = ctx.el('p', 'ui-online__confirm-note');
  confirmNote.hidden = true;
  const confirmMenu = createMenu(ctx, {
    className: 'ui-online__menu',
    items: [
      {
        id: 'stay',
        label: 'Stay',
        kind: 'action',
        onConfirm: () => cancelConfirm(),
      },
      {
        id: 'leave',
        label: 'Leave',
        kind: 'action',
        onConfirm: () => leaveRoom(false),
      },
    ],
  });
  confirmView.append(confirmQuestion, confirmNote, confirmMenu.root);

  /**
   * Updates the host-only extra warning in the leave question.
   *
   * @returns {void}
   */
  function updateConfirmNote() {
    const host = Boolean(net && Number.isInteger(net.peer) && net.peer === 0);
    const note = host ? HOST_NOTE : '';
    setText(confirmNote, note);
    setHidden(confirmNote, note === '');
  }

  /**
   * Asks to leave the room from the room or match view, with Stay focused first.
   *
   * @param {'room'|'match'} from which view asks
   * @returns {void}
   */
  function openConfirm(from) {
    if (from !== 'room' && from !== 'match') return;
    confirmFrom = from;
    focusBeforeConfirm = from === 'room' ? roomMenu.getFocusIndex() : matchMenu.getFocusIndex();
    updateConfirmNote();
    showView('confirm');
    confirmMenu.resetFocus();
  }

  /**
   * Closes the leave question and returns to the view that asked.
   *
   * @returns {void}
   */
  function cancelConfirm() {
    const back = confirmFrom;
    showView(back);
    const menu = back === 'room' ? roomMenu : matchMenu;
    menu.focus(focusBeforeConfirm);
  }

  /**
   * Emits the leave command and shows the start view until the net status changes.
   *
   * @param {boolean} goTitle true to leave and return to the title screen
   * @returns {void}
   */
  function leaveRoom(goTitle) {
    pendingStart = { signature: netSignature(net) };
    ctx.emit({ type: 'online', relay: null, room: null });
    if (goTitle) {
      ctx.go('title');
      return;
    }
    // A synchronous app answer may already have changed the net status.
    if (pendingStart) {
      renderStart();
      showView('start');
      startMenu.resetFocus();
    }
  }

  /**
   * Leaves and goes to the title screen.
   *
   * @returns {void}
   */
  function leaveToTitle() {
    leaveRoom(true);
  }

  // ---------- phase routing ----------

  /**
   * Maps one phase name to its view id.
   *
   * @param {string} phaseName phase name
   * @returns {string} view id
   */
  function viewForPhase(phaseName) {
    if (phaseName === 'connecting') return 'connecting';
    if (phaseName === 'lobby') return 'room';
    if (phaseName === 'playing' || phaseName === 'stalled') return 'match';
    if (phaseName === 'desync') return 'desync';
    if (phaseName === 'closed') return 'closed';
    return 'start';
  }

  /**
   * Sends focus to the first item of a view's menu.
   *
   * @param {string} viewName view id
   * @returns {void}
   */
  function resetFocusFor(viewName) {
    if (viewName === 'start') startMenu.resetFocus();
    else if (viewName === 'connecting') connectingMenu.resetFocus();
    else if (viewName === 'room') roomMenu.resetFocus();
    else if (viewName === 'match') matchMenu.resetFocus();
    else if (viewName === 'desync') desyncMenu.resetFocus();
    else if (viewName === 'closed') closedMenu.resetFocus();
    else if (viewName === 'confirm') confirmMenu.resetFocus();
  }

  /**
   * Paints content for a view before showing it.
   *
   * @param {string} viewName view id
   * @returns {void}
   */
  function paintView(viewName) {
    if (viewName === 'start') renderStart();
    else if (viewName === 'room') renderRoom();
    else if (viewName === 'closed') renderClosed();
    else if (viewName === 'confirm') updateConfirmNote();
  }

  /**
   * Switches the whole screen to the view that belongs to a phase.
   *
   * @param {string} phaseName phase name
   * @param {boolean} resetFocus whether to move focus to the first item
   * @returns {void}
   */
  function applyPhase(phaseName, resetFocus) {
    const target = viewForPhase(phaseName);
    paintView(target);
    showView(target);
    if (resetFocus) resetFocusFor(target);
  }

  /**
   * Follows the model. Same-phase updates keep focus, typed code and node identity.
   *
   * @param {object} [nextModel] model from the router
   * @returns {void}
   */
  function refresh(nextModel) {
    shared.onlineOpen = true;
    if (isObject(nextModel)) model = nextModel;
    else model = readModel(ctx);
    net = netOf(model);
    const nextPhase = phaseOf(net);

    let pendingCleared = false;
    if (pendingStart) {
      if (netSignature(net) !== pendingStart.signature) {
        pendingStart = null;
        pendingCleared = true;
      }
    }

    if (pendingStart) {
      lastPhase = nextPhase;
      if (view === 'code') return;
      if (view !== 'start') {
        paintView('start');
        showView('start');
        startMenu.resetFocus();
        return;
      }
      renderStart();
      return;
    }

    if (pendingCleared) {
      lastPhase = nextPhase;
      applyPhase(nextPhase, true);
      return;
    }

    // 'playing' and 'stalled' share one view. A short stall must not move the focus or close the leave question.
    if (nextPhase !== lastPhase && (lastPhase === null || viewForPhase(nextPhase) !== viewForPhase(lastPhase))) {
      lastPhase = nextPhase;
      applyPhase(nextPhase, true);
      return;
    }

    lastPhase = nextPhase;
    if (view === 'start') {
      renderStart();
    } else if (view === 'room') {
      renderRoom();
    } else if (view === 'closed') {
      renderClosed();
    } else if (view === 'confirm') {
      if (confirmFrom === 'room') renderRoom();
      updateConfirmNote();
    }
  }

  // Start with the first view attached so the factory shape works before the first refresh.
  root.append(heading, startView);
  activeView = startView;
  renderStart();

  return {
    root,
    enter() {
      shared.onlineOpen = true;
    },
    leave() {
      shared.onlineOpen = false;
      blurCodeInput();
      blurRelayInput();
    },
    onIntent(intent, deviceId) {
      const device = deviceId ?? null;
      if (view === 'confirm') {
        if (intent === 'back') {
          cancelConfirm();
          return;
        }
        confirmMenu.handleIntent(intent, device);
        return;
      }
      if (view === 'start') {
        if (intent === 'back') {
          ctx.back();
          return;
        }
        startMenu.handleIntent(intent, device);
        return;
      }
      if (view === 'code') {
        if (intent === 'back') {
          backToStart();
          return;
        }
        if (intent === 'up') {
          changeCell(-1);
          return;
        }
        if (intent === 'down') {
          changeCell(1);
          return;
        }
        if (intent === 'left') {
          moveCell(-1);
          return;
        }
        if (intent === 'right') {
          moveCell(1);
          return;
        }
        if (intent === 'confirm') confirmCell();
        return;
      }
      if (view === 'connecting') {
        if (intent === 'back') {
          leaveRoom(false);
          return;
        }
        connectingMenu.handleIntent(intent, device);
        return;
      }
      if (view === 'room' || view === 'match') {
        if (intent === 'back') {
          openConfirm(view);
          return;
        }
        if (view === 'room') roomMenu.handleIntent(intent, device);
        else matchMenu.handleIntent(intent, device);
        return;
      }
      if (view === 'desync') {
        if (intent === 'back') {
          leaveRoom(false);
          return;
        }
        desyncMenu.handleIntent(intent, device);
        return;
      }
      if (view === 'closed') {
        if (intent === 'back') {
          leaveToTitle();
          return;
        }
        closedMenu.handleIntent(intent, device);
      }
    },
    refresh,
  };
}

export { checkRelay };
export default createOnlineScreen;
