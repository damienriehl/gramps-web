// Some in-app browsers and strict privacy modes throw when a page reads
// localStorage. Safari's "Block All Cookies" setting blocks sessionStorage as
// well, which would leave the page blank. Keep values in memory there, so relatives can still finish a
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

function isMissing(name) {
  try {
    const probe = 'grampsjs_storage_probe'
    window[name]?.setItem(probe, '1')
    window[name]?.removeItem(probe)
    return !window[name]
  } catch (error) {
    // A full but readable store still holds the current session.
    return error?.name !== 'QuotaExceededError'
  }
}

export function ensureStorage() {
  for (const name of ['localStorage', 'sessionStorage']) {
    if (isMissing(name)) {
      Object.defineProperty(window, name, {
        configurable: true,
        value: new MemoryStorage(),
      })
      if (name === 'localStorage') inMemory = true
    }
  }
}

ensureStorage()
