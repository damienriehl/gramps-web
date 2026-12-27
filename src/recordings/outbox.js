// What this device has recorded and the service does not have yet. It lives in
// IndexedDB, so a closed tab, a dead battery or a lost connection costs only
// the seconds that were never written here.
//
// stories: {key, account, remoteId, mode, spark, createdAt, finished, synced,
//           patch, leftOutRevision, action, askShare, discarded, planned, interview}.
//           An interview keeps {teller, picks} here, to go on after a reload.
// takes:   {story, n, remoteId, mime, kind, camera, ended, durationMs, parts,
//           endSent, cut, question, leftOut}, with {index, text} if there was one
//           leftOut means the service confirmed this particular take.
// parts:   {story, take, seq, data, bytes, ms, sent, whole}, without data once
//           sent. `whole` is for MP4: see FragmentWalker.
import {playableMs} from './mp4.js'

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

export const takeKey = ({story, n}) => JSON.stringify([story, n])
const partId = ({story, take, seq}) => JSON.stringify([story, take, seq])

// `cut` is a take that the browser did not bring to its end. Otherwise all its
// parts together are a whole file.
function measure(rows, {ended = false, cut = false} = {}) {
  const parts = [...rows].sort((a, b) => a.seq - b.seq)
  const all = parts.reduce((sum, {ms}) => sum + ms, 0)
  const isWhole = ended && !cut
  const gap = parts.findIndex(({sent}) => !sent)
  const sent = gap < 0 ? parts : parts.slice(0, gap)
  const safe = isWhole && gap < 0 ? all : playableMs(sent)
  return {
    recordedMs: ended && cut ? playableMs(parts) ?? all : all,
    savedMs: safe ?? 0,
    isUnsure: safe === null,
  }
}

const askToStay = event => {
  event.preventDefault()
  event.returnValue = ''
}

// The device's own storage failed, which says nothing about the network.
export class StoreError extends Error {
  constructor(cause) {
    super(cause?.message, {cause})
    this.name = cause?.name ?? 'StoreError'
  }
}

// A question left by a refused Share is for the reader, not the sender.
export const questionOnly = row =>
  row.synced && row.askShare && !row.patch && !row.action && !row.discarded

// Choice-only rows from older versions may also use a recording key.
const isRecording = row => row && (!row.synced || row.mode)

