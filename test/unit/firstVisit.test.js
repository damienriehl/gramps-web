import {afterEach, expect, it, vi} from 'vitest'
import {Auth, apiGetTokens} from '../../src/api.js'
import {GrampsJs} from '../../src/GrampsJs.js'
import {LOADING_STATE_READY, pageTitleParts} from '../../src/routing.js'
import {appState, item, mount, reply} from './companionFixtures.js'

const relative = {
  handle: 'P-102',
  profile: {name_given: 'Judith', name_surname: 'Rowan'},
}

afterEach(() => {
  document.body.replaceChildren()
  localStorage.clear()
  window.history.replaceState(null, '', '/')
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

const throttle = (retryAfter = '2') =>
  new Response(JSON.stringify({error: {type: 'rate_limited'}}), {
    status: 429,
    headers: {'Retry-After': retryAfter},
  })

async function openInvite(fetch) {
  vi.stubGlobal('fetch', fetch)
  const view = mount('grampsjs-invite', {token: 'fixture invitation'})
  await vi.waitFor(() =>
    expect(view.renderRoot.querySelector('h1')).toBeTruthy()
  )
  return view.renderRoot
}

it.each([
  ['invitation_used', "You've already set up your account."],
  [
    'invitation_expired',
    'This link has expired. Reply to the email it came in and ask for a new one.',
  ],
  [
    'invitation_declined',
    'This invitation was declined. If that was a mistake, reply to the email it came in.',
  ],
  [
    'invitation_unavailable',
    'Reply to the email it came in and ask for a new one.',
  ],
])('shows holder-safe advice for %s', async (type, message) => {
  const root = await openInvite(
    vi.fn(() => reply({error: {type, message: 'Private fixture'}}, 410))
  )
  expect(root.textContent).toContain(message)
  expect(root.textContent).not.toContain('Private fixture')
  if (type === 'invitation_used') {
    expect(
      root
        .querySelector('md-filled-button[href="/login?signin=1"]')
        .textContent.trim()
    ).toBe('Sign in')
    expect(
      root.querySelector('[href="/login?reset=1"]').textContent.trim()
    ).toBe('Lost password?')
  }
})

it('requires confirmation before declining and can return without a request', async () => {
  const fetch = vi
    .fn()
    .mockImplementationOnce(() => reply({person: {name: 'Judith Rowan'}}))
    .mockImplementationOnce(() => reply({declined: true}))
  const root = await openInvite(fetch)
  const button = text =>
    [...root.querySelectorAll('md-filled-button, md-outlined-button')].find(
      el => el.textContent.trim() === text
    )
  root.querySelector('#no').click()
  await vi.waitFor(() =>
    expect(root.textContent).toContain(
      "Not you? We'll tell the family this link reached the wrong person."
    )
  )
  expect(fetch).toHaveBeenCalledTimes(1)
  button('Go back').click()
  await vi.waitFor(() => expect(root.querySelector('#no')).toBeTruthy())
  root.querySelector('#no').click()
  await vi.waitFor(() => expect(button("Yes, it's not me")).toBeTruthy())
  button("Yes, it's not me").click()
  await vi.waitFor(() => expect(root.textContent).toContain('Thank you.'))
  expect(fetch).toHaveBeenCalledTimes(2)
})

it('shows waiting on a limited invite, honors Retry-After and stops after five retries', async () => {
  vi.useFakeTimers()
  const fetch = vi.fn(() => Promise.resolve(throttle()))
  vi.stubGlobal('fetch', fetch)
  const view = mount('grampsjs-invite', {token: 'fixture invitation'})
  await vi.advanceTimersByTimeAsync(1999)
  expect(view.renderRoot.textContent).toContain('One moment, please.')
  expect(fetch).toHaveBeenCalledTimes(1)
  await vi.advanceTimersByTimeAsync(8001)
  expect(fetch).toHaveBeenCalledTimes(6)
  expect(view.renderRoot.textContent).toContain(
    'The site is busy. Please try again in a minute.'
  )
  expect(view.renderRoot.textContent).not.toContain("can't be used")
})

it('retries sign-in at the Retry-After date', async () => {
  vi.useFakeTimers()
  const now = new Date('2026-12-22T12:00:00Z')
  vi.setSystemTime(now)
  const fetch = vi
    .fn()
    .mockResolvedValueOnce(throttle('Tue, 22 Dec 2026 12:00:04 GMT'))
    .mockImplementationOnce(() =>
      reply({
        access_token: 'fixture access value',
        refresh_token: 'fixture refresh value',
      })
    )
  vi.stubGlobal('fetch', fetch)
  const login = apiGetTokens(
    'relative@example.invalid',
    'fixture password value'
  )
  await vi.advanceTimersByTimeAsync(3999)
  expect(fetch).toHaveBeenCalledTimes(1)
  await vi.advanceTimersByTimeAsync(1)
  expect(fetch).toHaveBeenCalledTimes(2)
  await expect(login).resolves.toEqual({})
})

it('retries redemption with jitter, then retries automatic sign-in without redeeming again', async () => {
  vi.useFakeTimers()
  vi.spyOn(Math, 'random').mockReturnValue(0.5)
  const fetch = vi
    .fn()
    .mockImplementationOnce(() => reply({person: {name: 'Judith Rowan'}}))
    .mockResolvedValueOnce(new Response(null, {status: 429}))
    .mockImplementationOnce(() => reply({username: 'fixture relative'}))
    .mockResolvedValueOnce(throttle('1'))
    .mockImplementationOnce(() =>
      reply({
        access_token: 'fixture access value',
        refresh_token: 'fixture refresh value',
      })
    )
  vi.stubGlobal('fetch', fetch)
  const view = mount('grampsjs-invite', {token: 'fixture invitation'})
  const signedIn = vi.fn()
  view.addEventListener('invite:signed-in', signedIn)
  await vi.advanceTimersByTimeAsync(0)
  const root = view.renderRoot
  root.querySelector('#yes').click()
  await view.updateComplete
  const form = root.querySelector('form')
  form.elements.password.value = 'fixture password value'
  form.elements.confirmation.value = 'fixture password value'
  form.requestSubmit()
  await vi.advanceTimersByTimeAsync(1499)
  expect(fetch).toHaveBeenCalledTimes(2)
  expect(root.textContent).toContain('One moment, please.')
  await vi.advanceTimersByTimeAsync(1)
  expect(fetch).toHaveBeenCalledTimes(4)
  expect(root.textContent).toContain('One moment, please.')
  await vi.advanceTimersByTimeAsync(1000)
  expect(signedIn).toHaveBeenCalledOnce()
  expect(
    fetch.mock.calls.map(
      ([url]) => new URL(url, window.location.origin).pathname
    )
  ).toEqual([
    '/companion/api/invitations/inspect',
    '/companion/api/invitations/redeem',
    '/companion/api/invitations/redeem',
    '/api/token/',
    '/api/token/',
  ])
})

it('does five retries for a refresh after a 401, including an interval beyond the network deadline', async () => {
  vi.useFakeTimers()
  localStorage.setItem('access_token', 'fixture old access')
  localStorage.setItem('refresh_token', 'fixture refresh value')
  const fetch = vi.fn(() => Promise.resolve(throttle('20')))
  vi.stubGlobal('fetch', fetch)
  const auth = new Auth()
  const refreshing = auth
    .getValidAccessToken(true, auth.accessToken)
    .catch(error => error)
  await vi.advanceTimersByTimeAsync(19999)
  expect(fetch).toHaveBeenCalledTimes(1)
  await vi.advanceTimersByTimeAsync(80001)
  expect(fetch).toHaveBeenCalledTimes(6)
  expect(await refreshing).toMatchObject({status: 429})
})

it('reads back the relationship before sending a plain introduction', async () => {
  const fetch = vi.fn(() =>
    reply({introduction: {id: 'intro-2', state: 'open'}}, 201)
  )
  vi.stubGlobal('fetch', fetch)
  const view = mount('grampsjs-view-identity', {
    active: true,
    appState: {...appState, identity: {verified_link: false}},
  })
  await view.updateComplete
  const root = view.renderRoot
  root.querySelector('#not-there').click()
  await view.updateComplete
  root.querySelector('grampsjs-form-select-object').dispatchEvent(
    new CustomEvent('select-object:changed', {
      detail: {objects: [{object: relative}]},
    })
  )
  await view.updateComplete
  expect(root.querySelector('legend').textContent.trim()).toBe(
    'Judith Rowan is my:'
  )
  const form = root.querySelector('form')
  expect(
    [...form.querySelectorAll('input[name=relation]')].map(el =>
      el.closest('label').textContent.trim()
    )
  ).toEqual([
    'Mother',
    'Father',
    'Son',
    'Daughter',
    'Husband',
    'Wife',
    'Brother',
    'Sister',
    'Other relative',
  ])
  form.querySelector('[value=mother]').click()
  form.elements.name.value = 'Morgan'
  form.elements.last_name.value = 'Rowan'
  form.requestSubmit()
  await view.updateComplete
  expect(fetch).not.toHaveBeenCalled()
  expect(root.textContent).toContain('Judith Rowan is my mother.')
  root.querySelector('#confirm-relationship').click()
  await vi.waitFor(() => expect(fetch).toHaveBeenCalledOnce())
  expect(fetch.mock.calls[0][0]).toBe('/companion/api/me/introductions')
  expect(JSON.parse(fetch.mock.calls[0][1].body)).toEqual({
    relative: relative.handle,
    relation: 'mother',
    name: 'Morgan Rowan',
    birth_year: null,
    note: null,
  })
  await vi.waitFor(() =>
    expect(root.textContent).toContain(
      "Thank you. We'll add you to the tree. You can look around now."
    )
  )
})

it('uses the configured title or the family-tree sign-in heading', async () => {
  vi.stubGlobal('grampsjsConfig', {})
  vi.stubGlobal(
    'fetch',
    vi.fn(() => reply({}, 404))
  )
  const view = mount('grampsjs-login')
  await view.updateComplete
  expect(view.renderRoot.querySelector('h2').textContent.trim()).toBe(
    'Sign in to the family tree'
  )
  view.appState = {
    ...appState,
    treeConfig: {'frontend.appTitle': 'The Rowan Family'},
  }
  await view.updateComplete
  expect(view.renderRoot.querySelector('h2').textContent.trim()).toBe(
    'Sign in to The Rowan Family'
  )
})

it.each(['signin', 'reset'])(
  'opens the invitation %s form when a different account is signed in',
  form => {
    window.history.replaceState(null, '', `/login?${form}=1`)
    const root = {
      appState: {...appState, path: {page: 'login', pageId: ''}},
      loadingState: LOADING_STATE_READY,
      _renderLogin: vi.fn(),
      _metadataConfirmed: true,
      _isPasswordReset: GrampsJs.prototype._isPasswordReset,
      _isInvitationAuthRoute: GrampsJs.prototype._isInvitationAuthRoute,
    }
    GrampsJs.prototype.renderContent.call(root)
    expect(root._renderLogin).toHaveBeenCalledOnce()
    expect(root._isPasswordReset()).toBe(form === 'reset')
  }
)

it('uses the loaded person name as the last app bar breadcrumb', () => {
  expect(
    pageTitleParts({page: 'person', pageId: 'I0001'}, 'Judith Rowan').at(-1)
  ).toEqual({
    title: 'Judith Rowan',
    literal: true,
  })
})

it('shows the reason and single-agreement status in the voting card', async () => {
  const view = mount('grampsjs-companion-overlays', {
    items: [
      item({
        state: 'tentative',
        source: 'I found the birth register.',
        actions: ['agree'],
      }),
    ],
  })
  await view.updateComplete
  expect(view.renderRoot.textContent).toContain(
    'How they know: I found the birth register.'
  )
  expect(view.renderRoot.textContent).toContain(
    '1 relative agrees. One more is needed.'
  )
})

it('places the sibling advice with the full-width dialog content', async () => {
  const view = mount('grampsjs-companion-actions', {
    item: item({actions: ['accept']}),
    parentPlacement: {
      slot: 'mother',
      children_detail: [{name: 'Morgan Rowan'}],
      token: 'fixture placement',
    },
  })
  await view.updateComplete
  view.renderRoot.querySelector('[data-action=accept]').click()
  await view.updateComplete
  const advice = view.renderRoot.querySelector('.placement-guidance')
  expect(advice.closest('[slot]').slot).toBe('content')
})

it.each([
  [
    'identity',
    'grampsjs-view-identity',
    '#not-there',
    '#search-heading',
    {...appState, identity: {verified_link: false}},
  ],
  [
    'review',
    'grampsjs-view-review',
    '.queue-row',
    '.queue-row[aria-pressed=false]',
    {...appState, permissions: {canEdit: true}},
  ],
])(
  'browser Back returns one step in %s',
  async (path, tag, forward, back, state) => {
    vi.stubGlobal(
      'fetch',
      vi.fn(url => {
        if (url.includes('/queue?')) return reply({items: [item()], counts: {}})
        if (url.endsWith('/me')) return reply({role: 3})
        return reply({item: item(), context: {}, checks: []})
      })
    )
    window.history.replaceState(null, '', '/' + path)
    const view = mount(tag, {active: true, appState: state})
    const root = view.renderRoot
    await vi.waitFor(() => expect(root.querySelector(forward)).toBeTruthy())
    const entries = window.history.length
    root.querySelector(forward).click()
    await view.updateComplete
    expect(window.history.length).toBe(entries + 1)
    expect(root.querySelector(back)).toBeNull()
    window.history.back()
    await vi.waitFor(() => expect(root.querySelector(back)).toBeTruthy())
  }
)

it('explains the invitation minimum before typing and submits exactly eight characters', async () => {
  const fetch = vi.fn(url =>
    url.endsWith('/inspect')
      ? reply({person: {name: 'Judith Rowan'}})
      : reply({error: 'invitation_unavailable'}, 410)
  )
  vi.stubGlobal('fetch', fetch)
  const view = mount('grampsjs-invite', {token: 'fixture invitation'})
  const root = view.renderRoot
  await vi.waitFor(() => expect(root.querySelector('#yes')).toBeTruthy())
  root.querySelector('#yes').click()
  await view.updateComplete
  const form = root.querySelector('form')
  const {password, confirmation} = form.elements
  expect(password.value).toBe('')
  expect(
    root
      .getElementById(password.getAttribute('aria-describedby'))
      ?.textContent.trim()
  ).toBe('Use at least 8 characters.')
  password.value = 'example'
  confirmation.value = password.value
  confirmation.dispatchEvent(new Event('input', {bubbles: true}))
  form.requestSubmit()
  expect(fetch).toHaveBeenCalledOnce()
  expect(password.validationMessage).toBe('Use at least 8 characters.')
  password.value = 'examples'
  confirmation.value = password.value
  confirmation.dispatchEvent(new Event('input', {bubbles: true}))
  form.requestSubmit()
  await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(2))
  expect(JSON.parse(fetch.mock.lastCall[1].body).password).toBe('examples')
})
