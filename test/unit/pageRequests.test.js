import {afterEach, beforeEach, expect, it, vi} from 'vitest'
import '../../src/views/GrampsjsViewDashboard.js'
import '../../src/views/GrampsjsViewNote.js'
import '../../src/views/GrampsjsViewSearch.js'
import '../../src/views/GrampsjsViewSettingsUser.js'
import '../../src/components/GrampsjsSearchBox.js'
import {GrampsJs} from '../../src/GrampsJs.js'
import {LOADING_STATE_READY} from '../../src/routing.js'
import {getInitialAppState} from '../../src/appState.js'
import {fetchLinkedPerson} from '../../src/userPersonLink.js'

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

it('completes the first Home news read once when photo visibility settles in flight', async () => {
  const history = deferred()
  const apiGet = vi.fn(async url =>
    url === news ? history.promise : homeData(url)
  )
  const state = {...makeState(apiGet), photoStatus: 'pending'}
  const dash = await mount('grampsjs-view-dashboard', {
    active: true,
    appState: state,
  })
  dash.appState = {...state, photoStatus: 'ready'}
  await settle()
  history.resolve(homeData(news))
  await settle()

  expect(newsRows(dash)).toHaveLength(6)
  expect(apiGet.mock.calls.filter(([url]) => url === news)).toHaveLength(1)
})

it('keeps expanded news and its links when photos settle away from Home', async () => {
  const apiGet = vi.fn(async url => homeData(url))
  const state = {...makeState(apiGet), photoStatus: 'pending'}
  const dash = await mount('grampsjs-view-dashboard', {
    active: true,
    appState: state,
  })
  const panel = memberHome(dash)
  panel.shadowRoot.querySelector('#more-news').click()
  await settle()
  expect(newsRows(dash)).toHaveLength(8)
  const link = newsRows(dash)[6].querySelector('a')
  dash.active = false
  await settle()
  dash.appState = {...state, photoStatus: 'ready'}
  await settle()

  dash.active = true
  await settle()
  expect(memberHome(dash)).toBe(panel)
  expect(newsRows(dash)).toHaveLength(8)
  expect(newsRows(dash)[6].querySelector('a')).toBe(link)
  expect(apiGet.mock.calls.filter(([url]) => url === news)).toHaveLength(1)
})

it.each(['photo visibility changes', 'a relative is added away from Home'])(
  'reads new history once when %s',
  async change => {
    let added = false
    const apiGet = vi.fn(async url => {
      const original = homeData(url)
      if (!added) return original
      if (url === news) {
        return {
          data: [
            {
              timestamp: 1700100000,
              changes: [
                {obj_class: 'Person', obj_handle: 'p-new', trans_type: 1},
              ],
            },
            ...original.data,
          ],
          total_count: '9',
        }
      }
      if (url.startsWith('/api/people/?handles=')) {
        return {
          data: [
            ...original.data,
            {
              ...result.object,
              handle: 'p-new',
              gramps_id: 'I19',
              profile: {name_given: 'Tansy'},
            },
          ],
        }
      }
      return original
    })
    const state = {...makeState(apiGet), photoStatus: 'ready'}
    const dash = await mount('grampsjs-view-dashboard', {
      active: true,
      appState: state,
    })
    expect(newsRows(dash)[0].textContent).toContain('Aster 0')

    if (change === 'photo visibility changes') {
      added = true
      dash.appState = {
        ...state,
        hiddenPhotos: {handles: ['invented-photo'], checksums: [], managed: []},
      }
    } else {
      dash.active = false
      await settle()
      added = true
      window.dispatchEvent(new Event('db:changed'))
      await settle()
      expect(apiGet.mock.calls.filter(([url]) => url === news)).toHaveLength(1)
      dash.active = true
    }
    await settle()

    expect(newsRows(dash)[0].textContent).toContain('Tansy')
    expect(newsRows(dash)[0].querySelector('a').getAttribute('href')).toBe(
      '/person/I19'
    )
    expect(apiGet.mock.calls.filter(([url]) => url === news)).toHaveLength(2)
  }
)

