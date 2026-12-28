import {afterEach, expect, it, vi} from 'vitest'
import {GrampsJs} from '../../src/GrampsJs.js'
import {
  anchorsBySide,
  guestAnchors,
  reviewerGuestClaim,
} from '../../src/companionJoin.js'
import {appState, mount, reply} from './companionFixtures.js'

const anchor = {
  choice_id: 'opaque-choice',
  name: 'Aster Finch',
  handle: 'do-not-show',
}
const waiting = 'Waiting for a family admin to confirm you.'
const status = {id: 'claim-one', version: 1, state: 'open'}
const card = {
  ...status,
  user_id: 'synthetic-uuid',
  kind: 'guest_claim',
  name: 'Rowan Finch',
  actions: ['confirm', 'reject'],
  note: '<img src=x onerror=synthetic>',
  anchor: {name: anchor.name, handle: 'ancestor'},
}
const guest = {
  ...appState,
  permissions: {canViewPrivate: false},
  identity: {verified_link: false},
}
const reviewer = {
  ...appState,
  permissions: {canViewPrivate: true, canEdit: true},
}
const shown = (view, text) =>
  vi.waitFor(() => expect(view.renderRoot.textContent).toContain(text))
const body = (fetch, index) => JSON.parse(fetch.mock.calls[index][1].body)

afterEach(() => {
  document.body.replaceChildren()
  localStorage.clear()
  sessionStorage.clear()
  vi.unstubAllGlobals()
  window.history.replaceState(null, '', '/')
})

it('Guest identity reads and stores only own status and does not interrupt browsing', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(() =>
      reply({
        ...guest.identity,
        guest_claim: {...status, intro: 'private answer'},
        candidates: [{name: 'private match'}],
        required: true,
        report: {id: 'private-report'},
      })
    )
  )
  const app = {
    appState: {...guest, path: {page: 'home'}},
    _identityKey: () => 'synthetic-guest',
    _identityRequest: 0,
    _loadGuestIdentity: GrampsJs.prototype._loadGuestIdentity,
    _setGuestIdentity: GrampsJs.prototype._setGuestIdentity,
    _handleNav: vi.fn(),
    _updateAppState(patch) {
      Object.assign(this.appState, patch)
    },
  }
  await GrampsJs.prototype._loadIdentity.call(app, true)
  expect(app._handleNav).not.toHaveBeenCalled()
  expect(app.appState.identity).toEqual({
    verified_link: false,
    guest_claim: status,
  })
})

it('mounts only the Guest form even when legacy candidates appear in the response', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(() => reply({anchors: [anchor, null, {choice_id: 'missing-name'}]}))
  )
  const view = mount('grampsjs-view-identity', {
    active: true,
    appState: {
      ...guest,
      identity: {...guest.identity, candidates: [{name: 'Private Person'}]},
    },
  })
  await view.updateComplete
  const child = view.renderRoot.querySelector('grampsjs-guest-identity')
  await shown(child, 'Choose a deceased ancestor')
  expect(child.renderRoot.textContent).toContain(anchor.name)
  expect(child.renderRoot.innerHTML).not.toContain(anchor.handle)
  expect(child.renderRoot.querySelector('select')).toBeNull()
  const choices = [...child.renderRoot.querySelectorAll('[name=choice]')]
  expect(choices.map(({value, checked}) => [value, checked])).toEqual([
    [anchor.choice_id, false],
    ['', true],
  ])
  expect(view.renderRoot.textContent).not.toContain('Private Person')
  expect(
    view.renderRoot.querySelector('grampsjs-form-select-object')
  ).toBeNull()
  const leave = vi.fn()
  view.addEventListener('identity:done', leave)
  child.renderRoot.querySelector('#leave').click()
  expect(leave).toHaveBeenCalledOnce()
})

