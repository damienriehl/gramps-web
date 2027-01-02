import {afterEach, expect, test, vi} from 'vitest'

import '../../src/views/GrampsjsViewPerson.js'
import {listReader} from '../../src/paging.js'
import {
  appState,
  item,
  mount,
  reply,
  stubCompanion,
} from './companionFixtures.js'

const person = {
  handle: 'P1',
  gramps_id: 'I1',
  gender: 2,
  profile: {
    name_given: 'Aster',
    name_surname: 'Finch',
    birth: {date: '1909'},
    families: [
      {
        handle: 'F1',
        gramps_id: 'F0001',
        mother: {handle: 'P1'},
        marriage: {date: '1940'},
      },
    ],
  },
  primary_name: {first_name: 'Aster', surname_list: []},
  alternate_names: [],
  extended: {},
  backlinks: {},
  family_list: ['F1'],
}
const personState = canEdit => ({
  ...appState,
  companionFeatures: {placement: true},
  settings: {},
  permissions: {canEdit, canViewPrivate: true},
  path: {page: 'person', pageId: 'I1'},
  apiGet: vi.fn(async () => ({data: [person]})),
})

afterEach(() => {
  document.body.replaceChildren()
  vi.unstubAllGlobals()
})

async function openPerson(canEdit = false, state = personState(canEdit)) {
  const view = mount('grampsjs-view-person', {
    active: true,
    grampsId: 'I1',
    appState: state,
  })
  await vi.waitFor(() =>
    expect(
      view.shadowRoot
        .querySelector('grampsjs-person')
        ?.shadowRoot.querySelector('h2')
    ).toBeTruthy()
  )
  return {
    view,
    root: view.shadowRoot.querySelector('grampsjs-person').shadowRoot,
  }
}

test.each([false, true])(
  'shows the suggest form only without EditObject (%s)',
  async canEdit => {
    stubCompanion(vi.fn(() => reply({items: []})))
    const {view, root} = await openPerson(canEdit)
    expect(!!root.querySelector('grampsjs-companion-suggest')).toBe(!canEdit)
    expect(!!view.shadowRoot.querySelector('md-fab')).toBe(canEdit)
  }
)

test.each([
  ['pending', {handle: 'reader'}],
  ['pending', null],
  ['loaded', {handle: 'reader'}],
  ['loaded', null],
])(
  'keeps a %s timeline when the first link settles to %j',
  async (status, linkedPerson) => {
    stubCompanion(() => reply({items: []}))
    const timeline = Promise.withResolvers()
    const state = {
      ...personState(false),
      companionFeatures: undefined,
      apiGet: vi.fn(url =>
        url.includes('/timeline')
          ? timeline.promise
          : Promise.resolve({data: [person]})
      ),
    }
    const {view} = await openPerson(false, state)
    const profile = view.renderRoot.querySelector('grampsjs-person')
    profile.dispatchEvent(
      new Event('person:timeline-needed', {bubbles: true, composed: true})
    )
    expect(view._timelineLoading).toBe(true)

    const birth = {handle: 'synthetic-birth', type: 'Birth'}
    if (status === 'loaded') {
      timeline.resolve({data: [birth]})
      await vi.waitFor(() => expect(profile.timelineData).toEqual([birth]))
    }
    view.appState = {...state, linkedPerson}
    await view.updateComplete
    timeline.resolve({data: [birth]})
    await vi.waitFor(() => expect(profile.timelineData).toEqual([birth]))
    expect(view._timelineLoading).toBe(false)
    expect(
      state.apiGet.mock.calls.filter(([url]) => url.includes('/timeline'))
    ).toHaveLength(1)
    expect(profileReads(state.apiGet)).toHaveLength(1)
  }
)

test('renders a loaded person even when the response has no birth date', async () => {
  stubCompanion(vi.fn(() => reply({items: []})))
  const profile = {...person.profile, birth: undefined}
  const state = {
    ...personState(false),
    apiGet: vi.fn(async () => ({data: [{...person, profile}]})),
  }
  const {root, view} = await openPerson(false, state)
  expect(view.loading).toBe(false)
  expect(root.querySelector('h2').textContent).toContain('Aster')
  expect(root.querySelector('span.event')).toBeNull()
})

const profileReads = apiGet =>
  apiGet.mock.calls.filter(
    ([url]) =>
      url.startsWith('/api/people/?gramps_id=I1&') &&
      url.includes('profile=all') &&
      url.includes('extend=all')
  )

test.each([{handle: 'P1'}, null])(
  'keeps the first person read in flight when the link lookup returns %j',
  async linkedPerson => {
    const profile = Promise.withResolvers()
    const apiGet = vi.fn(() => profile.promise)
    const state = {...personState(false), apiGet}
    const list = vi.fn(() => reply({items: []}))
    stubCompanion(url =>
      url.endsWith('/people/P1/items') ? list() : reply({})
    )
    const view = mount('grampsjs-view-person', {
      active: true,
      grampsId: 'I1',
      appState: state,
    })
    await view.updateComplete
    expect(profileReads(apiGet)).toHaveLength(1)
    view.appState = {...state, linkedPerson}
    await view.updateComplete
    expect(view.loading).toBe(true)
    expect(profileReads(apiGet)).toHaveLength(1)
    profile.resolve({data: [person]})
    await vi.waitFor(() => {
      expect(view._data).toBe(person)
      expect(view.loading).toBe(false)
      expect(list).toHaveBeenCalledOnce()
    })
  }
)

test('uses the new link for kin and relationships on the existing profile', async () => {
  const waiting = item({
    kind: 'death',
    state: 'applied',
    awaiting_confirmation: true,
    actions: ['agree'],
  })
  const confirmations = vi.fn(() => reply({person_confirmed: true}))
  stubCompanion(url =>
    url.endsWith('/me/confirmations')
      ? confirmations()
      : reply({items: [waiting]})
  )
  const reader = {handle: 'KIN', name_given: 'Reed'}
  const parent = {handle: 'ELM', name_given: 'Elm'}
  const parents = {handle: 'PARENTS', mother: parent, children: [person]}
  const otherFamily = {handle: 'HALF', mother: parent, children: [reader]}
  const timeline = Promise.withResolvers()
  const siblings = Promise.withResolvers()
  const readSiblings = vi.fn(() => siblings.promise)
  const profile = {
    ...person,
    profile: {...person.profile, primary_parent_family: parents},
    extended: {families: [{father_handle: 'KIN', mother_handle: 'P1'}]},
  }
  const apiGet = vi.fn(async url => {
    if (url.startsWith('/api/people/?gramps_id=')) return {data: [profile]}
    if (url.startsWith('/api/people/ELM?')) return readSiblings()
    if (url.startsWith('/api/people/P1/timeline')) return timeline.promise
    if (url.startsWith('/api/relations/KIN/P1?'))
      return {data: {relationship_string: 'partner'}}
    return {data: []}
  })
  const state = {
    ...personState(false),
    apiGet,
    companionFeatures: {picture: true, siblings: true},
  }
  const {view, root} = await openPerson(false, state)
  view.dispatchEvent(new Event('person:timeline-needed'))
  expect(view._timelineLoading).toBe(true)
  expect(readSiblings).toHaveBeenCalledOnce()
  view.homePersonDetails = reader
  view.appState = {
    ...state,
    linkedPerson: reader,
    identity: {verified_link: true},
  }
  await view.updateComplete
  timeline.resolve({data: []})
  siblings.resolve({data: {profile: {families: [otherFamily]}}})
  await vi.waitFor(() => {
    expect(root.textContent).toContain('Relationship to you')
    expect(root.querySelector('grampsjs-person-relationship').person1).toBe(
      reader.handle
    )
    expect(view._kinConfirmation).toBe(true)
    expect(view._halfSiblingFamilies).toEqual([otherFamily])
    expect(confirmations).toHaveBeenCalledOnce()
  })
  expect(profileReads(apiGet)).toHaveLength(1)
  expect(readSiblings).toHaveBeenCalledOnce()
  expect(view._timelineLoading).toBe(false)
})

test.each([
  'account',
  'session',
  'tree',
  'link',
  'unlink',
  'new link',
  'token permission',
])('discards a pending person read when the %s changes', async change => {
  const first = Promise.withResolvers()
  const next = Promise.withResolvers()
  const apiGet = vi
    .fn()
    .mockReturnValueOnce(first.promise)
    .mockReturnValue(next.promise)
  const auth = {
    ...appState.auth,
    session: {},
    claims: {
      sub: 'aster-account',
      tree: 'finch-tree',
      permissions: ['ViewPrivate'],
    },
  }
  const state = {
    ...personState(false),
    apiGet,
    auth,
    linkedPerson: change === 'new link' ? null : {handle: 'P1'},
  }
  stubCompanion(() => reply({items: []}))
  const view = mount('grampsjs-view-person', {
    active: true,
    grampsId: 'I1',
    appState: state,
  })
  await view.updateComplete
  const updates = {
    account: () => (auth.claims.sub = 'reed-account'),
    session: () => (auth.session = {}),
    tree: () => (auth.claims.tree = 'reed-tree'),
    link: () => (state.linkedPerson = {handle: 'P2'}),
    unlink: () => (state.linkedPerson = null),
    'new link': () => (state.linkedPerson = {handle: 'P2'}),
    'token permission': () => (auth.claims.permissions = []),
  }
  updates[change]()
  view.appState = {...state}
  await view.updateComplete
  first.resolve({data: [person]})
  await view.updateComplete
  expect(view._data.handle).toBeUndefined()
  expect(view.loading).toBe(true)
  expect(profileReads(apiGet)).toHaveLength(2)
  const refreshed = {...person, handle: 'refreshed-person'}
  next.resolve({data: [refreshed]})
  await vi.waitFor(() => expect(view._data).toBe(refreshed))
})

