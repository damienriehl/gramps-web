import {afterEach, expect, it, vi} from 'vitest'
import {GrampsJs} from '../../src/GrampsJs.js'
import '../../src/views/GrampsjsViewIdentity.js'
import '../../src/components/GrampsjsCompanionClaims.js'
import '../../src/views/GrampsjsViewReview.js'
import {appState, item, mount, reply} from './companionFixtures.js'

const person = {handle: 'P1', name: 'Aster Finch', years: '1975–'}
const searchResult = {
  object_type: 'person',
  object: {
    handle: person.handle,
    gramps_id: 'I0001',
    profile: {name_given: 'Aster', name_surname: 'Finch'},
  },
}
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
const reportPendingMessage = 'A reviewer will place you in the tree.'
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

it('shows a candidate and posts their handle when picked', async () => {
  const fetch = vi.fn(() => reply({claim}))
  vi.stubGlobal('fetch', fetch)
  const view = mount('grampsjs-view-identity', {
    active: true,
    appState: {...state, identity},
  })
  await view.updateComplete
  expect(view.renderRoot.textContent).toContain(person.name)
  const posted = vi.fn()
  view.addEventListener('identity:submitted', posted)
  view.renderRoot.querySelector('.candidate md-filled-button').click()
  await vi.waitFor(() =>
    expect(view.renderRoot.textContent).toContain(
      'It is waiting for confirmation'
    )
  )
  expect(fetch.mock.calls[0][0]).toBe('/companion/api/me/identity/claim')
  expect(JSON.parse(fetch.mock.calls[0][1].body)).toEqual({person: 'P1'})
  expect(posted.mock.calls[0][0].detail).toEqual({claim})
})

it('steps from name search to a relative only when requested, with Skip for now on both steps', async () => {
  const view = mount('grampsjs-view-identity', {
    active: true,
    appState: {...state, identity},
  })
  await view.updateComplete
  const root = view.renderRoot
  expect(root.querySelector('h1').textContent.trim()).toBe(
    "Let's find you in the tree."
  )
  expect(root.querySelector('h2').textContent.trim()).toBe(
    'Search for your name'
  )
  const picker = root.querySelector('grampsjs-form-select-object')
  await picker.updateComplete
  expect(
    picker.renderRoot
      .querySelector('.buttons md-filled-button')
      ?.textContent.trim()
  ).toBe('Search')
  expect(root.querySelector('form')).toBeNull()
  expect(root.querySelector('#leave').textContent.trim()).toBe('Skip for now')
  expect(root.textContent).toContain(
    'You can look around now and do this later.'
  )
  root.querySelector('#not-there').click()
  await view.updateComplete
  expect(root.querySelector('#search-heading')).toBeNull()
  const heading = root.querySelector('#write-in-heading')
  expect(heading?.textContent.trim()).toBe(
    "No problem. Tell us how you fit in, and we'll add you."
  )
  expect(root.activeElement).toBe(heading)
  expect(root.querySelector('#leave').textContent.trim()).toBe('Skip for now')
  expect(root.querySelector('select')).toBeNull()
  expect(root.querySelector('input[name=relation]')).toBeNull()
  await chooseRelative(view)
  expect(
    [...root.querySelectorAll('input[name=relation]')].map(input => input.value)
  ).toEqual([
    'mother',
    'father',
    'son',
    'daughter',
    'husband',
    'wife',
    'brother',
    'sister',
    'other',
  ])
  expect(
    [...root.querySelectorAll('form input:not([type=radio])')].map(
      input => input.name
    )
  ).toEqual(['name', 'last_name', 'born'])
  expect(root.querySelector('textarea[name=note]').textContent.trim()).toBe('')
  root.querySelector('#back-to-relative').click()
  await vi.waitFor(() => expect(root.activeElement).toBe(heading))
  root.querySelector('#back-to-search').click()
  await vi.waitFor(() =>
    expect(root.activeElement).toBe(root.querySelector('#search-heading'))
  )
  expect(root.querySelector('form')).toBeNull()
})