it.each(['ancestor', 'write-in'])(
  'submits the %s claim once and allows withdrawal',
  async kind => {
    const empty = kind === 'write-in'
    const fetch = vi.fn(url => {
      if (url.endsWith('/anchors'))
        return reply({anchors: empty ? [] : [anchor]})
      if (url.endsWith('/withdraw'))
        return reply({...status, version: 2, state: 'withdrawn'})
      return reply(status, 201)
    })
    vi.stubGlobal('fetch', fetch)
    const identity = {
      ...guest.identity,
      guest_claim: {...status, state: 'draft'},
    }
    const view = mount('grampsjs-guest-identity', {
      appState: {...guest, identity},
    })
    const claimed = vi.fn()
    view.addEventListener('identity:guest-claim', claimed, {once: true})
    await shown(
      view,
      empty ? 'Write how you fit in instead.' : 'Choose a deceased ancestor'
    )
    const form = view.renderRoot.querySelector('form')
    const {name, last_name: lastName, note, use_intro: useIntro} = form.elements
    // A draft has no answer to keep.
    expect(useIntro).toBeUndefined()
    name.value = 'Rowan'
    lastName.value = 'Finch'
    if (kind === 'ancestor') form.querySelector('[name=choice]').click()
    if (empty) note.value = 'A synthetic relative'
    form.requestSubmit()
    form.requestSubmit()
    await shown(
      view,
      "Thanks! A family admin will confirm you soon. We'll email you."
    )
    expect(claimed).toHaveBeenCalledOnce()
    expect(claimed.mock.calls[0][0].detail).toEqual({claim: status})
    expect(fetch).toHaveBeenCalledTimes(2)
    expect(body(fetch, 1)).toEqual({
      name: 'Rowan Finch',
      use_intro: false,
      ...(kind === 'ancestor' ? {choice_id: anchor.choice_id} : {}),
      ...(empty ? {note: 'A synthetic relative'} : {}),
    })
    expect(view.renderRoot.querySelector('form')).toBeNull()
    view.renderRoot.querySelector('#withdraw').click()
    await shown(view, 'Request withdrawn')
    expect(body(fetch, 2)).toEqual({version: 1})
    expect(view.renderRoot.querySelector('form')).toBeTruthy()
  }
)

it.each([true, false])(
  'lets a Guest change an open answer (keep the text: %s)',
  async keep => {
    const fetch = vi.fn(url =>
      url.endsWith('/anchors')
        ? reply({anchors: [anchor]})
        : reply({...status, version: 2}, 201)
    )
    vi.stubGlobal('fetch', fetch)
    const identity = {...guest.identity, guest_claim: status}
    const view = mount('grampsjs-guest-identity', {
      appState: {...guest, identity},
    })
    await shown(view, waiting)
    view.renderRoot.querySelector('#change').click()
    await shown(view, anchor.name)
    const {
      name,
      last_name: lastName,
      note,
      use_intro: useIntro,
    } = view.renderRoot.querySelector('form').elements
    expect([useIntro.checked, note.disabled]).toEqual([true, true])
    name.value = 'Rowan'
    lastName.value = 'Finch'
    view.renderRoot.querySelector('[name=choice]').click()
    if (!keep) {
      useIntro.checked = false
      useIntro.dispatchEvent(new Event('change', {bubbles: true}))
      note.value = 'A new answer'
    }
    // The app checks again for a decision and finds none.
    view.appState = {
      ...view.appState,
      identity: {...identity, guest_claim: {...status}},
    }
    await view.updateComplete
    expect(name.value).toBe('Rowan')
    view.renderRoot.querySelector('form').requestSubmit()
    await shown(view, "We'll email you.")
    expect(body(fetch, 1)).toEqual({
      name: 'Rowan Finch',
      choice_id: anchor.choice_id,
      use_intro: keep,
      ...(keep ? {} : {note: 'A new answer'}),
    })
    expect(view.renderRoot.querySelector('form')).toBeNull()
  }
)

it.each([
  ['open', waiting, false, true],
  ['approving', waiting, false, false],
  ['withdrawn', 'Request withdrawn', true, false],
  [
    'rejected',
    "We couldn't confirm your request. You can try again.",
    true,
    false,
  ],
  [
    'confirmed',
    'Identity confirmed. Sign in again for Member access.',
    false,
    false,
  ],
  ['draft', 'Submit for review', true, false],
])('shows Guest claim state %s', async (state, copy, form, withdraw) => {
  const fetch = vi.fn(() => reply({anchors: []}))
  vi.stubGlobal('fetch', fetch)
  const view = mount('grampsjs-guest-identity', {
    appState: {
      ...guest,
      identity: {...guest.identity, guest_claim: {...status, state}},
    },
  })
  await shown(view, copy)
  expect(Boolean(view.renderRoot.querySelector('form'))).toBe(form)
  expect(Boolean(view.renderRoot.querySelector('#withdraw'))).toBe(withdraw)
  if (!form) expect(fetch).not.toHaveBeenCalled()
})