export class Outbox extends EventTarget {
  constructor(factory = globalThis.indexedDB) {
    super()
    this._factory = factory
    // Parts that did not fit on the device. They still go out from memory.
    this._overflow = new Map()
    // The same for the few words about a story (by key) and a take. A story
    // that is over is null here.
    this._stories = new Map()
    this._takes = new Map()
    // What the store last held of them, for when it cannot be read. Only then:
    // another tab may have changed or deleted them.
    this._knownStories = new Map()
    this._knownTakes = new Map()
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
      if (error?.name === 'QuotaExceededError') throw new StoreError(error)
      this._opening = null
      return this._runOnce(...step).catch(again => {
        throw new StoreError(again)
      })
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

  // Whether something of a story, or of any, is only in this page's memory
  isLoose(key) {
    const isMine = row => row && (key === undefined || row.story === key)
    return (
      [...this._overflow.values()].some(part => isMine(part) && !part.sent) ||
      [...this._takes.values()].some(isMine) ||
      [...this._stories.values()].some(
        row =>
          row &&
          !row.planned &&
          !questionOnly(row) &&
          isMine({...row, story: row.key})
      )
    )
  }

  // The browser then asks before it closes the page, whichever page of the
  // site is open. An iPhone never asks, so the pages say it in words, too.
  _guardLeaving() {
    const isLoose = this.isLoose()
    if (isLoose) globalThis.addEventListener?.('beforeunload', askToStay)
    else globalThis.removeEventListener?.('beforeunload', askToStay)
  }

  // Takes note of what the store holds, and answers what counts. A story that
  // was there and is gone was sent or deleted, perhaps in another tab, so
  // nothing of it stays in memory either.
  _see(key, kept) {
    if (kept) this._knownStories.set(key, kept)
    else if (this._knownStories.has(key)) this._forget(key)
    return this._stories.has(key) ? this._stories.get(key) ?? undefined : kept
  }

  // The same without the store. Throws `error` if this page never knew: a
  // failed read is not a missing story.
  _recall(key, error) {
    if (this._stories.has(key)) return this._stories.get(key) ?? undefined
    if (this._knownStories.has(key)) return this._knownStories.get(key)
    throw error
  }

  _forget(key) {
    this._stories.delete(key)
    this._knownStories.delete(key)
    this._forgetTakes(key)
  }

  _forgetTakes(key) {
    for (const rows of [this._takes, this._knownTakes, this._overflow]) {
      for (const [id, {story}] of rows) if (story === key) rows.delete(id)
    }
  }

  _changed(key) {
    this._guardLeaving()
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
    try {
      await this._run(['stories'], 'readwrite', stories =>
        result(stories.put(row))
      )
      this._knownStories.set(row.key, row)
    } catch {
      this._stories.set(row.key, row)
    }
    this._changed(row.key)
    return row
  }

  async story(key) {
    let kept
    try {
      kept = await this._run(['stories'], 'readonly', stories =>
        result(stories.get(key))
      )
    } catch (error) {
      return this._recall(key, error)
    }
    return this._see(key, kept)
  }

  async stories(account) {
    const rows = await this._run(['stories'], 'readonly', stories =>
      result(stories.getAll())
    )
    return this._storyRows(rows, account)
  }

  _storyRows(rows, account) {
    const kept = new Map(rows.map(row => [row.key, row]))
    const keys = new Set([
      ...kept.keys(),
      ...this._stories.keys(),
      ...this._knownStories.keys(),
    ])
    return [...keys]
      .map(key => this._see(key, kept.get(key)))
      .filter(row => row?.account === account)
      .sort((a, b) => a.createdAt - b.createdAt)
  }

  // Keep simultaneous choices ordered on this page. Resolve the recording
  // key in the write transaction so another tab cannot remove it in between.
  updateChoice({key, id, account}, change, options) {
    const write = (this._choiceWrites ?? Promise.resolve()).then(() =>
      this.updateStory(key, change, {...options, choice: {id, account}})
    )
    this._choiceWrites = write.catch(() => {})
    return write
  }

  _choiceTarget(rows, key, {id, account}) {
    const keyed = rows.find(row => row.key === key)
    const remoteId = id || keyed?.remoteId
    if (isRecording(keyed) && keyed.remoteId === remoteId)
      return {rowKey: key, remoteId}
    if (!remoteId) return {rowKey: key, remoteId}
    const recording = rows.find(
      row => row.remoteId === remoteId && isRecording(row)
    )
    if (!recording && isRecording(keyed) && !keyed.remoteId)
      return {rowKey: key, remoteId}
    return {rowKey: recording?.key ?? `${account}:${remoteId}`, remoteId}
  }

  // Reads and writes in one step. `change` gets the row and returns the new
  // one, or null to drop the story with all that belongs to it. `isEmptied`
  // keeps the story and drops what was recorded. Throws if the store cannot be
  // read and this page does not know the story: then nothing has changed.
  async updateStory(
    key,
    change,
    {isEmptied = false, durable = false, reconfirm = {}, choice} = {}
  ) {
    let row
    let rowKey = key
    let remoteId = choice?.id
    let resolvedChoice = false
    let voided = false
    try {
      row = await this._run(
        ['stories', 'takes', 'parts'],
        'readwrite',
        async (stories, takes, parts) => {
          if (choice) {
            resolvedChoice = false
            const rows = this._storyRows(
              await result(stories.getAll()),
              choice.account
            )
            const target = this._choiceTarget(rows, key, choice)
            rowKey = target.rowKey
            remoteId = target.remoteId
            resolvedChoice = true
          }
          if (!rowKey) return null
          const kept = await result(stories.get(rowKey))
          const old = this._see(rowKey, kept)
          const next =
            (choice ? change(old, rowKey, remoteId) : change(old)) ?? null
          // Put back and explicit Leave out void earlier confirmations.
          const before = old?.patch?.left_out
          const after = next?.patch?.left_out
          const putBack = Object.keys(after ?? {}).some(
            i => after[i] === false && before?.[i] !== false
          )
          const leaveOut = next && Object.keys(reconfirm).length > 0
          if (putBack || leaveOut) {
            next.leftOutRevision = (old?.leftOutRevision ?? 0) + 1
            voided = true
            const rows = await result(takes.getAll(within(rowKey)))
            for (const take of rows) {
              const index = take.question?.index
              if (
                take.leftOut &&
                (reconfirm[index] === true ||
                  (putBack && after[index] === false))
              )
                await result(takes.put({...take, leftOut: false}))
            }
          }
          if (next) await result(stories.put(next))
          else if (kept) stories.delete(rowKey)
          if (isEmptied || (kept && !next)) {
            takes.delete(within(rowKey))
            await result(parts.delete(within(rowKey)))
          }
          return next
        }
      )
      // A take that only this page could keep has the earlier answer, too.
      if (voided)
        for (const [id, take] of this._takes)
          if (take.story === rowKey)
            this._takes.set(id, {...take, leftOut: false})
      this._stories.delete(rowKey)
      if (row) this._knownStories.set(rowKey, row)
      else this._forget(rowKey)
    } catch (error) {
      if (durable) throw error
      // The browser refused the write. This page still knows.
      if (choice?.id && !resolvedChoice) throw error
      const old = this._recall(rowKey, error)
      if (choice && !resolvedChoice && old && !isRecording(old)) throw error
      row = (choice ? change(old, rowKey, remoteId) : change(old)) ?? null
      this._stories.set(rowKey, row)
    }
    if (!row || isEmptied) this._forgetTakes(rowKey)
    this._changed(rowKey)
    return row
  }

  async takes(key, {fallback = false} = {}) {
    const rows = await this._run(['takes'], 'readonly', takes =>
      result(takes.getAll(within(key)))
    ).catch(error => {
      if (!fallback) throw error
      return [...this._knownTakes.values()].filter(({story}) => story === key)
    })
    for (const row of rows) this._knownTakes.set(takeKey(row), row)
    const here = [...this._takes.values()].filter(({story}) => story === key)
    return [
      ...rows.filter(row => !here.some(({n}) => n === row.n)),
      ...here,
    ].sort((a, b) => a.n - b.n)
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
    try {
      await this._run(['takes'], 'readwrite', takes => result(takes.put(row)))
      this._knownTakes.set(takeKey(row), row)
    } catch {
      this._takes.set(takeKey(row), row)
    }
    return row
  }

  async updateTake(key, n, fields, leftOutRevision) {
    const id = takeKey({story: key, n})
    try {
      const stores = fields.leftOut ? ['takes', 'stories'] : ['takes']
      const row = await this._run(
        stores,
        'readwrite',
        async (takes, stories) => {
          const old = this._takes.get(id) ?? (await result(takes.get([key, n])))
          // A new choice can be written while the service's reply is on its way.
          if (fields.leftOut && old) {
            const story = this._see(key, await result(stories.get(key)))
            if (
              !story?.patch?.left_out?.[old.question?.index] ||
              story.leftOutRevision !== leftOutRevision
            )
              return old
          }
          const next = old && {...old, ...fields}
          if (next) await result(takes.put(next))
          return next
        }
      )
      this._takes.delete(id)
      if (row) this._knownTakes.set(id, row)
      else this._knownTakes.delete(id)
    } catch (error) {
      // A confirmation needs the current story revision from the store.
      if (fields.leftOut) throw error
      const old = this._takes.get(id) ?? this._knownTakes.get(id)
      if (!old) throw error
      this._takes.set(id, {...old, ...fields})
    }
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
        const waits = !part.sent && !this._overflow.get(partId(part))?.sent
        if (waits) next = part
        return waits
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
      try {
        await this._run(['parts'], 'readwrite', async parts => {
          // The person may have thrown the story away meanwhile.
          const old = await result(parts.get([row.story, row.take, row.seq]))
          if (old) await result(parts.put(row))
        })
      } catch {
        this._overflow.set(partId(row), row)
      }
    }
    this._changed(part.story)
  }

