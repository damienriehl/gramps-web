import {afterEach, beforeEach, expect, it, vi} from 'vitest'
import english from '../../lang/en.json'
import {__APIHOST__} from '../../src/api.js'
import '../../src/components/GrampsjsLogin.js'
import {mount, reply} from './companionFixtures.js'

const email = 'relative/invite+test@example.invalid'
const password = ' synthetic fixture password '
const label = 'Email or username'
const requiredMessage = 'Email or username must not be empty.'
const resetUrl = `${__APIHOST__}/api/users/-/password/reset/request/`
const resetMessage =
  'If an account matches, a password reset link is on its way. If two of you share this email, each of you gets one.'
const ambiguousMessageKey =
  "More than one person uses this email and password. Use '%s' to set a different password for one of you."
let fetchMock

beforeEach(() => {
  fetchMock = vi.fn(url => {
    if (url.endsWith('/api/token/')) return reply({}, 401)
    if (url.includes('/password/reset/'))
      return new Response(null, {status: 201})
    return reply({enabled: false})
  })
  vi.stubGlobal('fetch', fetchMock)
  vi.stubGlobal('grampsjsConfig', {})
})

afterEach(() => {
  document.body.replaceChildren()
  vi.unstubAllGlobals()
})

async function openForm(resetpw = false) {
  const view = mount('grampsjs-login', {resetpw})
  await view.updateComplete
  return view.renderRoot.querySelector('form')
}

it.each([
  ['sign-in', false],
  ['password reset', true],
])('labels the first %s input for either identifier', async (_, resetpw) => {
  const form = await openForm(resetpw)
  const field = form.querySelector('input')
  expect(field.id).toBe('username')
  expect(field.name).toBe('username')
  expect(field.type).toBe('text')
  expect(field.getAttribute('autocomplete')).toBe('username')
  expect(field.getAttribute('autocapitalize')).toBe('off')
  expect(form.querySelector('label[for="username"]').textContent).toBe(label)
})

it.each([email, 'synthetic-user'])(
  'sends sign-in identifier %s exactly as typed in the existing username field',
  async identifier => {
    const form = await openForm()
    const typed = `  ${identifier}  `
    form.elements.username.value = typed
    form.elements.password.value = password
    form.requestSubmit()

    const [, request] = fetchMock.mock.calls.find(([url]) =>
      url.endsWith('/api/token/')
    )
    expect(request.method).toBe('POST')
    expect(JSON.parse(request.body)).toEqual({username: typed, password})
    await vi.waitFor(() =>
      expect(form.querySelector('md-circular-progress')).toBeNull()
    )
  }
)

it('does not send a whitespace-only sign-in identifier', async () => {
  const form = await openForm()
  form.elements.username.value = '   '
  form.elements.password.value = password
  form.requestSubmit()

  expect(fetchMock.mock.calls.map(([url]) => url)).not.toContain(
    `${__APIHOST__}/api/token/`
  )
})

it.each([email, 'synthetic-user'])(
  'posts reset identifier %s exactly as typed and accepts an empty 201',
  async identifier => {
    const form = await openForm(true)
    const typed = `  ${identifier}  `
    form.elements.username.value = typed
    form.requestSubmit()

    const posts = fetchMock.mock.calls.filter(
      ([, options]) => options.method === 'POST'
    )
    expect(posts).toHaveLength(1)
    const [[url, request]] = posts
    expect(url).toBe(resetUrl)
    expect(request.headers['Content-Type']).toBe('application/json')
    expect(JSON.parse(request.body)).toEqual({identifier: typed, lang: 'en'})
    await vi.waitFor(() =>
      expect(form.querySelector('#reset-success').style.display).toBe('block')
    )
  }
)

it.each(['', '   '])(
  'shows reset validation for blank input %j',
  async input => {
    const form = await openForm(true)
    const onError = vi.fn()
    form.getRootNode().host.addEventListener('grampsjs:error', onError)
    form.elements.username.value = input
    form.requestSubmit()

    expect(onError).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({detail: {message: requiredMessage}})
    )
    expect(
      fetchMock.mock.calls.some(([url]) => url.includes('/password/reset/'))
    ).toBe(false)
  }
)

it('shows the conditional shared-email confirmation after an empty 201', async () => {
  const form = await openForm(true)
  form.elements.username.value = 'synthetic-user'
  form.requestSubmit()

  const confirmation = form.querySelector('#reset-success')
  await vi.waitFor(() => expect(confirmation.style.display).toBe('block'))
  expect(confirmation.textContent.trim()).toBe(resetMessage)
})

it('quotes the lost-password link in the error for ambiguous credentials', async () => {
  const form = await openForm()
  const linkLabel = form.querySelector(
    '.forgot-password md-text-button'
  ).textContent
  expect(linkLabel).toBe('Lost password?')
  fetchMock.mockResolvedValueOnce(
    await reply(
      {error: {type: 'ambiguous_credentials', message: 'Synthetic API error'}},
      403
    )
  )
  form.elements.username.value = email
  form.elements.password.value = password
  form.requestSubmit()

  // in the form, where it covers no button
  await vi.waitFor(() =>
    expect(form.querySelector('#sign-in-notice')?.textContent.trim()).toBe(
      "More than one person uses this email and password. Use 'Lost password?' to set a different password for one of you."
    )
  )
})

