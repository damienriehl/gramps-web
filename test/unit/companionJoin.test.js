import {afterEach, expect, it, vi} from 'vitest'
import english from '../../lang/en.json'
import {GrampsJs} from '../../src/GrampsJs.js'
import {__APIHOST__} from '../../src/api.js'
import {resendDelay} from '../../src/companionJoin.js'
import {
  LOADING_STATE_INITIAL,
  LOADING_STATE_READY,
  LOADING_STATE_UNAUTHORIZED,
  selectPreReadyView,
} from '../../src/routing.js'
import {ensureStorage, storageIsTemporary} from '../../src/storageFallback.js'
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
const AUTH_SESSION_KEY = 'grampsjs_auth_session'
const saved = () => JSON.parse(localStorage.getItem(AUTH_SESSION_KEY))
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
  const {
    bearer = mode === 'verify' ? verification : token,
    fetch = vi.fn(),
    history = {},
  } = options
  window.history.replaceState(
    {join: {token: bearer, ...history}},
    '',
    mode === 'verify' ? '/join/verify' : '/join'
  )
  vi.stubGlobal('fetch', fetch)
  const link = {mode, token: bearer}
  const view = mount('grampsjs-join', {link})
  return {view, link, fetch}
}

function fill(form, {display_name: name, ...fields}) {
  const [first, last = ''] = name?.split(' ') ?? []
  Object.entries({
    ...fields,
    ...(name === undefined ? {} : {display_name: first, last_name: last}),
  }).forEach(([key, value]) => {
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

function rootApp() {
  return {
    _disableEditMode: vi.fn(),
    _closeDrawer: vi.fn(),
    _updateAppState(state) {
      Object.assign(this, state)
    },
  }
}

it.each([
  ['/join', 'request'],
  ['/join/', 'request'],
  ['/join/verify', 'verify'],
  ['/join/answer', 'answer'],
])('takes the token for %s out of the address bar', (path, mode) => {
  // Facebook adds its own query parameter to outgoing links.
  window.history.replaceState(null, '', `${path}?fbclid=synthetic#${token}`)
  const app = rootApp()
  const load = GrampsJs.prototype._loadPage.bind(app)
  load(path)
  expect(app._joinLink).toEqual({mode, token})
  expect(window.location.href).not.toContain(token)
  expect(
    window.location.pathname + window.location.search + window.location.hash
  ).toBe(path)
  expect(JSON.stringify(app.path)).not.toContain(token)
  expect(JSON.stringify({...localStorage})).not.toContain(token)
  load('/')
  expect(app._joinLink).toBeNull()
})

it.each([
  '?fbclid=IwAR0-synthetic_value',
  '?fbclid=a&utm_source=facebook&utm_medium=social&mibextid=x',
  '?token=wrong&join=no&%F0%9F%8E%84=1&&=',
  '?',
])('ignores and removes unknown query parameters: %s', search => {
  for (const [path, mode, bearer] of [
    ['/join', 'request', token],
    ['/join/verify', 'verify', verification],
  ]) {
    window.history.replaceState(null, '', `${path}${search}#${bearer}`)
    const app = rootApp()
    GrampsJs.prototype._loadPage.call(app, path)
    expect(app._joinLink).toEqual({mode, token: bearer})
    expect(window.location.search + window.location.hash).toBe('')
    expect(window.location.pathname).toBe(path)
    expect(window.location.href).not.toContain('?')
  }
})

it('reads the token again after a reload without using storage', () => {
  window.history.replaceState(null, '', `/join/verify#${verification}`)
  GrampsJs.prototype._loadPage.call(rootApp(), '/join/verify')
  const reloaded = rootApp()
  GrampsJs.prototype._loadPage.call(reloaded, '/join/verify')
  expect(reloaded._joinLink).toEqual({mode: 'verify', token: verification})
  expect(localStorage).toHaveLength(0)
})

it('replaces a remembered token when a new link opens', () => {
  window.history.replaceState(
    {join: {token, sent: true}},
    '',
    `/join#${'C'.repeat(43)}`
  )
  const app = rootApp()
  GrampsJs.prototype._loadPage.call(app, '/join')
  expect(app._joinLink.token).toBe('C'.repeat(43))
  expect(window.history.state.join).toEqual({token: 'C'.repeat(43)})
})

it.each(['', 'synthetic-invalid'])(
  'shows only the invitation message for %j',
  async bearer => {
    const {view, fetch, link} = open('request', {bearer})
    await shown(view, 'Access is by invitation.')
    expect(
      view.renderRoot
        .querySelector('main')
        .textContent.trim()
        .replace(/\s+/g, ' ')
    ).toBe(
      'Access is by invitation. If this link came from the family group, ask a family admin for a new one.'
    )
    expect(view.hasAttribute('link')).toBe(false)
    expect(link.token).toBe(bearer)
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
  view.renderRoot.querySelector('md-filled-button').click()
  await shown(view, 'Join the family tree')
  expect(fetch).toHaveBeenCalledTimes(2)
})

it('validates inline, submits once with Enter, and permits resend only after two minutes', async () => {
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
    'Enter your first and last name.'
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
  expect(view.renderRoot.textContent).toContain('No email after two minutes?')
  expect(resendDelay).toBe(120000)
  expect(view.renderRoot.textContent).toContain(requestFields.email)
  expect(window.history.state.join).toEqual({token, sent: true})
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
  const {view, fetch} = open('verify')
  await shown(view, "You're already signed in.")
  expect(fetch).not.toHaveBeenCalled()
  expect(getForm(view)).toBeNull()
})

it('allows a refused password to be changed, then signs in once', async () => {
  const fetch = vi
    .fn()
    .mockImplementationOnce(() => reply({available: true}))
    .mockImplementationOnce(() => reply({message: 'internal'}, 422))
    .mockImplementationOnce(() =>
      reply({username: 'join-synthetic', status: 'member'})
    )
    .mockImplementationOnce(() => reply(session))
  const {view, link} = open('verify', {fetch})
  await shown(view, 'Set your password')
  const form = getForm(view)
  expect(form.elements.password.autocomplete).toBe('new-password')
  fill(form, {password: 'short', confirmation: 'short'})
  form.requestSubmit()
  await vi.waitFor(() =>
    expect(
      view.renderRoot.querySelector('#password-error').textContent
    ).toContain('Use at least 8 characters.')
  )
  fill(form, {password, confirmation: 'other'})
  form.requestSubmit()
  await shown(view, 'Passwords do not match.')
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
  expect(window.history.state.join).toBeUndefined()
  expect(saved().accessToken).toBe(session.access_token)
})

it.each([
  [
    'fall back',
    () => reply({}, 401),
    'Sign in with your email address and the password you just chose.',
  ],
  ['spent token', null, "This link can't be used."],
])(
  'shows the verification outcome for %s',
  async (_case, loginResponse, message) => {
    const fetch = vi
      .fn()
      .mockImplementationOnce(() => reply({available: true}))
      .mockImplementationOnce(() =>
        loginResponse
          ? reply({username: 'join-synthetic', status: 'member'})
          : reply({}, 410)
      )
    if (loginResponse) fetch.mockImplementationOnce(loginResponse)
    const {view, link} = open('verify', {fetch})
    await shown(view, 'Set your password')
    fill(getForm(view), {password, confirmation: password})
    getForm(view).requestSubmit()
    await shown(view, message)
    expect(link.token).toBe('')
    expect(getForm(view)).toBeNull()
    expect(window.history.state.join).toBeUndefined()
    expect(view.renderRoot.textContent).not.toContain('join-synthetic')
    expect(
      view.renderRoot.querySelector('md-filled-button').getAttribute('href')
    ).toBe('/login?signin=1')
  }
)

it.each(['another account', 'navigation'])(
  'never stores late sign-in tokens after %s',
  async reason => {
    let release
    const fetch = vi
      .fn()
      .mockImplementationOnce(() => reply({available: true}))
      .mockImplementationOnce(() =>
        reply({username: 'join-synthetic', status: 'member'})
      )
      .mockImplementationOnce(
        () =>
          new Promise(resolve => {
            release = resolve
          })
      )
    const {view} = open('verify', {fetch})
    const signedIn = vi.fn()
    view.addEventListener('join:signed-in', signedIn)
    await shown(view, 'Set your password')
    fill(getForm(view), {password, confirmation: password})
    getForm(view).requestSubmit()
    await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(3))
    if (reason === 'navigation') {
      view.remove()
    } else {
      localStorage.setItem('access_token', 'another-session')
    }
    release(await reply(session))
    if (reason === 'another account')
      await shown(view, "You're already signed in.")
    await new Promise(resolve => setTimeout(resolve, 0))
    expect(signedIn).not.toHaveBeenCalled()
    expect(saved()).toBeNull()
  }
)

const recognized =
  "We check that everyone here is family. If we already know your email, you're in right away. Otherwise we'll confirm you first."

it.each([true, false])(
  'explains the review step when approval_required is %s',
  async approval => {
    const fetch = vi.fn(() =>
      reply({available: true, approval_required: approval})
    )
    const {view} = open('request', {fetch})
    await shown(view, 'Join the family tree')
    const {textContent} = view.renderRoot
    const label = view.renderRoot.querySelector('label[for="intro"]')
    expect(label.textContent).toContain(
      approval ? 'How do you fit into the family?' : 'Who are you in the tree?'
    )
    expect(label.textContent).toContain('(optional)')
    expect(textContent.includes(recognized)).toBe(approval)
    expect(
      textContent.includes(
        "For example: your parents' or grandparents' names. Only the family admins can read it."
      )
    ).toBe(approval)
    expect(view.renderRoot.querySelector('select')).toBeNull()
    expect(fetch).toHaveBeenCalledOnce()
  }
)

it('shows the wait for an admin without attempting to sign in', async () => {
  const fetch = vi
    .fn()
    .mockImplementationOnce(() => reply({available: true}))
    .mockImplementationOnce(() =>
      reply({username: 'join-synthetic', status: 'pending'})
    )
  const {view, link} = open('verify', {fetch})
  const signedIn = vi.fn()
  view.addEventListener('join:signed-in', signedIn)
  await shown(view, 'Set your password')
  fill(getForm(view), {password, confirmation: password})
  getForm(view).requestSubmit()
  await shown(view, 'Your email is confirmed.')
  expect(view.renderRoot.textContent).toContain(
    "We'll confirm you, usually the same day. We'll email you as soon as you're in."
  )
  await new Promise(resolve => setTimeout(resolve, 0))
  expect(fetch.mock.calls.map(([url]) => url)).toEqual([
    '/companion/api/join/verify/inspect',
    '/companion/api/join/verify/redeem',
  ])
  expect(signedIn).not.toHaveBeenCalled()
  expect(view.renderRoot.querySelector('#stories')).toBeNull()
  expect(localStorage).toHaveLength(0)
  expect(link.token).toBe('')
  expect(window.history.state.join).toBeUndefined()
})

it('thanks a waiting person by name and tells two stories as plain text', async () => {
  const stories = [
    {
      title: '<img src=x onerror=alert(1)>',
      text: '<script>window.told = true</script>\nThey flew it for a week.',
      year: '1923',
      place: 'Larkmoor',
    },
    {title: 'The bell', text: 'Bea rang it.'},
    {title: 'One too many', text: 'Not shown.'},
  ]
  const fetch = vi
    .fn()
    .mockImplementationOnce(() => reply({available: true, email: 'a@b.test'}))
    .mockImplementationOnce(() =>
      reply({
        username: 'join-synthetic',
        status: 'pending',
        name: 'Aster Finch',
        stories,
      })
    )
  const {view} = open('verify', {fetch})
  await shown(view, 'Set your password')
  // a password manager saves the password under this address
  expect(view.renderRoot.querySelector('[autocomplete=username]').value).toBe(
    'a@b.test'
  )
  fill(getForm(view), {password, confirmation: password})
  getForm(view).requestSubmit()
  await shown(view, 'Thanks, Aster!')
  const root = view.renderRoot
  expect(root.textContent).toContain("We'll confirm you, usually the same day.")
  expect(root.querySelector('#stories h2').textContent).toBe('While you wait')
  const told = [...root.querySelectorAll('article')]
  expect(told).toHaveLength(2)
  expect(told[0].querySelector('h3').textContent).toBe(stories[0].title)
  expect(told[0].textContent).toContain('1923 · Larkmoor')
  expect(told[0].textContent).toContain('<script>window.told = true</script>')
  expect(root.querySelector('article img, article script')).toBeNull()
  expect(window.told).toBeUndefined()
  expect(told[1].querySelector('.hint')).toBeNull()
})

it('signs a Guest in like a Member', async () => {
  const fetch = vi
    .fn()
    .mockImplementationOnce(() => reply({available: true}))
    .mockImplementationOnce(() =>
      reply({username: 'join-synthetic', status: 'guest'})
    )
    .mockImplementationOnce(() => reply(session))
  const {view} = open('verify', {fetch})
  const signedIn = vi.fn()
  view.addEventListener('join:signed-in', signedIn)
  await shown(view, 'Set your password')
  fill(getForm(view), {password, confirmation: password})
  getForm(view).requestSubmit()
  await vi.waitFor(() => expect(signedIn).toHaveBeenCalledOnce())
})

it('does not sign in on an unknown sign-up status', async () => {
  const fetch = vi
    .fn()
    .mockImplementationOnce(() => reply({available: true}))
    .mockImplementationOnce(() =>
      reply({username: 'join-synthetic', status: 'synthetic'})
    )
  const {view} = open('verify', {fetch})
  await shown(view, 'Set your password')
  fill(getForm(view), {password, confirmation: password})
  getForm(view).requestSubmit()
  await shown(view, 'Service unavailable. Try later.')
  expect(fetch).toHaveBeenCalledTimes(2)
})

it('returns to a filled form to correct the email address', async () => {
  const fetch = vi
    .fn()
    .mockImplementationOnce(() => reply({available: true}))
    .mockImplementation(() => reply({status: 'check_email'}, 202))
  const {view} = open('request', {fetch})
  await shown(view, 'Join the family tree')
  fill(getForm(view), requestFields)
  getForm(view).requestSubmit()
  await shown(view, 'Check your email.')
  view.renderRoot.querySelector('#change-email').click()
  await shown(view, 'Join the family tree')
  expect(window.history.state.join.sent).toBe(false)
  const {elements} = getForm(view)
  expect([elements.display_name.value, elements.last_name.value]).toEqual([
    'Aster',
    'Finch',
  ])
  expect(elements.intro.value).toBe(requestFields.intro)
  elements.email.value = 'corrected@example.test'
  getForm(view).requestSubmit()
  await shown(view, 'corrected@example.test')
  expect(body(fetch, 2).email).toBe('corrected@example.test')
})

it('stays on the email step after a reload', async () => {
  const fetch = vi.fn(() => reply({available: true, approval_required: true}))
  const {view} = open('request', {fetch, history: {sent: true}})
  await shown(view, 'Check your email.')
  expect(view.renderRoot.querySelector('#resend')).toBeNull()
  view.renderRoot.querySelector('#change-email').click()
  await shown(view, recognized)
})

// While the link lets relatives in at once

const answers = (...bodies) => {
  const fetch = vi.fn()
  bodies.forEach(entry =>
    fetch.mockImplementationOnce(() => reply(...[entry].flat()))
  )
  return fetch
}

async function choosePassword(view) {
  await shown(view, 'Set your password')
  fill(getForm(view), {password, confirmation: password})
  getForm(view).requestSubmit()
}

it('asks for a name and an email, and says that nothing else follows', async () => {
  const fetch = answers(
    {available: true, approval_required: true, auto: true},
    [{status: 'check_email'}, 202]
  )
  const {view} = open('request', {fetch})
  await shown(
    view,
    "Enter your name and email. We'll email you a link. Open it, and you're in."
  )
  const form = getForm(view)
  expect(view.renderRoot.textContent).not.toMatch(/confirm|admin/i)
  expect(form.elements.shared_by).toBeUndefined()
  const {intro, ...fields} = requestFields
  fill(form, fields)
  form.requestSubmit()
  await shown(view, 'Check your email.')
  expect(body(fetch, 1)).toEqual({token, ...fields})
})

it('takes a new Member straight to "Which one is you?"', async () => {
  const {view} = open('verify', {
    fetch: answers(
      {available: true},
      {username: 'join-synthetic', status: 'member', person: false},
      session
    ),
  })
  const signedIn = vi.fn()
  view.addEventListener('join:signed-in', signedIn)
  await choosePassword(view)
  await vi.waitFor(() => expect(signedIn).toHaveBeenCalledOnce())
  expect(signedIn.mock.calls[0][0].detail).toEqual({unlinked: true})
  const assign = vi.fn()
  vi.stubGlobal('location', {assign})
  await GrampsJs.prototype._finishInvitationLogin.call(
    {},
    signedIn.mock.calls[0][0]
  )
  expect(assign).toHaveBeenCalledExactlyOnceWith('/identity')
})

const tom = {id: 'tom', name: 'Tom Finch', kind: 'account'}
const wren = {id: 'wren', name: 'Wren <b>Finch</b>', kind: 'invitation'}
const pick = async (view, who) => {
  view.renderRoot.querySelector(`[data-person="${who}"]`).click()
  await view.updateComplete
}

it('gives somebody else at a mailbox an account with a name of their own', async () => {
  const fetch = answers(
    {
      available: true,
      email: 'home@example.test',
      name: 'Ina Finch',
      people: [tom],
    },
    {username: 'hers', status: 'member', person: false},
    session
  )
  const {view, link} = open('verify', {fetch})
  const signedIn = vi.fn()
  view.addEventListener('join:signed-in', signedIn)
  await shown(view, 'Is this you?')
  await pick(view, 'none')
  const form = getForm(view)
  // She typed her name when she asked for the mail.
  expect([
    form.elements.display_name.value,
    form.elements.last_name.value,
  ]).toEqual(['Ina', 'Finch'])
  fill(form, {password, confirmation: password})
  form.requestSubmit()
  await vi.waitFor(() => expect(signedIn).toHaveBeenCalledOnce())
  expect(body(fetch, 1)).toEqual({
    token: verification,
    password,
    choice: 'none',
    name: 'Ina Finch',
  })
  expect(body(fetch, 2).username).toBe('hers')
  expect(link.token).toBe('')
})

it('asks for a name if the typed one belongs to somebody there', async () => {
  const fetch = answers({available: true, name: 'Tom Finch', people: [tom]})
  const {view} = open('verify', {fetch})
  await shown(view, 'Is this you?')
  await pick(view, 'none')
  fill(getForm(view), {password, confirmation: password})
  getForm(view).requestSubmit()
  await shown(view, 'Enter your first and last name.')
  expect(fetch).toHaveBeenCalledOnce()
})

it('sends somebody with an account to the sign-in page, and lets them go back', async () => {
  const {view} = open('verify', {
    fetch: answers({
      available: true,
      name: 'Tom Finch',
      people: [tom, wren, {id: 'bea', name: 'Bea Finch', kind: 'waiting'}],
    }),
  })
  await shown(view, 'Which of you is this?')
  expect(view.renderRoot.querySelector('b')).toBeNull()
  await pick(view, 'tom')
  await shown(view, 'Hi, Tom!')
  await shown(view, 'Sign in with this email address and your own password.')
  expect(
    view.renderRoot.querySelector('md-filled-button').getAttribute('href')
  ).toBe('/login?signin=1')
  view.renderRoot.querySelector('#not-me').click()
  await shown(view, 'Which of you is this?')
  await pick(view, 'bea')
  await shown(view, "You've already signed up.")
  expect(view.renderRoot.textContent).not.toMatch(/confirm|admin|review/i)
})

it('opens an invitation at a shared mailbox, without a question if the name settles it', async () => {
  const fetch = answers(
    {available: true, name: 'Wren Finch', people: [tom, wren], you: 'wren'},
    {username: 'wren', status: 'member', person: true},
    session
  )
  const {view} = open('verify', {fetch})
  await shown(view, 'Set your password')
  await shown(view, 'This account is for Wren <b>Finch</b>.')
  view.renderRoot.querySelector('#not-me').click()
  await shown(view, 'Which of you is this?')
  await pick(view, 'wren')
  await choosePassword(view)
  await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(3))
  expect(body(fetch, 1)).toEqual({
    token: verification,
    password,
    choice: 'wren',
  })
})

it('lets whoever opens the mail correct the name', async () => {
  const fetch = answers(
    {available: true, name: 'Tom Finch'},
    {username: 'x', status: 'pending', soon: true}
  )
  const {view} = open('verify', {fetch})
  await shown(view, 'This account is for Tom Finch.')
  view.renderRoot.querySelector('#other-name').click()
  await view.updateComplete
  fill(getForm(view), {
    display_name: 'Ina Finch',
    password,
    confirmation: password,
  })
  getForm(view).requestSubmit()
  await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(2))
  expect(body(fetch, 1)).toEqual({
    token: verification,
    password,
    name: 'Ina Finch',
  })
})