test('clears a private person, title, editor and pending timeline when access changes', async () => {
  stubCompanion(() => reply({items: []}))
  const timeline = Promise.withResolvers()
  const reread = Promise.withResolvers()
  const apiGet = vi.fn(url =>
    url.includes('/timeline')
      ? timeline.promise
      : Promise.resolve({data: [person]})
  )
  const view = mount('grampsjs-view-person', {
    active: true,
    grampsId: 'I1',
    appState: {
      ...personState(true),
      companionFeatures: {picture: true},
      apiGet,
    },
  })
  const titles = []
  view.addEventListener('page-title:changed', event =>
    titles.push(event.detail.title)
  )
  await vi.waitFor(() => expect(titles.at(-1)).toBe('Aster Finch'))
  const original = view.renderRoot.querySelector('grampsjs-person')
  view.dispatchEvent(new Event('person:timeline-needed'))
  view._activateEditMode()
  await view.updateComplete
  expect(view.edit).toBe(true)
  expect(view._timelineLoading).toBe(true)

  apiGet.mockReturnValueOnce(reread.promise)
  view.appState = {
    ...view.appState,
    permissions: {canViewPrivate: false, canEdit: false},
  }
  await view.updateComplete
  expect(original.isConnected).toBe(false)
  expect(titles.at(-1)).toBe('')
  expect(view.edit).toBe(false)
  expect(view._timelineLoading).toBe(false)
  expect(profileReads(apiGet)).toHaveLength(2)

  timeline.resolve({data: [{handle: 'private-birth', type: 'Birth'}]})
  reread.resolve({data: []})
  await vi.waitFor(() =>
    expect(view.renderRoot.textContent).toContain("This page isn't available.")
  )
  expect(view._timelineData).toEqual([])
  expect(view.renderRoot.querySelector('grampsjs-person')).toBeNull()
  expect(titles.at(-1)).toBe('')
})

test('clears a verified profile and rejects its late timeline if the link is revoked before its handle arrives', async () => {
  stubCompanion(() => reply({items: []}))
  const timeline = Promise.withResolvers()
  const apiGet = vi.fn(url =>
    url.includes('/timeline')
      ? timeline.promise
      : Promise.resolve({data: [person]})
  )
  const {view} = await openPerson(false, {
    ...personState(false),
    identity: {verified_link: true},
    linkedPerson: undefined,
    apiGet,
  })
  const profile = view.renderRoot.querySelector('grampsjs-person')
  view.dispatchEvent(new Event('person:timeline-needed'))
  const signal = apiGet.mock.lastCall[1].signal
  apiGet.mockResolvedValueOnce({data: []})
  view.appState = {...view.appState, identity: {verified_link: false}}
  await view.updateComplete
  expect(signal.aborted).toBe(true)
  expect(profile.isConnected).toBe(false)
  timeline.resolve({data: [{handle: 'private-birth', type: 'Birth'}]})
  await vi.waitFor(() =>
    expect(view.renderRoot.textContent).toContain("This page isn't available.")
  )
  expect(view._timelineData).toEqual([])
})

test('stops at two person reads when a verified link settles without a visible person', async () => {
  stubCompanion(() => reply({items: []}))
  const state = {...personState(false), identity: {verified_link: true}}
  const {view} = await openPerson(false, state)
  expect(profileReads(state.apiGet)).toHaveLength(1)

  view.appState = {...state, linkedPerson: null}
  await vi.waitFor(() => {
    expect(profileReads(state.apiGet)).toHaveLength(2)
    expect(view.loading).toBe(false)
    expect(view._data).toBe(person)
  })

  // Publishing the same missing link, then confirming its revocation, both
  // leave the view with the grant that its second read already used.
  view.appState = {...view.appState, identity: {...state.identity}}
  await view.updateComplete
  expect(profileReads(state.apiGet)).toHaveLength(2)
  view.appState = {...view.appState, identity: {verified_link: false}}
  await view.updateComplete
  expect(profileReads(state.apiGet)).toHaveLength(2)
})

test('shows an unavailable page when an open member profile is refused on refresh', async () => {
  stubCompanion(() => reply({items: []}))
  const {view} = await openPerson()
  view.appState.apiGet.mockResolvedValue({
    error: 'Forbidden',
    errorDetail: {status: 403},
  })
  window.dispatchEvent(
    new CustomEvent('db:changed', {
      detail: {companionSlotSaved: true, afterNavigation: true},
    })
  )
  await vi.waitFor(() => expect(view._data).toEqual({}))
  expect(view.renderRoot.textContent).toContain("This page isn't available.")
})

test('keeps the mounted person when a refresh fails with a server error', async () => {
  stubCompanion(() => reply({items: []}))
  const {view} = await openPerson()
  const profile = view.renderRoot.querySelector('grampsjs-person')
  view.appState.apiGet.mockResolvedValueOnce({
    error: 'Internal Server Error',
    errorDetail: {status: 500},
  })
  window.dispatchEvent(
    new CustomEvent('db:changed', {
      detail: {companionSlotSaved: true, afterNavigation: true},
    })
  )
  await vi.waitFor(() =>
    expect(
      view.renderRoot.querySelector('md-text-button')?.textContent.trim()
    ).toBe('Try again')
  )
  expect(view.renderRoot.querySelector('grampsjs-person')).toBe(profile)
})

test('closes a private profile editor when the refreshed result omits the record', async () => {
  stubCompanion(() => reply({items: []}))
  const {view} = await openPerson(true)
  view._activateEditMode()
  await view.updateComplete
  expect(view.edit).toBe(true)
  view.appState.apiGet.mockResolvedValue({data: []})
  view.appState = {...view.appState, i18n: {...view.appState.i18n, lang: 'de'}}
  await vi.waitFor(() =>
    expect(view.renderRoot.textContent).toContain("This page isn't available.")
  )
  expect(view.edit).toBe(false)
})

test('removes the old timeline when the server refuses a refresh without changing the profile', async () => {
  stubCompanion(() => reply({items: []}))
  const getTimeline = vi
    .fn()
    .mockResolvedValueOnce({data: [{handle: 'private-birth', type: 'Birth'}]})
    .mockResolvedValueOnce({error: 'Forbidden', errorDetail: {status: 403}})
  const apiGet = vi.fn(url =>
    url.includes('/timeline')
      ? getTimeline()
      : Promise.resolve({data: [person]})
  )
  const {view} = await openPerson(false, {...personState(false), apiGet})
  view.dispatchEvent(new Event('person:timeline-needed'))
  await vi.waitFor(() => expect(view._timelineData).toHaveLength(1))
  window.dispatchEvent(
    new CustomEvent('db:changed', {
      detail: {companionSlotSaved: true},
    })
  )
  await vi.waitFor(() => {
    expect(getTimeline).toHaveBeenCalledTimes(2)
    expect(view._timelineLoading).toBe(false)
  })
  expect(view._timelineData).toEqual([])
  expect(view.renderRoot.querySelector('grampsjs-person').timelineData).toEqual(
    []
  )
})

test('reads timeline pages again instead of reusing a private page after access changes', async () => {
  stubCompanion(() => reply({items: []}))
  const auth = {...appState.auth, session: {}}
  const privateBirth = {handle: 'private-birth', type: 'Birth'}
  const publicDeath = {handle: 'public-death', type: 'Death'}
  const firstPage = vi
    .fn()
    .mockResolvedValueOnce({data: [privateBirth], total_count: 2})
    .mockResolvedValueOnce({data: [publicDeath], total_count: 1})
  const apiGet = listReader(
    vi.fn(async url => {
      if (url.includes('page=2')) {
        auth.readingBlock = true
        return {error: 'Reading paused'}
      }
      if (url.includes('/timeline')) return firstPage()
      return {data: [person]}
    }),
    auth
  )
  const {view} = await openPerson(false, {...personState(false), auth, apiGet})
  view.dispatchEvent(new Event('person:timeline-needed'))
  await vi.waitFor(() => expect(view._timelineLoading).toBe(false))

  auth.readingBlock = false
  view.appState = {...view.appState, permissions: {canViewPrivate: false}}
  await vi.waitFor(() => {
    expect(profileReads(apiGet)).toHaveLength(2)
    expect(view.renderRoot.querySelector('grampsjs-person')).toBeTruthy()
  })
  view.dispatchEvent(new Event('person:timeline-needed'))
  await vi.waitFor(() => expect(view._timelineData).toEqual([publicDeath]))
  expect(firstPage).toHaveBeenCalledTimes(2)
})

test('tracks link settlement while a previously opened person page is inactive', async () => {
  stubCompanion(() => reply({items: []}))
  const {view} = await openPerson()
  const {apiGet} = view.appState
  view.active = false
  await view.updateComplete

  view.appState = {...view.appState, linkedPerson: null}
  await view.updateComplete
  expect(view._data).toBe(person)
  view.appState = {...view.appState, linkedPerson: {handle: 'cedar-person'}}
  await view.updateComplete
  expect(view._data).toEqual({})
  expect(profileReads(apiGet)).toHaveLength(1)

  const refreshed = {...person, profile: {...person.profile, name_given: 'Elm'}}
  apiGet.mockResolvedValueOnce({data: [refreshed]})
  view.active = true
  await vi.waitFor(() => expect(view._data).toBe(refreshed))
  expect(profileReads(apiGet)).toHaveLength(2)
})

test('refreshes the open profile and timeline when a relative addition is applied', async () => {
  stubCompanion(() => reply({items: []}))
  const birth = {handle: 'public-birth', type: 'Birth'}
  const death = {handle: 'public-death', type: 'Death'}
  const timeline = vi
    .fn()
    .mockResolvedValueOnce({data: [birth]})
    .mockResolvedValueOnce({data: [birth, death]})
  const apiGet = vi.fn(url =>
    url.includes('/timeline') ? timeline() : Promise.resolve({data: [person]})
  )
  const {view} = await openPerson(false, {...personState(false), apiGet})
  const profile = view.renderRoot.querySelector('grampsjs-person')
  view.dispatchEvent(new Event('person:timeline-needed'))
  await vi.waitFor(() => expect(profile.timelineData).toEqual([birth]))
  // A save can finish after the app publishes the link and before Lit updates.
  view.appState = {...view.appState, linkedPerson: null}
  profile.dispatchEvent(
    new CustomEvent('companion:item-updated', {
      detail: {item: item({kind: 'birth', state: 'applied'})},
    })
  )
  await vi.waitFor(() => expect(profile.timelineData).toEqual([birth, death]))
  expect(profileReads(apiGet)).toHaveLength(2)
  expect(timeline).toHaveBeenCalledTimes(2)
})