it('refreshes Home news once on Back after an Undo away from Home', async () => {
  let undone = false
  const apiGet = vi.fn(async url =>
    undone && url === news ? {data: [], total_count: '0'} : homeData(url)
  )
  const dash = await mount('grampsjs-view-dashboard', {
    active: true,
    appState: makeState(apiGet),
  })
  expect(newsRows(dash)).toHaveLength(6)
  dash.active = false
  await settle()

  undone = true
  window.dispatchEvent(new Event('db:changed'))
  await settle()
  expect(apiGet.mock.calls.filter(([url]) => url === news)).toHaveLength(1)
  dash.active = true
  await settle()
  expect(newsRows(dash)).toHaveLength(0)
  expect(apiGet.mock.calls.filter(([url]) => url === news)).toHaveLength(2)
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

it('greets with the new account name while the startup lookup is pending', async () => {
  const pending = deferred()
  let name = 'Aster Fixture'
  let reads = 0
  const users = vi.fn(async url => {
    if (url.includes('/api/users/-/')) {
      reads += 1
      if (reads === 1) return pending.promise
      return Response.json({full_name: name})
    }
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
    linkedPerson: result.object,
  }
  const lookup = fetchLinkedPerson(state)
  await settle()
  expect(reads).toBe(1)
  name = 'Reed Fixture'
  const settings = document.createElement('grampsjs-view-settings-user')
  settings.appState = state
  await settings._fetchOwnUserDetails()
  expect(settings._userInfo.full_name).toBe(name)
  const dash = await mount('grampsjs-view-dashboard', {
    active: true,
    appState: state,
  })
  const panel = memberHome(dash)
  pending.resolve(Response.json({full_name: 'Aster Fixture'}))
  await lookup
  await settle()
  expect(panel.shadowRoot.textContent).toContain('Reed')
  expect(reads).toBe(3)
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

it('a reading break ends off Home after interrupting the expanded news request', async () => {
  const reader = {...auth, readingBlock: null}
  const newest = {
    timestamp: 1700000000,
    changes: [{obj_class: 'Person', obj_handle: 'p1', trans_type: 1}],
  }
  const older = {...newest, timestamp: 1699900000}
  const firstRows = Array(100).fill(newest)
  const expanded = '/api/news/?page=1&pagesize=1000'
  let refused = false
  const apiGet = vi.fn(async url => {
    if (url === news) return {data: firstRows, total_count: '101'}
    if (url === expanded) {
      if (!refused) {
        refused = true
        reader.readingBlock = {code: 'member_break'}
        return {error: 'Break', errorDetail: {status: 429}}
      }
      return {data: [...firstRows, older], total_count: '101'}
    }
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
  const newsRequests = () =>
    apiGet.mock.calls
      .map(([url]) => url)
      .filter(url => url.startsWith('/api/news/'))
  expect(panel()._news).toBeNull()
  expect(newsRequests()).toEqual([news, expanded])
  dash.active = false
  await settle()
  apiGet.mockClear()
  reader.readingBlock = null
  window.dispatchEvent(
    new CustomEvent('reading:resumed', {detail: {auth: reader}})
  )
  await settle()
  expect(newsRequests()).toEqual([])
  expect(panel()._news).toBeNull()
  dash.active = true
  await settle()
  expect(newsRequests()).toEqual([expanded])
  expect(panel()._news?.map(({timestamp}) => timestamp)).toEqual([
    newest.timestamp,
    older.timestamp,
  ])
})

it('opens Home for the first time with the latest tree and home person', async () => {
  const apiGet = vi.fn(async url => homeData(url))
  const state = {...makeState(apiGet), path: {page: ''}}
  const pages = await mount('grampsjs-pages', {appState: state, page: ''})
  const dashboard = () =>
    pages.shadowRoot.querySelector('grampsjs-view-dashboard')
  pages.appState = {...state, path: {page: 'help'}}
  pages.page = 'help'
  await settle()
  const dbInfo = {object_counts: {people: 8, events: 0}}
  const latest = {...pages.appState, dbInfo, photoStatus: 'ready'}
  pages.appState = latest
  pages.dbInfo = dbInfo
  pages.homePersonDetails = result.object
  pages.settings = {homePerson: result.object.gramps_id}
  window.dispatchEvent(
    new CustomEvent('photos:visibility', {detail: {hidden: null}})
  )
  await settle()
  expect(dashboard()).toBeNull()
  expect(apiGet.mock.calls.filter(([url]) => url === news)).toHaveLength(0)

  pages.appState = {...latest, path: {page: 'home'}}
  pages.page = 'home'
  await settle()
  const home = dashboard()
  expect(home.active).toBe(true)
  const person = home.shadowRoot.querySelector('grampsjs-home-person')
  expect(person.homePersonDetails).toBe(result.object)
  expect(person.homePersonGrampsId).toBe(result.object.gramps_id)
  expect(home.shadowRoot.querySelector('#statistics').data.people).toBe(8)
  expect(newsRows(home)).toHaveLength(6)
  expect(apiGet.mock.calls.filter(([url]) => url === news)).toHaveLength(1)

  pages.appState = latest
  pages.page = 'help'
  await settle()
  expect(dashboard()).toBe(home)
  expect(home.active).toBe(false)
})

customElements.define('page-requests-app', GrampsJs)

it('reads the person again and shows the restored name on return after undo', async () => {
  let name = 'Aster'
  let personReads = 0
  const fetch = vi.fn(async (url, options) => {
    const {pathname, searchParams} = new URL(url, 'http://fixture.invalid')
    if (pathname.startsWith('/lang/')) return Response.json({})
    if (pathname === '/api/metadata/')
      return Response.json({
        gramps_webapi: {version: '3.27.0'},
        database: {schema: '21.0.0', actual_schema: '21', name: 'Fixture'},
        object_counts: {people: 1, events: 0},
        search: {},
      })
    if (pathname === '/api/users/-/')
      return Response.json({person_handle: null})
    if (pathname === '/api/people/' && searchParams.get('gramps_id') === 'I1') {
      personReads += 1
      return Response.json([
        {
          ...result.object,
          primary_name: {first_name: name, surname_list: []},
          alternate_names: [],
          profile: {name_given: name, families: []},
          extended: {events: []},
          backlinks: {},
        },
      ])
    }
    if (pathname.startsWith('/api/transactions/history/42/undo')) {
      if (options.method === 'POST') {
        name = 'Reed'
        return Response.json({})
      }
      return Response.json({can_undo_without_force: true})
    }
    if (/^\/api\/transactions\/history\/42\/?$/.test(pathname))
      return Response.json({
        id: 42,
        description: 'Edit Person',
        timestamp: 1700000000,
        connection: {user: {name: 'Fixture'}},
        changes: [],
      })
    if (pathname === '/companion/api/me')
      return Response.json({verified_link: false, person_handle: null})
    if (pathname.startsWith('/companion/'))
      return Response.json({verified_link: false, required: false})
    if (pathname.startsWith('/api/trees/-/config')) return Response.json({})
    return Response.json([])
  })
  vi.stubGlobal('fetch', fetch)
  const claims = btoa(
    JSON.stringify({
      sub: 'fixture',
      tree: 'fixture-tree',
      exp: 9999999999,
      permissions: ['ViewPrivate', 'EditOwnUser', 'EditObject'],
    })
  )
  const sessionKey = 'grampsjs_auth_session'
  localStorage.setItem(
    sessionKey,
    JSON.stringify({
      id: 'fixture',
      accessToken: `fixture.${claims}.fixture`,
      refreshToken: 'fixture-refresh',
    })
  )
  const previousUrl = window.location.href
  const previousState = window.history.state
  window.history.replaceState({}, '', '/person/I1')
  const app = document.createElement('page-requests-app')
  app.appState = {
    ...app.appState,
    frontendConfig: {},
    settings: {...app.appState.settings, lang: 'en'},
  }
  try {
    document.body.append(app)
    await settle()
    const pages = app.shadowRoot.querySelector('grampsjs-pages').shadowRoot
    const person = pages.querySelector('grampsjs-view-person')
    const shownName = () =>
      person.shadowRoot
        .querySelector('grampsjs-person')
        ?.shadowRoot.querySelector('h2:not(#headline)')?.textContent
    expect(shownName()).toContain('Aster')
    expect(personReads).toBe(1)

    app.dispatchEvent(new CustomEvent('nav', {detail: {path: 'revision/42'}}))
    await settle()
    expect(person.active).toBe(false)
    const revision = pages.querySelector('grampsjs-view-revision')
    expect(revision.active).toBe(true)
    await revision._handleUndoClick()
    expect(revision._undoDialogOpen).toBe(true)
    await revision._handleUndoConfirm()
    await settle()
    expect(window.location.pathname).toBe('/revisions')
    expect(personReads).toBe(1)
    const historyReads = fetch.mock.calls
      .map(([url]) => new URL(url, 'http://fixture.invalid'))
      .filter(
        ({pathname, searchParams}) =>
          pathname === '/api/transactions/history/42' ||
          (pathname === '/api/transactions/history/' &&
            searchParams.get('pagesize') === '20' &&
            !searchParams.has('after_id'))
      )
      .map(({pathname}) => pathname)
    expect(historyReads).toEqual([
      '/api/transactions/history/42',
      '/api/transactions/history/',
    ])

    window.history.replaceState({}, '', '/person/I1')
    window.dispatchEvent(new PopStateEvent('popstate'))
    await settle()
    expect(personReads).toBe(2)
    expect(shownName()).toContain('Reed')
  } finally {
    app.remove()
    localStorage.removeItem(sessionKey)
    window.history.replaceState(previousState, '', previousUrl)
  }
})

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