const focused = view => view.renderRoot.activeElement
const back = async view => {
  const moved = new Promise(resolve => {
    window.addEventListener('popstate', () => setTimeout(resolve), {once: true})
  })
  window.history.back()
  await moved
  // The app reads the link of the page again, and gets a new object.
  view.link = {...view.link}
  await view.updateComplete
}

it('goes back to the list from a wrong tap, by its button and by the phone', async () => {
  const fetch = answers({
    available: true,
    name: 'Ina Finch',
    people: [tom, wren],
  })
  const {view} = open('verify', {fetch})
  await shown(view, 'Which of you is this?')
  await pick(view, 'none')
  expect(getForm(view).elements.display_name.value).toBe('Ina')
  view.renderRoot.querySelector('#back').click()
  await shown(view, 'Which of you is this?')
  await pick(view, 'none')
  await back(view)
  expect(view.renderRoot.textContent).toContain('Which of you is this?')
  await pick(view, 'tom')
  await shown(view, 'Hi, Tom!')
  await back(view)
  expect(view.renderRoot.textContent).toContain('Which of you is this?')
  // Moving around asks the server nothing.
  expect(fetch).toHaveBeenCalledOnce()
  expect(window.history.state.join.token).toBe(verification)
})

it('leads from a certain guess to the list and back', async () => {
  const {view} = open('verify', {
    fetch: answers({
      available: true,
      name: 'Wren Finch',
      people: [tom, wren],
      you: 'wren',
    }),
  })
  await shown(view, 'This account is for Wren')
  view.renderRoot.querySelector('#not-me').click()
  await shown(view, 'Which of you is this?')
  await pick(view, 'tom')
  await shown(view, 'Hi, Tom!')
  view.renderRoot.querySelector('#not-me').click()
  await shown(view, 'Which of you is this?')
})