test.each([
  [false, 'Aster Finch'],
  [true, ''],
])(
  'reports the person name for the header with edit permission %s',
  async (canEdit, title) => {
    stubCompanion(vi.fn(() => reply({items: [], claims: []})))
    const view = mount('grampsjs-view-person', {
      active: true,
      grampsId: 'I1',
      appState: personState(canEdit),
    })
    const reportTitle = vi.fn()
    view.addEventListener('page-title:changed', reportTitle)
    await vi.waitFor(() =>
      expect(reportTitle).toHaveBeenCalledWith(
        expect.objectContaining({detail: {page: 'person', pageId: 'I1', title}})
      )
    )
  }
)

test('renders an empty Member suggestion list and looks up claims later, in silence', async () => {
  const endpoints = {
    '/companion/api/people/P1/items': {items: []},
    '/companion/api/people/P1/claims': {claims: []},
    '/companion/api/photos/options?person=P1': {enabled: false},
    '/companion/api/photos?person=P1&state=suggested': {photos: []},
  }
  const fetch = vi.fn(url => reply(endpoints[url], endpoints[url] ? 200 : 404))
  stubCompanion(fetch)
  const errorLog = vi.spyOn(console, 'error').mockImplementation(() => {})
  try {
    const {root} = await openPerson()
    const claims = root.querySelector('grampsjs-companion-claims')
    const overlays = [...root.querySelectorAll('grampsjs-companion-overlays')]
    await vi.waitFor(() =>
      expect(fetch.mock.calls.map(([url]) => url)).toEqual([
        '/companion/api/people/P1/items',
        '/companion/api/photos/options?person=P1',
        '/companion/api/photos?person=P1&state=suggested',
      ])
    )
    await claims.updateComplete
    // a Member sees nothing until there is something to check
    expect(claims.renderRoot.textContent.trim()).toBe('')
    claims._loadClaims()
    await vi.waitFor(() => {
      expect(fetch.mock.calls.map(([url]) => url).sort()).toEqual(
        Object.keys(endpoints).sort()
      )
      expect(claims.renderRoot.querySelector('section')).toBeNull()
      expect(claims.renderRoot.textContent.trim()).toBe('')
      expect(overlays.length).toBeGreaterThan(0)
      expect(
        overlays.every(overlay => !overlay.renderRoot.querySelector('ul'))
      ).toBe(true)
      expect(root.textContent).not.toContain('Suggestions could not be loaded.')
    })
    expect(errorLog).not.toHaveBeenCalled()
  } finally {
    errorLog.mockRestore()
  }
})

async function openForm(root, kind) {
  const component = root.querySelector('grampsjs-companion-suggest')
  await component.updateComplete
  const formRoot = component.shadowRoot
  formRoot.querySelector('#suggest').click()
  await component.updateComplete
  formRoot.querySelector(`[data-kind="${kind}"]`).click()
  await component.updateComplete
  return formRoot
}

test.each([false, undefined])(
  'keeps a finished profile and typed draft when the first link arrives with picture %s',
  async picture => {
    const fetch = vi.fn(() => reply({items: []}))
    stubCompanion(fetch)
    const state = {
      ...personState(false),
      companionFeatures: picture === undefined ? undefined : {picture},
    }
    const {view, root} = await openPerson(false, state)
    const form = await openForm(root, 'death')
    const source = form.querySelector('[name=source]')
    source.value = 'Finch family register'
    source.dispatchEvent(new Event('input'))
    const itemReads = () =>
      fetch.mock.calls.filter(([url]) => url.endsWith('/people/P1/items'))
        .length
    expect(itemReads()).toBe(1)
    view.appState = {...state, linkedPerson: {handle: 'P1'}}
    await view.updateComplete
    await form.host.updateComplete
    expect(form.host.isConnected).toBe(true)
    expect(form.querySelector('[name=source]')).toBe(source)
    expect(source.value).toBe('Finch family register')
    expect(profileReads(state.apiGet)).toHaveLength(1)
    expect(itemReads()).toBe(1)
  }
)

function submit(formRoot, fields) {
  for (const [name, value] of Object.entries(fields)) {
    formRoot.querySelector(`[name="${name}"]`).value = value
  }
  formRoot
    .querySelector('form')
    .dispatchEvent(new Event('submit', {cancelable: true}))
}

test.each([
  undefined,
  {picture: false},
  {placement: true},
  {picture: false, placement: true},
])(
  'keeps the live parent and existing-family child suggestion flows with switches %j',
  async companionFeatures => {
    const send = vi.fn((url, {body, method}) => {
      if (method !== 'POST') return reply({items: []})
      return url.endsWith('/validate')
        ? reply({})
        : reply({item: item({kind: JSON.parse(body).kind})}, 201)
    })
    stubCompanion(send)
    const state = {...personState(false), companionFeatures}
    const {root} = await openPerson(false, state)
    const suggest = root.querySelector('grampsjs-companion-suggest')
    const formRoot = await openForm(root, 'birth')
    submit(formRoot, {given: 'Vela', surname: 'Finch', source: 'Tree notes'})
    const posts = () =>
      send.mock.calls
        .filter(
          ([url, {method}]) => method === 'POST' && url.endsWith('/items')
        )
        .map(([, {body}]) => JSON.parse(body))
    await vi.waitFor(() => expect(posts()).toHaveLength(1))
    expect(posts()[0]).toMatchObject({kind: 'birth', family: 'F1'})
    expect(posts()[0]).not.toHaveProperty('expected_placement')

    formRoot.querySelector('#suggest').click()
    await suggest.updateComplete
    const parent = formRoot.querySelector('[data-kind="parent"]')
    expect(parent).toBeTruthy()
    parent.click()
    await suggest.updateComplete
    formRoot.querySelector('[data-parent-role="father"]').click()
    await suggest.updateComplete
    submit(formRoot, {given: 'Orin', surname: 'Finch', source: 'Tree notes'})
    await vi.waitFor(() => expect(posts()).toHaveLength(2))
    expect(posts()[1]).toMatchObject({kind: 'parent', field: 'parent'})
    expect(posts()[1]).not.toHaveProperty('expected_placement')
  }
)

test('keeps a legacy parent draft if the picture switch arrives during typing', async () => {
  stubCompanion(() => reply({items: []}))
  const state = {...personState(false), companionFeatures: undefined}
  const {view, root} = await openPerson(false, state)
  const form = await openForm(root, 'parent')
  const given = () => form.querySelector('[name="given"]')
  given().value = 'Orin'
  given().dispatchEvent(new Event('input', {bubbles: true, composed: true}))

  view.appState = {...state, companionFeatures: {picture: true}}
  await vi.waitFor(() =>
    expect(form.host.appState.companionFeatures).toEqual({picture: true})
  )
  await form.host.updateComplete
  expect(given()?.value).toBe('Orin')
  expect(form.querySelector('[type="submit"]').disabled).toBe(true)

  view.appState = {
    ...state,
    companionFeatures: {picture: true, placement: true},
  }
  await vi.waitFor(() =>
    expect(form.querySelector('[type="submit"]')?.disabled).toBe(false)
  )
  expect(given().value).toBe('Orin')
})

test.each([false, true])(
  'keeps a focused, announced submission confirmation until dismissed (applied=%s)',
  async applied => {
    const proposal = item({state: applied ? 'applied' : 'pending', mine: true})
    stubCompanion(vi.fn(() => reply({item: proposal, applied}, 201)))
    const component = mount('grampsjs-companion-suggest', {person})
    await component.updateComplete
    const root = component.renderRoot
    const scroll = vi.spyOn(HTMLElement.prototype, 'scrollIntoView')
    try {
      root.querySelector('#suggest').click()
      await component.updateComplete
      root.querySelector('[data-kind=death]').click()
      await component.updateComplete
      submit(root, {date: '1992', source: 'Family register'})
      const message = () => root.querySelector('#suggestion-confirmation')
      await vi.waitFor(() => {
        expect(message()?.textContent.trim()).toBe(
          applied
            ? 'Thank you. The tree has been updated.'
            : 'Thank you. Your suggestion was sent. The tree changes when one other relative agrees, or when an admin accepts it.'
        )
        expect(message().getAttribute('role')).toBe('status')
        expect(root.activeElement).toBe(message())
        expect(scroll.mock.contexts).toContain(message())
      })
      root.querySelector('#suggest').click()
      await component.updateComplete
      expect(message()).toBeTruthy()
      root.querySelector('#dismiss-confirmation').click()
      await component.updateComplete
      expect(message()).toBeNull()
    } finally {
      scroll.mockRestore()
    }
  }
)

