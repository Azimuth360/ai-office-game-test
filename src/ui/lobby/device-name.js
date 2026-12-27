// Friendly names for lobby devices and seats. Keeps the same wording in cards and prompts.

/**
 * Turns a raw device id into the label players see.
 * pad:0 is Gamepad 1, kb:left and kb:right are keyboards, touch is Touch,
 * a seat of another computer in the room (peer:0:0) is Online,
 * and any other id is shown exactly as it is.
 *
 * @param {string|null|undefined} deviceId raw device identifier
 * @returns {string} player-facing device name
 */
export function deviceName(deviceId) {
  if (deviceId === null || deviceId === undefined || deviceId === '') return 'Human';
  if (deviceId === 'touch') return 'Touch';
  if (deviceId === 'kb:left') return 'Keyboard left';
  if (deviceId === 'kb:right') return 'Keyboard right';
  const pad = /^pad:(\d+)$/.exec(String(deviceId));
  if (pad) return `Gamepad ${Number(pad[1]) + 1}`;
  if (/^peer:\d+:\d+$/.test(String(deviceId))) return 'Online';
  return String(deviceId);
}

/**
 * Describes who controls a seat, or Open for an empty seat.
 *
 * @param {object|null} seat LobbySeat-shaped object
 * @returns {string} player-facing seat owner
 */
export function seatDeviceName(seat) {
  if (!seat || seat.kind === 'off') return 'Open';
  if (seat.kind === 'bot') return 'Bot';
  return deviceName(seat.deviceId);
}