it('moves the focus to the name, and an error about the name to the name', async () => {
  const fetch = answers(
    {available: true, name: 'Tom Finch'},
    [{error: 'invalid_input', field: 'display_name'}, 422],
    [{error: 'invalid_input', field: 'password'}, 422]
  )
  const {view} = open('verify', {fetch})
  await shown(view, 'This account is for Tom Finch.')
  view.renderRoot.querySelector('#other-name').click()
  await vi.waitFor(() => expect(focused(view)?.id).toBe('display_name'))
  fill(getForm(view), {
    display_name: 'Ina Finch',
    password,
    confirmation: password,
  })
  getForm(view).requestSubmit()
  await vi.waitFor(() =>
    expect(
      view.renderRoot.querySelector('#display_name-error').textContent
    ).toBe('Enter your first and last name.')
  )
  expect(view.renderRoot.querySelector('#password-error').hidden).toBe(true)
  await vi.waitFor(() => expect(focused(view)?.id).toBe('display_name'))
  getForm(view).requestSubmit()
  await vi.waitFor(() =>
    expect(view.renderRoot.querySelector('#password-error').textContent).toBe(
      'Choose a different password.'
    )
  )
  view.renderRoot.querySelector('#back').click()
  await shown(view, 'This account is for Tom Finch.')
  await vi.waitFor(() => expect(focused(view)?.tagName).toBe('H1'))
})