test.each([false, true])(
  'submits a sourced death and shows the server outcome (applied=%s)',
  async applied => {
    const proposal = item({
      kind: 'death',
      field: 'died',
      state: applied ? 'applied' : 'pending',
      mine: true,
      actions: applied ? ['undo'] : ['withdraw'],
    })
    const fetch = vi.fn((url, options) => {
      if (url.endsWith('/reverse'))
        return reply({item: {...proposal, state: 'reversed', actions: []}})
      if (options.method === 'POST')
        return reply({item: proposal, applied}, 201)
      return reply({items: []})
    })
    stubCompanion(fetch)
    const {root} = await openPerson()
    const formRoot = await openForm(root, 'death')
    submit(formRoot, {date: 'about 1992', source: '  '})
    expect(
      fetch.mock.calls.some(([, options]) => options.method === 'POST')
    ).toBe(false)
    submit(formRoot, {date: 'about 1992', source: 'Family register'})
    await vi.waitFor(() =>
      expect(
        formRoot.querySelector('#suggestion-state')?.textContent
      ).toContain(applied ? 'Applied' : 'Pending suggestion')
    )
    expect(
      JSON.parse(
        fetch.mock.calls.find(([, options]) => options.method === 'POST')[1]
          .body
      )
    ).toEqual({
      kind: 'death',
      person: 'P1',
      field: 'died',
      ask_namesakes: true,
      value: {date: 'about 1992'},
      source: 'Family register',
    })
    const undo = formRoot
      .querySelector('grampsjs-companion-actions')
      ?.shadowRoot.querySelector('[data-action=undo]')
    expect(!!undo).toBe(applied)
    if (applied) {
      undo.click()
      const actionRoot = undo.getRootNode()
      await actionRoot.host.updateComplete
      expect(fetch.mock.calls.some(([url]) => url.endsWith('/reverse'))).toBe(
        false
      )
      actionRoot
        .querySelector('md-dialog [slot=actions] md-text-button:last-child')
        .click()
      await vi.waitFor(() =>
        expect(
          fetch.mock.calls.some(
            ([url]) => url === '/companion/api/items/synthetic/reverse'
          )
        ).toBe(true)
      )
    }
  }
)

test('reuses the instant addition key after a lost response and renews it after confirmation', async () => {
  const posts = []
  stubCompanion(
    vi.fn((url, options) => {
      if (url !== '/companion/api/items' || options.method !== 'POST') {
        return reply({items: []})
      }
      posts.push(options)
      if (posts.length === 1)
        return Promise.reject(new TypeError('Network error'))
      return reply(
        {item: item({state: 'applied', mine: true}), applied: true},
        201
      )
    })
  )
  const openKeyedForm = async () => {
    const {root} = await openPerson()
    const form = await openForm(root, 'birth')
    const {host} = form
    host.appState = {
      ...host.appState,
      auth: {
        ...host.appState.auth,
        claims: {tree: 'synthetic-tree', sub: 'synthetic-account'},
      },
    }
    return {root, form}
  }
  const first = await openKeyedForm()
  const fields = {
    given: 'Synthetic',
    surname: 'Finch',
    source: 'Synthetic register',
  }
  submit(first.form, fields)
  await vi.waitFor(() =>
    expect(first.form.querySelector('[role=alert]')).toBeTruthy()
  )
  document.body.replaceChildren()
  const {root, form} = await openKeyedForm()
  submit(form, fields)
  await vi.waitFor(() =>
    expect(form.querySelector('#suggestion-state')?.textContent).toContain(
      'Applied'
    )
  )
  await openForm(root, 'birth')
  submit(form, fields)
  await vi.waitFor(() => expect(posts).toHaveLength(3))
  const keys = posts.map(({headers}) => headers['Idempotency-Key'])
  expect(keys[0]).toMatch(/^[A-Za-z0-9._~-]{1,128}$/)
  expect(keys[1]).toBe(keys[0])
  expect(keys[2]).not.toBe(keys[0])
  expect(posts[1].body).toBe(posts[0].body)
})

test('allows one-tap agree and take back using the shown revision', async () => {
  const author = {display_name: 'Reed Finch', username: 'reed-login'}
  const first = item({actions: ['agree'], author})
  const agreed = item({
    actions: ['take_back'],
    author,
    agreements: {count: 2, needed: 2, names: ['lark', 'reed'], mine: true},
  })
  const fetch = vi.fn((url, options) => {
    if (options.method === 'GET') return reply({items: [first]})
    return reply({item: url.endsWith('/take-back') ? first : agreed})
  })
  stubCompanion(fetch)
  const {root} = await openPerson()
  const action = name =>
    root
      .querySelector('grampsjs-companion-overlays[data-fact=birth]')
      ?.shadowRoot.querySelector('grampsjs-companion-actions')
      ?.shadowRoot.querySelector(`[data-action=${name}]`)
  await vi.waitFor(() => expect(action('agree')).toBeTruthy())
  expect(
    root.querySelector('[data-fact=birth]').shadowRoot.textContent
  ).toContain('Suggested by Reed Finch')
  action('agree').click()
  await vi.waitFor(() => expect(action('take_back')).toBeTruthy())
  action('take_back').click()
  await vi.waitFor(() => {
    const posts = fetch.mock.calls.filter(
      ([, options]) => options.method === 'POST'
    )
    expect(
      posts.map(([url, options]) => [url, JSON.parse(options.body)])
    ).toEqual([
      ['/companion/api/items/synthetic/agree', {revision: 3}],
      ['/companion/api/items/synthetic/take-back', {revision: 3}],
    ])
  })
})

