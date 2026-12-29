import {afterEach, expect, test, vi} from 'vitest'
import {
  mediaCacheKey,
  mediaReader,
  stampResponse,
} from '../../src/mediaCache.js'

const {registerRoute} = vi.hoisted(() => ({registerRoute: vi.fn()}))

vi.mock('workbox-precaching', () => ({precacheAndRoute: vi.fn()}))
vi.mock('workbox-routing', () => ({
  registerRoute,
  NavigationRoute: class {},
}))
vi.mock('workbox-cacheable-response', () => ({
  CacheableResponsePlugin: class {},
}))
vi.mock('workbox-expiration', () => ({
  ExpirationPlugin: class {
    cachedResponseWillBeUsed = vi.fn(async ({cachedResponse}) => cachedResponse)
  },
}))
vi.mock('workbox-strategies', () => ({
  CacheFirst: class {
    constructor({plugins}) {
      this.handle = async () => plugins
    }
  },
  NetworkFirst: class {},
  NetworkOnly: class {
    handle = async () => null
  },
}))

const jwt = `x.${btoa(
  JSON.stringify({sub: 'reader', tree: 'tree', permissions: ['ViewPrivate']})
)}.x`
const request = new Request(
  `https://example.test/api/media/M1/tile/0/0/0?checksum=photo&jwt=${jwt}`
)
const empty = {handles: [], checksums: []}

async function startWorker(stored = mediaReader(request)) {
  vi.resetModules()
  const listeners = new Map()
  const cache = {keys: vi.fn(async () => []), delete: vi.fn()}
  vi.stubGlobal('self', {
    addEventListener: (type, handler) => listeners.set(type, handler),
  })
  vi.stubGlobal('caches', {
    delete: vi.fn(),
    open: async name =>
      name === 'gramps-media-reader-v1'
        ? {match: async () => stored && new Response(stored), put: vi.fn()}
        : cache,
  })
  registerRoute.mockClear()
  await import('../../src/sw.js')
  const url = new URL(request.url)
  const [, handle] = registerRoute.mock.calls.find(
    ([match]) => typeof match === 'function' && match({url, request})
  )
  const send = data => {
    const waitUntil = vi.fn()
    listeners.get('message')({data, waitUntil})
    return waitUntil.mock.calls[0][0]
  }
  const hide = data => send({type: 'HIDE_MEDIA', ...data})
  const clear = () => send({type: 'CLEAR_MEDIA_CACHES'})
  const read = (picture = request) =>
    handle({request: picture, url: new URL(picture.url)})
  return {read, hide, clear, cache}
}

async function startReader() {
  const worker = await startWorker()
  const plugins = await worker.read()
  return {...worker, plugins, plugin: plugins.find(p => p.cacheWillUpdate)}
}

afterEach(() => vi.unstubAllGlobals())

test('another reader’s visibility update cannot unhide a picture in this tab', async () => {
  const {read, hide, cache} = await startWorker()
  const other = new Request(
    request.url.replace(
      jwt,
      `x.${btoa(
        JSON.stringify({
          sub: 'other',
          tree: 'tree',
          permissions: ['ViewPrivate'],
        })
      )}.x`
    )
  )
  await hide({reader: mediaReader(request), handles: ['M1'], checksums: []})
  await hide({reader: mediaReader(other), ...empty})
  expect(await read()).toBeNull()
  expect(await read(other)).toBeTruthy()
  const key = new Request(mediaCacheKey(other))
  cache.keys.mockResolvedValueOnce([key])
  await hide({reader: mediaReader(request), handles: ['M1'], checksums: []})
  expect(cache.delete).not.toHaveBeenCalled()
  expect(await read()).toBeNull()
})

test('a clear followed immediately by a new list keeps the new list only', async () => {
  const {read, hide, clear} = await startWorker()
  await hide({handles: ['M1'], checksums: []})
  const clearing = clear()
  const hiding = hide({handles: ['M2'], checksums: []})
  await Promise.all([clearing, hiding])
  expect(await read()).toBeTruthy()
  expect(await read(new Request(request.url.replace('M1', 'M2')))).toBeNull()
})

test.each([null, 'other reader'])(
  'keeps a hide received before reader setup with stored reader %s',
  async stored => {
    const {hide, read} = await startWorker(stored)
    await hide({handles: ['M1'], checksums: []})
    expect(await read()).toBeNull()
  }
)

test.each(['hide', 'clear'])(
  'rejects a hit interrupted by %s during expiration lookup',
  async action => {
    const worker = await startReader()
    const {plugins, plugin} = worker
    const state = {}
    await plugin.handlerWillStart({state})
    const expiration = plugins.find(
      p => p !== plugin && p.cachedResponseWillBeUsed
    )
    expiration.cachedResponseWillBeUsed.mockImplementationOnce(
      async ({cachedResponse}) => {
        if (action === 'hide')
          await worker.hide({handles: ['M1'], checksums: []})
        else await worker.clear()
        return cachedResponse
      }
    )
    const key = new Request(await plugin.cacheKeyWillBeUsed({request}))
    let cachedResponse = stampResponse(new Response('photo'))
    for (const p of plugins) {
      cachedResponse = await p.cachedResponseWillBeUsed({
        request: key,
        state,
        cachedResponse,
      })
    }
    expect(cachedResponse).toBeNull()
  }
)

test('an unrelated hide during a write keeps the approved entry', async () => {
  const {plugin, hide, cache} = await startReader()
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
  await hide({handles: ['M2'], checksums: []})
  await plugin.cacheDidUpdate({
    cacheName: 'gramps-tiles-v2',
    request: key,
    state,
  })
  expect(cache.delete).not.toHaveBeenCalled()
})

test('a different reader’s hidden list does not interrupt this reader’s cache write', async () => {
  const {plugin, hide} = await startReader()
  const state = {}
  await plugin.handlerWillStart({state})
  await hide({reader: 'another reader', handles: ['M1'], checksums: []})
  expect(
    await plugin.cacheWillUpdate({
      request,
      state,
      response: new Response('photo'),
    })
  ).toBeTruthy()
})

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
    const {plugin, hide, cache} = await startReader()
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
  const {plugin, hide, cache} = await startReader()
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
    await plugin.cachedResponseWillBeUsed({request, cachedResponse, state})
  ).toBeNull()
})

test('removes a hidden write that finishes after the purge', async () => {
  const {plugin, hide, cache} = await startReader()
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
