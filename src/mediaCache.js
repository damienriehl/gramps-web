// Rules for the service worker's picture cache. The worker sees only requests,
// so the access token that each one carries names its reader.
import {jwtDecode} from 'jwt-decode'

export const MEDIA_CACHE_SECONDS = 24 * 60 * 60

const storedAt = 'X-Gramps-Stored-At'
const readerParam = 'media-reader'

export function mediaReaderForClaims({sub, tree, permissions} = {}) {
  return sub && permissions?.includes('ViewPrivate')
    ? JSON.stringify([tree, sub, [...permissions].sort()])
    : ''
}

// The reader that a stored picture belongs to, or '' if it must not be stored:
// a Guest, whose pictures can turn private at any time, or an unknown reader.
export function mediaReader(request) {
  const token =
    new URL(request.url).searchParams.get('jwt') ??
    request.headers.get('Authorization')?.replace(/^Bearer /, '')
  try {
    return mediaReaderForClaims(jwtDecode(token))
  } catch {
    return ''
  }
}

// Tokens rotate, so the key holds the reader instead.
export function mediaCacheKey(request) {
  const url = new URL(request.url)
  url.searchParams.delete('jwt')
  url.searchParams.set(readerParam, mediaReader(request))
  return url.toString()
}

export function stampResponse(response, now = Date.now()) {
  const headers = new Headers(response.headers)
  headers.set(storedAt, now)
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  })
}

// The time of storage, not of the last use, limits how long a picture stays.
export function isFreshResponse(response, now = Date.now()) {
  const age = now - Number(response?.headers.get(storedAt) ?? NaN)
  return age >= 0 && age < MEDIA_CACHE_SECONDS * 1000
}

export function hiddenMediaRequest(request, hidden) {
  const url = new URL(request.url)
  const handle = url.pathname.match(/\/api\/media\/([^/]+)\//)?.[1]
  const checksum = url.searchParams.get('checksum')
  return Boolean(
    hidden &&
      (hidden.handles.includes(handle) ||
        (checksum && hidden.checksums.includes(checksum)))
  )
}

export async function purgeHiddenMedia(cache, hidden) {
  const keys = await cache.keys()
  await Promise.all(
    keys
      .filter(
        key =>
          (!hidden.reader ||
            new URL(key.url).searchParams.get(readerParam) === hidden.reader) &&
          hiddenMediaRequest(key, hidden)
      )
      .map(key => cache.delete(key))
  )
}
