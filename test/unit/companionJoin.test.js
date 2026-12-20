import {afterEach, expect, it, vi} from 'vitest'
import {GrampsJs} from '../../src/GrampsJs.js'
import {__APIHOST__} from '../../src/api.js'
import {resendDelay} from '../../src/companionJoin.js'
import {
  LOADING_STATE_INITIAL,
  LOADING_STATE_READY,
  LOADING_STATE_UNAUTHORIZED,
  selectPreReadyView,
} from '../../src/routing.js'
import {mount, reply} from './companionFixtures.js'

const token = 'A'.repeat(43)
const verification = 'B'.repeat(43)
const password = 'Synthetic-password'
const requestFields = {
  display_name: 'Aster Finch',
  email: 'aster@example.test',
  intro: 'A synthetic introduction.',
  website: '',
}
const session = {
  access_token: 'synthetic-access',
  refresh_token: 'synthetic-refresh',
}
const body = (fetch, index) => JSON.parse(fetch.mock.calls[index][1].body)
const shown = (view, copy) =>
  vi.waitFor(() => expect(view.renderRoot.textContent).toContain(copy))
const getForm = view => view.renderRoot.querySelector('form')

afterEach(() => {
  document.body.replaceChildren()
  localStorage.clear()
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  window.history.replaceState(null, '', '/')
})

function open(mode, options = {}) {
  const {bearer = mode === 'verify' ? verification : token, fetch = vi.fn()} =
    options
  vi.stubGlobal('fetch', fetch)
  const link = {mode, token: bearer}
  const view = mount('grampsjs-join', {link})
  return {view, link, fetch}
}

function fill(form, fields) {
  Object.entries(fields).forEach(([key, value]) => {
    form.elements[key].value = value
  })
}

it.each([
  LOADING_STATE_INITIAL,
  LOADING_STATE_READY,
  LOADING_STATE_UNAUTHORIZED,
])('routes join before login redirects in loading state %s', state => {
  expect(
    selectPreReadyView(state, {
      page: 'join',
      frontendConfig: {loginRedirect: '/external-login'},
    })
  ).toEqual({view: 'join'})
})

it.each(['/join', '/join/verify'])(
  'captures %s fragments, scrubs history and invalidates the old context',
  path => {
    window.history.replaceState(null, '', `${path}?unexpected=1#${token}`)
    const app = {
      _disableEditMode: vi.fn(),
      _closeDrawer: vi.fn(),
      _updateAppState(state) {
        Object.assign(this, state)
      },
    }
    const load = GrampsJs.prototype._loadPage.bind(app)
    load(path)
    const link = app._joinLink
    expect(link.token).toBe(token)
    expect(
      window.location.pathname + window.location.search + window.location.hash
    ).toBe(path)
    expect(JSON.stringify(app.path)).not.toContain(token)
    window.history.replaceState(null, '', path)
    load(path)
    expect(link).toMatchObject({active: false, token: ''})
    expect(app._joinLink.token).toBe('')
    load('/')
    expect(app._joinLink).toBeNull()
  }
)

it.each(['', 'synthetic-invalid'])(
  'shows only the invitation message for %j',
  async bearer => {
    const {view, fetch, link} = open('request', {bearer})
    await shown(view, 'Access is by invitation.')
    expect(view.renderRoot.querySelector('main').textContent.trim()).toBe(
      'Access is by invitation.'
    )
    expect(view.hasAttribute('link')).toBe(false)
    expect(link.token).toBe('')
    expect(fetch).not.toHaveBeenCalled()
  }
)

it.each(['request', 'verify'])(
  'shows a generic unavailable state for a refused %s link',
  async mode => {
    const fetch = vi.fn(() => reply({message: 'private detail'}, 410))
    const {view} = open(mode, {fetch})
    await shown(
      view,
      mode === 'request'
        ? 'Access is by invitation.'
        : "This link can't be used."
    )
    expect(view.renderRoot.textContent).not.toContain('private detail')
    expect(fetch.mock.calls[0][0]).toBe(
      `/companion/api/join/${mode === 'verify' ? 'verify/' : ''}inspect`
    )
  }
)

it('shows a checking state and ignores a result for a replaced token', async () => {
  let release
  const fetch = vi
    .fn()
    .mockImplementationOnce(
      () =>
        new Promise(resolve => {
          release = resolve
        })
    )
    .mockImplementationOnce(() => reply({available: true}))
  const {view} = open('request', {fetch})
  await shown(view, 'Checking your link…')
  view.link = {mode: 'verify', token: verification}
  await shown(view, 'Set your password')
  release(await reply({error: 'join_unavailable'}, 410))
  await vi.waitFor(() => expect(getForm(view).elements.password).toBeTruthy())
})

