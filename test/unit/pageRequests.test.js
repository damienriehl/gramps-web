import {afterEach, beforeEach, expect, it, vi} from 'vitest'
import '../../src/views/GrampsjsViewDashboard.js'
import '../../src/views/GrampsjsViewNote.js'
import '../../src/views/GrampsjsViewSearch.js'
import '../../src/components/GrampsjsSearchBox.js'
import {GrampsJs} from '../../src/GrampsJs.js'
import {LOADING_STATE_READY} from '../../src/routing.js'
import {getInitialAppState} from '../../src/appState.js'
import {fetchCurrentUser} from '../../src/userPersonLink.js'

vi.mock('tippy.js', () => ({default: () => ({setContent() {}})}))
const news = '/api/news/?page=1&pagesize=100'
const note = {
  _class: 'Note',
  handle: 'n1',
  gramps_id: 'N1',
  type: 'General',
  text: {_class: 'StyledText', string: 'Stored text', tags: []},
  extended: {},
  backlinks: {},
}
const result = {
  object_type: 'person',
  object: {
    _class: 'Person',
    handle: 'p1',
    gramps_id: 'I1',
    profile: {name_given: 'Aster'},
  },
}
const session = {}
const auth = {session, claims: {sub: 'fixture', tree: 't'}}
const makeState = apiGet => ({
  apiGet,
  auth,
  dbInfo: {object_counts: {people: 1, events: 1}},
  linkedPerson: null,
  i18n: {lang: 'en', strings: {}},
  frontendConfig: {},
  permissions: {canEdit: true, canViewPrivate: true},
  settings: {},
  treeConfig: {},
  path: {page: 'home'},
})
const deferred = () => {
  let finish
  const promise = new Promise(resolve => {
    finish = resolve
  })
  return {promise, resolve: finish}
}
const settle = async () => vi.advanceTimersByTimeAsync(350)
const mount = async (tag, props) => {
  const el = document.createElement(tag)
  Object.assign(el, props)
  document.body.append(el)
  await settle()
  return el
}
beforeEach(() => {
  vi.useFakeTimers()
  vi.stubGlobal('__APIHOST__', 'http://fixture.invalid')
  const claims = btoa(
    JSON.stringify({sub: 'fixture', tree: 'fixture-tree', exp: 9999999999})
  )
  localStorage.setItem('access_token', `fixture.${claims}.fixture`)
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => {
      throw new Error('Fixture has no network')
    })
  )
})
afterEach(() => {
  document.body.replaceChildren()
  localStorage.removeItem('access_token')
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

const people = Array.from({length: 8}, (_, index) => ({
  ...result.object,
  handle: `p${index}`,
  gramps_id: `I${index}`,
  profile: {name_given: `Aster ${index}`},
}))
const homeData = url => {
  if (url === news)
    return {
      data: people.map(({handle}, index) => ({
        timestamp: 1700000000 - index * 100000,
        changes: [{obj_class: 'Person', obj_handle: handle, trans_type: 1}],
      })),
      total_count: String(people.length),
    }
  if (url.startsWith('/api/people/?handles=')) return {data: people}
  if (url.startsWith('/api/anniversaries/'))
    return {data: {today: [], birthdays: []}}
  return {data: []}
}
const memberHome = dash => dash.shadowRoot.querySelector('grampsjs-member-home')
const newsRows = dash =>
  memberHome(dash).shadowRoot.querySelectorAll('#news li')

it('loads news about people while photo visibility is pending', async () => {
  const apiGet = vi.fn(async url => homeData(url))
  const dash = await mount('grampsjs-view-dashboard', {
    active: true,
    appState: {...makeState(apiGet), photoStatus: 'pending'},
  })
  expect(newsRows(dash)).toHaveLength(6)
  expect(apiGet.mock.calls.filter(([url]) => url === news)).toHaveLength(1)
})

it('keeps expanded news and its links on an ordinary return to Home', async () => {
  const apiGet = vi.fn(async url => homeData(url))
  const dash = await mount('grampsjs-view-dashboard', {
    active: true,
    appState: makeState(apiGet),
  })
  const panel = memberHome(dash)
  panel.shadowRoot.querySelector('#more-news').click()
  await settle()
  expect(newsRows(dash)).toHaveLength(8)
  const link = newsRows(dash)[6].querySelector('a')
  dash.active = false
  await settle()
  apiGet.mockClear()

  dash.active = true
  await dash.updateComplete
  expect(memberHome(dash)).toBe(panel)
  expect(newsRows(dash)).toHaveLength(8)
  expect(newsRows(dash)[6].querySelector('a')).toBe(link)
  await settle()
  expect(apiGet).not.toHaveBeenCalled()
})

it('app-bar submit after a returned preview becomes private', async () => {
  let hidden = false
  const apiGet = vi.fn(async url =>
    url.startsWith('/api/search/?')
      ? {data: hidden ? [] : [result], total_count: hidden ? '0' : '1'}
      : {data: []}
  )
  const state = makeState(apiGet)
  const view = await mount('grampsjs-view-search', {
    active: true,
    appState: state,
  })
  const box = await mount('grampsjs-search-box', {appState: state})
  const field = box.shadowRoot.getElementById('search-input')
  field.value = 'Aster'
  field.dispatchEvent(new Event('input'))
  await settle()
  expect(box._results).toEqual([result])
  hidden = true
  window.dispatchEvent(new Event('db:changed'))
  box.shadowRoot
    .querySelector('form')
    .dispatchEvent(new Event('submit', {cancelable: true}))
  await settle()
  expect(view._data).toEqual([])
  expect(
    apiGet.mock.calls.filter(([url]) => url.startsWith('/api/search/?'))
  ).toHaveLength(2)
})

it('Enter refreshes the current search after permissions change', async () => {
  let hidden = false
  const apiGet = vi.fn(async url =>
    url.startsWith('/api/search/?')
      ? {data: hidden ? [] : [result], total_count: hidden ? '0' : '1'}
      : {data: []}
  )
  const view = await mount('grampsjs-view-search', {
    active: true,
    appState: makeState(apiGet),
  })
  const field = view.shadowRoot.getElementById('search-field')
  field.value = 'Aster'
  field.dispatchEvent(new Event('input'))
  await settle()
  expect(view._data).toEqual([result])
  hidden = true
  field.dispatchEvent(
    new KeyboardEvent('keydown', {code: 'Enter', cancelable: true})
  )
  await settle()
  expect(view._data).toEqual([])
})

it('opening Home after an administrator renamed the account off Home', async () => {
  let name = 'Aster Fixture'
  const users = vi.fn(async url => {
    if (url.includes('/api/users/-/')) return Response.json({full_name: name})
    return Response.json({})
  })
  vi.stubGlobal('fetch', users)
  const live = getInitialAppState()
  vi.spyOn(live.auth, 'getValidAccessToken').mockResolvedValue('fixture')
  const state = {
    ...makeState((url, options) =>
      url === '/api/users/-/'
        ? live.apiGet(url, options)
        : Promise.resolve({
            data: url.startsWith('/api/anniversaries/')
              ? {today: [], birthdays: []}
              : [],
          })
    ),
    auth: live.auth,
  }
  await fetchCurrentUser(state)
  name = 'Reed Fixture'
  const dash = await mount('grampsjs-view-dashboard', {
    active: true,
    appState: state,
  })
  const panel = dash.shadowRoot.querySelector('grampsjs-member-home')
  expect(panel.shadowRoot.textContent).toContain('Reed')
  const userReads = users.mock.calls.filter(([url]) =>
    url.includes('/api/users/-/')
  )
  expect(userReads).toHaveLength(2)
})

it('keeps an unsaved note and its open type form after a database change', async () => {
  let removed = false
  const apiGet = vi.fn(async url => ({
    data:
      url.startsWith('/api/notes/?') && !removed ? [structuredClone(note)] : [],
  }))
  const state = {...makeState(apiGet), path: {page: 'note', pageId: 'N1'}}
  const view = await mount('grampsjs-view-note', {
    active: true,
    grampsId: 'N1',
    appState: state,
  })
  view._activateEditMode()
  await settle()
  const child = view.shadowRoot.querySelector('grampsjs-note')
  const editor = child.shadowRoot.querySelector('grampsjs-editor')
  editor.data = {...editor.data, string: 'Unsaved fixture words'}
  child._handleEditType()
  await settle()
  const form = child.shadowRoot.querySelector('grampsjs-form-edit-type')
  expect(form.isConnected).toBe(true)
  expect(editor.data.string).toBe('Unsaved fixture words')
  removed = true
  window.dispatchEvent(new Event('db:changed'))
  await settle()
  expect(editor.isConnected).toBe(true)
  expect(editor.data.string).toBe('Unsaved fixture words')
  expect(form.isConnected).toBe(true)
})

it('reloads the record once per successful inline save', async () => {
  const fetch = vi.fn(async (url, options) =>
    options.method === 'PUT'
      ? Response.json({})
      : Response.json(url.includes('/api/notes/?') ? [note] : [])
  )
  vi.stubGlobal('fetch', fetch)
  const live = getInitialAppState()
  vi.spyOn(live.auth, 'getValidAccessToken').mockResolvedValue('fixture')
  const state = {
    ...live,
    ...makeState(live.apiGet),
    auth: live.auth,
    path: {page: 'note', pageId: 'N1'},
  }
  const view = await mount('grampsjs-view-note', {
    active: true,
    grampsId: 'N1',
    appState: state,
  })
  expect(view._data.handle).toBe('n1')
  for (const type of ['Research', 'General']) {
    fetch.mockClear()
    await view._updateObject(note, 'note', original => ({...original, type}))
    await settle()
    expect(
      fetch.mock.calls.filter(([url]) => url.includes('/api/notes/?'))
    ).toHaveLength(1)
  }
})

it('a reading break ends off Home after interrupting the second news page', async () => {
  const reader = {...auth, readingBlock: {code: 'member_break'}}
  const newest = {
    timestamp: 1700000000,
    changes: [{obj_class: 'Person', obj_handle: 'p1', trans_type: 1}],
  }
  const older = {...newest, timestamp: 1699900000}
  const apiGet = vi.fn(async url => {
    if (url === news) return {data: [newest], total_count: '2'}
    if (url.startsWith('/api/news/?page=2'))
      return reader.readingBlock
        ? {error: 'Break', errorDetail: {status: 429}}
        : {data: [older], total_count: '2'}
    if (url.startsWith('/api/people/?handles=p1'))
      return {data: [result.object]}
    if (url.startsWith('/api/anniversaries/'))
      return {data: {today: [], birthdays: []}}
    return {data: []}
  })
  const state = {...makeState(apiGet), auth: reader}
  const dash = await mount('grampsjs-view-dashboard', {
    active: true,
    appState: state,
  })
  const panel = () => dash.shadowRoot.querySelector('grampsjs-member-home')
  expect(panel()._news).toBeNull()
  dash.active = false
  await settle()
  apiGet.mockClear()
  reader.readingBlock = null
  window.dispatchEvent(
    new CustomEvent('reading:resumed', {detail: {auth: reader}})
  )
  await settle()
  expect(apiGet).not.toHaveBeenCalled()
  dash.active = true
  await settle()
  expect(panel()._news?.length).toBeGreaterThan(0)
})

it('rejects both warmed profiles once the signed-in session is invalid', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () =>
      Response.json({
        full_name: 'Previous name',
        introduction: 'Previous introduction',
      })
    )
  )
  const state = getInitialAppState()
  vi.spyOn(state.auth, 'getValidAccessToken').mockResolvedValue('fixture')
  const user = () => fetchCurrentUser(state)
  const me = () => state.getCompanionProfile()
  expect((await user()).data.full_name).toBe('Previous name')
  expect((await me()).introduction).toBe('Previous introduction')
  state.auth.invalidate()
  expect(state.auth.isSessionCurrent()).toBe(false)
  await Promise.all([
    expect(user()).resolves.toMatchObject({errorDetail: {status: 401}}),
    expect(me()).rejects.toMatchObject({name: 'AbortError'}),
  ])
})