it('uses the signed-in person search and lets the user claim a result', async () => {
  const apiGet = vi.fn(async () => ({data: [searchResult]}))
  const fetch = vi.fn(() => reply({claim}))
  vi.stubGlobal('fetch', fetch)
  const view = mount('grampsjs-view-identity', {
    active: true,
    appState: {...state, apiGet, identity: {...identity, candidates: []}},
  })
  await view.updateComplete
  const picker = view.renderRoot.querySelector('grampsjs-form-select-object')
  await picker.updateComplete
  picker.renderRoot.querySelector('md-filled-button').click()
  const dialog = picker.renderRoot.querySelector(
    'grampsjs-object-picker-dialog'
  )
  const field = dialog.renderRoot.querySelector('md-filled-text-field')
  field.value = 'Aster'
  field.dispatchEvent(new Event('input', {bubbles: true}))
  await vi.waitFor(() => {
    const url = new URL(
      apiGet.mock.lastCall?.[0] || '/',
      window.location.origin
    )
    expect(url.pathname).toBe('/api/search/')
    expect(url.searchParams.get('type')).toBe('person')
    expect(url.searchParams.get('query')).toContain('Aster')
  })
  const results = dialog.renderRoot.querySelector('grampsjs-search-result-list')
  results.renderRoot.querySelector('md-list-item').click()
  await view.updateComplete
  expect(view.renderRoot.querySelector('#search-person').textContent).toBe(
    person.name
  )
  view.renderRoot.querySelector('[aria-describedby="search-person"]').click()
  await vi.waitFor(() => expect(fetch).toHaveBeenCalledOnce())
  expect(JSON.parse(fetch.mock.calls[0][1].body)).toEqual({person: 'P1'})
})

async function openWriteIn(view) {
  await view.updateComplete
  const root = view.renderRoot
  if (!root.querySelector('form')) {
    root.querySelector('#not-there').click()
    await view.updateComplete
  }
  await chooseRelative(view)
  return root.querySelector('form')
}

function chooseRelationship(form, relation) {
  form.querySelector(`[name=relation][value="${relation}"]`).click()
}

async function chooseRelative(view) {
  view.renderRoot.querySelector('grampsjs-form-select-object').dispatchEvent(
    new CustomEvent('select-object:changed', {
      detail: {objects: [searchResult]},
    })
  )
  await view.updateComplete
}

