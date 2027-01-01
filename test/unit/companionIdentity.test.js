import {afterEach, expect, it, vi} from 'vitest'
import {GrampsJs} from '../../src/GrampsJs.js'
import '../../src/views/GrampsjsViewIdentity.js'
import '../../src/components/GrampsjsCompanionClaims.js'
import '../../src/views/GrampsjsViewReview.js'
import {appState, item, mount, reply} from './companionFixtures.js'

const person = {handle: 'P1', name: 'Aster Finch', years: '1975–'}
const identity = {verified_link: false, claim: null, candidates: [person]}
const applicantId = '1e898132-9d68-4a30-956e-f4932e78b302'
const claim = {
  id: 'claim-1',
  user_id: applicantId,
  username: 'reed-login',
  author: {display_name: 'Reed Finch'},
  person,
  state: 'claimed',
}
const report = {
  id: 'report-1',
  person: person.handle,
  note: 'Reed Finch reported a relationship to Aster Finch.',
  created_at: '2026-12-01T00:00:00Z',
}
const state = {
  ...appState,
  frontendConfig: {},
  auth: {...appState.auth, claims: {tree: 'synthetic-tree', sub: 'reed'}},
}

afterEach(() => {
  document.body.replaceChildren()
  localStorage.clear()
  vi.unstubAllGlobals()
})

it('focuses the sign-in error if Try again fails', async () => {
  const view = mount('grampsjs-view-identity', {
    active: true,
    appState: {...state, identity: null},
  })
  await view.updateComplete
  view.addEventListener('identity:retry', () => {
    view.appState = {...view.appState, identity: null}
  })
  const root = view.renderRoot
  root.querySelector('md-outlined-button').click()
  await view.updateComplete
  const feedback = root.querySelector('[role=alert]')
  expect(feedback?.textContent.trim()).toBe('Could not load identity matching.')
  await vi.waitFor(() => expect(root.activeElement).toBe(feedback))
})

it('shows an open relationship report as pending after loading identity', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(() => reply({...identity, report, required: false}))
  )
  const app = {
    appState: {...state, path: {page: 'identity'}},
    _identityRequest: 0,
    _identityKey: GrampsJs.prototype._identityKey,
    _updateAppState(change) {
      this.appState = {...this.appState, ...change}
    },
  }
  await GrampsJs.prototype._loadIdentity.call(app)
  const view = mount('grampsjs-view-identity', {
    active: true,
    appState: app.appState,
  })
  await view.updateComplete
  expect(view.renderRoot.textContent).toContain("We'll add you to the tree.")
  expect(view.renderRoot.querySelector('grampsjs-person-picker')).toBeNull()
  expect(view.renderRoot.querySelector('#leave').textContent).toContain(
    'Look around'
  )
})

it('offers identity once, lets the user skip, and keeps the account menu link', async () => {
  const fetch = vi.fn(() => reply(identity))
  vi.stubGlobal('fetch', fetch)
  const app = {
    appState: state,
    _identityRequest: 0,
    _identityKey: GrampsJs.prototype._identityKey,
    _handleNav: vi.fn(),
    _updateAppState(change) {
      this.appState = {...this.appState, ...change}
    },
  }
  await GrampsJs.prototype._loadIdentity.call(app, true)
  expect(app._handleNav).toHaveBeenCalledWith({
    detail: {path: 'identity'},
  })
  const view = mount('grampsjs-view-identity', {
    active: true,
    appState: app.appState,
  })
  await view.updateComplete
  view.addEventListener('identity:done', () => {
    GrampsJs.prototype._leaveIdentity.call(app)
    view.remove()
  })
  view.renderRoot.querySelector('#leave').click()
  expect(app._handleNav).toHaveBeenLastCalledWith({
    detail: {path: 'home', replace: true},
  })
  expect(document.querySelector('grampsjs-view-identity')).toBeNull()
  app._handleNav.mockClear()
  await GrampsJs.prototype._loadIdentity.call(app, true)
  expect(app._handleNav).not.toHaveBeenCalled()
  const settings = mount('grampsjs-settings-menu', {appState: app.appState})
  await settings.updateComplete
  expect(settings.renderRoot.querySelector('[href="/identity"]')).toBeTruthy()
})

