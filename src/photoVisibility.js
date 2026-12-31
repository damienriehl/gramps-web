import {companionRequest, photosUnsupported} from './companionApi.js'
import {joinAccountKey} from './companionJoin.js'
import {mediaReaderForClaims} from './mediaCache.js'

const prefix = 'grampsjs:photo-visibility:'

export function savedHiddenPhotos(auth) {
  if (!auth?.claims?.sub) return null
  try {
    const data = JSON.parse(localStorage.getItem(prefix + joinAccountKey(auth)))
    return Array.isArray(data?.handles) && Array.isArray(data?.checksums)
      ? data
      : null
  } catch {
    return null
  }
}

export function saveHiddenPhotos(auth, {handles, checksums}) {
  if (!auth?.claims?.sub) return
  try {
    localStorage.setItem(
      prefix + joinAccountKey(auth),
      JSON.stringify({handles, checksums})
    )
  } catch {
    // The current tab still has its list.
  }
}

export function clearHiddenPhotos() {
  try {
    Object.keys(localStorage)
      .filter(key => key.startsWith(prefix))
      .forEach(key => localStorage.removeItem(key))
  } catch {
    // Storage is unavailable.
  }
}

export async function loadHiddenPhotos(auth, previous = null, reportStatus) {
  try {
    const signal = AbortSignal.timeout(10000)
    // Token acquisition can outlast the fetch deadline.
    const data = await Promise.race([
      companionRequest(auth, '/photos/hidden', {etag: previous?.etag, signal}),
      new Promise((_resolve, reject) => {
        signal.addEventListener('abort', () => reject(signal.reason), {
          once: true,
        })
      }),
    ])
    if (data === null && previous) {
      reportStatus?.('ready')
      return previous
    }
    if (Array.isArray(data?.handles) && Array.isArray(data?.checksums)) {
      reportStatus?.('ready')
      return data
    }
  } catch {
    // Older companions and offline readers can still use the tree.
  }
  reportStatus?.(photosUnsupported(auth) ? 'unsupported' : 'failed')
  return previous
}

export function purgePhotoCaches(hidden, auth) {
  const worker = navigator.serviceWorker
  if (!worker || !hidden) return
  const message = {
    type: 'HIDE_MEDIA',
    reader: mediaReaderForClaims(auth?.claims) || undefined,
    handles: hidden.handles,
    checksums: hidden.checksums,
  }
  if (worker.controller) worker.controller.postMessage(message)
  else
    worker
      .getRegistration()
      .then(reg => reg?.active?.postMessage(message))
      .catch(() => {})
}

export function hiddenPhoto(hidden, handle, checksum) {
  return Boolean(
    hidden?.handles.includes(handle) ||
      (checksum && hidden?.checksums.includes(checksum))
  )
}

export function visibleResults(result, hidden) {
  if (!hidden || !Array.isArray(result?.data)) return result
  const data = result.data.filter(row => {
    if (row.object_type && row.object_type !== 'media') return true
    const object = row.object ?? row
    return !hiddenPhoto(hidden, object.handle ?? row.handle, object.checksum)
  })
  if (data.length === result.data.length) return result
  return {
    ...result,
    data,
    total_count: Math.max(
      0,
      Number(result.total_count ?? result.data.length) -
        result.data.length +
        data.length
    ),
  }
}
