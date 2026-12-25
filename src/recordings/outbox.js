// What this device has recorded and the service does not have yet. It lives in
// IndexedDB, so a closed tab, a dead battery or a lost connection costs only
// the seconds that were never written here.
//
// stories: {key, account, remoteId, mode, spark, createdAt, finished, synced,
//           patch, action}
// takes:   {story, n, remoteId, mime, kind, camera, ended, durationMs, parts,
//           endSent}
// parts:   {story, take, seq, data, bytes, ms, sent}, without data once sent
const NAME = 'tell-a-story'
const VERSION = 1

const result = request =>
  new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })

const settled = transaction =>
  new Promise((resolve, reject) => {
    transaction.oncomplete = resolve
    transaction.onerror = () => reject(transaction.error)
    transaction.onabort = () => reject(transaction.error)
  })

function open(factory) {
  const request = factory.open(NAME, VERSION)
  request.onupgradeneeded = () => {
    const db = request.result
    db.createObjectStore('stories', {keyPath: 'key'})
    db.createObjectStore('takes', {keyPath: ['story', 'n']})
    db.createObjectStore('parts', {keyPath: ['story', 'take', 'seq']})
  }
  return result(request)
}

// Every key that starts with these values. An array sorts after all else.
const within = (...prefix) => IDBKeyRange.bound(prefix, [...prefix, []])

// Calls `visit` with each part. It stops when `visit` answers true.
const walk = (store, range, visit) =>
  new Promise((resolve, reject) => {
    const request = store.openCursor(range)
    request.onerror = () => reject(request.error)
    request.onsuccess = () => {
      const cursor = request.result
      if (!cursor || visit(cursor.value)) resolve()
      else cursor.continue()
    }
  })

const partId = ({story, take, seq}) => JSON.stringify([story, take, seq])

export class Outbox extends EventTarget {
  constructor(factory = globalThis.indexedDB) {
    super()
    this._factory = factory
    // Parts that did not fit on the device. They still go out from memory.
    this._overflow = new Map()
  }

  ready() {
    if (!this._opening) {
      const opening = this._open()
      this._opening = opening
      opening.catch(() => {
        if (this._opening === opening) this._opening = null
      })
    }
    return this._opening
  }

  async _open() {
    const db = await open(this._factory)
    const forget = () => {
      this._opening = null
    }
    // Another tab with a newer version, or the browser, may close it.
    db.onversionchange = () => {
      db.close()
      forget()
    }
    db.onclose = forget
    return db
  }

  // An iPhone can lose its database for a moment. It is there again when it is
  // opened anew.
  async _run(...step) {
    try {
      return await this._runOnce(...step)
    } catch (error) {
      if (error?.name === 'QuotaExceededError') throw error
      this._opening = null
      return this._runOnce(...step)
    }
  }

  async _runOnce(stores, mode, work) {
    const db = await this.ready()
    const transaction = db.transaction(stores, mode)
    const [value] = await Promise.all([
      work(...stores.map(name => transaction.objectStore(name))),
      settled(transaction),
    ])
    return value
  }

  _changed(key) {
    this.dispatchEvent(new CustomEvent('change', {detail: {key}}))
  }

  async addStory(story) {
    const row = {
      createdAt: Date.now(),
      remoteId: null,
      finished: false,
      synced: false,
      patch: null,
      action: null,
      ...story,
    }
    await this._run(['stories'], 'readwrite', stories =>
      result(stories.put(row))
    )
    this._changed(row.key)
    return row
  }

  story(key) {
    return this._run(['stories'], 'readonly', stories =>
      result(stories.get(key))
    )
  }

  async stories(account) {
    const rows = await this._run(['stories'], 'readonly', stories =>
      result(stories.getAll())
    )
    return rows
      .filter(row => row.account === account)
      .sort((a, b) => a.createdAt - b.createdAt)
  }

  // Reads and writes in one step. `change` gets the row and returns the new
  // one, or null to drop the story with all that belongs to it.
  async updateStory(key, change) {
    const row = await this._run(
      ['stories', 'takes', 'parts'],
      'readwrite',
      async (stories, takes, parts) => {
        const old = await result(stories.get(key))
        const next = change(old) ?? null
        if (next) await result(stories.put(next))
        else if (old) {
          stories.delete(key)
          takes.delete(within(key))
          await result(parts.delete(within(key)))
        }
        return next
      }
    )
    if (!row) {
      for (const [id, part] of this._overflow) {
        if (part.story === key) this._overflow.delete(id)
      }
    }
    this._changed(key)
    return row
  }