it('lets the second of a couple go on at a phone where the first is signed in', async () => {
  localStorage.setItem('refresh_token', 'his-session')
  const fetch = answers({available: true, name: 'Ina Finch', people: [tom]})
  const {view, link} = open('verify', {fetch})
  await shown(view, "You're already signed in.")
  expect(fetch).not.toHaveBeenCalled()
  const signout = vi.fn(async () => localStorage.removeItem('refresh_token'))
  view.appState = {...view.appState, signout}
  await view.updateComplete
  view.renderRoot.querySelector('#sign-out').click()
  await shown(view, 'Is this you?')
  expect(signout).toHaveBeenCalledOnce()
  expect(body(fetch, 0)).toEqual({token: verification})
  expect(link.token).toBe(verification)
})

it('signs out even if another tab signed in meanwhile', async () => {
  localStorage.setItem('refresh_token', 'another-session')
  const {view} = open('verify', {fetch: answers({available: true})})
  await shown(view, "You're already signed in.")
  view.appState = {...view.appState, signout: async () => {}}
  await view.updateComplete
  view.renderRoot.querySelector('#sign-out').click()
  await shown(view, 'Set your password')
  expect(localStorage.getItem('refresh_token')).toBeNull()
})

it('says so when a mailbox is full, or fills up meanwhile', async () => {
  const {view} = open('verify', {
    fetch: answers({available: true, name: 'Ina Finch', people: [tom]}, [
      {error: 'mailbox_full'},
      409,
    ]),
  })
  await shown(view, 'Is this you?')
  await pick(view, 'none')
  await choosePassword(view)
  await shown(view, "can't hold any more accounts")
  expect(view.renderRoot.querySelector('[data-person="none"]')).toBeNull()
})

