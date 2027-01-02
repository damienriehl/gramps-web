import {afterEach, expect, it, vi} from 'vitest'
import '../../src/components/GrampsjsGuestBar.js'
import '../../src/components/GrampsjsMainMenu.js'
import '../../src/components/GrampsjsSettingsMenu.js'
import '../../src/components/GrampsjsAppBar.js'
import '../../src/components/GrampsjsCitation.js'
import '../../src/components/GrampsjsEvent.js'
import '../../src/components/GrampsjsNoteContent.js'
import '../../src/views/GrampsjsViewDashboard.js'
import '../../src/views/GrampsjsViewPerson.js'
import '../../src/views/GrampsjsViewSettingsUser.js'
import {Auth} from '../../src/api.js'
import {GrampsJs} from '../../src/GrampsJs.js'
import {guestAnchors, rememberedStart} from '../../src/companionJoin.js'
import {isGuestPage} from '../../src/routing.js'
import {
  isFreshResponse,
  mediaCacheKey,
  mediaReader,
  stampResponse,
} from '../../src/mediaCache.js'
import {appState, mount, reply} from './companionFixtures.js'

const guest = {
  ...appState,
  auth: {...appState.auth, claims: {sub: 'guest', tree: 'tree'}},
  permissions: {canViewPrivate: false},
  frontendConfig: {},
  dbInfo: {},
  path: {page: 'home', pageId: '', pageId2: ''},
}

afterEach(() => {
  document.body.replaceChildren()
  vi.unstubAllGlobals()
})

it.each([
  ['browsing', "You're seeing relatives who have passed away.", '/identity'],
  ['open', 'Waiting for a family admin to confirm you.', null],
  [
    'rejected',
    "We couldn't confirm your request. You can try again.",
    '/identity',
  ],
  ['upgraded', 'You now have full access.', ''],
])('tells a Guest with status %s what to do', async (status, copy, href) => {
  const bar = mount('grampsjs-guest-bar', {appState: guest, status})
  await bar.updateComplete
  const line = bar.renderRoot.querySelector('[role=status]')
  expect(line.textContent).toBe(copy)
  const button = bar.renderRoot.querySelector('md-text-button')
  expect(button ? button.href ?? '' : null).toBe(href)
})

it('offers a Guest only pages they can use', async () => {
  const menu = mount('grampsjs-main-menu', {appState: guest})
  await menu.updateComplete
  const hrefs = [...menu.renderRoot.querySelectorAll('a')].map(link =>
    link.getAttribute('href')
  )
  expect(hrefs).toEqual(['/', '/tree', '/bookmarks'])
  const settings = mount('grampsjs-settings-menu', {appState: guest})
  await settings.updateComplete
  expect(
    [...settings.renderRoot.querySelectorAll('md-menu-item')]
      .map(item => item.href)
      .filter(Boolean)
  ).toEqual(['/settings/user', '/help', '/identity'])
  expect(isGuestPage('new_person')).toBe(false)
  expect(isGuestPage('settings', 'info')).toBe(false)
  expect(isGuestPage('person', 'I1')).toBe(true)
  // A page that nobody has listed is closed.
  expect(isGuestPage('some-new-page')).toBe(false)
})

it('shows a Guest names without a link to a page they cannot open', async () => {
  const member = {
    ...guest,
    permissions: {canViewPrivate: true},
    apiGet: async () => ({data: []}),
  }
  const data = {
    gramps_id: 'E1',
    handle: 'e1',
    backlinks: {},
    extended: {
      place: {gramps_id: 'P1'},
      source: {gramps_id: 'S1', title: 'Register'},
    },
    profile: {
      type: 'Birth',
      date: '1861',
      place_name: 'Synthetic Harbor',
      place: 'Harbor',
    },
  }
  for (const [state, linked] of [
    [guest, false],
    [member, true],
  ]) {
    const event = mount('grampsjs-event', {appState: state, data})
    await event.updateComplete
    expect(event.renderRoot.textContent).toContain('Synthetic Harbor')
    expect(Boolean(event.renderRoot.querySelector('[object-type=place]'))).toBe(
      linked
    )
    expect(event.renderRoot.textContent.includes('Show on timeline')).toBe(
      linked
    )
    const citation = mount('grampsjs-citation', {appState: state, data})
    await citation.updateComplete
    expect(citation.renderRoot.textContent).toContain('Register')
    expect(
      Boolean(citation.renderRoot.querySelector('a[href^="/source/"]'))
    ).toBe(linked)
    const note = mount('grampsjs-note-content', {
      appState: state,
      content:
        'Near <a href="/place/P1">the harbor</a>, with <a href="/person/I1">Aster</a>.',
    })
    await note.updateComplete
    expect(note.renderRoot.textContent).toContain(
      'Near the harbor, with Aster.'
    )
    expect(note.renderRoot.querySelectorAll('a')).toHaveLength(linked ? 2 : 1)
  }
})

