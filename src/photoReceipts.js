import {joinAccountKey} from './companionJoin.js'

// A receipt lives in this tab and belongs to one account, tree and person.
// No photo bytes, preview URLs or access tokens go into browser storage.
const prefix = 'grampsjs:photos:'
const accountPrefix = auth =>
  auth?.claims?.sub ? `${prefix}${joinAccountKey(auth)}:` : null

export function photoReceiptKey(auth, person) {
  const account = accountPrefix(auth)
  return account && person ? account + person : null
}

export function readPhotoReceipts(key) {
  if (key) {
    try {
      const {rows, name} = JSON.parse(sessionStorage.getItem(key)) ?? {}
      if (Array.isArray(rows)) return {rows, name}
    } catch {
      // Storage is unavailable.
    }
  }
  return {rows: []}
}

export function photoReceipts(rows) {
  return rows.map(({id, name, size, modified, uncertain, state, digest}) => ({
    digest,
    id,
    name,
    size,
    modified,
    uncertain,
    state,
  }))
}

export function savePhotoReceipts(key, page, rows, name) {
  if (!key) return
  try {
    if (!rows.length) {
      sessionStorage.removeItem(key)
      return
    }
    sessionStorage.setItem(
      key,
      JSON.stringify({page, name, rows: photoReceipts(rows)})
    )
  } catch {
    // The sheet still warns before leaving if storage is unavailable.
  }
}

export function photoRecoveryPages(auth) {
  const account = accountPrefix(auth)
  if (!account) return []
  try {
    return Object.keys(sessionStorage)
      .filter(key => key.startsWith(account))
      .map(key => JSON.parse(sessionStorage.getItem(key)))
      .filter(receipt => receipt?.page)
      .map(({page, name}) => ({id: page, name}))
  } catch {
    return []
  }
}

export function clearPhotoReceipts() {
  try {
    Object.keys(sessionStorage)
      .filter(key => key.startsWith(prefix))
      .forEach(key => sessionStorage.removeItem(key))
  } catch {
    // Storage is unavailable.
  }
}
