import {afterEach, beforeEach, expect, test, vi} from 'vitest'
import {Auth, announceReadingBlock, storeAuthSession} from '../../src/api.js'
import {GrampsJs} from '../../src/GrampsJs.js'
import '../../src/components/GrampsjsAddPhotos.js'
import '../../src/views/GrampsjsViewPerson.js'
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

test('options load while the first hidden list is still waiting for a token', async () => {
  const auth = signIn()
  vi.spyOn(auth, 'getValidAccessToken').mockImplementationOnce(
    () => new Promise(() => {})
  )
  const calls = routes(() => undefined)
  const {root, sheet} = openWithVisibility(auth)
  await advance(999)
  expect(root.appState.photoStatus).toBe('pending')
  expect(calls()).toHaveLength(0)
  await advance(1)
  expect(root.appState.photoStatus).toBe('pending')
  expect(calls()).toHaveLength(1)
  expect(add(sheet)).toBeTruthy()
})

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

test('browser restore retries after both options attempts fail and visibility returns 304', async () => {
  let reads = 0
  const calls = routes(url => {
    if (isHidden(url))
      return ++reads === 1
        ? new Response(JSON.stringify(visible), {headers: {ETag: 'v1'}})
        : new Response(null, {status: 304})
    if (isOptions(url) && calls().length <= 2) return reply({}, 503)
  })
  const {root, sheet} = openWithVisibility()
  await advance(2000)
  expect(root.appState.photoStatus).toBe('ready')
  expect(calls()).toHaveLength(2)
  expect(add(sheet)).toBeNull()
  window.addEventListener('pageshow', root._handlePageShow.bind(root), {
    once: true,
  })
  reopen()
  await advance()
  expect(reads).toBe(2)
  expect(calls()).toHaveLength(3)
  expect(add(sheet)).toBeTruthy()
})

test.each([
  [503, 2],
  [404, 1],
])(
  'reopening the same person view retries options after %i',
  async (status, attempts) => {
    const calls = routes(url => {
      if (isOptions(url) && calls().length <= attempts) return reply({}, status)
      if (url.endsWith('/items')) return reply({items: []})
      if (url.endsWith('/claims')) return reply({claims: []})
    })
    const state = {
      ...appState,
      path: {page: 'person', pageId: 'I1'},
      apiGet: vi.fn(async () => ({
        data: [
          {
            handle: 'P1',
            gramps_id: 'I1',
            gender: 2,
            profile: {},
            primary_name: {first_name: 'Lark', surname_list: []},
            alternate_names: [],
            extended: {},
            backlinks: {},
            family_list: [],
          },
        ],
      })),
    }
    const view = mount('grampsjs-view-person', {
      appState: state,
      grampsId: 'I1',
    })
    const card = () =>
      view.renderRoot
        .querySelector('grampsjs-person')
        ?.renderRoot.querySelector('grampsjs-add-photos')
    view.setAttribute('active', '')
    await advance(10000)
    expect(calls()).toHaveLength(attempts)
    const firstCard = card()
    expect(add(firstCard)).toBeNull()

    view.removeAttribute('active')
    await advance(10000)
    expect(view.isConnected).toBe(true)
    expect(firstCard.isConnected).toBe(false)
    expect(calls()).toHaveLength(attempts)

    view.setAttribute('active', '')
    await advance(10000)
    expect(state.apiGet).toHaveBeenCalledTimes(1)
    expect(calls()).toHaveLength(attempts + 1)
    expect(add(card())).toBeTruthy()
  }
)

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

test.each([503, 'offline'])(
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
    expect(calls()).toHaveLength(2)
    await advance(20000)
    expect(calls()).toHaveLength(2)
    reopen()
    await advance(20000)
    expect(calls()).toHaveLength(3)
    sheet.appState = {...appState, hiddenPhotos: hidden}
    await advance(20000)
    expect(calls()).toHaveLength(4)
  }
)

test('a missing person waits for a data change, list change, or restore before retrying', async () => {
  const calls = routes(url => (isOptions(url) ? reply({}, 404) : undefined))
  const sheet = openSheet()
  await advance(10000)
  expect(calls()).toHaveLength(1)
  expect(add(sheet)).toBeNull()
  window.dispatchEvent(new Event('db:changed'))
  await advance(10000)
  expect(calls()).toHaveLength(2)
  sheet.appState = {...appState, hiddenPhotos: hidden}
  await advance(10000)
  expect(calls()).toHaveLength(3)
  reopen()
  await advance(10000)
  expect(calls()).toHaveLength(4)
})

test('a missing person during a refresh preserves the last usable options', async () => {
  const calls = routes(url =>
    isOptions(url) && calls().length === 2 ? reply({}, 404) : undefined
  )
  const sheet = openSheet()
  await advance()
  expect(add(sheet)).toBeTruthy()
  window.dispatchEvent(new Event('db:changed'))
  await advance(10000)
  expect(calls()).toHaveLength(2)
  expect(add(sheet)).toBeTruthy()
})

test('a companion without photos makes no options requests until the session changes', async () => {
  let reads = 0
  const calls = routes(url =>
    isHidden(url) && ++reads === 2 ? reply({}, 404) : undefined
  )
  const {root, sheet} = openWithVisibility()
  await advance()
  expect(calls()).toHaveLength(1)
  expect(add(sheet)).toBeTruthy()
  await root._refreshHiddenPhotos()
  expect(root.appState.photoStatus).toBe('unsupported')
  const another = openSheet(root.appState)
  await advance(10000)
  expect(add(another)).toBeNull()
  expect(calls()).toHaveLength(1)
  window.dispatchEvent(new Event('db:changed'))
  sheet.appState = {...root.appState, hiddenPhotos: hidden}
  reopen()
  await advance(10000)
  expect(calls()).toHaveLength(1)
  expect(add(sheet)).toBeNull()
  sheet.appState = appState
  await advance()
  expect(calls()).toHaveLength(2)
  expect(add(sheet)).toBeTruthy()
})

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