it('starts over at the list if somebody took an account while the name was open', async () => {
  const {view} = open('verify', {
    fetch: answers(
      {available: true, name: 'Tom Finch'},
      {status: 'choose', people: [tom], full: false}
    ),
  })
  await shown(view, 'This account is for Tom Finch.')
  view.renderRoot.querySelector('#other-name').click()
  await view.updateComplete
  fill(getForm(view), {
    display_name: 'Ina Finch',
    password,
    confirmation: password,
  })
  getForm(view).requestSubmit()
  await shown(view, 'Is this you?')
  await pick(view, 'tom')
  await shown(view, 'Hi, Tom!')
  view.renderRoot.querySelector('#not-me').click()
  await shown(view, 'Is this you?')
})

it('asks when somebody took an account meanwhile', async () => {
  const {view} = open('verify', {
    fetch: answers(
      {available: true},
      {status: 'choose', people: [tom], full: false}
    ),
  })
  await choosePassword(view)
  await shown(view, 'Is this you?')
})

it('tells a held person that the account is on its way, and nothing of a check', async () => {
  const {view} = open('verify', {
    fetch: answers(
      {available: true},
      {username: 'x', status: 'pending', soon: true, name: 'Aster Finch'}
    ),
  })
  await choosePassword(view)
  await shown(view, 'Thanks, Aster!')
  await shown(view, "We're setting up your account.")
  expect(view.renderRoot.textContent).not.toMatch(/confirm|admin|review/i)
})

