import {afterEach, expect, it, vi} from 'vitest'
import english from '../../lang/en.json'
import {GrampsJs} from '../../src/GrampsJs.js'
import {LOADING_STATE_READY} from '../../src/routing.js'
import {apiResponse, fixture, issue} from '../browser/open-questions.mjs'
import {
  FAMILIES_URL,
  MEDIA_URL,
  PEOPLE_URL,
  STORIES_URL,
  TAGS_URL,
} from '../../src/personalHome.js'

vi.mock('tippy.js', () => ({default: () => ({setContent() {}})}))

class StartupTestApp extends GrampsJs {}
customElements.define('grampsjs-startup-test', StartupTestApp)

afterEach(() => {
  document.body.replaceChildren()
  localStorage.clear()
  window.history.replaceState(null, '', '/')
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

function startAt(
  path,
  fetch = vi.fn(async () => new Response('{}')),
  permissions = ['ViewPrivate']
) {
  window.history.replaceState(null, '', path)
  const claims = {sub: 'reader', tree: 'fixture', permissions}
  localStorage.setItem(
    'grampsjs_auth_session',
    JSON.stringify({
      id: 'fixture',
      accessToken: `fixture.${btoa(JSON.stringify(claims))}.fixture`,
      refreshToken: 'fixture',
    })
  )
  const app = document.createElement('grampsjs-startup-test')
  const apiGet = vi.fn(async () => ({data: [], total_count: '0'}))
  vi.stubGlobal('fetch', fetch)
  vi.spyOn(
    customElements.get('grampsjs-map').prototype,
    '_createMap'
  ).mockImplementation(() => {})
  Object.assign(app.appState, {
    apiGet,
    dbInfo: {object_counts: {people: 1}},
    frontendConfig: {},
    linkedPerson: {handle: 'linked', gramps_id: 'I1'},
    settings: {lang: 'en', homePerson: 'I2'},
  })
  vi.spyOn(app, '_loadFrontendStrings').mockResolvedValue()
  vi.spyOn(app, '_shouldLoadStrings').mockReturnValue(false)
  vi.spyOn(app, '_setHomePersonFromLink').mockImplementation(() => {})
  const loadMetadata = vi
    .spyOn(app, '_loadDbInfo')
    .mockImplementation(() => app.appState.path.page)
  const renderedPages = []
  vi.spyOn(app, 'renderContent').mockImplementation(() => {
    renderedPages.push(app.appState.path.page)
    return GrampsJs.prototype.renderContent.call(app)
  })
  document.body.append(app)
  return {app, apiGet, renderedPages, loadMetadata}
}

it.each(['/map', '/people', '/sources', '/open-questions'])(
  'opens %s before the signed-in shell renders or starts Home reads',
  async path => {
    const {app, apiGet, renderedPages, loadMetadata} = startAt(path)
    await app.updateComplete
    const pages = app.renderRoot.querySelector('grampsjs-pages')
    await pages.updateComplete
    app._loadHomePersonInfo()
    const homeReads = apiGet.mock.calls
      .map(([url]) => url)
      .filter(
        url =>
          url.startsWith('/api/news/') ||
          url.startsWith('/api/anniversaries/home/') ||
          url.includes('keys=handle,attribute_list,change') ||
          url.includes('gramps_id=I2') ||
          [PEOPLE_URL, FAMILIES_URL, TAGS_URL, MEDIA_URL, STORIES_URL].includes(
            url
          )
      )
    expect(homeReads).toEqual([])
    expect(pages.renderRoot.querySelector('grampsjs-view-dashboard')).toBeNull()
    expect(renderedPages[0]).toBe(path.slice(1))
    expect(loadMetadata).toHaveReturnedWith(path.slice(1))
  }
)

it('sends a Guest opening a shared question to Home before the first render', async () => {
  const fetch = vi.fn(async () => new Response('{}'))
  const {app, renderedPages, loadMetadata} = startAt(
    '/open-questions/orchard',
    fetch,
    ['EditOwnUser']
  )
  await app.updateComplete
  const pages = app.renderRoot.querySelector('grampsjs-pages')
  await pages.updateComplete
  const questions = pages.renderRoot.querySelector(
    'grampsjs-view-open-questions'
  )
  await questions.updateComplete
  expect(window.location.pathname).toBe('/')
  expect(renderedPages[0]).toBe('home')
  expect(loadMetadata).toHaveReturnedWith('home')
  expect(questions.active).toBe(false)
  expect(fetch.mock.calls.some(([url]) => url.includes('/questions'))).toBe(
    false
  )
})

it.each([
  ['member-linked', '/bookmarks', 0],
  ['member-unlinked', '/open-questions', 1],
  ['admin', '/open-questions/orchard', 3],
  ['guest', '/open-questions/orchard', 0],
])(
  'answers the actual app startup for the %s browser fixture',
  async (name, path, reads) => {
    window.history.replaceState(null, '', path)
    const state = fixture(name, () => window.location.pathname)
    const token = issue(state.sub)
    localStorage.setItem(
      'grampsjs_auth_session',
      JSON.stringify({id: 'fixture', accessToken: token, refreshToken: token})
    )
    localStorage.setItem('grampsjs_settings', JSON.stringify({lang: 'en'}))
    localStorage.setItem(
      'grampsjs:identity:["invented-tree","unlinked"]',
      'seen'
    )
    const fetch = vi.fn(async (address, options = {}) => {
      const url = new URL(address, window.location.origin)
      if (url.pathname === '/lang/en.json') return Response.json(english)
      const {status, data} = apiResponse(
        state,
        url,
        options.method ?? 'GET',
        new Headers(options.headers).get('Authorization'),
        options.body ? JSON.parse(options.body) : undefined
      )
      return Response.json(data, {
        status,
        headers: {'X-Total-Count': String(data.length ?? 1)},
      })
    })
    vi.stubGlobal('fetch', fetch)
    const tooltip = customElements.get('grampsjs-tooltip').prototype
    // The shell's tooltips need DOM positioning that happy-dom does not provide.
    vi.spyOn(tooltip, '_initTippy').mockImplementation(() => {})
    vi.spyOn(tooltip, 'updated').mockImplementation(() => {})
    const app = document.createElement('grampsjs-startup-test')
    app.appState = {...app.appState, frontendConfig: {}}
    document.body.append(app)
    await vi.waitFor(() => {
      expect(app.appState.identity).toBeTruthy()
      expect(app.appState.linkedPerson?.handle ?? null).toBe(
        state.account.handle
      )
      expect(state.calls).toHaveLength(reads)
      if (name !== 'guest') expect(app.appState.photoStatus).toBe('ready')
      if (name === 'admin') {
        expect(fetch).toHaveBeenCalledWith(
          expect.stringContaining('/api/transactions/history/'),
          expect.anything()
        )
      }
    })
    expect(state.unexpected).toEqual([])
  }
)

it('renders Home and starts its news while metadata is still pending', async () => {
  const {app, apiGet} = startAt('/')
  expect(app.loadingState).toBe(LOADING_STATE_READY)
  await vi.waitFor(() =>
    expect(apiGet).toHaveBeenCalledWith(
      expect.stringMatching(/^\/api\/news\//),
      expect.anything()
    )
  )
  expect(app._metadataConfirmed).toBe(false)
})

it.each([
  ['/oidc/callback?code=fixture', '/api/oidc/callback/'],
  ['/oidc/complete#code=fixture', '/api/oidc/tokens/'],
])('does not open Home during the exchange at %s', async (path, endpoint) => {
  const fetch = vi.fn(() => new Promise(() => {}))
  const {app, loadMetadata} = startAt(path, fetch)
  await app.updateComplete
  expect(fetch).toHaveBeenCalledWith(
    expect.stringContaining(endpoint),
    expect.anything()
  )
  expect(loadMetadata).not.toHaveBeenCalled()
  expect(app.renderRoot.querySelector('grampsjs-pages')).toBeNull()
})

it('loads the configured home person when entering Home after startup', async () => {
  const {app, apiGet} = startAt('/sources')
  await app.updateComplete
  app._metadataConfirmed = true
  app._loadHomePersonInfo()
  expect(apiGet.mock.calls.some(([url]) => url.includes('gramps_id=I2'))).toBe(
    false
  )
  app._handleNav({detail: {path: 'home'}})
  await vi.waitFor(() =>
    expect(apiGet).toHaveBeenCalledWith(
      '/api/people/?gramps_id=I2&profile=self&extend=media_list'
    )
  )
})

it.each([{handle: 'elm', gramps_id: 'I7'}, null])(
  'opens a direct person URL while the account link is pending, then keeps the same read (%j)',
  async linkedPerson => {
    const {app, apiGet} = startAt('/person/I7')
    const read = Promise.withResolvers()
    const profileReads = () =>
      apiGet.mock.calls.filter(([url]) =>
        url.startsWith('/api/people/?gramps_id=I7&')
      )
    apiGet.mockImplementation(url =>
      url.startsWith('/api/people/?gramps_id=I7&')
        ? read.promise
        : Promise.resolve({data: [], total_count: '0'})
    )
    app._updateAppState({linkedPerson: undefined})
    await vi.waitFor(() => expect(profileReads()).toHaveLength(1))
    expect(app.loadingState).toBe(LOADING_STATE_READY)

    app._updateAppState({linkedPerson})
    await app.updateComplete
    const pages = app.renderRoot.querySelector('grampsjs-pages')
    await pages.updateComplete
    const view = pages.renderRoot.querySelector('grampsjs-view-person')
    await view.updateComplete
    expect(profileReads()).toHaveLength(1)
    expect(view.loading).toBe(true)

    read.resolve({
      data: [
        {
          handle: 'elm',
          gramps_id: 'I7',
          primary_name: {first_name: 'Elm', surname_list: []},
          profile: {name_given: 'Elm', name_surname: 'Birch'},
          alternate_names: [],
          extended: {},
          backlinks: {},
        },
      ],
    })
    await vi.waitFor(() => expect(document.title).toContain('Elm Birch'))
    expect(profileReads()).toHaveLength(1)
  }
)

it.each([
  ['person', 'I9'],
  ['family', 'F9'],
])(
  'clears a private %s title when the signed-in reader loses access',
  async (page, id) => {
    const {app, apiGet} = startAt(`/${page}/${id}`)
    const name = 'Orin Vela'
    const parent = {
      handle: 'orin',
      gramps_id: 'I9',
      name_given: 'Orin',
      name_surname: 'Vela',
    }
    let allowed = true
    apiGet.mockImplementation(async url => {
      if (!url.includes(`gramps_id=${id}`)) return {data: [], total_count: '0'}
      if (!allowed) return {error: 'Not Found', errorDetail: {status: 404}}
      return {
        data: [
          {
            handle: 'private-fixture',
            gramps_id: id,
            private: true,
            profile: page === 'person' ? parent : {father: parent},
            child_ref_list: [],
            primary_name: {first_name: 'Orin', surname_list: []},
            alternate_names: [],
            extended: {},
            backlinks: {},
          },
        ],
      }
    })
    app._updateAppState({
      companionFeatures: {picture: true},
      permissions: {canViewPrivate: true, canEdit: true},
      addNotification: vi.fn(),
    })
    const title = () =>
      app.renderRoot
        .querySelector('grampsjs-app-bar')
        ?.renderRoot.querySelector('[aria-current]')
        ?.textContent.trim()
    await vi.waitFor(() => {
      expect(title()).toContain(name)
      expect(document.title).toContain(name)
    })
    allowed = false
    app._updateAppState({permissions: {canEdit: false, canViewPrivate: false}})
    await vi.waitFor(() => {
      expect(title()).toBe(id)
      expect(document.title).not.toContain(name)
    })
  }
)

it.each(['changed link', 'signed out'])(
  'keeps a private title off a reopened person page after the reader %s',
  async transition => {
    const {app, apiGet} = startAt('/person/I9')
    const person = {
      handle: 'orin',
      gramps_id: 'I9',
      private: true,
      primary_name: {first_name: 'Orin', surname_list: []},
      profile: {name_given: 'Orin', name_surname: 'Vela'},
      alternate_names: [],
      extended: {},
      backlinks: {},
    }
    const read = Promise.withResolvers()
    let authorized = true
    apiGet.mockImplementation(url => {
      if (!url.includes('gramps_id=I9')) return Promise.resolve({data: []})
      return authorized ? Promise.resolve({data: [person]}) : read.promise
    })
    const toolbar = () =>
      app.renderRoot
        .querySelector('grampsjs-app-bar')
        ?.renderRoot.querySelector('[aria-current]')
        ?.textContent.trim()
    await vi.waitFor(() => expect(toolbar()).toBe('Orin Vela'))

    authorized = false
    if (transition === 'signed out') {
      vi.stubGlobal('grampsjsConfig', {})
      app._handleLogout()
      await vi.waitFor(() => {
        expect(app.renderRoot.querySelector('grampsjs-app-bar')).toBeNull()
        expect(document.title).not.toContain('Orin Vela')
      })
      const claims = {sub: 'other-reader', tree: 'fixture', permissions: []}
      localStorage.setItem(
        'grampsjs_auth_session',
        JSON.stringify({
          id: 'other-fixture',
          accessToken: `fixture.${btoa(JSON.stringify(claims))}.fixture`,
          refreshToken: 'fixture',
        })
      )
      app.appState.auth.unpinTree()
      app.loadingState = LOADING_STATE_READY
      app._updateAppState({
        linkedPerson: null,
        permissions: {canViewPrivate: false},
      })
    } else {
      app._handleNav({detail: {path: 'people'}})
      await vi.waitFor(() => expect(document.title).not.toContain('Orin Vela'))
      app._updateAppState({linkedPerson: {handle: 'reed', gramps_id: 'I8'}})
      await app.updateComplete
      const pages = app.renderRoot.querySelector('grampsjs-pages')
      await pages.updateComplete
      await pages.renderRoot.querySelector('grampsjs-view-person')
        .updateComplete
      app._handleNav({detail: {path: 'person/I9'}})
    }
    try {
      await vi.waitFor(() =>
        expect(
          apiGet.mock.calls.filter(([url]) => url.includes('gramps_id=I9'))
        ).toHaveLength(2)
      )
      expect(document.title).not.toContain('Orin Vela')
      await vi.waitFor(() => expect(toolbar()).toBe('I9'))
    } finally {
      read.resolve({error: 'Not Found', errorDetail: {status: 404}})
    }
  }
)

it('retries a failed account link lookup before requesting the default family list', async () => {
  const {app, apiGet} = startAt('/people')
  const person = {handle: 'finch', gramps_id: 'I3'}
  let refused = true
  apiGet.mockImplementation(async url => {
    if (url === '/api/users/-/')
      return refused
        ? {error: 'Temporarily unavailable', errorDetail: {status: 503}}
        : {data: {person_handle: person.handle}}
    if (url.startsWith(`/api/people/?handles=${person.handle}`))
      return {data: [person], total_count: '1'}
    return {data: [], total_count: '0'}
  })
  app._updateAppState({
    linkedPerson: undefined,
    dbInfo: {gramps_webapi: {version: '3.27.0'}},
  })
  await app._loadLinkedPerson()
  await app.updateComplete
  const pages = app.renderRoot.querySelector('grampsjs-pages')
  await pages.updateComplete
  const people = pages.renderRoot.querySelector('grampsjs-view-people')
  await people.updateComplete
  const control = people.renderRoot.querySelector('grampsjs-own-family-scope')
  await control.updateComplete

  const lists = () =>
    apiGet.mock.calls
      .map(([url]) => new URL(url, 'https://fixture.invalid').searchParams)
      .filter(params => params.has('locale') && params.has('page'))
  expect(lists()).toHaveLength(0)
  expect(control.renderRoot.querySelector('[role="alert"]').textContent).toBe(
    'Could not load your family.'
  )

  refused = false
  control.renderRoot.querySelector('md-text-button').click()
  await vi.waitFor(() => expect(lists()).toHaveLength(1))
  expect(JSON.parse(lists()[0].get('rules')).rules).toEqual([
    {name: 'IsOwnFamilyOf', values: [person.gramps_id]},
  ])
})

it('loads the selected family when startup metadata is temporarily rate limited', async () => {
  const {app, apiGet} = startAt('/people')
  const person = {handle: 'rook', gramps_id: 'I7'}
  apiGet.mockImplementation(async url => {
    if (url === '/api/metadata/')
      return {error: 'Rate limited', errorDetail: {status: 429}}
    if (url === '/api/users/-/') return {data: {person_handle: person.handle}}
    if (url.startsWith(`/api/people/?handles=${person.handle}`))
      return {data: [person], total_count: '1'}
    return {data: [], total_count: '0'}
  })
  app._updateAppState({linkedPerson: undefined, dbInfo: {}})
  GrampsJs.prototype._loadDbInfo.call(app)

  await vi.waitFor(() => expect(app.appState.linkedPerson).toEqual(person))
  await vi.waitFor(() =>
    expect(apiGet).toHaveBeenCalledWith(
      expect.stringContaining(encodeURIComponent('IsOwnFamilyOf'))
    )
  )
})

it('keeps the signed-in pages mounted when save-triggered metadata is offline', async () => {
  const {app, apiGet} = startAt('/people')
  await app.updateComplete
  const pages = app.shadowRoot.querySelector('grampsjs-pages')
  expect(pages).toBeTruthy()
  apiGet.mockResolvedValue({error: 'Network error'})
  GrampsJs.prototype._loadDbInfo.call(app, false)
  await Promise.resolve()
  await app.updateComplete
  expect(app.loadingState).toBe(LOADING_STATE_READY)
  expect(app.shadowRoot.querySelector('grampsjs-pages')).toBe(pages)
})
