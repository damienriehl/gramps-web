// Some in-app browsers and strict privacy modes throw when a page reads
// localStorage. Keep values in memory there, so relatives can still finish a
// sign-up. Signing in reloads the page and so needs a browser with storage.
class MemoryStorage {
  #values = new Map()

  get length() {
    return this.#values.size
  }

  key(index) {
    return [...this.#values.keys()][index] ?? null
  }

  getItem(key) {
    return this.#values.get(String(key)) ?? null
  }

  setItem(key, value) {
    this.#values.set(String(key), String(value))
  }

  removeItem(key) {
    this.#values.delete(String(key))
  }

  clear() {
    this.#values.clear()
  }
}

let inMemory = false

export const storageIsTemporary = () => inMemory

export function ensureStorage() {
  let missing
  try {
    const probe = 'grampsjs_storage_probe'
    missing = !window.localStorage
    window.localStorage?.setItem(probe, '1')
    window.localStorage?.removeItem(probe)
  } catch (error) {
    // A full but readable store still holds the current session.
    missing = error?.name !== 'QuotaExceededError'
  }
  if (missing) {
    Object.defineProperty(window, 'localStorage', {
      configurable: true,
      value: new MemoryStorage(),
    })
    inMemory = true
  }
}

ensureStorage()
