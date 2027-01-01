import {afterEach, beforeEach, expect, test, vi} from 'vitest'
import {Auth, announceReadingBlock, storeAuthSession} from '../../src/api.js'
import {GrampsJs} from '../../src/GrampsJs.js'
import '../../src/components/GrampsjsAddPhotos.js'
import {appState, mount, reply} from './companionFixtures.js'

const rights = {enabled: true, can_add: true, can_choose_main: true}
const visible = {handles: [], checksums: []}
const hidden = {handles: ['M1'], checksums: []}
const pendingState = {
  ...appState,
  photoStatus: 'pending',
  hiddenPhotos: visible,
}
const isOptions = url => url.includes('/photos/options?')
const isHidden = url => url.endsWith('/photos/hidden')
const add = sheet => sheet.renderRoot.querySelector('#add')
const advance = (ms = 0) => vi.advanceTimersByTimeAsync(ms)

function routes(handle) {
  const fetch = vi.fn(
    (url, init) =>
      handle(url, init) ??
      reply(isOptions(url) ? rights : isHidden(url) ? visible : {photos: []})
  )
  vi.stubGlobal('fetch', fetch)
  return () => fetch.mock.calls.filter(([url]) => isOptions(url))
}

function openSheet(state = appState) {
  return mount('grampsjs-add-photos', {person: 'P1', appState: state})
}

function signIn() {
  const claims = {sub: 'reader', tree: 'tree', permissions: ['ViewPrivate']}
  storeAuthSession({access_token: 'x.' + btoa(JSON.stringify(claims)) + '.x'})
  return new Auth()
}

function openWithVisibility(auth = signIn()) {
  const root = Object.create(GrampsJs.prototype)
  root.appState = {...appState, auth}
  root._noteRole = vi.fn()
  root._loadDbInfo = vi.fn()
  root.requestUpdate = vi.fn()
  root.setPermissions()
  const sheet = openSheet(root.appState)
  root._updateAppState = function (update) {
    GrampsJs.prototype._updateAppState.call(this, update)
    sheet.appState = this.appState
  }
  return {root, sheet}
}

function reopen() {
  window.dispatchEvent(Object.assign(new Event('pageshow'), {persisted: true}))
}

beforeEach(() => vi.useFakeTimers())

