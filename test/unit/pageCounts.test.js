import {afterEach, beforeEach, expect, it, vi} from 'vitest'
import {
  countSection,
  countPage,
  countRecord,
  expireCounts,
} from '../../src/pageCounts.js'
import '../../src/components/GrampsjsMapStory.js'
import '../../src/components/GrampsjsStoryPlayer.js'
import '../../src/views/GrampsjsViewEvent.js'
import '../../src/views/GrampsjsViewPerson.js'
import {storageIsTemporary} from '../../src/storageFallback.js'

vi.mock('../../src/storageFallback.js', () => ({
  storageIsTemporary: vi.fn(() => false),
}))

const recording = 'a'.repeat(32)
const reader = (page = 'home', pageId = '') => ({
  auth: {claims: {sub: 'reader'}, getValidAccessToken: async () => 'test'},
  permissions: {canViewPrivate: true, canEdit: false},
  path: {page, pageId},
  i18n: {lang: 'en', strings: {}},
  settings: {},
})
const bodies = () =>
  fetch.mock.calls
    .filter(([url]) => url === '/companion/api/views')
    .map(([, options]) => JSON.parse(options.body))

beforeEach(() => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response(null, {status: 204}))
  )
  vi.useFakeTimers({toFake: ['Date']})
  vi.setSystemTime(new Date(2026, 11, 25, 23, 59))
})

afterEach(() => {
  document.body.replaceChildren()
  vi.restoreAllMocks()
  vi.useRealTimers()
  vi.unstubAllGlobals()
  localStorage.clear()
})

it('reports exactly the five sections and three detail kinds with one visit first', async () => {
  for (const page of ['home', 'tree', 'stories', 'medialist', 'map']) {
    countSection(reader(page))
  }
  countRecord(reader('person', 'I1'), {gramps_id: 'I1', handle: 'branch'})
  countRecord(reader('event', 'E1'), {
    gramps_id: 'E1',
    handle: 'river',
    type: 'Story',
  })
  countPage(reader('stories'), 'recording', recording)
  await vi.waitFor(() => expect(bodies()).toHaveLength(9))
  expect(bodies()).toEqual([
    {kind: 'visit'},
    {kind: 'home'},
    {kind: 'tree'},
    {kind: 'stories'},
    {kind: 'photos'},
    {kind: 'map'},
    {kind: 'person', handle: 'branch'},
    {kind: 'story', handle: 'river'},
    {kind: 'recording', handle: recording},
  ])
  for (const [url, options] of fetch.mock.calls) {
    expect(url).toBe('/companion/api/views')
    expect(options.method).toBe('POST')
    expect(options.referrerPolicy).toBe('no-referrer')
    expect(options.headers).not.toHaveProperty('Idempotency-Key')
  }
})

it('counts once across repeated paths, another reader and tabs, then starts over at local midnight', async () => {
  const state = reader('event', 'E1')
  const event = {gramps_id: 'E1', handle: 'river', type: 'Shipwreck'}
  for (let i = 0; i < 12; i += 1) countRecord(state, event)
  const second = reader('event', 'E1')
  second.auth.claims.sub = 'another'
  countRecord(second, event)
  countSection(reader('home'))
  countSection(reader('home'), reader('home').path)
  await vi.waitFor(() => expect(bodies()).toHaveLength(3))
  expect(bodies()).toEqual([
    {kind: 'visit'},
    {kind: 'story', handle: 'river'},
    {kind: 'home'},
  ])
  vi.setSystemTime(new Date(2026, 11, 26, 0, 0))
  countSection(reader('home'))
  await vi.waitFor(() => expect(bodies()).toHaveLength(5))
  expect(bodies().slice(3)).toEqual([{kind: 'visit'}, {kind: 'home'}])
  const saved = localStorage.getItem(localStorage.key(0))
  expect(saved).not.toMatch(/reader|another|river|2026-12-25/)
})

it('ignores unsigned readers, guests, admins, unrelated routes and stale or non-story records', async () => {
  countSection({...reader(), auth: null})
  countSection({...reader(), permissions: {canViewPrivate: false}})
  countSection({
    ...reader(),
    permissions: {canViewPrivate: true, canEdit: true},
  })
  for (const page of [
    'login',
    'reset',
    'register',
    'privacy',
    'activity',
    'identity',
    'join',
    'search',
  ]) {
    countSection(reader(page))
    countPage(reader(page), 'recording', recording)
  }
  countRecord(reader('event', 'E1'), {
    gramps_id: 'E1',
    handle: 'river',
    type: 'Birth',
  })
  countRecord(reader('event', 'E2'), {
    gramps_id: 'E1',
    handle: 'river',
    type: 'Story',
  })
  countRecord(reader('person', 'I1'), {})
  countPage(reader(), 'recording', 'broken')
  await new Promise(resolve => {
    setTimeout(resolve, 20)
  })
  expect(fetch).not.toHaveBeenCalled()
  expect(localStorage.length).toBe(0)
})

