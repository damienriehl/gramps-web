import {afterEach, expect, it, vi} from 'vitest'
import {html, LitElement} from 'lit'
import '../../src/components/GrampsjsInvite.js'
import '../../src/components/GrampsjsCompanionSuggest.js'
import {GrampsJs} from '../../src/GrampsJs.js'
import {
  LOADING_STATE_UNAUTHORIZED,
  selectPreReadyView,
} from '../../src/routing.js'
import {__APIHOST__, apiGetTokens} from '../../src/api.js'
import {getInitialAppState} from '../../src/appState.js'
import {
  draftAccount,
  draftFor,
  newDraft,
  remember,
} from '../../src/recordings/drafts.js'
import {mount, reply} from './companionFixtures.js'

const AUTH_SESSION_KEY = 'grampsjs_auth_session'
const token = 'synthetic-invitation'
const person = {name: 'Aster Finch', years: '1975–'}
const password = 'Synthetic-fixture-only'
const email = 'relative+invite@example.invalid'

afterEach(() => {
  draftAccount()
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
    .mockImplementationOnce(() => reply({person, username: 'aster', email}))
    .mockImplementationOnce(() => reply({username: 'aster'}))
    .mockImplementationOnce(() =>
      reply({access_token: 'test-access', refresh_token: 'test-refresh'})
    )
  const view = await openInvite(fetch)
  const root = view.renderRoot
  expect(root.textContent).toContain(person.name)
  expect(root.textContent).toContain(person.years)
  expect(root.textContent).not.toContain(email)
  root.querySelector('#yes').click()
  await view.updateComplete

  expect(root.textContent).toContain(
    'Next time, sign in with your email address and this password.'
  )
  expect(root.textContent).not.toContain(email)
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
  expect(JSON.parse(localStorage.getItem(AUTH_SESSION_KEY))).toMatchObject({
    accessToken: 'test-access',
    refreshToken: 'test-refresh',
  })
  expect(localStorage.getItem('access_token')).toBeNull()
  expect(localStorage.getItem('refresh_token')).toBeNull()
})

it('explains email sign-in if automatic sign-in fails after redemption', async () => {
  const fetch = vi
    .fn()
    .mockImplementationOnce(() => reply({person: null, email}))
    .mockImplementationOnce(() => reply({username: 'invite-fixture'}))
    .mockImplementationOnce(() => reply({}, 401))
  const view = await openInvite(fetch)
  const root = view.renderRoot
  root.querySelector('#yes').click()
  await view.updateComplete
  const form = root.querySelector('form')
  form.elements.password.value = password
  form.elements.confirmation.value = password
  form.requestSubmit()

  await vi.waitFor(() =>
    expect(root.textContent).toContain('Your password is set')
  )
  expect(root.textContent).toContain(
    'Automatic sign-in failed. Sign in with your email address and this password.'
  )
  expect(root.textContent).not.toContain(email)
})

function tokenFor(sub, tree = 'synthetic-tree', revision = 1) {
  return `fixture.${btoa(
    JSON.stringify({
      sub,
      tree,
      exp: 9999999999,
      revision,
      permissions: ['EditOwnUser', 'ViewPrivate'],
    })
  )}.fixture`
}

class SuggestionTestApp extends GrampsJs {
  connectedCallback() {
    LitElement.prototype.connectedCallback.call(this)
  }

  firstUpdated() {}

  // Exercise the root's real session and render paths with the affected children.
  renderContent() {
    return html`
      <grampsjs-companion-suggest
        .appState=${this.appState}
        .person=${{handle: 'synthetic-person'}}
      ></grampsjs-companion-suggest>
      <grampsjs-recording-pages
        .appState=${this.appState}
      ></grampsjs-recording-pages>
    `
  }
}
customElements.define('synthetic-suggestion-app', SuggestionTestApp)