afterEach(() => {
  document.body.replaceChildren()
  localStorage.clear()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

test.each([true, false])(
  'starts after one second of stalled visibility and reloads if the list changed (%s)',
  async changed => {
    const calls = routes(() => undefined)
    const sheet = openSheet(pendingState)
    await advance(999)
    expect(calls()).toHaveLength(0)
    await advance(1)
    expect(calls()).toHaveLength(1)
    expect(add(sheet)).toBeTruthy()
    sheet.appState = {
      ...pendingState,
      photoStatus: 'ready',
      hiddenPhotos: changed ? hidden : visible,
    }
    await advance(3000)
    expect(calls()).toHaveLength(changed ? 2 : 1)
  }
)

test('late visibility retries a failed options read even when the list is unchanged', async () => {
  const calls = routes(url =>
    isOptions(url) && calls().length === 1 ? reply({}, 503) : undefined
  )
  const sheet = openSheet(pendingState)
  await advance(1000)
  expect(calls()).toHaveLength(1)
  expect(add(sheet)).toBeNull()
  sheet.appState = {...pendingState, photoStatus: 'ready'}
  await advance()
  expect(calls()).toHaveLength(2)
  expect(add(sheet)).toBeTruthy()
  await advance(10000)
  expect(calls()).toHaveLength(2)
})

test('a first 503 recovers on a kept page even when visibility returns 304', async () => {
  let reads = 0
  const calls = routes(url => {
    if (isHidden(url))
      return ++reads === 1
        ? new Response(JSON.stringify(visible), {headers: {ETag: 'v1'}})
        : new Response(null, {status: 304})
    if (isOptions(url) && calls().length === 1) return reply({}, 503)
  })
  const {root, sheet} = openWithVisibility()
  await advance()
  expect(root.appState.photoStatus).toBe('ready')
  expect(calls()).toHaveLength(1)
  expect(add(sheet)).toBeNull()
  window.addEventListener('pageshow', root._handlePageShow.bind(root), {
    once: true,
  })
  reopen()
  await advance()
  expect(reads).toBe(2)
  expect(calls()).toHaveLength(2)
  expect(add(sheet)).toBeTruthy()
})

test('a break during hydration can end while the hidden-list refresh still returns 503', async () => {
  let reads = 0
  const calls = routes(url => {
    if (isHidden(url))
      return ++reads === 1
        ? reply({error: 'member_break'}, 429)
        : reply({}, 503)
  })
  const {root, sheet} = openWithVisibility()
  await advance()
  expect(root.appState.auth.readingBlock?.code).toBe('member_break')
  expect(root.appState.photoStatus).toBe('failed')
  expect(calls()).toHaveLength(0)
  window.dispatchEvent(new CustomEvent('reading:resumed', {detail: {auth: {}}}))
  await advance()
  expect(calls()).toHaveLength(0)
  root._resumeReading({detail: {block: root.appState.auth.readingBlock}})
  await advance()
  expect(reads).toBe(2)
  expect(root.appState.photoStatus).toBe('failed')
  expect(calls()).toHaveLength(1)
  expect(add(sheet)).toBeTruthy()
})

test('a break active before the first list allows the first options read on resume', async () => {
  const auth = signIn()
  announceReadingBlock(auth, {code: 'member_break'})
  const calls = routes(url => (isHidden(url) ? reply({}, 503) : undefined))
  const {root, sheet} = openWithVisibility(auth)
  await advance(1000)
  expect(root.appState.photoStatus).toBe('pending')
  expect(calls()).toHaveLength(0)
  root._resumeReading({detail: {block: auth.readingBlock}})
  await advance(4000)
  expect(calls()).toHaveLength(1)
  expect(add(sheet)).toBeTruthy()
})

test.each([503, 'offline', 404])(
  'options failure %s has a bounded retry',
  async status => {
    const calls = routes(url => {
      if (!isOptions(url)) return
      if (status === 'offline') return Promise.reject(new Error('offline'))
      return reply({}, status)
    })
    const sheet = openSheet()
    await advance(1999)
    expect(calls()).toHaveLength(1)
    await advance(1)
    expect(calls()).toHaveLength(status === 404 ? 1 : 2)
    await advance(20000)
    expect(calls()).toHaveLength(status === 404 ? 1 : 2)
    reopen()
    await advance(20000)
    expect(calls()).toHaveLength(status === 404 ? 1 : 3)
    sheet.appState = {...appState, hiddenPhotos: hidden}
    await advance(20000)
    expect(calls()).toHaveLength(status === 404 ? 1 : 4)
  }
)

test.each(['options', 'suggestions'])(
  'late visibility replaces stale %s',
  async stage => {
    const stale = Promise.withResolvers()
    const calls = routes(url => {
      const first = calls().length === 1
      if (isOptions(url)) {
        if (first && stage === 'options') return stale.promise
        return reply({...rights, can_choose_main: first})
      }
      if (first && stage === 'suggestions') return stale.promise
    })
    const sheet = openSheet(pendingState)
    await advance(1000)
    expect(calls()).toHaveLength(1)
    sheet.appState = {
      ...pendingState,
      photoStatus: 'ready',
      hiddenPhotos: hidden,
    }
    await advance()
    expect(calls()).toHaveLength(2)
    expect(calls()[0][1].signal.aborted).toBe(true)
    stale.resolve(reply({...rights, photos: [{people: [{handle: 'P1'}]}]}))
    await advance()
    expect(sheet._options?.can_choose_main).toBe(false)
    expect(sheet._suggestions).toEqual([])
  }
)

test.each(['disconnect', 'person', 'account', 'session ends'])(
  'cancels a pending automatic retry on %s',
  async change => {
    const calls = routes(url =>
      isOptions(url) && calls().length === 1 ? reply({}, 503) : undefined
    )
    const session = new AbortController()
    const state = {...appState, auth: {...appState.auth, session}}
    const sheet = openSheet(state)
    await advance()
    expect(calls()).toHaveLength(1)
    if (change === 'disconnect') sheet.remove()
    if (change === 'person') sheet.person = 'P2'
    if (change === 'account')
      sheet.appState = {...appState, auth: {...appState.auth}}
    if (change === 'session ends') {
      const timers = vi.getTimerCount()
      session.abort()
      expect(vi.getTimerCount()).toBe(timers - 1)
    }
    await advance(10000)
    expect(calls()).toHaveLength(['person', 'account'].includes(change) ? 2 : 1)
  }
)
