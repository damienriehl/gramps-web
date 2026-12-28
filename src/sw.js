import {precacheAndRoute} from 'workbox-precaching'
import {registerRoute, NavigationRoute} from 'workbox-routing'
import {CacheFirst, NetworkFirst, NetworkOnly} from 'workbox-strategies'
import {CacheableResponsePlugin} from 'workbox-cacheable-response'
import {ExpirationPlugin} from 'workbox-expiration'
import {
  isFreshResponse,
  hiddenMediaRequest,
  purgeHiddenMedia,
  MEDIA_CACHE_SECONDS,
  mediaCacheKey,
  mediaReader,
  stampResponse,
} from './mediaCache.js'

// Skip waiting immediately so the new SW activates without user interaction.
// clients.claim() fires controllerchange on all open tabs → PwaUpdateAvailable
// reloads them, recovering any tab stuck on a broken page.
self.addEventListener('install', () => self.skipWaiting())
self.addEventListener('activate', event =>
  event.waitUntil(
    Promise.all([
      self.clients.claim(),
      // These held pictures without naming their reader.
      caches.delete('gramps-thumbnails-v1'),
      caches.delete('gramps-tiles-v1'),
    ])
  )
)

const THUMBNAIL_CACHE = 'gramps-thumbnails-v2'
const TILE_CACHE = 'gramps-tiles-v2'
const READER_CACHE = 'gramps-media-reader-v1'

// The picture caches hold one reader's pictures at a time. The page asks to
// clear them at sign-in, sign-out and a change of role. The worker also clears
// them when a request shows another reader, in case that message got lost.
let currentReader
const hiddenByReader = new Map()
// Counts the clearings. A picture requested before one is not stored after it.
let clearings = 0
let visibility = 0
let readerTurn = Promise.resolve()

function hiddenFor(reader) {
  // An older page may still send a list without a reader.
  return hiddenByReader.get(reader) ?? hiddenByReader.get(undefined)
}

function clearMedia() {
  clearings += 1
  currentReader = undefined
  return Promise.all(
    [THUMBNAIL_CACHE, TILE_CACHE, READER_CACHE].map(name => caches.delete(name))
  )
}

async function setReader(reader) {
  if (reader === currentReader) return
  const stored = await (await caches.open(READER_CACHE)).match('/reader')
  if ((await stored?.text()) !== reader) {
    await clearMedia()
    const cache = await caches.open(READER_CACHE)
    await cache.put('/reader', new Response(reader))
  }
  currentReader = reader
}

// One at a time, so that a slow check cannot undo a later one
function takeTurn(step) {
  const turn = readerTurn.then(step)
  readerTurn = turn.catch(() => {})
  return turn
}

function sameEntries(before, after) {
  const previous = new Set(before)
  const next = new Set(after)
  return previous.size === next.size && [...next].every(id => previous.has(id))
}

self.addEventListener('message', event => {
  if (event.data?.type === 'HIDE_MEDIA') {
    const {reader} = event.data
    const hidden = hiddenFor(reader)
    const unchanged =
      sameEntries(hidden?.handles, event.data.handles) &&
      sameEntries(hidden?.checksums, event.data.checksums)
    const version = unchanged ? hidden?.version ?? 0 : ++visibility
    hiddenByReader.set(reader, {...event.data, version})
    event.waitUntil(
      takeTurn(async () => {
        const stores = await Promise.all(
          [THUMBNAIL_CACHE, TILE_CACHE].map(name => caches.open(name))
        )
        await Promise.all(
          stores.map(cache => purgeHiddenMedia(cache, event.data))
        )
      })
    )
  }
  if (event.data && event.data.type === 'SKIP_WAITING') {
    self.skipWaiting()
  }
  if (event.data && event.data.type === 'CLEAR_MEDIA_CACHES') {
    clearings += 1
    // Reset at the message boundary. A later hide can arrive before the
    // queued clear runs or before the first request identifies its reader.
    hiddenByReader.clear()
    event.waitUntil(takeTurn(clearMedia))
  }
})

// Workbox's default ignored parameters, plus `v`: MapLibre's worker is
// requested with ?v=<MapLibre version> and precached without it.
precacheAndRoute(self.__WB_MANIFEST, {
  ignoreURLParametersMatching: [/^utm_/, /^fbclid$/, /^v$/],
})