  // How much of a story, or of one take, is recorded and how much is safe.
  // Safe is what plays although nothing else arrives.
  // `as` stands in for what the row of the take says.
  async summary(key, take, as = {}) {
    const range = take === undefined ? within(key) : within(key, take)
    const found = new Map()
    const add = ({take: n, seq, ms, sent, whole}) => {
      if (!found.has(n)) found.set(n, [])
      found.get(n).push({seq, ms, sent, whole})
    }
    const counted = new Set()
    await this._run(['parts'], 'readonly', parts =>
      walk(parts, range, part => {
        const id = partId(part)
        counted.add(id)
        add(this._overflow.get(id) ?? part)
      })
    )
    for (const [id, part] of this._overflow) {
      const isMine =
        part.story === key && (take === undefined || part.take === take)
      if (isMine && !counted.has(id)) add(part)
    }
    const sums = {
      recordedMs: 0,
      savedMs: 0,
      parts: 0,
      waiting: 0,
      isUnsure: false,
      plays: false,
    }
    const takes = await this.takes(key)
    for (const [n, parts] of found) {
      const row = {...takes.find(one => one.n === n), ...as}
      const {recordedMs, savedMs, isUnsure} = measure(parts, row)
      sums.recordedMs += recordedMs
      sums.savedMs += savedMs
      sums.parts += parts.length
      sums.waiting += parts.filter(({sent}) => !sent).length
      sums.isUnsure ||= isUnsure
      sums.plays ||= parts.some(({whole}) => whole)
    }
    return sums
  }

