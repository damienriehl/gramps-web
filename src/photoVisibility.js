import {companionRequest} from './companionApi.js'

export async function loadHiddenPhotos(auth, previous = null) {
  try {
    const data = await companionRequest(auth, '/photos/hidden', {
      etag: previous?.etag,
      signal: AbortSignal.timeout(10000),
    })
    if (data === null) return previous
    if (Array.isArray(data.handles) && Array.isArray(data.checksums))
      return data
  } catch {
    // Older companions and offline readers can still use the tree.
  }
  return previous
}

export function purgePhotoCaches(hidden) {
  const worker = navigator.serviceWorker
  if (!worker || !hidden) return
  const message = {
    type: 'HIDE_MEDIA',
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
