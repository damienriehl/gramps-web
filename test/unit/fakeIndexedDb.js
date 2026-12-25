// As much of IndexedDB as the outbox uses. The browser tests use the real one.
const compare = (a, b) => {
  if (Array.isArray(a) !== Array.isArray(b)) return Array.isArray(a) ? 1 : -1
  if (!Array.isArray(a)) {
    if (a === b) return 0
    return a > b ? 1 : -1
  }
  for (let i = 0; i < Math.min(a.length, b.length); i += 1) {
    const order = compare(a[i], b[i])
    if (order) return order
  }
  return a.length - b.length
}

export const FakeKeyRange = {
  bound: (lower, upper) => ({
    has: key => compare(key, lower) >= 0 && compare(key, upper) <= 0,
  }),
}

export function fakeIndexedDb() {
  const stores = {}
  // full: no room for a recording. locked: not even for a word.
  // closed: the browser cannot even open it
  const db = {full: false, locked: false, closed: false, close() {}}
  const answer = work => {
    const request = {}
    queueMicrotask(() => {
      try {
        request.result = work()
        request.onsuccess?.()
      } catch (error) {
        request.error = error
        request.onerror?.()
      }
    })
    return request
  }
  const keyOf = (path, row) =>
    Array.isArray(path) ? path.map(name => row[name]) : row[path]
  db.createObjectStore = (name, {keyPath}) => {
    stores[name] = {path: keyPath, rows: []}
  }
  const access = name => {
    const store = stores[name]
    const find = range =>
      store.rows
        .filter(({key}) => !range || range.has(key))
        .sort((a, b) => compare(a.key, b.key))
    return {
      put: row =>
        answer(() => {
          if (db.locked) throw new Error('UnknownError')
          if (db.full && row.data) throw new Error('QuotaExceededError')
          const key = keyOf(store.path, row)
          store.rows = store.rows.filter(old => compare(old.key, key) !== 0)
          store.rows.push({key, row: structuredClone(row)})
        }),
      get: key =>
        answer(() =>
          structuredClone(
            store.rows.find(old => compare(old.key, key) === 0)?.row
          )
        ),
      getAll: range =>
        answer(() => find(range).map(({row}) => structuredClone(row))),
      delete: range =>
        answer(() => {
          const gone = range?.has ? find(range).map(({key}) => key) : [range]
          store.rows = store.rows.filter(
            ({key}) => !gone.some(other => compare(key, other) === 0)
          )
        }),
      openCursor: range => {
        const found = find(range)
        const request = {}
        let at = 0
        const step = () =>
          queueMicrotask(() => {
            const here = found[at]
            request.result = here && {
              value: structuredClone(here.row),
              continue() {
                at += 1
                step()
              },
            }
            request.onsuccess()
          })
        step()
        return request
      },
    }
  }
  db.transaction = () => {
    if (db.closed) throw new Error('InvalidStateError')
    const transaction = {objectStore: access}
    // Real transactions end only after their requests.
    const {port1, port2} = new MessageChannel()
    port1.onmessage = () => {
      port1.close()
      transaction.oncomplete?.()
    }
    port2.postMessage(null)
    return transaction
  }
  return {
    db,
    stores,
    open() {
      const request = {result: db}
      queueMicrotask(() => {
        if (db.closed) {
          request.error = new Error('UnknownError')
          request.onerror()
          return
        }
        if (!stores.stories) request.onupgradeneeded()
        request.onsuccess()
      })
      return request
    },
  }
}
