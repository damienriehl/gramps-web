import {afterEach, expect, test, vi} from 'vitest'
import {mediaReader, stampResponse} from '../../src/mediaCache.js'

const {registerRoute} = vi.hoisted(() => ({registerRoute: vi.fn()}))

vi.mock('workbox-precaching', () => ({precacheAndRoute: vi.fn()}))
vi.mock('workbox-routing', () => ({
  registerRoute,
  NavigationRoute: class {},
}))
vi.mock('workbox-cacheable-response', () => ({
  CacheableResponsePlugin: class {},
}))
vi.mock('workbox-expiration', () => ({ExpirationPlugin: class {}}))
vi.mock('workbox-strategies', () => ({
  CacheFirst: class {
    constructor({plugins}) {
      this.handle = async () => plugins.find(plugin => plugin.cacheWillUpdate)
    }
  },
  NetworkFirst: class {},
  NetworkOnly: class {},
}))

const jwt = `x.${btoa(
  JSON.stringify({sub: 'reader', tree: 'tree', permissions: ['ViewPrivate']})
)}.x`
const request = new Request(
  `https://example.test/api/media/M1/tile/0/0/0?checksum=photo&jwt=${jwt}`
)
const empty = {handles: [], checksums: []}

async function startWorker() {
  vi.resetModules()
  const listeners = new Map()
  const cache = {keys: vi.fn(async () => []), delete: vi.fn()}
  vi.stubGlobal('self', {
    addEventListener: (type, handler) => listeners.set(type, handler),
  })
  vi.stubGlobal('caches', {
    open: async name =>
      name === 'gramps-media-reader-v1'
        ? {match: async () => new Response(mediaReader(request))}
        : cache,
  })
  registerRoute.mockClear()
  await import('../../src/sw.js')
  const url = new URL(request.url)
  const [, handle] = registerRoute.mock.calls.find(
    ([match]) => typeof match === 'function' && match({url, request})
  )
  const plugin = await handle({request, url})
  const hide = data => {
    const waitUntil = vi.fn()
    listeners.get('message')({data: {type: 'HIDE_MEDIA', ...data}, waitUntil})
    return waitUntil.mock.calls[0][0]
  }
  return {plugin, hide, cache}
}

afterEach(() => vi.unstubAllGlobals())

test.each([
  [
    'the same hidden entries in a different order',
    {handles: ['M2', 'M3'], checksums: ['a', 'b']},
    {handles: ['M3', 'M2'], checksums: ['b', 'a']},
    true,
  ],
  [
    'a changed handle',
    {handles: ['M2'], checksums: []},
    {handles: ['M3'], checksums: []},
    false,
  ],
  [
    'a changed checksum',
    {handles: [], checksums: ['old']},
    {handles: [], checksums: ['new']},
    false,
  ],
  ['an empty list after restart', undefined, empty, true],
  [
    'a nonempty list after restart',
    undefined,
    {handles: ['M2'], checksums: []},
    false,
  ],
])(
  '%s preserves storage only if visibility is unchanged',
  async (_label, before, after, storable) => {
    const {plugin, hide, cache} = await startWorker()
    if (before) await hide(before)
    cache.keys.mockClear()
    const state = {}
    await plugin.handlerWillStart({state})
    await hide(after)
    const result = await plugin.cacheWillUpdate({
      request,
      state,
      response: new Response('photo'),
    })
    expect(Boolean(result)).toBe(storable)
    expect(cache.keys).toHaveBeenCalledTimes(2)
  }
)

test.each([
  {handles: ['M1'], checksums: []},
  {handles: [], checksums: ['photo']},
])('purges and blocks a picture hidden in flight by %j', async hidden => {
  const {plugin, hide, cache} = await startWorker()
  const state = {}
  await plugin.handlerWillStart({state})
  const key = new Request(await plugin.cacheKeyWillBeUsed({request}))
  cache.keys.mockResolvedValueOnce([key])
  await hide(hidden)
  const response = new Response('photo')
  expect(cache.delete).toHaveBeenCalledWith(key)
  expect(await plugin.cacheWillUpdate({request, state, response})).toBeNull()
  // The cache strategy can start just after the hide message is handled.
  await plugin.handlerWillStart({state})
  expect(await plugin.cacheWillUpdate({request, state, response})).toBeNull()
  const cachedResponse = stampResponse(response)
  expect(
    await plugin.cachedResponseWillBeUsed({request, cachedResponse})
  ).toBeNull()
})

test('removes a hidden write that finishes after the purge', async () => {
  const {plugin, hide, cache} = await startWorker()
  const state = {}
  await plugin.handlerWillStart({state})
  expect(
    await plugin.cacheWillUpdate({
      request,
      state,
      response: new Response('photo'),
    })
  ).toBeTruthy()
  const key = new Request(await plugin.cacheKeyWillBeUsed({request}))
  await hide({handles: ['M1'], checksums: []})
  await plugin.cacheDidUpdate?.({
    cacheName: 'gramps-tiles-v2',
    request: key,
    state,
  })
  expect(cache.delete).toHaveBeenCalledWith(key)
})