it('renders the offline inspection error and allows a manual retry', async () => {
  const fetch = vi
    .fn()
    .mockRejectedValueOnce(new TypeError('offline'))
    .mockImplementationOnce(() => reply({available: true}))
  const {view} = open('request', {fetch})
  await shown(view, 'Please reconnect and try again.')
  view.renderRoot.querySelector('md-outlined-button').click()
  await shown(view, 'Join the family tree')
  expect(fetch).toHaveBeenCalledTimes(2)
})

it('validates inline, submits once with Enter, and permits resend only after ten minutes', async () => {
  const fetch = vi
    .fn()
    .mockImplementationOnce(() =>
      reply({available: true, private: 'discard me'})
    )
    .mockImplementation(() => reply({status: 'check_email'}, 202))
  const {view} = open('request', {fetch})
  await shown(view, 'Join the family tree')
  const form = getForm(view)
  expect(view.renderRoot.activeElement?.tagName).toBe('H1')
  expect(form.elements.website.type).toBe('hidden')
  expect(form.elements.email.autocomplete).toBe('email')
  fill(form, {display_name: ' ', email: 'broken', intro: '🌳'.repeat(501)})
  form.elements.intro.dispatchEvent(new Event('input', {bubbles: true}))
  form.requestSubmit()
  await shown(view, '501 of 500 characters')
  expect(view.renderRoot.textContent).toContain(
    'Enter your name (up to 100 characters).'
  )
  expect(view.renderRoot.textContent).toContain('Enter a valid email address.')
  expect(view.renderRoot.textContent).toContain('Use 500 characters or fewer.')
  expect(fetch).toHaveBeenCalledTimes(1)

  fill(form, requestFields)
  vi.spyOn(view, '_sendRequest')
  const schedule = vi.spyOn(globalThis, 'setTimeout')
  form.elements.email.dispatchEvent(
    new KeyboardEvent('keydown', {key: 'Enter', bubbles: true})
  )
  form.requestSubmit()
  await shown(view, 'Check your email.')
  expect(view._sendRequest).toHaveBeenCalledOnce()
  expect(view.renderRoot.querySelector('#resend')).toBeNull()
  expect(view.renderRoot.textContent).toContain(
    'If you can join, a link will arrive shortly.'
  )
  expect(view.renderRoot.textContent).not.toContain(requestFields.email)
  expect(fetch.mock.calls.map(([url]) => url)).toEqual([
    '/companion/api/join/inspect',
    '/companion/api/join/request',
  ])
  expect(body(fetch, 0)).toEqual({token})
  expect(body(fetch, 1)).toEqual({token, ...requestFields})
  for (const [, options] of fetch.mock.calls) {
    expect(options).toMatchObject({
      method: 'POST',
      redirect: 'error',
      cache: 'no-store',
      referrerPolicy: 'no-referrer',
      credentials: 'omit',
    })
    expect(options.headers.Authorization).toBeUndefined()
  }
  const [onDelay] = schedule.mock.calls.find(
    ([, delay]) => delay === resendDelay
  )
  onDelay()
  await view.updateComplete
  view.renderRoot.querySelector('#resend').click()
  await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(3))
  expect(body(fetch, 2)).toEqual(body(fetch, 1))
  await vi.waitFor(() =>
    expect(view.renderRoot.querySelector('#resend')).toBeNull()
  )
})

it.each([
  [422, {field: 'email'}, 'Enter a valid email address.'],
  [429, {error: 'try_later'}, 'Too many attempts. Please try later.'],
  [
    429,
    {error: 'mail_limit'},
    "We've reached today's email limit. Please try tomorrow.",
  ],
  [403, {}, "This action isn't available."],
  [413, {}, 'Shorten your entry.'],
  [503, {}, 'Service unavailable. Try later.'],
  [410, {}, 'Access is by invitation.'],
])(
  'shows a local message for sign-up status %s %j',
  async (status, payload, message) => {
    const fetch = vi
      .fn()
      .mockImplementationOnce(() => reply({available: true}))
      .mockImplementationOnce(() =>
        reply({...payload, message: 'raw server text'}, status)
      )
    const {view} = open('request', {fetch})
    await shown(view, 'Join the family tree')
    fill(getForm(view), requestFields)
    getForm(view).requestSubmit()
    await shown(view, message)
    expect(view.renderRoot.textContent).not.toContain('raw server text')
    expect(fetch).toHaveBeenCalledTimes(2)
  }
)