it('keeps write-in available during anchor failure and validates the claim', async () => {
  const fetch = vi.fn(url =>
    url.endsWith('/anchors')
      ? reply({message: 'private failure'}, 503)
      : reply({message: 'record exists'}, 422)
  )
  vi.stubGlobal('fetch', fetch)
  const view = mount('grampsjs-guest-identity', {appState: guest})
  await shown(view, 'Service unavailable. Try later.')
  const form = view.renderRoot.querySelector('form')
  form.requestSubmit()
  await shown(view, 'Enter your first and last name.')
  form.elements.name.value = 'Rowan'
  form.elements.last_name.value = 'Finch'
  form.elements.note.value = '🌳'.repeat(501)
  form.requestSubmit()
  await shown(view, 'Use 500 characters or fewer.')
  form.elements.note.value = 'invalid record'
  form.requestSubmit()
  await shown(
    view,
    "We couldn't submit this request. Review your entry or write it in."
  )
  expect(fetch).toHaveBeenCalledTimes(2)
  expect(view.renderRoot.textContent).not.toContain('private failure')
  expect(view.renderRoot.textContent).not.toContain('record exists')
})

it.each([
  [401, 'Please sign in again.'],
  [403, "This action isn't available."],
  [409, 'This request changed. Refresh.'],
  [413, 'Shorten your entry.'],
])('shows a safe withdrawal error for status %s', async (code, copy) => {
  const fetch = vi.fn(() => reply({message: 'private failure'}, code))
  vi.stubGlobal('fetch', fetch)
  const view = mount('grampsjs-guest-identity', {
    appState: {...guest, identity: {...guest.identity, guest_claim: status}},
  })
  await shown(view, waiting)
  view.renderRoot.querySelector('#withdraw').click()
  await shown(view, copy)
  expect(view.renderRoot.textContent).not.toContain('private failure')
  expect(fetch).toHaveBeenCalledTimes(1)
})

async function openCard(fetch, app = reviewer) {
  vi.stubGlobal('fetch', fetch)
  const queue = mount('grampsjs-view-review', {active: true, appState: app})
  await shown(queue, card.name)
  queue.renderRoot.querySelector('.queue-row').click()
  await vi.waitFor(() =>
    expect(
      queue.renderRoot.querySelector('grampsjs-companion-guest-claim')
    ).toBeTruthy()
  )
  const view = queue.renderRoot.querySelector('grampsjs-companion-guest-claim')
  await shown(view, 'Private answer (unverified)')
  return {queue, view}
}

function choose(view, handle) {
  view.renderRoot.querySelector('grampsjs-form-select-object').dispatchEvent(
    new CustomEvent('select-object:changed', {
      detail: {objects: [{object: {handle, _name: 'Synthetic person'}}]},
    })
  )
}

function reviewerFetch(decision) {
  return vi.fn(url => {
    if (url.endsWith('/me')) return reply({role: 3})
    if (url.includes('/queue?'))
      return reply({items: [card], counts: {relatives: 1}})
    return decision(url)
  })
}

