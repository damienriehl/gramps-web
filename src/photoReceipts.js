import {joinAccountKey} from './companionJoin.js'

// Receipts belong to one account, tree and person. Pending rows live in this tab.
// No photo bytes, preview URLs or access tokens go into browser storage.
const prefix = 'grampsjs:photos:'
const accountPrefix = auth =>
  auth?.claims?.sub ? `${prefix}${joinAccountKey(auth)}:` : null

export function photoReceiptKey(auth, person) {
  const account = accountPrefix(auth)
  return account && person ? account + person : null
}

function readPausedPhotoReceipts(key) {
  try {
    return Object.keys(localStorage)
      .filter(entry => entry.startsWith(`${key}:`))
      .map(entry => JSON.parse(localStorage.getItem(entry)))
      .filter(row => row?.errorCode === 'photos_paused')
  } catch {
    return []
  }
}

export function readPhotoReceipts(key) {
  if (!key) return {rows: []}
  const paused = readPausedPhotoReceipts(key)
  try {
    const {rows, name, page} = JSON.parse(sessionStorage.getItem(key)) ?? {}
    if (Array.isArray(rows)) {
      const pausedIds = new Set(paused.map(row => row.id))
      return {
        name,
        page,
        rows: [...paused, ...rows.filter(row => !pausedIds.has(row.id))],
      }
    }
  } catch {
    // Session storage is unavailable.
  }
  return {rows: paused}
}

export function photoReceipts(rows) {
  return rows.map(
    ({id, name, size, modified, uncertain, state, digest, errorCode}) => ({
      digest,
      id,
      name,
      size,
      modified,
      uncertain,
      state,
      errorCode,
    })
  )
}

export function savePhotoReceipts(key, page, rows, name) {
  if (!key) return
  const recoverable = rows.filter(row => !row.errorCode)
  try {
    if (!recoverable.length) {
      sessionStorage.removeItem(key)
      return
    }
    sessionStorage.setItem(
      key,
      JSON.stringify({page, name, rows: photoReceipts(recoverable)})
    )
  } catch {
    // The sheet still warns before leaving if storage is unavailable.
  }
}

export function savePausedPhotoReceipt(key, {id, name, errorCode}) {
  if (!key) return
  try {
    localStorage.setItem(`${key}:${id}`, JSON.stringify({id, name, errorCode}))
  } catch {
    // The receipt is still visible in the sheet.
  }
}

export function dismissPausedPhotoReceipt(key, id) {
  if (!key) return
  try {
    localStorage.removeItem(`${key}:${id}`)
  } catch {
    // Storage is unavailable.
  }
}

export function photoRecoveryPages(auth) {
  const account = accountPrefix(auth)
  if (!account) return []
  try {
    return Object.keys(sessionStorage)
      .filter(key => key.startsWith(account))
      .map(readPhotoReceipts)
      .filter(({page, rows}) => page && rows.some(row => !row.errorCode))
      .map(({page, name}) => ({id: page, name}))
  } catch {
    return []
  }
}

export function clearPhotoReceipts() {
  for (const storageName of ['sessionStorage', 'localStorage']) {
    try {
      const storage = window[storageName]
      Object.keys(storage)
        .filter(key => key.startsWith(prefix))
        .forEach(key => storage.removeItem(key))
    } catch {
      // Storage is unavailable.
    }
  }
}
