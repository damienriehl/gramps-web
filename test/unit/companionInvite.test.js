import {afterEach, expect, it, vi} from 'vitest'
import '../../src/components/GrampsjsInvite.js'
import {GrampsJs} from '../../src/GrampsJs.js'
import {
  LOADING_STATE_UNAUTHORIZED,
  selectPreReadyView,
} from '../../src/routing.js'
import {__APIHOST__} from '../../src/api.js'
import {mount, reply} from './companionFixtures.js'

const token = 'synthetic-invitation'
const person = {name: 'Aster Finch', years: '1975–'}
const password = 'Synthetic-fixture-only'

afterEach(() => {
  document.body.replaceChildren()
  localStorage.clear()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  window.history.replaceState(null, '', '/')
})

it('opens the invitation before login or a configured login redirect', () => {
  expect(
    selectPreReadyView(LOADING_STATE_UNAUTHORIZED, {
      page: 'invite',
      frontendConfig: {loginRedirect: '/external-login'},
    })
  ).toEqual({view: 'invite'})
})

it('clears the token from the URL and keeps it out of app routing state', () => {
  window.history.replaceState(null, '', `/invite#${token}`)
  const app = {
    _disableEditMode: vi.fn(),
    _closeDrawer: vi.fn(),
    _updateAppState(state) {
      Object.assign(this, state)
    },
  }
  GrampsJs.prototype._loadPage.call(app, '/invite')
  expect(window.location.pathname + window.location.hash).toBe('/invite')
  expect(app.path).toEqual({page: 'invite', pageId: '', pageId2: ''})
})

it('lands on the new account’s linked person after login', async () => {
  const fetch = vi
    .fn()
    .mockImplementationOnce(() => reply({person_handle: 'P1'}))
    .mockImplementationOnce(() => reply([{handle: 'P1', gramps_id: 'I0001'}]))
  vi.stubGlobal('fetch', fetch)
  vi.stubGlobal('grampsjsConfig', {})
  localStorage.setItem('access_token', 'test-access')
  localStorage.setItem('access_token_expires', String(Date.now() + 600000))
  localStorage.setItem('refresh_token', 'test-refresh')
  const replace = vi
    .spyOn(window.location, 'replace')
    .mockImplementation(() => {})
  await GrampsJs.prototype._finishInvitationLogin.call({})
  expect(replace).toHaveBeenCalledWith('/person/I0001')
})

async function openInvite(fetch) {
  vi.stubGlobal('fetch', fetch)
  const view = mount('grampsjs-invite', {token})
  await vi.waitFor(() =>
    expect(view.renderRoot.querySelector('h1')).toBeTruthy()
  )
  return view
}

it('inspects, confirms, checks the password, redeems and signs in normally', async () => {
  const fetch = vi
    .fn()
    .mockImplementationOnce(() => reply({person, username: 'aster'}))
    .mockImplementationOnce(() => reply({username: 'aster'}))
    .mockImplementationOnce(() =>
      reply({access_token: 'test-access', refresh_token: 'test-refresh'})
    )
  const view = await openInvite(fetch)
  const root = view.renderRoot
  expect(root.textContent).toContain(person.name)
  expect(root.textContent).toContain(person.years)
  root.querySelector('#yes').click()
  await view.updateComplete

  const form = root.querySelector('form')
  form.elements.password.value = password
  form.elements.confirmation.value = 'different'
  form.requestSubmit()
  expect(fetch).toHaveBeenCalledTimes(1)
  expect(form.elements.confirmation.validationMessage).toBe(
    'Passwords do not match.'
  )
  form.elements.confirmation.value = password
  form.elements.confirmation.dispatchEvent(new Event('input', {bubbles: true}))
  const signedIn = vi.fn()
  view.addEventListener('invite:signed-in', signedIn)
  form.requestSubmit()

  await vi.waitFor(() => expect(signedIn).toHaveBeenCalledOnce())
  expect(fetch.mock.calls.map(([url]) => url)).toEqual([
    '/companion/api/invitations/inspect',
    '/companion/api/invitations/redeem',
    `${__APIHOST__}/api/token/`,
  ])
  expect(
    fetch.mock.calls.map(([, options]) => JSON.parse(options.body))
  ).toEqual([
    {token},
    {token, is_me: true, password},
    {username: 'aster', password},
  ])
  expect(fetch.mock.calls[0][1].headers.Authorization).toBeUndefined()
  expect(root.textContent).not.toContain(token)
  expect(localStorage.getItem('access_token')).toBe('test-access')
})

it('declines without a password or login and shows a thank-you', async () => {
  const fetch = vi
    .fn()
    .mockImplementationOnce(() => reply({person, username: 'aster'}))
    .mockImplementationOnce(() => reply({declined: true}))
  const view = await openInvite(fetch)
  view.renderRoot.querySelector('#no').click()
  await vi.waitFor(() =>
    expect(view.renderRoot.textContent).toContain('Thank you.')
  )
  expect(fetch).toHaveBeenCalledTimes(2)
  expect(JSON.parse(fetch.mock.calls[1][1].body)).toEqual({token, is_me: false})
})

it.each(['inspect', 'redeem'])(
  'shows only the generic message for a 410 from %s',
  async step => {
    const fetch = vi.fn()
    if (step === 'redeem') {
      fetch.mockImplementationOnce(() =>
        reply({person: null, username: 'aster'})
      )
    }
    fetch.mockImplementationOnce(() =>
      reply({message: 'Internal failure detail'}, 410)
    )
    const view = await openInvite(fetch)
    if (step === 'redeem') {
      expect(view.renderRoot.textContent).toContain(
        'Welcome to the family tree'
      )
      view.renderRoot.querySelector('#no').click()
    }
    await vi.waitFor(() =>
      expect(view.renderRoot.textContent).toContain(
        "This invitation link can't be used"
      )
    )
    expect(view.renderRoot.textContent).not.toContain('Internal failure detail')
  }
)