it.each(['confirm', 'reject'])(
  'lets a reviewer %s without preselecting the ancestor',
  async action => {
    const fetch = reviewerFetch(() =>
      reply({
        ...status,
        version: 2,
        state: action === 'confirm' ? 'confirmed' : 'rejected',
      })
    )
    const {queue, view} = await openCard(fetch)
    const root = view.renderRoot
    expect(root.textContent).toContain('Ancestor only')
    expect(root.textContent).toContain(anchor.name)
    expect(root.textContent).toContain(card.note)
    expect(root.querySelector('img')).toBeNull()
    expect(root.querySelector('#confirm').disabled).toBe(true)
    choose(view, 'ancestor')
    await view.updateComplete
    expect(root.querySelector('#confirm').disabled).toBe(true)
    if (action === 'confirm') {
      choose(view, 'actual-person')
      await view.updateComplete
      expect(root.querySelector('#confirm').disabled).toBe(false)
    }
    const button = root.querySelector(`#${action}`)
    button.click()
    button.click()
    await vi.waitFor(() => {
      const decisions = fetch.mock.calls.filter(([url]) =>
        url.endsWith(`/claim-one/${action}`)
      )
      expect(decisions).toHaveLength(1)
      expect(JSON.parse(decisions[0][1].body)).toEqual({
        version: 1,
        user_id: card.user_id,
        ...(action === 'confirm' ? {person: 'actual-person'} : {}),
      })
      expect(
        queue.renderRoot.querySelector('grampsjs-companion-guest-claim')
      ).toBeNull()
    })
  }
)

it.each([
  [409, 'This request changed. Refresh.'],
  [403, "This action isn't available."],
  [503, 'Service unavailable. Try later.'],
])('handles reviewer decision status %s without replay', async (code, copy) => {
  const fetch = reviewerFetch(() =>
    reply({message: 'raw private detail'}, code)
  )
  const {view} = await openCard(fetch)
  view.renderRoot.querySelector('#reject').click()
  await shown(view, copy)
  expect(view.renderRoot.textContent).not.toContain('raw private detail')
  expect(
    fetch.mock.calls.filter(([url]) => url.endsWith('/reject'))
  ).toHaveLength(1)
  if (code === 409)
    expect(view.renderRoot.querySelector('#reject').disabled).toBe(true)
})

it('does not show decided Guest cards or show any to a Member', async () => {
  const fetch = vi.fn(url => {
    if (url.endsWith('/me')) return reply({role: 3})
    const decided = url.includes('view=finished') ? {state: 'confirmed'} : {}
    return reply({items: [{...card, ...decided}], counts: {relatives: 1}})
  })
  vi.stubGlobal('fetch', fetch)
  const member = mount('grampsjs-view-review', {
    active: true,
    appState: {
      ...reviewer,
      permissions: {canViewPrivate: true, canEdit: false},
    },
  })
  await shown(member, 'You do not have access to the review queue.')
  expect(fetch).not.toHaveBeenCalled()
  const queue = mount('grampsjs-view-review', {
    active: true,
    appState: reviewer,
  })
  await shown(queue, card.name)
  queue.renderRoot.querySelector('[data-view="finished"]').click()
  await shown(queue, 'No changes in this view.')
  expect(queue.renderRoot.textContent).not.toContain(card.name)
})

it('shows a fresh-sign-in message when a Guest role token is stale', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(() => reply({error: 'scoped_token'}, 403))
  )
  const app = {
    appState: {...guest, path: {page: 'identity'}},
    _identityKey: () => 'synthetic-guest',
    _identityRequest: 0,
    _handleRefresh: vi.fn(async () => {}),
    _loadGuestIdentity: GrampsJs.prototype._loadGuestIdentity,
    _setGuestIdentity: GrampsJs.prototype._setGuestIdentity,
    _updateAppState(patch) {
      Object.assign(this.appState, patch)
    },
  }
  await GrampsJs.prototype._loadIdentity.call(app)
  const view = mount('grampsjs-guest-identity', {appState: app.appState})
  await shown(view, 'Please sign in again.')
  expect(view.renderRoot.querySelector('form')).toBeNull()
})

it('lets only the original reviewer resume an approving claim when the server offers it', async () => {
  const fetch = vi.fn(url => {
    if (url.endsWith('/me')) return reply({role: 4})
    if (url.includes('/queue?'))
      return reply({
        items: [
          {
            ...card,
            anchor: null,
            state: 'approving',
            actions: ['confirm'],
            version: 2,
          },
        ],
      })
    return reply({...status, state: 'confirmed', version: 3})
  })
  const {view} = await openCard(fetch)
  await shown(view, 'Updating access…')
  expect(view.renderRoot.querySelector('#reject')).toBeNull()
  choose(view, 'actual-person')
  await view.updateComplete
  view.renderRoot.querySelector('#confirm').click()
  await vi.waitFor(() =>
    expect(
      fetch.mock.calls.find(([url]) => url.endsWith('/confirm'))
    ).toBeTruthy()
  )
  expect(
    JSON.parse(
      fetch.mock.calls.find(([url]) => url.endsWith('/confirm'))[1].body
    )
  ).toEqual({
    version: 2,
    user_id: card.user_id,
    person: 'actual-person',
  })
})