it('asks which of two people with one password this is, then signs in by name', async () => {
  const form = await openForm()
  const view = form.getRootNode().host
  let people = [
    {username: 'join-his', name: 'Tom <b>Finch</b>'},
    {username: 'join-hers', name: 'Ina Finch'},
  ]
  fetchMock.mockImplementation((url, options) => {
    if (url === '/companion/api/join/who') return reply({people})
    if (url.endsWith('/api/token/'))
      return JSON.parse(options.body).username === email
        ? reply({error: {type: 'ambiguous_credentials'}}, 403)
        : reply({error: {type: 'account_disabled'}}, 403)
    return reply({waiting: false})
  })
  form.elements.username.value = email
  form.elements.password.value = password
  form.requestSubmit()
  await vi.waitFor(() =>
    expect(view.renderRoot.textContent).toContain('Which of you is this?')
  )
  expect(view.renderRoot.querySelector('b')).toBeNull()
  view.renderRoot.querySelector('[data-user="join-hers"]').click()
  const tried = () =>
    fetchMock.mock.calls
      .filter(([url]) => url.endsWith('/api/token/'))
      .map(([, options]) => JSON.parse(options.body))
  await vi.waitFor(() =>
    expect(tried().at(-1)).toEqual({username: 'join-hers', password})
  )
  // Whatever Gramps Web says about that account is said here, too.
  await vi.waitFor(() =>
    expect(view.renderRoot.textContent).toContain(
      "can't open the family tree right now"
    )
  )
  view.renderRoot.querySelector('md-text-button').click()
  await vi.waitFor(() =>
    expect(view.renderRoot.activeElement?.id).toBe('password')
  )
  // If only one of them is open, there is nothing to ask.
  people = people.slice(0, 1)
  view._signIn(email, password)
  await vi.waitFor(() =>
    expect(tried().at(-1)).toEqual({username: 'join-his', password})
  )
})

it('tells a waiting person to expect a family admin, once the password was right', async () => {
  const form = await openForm()
  const notice = () =>
    form.querySelector('#sign-in-notice')?.textContent.trim() ?? ''
  const onError = vi.fn()
  form
    .getRootNode()
    .host.addEventListener('grampsjs:error', event =>
      onError(event.detail.message)
    )
  let answer
  const submit = async type => {
    fetchMock.mockImplementation(url => {
      if (url === '/companion/api/join/waiting') return answer()
      if (url.endsWith('/api/token/')) return reply({error: {type}}, 403)
      return reply({enabled: false})
    })
    onError.mockClear()
    form.elements.username.value = email
    form.elements.password.value = password
    form.requestSubmit()
  }
  const asked = () =>
    fetchMock.mock.calls.filter(([url]) => url.endsWith('/join/waiting'))
  answer = () => reply({waiting: true})
  await submit('account_disabled')
  await vi.waitFor(() =>
    expect(notice()).toBe(
      "Thanks for signing up! We'll confirm you, usually the same day. We'll email you as soon as you're in."
    )
  )
  expect(onError).not.toHaveBeenCalled()
  expect(asked()).toHaveLength(1)
  expect(JSON.parse(asked()[0][1].body)).toEqual({username: email, password})
  // For someone disabled for another reason, a new password would not help.
  for (const other of [
    () => reply({waiting: false}),
    () => reply({error: 'join_unavailable'}, 410),
    () => reply({error: 'not_found'}, 404),
    () => Promise.reject(new TypeError('offline')),
  ]) {
    answer = other
    await submit('account_disabled')
    await vi.waitFor(() =>
      expect(notice()).toBe(
        "This account can't open the family tree right now. If that's a mistake, please contact the person who invited you."
      )
    )
    expect(form.querySelector('.forgot-password')).toBeNull()
  }
  // Somebody else can try next, and may have lost a password.
  form.elements.username.dispatchEvent(new Event('input'))
  await vi.waitFor(() =>
    expect(form.querySelector('.forgot-password')).toBeTruthy()
  )
  expect(notice()).toBe('')
  fetchMock.mockClear()
  // The API reports a wrong password for the same account as invalid_credentials.
  await submit('invalid_credentials')
  await vi.waitFor(() => expect(notice()).toBe('Wrong username or password'))
  expect(onError).not.toHaveBeenCalled()
  expect(asked()).toHaveLength(0)
})

it('registers the sign-in, reset, and invitation copy in the English catalog', () => {
  for (const message of [
    label,
    requiredMessage,
    resetMessage,
    "This account can't open the family tree right now. If that's a mistake, please contact the person who invited you.",
    ambiguousMessageKey,
    'Next time, sign in with your email address and this password.',
    'Automatic sign-in failed. Sign in with your email address and this password.',
  ]) {
    expect(english[message]).toBe(message)
  }
})