// Always fetch index.html fresh (cache:'no-cache'). Opaque redirects pass through.
registerRoute(
  new NavigationRoute(
    async ({request}) => {
      try {
        const revalidatingRequest = new Request(request, {cache: 'no-cache'})
        const response = await fetch(revalidatingRequest, {redirect: 'manual'})
        if (response.type === 'opaqueredirect') {
          console.log(
            '[SW]  NavigationRoute: opaque redirect - passing through'
          )
          return response
        }
        if (response.ok) {
          return response
        }
      } catch {
        // offline
      }
      return fetch(new Request(request, {cache: 'no-cache'}))
    },
    {denylist: [/^\/api.*/]}
  )
)

// config.js is replaced post-build, so serve it fresh with an offline fallback.
registerRoute(
  ({url}) => url.pathname === '/config.js',
  new NetworkFirst({
    cacheName: 'gramps-config-v1',
    plugins: [new CacheableResponsePlugin({statuses: [200]})],
  })
)

// The backend rejects `checksum` for a thumbnail. It stays in the cache key, so
// a changed file is fetched again.
const withoutChecksum = {
  requestWillFetch: async ({request}) => {
    const url = new URL(request.url)
    url.searchParams.delete('checksum')
    return new Request(url.toString(), request)
  },
}

const readerPlugin = {
  handlerWillStart: async ({state}) => {
    state.clearings = clearings
    state.visibility = hiddenFor(currentReader)?.version ?? 0
    state.reader = currentReader
  },
  cacheKeyWillBeUsed: async ({request}) => mediaCacheKey(request),
  cachedResponseWillBeUsed: async ({request, cachedResponse, state}) =>
    state.clearings === clearings &&
    state.reader === currentReader &&
    !hiddenMediaRequest(request, hiddenFor(currentReader)) &&
    isFreshResponse(cachedResponse)
      ? cachedResponse
      : null,
  cacheWillUpdate: async ({request, response, state}) =>
    response.status === 200 &&
    !hiddenMediaRequest(request, hiddenFor(currentReader)) &&
    state.clearings === clearings &&
    state.visibility === (hiddenFor(currentReader)?.version ?? 0) &&
    mediaReader(request) === currentReader
      ? stampResponse(response)
      : null,
  // A hide message can arrive while Workbox is still writing an approved entry.
  cacheDidUpdate: async ({cacheName, request, state}) => {
    if (
      state.clearings !== clearings ||
      hiddenMediaRequest(request, hiddenFor(currentReader))
    ) {
      const cache = await caches.open(cacheName)
      await cache.delete(request)
    }
  },
}

// Keep pictures out of the browser's HTTP cache, which outlives a sign-out.
const fetchOptions = {cache: 'no-store'}

// Store a picture only for a reader who may see private records. Others, such
// as a Guest, get each one from the server.
function mediaHandler(cacheName, maxEntries, plugins = []) {
  const stored = new CacheFirst({
    cacheName,
    fetchOptions,
    plugins: [
      ...plugins,
      new ExpirationPlugin({maxEntries, maxAgeSeconds: MEDIA_CACHE_SECONDS}),
      readerPlugin,
    ],
  })
  const direct = new NetworkOnly({fetchOptions, plugins})
  return async ({event, request, url, params}) => {
    const reader = mediaReader(request)
    const ready = await takeTurn(() => setReader(reader)).then(
      () => true,
      () => false
    )
    const strategy =
      ready && reader && !hiddenMediaRequest(request, hiddenFor(reader))
        ? stored
        : direct
    return strategy.handle({event, request, url, params})
  }
}

registerRoute(
  ({url}) =>
    url.pathname.match(/\/api\/media\/[^/]+\/(cropped\/.+\/)?thumbnail\//),
  mediaHandler(THUMBNAIL_CACHE, 1000, [withoutChecksum])
)

// Full pictures have no cache here. For a Guest, keep them out of the HTTP
// cache too. A range request, as for a video, passes through: the worker cannot
// repeat its header.
registerRoute(
  ({url, request}) =>
    /\/api\/media\/[^/]+\/(file$|cropped\/)/.test(url.pathname) &&
    request.mode !== 'navigate' &&
    !request.headers.has('range') &&
    !mediaReader(request),
  new NetworkOnly({fetchOptions})
)

const handleTile = mediaHandler(TILE_CACHE, 5000)

// MapLibre aborts in-flight tile requests when they scroll out of view
// (pan/zoom before they finish). The strategy rethrows that AbortError,
// which otherwise surfaces as a "ServiceWorker intercepted the request and
// encountered an unexpected error" console error. Swallow only that case.
registerRoute(
  ({url}) => url.pathname.match(/\/api\/media\/[^/]+\/tile\//),
  async options => {
    try {
      return await handleTile(options)
    } catch (err) {
      if (err?.name === 'AbortError') {
        return new Response(null, {
          status: 499,
          statusText: 'Client Closed Request',
        })
      }
      throw err
    }
  }
)