it('shows reviewer-only roster flags without forwarding them to a general item request', async () => {
  const fetch = vi.fn(url =>
    url.endsWith('/me')
      ? reply({role: 3})
      : reply({
          items: [
            {kind: 'guest_claim', id: 'malformed'},
            {
              id: 'roster-review-1',
              kind: 'roster_review',
              user_id: 'synthetic-account',
            },
          ],
        })
  )
  vi.stubGlobal('fetch', fetch)
  const queue = mount('grampsjs-view-review', {
    active: true,
    appState: reviewer,
  })
  await shown(queue, 'Who uses this account?')
  expect(queue.renderRoot.querySelectorAll('.queue-row')).toHaveLength(1)
  queue.renderRoot.querySelector('.queue-row').click()
  await shown(queue, 'Guest account ID')
  expect(queue.renderRoot.textContent).toContain('synthetic-account')
  expect(queue.renderRoot.querySelector('grampsjs-companion-item')).toBeNull()
  expect(fetch.mock.calls.map(([url]) => url).sort()).toEqual([
    '/companion/api/link-watch',
    '/companion/api/me',
    '/companion/api/queue?view=relatives',
  ])
})

it('keeps optional matching in the Guest account menu after a failed identity read', async () => {
  const menu = mount('grampsjs-settings-menu', {
    appState: {...guest, identity: null, frontendConfig: {}},
  })
  await menu.updateComplete
  expect(menu.renderRoot.querySelector('[href="/identity"]')).toBeTruthy()
})

it.each([true, false])(
  'explains a reviewer card when account_waiting is %s',
  async waiting => {
    const fetch = vi.fn(url =>
      url.endsWith('/me')
        ? reply({role: 3})
        : reply({items: [{...card, account_waiting: waiting}]})
    )
    const {queue, view} = await openCard(fetch)
    const {textContent} = view.renderRoot
    expect(textContent.includes('cannot sign in until you confirm them.')).toBe(
      waiting
    )
    expect(textContent).toContain(
      waiting ? "Select the person's own record." : 'Choose their own record.'
    )
    expect(queue.renderRoot.querySelector('.queue-row').textContent).toContain(
      waiting
        ? 'New sign-up. Waiting for you to confirm.'
        : 'Visitor. Waiting to be confirmed.'
    )
    expect(view.renderRoot.querySelector('#confirm').textContent).toContain(
      'Confirm and grant Member access'
    )
    expect(view.renderRoot.querySelector('#confirm').disabled).toBe(true)
    expect(view.renderRoot.querySelector('#reject').textContent).toContain(
      'Reject'
    )
  }
)

it('shows the verified email on both sign-up cards, and nothing when it is missing', async () => {
  const address = 'rowan.finch@example.test'
  const view = mount('grampsjs-companion-guest-claim', {
    appState: reviewer,
    claim: reviewerGuestClaim({...card, verified_email: address}),
  })
  await shown(view, 'Verified email')
  await shown(view, address)
  view.claim = reviewerGuestClaim({...card, verified_email: 42})
  await view.updateComplete
  expect(view.renderRoot.textContent).not.toContain('Verified email')
})