it.each(['1978', ''])(
  'includes the nullable birth year and note for %j',
  async born => {
    const introduction = {id: 'intro-17', state: 'open'}
    const fetch = vi.fn(() => reply({introduction}, 201))
    vi.stubGlobal('fetch', fetch)
    const view = mount('grampsjs-view-identity', {
      active: true,
      appState: {...state, identity},
    })
    const form = await openWriteIn(view)
    chooseRelationship(form, 'wife')
    form.elements.name.value = '  Reed '
    form.elements.last_name.value = ' Finch  '
    form.elements.born.value = born
    form.elements.note.value = '   '
    form.requestSubmit()
    await view.updateComplete
    view.renderRoot.querySelector('#confirm-relationship').click()
    await vi.waitFor(() => expect(fetch).toHaveBeenCalledOnce())
    expect(fetch.mock.calls[0][0]).toBe('/companion/api/me/introductions')
    expect(JSON.parse(fetch.mock.calls[0][1].body)).toEqual({
      relative: 'P1',
      relation: 'wife',
      name: 'Reed Finch',
      birth_year: born ? 1978 : null,
      note: null,
    })
  }
)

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
  expect(view.renderRoot.textContent).toContain(reportPendingMessage)
  expect(view.renderRoot.querySelector('form')).toBeNull()
  expect(view.renderRoot.querySelector('#leave').textContent).toContain(
    'Browse the tree'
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
  expect(view.renderRoot.textContent).toContain('Agreed, waiting for an admin')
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

it('requires a rejection note and confirms the applicant and person shown on a person page', async () => {
  const fetch = vi.fn(url => {
    if (url.includes('/people/'))
      return reply({
        claims: [
          {...claim, user_id: null},
          {...claim, id: 'claim-2'},
        ],
      })
    return reply({
      claim: {
        ...claim,
        state: url.endsWith('reject') ? 'rejected' : 'confirmed',
      },
    })
  })
  vi.stubGlobal('fetch', fetch)
  const list = mount('grampsjs-companion-claims', {
    handle: 'P1',
    appState: {...appState, permissions: {canEdit: true}},
  })
  await list.updateComplete
  list.renderRoot.querySelector('md-text-button').click()
  await vi.waitFor(() =>
    expect(
      list.renderRoot.querySelectorAll('grampsjs-companion-claim')
    ).toHaveLength(2)
  )
  const [reject, confirm] = list.renderRoot.querySelectorAll(
    'grampsjs-companion-claim'
  )
  expect(confirm.renderRoot.textContent).toContain(
    'Reed Finch claims to be Aster Finch.'
  )
  expect(confirm.renderRoot.textContent).not.toContain('reed-login')
  reject.renderRoot.querySelector('#reject').click()
  await reject.updateComplete
  const form = reject.renderRoot.querySelector('form')
  form.elements.note.value = '  '
  form.requestSubmit()
  expect(fetch).toHaveBeenCalledOnce()
  await reject.updateComplete
  const feedback = reject.renderRoot.querySelector('[role=alert]')
  expect(feedback?.textContent.trim()).toBe('A rejection note is required.')
  expect(reject.renderRoot.activeElement).toBe(feedback)
  form.elements.note.value = '  Different branch  '
  form.requestSubmit()
  confirm.renderRoot.querySelector('#confirm').click()
  await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(3))
  expect(fetch.mock.calls[1][0]).toBe('/companion/api/claims/claim-1/reject')
  expect(JSON.parse(fetch.mock.calls[1][1].body)).toEqual({
    note: 'Different branch',
  })
  expect(fetch.mock.calls[2][0]).toBe('/companion/api/claims/claim-2/confirm')
  expect(fetch.mock.calls[2][1]).toMatchObject({
    method: 'POST',
    headers: {'Content-Type': 'application/json'},
  })
  expect(JSON.parse(fetch.mock.calls[2][1].body)).toEqual({
    user_id: applicantId,
    person: 'P1',
  })
})

it.each([
  ['applicant ID', {user_id: null}],
  ['person handle', {person: {name: person.name}}],
  ['person', {person: null}],
])('disables confirmation when the claim has no %s', async (_, overrides) => {
  const fetch = vi.fn()
  vi.stubGlobal('fetch', fetch)
  const controls = mount('grampsjs-companion-claim', {
    claim: {...claim, ...overrides},
  })
  await controls.updateComplete
  const confirm = controls.renderRoot.querySelector('#confirm')
  expect(confirm.disabled).toBe(true)
  const explanation = controls.renderRoot.getElementById(
    confirm.getAttribute('aria-describedby')
  )
  expect(explanation.textContent).toContain(
    'This claim is missing an applicant ID or a person handle and cannot be confirmed.'
  )
  expect(controls.renderRoot.querySelector('#reject').disabled).toBe(false)
  confirm.dispatchEvent(new MouseEvent('click'))
  await controls.updateComplete
  expect(fetch).not.toHaveBeenCalled()
})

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
    expect(view.renderRoot.querySelector('.queue-row')).toBeTruthy()
  )
  view.renderRoot.querySelector('.queue-row').click()
  await view.updateComplete
  const controls = view.renderRoot.querySelector('grampsjs-companion-claim')
  expect(controls.claim.id).toBe(claim.id)
  expect(controls.renderRoot.textContent).toContain(
    'Reed Finch claims to be Aster Finch.'
  )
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