it.each([
  [guest, false],
  [{...guest, permissions: {canViewPrivate: true}}, true],
])(
  'shows the notifications only with a page for them',
  async (state, shown) => {
    const bar = mount('grampsjs-app-bar', {
      appState: {...state, settings: {}, screenSize: 'small'},
    })
    await bar.updateComplete
    expect(Boolean(bar.renderRoot.querySelector('#button-notifications'))).toBe(
      shown
    )
  }
)

it('lets a Guest change only their password', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(() => reply({}))
  )
  for (const [state, count] of [
    [guest, 0],
    [{...guest, permissions: {canViewPrivate: true}}, 1],
  ]) {
    const view = mount('grampsjs-view-settings-user', {
      active: true,
      appState: {
        ...state,
        settings: {},
        apiGet: async path => ({data: path.endsWith('/-/') ? {} : []}),
      },
    })
    await view.updateComplete
    const text = view.renderRoot.textContent
    expect(text).toContain('Change password')
    for (const heading of [
      'Change username',
      'Change full name',
      'Change E-mail',
      'Access tokens',
    ])
      expect(text.includes(heading)).toBe(Boolean(count))
  }
})

it('gives a Guest a welcome, a search and the ancestors on offer', async () => {
  const fetch = vi.fn(() =>
    reply({
      anchors: [
        {choice_id: 'one', name: 'Aster Finch', gramps_id: null},
        {choice_id: 'two', name: 'Wren Finch', gramps_id: 'I2'},
        {name: 'No ID'},
      ],
    })
  )
  vi.stubGlobal('fetch', fetch)
  const view = mount('grampsjs-view-dashboard', {active: true, appState: guest})
  await view.updateComplete
  const home = view.renderRoot.querySelector('grampsjs-guest-home')
  await vi.waitFor(() =>
    expect(home.renderRoot.textContent).toContain('Aster Finch')
  )
  expect(view.renderRoot.querySelector('grampsjs-statistics')).toBeNull()
  expect(home.renderRoot.textContent).not.toContain('No ID')
  const [first, second] = home.renderRoot.querySelectorAll(
    'md-filled-tonal-button'
  )
  expect(second.href).toBe('/person/I2')
  // Without a record ID, the button searches for the name.
  expect(first.href).toBeFalsy()
  const query = vi.fn()
  window.addEventListener('search:query', query, {once: true})
  first.click()
  expect(query.mock.calls[0][0].detail).toEqual({
    query: 'Aster Finch',
    types: ['person'],
  })
  home.appState = {...guest}
  await home.updateComplete
  expect(fetch).toHaveBeenCalledOnce()
})

it('does not ask for ancestors before the app has read another address', async () => {
  const fetch = vi.fn(() => reply({anchors: []}))
  vi.stubGlobal('fetch', fetch)
  window.history.replaceState(null, '', '/person/I1')
  const home = mount('grampsjs-guest-home', {appState: guest})
  await home.updateComplete
  expect(fetch).not.toHaveBeenCalled()
  window.history.replaceState(null, '', '/')
  home.appState = {...guest}
  await vi.waitFor(() => expect(fetch).toHaveBeenCalledOnce())
})

it.each([
  ['a guest', guest],
  ['a member', {...guest, permissions: {canViewPrivate: true}}],
])('shows %s the unavailable page for a missing record', async (_, state) => {
  const failed = vi.fn()
  const view = mount('grampsjs-view-person', {
    active: true,
    grampsId: 'I7',
    appState: {...state, apiGet: async () => ({error: 'Not Found'})},
  })
  view.addEventListener('grampsjs:error', failed)
  await vi.waitFor(() =>
    expect(view.renderRoot.textContent).toContain("This page isn't available.")
  )
  expect(failed).not.toHaveBeenCalled()
})

it.each([
  {error: 'Internal Server Error', errorDetail: {status: 500}},
  {error: 'Network error'},
])('shows a member $error and lets them try again', async failure => {
  const apiGet = vi
    .fn()
    .mockResolvedValueOnce(failure)
    .mockResolvedValueOnce({data: []})
  const failed = vi.fn()
  const view = mount('grampsjs-view-person', {
    active: true,
    grampsId: 'I7',
    appState: {...guest, permissions: {canViewPrivate: true}, apiGet},
  })
  view.addEventListener('grampsjs:error', failed)
  await vi.waitFor(() => expect(failed).toHaveBeenCalledOnce())
  expect(failed.mock.calls[0][0].detail.message).toBe(failure.error)
  expect(view.renderRoot.textContent).toContain(failure.error)
  expect(view.renderRoot.textContent).not.toContain(
    "This page isn't available."
  )

  const retry = view.renderRoot.querySelector('md-text-button')
  expect(retry?.textContent.trim()).toBe('Try again')
  expect(apiGet).toHaveBeenCalledOnce()
  retry.click()
  await vi.waitFor(() =>
    expect(view.renderRoot.textContent).toContain("This page isn't available.")
  )
  expect(apiGet).toHaveBeenCalledTimes(2)
  expect(apiGet).toHaveBeenNthCalledWith(2, view.getUrl())
  expect(failed).toHaveBeenCalledOnce()
})

