// In-memory storage for audio persistence tests. It never touches disk or browser globals.

/**
 * Creates a tiny localStorage-like object, optionally pre-filled.
 * @param {Record<string, string>} [initial]
 * @returns {{getItem: (key: string) => string|null, setItem: (key: string, value: string) => void, removeItem: (key: string) => void, data: Record<string, string>}}
 */
export function createMemoryStorage(initial = {}) {
  const data = { ...initial };
  return {
    data,
    getItem(key) {
      return Object.prototype.hasOwnProperty.call(data, key) ? data[key] : null;
    },
    setItem(key, value) {
      data[key] = String(value);
    },
    removeItem(key) {
      delete data[key];
    },
  };
}

/** A storage whose reads and writes always throw. */
export function createBrokenStorage() {
  return {
    getItem() {
      throw new Error('storage unavailable');
    },
    setItem() {
      throw new Error('storage unavailable');
    },
  };
}