it('warns about another invitation and confirms only after a second choice', async () => {
  const warning =
    'This person already has an invitation sent to a different email address.'
  const decide = vi.fn((url, {body: sent} = {}) =>
    JSON.parse(sent).override_invitation
      ? reply({...status, version: 2, state: 'confirmed'})
      : reply({error: 'person_invited', message: 'private detail'}, 409)
  )
  const fetch = vi.fn((url, options) =>
    url.endsWith('/suggestions') ? reply({}, 503) : decide(url, options)
  )
  vi.stubGlobal('fetch', fetch)
  const view = mount('grampsjs-companion-guest-claim', {
    appState: reviewer,
    claim: reviewerGuestClaim(card),
  })
  const refresh = vi.fn()
  view.addEventListener('companion:guest-claim-refresh', refresh)
  await view.updateComplete
  const choose = handle =>
    view.renderRoot.querySelector('grampsjs-form-select-object').dispatchEvent(
      new CustomEvent('select-object:changed', {
        detail: {objects: [{object: {handle}}]},
      })
    )
  const confirm = () => view.renderRoot.querySelector('#confirm')
  choose('person-one')
  await view.updateComplete
  expect(view.renderRoot.textContent).not.toContain(warning)
  confirm().click()
  await shown(view, warning)
  expect(view.renderRoot.textContent).not.toContain('private detail')
  expect(view.renderRoot.textContent).not.toContain('This request changed')
  expect(confirm().textContent.trim()).toBe('Confirm anyway')
  expect(refresh).not.toHaveBeenCalled()

  // Another person starts over without the override.
  choose('person-two')
  await view.updateComplete
  expect(view.renderRoot.textContent).not.toContain(warning)
  confirm().click()
  await shown(view, warning)
  confirm().click()
  await vi.waitFor(() => expect(refresh).toHaveBeenCalledOnce())
  expect(decide.mock.calls.map((_, index) => body(decide, index))).toEqual([
    {version: 1, user_id: card.user_id, person: 'person-one'},
    {version: 1, user_id: card.user_id, person: 'person-two'},
    {
      version: 1,
      user_id: card.user_id,
      person: 'person-two',
      override_invitation: true,
    },
  ])
})

it('says when an account had been turned on outside the queue', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(() => reply({error: 'account_enabled'}, 409))
  )
  const view = mount('grampsjs-companion-guest-claim', {
    appState: reviewer,
    claim: reviewerGuestClaim(card),
  })
  await view.updateComplete
  view.renderRoot.querySelector('#reject').click()
  await shown(view, 'This account was turned on outside the queue.')
  await shown(view, 'Refresh')
})

const couple = {
  anchors: [
    {choice_id: 'aster', name: 'Aster Finch', gramps_id: 'I1', side: 'Finch'},
    {choice_id: 'wren', name: 'Wren Finch', gramps_id: 'I2', side: 'Finch'},
    {choice_id: 'lark', name: 'Lark Holm', gramps_id: 'I3'},
  ],
  branches: [
    {
      choice_id: 'cora',
      name: 'Cora Finch',
      gramps_id: 'I4',
      parents: ['aster', 'wren'],
    },
  ],
}
const question = "Which of their children is your family's branch?"
const cards = root =>
  [...root.querySelectorAll('[name=branch]')].map(({value}) => value)

it('groups ancestors by side and gives both parents the same children', () => {
  const anchors = guestAnchors({
    ...couple,
    branches: [
      ...couple.branches,
      {choice_id: 'orphan', name: 'Nobody', parents: ['gone']},
      {choice_id: 'cora', name: 'Twice', parents: ['lark']},
      {choice_id: 'bare', name: 'Bare'},
    ],
  })
  expect(anchors.map(({branches}) => branches.map(({name}) => name))).toEqual([
    ['Cora Finch'],
    ['Cora Finch'],
    [],
  ])
  const sides = () => anchorsBySide(anchors).map(({side}) => side)
  expect(sides()).toEqual(['Finch', 'Other ancestors'])
  // An older server sends neither sides nor children.
  const old = guestAnchors({anchors: [anchor]})
  expect(old[0].branches).toEqual([])
  expect(anchorsBySide(old).map(({side}) => side)).toEqual([''])
  const many = Array.from({length: 50}, (_, index) => ({
    choice_id: `n${index}`,
    name: `Finch ${index}`,
  }))
  expect(guestAnchors({anchors: many})).toHaveLength(40)
})