it('refreshes a token that names an earlier role, and only once', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(() => reply({error: 'scoped_token'}, 403))
  )
  const app = {
    appState: {...guest, identity: {guest_claim: {state: 'open'}}},
    _setGuestIdentity: vi.fn(),
    _handleRefresh: vi.fn(async () => {}),
  }
  const load = () =>
    GrampsJs.prototype._loadGuestIdentity.call(
      app,
      guest.auth,
      'key',
      undefined,
      () => true
    )
  await load()
  await load()
  expect(app._handleRefresh).toHaveBeenCalledOnce()
  expect(app._handleRefresh).toHaveBeenCalledWith(true)
  expect(app._setGuestIdentity).toHaveBeenLastCalledWith({signInRequired: true})
})

const token = claims => `x.${btoa(JSON.stringify(claims))}.x`
const member = {sub: 'one', tree: 'tree', permissions: ['ViewPrivate']}
const picture = (jwt, headers) =>
  new Request(
    `http://localhost/api/media/m/thumbnail/200?${
      jwt ? `jwt=${jwt}&` : ''
    }checksum=c`,
    {headers}
  )

it('names the reader of a picture from the request alone', () => {
  const key = claims => mediaCacheKey(picture(token(claims)))
  expect(mediaReader(picture(token(member)))).not.toBe('')
  expect(
    mediaReader(picture('', {Authorization: `Bearer ${token(member)}`}))
  ).toBe(mediaReader(picture(token(member))))
  expect(mediaReader(picture(token({...member, permissions: []})))).toBe('')
  expect(mediaReader(picture())).toBe('')
  expect(mediaReader(picture('broken'))).toBe('')
  expect(key({...member, exp: 1})).toBe(key({...member, exp: 2}))
  expect(key(member)).not.toBe(key({...member, sub: 'two'}))
  expect(key(member)).not.toBe(key({...member, tree: 'other'}))
  expect(key(member)).not.toContain('jwt')
})

it('keeps a stored picture for a day from the time of storage', () => {
  const hour = 60 * 60 * 1000
  const stored = stampResponse(new Response('picture'), 100 * hour)
  expect(isFreshResponse(stored, 123 * hour)).toBe(true)
  expect(isFreshResponse(stored, 124 * hour)).toBe(false)
  expect(isFreshResponse(stored, 99 * hour)).toBe(false)
  expect(isFreshResponse(new Response('unstamped'))).toBe(false)
  expect(isFreshResponse(undefined)).toBe(false)
})

it('saves a refreshed token to its own sign-in only', () => {
  const save = (id, claims) =>
    localStorage.setItem(
      'grampsjs_auth_session',
      JSON.stringify({id, accessToken: token(claims), refreshToken: 'refresh'})
    )
  const saved = () =>
    JSON.parse(localStorage.getItem('grampsjs_auth_session')).accessToken
  const old = {...member, permissions: []}
  save('sign-in', old)
  const auth = new Auth()
  auth._refreshedAccessToken = token(member)
  auth.saveRefreshedToken()
  expect(saved()).toBe(token(member))
  expect(auth.isSessionCurrent()).toBe(true)
  save('another sign-in', old)
  auth.saveRefreshedToken()
  expect(saved()).toBe(token(old))
  localStorage.clear()
})

it('shows a couple’s children after a tap and keeps the pick for the form', async () => {
  const anchors = [
    {choice_id: 'aster', name: 'Aster Finch', gramps_id: 'I1', side: 'Finch'},
    {choice_id: 'lark', name: 'Lark Holm', gramps_id: 'I3', side: 'Holm'},
  ]
  const branches = [
    {
      choice_id: 'cora',
      name: 'Cora Finch',
      gramps_id: 'I4',
      parents: ['aster'],
    },
  ]
  vi.stubGlobal(
    'fetch',
    vi.fn(() => reply({anchors, branches}))
  )
  const home = mount('grampsjs-guest-home', {appState: guest})
  const root = home.renderRoot
  await vi.waitFor(() => expect(root.textContent).toContain('Lark Holm'))
  expect(
    [...root.querySelectorAll('h4')].map(node => node.textContent)
  ).toEqual(['Finch', 'Holm'])
  const [aster, lark] = root.querySelectorAll('md-filled-tonal-button')
  expect(lark.href).toBe('/person/I3')
  aster.click()
  await home.updateComplete
  const children = () => [
    ...root.querySelectorAll('.children md-filled-tonal-button'),
  ]
  expect(children().map(({href, textContent}) => [href, textContent])).toEqual([
    ['/person/I4', 'Cora Finch'],
    ['/person/I1', 'Another child'],
    ['/person/I1', "I'm not sure"],
  ])
  children()[1].addEventListener('click', event => event.preventDefault())
  children()[1].click()
  const kept = guestAnchors({anchors, branches})
  expect(rememberedStart(guest.auth, kept)).toEqual({
    choice: 'aster',
    branch: 'other',
  })
  // A card that is gone leaves no pick behind.
  expect(rememberedStart(guest.auth, kept.slice(1))).toBeNull()
  aster.click()
  await home.updateComplete
  expect(children()).toEqual([])
  sessionStorage.clear()
})