it('takes an answer from somebody who is signed in already', async () => {
  localStorage.setItem(AUTH_SESSION_KEY, JSON.stringify(session))
  const fetch = answers({available: true}, {status: 'thanks'})
  const {view} = open('answer', {fetch})
  await shown(view, 'How are you related?')
  getForm(view).requestSubmit()
  await shown(view, 'Write a few words.')
  fill(getForm(view), {answer: ' My mother is Wren. '})
  getForm(view).requestSubmit()
  await shown(view, 'Thank you!')
  expect(fetch.mock.calls.map(([url]) => url)).toEqual([
    expect.stringContaining('/join/answer/inspect'),
    expect.stringMatching(/\/join\/answer$/),
  ])
  expect(body(fetch, 1)).toEqual({token, answer: 'My mother is Wren.'})
})

it('says kindly that a question was answered before', async () => {
  const {view} = open('answer', {
    fetch: answers([{error: 'join_unavailable'}, 410]),
  })
  await shown(view, 'You may have answered already.')
})

it('finishes sign-up in a browser that blocks storage', async () => {
  const original = Object.getOwnPropertyDescriptor(window, 'localStorage')
  Object.defineProperty(window, 'localStorage', {
    configurable: true,
    get() {
      throw new DOMException('blocked', 'SecurityError')
    },
  })
  try {
    ensureStorage()
    expect(storageIsTemporary()).toBe(true)
    const fetch = vi
      .fn()
      .mockImplementationOnce(() => reply({available: true}))
      .mockImplementationOnce(() =>
        reply({username: 'join-synthetic', status: 'member'})
      )
    const {view} = open('verify', {fetch})
    await shown(view, 'Set your password')
    fill(getForm(view), {password, confirmation: password})
    getForm(view).requestSubmit()
    await shown(view, "This browser can't keep you signed in.")
    expect(fetch).toHaveBeenCalledTimes(2)
  } finally {
    if (original) Object.defineProperty(window, 'localStorage', original)
    else delete window.localStorage
  }
})