  // How many parts a take that is over has, and how long it plays
  async lengthOf(key, n, as) {
    const {parts, recordedMs, plays} = await this.summary(key, n, as)
    // Something short does play, so it must not count as nothing.
    return {parts, durationMs: recordedMs || (plays ? 1000 : 0)}
  }

  // A take whose tab closed never heard that it ended, and its last seconds
  // may not play. Written in one step: the uploader reads the row at once.
  async closeTakes(key) {
    const open = (await this.takes(key)).filter(take => !take.ended)
    for (const {n} of open) {
      const over = {ended: true, cut: true}
      const length = await this.lengthOf(key, n, over)
      await this.updateTake(key, n, {...over, ...length})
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

// How long an empty story that the service has made can still be used
const PLAN_MS = 60 * 60 * 1000
const sameItem = (a, b) => a?.type === b?.type && a?.handle === b?.handle

// The row of a story that is about to be recorded. It is written down before
// the service hears of it, so that another try, also after a reload, asks with
// the same key and the very same words. What is learned later about the item,
// such as its title, must not change them.
export async function planStory(outbox, account, spark, locks, mode = 'story') {
  const rows = await outbox.stories(account).catch(() => [])
  for (const row of rows) {
    const isNew = Date.now() - row.createdAt < PLAN_MS
    const isSame = row.mode === mode && sameItem(row.spark, spark)
    if (row.planned && isNew && isSame) {
      const release = await holdStory(row.key, locks)
      release?.()
      if (release) return row
    }
  }
  return outbox.addStory({
    key: crypto.randomUUID(),
    account,
    mode,
    spark: spark && {...spark},
    planned: true,
  })
}

// The stories of this account that are over and still wait here to be sent
export async function waitingStories(outbox, account) {
  const rows = (await outbox.stories(account)).filter(
    ({finished, synced, discarded}) => finished && !synced && !discarded
  )
  const sums = await Promise.all(rows.map(({key}) => outbox.summary(key)))
  return rows
    .map((row, index) => ({...row, ...sums[index]}))
    .filter(({parts}) => parts)
}

// The stories of this account that stopped partway and that no tab records
export async function unfinishedStories(outbox, account, locks) {
  const rows = (await outbox.stories(account)).filter(row => !row.finished)
  const free = []
  for (const row of rows) {
    const isPlan = row.planned && Date.now() - row.createdAt < PLAN_MS
    const release = isPlan ? null : await holdStory(row.key, locks)
    if (release) {
      await outbox.closeTakes(row.key)
      const summary = await outbox.summary(row.key)
      if (summary.parts) free.push({...row, ...summary})
      else if (!row.remoteId || row.planned)
        await outbox.updateStory(row.key, () => null)
      release()
    }
  }
  return free
}