it('shows a checked first-sign-in parent choice and focuses missing fields only on Submit', async () => {
  const fetch = vi.fn()
  vi.stubGlobal('fetch', fetch)
  const view = mount('grampsjs-view-identity', {
    active: true,
    appState: {...state, identity},
  })
  const form = await openWriteIn(view)
  const root = view.renderRoot
  const error = () => root.querySelector('[role=alert]')?.textContent.trim()
  const [mother, father] = form.querySelectorAll('[name=relation]')
  expect(form.noValidate).toBe(true)
  expect(error()).toBeUndefined()
  form.requestSubmit()
  await view.updateComplete
  expect(error()).toBe('Choose your relationship')
  expect(father.closest('fieldset').getAttribute('aria-describedby')).toBe(
    'identity-error'
  )
  expect(root.activeElement).toBe(root.querySelector('[role=alert]'))
  mother.click()
  await view.updateComplete
  expect(mother.checked).toBe(true)
  expect(father.checked).toBe(false)
  expect(
    mother.closest('label').querySelector('grampsjs-icon[aria-hidden=true]')
  ).toBeTruthy()
  expect(error()).toBeUndefined()
  const styles = view.constructor.styles.map(style => style.cssText).join('')
  expect(styles).toContain(':has(input:checked)')
  expect(styles).toContain(':has(input:focus-visible)')
  form.elements.note.value = 'Synthetic register'
  form.requestSubmit()
  await view.updateComplete
  expect(error()).toBe('Enter your first and last name.')
  expect(form.elements.name.getAttribute('aria-invalid')).toBe('true')
  expect(root.activeElement).toBe(root.querySelector('[role=alert]'))
  expect(form.elements.note.value).toBe('Synthetic register')
  expect(fetch).not.toHaveBeenCalled()
})

it('keeps the introduction draft across a failed send and permits correction and retry', async () => {
  const introduction = {id: 'intro-19', state: 'open'}
  const fetch = vi
    .fn()
    .mockImplementationOnce(() =>
      reply(
        {error: 'invalid_input', field: 'note', message: 'Check the note.'},
        422
      )
    )
    .mockImplementationOnce(() => reply({introduction}, 201))
  vi.stubGlobal('fetch', fetch)
  const view = mount('grampsjs-view-identity', {
    active: true,
    appState: {...state, identity},
  })
  const form = await openWriteIn(view)
  const root = view.renderRoot
  chooseRelationship(form, 'son')
  form.elements.name.value = 'Reed'
  form.elements.last_name.value = 'Finch'
  form.elements.born.value = '1930'
  form.elements.note.value = '  Synthetic register  '
  form.requestSubmit()
  await view.updateComplete
  root.querySelector('#confirm-relationship').click()
  await vi.waitFor(() => {
    const error = root.querySelector('[role=alert]')
    expect(error?.textContent.trim()).toBe('Check the note. (note)')
    expect(root.activeElement).toBe(error)
  })
  expect(
    root.querySelector('#relationship-confirmation').textContent.trim()
  ).toBe('Aster Finch is my son.')
  root.querySelector('#change-relationship').click()
  await vi.waitFor(() =>
    expect(root.querySelector('#relationship-confirmation')).toBeNull()
  )
  expect(form.elements.name.value).toBe('Reed')
  expect(form.elements.last_name.value).toBe('Finch')
  expect(form.elements.born.value).toBe('1930')
  expect(form.elements.note.value).toBe('  Synthetic register  ')
  form.elements.note.value = '  Reunion record  '
  form.requestSubmit()
  await view.updateComplete
  root.querySelector('#confirm-relationship').click()
  await vi.waitFor(() =>
    expect(root.querySelector('#identity-result')?.textContent).toContain(
      "Thank you. We'll add you to the tree."
    )
  )
  const body = {
    relative: 'P1',
    relation: 'son',
    name: 'Reed Finch',
    birth_year: 1930,
  }
  expect(
    fetch.mock.calls.map(([url, options]) => [url, JSON.parse(options.body)])
  ).toEqual([
    ['/companion/api/me/introductions', {...body, note: 'Synthetic register'}],
    ['/companion/api/me/introductions', {...body, note: 'Reunion record'}],
  ])
})