it.each([
  ['cora', {choice_id: 'cora'}],
  ['other', {choice_id: 'wren', branch: 'other'}],
  ['unsure', {choice_id: 'wren', branch: 'unsure'}],
  [null, {choice_id: 'wren'}],
])('sends the branch answer %s in two taps', async (pick, answer) => {
  const fetch = vi.fn(url =>
    url.endsWith('/anchors') ? reply(couple) : reply(status, 201)
  )
  vi.stubGlobal('fetch', fetch)
  const view = mount('grampsjs-guest-identity', {appState: guest})
  await shown(view, 'Wren Finch')
  const root = view.renderRoot
  expect(root.textContent).not.toContain(question)
  root.querySelector('[name=choice][value=wren]').click()
  await shown(view, question)
  expect(cards(root)).toEqual(['cora', 'other', 'unsure'])
  expect(root.querySelector('label[for=note]').textContent).toBe(
    "Your parents' names (optional)"
  )
  if (pick) root.querySelector(`[name=branch][value=${pick}]`).click()
  root.querySelector('form').elements.name.value = 'Rowan'
  root.querySelector('form').elements.last_name.value = 'Finch'
  await view.updateComplete
  root.querySelector('form').requestSubmit()
  await shown(view, 'Change my answer')
  expect(body(fetch, 1)).toEqual({
    name: 'Rowan Finch',
    ...answer,
    use_intro: false,
  })
  // The same picks are there when the answer is changed.
  root.querySelector('#change').click()
  await shown(view, question)
  expect(root.querySelector('[name=choice]:checked').value).toBe('wren')
  expect(root.querySelector('[name=branch]:checked')?.value).toBe(
    pick ?? undefined
  )
})

it('drops the branch with its ancestor and asks nothing about one without children', async () => {
  const fetch = vi.fn(url =>
    url.endsWith('/anchors') ? reply(couple) : reply(status, 201)
  )
  vi.stubGlobal('fetch', fetch)
  const view = mount('grampsjs-guest-identity', {appState: guest})
  await shown(view, 'Wren Finch')
  const root = view.renderRoot
  root.querySelector('[value=wren]').click()
  await shown(view, question)
  root.querySelector('[value=other]').click()
  root.querySelector('[value=lark]').click()
  await view.updateComplete
  expect(root.textContent).not.toContain(question)
  root.querySelector('form').elements.name.value = 'Rowan'
  root.querySelector('form').elements.last_name.value = 'Finch'
  root.querySelector('form').requestSubmit()
  await shown(view, 'Change my answer')
  expect(body(fetch, 1)).toMatchObject({choice_id: 'lark'})
  expect(body(fetch, 1)).not.toHaveProperty('branch')
})

const person = (handle, name, extra) => ({
  handle,
  name,
  years: '1950–',
  gramps_id: `I-${handle}`,
  parents: ['Aster Finch', 'Wren Finch'],
  ...extra,
})
const suggestions = {
  suggestions: [
    {person: person('listed', 'Rowan Finch'), reasons: ['name']},
    {
      person: person('second', 'Rowena Finch'),
      reasons: ['similar_name', 'branch', 'made-up'],
    },
    {person: {name: 'No handle'}, reasons: []},
  ],
  relatives: [
    {person: person('aster', 'Aster Finch'), relation: 'child'},
    {person: person('wren', 'Wren Finch'), relation: 'spouse'},
    {person: person('lark', 'Lark Finch'), relation: null},
  ],
}

function reviewCard(claim, answer = () => reply(suggestions)) {
  const fetch = vi.fn((url, options) =>
    url.includes('/suggestions')
      ? answer(url)
      : reply({...status, version: 2, state: 'confirmed', options})
  )
  vi.stubGlobal('fetch', fetch)
  const view = mount('grampsjs-companion-guest-claim', {
    appState: reviewer,
    claim: reviewerGuestClaim({...card, ...claim}),
  })
  return {fetch, view, root: view.renderRoot}
}