it('blocks verification when an account is already signed in', async () => {
  localStorage.setItem('refresh_token', 'another-session')
  const {view, fetch, link} = open('verify')
  await shown(view, 'Sign out and reopen the link to continue.')
  expect(fetch).not.toHaveBeenCalled()
  expect(link.token).toBe('')
})

it('allows a refused password to be changed, then signs in once', async () => {
  const fetch = vi
    .fn()
    .mockImplementationOnce(() => reply({available: true}))
    .mockImplementationOnce(() => reply({message: 'internal'}, 422))
    .mockImplementationOnce(() => reply({username: 'join-synthetic'}))
    .mockImplementationOnce(() => reply(session))
  const {view, link} = open('verify', {fetch})
  await shown(view, 'Set your password')
  const form = getForm(view)
  expect(form.elements.password.autocomplete).toBe('new-password')
  fill(form, {password, confirmation: 'other'})
  form.requestSubmit()
  await shown(view, "Passwords don't match.")
  expect(fetch).toHaveBeenCalledTimes(1)
  fill(form, {confirmation: password})
  form.requestSubmit()
  await shown(view, 'Choose a different password.')
  const signedIn = vi.fn()
  view.addEventListener('join:signed-in', signedIn)
  fill(form, {password: `${password}2`, confirmation: `${password}2`})
  form.requestSubmit()
  form.requestSubmit()
  await shown(view, 'Your account is ready.')
  expect(signedIn).toHaveBeenCalledOnce()
  expect(fetch.mock.calls.map(([url]) => url)).toEqual([
    '/companion/api/join/verify/inspect',
    '/companion/api/join/verify/redeem',
    '/companion/api/join/verify/redeem',
    `${__APIHOST__}/api/token/`,
  ])
  expect(body(fetch, 2)).toEqual({
    token: verification,
    password: `${password}2`,
  })
  expect(body(fetch, 3)).toEqual({
    username: 'join-synthetic',
    password: `${password}2`,
  })
  expect(link.token).toBe('')
  expect(localStorage.getItem('access_token')).toBe(session.access_token)
})

it.each([
  ['fall back', () => reply({}, 401), 'Your password is set. Sign in with it.'],
  ['spent token', null, "This link can't be used."],
])(
  'shows the verification outcome for %s',
  async (_case, loginResponse, message) => {
    const fetch = vi
      .fn()
      .mockImplementationOnce(() => reply({available: true}))
      .mockImplementationOnce(() =>
        loginResponse ? reply({username: 'join-synthetic'}) : reply({}, 410)
      )
    if (loginResponse) fetch.mockImplementationOnce(loginResponse)
    const {view, link} = open('verify', {fetch})
    await shown(view, 'Set your password')
    fill(getForm(view), {password, confirmation: password})
    getForm(view).requestSubmit()
    await shown(view, message)
    expect(link.token).toBe('')
    expect(getForm(view)).toBeNull()
    if (loginResponse)
      expect(view.renderRoot.textContent).toContain('join-synthetic')
  }
)

it.each(['another account', 'navigation'])(
  'never stores late sign-in tokens after %s',
  async reason => {
    let release
    const fetch = vi
      .fn()
      .mockImplementationOnce(() => reply({available: true}))
      .mockImplementationOnce(() => reply({username: 'join-synthetic'}))
      .mockImplementationOnce(
        () =>
          new Promise(resolve => {
            release = resolve
          })
      )
    const {view, link} = open('verify', {fetch})
    const signedIn = vi.fn()
    view.addEventListener('join:signed-in', signedIn)
    await shown(view, 'Set your password')
    fill(getForm(view), {password, confirmation: password})
    getForm(view).requestSubmit()
    await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(3))
    if (reason === 'navigation') {
      link.active = false
      view.remove()
    } else {
      localStorage.setItem('access_token', 'another-session')
    }
    release(await reply(session))
    if (reason === 'another account')
      await shown(view, 'Sign out and reopen the link to continue.')
    await new Promise(resolve => setTimeout(resolve, 0))
    expect(signedIn).not.toHaveBeenCalled()
    expect(localStorage.getItem('access_token')).toBe(
      reason === 'navigation' ? null : 'another-session'
    )
  }
)