it.each(['same account', 'different account', 'different tree', 'sign-out'])(
  'handles a %s storage change with an open suggestion',
  async change => {
    const subject = 'synthetic-account'
    vi.stubGlobal('grampsjsConfig', {})
    localStorage.setItem('access_token', tokenFor(subject))
    localStorage.setItem('refresh_token', 'synthetic-old-refresh')
    const app = document.createElement('synthetic-suggestion-app')
    app.setPermissions()
    document.body.append(app)
    await app.updateComplete
    const suggestion = () =>
      app.shadowRoot.querySelector('grampsjs-companion-suggest')
    await suggestion().updateComplete
    suggestion().shadowRoot.querySelector('#suggest').click()
    await suggestion().updateComplete
    const draft = suggestion()
    const text = draft.shadowRoot.querySelector('[name=firstName]')
    const source = draft.shadowRoot.querySelector('[name=source]')
    text.value = 'Synthetic correction'
    source.value = 'Synthetic source'

    const {auth} = app.appState
    draftAccount(auth)
    const words = newDraft('story', {take: 'first', groups: []})
    remember(words, 0, 'A blue mill.')
    const canLeave = () =>
      window.dispatchEvent(new Event('beforeunload', {cancelable: true}))
    expect(canLeave()).toBe(false)
    const replace = vi
      .spyOn(window.location, 'replace')
      .mockImplementation(() => {
        expect(draftFor('story', 'first')).toBeUndefined()
        expect(canLeave()).toBe(true)
      })
    const previous = auth.session
    const next = tokenFor(
      change === 'different account' ? 'other-fixture' : subject,
      change === 'different tree' ? 'other-tree' : 'synthetic-tree',
      2
    )
    const fetch = vi.fn(() =>
      reply({access_token: next, refresh_token: 'synthetic-new-refresh'})
    )
    vi.stubGlobal('fetch', fetch)
    if (change === 'sign-out') localStorage.clear()
    else expect(await apiGetTokens('synthetic-login', password)).toEqual({})
    expect(auth.isSessionCurrent(previous)).toBe(false)
    app._handleSettings()
    await app.updateComplete
    const pages = app.shadowRoot.querySelector('grampsjs-recording-pages')
    await pages.updateComplete
    expect(auth.claims?.sub).toBeUndefined()
    expect(draftFor('story', 'first')).toBeUndefined()
    expect(canLeave()).toBe(false)

    app._handleStorage(
      new StorageEvent('storage', {
        key: change === 'sign-out' ? null : AUTH_SESSION_KEY,
        newValue: localStorage.getItem(AUTH_SESSION_KEY),
        storageArea: localStorage,
      })
    )
    await app.updateComplete
    expect(previous.signal.aborted).toBe(true)
    if (change === 'same account') {
      expect(replace).not.toHaveBeenCalled()
      expect(draftFor('story', 'first')).toBe(words)
      expect(canLeave()).toBe(false)
      expect(suggestion()).toBe(draft)
      expect(draft.shadowRoot.querySelector('[name=firstName]').value).toBe(
        'Synthetic correction'
      )
      expect(draft.shadowRoot.querySelector('[name=source]').value).toBe(
        'Synthetic source'
      )
      expect(auth.refreshToken).toBe('synthetic-new-refresh')
      expect(auth.accessToken).toBe(next)
    } else {
      expect(replace).toHaveBeenCalledExactlyOnceWith('/')
      expect(suggestion()).toBeNull()
    }
  }
)

it('ignores a pending refresh when another tab changes trees before the storage event', async () => {
  localStorage.setItem('access_token', tokenFor('synthetic-account'))
  localStorage.setItem('refresh_token', 'synthetic-old-refresh')
  const app = document.createElement('synthetic-suggestion-app')
  const setPermissions = vi.spyOn(app, 'setPermissions')
  let finishRefresh
  const response = new Promise(resolve => {
    finishRefresh = resolve
  })
  vi.stubGlobal(
    'fetch',
    vi.fn(() => response)
  )
  const refreshing = app._handleRefresh(true)

  localStorage.setItem(
    'access_token',
    tokenFor('synthetic-account', 'other-tree')
  )
  finishRefresh(reply({access_token: tokenFor('synthetic-account')}))

  await expect(refreshing).resolves.toBeUndefined()
  expect(setPermissions).not.toHaveBeenCalled()
})