it('survives a browser that blocks session storage too', () => {
  const original = Object.getOwnPropertyDescriptor(window, 'sessionStorage')
  Object.defineProperty(window, 'sessionStorage', {
    configurable: true,
    get() {
      throw new DOMException('blocked', 'SecurityError')
    },
  })
  try {
    ensureStorage()
    sessionStorage.setItem('key', 'value')
    expect(sessionStorage.getItem('key')).toBe('value')
  } finally {
    if (original) Object.defineProperty(window, 'sessionStorage', original)
    else delete window.sessionStorage
  }
})

it.each([
  recognized,
  'How do you fit into the family?',
  "For example: your parents' or grandparents' names. Only the family admins can read it.",
  "We'll confirm you, usually the same day. We'll email you as soon as you're in.",
  "Select the person's own record.",
  'If you can join, a link will arrive shortly. If you have a personal invitation, you can use that too.',
  'No email after two minutes? Look in your spam folder, then ask again. The newest email counts, and you can ask up to 4 times a day.',
])('has a translatable string for %s', copy => {
  expect(english[copy]).toBe(copy)
})

it('invites relatives and sends who shared the link', async () => {
  const fetch = vi
    .fn()
    .mockImplementationOnce(() => reply({available: true}))
    .mockImplementationOnce(() => reply({status: 'check_email'}, 202))
  const {view} = open('request', {fetch})
  await shown(view, "Know a relative who isn't in the group?")
  await shown(view, "They're welcome too.")
  const form = getForm(view)
  fill(form, {...requestFields, shared_by: ' Aunt Wren '})
  form.requestSubmit()
  await shown(view, 'Check your email.')
  expect(body(fetch, 1)).toEqual({
    token,
    ...requestFields,
    shared_by: 'Aunt Wren',
  })
})

it('keeps the link when sign-up is paused', async () => {
  const fetch = vi.fn(() => reply({error: 'join_paused'}, 503))
  const {view, link} = open('request', {fetch})
  await shown(view, 'Sign-up is taking a short break.')
  await shown(view, 'Nothing is wrong with your link.')
  expect(link.token).toBe(token)
})