it('puts the expected person first and confirms after one click', async () => {
  const {fetch, view, root} = reviewCard({
    expected: {
      person: person('listed', 'Rowan Finch'),
      branch: 'Aster’s branch',
      taken: false,
    },
  })
  await shown(view, 'Rowena Finch')
  const rows = [...root.querySelectorAll('.match')]
  expect(rows).toHaveLength(2)
  expect(rows[0].textContent).toContain('Expected: matches your list')
  expect(rows[0].textContent).toContain('Aster’s branch')
  expect(rows[1].textContent).toContain('Child of Aster Finch and Wren Finch')
  expect(rows[1].querySelector('.reasons').textContent).toBe(
    'Similar name · In the chosen branch'
  )
  // Nothing is picked for the reviewer.
  expect(root.querySelector('[name=match]:checked')).toBeNull()
  expect(root.querySelector('#confirm').disabled).toBe(true)
  rows[0].querySelector('input').click()
  await view.updateComplete
  root.querySelector('#confirm').click()
  await vi.waitFor(() =>
    expect(body(fetch, fetch.mock.calls.length - 1).person).toBe('listed')
  )
})

it('offers no choice of an expected person who already has an account', async () => {
  const {view, root} = reviewCard({
    expected: {person: person('listed', 'Rowan Finch'), taken: true},
  })
  await shown(view, 'This person already has an account.')
  expect(root.querySelector('[value=listed]').disabled).toBe(true)
})

it('leads to a relative for somebody new, and looks again on request', async () => {
  const {fetch, view, root} = reviewCard()
  await shown(view, 'Not in the tree yet?')
  const links = [...root.querySelectorAll('.add a')]
  expect(
    links.map(link => [link.getAttribute('href'), link.textContent])
  ).toEqual([
    ['/person/I-aster', 'Add as a child of Aster Finch 1950–'],
    ['/person/I-wren', 'Add as the spouse of Wren Finch 1950–'],
    ['/person/I-lark', 'View Lark Finch 1950–'],
  ])
  root.querySelector('#look-again').click()
  await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(2))
  expect(fetch.mock.calls[1][0]).toMatch(/suggestions\?refresh=1$/)
})

it('keeps the search when no suggestion loads', async () => {
  let fails = true
  const {view, root} = reviewCard({}, () =>
    fails ? reply({message: 'private'}, 503) : reply({suggestions: []})
  )
  await shown(view, 'Suggestions could not be loaded.')
  expect(root.querySelector('grampsjs-form-select-object')).toBeTruthy()
  expect(root.textContent).not.toContain('private')
  fails = false
  root.querySelector('md-text-button').click()
  await shown(view, 'No likely match in the tree.')
})

it.each([
  [{branch: 'other'}, 'Another child of Cora Finch'],
  [{branch: 'unsure'}, 'Not sure which child of Cora Finch'],
  [{}, 'Cora Finch, child of Aster Finch and Wren Finch'],
])('tells the reviewer where the newcomer starts: %s', async (claim, line) => {
  const {view, root} = reviewCard({
    ...claim,
    anchor: {
      name: 'Cora Finch',
      parents: claim.branch ? [] : ['Aster Finch', 'Wren Finch'],
    },
  })
  await view.updateComplete
  expect(root.querySelector('#start').textContent).toBe(line)
})

it('asks for the name again only when the server has none', async () => {
  const fetch = vi.fn(url =>
    url.endsWith('/anchors') ? reply(couple) : reply(status, 201)
  )
  vi.stubGlobal('fetch', fetch)
  const view = mount('grampsjs-guest-identity', {
    appState: {
      ...guest,
      identity: {...guest.identity, guest_claim: {...status, state: 'draft'}},
    },
  })
  await shown(view, 'Leave both empty to keep the name you gave us.')
  await shown(view, 'Lark Holm')
  view.renderRoot.querySelector('[value=lark]').click()
  view.renderRoot.querySelector('form').requestSubmit()
  await shown(view, 'Change my answer')
  expect(body(fetch, 1)).toEqual({choice_id: 'lark', use_intro: false})
})

it('uses the same two short reasons on a sign-up card', async () => {
  const {view, root} = reviewCard({}, () =>
    reply({
      suggestions: [
        {
          person: person('perrin', 'Perrin Reed'),
          reasons: ['name', 'relatives'],
        },
      ],
      relatives: [],
    })
  )
  await shown(view, 'Perrin Reed')
  expect(root.querySelector('.reasons').textContent).toBe(
    'Same first name. Fits the family they named.'
  )
})