it('an invitation sign-in in a second tab stops polling, clears state, and reloads the old tab', async () => {
  localStorage.setItem('access_token', tokenFor('previous-account'))
  localStorage.setItem('refresh_token', 'previous-refresh')
  const appState = getInitialAppState()
  const app = Object.assign(
    document.createElement('synthetic-suggestion-app'),
    {
      appState: {
        ...appState,
        linkedPerson: {handle: 'synthetic-previous-person'},
        dbInfo: {database: {private: true}},
      },
      _linkedPersonGeneration: 0,
      _identityRequest: 0,
      _historyPoller: {stop: vi.fn()},
      _handleSettings: vi.fn(),
    }
  )
  appState.addNotification({message: 'Synthetic old notification'})
  let pendingSignal
  let finishPoll
  const polling = new Promise(resolve => {
    finishPoll = resolve
  })
  const fetch = vi.fn((url, options) => {
    if (url.endsWith('/api/tasks/synthetic-task')) {
      pendingSignal = options.signal
      return polling
    }
    if (url.endsWith('/invitations/inspect')) return reply({person})
    if (url.endsWith('/invitations/redeem'))
      return reply({username: 'next-account'})
    if (url.endsWith('/api/token/'))
      return reply({
        access_token: tokenFor('next-account'),
        refresh_token: 'next-refresh',
      })
    throw new Error('Unexpected request')
  })
  const replace = vi
    .spyOn(window.location, 'replace')
    .mockImplementation(() => {})
  const view = await openInvite(fetch)
  appState.registerTask('synthetic-task', 'Synthetic task')
  await vi.waitFor(() =>
    expect(
      fetch.mock.calls.some(([url]) =>
        url.endsWith('/api/tasks/synthetic-task')
      )
    ).toBe(true)
  )

  view.renderRoot.querySelector('#yes').click()
  await view.updateComplete
  const form = view.renderRoot.querySelector('form')
  form.elements.password.value = password
  form.elements.confirmation.value = password
  const signedIn = vi.fn()
  view.addEventListener('invite:signed-in', signedIn)
  form.requestSubmit()
  await vi.waitFor(() => expect(signedIn).toHaveBeenCalledOnce())
  try {
    app._handleStorage(
      new StorageEvent('storage', {
        key: AUTH_SESSION_KEY,
        newValue: localStorage.getItem(AUTH_SESSION_KEY),
        storageArea: localStorage,
      })
    )
    expect(app._historyPoller.stop).toHaveBeenCalledOnce()
    expect(pendingSignal?.aborted).toBe(true)
    expect(app.style.display).toBe('none')
    expect(app.appState.linkedPerson).toBeNull()
    expect(app.appState.dbInfo).toEqual({})
    expect(appState.getNotifications()).toEqual([])
    expect(appState.getActiveTasks()).toEqual([])
    expect(replace).toHaveBeenCalledExactlyOnceWith('/')
  } finally {
    finishPoll(reply({state: 'SUCCESS', result_object: {private: true}}))
  }
})

it('declines without a password or login and shows a thank-you', async () => {
  const fetch = vi
    .fn()
    .mockImplementationOnce(() => reply({person, username: 'aster'}))
    .mockImplementationOnce(() => reply({declined: true}))
  const view = await openInvite(fetch)
  view.renderRoot.querySelector('#no').click()
  await view.updateComplete
  view.renderRoot.querySelector('#confirm-decline').click()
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
      await view.updateComplete
      view.renderRoot.querySelector('#confirm-decline').click()
    }
    await vi.waitFor(() =>
      expect(view.renderRoot.textContent).toContain(
        "This invitation link can't be used"
      )
    )
    expect(view.renderRoot.textContent).not.toContain('Internal failure detail')
  }
)