customElements.define('page-requests-app', GrampsJs)

it('shows Home while startup metadata is pending and after a 429', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async url => {
      if (String(url).includes('/lang/')) return Response.json({})
      throw new Error('Fixture has no matching response')
    })
  )
  const metadata = deferred()
  const apiGet = vi.fn(async url =>
    url === '/api/metadata/' ? metadata.promise : homeData(url)
  )
  const previousUrl = window.location.href
  const previousState = window.history.state
  window.history.replaceState({}, '', '/')
  try {
    const app = document.createElement('page-requests-app')
    app.appState = {
      ...app.appState,
      ...makeState(apiGet),
      path: app.appState.path,
      auth: {
        ...auth,
        refreshToken: 'fixture',
        isSessionCurrent: () => true,
        bindToTab() {},
        unbindFromTab() {},
      },
      settings: {...app.appState.settings, lang: 'en'},
    }
    document.body.append(app)
    await settle()
    const dash = () =>
      app.shadowRoot
        .querySelector('grampsjs-pages')
        ?.shadowRoot.querySelector('grampsjs-view-dashboard')
    expect(app.loadingState).toBe(LOADING_STATE_READY)
    expect(apiGet.mock.calls.some(([url]) => url === '/api/metadata/')).toBe(
      true
    )
    expect(dash()?.active).toBe(true)
    const panel = memberHome(dash())
    expect(newsRows(dash())).toHaveLength(6)

    metadata.resolve({error: 'Rate limited', errorDetail: {status: 429}})
    await settle()
    expect(app.loadingState).toBe(LOADING_STATE_READY)
    expect(memberHome(dash())).toBe(panel)
    expect(newsRows(dash())).toHaveLength(6)
  } finally {
    window.history.replaceState(previousState, '', previousUrl)
  }
})