  takes(key) {
    return this._run(['takes'], 'readonly', takes =>
      result(takes.getAll(within(key)))
    )
  }

  async addTake(take) {
    const row = {
      remoteId: null,
      ended: false,
      durationMs: 0,
      parts: 0,
      endSent: false,
      ...take,
    }
    await this._run(['takes'], 'readwrite', takes => result(takes.put(row)))
    return row
  }

  async updateTake(key, n, fields) {
    await this._run(['takes'], 'readwrite', async takes => {
      const old = await result(takes.get([key, n]))
      if (old) await result(takes.put({...old, ...fields}))
    })
    this._changed(key)
  }

  // Answers false when the device is full and only memory holds the part.
  async addPart(part) {
    const row = {
      sent: false,
      bytes: part.data.byteLength ?? part.data.size,
      ...part,
    }
    let kept = true
    try {
      await this._run(['parts'], 'readwrite', parts => result(parts.put(row)))
    } catch {
      kept = false
      this._overflow.set(partId(row), row)
    }
    this._changed(row.story)
    return kept
  }

  // The first part of a take that has not gone out. One at a time, because a
  // long story does not fit in memory.
  async nextPart(key, take) {
    let next = null
    await this._run(['parts'], 'readonly', parts =>
      walk(parts, within(key, take), part => {
        if (!part.sent) next = part
        return !part.sent
      })
    )
    for (const part of this._overflow.values()) {
      const waits = part.story === key && part.take === take && !part.sent
      if (waits && (!next || part.seq < next.seq)) next = part
    }
    return next
  }

  async markSent(part) {
    const row = {...part, data: null, sent: true}
    if (this._overflow.has(partId(row))) this._overflow.set(partId(row), row)
    else {
      await this._run(['parts'], 'readwrite', parts => result(parts.put(row)))
    }
    this._changed(part.story)
  }

  // How much of a story, or of one take, is recorded and how much is safe
  async summary(key, take) {
    const range = take === undefined ? within(key) : within(key, take)
    const sums = {recordedMs: 0, savedMs: 0, parts: 0, waiting: 0}
    const count = part => {
      sums.parts += 1
      sums.recordedMs += part.ms
      if (part.sent) sums.savedMs += part.ms
      else sums.waiting += 1
    }
    await this._run(['parts'], 'readonly', parts => walk(parts, range, count))
    for (const part of this._overflow.values()) {
      if (part.story === key && (take === undefined || part.take === take)) {
        count(part)
      }
    }
    return sums
  }

  // A take whose tab closed never heard that it ended.
  async closeTakes(key) {
    const open = (await this.takes(key)).filter(take => !take.ended)
    for (const {n} of open) {
      const {parts, recordedMs} = await this.summary(key, n)
      await this.updateTake(key, n, {
        ended: true,
        parts,
        durationMs: recordedMs,
      })
    }
  }
}

let shared
export function sharedOutbox() {
  shared ??= new Outbox()
  return shared
}

// A tab holds a story's lock while it records, so that another tab does not
// offer to continue it. Answers a function that lets go, or null if another
// tab has it. Without the Locks API every story counts as free.
export function holdStory(key, locks = globalThis.navigator?.locks) {
  if (!locks) return Promise.resolve(() => {})
  return new Promise(resolve => {
    const hold = lock => {
      if (!lock) {
        resolve(null)
        return null
      }
      let release
      const held = new Promise(_resolve => {
        release = _resolve
      })
      resolve(release)
      return held
    }
    locks
      .request(`tell-a-story:${key}`, {ifAvailable: true}, hold)
      .catch(() => resolve(() => {}))
  })
}

// The stories of this account that stopped partway and that no tab records
export async function unfinishedStories(outbox, account, locks) {
  const rows = (await outbox.stories(account)).filter(row => !row.finished)
  const free = []
  for (const row of rows) {
    const release = await holdStory(row.key, locks)
    if (release) {
      await outbox.closeTakes(row.key)
      const summary = await outbox.summary(row.key)
      if (summary.recordedMs) free.push({...row, ...summary})
      else if (!row.remoteId) await outbox.updateStory(row.key, () => null)
      release()
    }
  }
  return free
}