it.each(['temporary', 'read', 'write', 'discard'])(
  'skips counting with %s storage',
  async failure => {
    if (failure === 'temporary') storageIsTemporary.mockReturnValueOnce(true)
    vi.stubGlobal('localStorage', {
      getItem() {
        if (failure === 'read') throw new Error()
        return null
      },
      setItem() {
        if (failure === 'write')
          throw new DOMException('Full', 'QuotaExceededError')
      },
    })
    countSection(reader())
    await new Promise(resolve => {
      setTimeout(resolve, 20)
    })
    expect(fetch).not.toHaveBeenCalled()
  }
)

it.each([429, 500, 'offline'])(
  'does not retry a failed report for %s',
  async failure => {
    if (failure === 'offline') fetch.mockRejectedValue(new Error())
    else fetch.mockResolvedValue(new Response(null, {status: failure}))
    countSection(reader('map'))
    await vi.waitFor(() => expect(bodies()).toHaveLength(2))
    countSection(reader('map'))
    await new Promise(resolve => {
      setTimeout(resolve, 20)
    })
    expect(bodies()).toEqual([{kind: 'visit'}, {kind: 'map'}])
  }
)

it('waits for a loaded map story to enter the viewport', async () => {
  let intersect
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      constructor(callback) {
        intersect = callback
      }

      observe() {}

      disconnect() {}
    }
  )
  const card = document.createElement('grampsjs-map-story')
  const appState = reader('map')
  appState.apiGet = async () => ({data: {handle: 'river', type: 'Story'}})
  Object.assign(card, {appState, handle: 'river'})
  document.body.append(card)
  await vi.waitFor(() => expect(card.loading).toBe(false))
  expect(bodies()).toEqual([])
  intersect([{isIntersecting: false}])
  await card.updateComplete
  expect(bodies()).toEqual([])
  intersect([{isIntersecting: true}])
  await vi.waitFor(() =>
    expect(bodies()).toEqual([
      {kind: 'visit'},
      {kind: 'story', handle: 'river'},
    ])
  )
})

it.each(['stories', 'record', 'place'])(
  'counts a recording on Play on %s',
  async page => {
    const player = document.createElement('grampsjs-story-player')
    Object.assign(player, {
      appState: reader(page),
      story: {id: recording, takes: [{id: 'take'}]},
    })
    document.body.append(player)
    await player.updateComplete
    expect(bodies()).toEqual([])
    vi.spyOn(player, '_show').mockResolvedValue(false)
    player.renderRoot.querySelector('.play').click()
    await vi.waitFor(() =>
      expect(bodies()).toEqual([
        {kind: 'visit'},
        {kind: 'recording', handle: recording},
      ])
    )
  }
)

it.each([
  ['event', 'E1', 'story'],
  ['person', 'I1', 'person'],
])(
  'waits for the %s record and sends its handle',
  async (page, pageId, kind) => {
    const view = document.createElement('grampsjs-view-' + page)
    const appState = reader(page, pageId)
    appState.apiGet = vi.fn(async () => ({
      data: [
        {
          gramps_id: pageId,
          handle: 'branch',
          type: 'Story',
          profile: {},
          extended: {},
          backlinks: {},
        },
      ],
    }))
    Object.assign(view, {appState, active: true, grampsId: pageId})
    document.body.append(view)
    expect(bodies()).toEqual([])
    await vi.waitFor(() =>
      expect(bodies()).toEqual([{kind: 'visit'}, {kind, handle: 'branch'}])
    )
  }
)

it('expires yesterday on startup and visibility without a counted visit', async () => {
  const key = 'grampsjs_page_counts'
  localStorage.setItem(
    key,
    JSON.stringify({day: '2026-12-24', pages: ['home']})
  )
  expireCounts()
  expect(localStorage.getItem(key)).toBeNull()
  countSection(reader())
  vi.setSystemTime(new Date(2026, 11, 26))
  document.dispatchEvent(new Event('visibilitychange'))
  expect(localStorage.getItem(key)).toBeNull()
})