it.each([
  ['an unlinked Owner', {required: false}, false],
  ['an unlinked Member', {required: true}, true],
  ['a pending relationship report', {required: false, report}, false],
  ['a verified link', {required: false, verified_link: true}, false],
  ['a legacy verified link', {verified_link: true}, false],
  ['a legacy pending claim', {claim}, false],
  [
    'an open introduction',
    {required: true, introduction: {id: 'intro-5', state: 'open'}},
    false,
  ],
  [
    'a done introduction',
    {required: true, introduction: {id: 'intro-5', state: 'done'}},
    false,
  ],
])(
  'handles the automatic identity prompt for %s',
  async (_account, status, redirects) => {
    vi.stubGlobal(
      'fetch',
      vi.fn(() => reply({...identity, ...status}))
    )
    const app = {
      appState: {...state, path: {page: 'home'}},
      _identityRequest: 0,
      _identityKey: GrampsJs.prototype._identityKey,
      _handleNav: vi.fn(),
      _updateAppState: vi.fn(),
    }
    await GrampsJs.prototype._loadIdentity.call(app, true)
    if (redirects) {
      expect(app._handleNav).toHaveBeenCalledExactlyOnceWith({
        detail: {path: 'identity'},
      })
    } else {
      expect(app._handleNav).not.toHaveBeenCalled()
    }
  }
)

it('shows a saved write-in as pending only while its suggestion is open', async () => {
  let proposalState = 'pending'
  vi.stubGlobal(
    'fetch',
    vi.fn(url =>
      url.endsWith('/me/identity')
        ? reply(identity)
        : reply({item: item({state: proposalState})})
    )
  )
  const app = {
    appState: {...state, identity},
    _identityRequest: 0,
    _identityKey: GrampsJs.prototype._identityKey,
    _updateAppState(change) {
      this.appState = {...this.appState, ...change}
    },
  }
  localStorage.setItem(app._identityKey(), 'write-in:synthetic')
  await GrampsJs.prototype._loadIdentity.call(app)
  expect(app.appState.identity.writeInPending).toBe(true)
  proposalState = 'validated-needs-review'
  await GrampsJs.prototype._loadIdentity.call(app)
  expect(app.appState.identity.writeInPending).toBe(true)
  const view = mount('grampsjs-view-identity', {
    active: true,
    appState: app.appState,
  })
  await view.updateComplete
  expect(view.renderRoot.textContent).toContain("We'll add you to the tree.")
  proposalState = 'rejected'
  await GrampsJs.prototype._loadIdentity.call(app)
  expect(app.appState.identity.writeInPending).toBe(false)
})

it.each([200, 403])(
  'shows person claim controls only when the API permits reads (%i)',
  async status => {
    const fetch = vi.fn(() => reply({claims: [claim]}, status))
    vi.stubGlobal('fetch', fetch)
    const list = mount('grampsjs-companion-claims', {
      handle: 'P1',
      appState: {...appState, permissions: {canEdit: true}},
    })
    await list.updateComplete
    list.renderRoot.querySelector('md-text-button').click()
    await vi.waitFor(() =>
      expect(fetch).toHaveBeenCalledWith(
        '/companion/api/people/P1/claims',
        expect.objectContaining({
          headers: {Authorization: 'Bearer synthetic-token'},
        })
      )
    )
    await vi.waitFor(() => {
      expect(
        Boolean(list.renderRoot.querySelector('grampsjs-companion-claim'))
      ).toBe(status === 200)
    })
  }
)

it('confirms the applicant and person shown in the review queue', async () => {
  const fetch = vi.fn((url, options) => {
    if (options.method === 'POST')
      return reply({claim: {...claim, state: 'confirmed'}})
    if (url.endsWith('/me')) return reply({role: 3})
    return reply({
      counts: {relatives: 1, candidates: 0, parked: 0, finished: 0},
      items: [
        item({
          kind: 'identity',
          id: claim.id,
          user_id: applicantId,
          author: {display_name: 'Reed Finch', username: 'reed-login'},
          person: {...person, handle: 'P2'},
          actions: ['confirm', 'reject'],
          agreements: undefined,
        }),
      ],
    })
  })
  vi.stubGlobal('fetch', fetch)
  const view = mount('grampsjs-view-review', {
    active: true,
    appState: {...state, permissions: {canEdit: true}},
  })
  await vi.waitFor(() =>
    expect(
      view.renderRoot.querySelector('grampsjs-companion-claim')
    ).toBeTruthy()
  )
  const controls = view.renderRoot.querySelector('grampsjs-companion-claim')
  expect(controls.claim.id).toBe(claim.id)
  expect(controls.renderRoot.textContent).toContain(
    'Is Reed Finch the same person as Aster Finch?'
  )
  await controls.updateComplete
  const confirm = controls.renderRoot.querySelector('#confirm')
  expect(confirm.disabled).toBe(false)
  expect(controls.renderRoot.querySelector('#reject')).toBeTruthy()
  expect(fetch.mock.calls.some(([url]) => url.includes('/items/'))).toBe(false)
  confirm.click()
  await vi.waitFor(() => {
    const post = fetch.mock.calls.find(
      ([, options]) => options.method === 'POST'
    )
    expect(post?.[0]).toBe('/companion/api/claims/claim-1/confirm')
    expect(JSON.parse(post[1].body)).toEqual({
      user_id: applicantId,
      person: 'P2',
    })
  })
})