test.each([
  ['unlinked', /told us who you are in the tree/],
  ['newcomer', /In your first week/],
  ['own_person', /another account of yours/],
  ['unconfirmed', /an admin has to confirm first/],
  ['too_new', /You joined after this was suggested/],
  ['unknown_author', /We don't know yet who suggested this/],
  ['a_reason_from_later', /^\s*Somebody else needs to agree\.\s*$/],
])('says why an Agree would not count (%s)', async (refusal, words) => {
  const refused = item({
    fact: 'birth',
    field: 'birth',
    author: {name: 'Reed Finch', role: 'relative'},
    actions: [],
    vote_refusal: refusal,
  })
  stubCompanion(vi.fn(() => reply({items: [refused]})))
  const {root} = await openPerson()
  await vi.waitFor(() => {
    const actions = root
      .querySelector('grampsjs-companion-overlays[data-fact=birth]')
      ?.shadowRoot.querySelector('grampsjs-companion-actions')?.shadowRoot
    expect(actions?.querySelector('.vote-refusal')?.textContent).toMatch(words)
    expect(actions.querySelector('[data-action=agree]')).toBeNull()
  })
})

function pick(root, name, value) {
  const option = root.querySelector(
    `[data-choice="${name}"][data-value="${value}"]`
  )
  option.click()
  return root.host.updateComplete
}

test('labels parent and partner suggestions on the person page', async () => {
  const items = [
    item({id: 'parent', kind: 'parent', field: 'parent'}),
    item({id: 'partner', kind: 'partner', field: 'spouse'}),
  ]
  stubCompanion(vi.fn(() => reply({items})))
  const {root} = await openPerson()
  await vi.waitFor(() => {
    const labels = [...root.querySelectorAll('grampsjs-companion-overlays')]
      .flatMap(overlay => [...overlay.shadowRoot.querySelectorAll('li strong')])
      .map(label => label.textContent)
    expect(labels).toEqual(['Parent', 'Partner'])
  })
})

test('names the suggested mother and all affected children before Agree on the person page', async () => {
  const proposal = item({
    kind: 'parent',
    field: 'parent',
    parent_role: 'mother',
    proposed: 'Hazel Fernwood',
    affects: [
      {name: 'Nora', birth_year: 1812},
      {name: 'Otis', birth_year: 1815},
      {name: null, birth_year: null},
    ],
    actions: ['agree'],
  })
  stubCompanion(vi.fn(() => reply({items: [proposal]})))
  const {root} = await openPerson()
  await vi.waitFor(() => {
    const row = root
      .querySelector('grampsjs-companion-overlays[data-fact=name]')
      .renderRoot.querySelector('li')
    const impact = row?.querySelector('.parent-impact')
    const actions = row?.querySelector('grampsjs-companion-actions')
    expect(row?.textContent).toContain('Suggested mother: Hazel Fernwood')
    expect(impact?.textContent.trim()).toBe(
      'This would also be the mother of: Nora (born 1812), Otis (born 1815), Unknown.'
    )
    expect(
      impact.compareDocumentPosition(actions) & Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy()
    expect(actions.renderRoot.querySelector('[data-action=agree]')).toBeTruthy()
  })
})

test.each([
  [
    'birth',
    {given: 'Lake', surname: 'Finch', date: 'May 2024'},
    {
      kind: 'birth',
      field: 'children',
      family: 'F1',
      expected_placement: [null, 'P1'],
      value: {date: 'May 2024'},
      new_person: {name: {first_name: 'Lake', surname: 'Finch'}},
    },
  ],
  [
    'adoption',
    {given: 'Lake', surname: 'Finch'},
    {
      kind: 'adoption',
      field: 'children',
      family: 'F1',
      expected_placement: [null, 'P1'],
      value: {},
      new_person: {name: {first_name: 'Lake', surname: 'Finch'}},
    },
  ],
  [
    'new spouse',
    {given: 'Juniper', surname: 'Reed'},
    {
      kind: 'marriage',
      field: 'spouse',
      value: {},
      new_person: {name: {first_name: 'Juniper', surname: 'Reed'}},
    },
  ],
  [
    'existing spouse',
    {},
    {kind: 'marriage', field: 'spouse', value: {spouse: 'P2'}},
  ],
  [
    'name correction',
    {firstName: 'Aster', surname: 'Pine'},
    {
      kind: 'correction',
      field: 'name',
      value: {first_name: 'Aster', surname: 'Pine'},
    },
  ],
  [
    'birth place correction',
    {},
    {kind: 'correction', field: 'birth.place', value: 'PLACE1'},
  ],
  [
    'marriage date correction',
    {date: 'before 1941'},
    {
      kind: 'correction',
      field: 'marriage.date',
      family: 'F1',
      value: 'before 1941',
    },
  ],
])(
  'submits %s with the selected target and evidence',
  async (scenario, fields, body) => {
    const fetch = vi.fn((url, options) =>
      options.method === 'GET'
        ? reply({items: []})
        : reply({item: item({mine: true}), applied: false}, 201)
    )
    stubCompanion(fetch)
    const state = Object.hasOwn(body, 'expected_placement')
      ? {
          ...personState(false),
          companionFeatures: {picture: true, placement: true},
        }
      : personState(false)
    const {root} = await openPerson(false, state)
    const form = await openForm(
      root,
      body.kind === 'adoption' ? 'birth' : body.kind
    )
    if (scenario === 'adoption')
      form.querySelector('md-checkbox').checked = true
    if (scenario === 'new spouse') await pick(form, 'spouseMode', 'new')
    if (body.kind === 'correction' && body.field !== 'name')
      await pick(form, 'target', body.field)
    if (
      scenario === 'existing spouse' ||
      scenario === 'birth place correction'
    ) {
      const selected =
        scenario === 'existing spouse'
          ? {
              handle: 'P2',
              object: {profile: {name_given: 'Juniper', name_surname: 'Reed'}},
            }
          : {handle: 'PLACE1', object: {title: 'Pine Grove'}}
      const picker = form.querySelector('grampsjs-form-select-object')
      picker.dispatchEvent(
        new CustomEvent('select-object:changed', {
          detail: {objects: [selected]},
        })
      )
    }
    submit(form, {...fields, source: 'Family register'})
    await vi.waitFor(() => {
      const post = fetch.mock.calls.find(
        ([, options]) => options.method === 'POST'
      )
      expect(post && JSON.parse(post[1].body)).toEqual({
        ...body,
        ask_namesakes: true,
        person: 'P1',
        source: 'Family register',
      })
    })
  }
)

test('an editor opens the full review panel from an inline parked item', async () => {
  const parked = item({
    actions: ['unpark', 'accept'],
    parked: {reason: 'Awaiting a record', until: '2027-01-18'},
  })
  stubCompanion(
    vi.fn(url =>
      url.endsWith('/items/synthetic')
        ? reply({item: parked, context: {rows: []}, checks: []})
        : reply({items: [parked]})
    )
  )
  const {root} = await openPerson(true)
  const overlay = root.querySelector('[data-fact=birth]')
  await vi.waitFor(() =>
    expect(overlay.shadowRoot.textContent).toContain('Parked')
  )
  overlay.shadowRoot.querySelector('.controls md-text-button').click()
  await vi.waitFor(() =>
    expect(
      overlay.shadowRoot.querySelector('grampsjs-companion-item')?.shadowRoot
        .textContent
    ).toContain('Awaiting a record')
  )
})

test('scrolls to and focuses an announced submission error', async () => {
  stubCompanion(vi.fn(() => reply({error: 'forbidden'}, 403)))
  const component = mount('grampsjs-companion-suggest', {person})
  await component.updateComplete
  const root = component.renderRoot
  root.querySelector('#suggest').click()
  await component.updateComplete
  root.querySelector('[data-kind=death]').click()
  await component.updateComplete
  const scroll = vi.spyOn(HTMLElement.prototype, 'scrollIntoView')
  try {
    submit(root, {date: '1992', source: 'Family register'})
    await vi.waitFor(() => {
      const alert = root.querySelector('[role=alert]')
      expect(alert?.textContent).toContain(
        'You do not have access to this suggestion.'
      )
      expect(root.activeElement).toBe(alert)
      expect(scroll.mock.contexts).toContain(alert)
    })
  } finally {
    scroll.mockRestore()
  }
})

test('keeps the form input available after an unsuccessful request', async () => {
  const fetch = vi.fn((url, options) =>
    options.method === 'GET'
      ? reply({items: []})
      : Promise.reject(new TypeError('Request timed out'))
  )
  stubCompanion(fetch)
  const {root} = await openPerson()
  const form = await openForm(root, 'death')
  submit(form, {date: 'about 1992', source: 'Family register'})
  await vi.waitFor(() =>
    expect(form.querySelector('[role=alert]')?.textContent).toContain(
      'Try again'
    )
  )
  expect(form.querySelector('[name=date]').value).toBe('about 1992')
  expect(form.querySelector('[name=source]').value).toBe('Family register')
})

async function openParentForm() {
  const suggest = mount('grampsjs-companion-suggest', {
    person: {...person, parent_family_list: ['Fparent', 'Fother']},
    appState: {
      ...appState,
      companionFeatures: {picture: true, placement: true},
    },
  })
  await suggest.updateComplete
  const root = suggest.renderRoot
  root.querySelector('#suggest').click()
  await suggest.updateComplete
  const parent = root.querySelector('[data-kind=parent]')
  expect(parent.label ?? parent.textContent.trim()).toBe('Add a parent')
  parent.click()
  await suggest.updateComplete
  expect(
    [...root.querySelectorAll('[data-parent-role]')].map(
      button => button.label ?? button.textContent.trim()
    )
  ).toEqual(['Father', 'Mother'])
  return {suggest, root}
}

test('marks every change and parent choice with an accessible check and a large target', async () => {
  const {suggest, root} = await openParentForm()
  const kinds = [...root.querySelectorAll('[data-kind]')]
  expect(kinds.map(chip => chip.label)).toEqual([
    'Add a child',
    'Death',
    'Marriage',
    'Correction',
    'Add a parent',
  ])
  const assertSelected = (choices, selected) => {
    for (const chip of choices) {
      const active = chip === selected
      expect(chip.hasAttribute('selected')).toBe(active)
      expect(
        chip.shadowRoot.querySelector('button').getAttribute('aria-pressed')
      ).toBe(String(active))
      expect(Boolean(chip.shadowRoot.querySelector('.checkmark'))).toBe(active)
    }
  }
  for (const chip of kinds) {
    chip.shadowRoot.querySelector('button').click()
    await suggest.updateComplete
    assertSelected(kinds, chip)
    expect(root.querySelector('[role=alert]')).toBeNull()
  }
  const roles = [...root.querySelectorAll('[data-parent-role]')]
  for (const chip of roles) {
    chip.shadowRoot.querySelector('button').click()
    await suggest.updateComplete
    assertSelected(roles, chip)
    expect(root.querySelector('[role=alert]')).toBeNull()
  }
  const styles = suggest.constructor.styles.map(style => style.cssText).join('')
  expect(styles).toContain('--md-filter-chip-container-height: 44px')
  expect(styles).toMatch(
    /--md-filter-chip-selected-container-color:\s*var\(\s*--md-sys-color-primary-container\s*\)/
  )
  expect(styles).toContain('::part(focus-ring)')
})

test('validates the parent form on Send in field order and preserves the draft', async () => {
  const fetch = vi.fn()
  stubCompanion(fetch)
  const {suggest, root} = await openParentForm()
  const form = root.querySelector('form')
  const role = root.querySelector('[data-parent-role=father]')
  const name = root.querySelector('[name=given]')
  const source = root.querySelector('[name=source]')
  const error = () => form.querySelector('[role=alert]')?.textContent.trim()
  expect(form.textContent).toContain('Who is the missing parent?')
  expect(source.supportingText).toBe(
    'For example: family Bible, birth certificate, Aunt Ruth told me.'
  )
  expect(form.noValidate).toBe(true)
  expect(error()).toBeUndefined()
  expect(
    name.shadowRoot.querySelector('input').getAttribute('aria-invalid')
  ).not.toBe('true')
  form.requestSubmit()
  await suggest.updateComplete
  expect(error()).toBe('Choose Father or Mother.')
  expect(root.activeElement).toBe(root.querySelector('[role=alert]'))
  const roleGroup = role.closest('[role=group]')
  expect(roleGroup.getAttribute('aria-describedby')).toBe('suggestion-error')
  role.click()
  await suggest.updateComplete
  expect(error()).toBeUndefined()
  expect(roleGroup.hasAttribute('aria-describedby')).toBe(false)
  expect(
    source.shadowRoot.querySelector('input').getAttribute('aria-invalid')
  ).not.toBe('true')
  form.requestSubmit()
  await suggest.updateComplete
  expect(error()).toBe('Enter the parent’s name.')
  expect(name.error).toBe(true)
  expect(root.activeElement).toBe(root.querySelector('[role=alert]'))
  name.value = 'Cedar'
  name.dispatchEvent(new Event('input', {bubbles: true}))
  form.requestSubmit()
  await suggest.updateComplete
  expect(error()).toBe('Tell us how you know.')
  expect(source.error).toBe(true)
  expect(root.activeElement).toBe(root.querySelector('[role=alert]'))
  expect(name.value).toBe('Cedar')
  expect(fetch).not.toHaveBeenCalled()
})

test('uses visible choices for the spouse and the fact to correct', async () => {
  const {suggest, root} = await openParentForm()
  for (const [kind, group, value, field] of [
    ['marriage', 'spouseMode', 'new', 'given'],
    ['correction', 'target', 'birth.date', 'date'],
  ]) {
    root.querySelector(`[data-kind=${kind}]`).click()
    await suggest.updateComplete
    const chip = [...root.querySelectorAll(`[data-choice=${group}]`)].find(
      option => option.dataset.value === value
    )
    expect(chip).toBeTruthy()
    chip.click()
    await suggest.updateComplete
    expect(chip.shadowRoot.querySelector('.checkmark')).toBeTruthy()
    expect(root.querySelector(`[name=${field}]`)).toBeTruthy()
    expect(root.querySelector('[role=alert]')).toBeNull()
  }
})

test.each([
  ['father', 1],
  ['mother', 0],
])(
  'validates and sends a parent suggestion for %s with evidence',
  async (role, gender) => {
    const fetch = vi.fn(url =>
      url.endsWith('/validate')
        ? reply({kind: 'parent', source: 'ready', would_apply: false})
        : reply({item: item({kind: 'parent'}), applied: false}, 201)
    )
    stubCompanion(fetch)
    const {suggest, root} = await openParentForm()
    root.querySelector(`[data-parent-role=${role}]`).click()
    await suggest.updateComplete
    expect(root.querySelector('#shared-family')).toBeNull()
    submit(root, {
      given: ' Finch ',
      surname: ' Senior ',
      source: ' Birth register ',
    })
    await vi.waitFor(() =>
      expect(root.querySelector('#suggestion-state')?.textContent).toContain(
        'Pending suggestion'
      )
    )
    const payload = {
      ask_namesakes: true,
      kind: 'parent',
      person: 'P1',
      family: 'Fparent',
      expected_placement: 'Fparent',
      field: 'parent',
      value: {},
      new_person: {name: {first_name: 'Finch', surname: 'Senior'}, gender},
      source: 'Birth register',
    }
    expect(
      fetch.mock.calls.map(([url, options]) => [url, JSON.parse(options.body)])
    ).toEqual([
      ['/companion/api/items/validate', payload],
      ['/companion/api/items', payload],
    ])
  }
)

test.each([
  {children: ['Lark Finch', 'Reed Finch']},
  {children: []},
  {children: ['Aster Finch', 'Aster Finch']},
  {children: ['Aster Finch']},
])(
  'lists every sibling in $children and confirms the exact placement token',
  async ({children}) => {
    const placement = {
      family: 'Fparent',
      slot: 'father',
      children: ['Lark Finch'],
      children_detail: [{name: 'Lark Finch', birth_year: 1812}],
      token: 'placement-one',
    }
    const fresh = {
      family: placement.family,
      slot: placement.slot,
      children,
      token: 'placement-two',
    }
    const fetch = vi.fn((url, {body}) => {
      if (!url.endsWith('/validate'))
        return reply({item: item({kind: 'parent'}), applied: false}, 201)
      const {placement_token: token} = JSON.parse(body)
      if (token === fresh.token)
        return reply({kind: 'parent', source: 'ready', would_apply: false})
      return reply(
        {
          error: 'invalid_input',
          field: 'value',
          placement: token ? fresh : placement,
        },
        token ? 409 : 422
      )
    })
    stubCompanion(fetch)
    const {suggest, root} = await openParentForm()
    root.querySelector('[data-parent-role=father]').click()
    await suggest.updateComplete
    expect(root.querySelector('#shared-family')).toBeNull()
    submit(root, {given: 'Finch', surname: 'Senior', source: 'Birth register'})
    await vi.waitFor(() =>
      expect(root.querySelector('#shared-family h3')?.textContent.trim()).toBe(
        'Is this also their parent?'
      )
    )
    const names = () =>
      [...root.querySelectorAll('#shared-family ul li')].map(li =>
        li.textContent.trim()
      )
    expect(names()).toEqual(['Lark Finch (born 1812)'])
    const guidance = root.querySelector('.placement-guidance')
    expect(guidance?.textContent.trim()).toBe(
      "If he is only this person's father, press Cancel and explain it in a correction."
    )
    expect(
      root.querySelector('#confirm-family').compareDocumentPosition(guidance) &
        Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy()
    expect(root.activeElement).toBe(root.querySelector('#shared-family'))
    expect(root.querySelector('#confirm-family').textContent.trim()).toBe(
      'Yes, send suggestion'
    )
    expect(
      root.querySelector('form md-text-button:last-child').textContent.trim()
    ).toBe('Cancel')
    expect(fetch).toHaveBeenCalledOnce()
    expect(root.querySelector('#shared-family').textContent).toContain('Father')
    expect(root.querySelector('[name=surname]').value).toBe('Senior')
    root.querySelector('#confirm-family').click()
    await vi.waitFor(() => expect(names()).toEqual(children))
    expect(root.querySelector('.placement-guidance')).toBeNull()
    expect(root.querySelector('#shared-family').textContent).toContain('Father')
    expect(fetch).toHaveBeenCalledTimes(2)
    root.querySelector('#confirm-family').click()
    await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(4))
    expect(
      fetch.mock.calls.map(([url, {body}]) => [
        url,
        JSON.parse(body).placement_token,
      ])
    ).toEqual([
      ['/companion/api/items/validate', undefined],
      ['/companion/api/items/validate', placement.token],
      ['/companion/api/items/validate', fresh.token],
      ['/companion/api/items', fresh.token],
    ])
  }
)

test('shows a specific 422 and keeps the parent draft without asking to confirm a filled slot', async () => {
  const message = 'The requested parent slot is already filled'
  const fetch = vi.fn(() =>
    reply({error: 'invalid_input', field: 'value', message}, 422)
  )
  stubCompanion(fetch)
  const {suggest, root} = await openParentForm()
  root.querySelector('[data-parent-role=mother]').click()
  await suggest.updateComplete
  submit(root, {given: 'Finch', surname: 'Senior', source: 'Birth register'})
  await vi.waitFor(() =>
    expect(root.querySelector('[role=alert]')?.textContent).toContain(message)
  )
  expect(root.querySelector('#shared-family')).toBeNull()
  expect(root.querySelector('[name=source]').value).toBe('Birth register')
  root.querySelector('[data-parent-role=father]').click()
  await suggest.updateComplete
  expect(root.querySelector('[role=alert]')).toBeNull()
  expect(root.querySelector('[name=surname]').value).toBe('Senior')
  expect(fetch).toHaveBeenCalledOnce()
})

test('keeps a person suggestion visible after its agreement moves it to admin review', async () => {
  const initial = item({actions: ['agree'], proposed: 'proposed year'})
  const waiting = {
    ...initial,
    state: 'validated-needs-review',
    actions: ['take_back'],
  }
  const fetch = vi.fn((url, {method}) =>
    method === 'POST'
      ? reply({item: waiting})
      : url.endsWith('/items')
      ? reply({items: [initial]})
      : reply({claims: []})
  )
  stubCompanion(fetch)
  const {root} = await openPerson()
  const overlay = [
    ...root.querySelectorAll('grampsjs-companion-overlays'),
  ].find(element => element.items.length)
  await overlay.updateComplete
  const actions = overlay.renderRoot.querySelector('grampsjs-companion-actions')
  await actions.updateComplete
  actions.renderRoot.querySelector('[data-action=agree]').click()
  await vi.waitFor(() =>
    expect(overlay.renderRoot.textContent).toContain(
      'Agreed, waiting for an admin'
    )
  )
  expect(overlay.renderRoot.textContent).toContain('proposed year')
  expect(
    overlay.renderRoot
      .querySelector('grampsjs-companion-actions')
      .renderRoot.querySelector('[data-action=take_back]')
  ).toBeTruthy()
})

test('offers inline Disagree beside Agree and loads the comment thread from the person card', async () => {
  const proposal = item({actions: ['agree'], open_disagreements: 1})
  const fetch = vi.fn(url =>
    url.endsWith('/people/P1/items')
      ? reply({items: [proposal]})
      : url.endsWith('/items/synthetic')
      ? reply({
          item: proposal,
          discussion: {can_post: true, can_edit: false, can_resolve: false},
          disagreements: [
            {
              id: 1,
              reason: 'Check the register.',
              author: 'Lark Finch',
              mine: false,
              state: 'open',
              created_at: '2026-12-18T18:00:00Z',
            },
          ],
        })
      : reply({claims: []})
  )
  stubCompanion(fetch)
  const {root} = await openPerson()
  const overlay = [
    ...root.querySelectorAll('grampsjs-companion-overlays'),
  ].find(element => element.items.length)
  await overlay.updateComplete
  const actions = overlay.renderRoot.querySelector('grampsjs-companion-actions')
  await actions.updateComplete
  expect(actions.renderRoot.querySelector('[data-action=agree]')).toBeTruthy()
  const discussion = actions.renderRoot.querySelector(
    'grampsjs-companion-disagreements'
  )
  expect(discussion).toBeTruthy()
  await discussion.updateComplete
  const toggle = discussion.renderRoot.querySelector('#show-comments')
  expect(toggle.textContent.trim()).toBe('Disagreements (1)')
  expect(fetch.mock.calls.map(([url]) => url)).toEqual([
    '/companion/api/people/P1/items',
    '/companion/api/photos/options?person=P1',
  ])
  toggle.click()
  await discussion.updateComplete
  await vi.waitFor(() =>
    expect(discussion.renderRoot.querySelector('#disagree').disabled).toBe(
      false
    )
  )
  expect(discussion.renderRoot.querySelector('li')?.textContent).toContain(
    'Check the register.'
  )
  expect(discussion.renderRoot.querySelector('#comments-heading')).toBeNull()
  discussion.renderRoot.querySelector('#disagree').click()
  await vi.waitFor(() => {
    expect(discussion.renderRoot.querySelector('textarea')).toBeTruthy()
    expect(discussion.renderRoot.querySelector('li')?.textContent).toContain(
      'Check the register.'
    )
  })
  expect(fetch).toHaveBeenCalledWith(
    '/companion/api/items/synthetic',
    expect.objectContaining({method: 'GET'})
  )
  expect(fetch.mock.calls.map(([url]) => url)).toEqual([
    '/companion/api/people/P1/items',
    '/companion/api/photos/options?person=P1',
    '/companion/api/items/synthetic',
  ])
  discussion.renderRoot.querySelector('[data-comment-action=cancel]').click()
  await discussion.updateComplete
  expect(discussion.renderRoot.querySelector('textarea')).toBeNull()
  expect(actions.renderRoot.querySelector('[data-action=agree]').disabled).toBe(
    false
  )
})

test('opens an empty disagreement form without duplicate labels and shows the limit from 400 characters', async () => {
  const fetch = vi.fn(() =>
    reply({
      disagreements: [],
      discussion: {can_post: true},
    })
  )
  stubCompanion(fetch)
  const discussion = mount('grampsjs-companion-disagreements', {
    item: item({open_disagreements: 0}),
  })
  const root = discussion.renderRoot
  await discussion.updateComplete
  const toggle = root.querySelector('#show-comments')
  expect(toggle.textContent.trim()).toBe('View discussion')
  expect(fetch).not.toHaveBeenCalled()
  toggle.click()
  await vi.waitFor(() => expect(root.querySelector('#disagree')).toBeTruthy())
  root.querySelector('#disagree').click()
  await discussion.updateComplete
  expect(root.querySelector('#comments-heading')).toBeNull()
  const form = root.querySelector('form')
  const textarea = form.querySelector('textarea')
  const help = form.querySelector('#comment-help')
  expect([...form.children].map(node => node.localName)).toEqual([
    'label',
    'textarea',
    'p',
    'div',
  ])
  expect(form.firstElementChild.textContent.trim()).toBe('What looks wrong?')
  expect(help.textContent).toBe(
    'This comment does not stop the change. An admin will see it.'
  )
  expect(
    [...form.querySelectorAll('md-filled-button, md-text-button')].map(button =>
      button.textContent.trim()
    )
  ).toEqual(['Send', 'Cancel'])
  form.requestSubmit()
  await discussion.updateComplete
  expect(root.querySelector('[role=alert]').textContent.trim()).toBe(
    'Enter a comment.'
  )
  expect(root.activeElement).toBe(root.querySelector('[role=alert]'))
  for (const count of [399, 400, 399]) {
    textarea.value = 'a'.repeat(count)
    textarea.dispatchEvent(new Event('input', {bubbles: true}))
    await discussion.updateComplete
    expect(Boolean(form.querySelector('#comment-limit'))).toBe(count >= 400)
    expect(textarea.getAttribute('aria-describedby')).toBe(
      count >= 400 ? 'comment-help comment-limit' : 'comment-help'
    )
  }
  expect(fetch).toHaveBeenCalledOnce()
})

test.each([
  ['correction', 'birth.date', 'birth'],
  ['marriage', 'spouse', 'marriage'],
])(
  'keeps an unsent disagreement after the second agreement applies a %s',
  async (kind, field, fact) => {
    const proposal = item({
      kind,
      field,
      actions: ['agree'],
      open_disagreements: 0,
    })
    const applied = {...proposal, state: 'applied', actions: []}
    let finished = false
    const fetch = vi.fn((url, {method}) => {
      if (url.endsWith('/people/P1/items'))
        return reply({items: finished ? [] : [proposal]})
      if (url.endsWith('/items/synthetic'))
        return reply({
          item: finished ? applied : proposal,
          disagreements: [],
          discussion: {can_post: true, can_edit: true, can_resolve: false},
        })
      if (url.endsWith('/agree') && method === 'POST') {
        finished = true
        return reply({item: applied})
      }
      return reply({claims: []})
    })
    stubCompanion(fetch)
    const relative = {
      ...person,
      family_list: [],
      profile: {...person.profile, families: []},
    }
    const {view, root} = await openPerson(false, {
      ...personState(false),
      apiGet: vi.fn(async () => ({
        data: [kind === 'marriage' && !finished ? relative : person],
      })),
    })
    const actions = () =>
      root
        .querySelector(`[data-fact=${fact}]`)
        ?.renderRoot.querySelector('grampsjs-companion-actions')
    const discussion = () =>
      actions()?.renderRoot.querySelector('grampsjs-companion-disagreements')
        ?.renderRoot
    await vi.waitFor(() =>
      expect(discussion()?.querySelector('#show-comments')).toBeTruthy()
    )
    discussion().querySelector('#show-comments').click()
    await vi.waitFor(() =>
      expect(discussion().querySelector('#disagree')).toBeTruthy()
    )
    discussion().querySelector('#disagree').click()
    await vi.waitFor(() =>
      expect(discussion().querySelector('textarea')).toBeTruthy()
    )
    const textarea = discussion().querySelector('textarea')
    textarea.value = 'Check the earlier register.'
    textarea.dispatchEvent(new Event('input', {bubbles: true}))

    const agree = actions().renderRoot.querySelector('[data-action=agree]')
    expect(agree.disabled).toBe(false)
    agree.click()
    await vi.waitFor(() => {
      expect(finished).toBe(true)
      expect(view._data.family_list).toEqual(['F1'])
      expect(
        Boolean(actions()?.renderRoot.querySelector('[data-action=agree]'))
      ).toBe(false)
      expect(discussion()?.querySelector('textarea')?.value).toBe(
        'Check the earlier register.'
      )
    })
    view._companionItems.sync('P1', view.appState.auth, true)
    await vi.waitFor(() =>
      expect(
        fetch.mock.calls.filter(([url]) => url.endsWith('/people/P1/items'))
      ).toHaveLength(2)
    )
    await view.updateComplete
    expect(discussion()?.querySelector('textarea')?.value).toBe(
      'Check the earlier register.'
    )
    discussion().querySelector('[data-comment-action=cancel]').click()
    await vi.waitFor(() => expect(actions()).toBeNull())
  }
)

test('keeps a marriage disagreement draft when a refresh removes the last family', async () => {
  const proposal = item({
    kind: 'marriage',
    field: 'spouse',
    actions: ['agree'],
    open_disagreements: 0,
  })
  const state = personState(false)
  stubCompanion(
    vi.fn(url => {
      if (url.endsWith('/people/P1/items')) return reply({items: [proposal]})
      if (url.endsWith('/items/synthetic'))
        return reply({
          item: proposal,
          disagreements: [],
          discussion: {can_post: true, can_edit: false, can_resolve: false},
        })
      return reply({claims: []})
    })
  )
  const {view, root} = await openPerson(false, state)
  const discussion = () =>
    root
      .querySelector('[data-fact=marriage]')
      ?.renderRoot.querySelector('grampsjs-companion-actions')
      ?.renderRoot.querySelector('grampsjs-companion-disagreements')?.renderRoot
  expect(root.querySelector('#section-relationships')).toBeTruthy()
  await vi.waitFor(() =>
    expect(discussion()?.querySelector('#show-comments')).toBeTruthy()
  )
  discussion().querySelector('#show-comments').click()
  await vi.waitFor(() =>
    expect(discussion().querySelector('#disagree')).toBeTruthy()
  )
  discussion().querySelector('#disagree').click()
  await vi.waitFor(() =>
    expect(discussion()?.querySelector('textarea')).toBeTruthy()
  )
  const textarea = discussion().querySelector('textarea')
  textarea.value = 'The marriage register names a different spouse.'
  textarea.dispatchEvent(new Event('input', {bubbles: true}))

  state.apiGet.mockResolvedValue({
    data: [
      {...person, family_list: [], profile: {...person.profile, families: []}},
    ],
  })
  await view._updateData(false)
  await vi.waitFor(() => {
    expect(root.querySelector('#section-relationships')).toBeNull()
    expect(discussion()?.querySelector('textarea')?.value).toBe(
      'The marriage register names a different spouse.'
    )
  })
})

test('keeps both suggestion entry points off the Guest person page and standalone form', async () => {
  stubCompanion(vi.fn(() => reply({items: [], claims: []})))
  const guest = {
    ...personState(false),
    permissions: {canEdit: false, canViewPrivate: false},
  }
  const {root} = await openPerson(false, guest)
  expect(root.querySelector('grampsjs-companion-suggest')).toBeNull()
  const standalone = mount('grampsjs-companion-suggest', {
    appState: guest,
    person,
  })
  await standalone.updateComplete
  expect(standalone.renderRoot.querySelector('#suggest')).toBeNull()
  expect(standalone.renderRoot.querySelector('[data-kind=parent]')).toBeNull()
})

test('loads the items and photo options once after the person content and aborts both when leaving', async () => {
  const headings = []
  const fetch = vi.fn(() => {
    headings.push(
      view.renderRoot
        .querySelector('grampsjs-person')
        ?.renderRoot.querySelector('h2')?.textContent
    )
    return new Promise(() => {})
  })
  stubCompanion(fetch)
  const view = mount('grampsjs-view-person', {
    active: true,
    grampsId: 'I1',
    appState: personState(false),
  })
  await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(2))
  expect(headings.every(heading => heading.includes('Aster'))).toBe(true)
  expect(fetch.mock.calls.map(([url]) => url)).toEqual([
    '/companion/api/people/P1/items',
    '/companion/api/photos/options?person=P1',
  ])
  const signals = fetch.mock.calls.map(([, options]) => options.signal)
  expect(signals.every(signal => !signal.aborted)).toBe(true)
  view.appState = {...view.appState}
  await view.updateComplete
  expect(fetch).toHaveBeenCalledTimes(2)
  view.active = false
  await view.updateComplete
  expect(signals.every(signal => signal.aborted)).toBe(true)
})

test('keeps the person visible, offers a manual retry, and backs off repeated failures', async () => {
  vi.useFakeTimers()
  try {
    const fetch = vi
      .fn()
      .mockImplementationOnce(() => reply({}, 503))
      .mockImplementationOnce(() => reply({}, 503))
      .mockImplementation(() => reply({items: []}))
    // Claims and photo options have their own endpoints.
    vi.stubGlobal('fetch', (url, options) =>
      url.endsWith('/claims')
        ? reply({claims: []})
        : url.endsWith('/photos/options?person=P1')
        ? reply({}, 404)
        : fetch(url, options)
    )
    const view = mount('grampsjs-view-person', {
      active: true,
      grampsId: 'I1',
      appState: personState(false),
    })
    await vi.advanceTimersByTimeAsync(0)
    const root = view.renderRoot.querySelector('grampsjs-person').renderRoot
    const retry = () =>
      [...root.querySelectorAll('md-text-button')].find(
        button => button.textContent.trim() === 'Try again'
      )
    expect(root.querySelector('h2').textContent).toContain('Aster')
    expect(root.querySelector('[role=status]').textContent).toContain(
      'Suggestions could not be loaded.'
    )
    await vi.advanceTimersByTimeAsync(60_000)
    expect(fetch).toHaveBeenCalledOnce()
    retry().click()
    await vi.advanceTimersByTimeAsync(0)
    expect(fetch).toHaveBeenCalledTimes(2)
    expect(retry().disabled).toBe(true)
    retry().click()
    await vi.advanceTimersByTimeAsync(999)
    expect(fetch).toHaveBeenCalledTimes(2)
    await vi.advanceTimersByTimeAsync(1)
    expect(retry().disabled).toBe(false)
    retry().click()
    await vi.advanceTimersByTimeAsync(0)
    expect(fetch).toHaveBeenCalledTimes(3)
    expect(retry()).toBeUndefined()
    expect(root.querySelector('h2').textContent).toContain('Aster')
  } finally {
    document.body.replaceChildren()
    vi.useRealTimers()
  }
})

test('asks another relative to confirm a death that one entered alone', async () => {
  const waiting = {
    ...item(1),
    kind: 'death',
    field: 'died',
    state: 'applied',
    awaiting_confirmation: true,
    actions: ['agree'],
  }
  stubCompanion(vi.fn(() => reply({items: [waiting]})))
  const {root} = await openPerson()
  let overlays
  await vi.waitFor(() => {
    overlays = root.querySelector(
      'grampsjs-companion-overlays[data-fact=death]'
    )?.shadowRoot
    expect(overlays?.querySelector('.awaiting-notice')).toBeTruthy()
  })
  expect(overlays.querySelector('.awaiting-notice').textContent.trim()).toBe(
    'Guests see this after another relative agrees or an admin accepts it.'
  )
  const actions = overlays.querySelector('grampsjs-companion-actions')
  await actions.updateComplete
  expect(actions.shadowRoot.querySelector('[data-action=agree]')).toBeTruthy()
})

test.each([
  ['1912-05-03', 'May 1912'],
  ['before 1912-05', 'before May 1912'],
  ['1912-05 – 1912-07', 'May 1912 – July 1912'],
  ['1912 – 1914', '1912 – 1914'],
])(
  'uses authorized month and year parts for a living birthday (%s)',
  async (proposed, shown) => {
    const birthday = item({
      author: {display_name: 'Ana Finch'},
      proposed,
      actions: ['agree'],
    })
    stubCompanion(() => reply({items: [birthday]}))
    const {root} = await openPerson(false, {
      ...personState(false),
      companionFeatures: {picture: true},
      dbInfo: {living_birth_dates_month: true},
    })
    const overlay = root.querySelector('[data-fact=birth]')
    await vi.waitFor(() =>
      expect(overlay.shadowRoot.textContent).toContain(
        `Ana Finch changed Aster Finch’s birthday to ${shown}. Only close family can see the day. Does ${shown} look right?`
      )
    )
    expect(overlay.shadowRoot.textContent).not.toContain('1912-05-03')
    const actions = overlay.shadowRoot.querySelector(
      'grampsjs-companion-actions'
    )
    await actions.updateComplete
    expect(actions.shadowRoot.querySelector('[data-action=agree]')).toBeTruthy()
  }
)

test.each(['The spring after the flood', 'before 1912-05-03'])(
  'opens the authorized birthday details before offering Agree for an unsafe summary (%s)',
  async proposed => {
    const birthday = item({proposed, actions: ['agree']})
    const fetch = vi.fn(url =>
      url.endsWith('/items/synthetic')
        ? reply({item: birthday})
        : reply({items: [birthday]})
    )
    stubCompanion(fetch)
    const {root} = await openPerson(false, {
      ...personState(false),
      companionFeatures: {picture: true},
      dbInfo: {living_birth_dates_month: true},
    })
    const overlay = root.querySelector('[data-fact=birth]').shadowRoot
    await vi.waitFor(() =>
      expect(overlay.textContent).toContain('Open the details to see the date')
    )
    expect(overlay.querySelector('grampsjs-companion-actions')).toBeNull()
    expect(overlay.textContent).not.toContain(birthday.proposed)
    overlay.querySelector('md-text-button').click()
    await vi.waitFor(() => {
      const details = overlay.querySelector(
        'grampsjs-companion-item'
      )?.shadowRoot
      expect(details?.textContent).toMatch(
        proposed.startsWith('before')
          ? /before (?:May 3, 1912|1912-05-03)/
          : /The spring after the flood/
      )
      expect(
        details
          .querySelector('grampsjs-companion-actions')
          ?.shadowRoot.querySelector('[data-action=agree]')
      ).toBeTruthy()
    })
    expect(
      fetch.mock.calls.filter(([url]) => url.endsWith('/items/synthetic'))
    ).toHaveLength(1)
  }
)

test('keeps the legacy suggestion draft when only Use Chat changes', async () => {
  const fetch = vi.fn(() => reply({items: []}))
  stubCompanion(fetch)
  const state = personState(false)
  const {view, root} = await openPerson(false, state)
  const draft = await openForm(root, 'death')
  const source = draft.querySelector('[name=source]')
  source.value = 'Family register'
  source.dispatchEvent(new Event('input'))
  const before = state.apiGet.mock.calls.length
  view.appState = {
    ...state,
    permissions: {...state.permissions, canUseChat: true},
  }
  await view.updateComplete
  await draft.host.updateComplete
  expect(draft.host.isConnected).toBe(true)
  expect(draft.querySelector('[name=source]').value).toBe('Family register')
  expect(state.apiGet).toHaveBeenCalledTimes(before)
})

test('withdraws the close-kin wording on an open page when confirmation is revoked', async () => {
  const waiting = item({
    kind: 'death',
    field: 'died',
    state: 'applied',
    awaiting_confirmation: true,
    actions: ['agree'],
  })
  const refreshedItems = Promise.withResolvers()
  const refreshedConfirmation = Promise.withResolvers()
  const confirmations = vi
    .fn()
    .mockImplementationOnce(() => reply({person_confirmed: true}))
    .mockImplementation(() => refreshedConfirmation.promise)
  const items = vi
    .fn()
    .mockImplementationOnce(() => reply({items: [waiting]}))
    .mockImplementation(() => refreshedItems.promise)
  stubCompanion(url => {
    if (url.endsWith('/me/confirmations')) return confirmations()
    if (url.endsWith('/items')) return items()
    return reply({item: waiting})
  })
  const {root} = await openPerson(false, {
    ...personState(false),
    companionFeatures: {picture: true},
    identity: {verified_link: true},
    linkedPerson: {handle: 'KIN'},
    apiGet: async () => ({
      data: [
        {
          ...person,
          extended: {families: [{father_handle: 'P1', mother_handle: 'KIN'}]},
        },
      ],
    }),
  })
  const wording = () =>
    root
      .querySelector('[data-fact=death]')
      ?.shadowRoot.querySelector('grampsjs-companion-actions')
      ?.shadowRoot.querySelector('[data-action=agree]')
      ?.textContent.trim()
  await vi.waitFor(() => expect(wording()).toBe('Yes, that’s right'))
  document.dispatchEvent(new Event('visibilitychange'))
  await vi.waitFor(() => {
    expect(items).toHaveBeenCalledTimes(2)
    expect(wording()).toBe('Agree')
  })
  refreshedItems.resolve(await reply({items: [waiting]}))
  await vi.waitFor(() => expect(confirmations).toHaveBeenCalledTimes(2))
  expect(wording()).toBe('Agree')
  refreshedConfirmation.resolve(await reply({person_confirmed: false}))
  expect(wording()).toBe('Agree')
})

test.each([
  {reader: 'KIN', confirmed: true, picture: true, invitation: true},
  {reader: 'KIN', confirmed: false, picture: true, invitation: false},
  {reader: 'P1', confirmed: true, picture: true, invitation: false},
  {reader: 'OUTSIDE', confirmed: true, picture: true, invitation: false},
  {reader: 'KIN', confirmed: true, picture: false, invitation: false},
])(
  'uses the invitation only for a confirmed relative with the picture on ($reader, $confirmed, $picture)',
  async ({reader, confirmed, picture, invitation}) => {
    const waiting = item({
      kind: 'death',
      field: 'died',
      state: 'applied',
      awaiting_confirmation: true,
      actions: ['agree'],
      open_disagreements: 0,
    })
    const withPartner = {
      ...person,
      extended: {
        families: [
          {
            handle: 'F1',
            father_handle: 'P1',
            mother_handle: 'KIN',
          },
        ],
      },
    }
    const fetch = vi.fn((url, options) => {
      if (url.endsWith('/me/confirmations'))
        return reply({confirmed: true, person_confirmed: confirmed})
      if (url.endsWith('/items/synthetic'))
        return reply({
          item: waiting,
          disagreements: [],
          discussion: {can_post: true},
        })
      if (url.endsWith('/agree'))
        return reply({
          item: {...waiting, actions: [], awaiting_confirmation: false},
        })
      if (url.endsWith('/disagreements'))
        return reply({
          item: waiting,
          disagreement: {
            id: 1,
            state: 'open',
            mine: true,
            reason: 'I spoke with Aster yesterday.',
            created_at: '2026-12-18T18:00:00Z',
          },
        })
      return reply({items: [waiting]})
    })
    stubCompanion(fetch)
    const {root} = await openPerson(false, {
      ...personState(false),
      companionFeatures: {picture},
      identity: {verified_link: true},
      linkedPerson: {handle: reader},
      apiGet: vi.fn(async url => ({
        data: url.startsWith('/api/people/?')
          ? [withPartner]
          : {handle: reader, extended: {}},
      })),
    })
    const actions = () =>
      root
        .querySelector('[data-fact=death]')
        ?.shadowRoot.querySelector('grampsjs-companion-actions')
    const agree = () =>
      actions()?.shadowRoot.querySelector('[data-action=agree]')
    await vi.waitFor(() =>
      expect(agree()?.textContent.trim()).toBe(
        invitation ? 'Yes, that’s right' : 'Agree'
      )
    )
    if (!invitation) {
      if (picture && reader === 'KIN')
        await vi.waitFor(() =>
          expect(fetch).toHaveBeenCalledWith(
            '/companion/api/me/confirmations',
            expect.anything()
          )
        )
      expect(agree().textContent.trim()).toBe('Agree')
      return
    }
    const thread = actions().shadowRoot.querySelector(
      'grampsjs-companion-disagreements'
    )
    expect(
      thread.shadowRoot.querySelector('#disagree').textContent.trim()
    ).toBe('That’s not right')
    thread.shadowRoot.querySelector('#disagree').click()
    await vi.waitFor(() =>
      expect(thread.shadowRoot.querySelector('textarea')).toBeTruthy()
    )
    const field = thread.shadowRoot.querySelector('textarea')
    field.value = 'I spoke with Aster yesterday.'
    field.dispatchEvent(new Event('input', {bubbles: true}))
    thread.shadowRoot.querySelector('form').requestSubmit()
    await vi.waitFor(() =>
      expect(fetch).toHaveBeenCalledWith(
        '/companion/api/items/synthetic/disagreements',
        expect.objectContaining({
          method: 'POST',
          body: JSON.stringify({reason: 'I spoke with Aster yesterday.'}),
        })
      )
    )
  }
)
