import {afterEach, expect, it, vi} from 'vitest'
import {GrampsJs} from '../../src/GrampsJs.js'
import {appState, item, mount, reply} from './companionFixtures.js'

const relative = {handle: 'aster-person', name: 'Aster Finch'}
const selected = {
  handle: relative.handle,
  gramps_id: 'I1001',
  profile: {name_given: 'Aster', name_surname: 'Finch'},
}
const introduction = {
  id: 'intro-1',
  relative,
  name: 'Reed Finch',
  relation: 'mother',
  birth_year: 1980,
  note: 'We met at the reunion.',
  state: 'open',
  created_at: '2026-12-20T00:00:00Z',
}
const member = {
  ...appState,
  auth: {...appState.auth, claims: {sub: 'fixture-member', tree: 'test-tree'}},
  identity: {verified_link: false, claim: null},
  apiGet: vi.fn(async () => ({data: {full_name: 'Reed Finch'}})),
}

afterEach(() => {
  document.body.replaceChildren()
  localStorage.clear()
  window.history.replaceState(null, '', '/')
  vi.unstubAllGlobals()
})

function select(root, object = selected) {
  root
    .querySelector('grampsjs-form-select-object')
    .dispatchEvent(
      new CustomEvent('select-object:changed', {detail: {objects: [{object}]}})
    )
}

it.each([
  ['mother', 'Aster Finch is my mother.', 201],
  ['father', 'Aster Finch is my father.', 200],
  ['son', 'Aster Finch is my son.', 201],
  ['daughter', 'Aster Finch is my daughter.', 201],
  ['husband', 'Aster Finch is my husband.', 201],
  ['wife', 'Aster Finch is my wife.', 201],
  ['brother', 'Aster Finch is my brother.', 201],
  ['sister', 'Aster Finch is my sister.', 201],
  ['other', 'Aster Finch is a relative of mine.', 201],
])(
  'sends a plain introduction for %s after confirmation',
  async (relation, sentence, status) => {
    const fetch = vi.fn(() =>
      reply({introduction: {...introduction, relation}}, status)
    )
    vi.stubGlobal('fetch', fetch)
    const view = mount('grampsjs-view-identity', {
      active: true,
      appState: member,
    })
    const submitted = vi.fn()
    const browse = vi.fn()
    view.addEventListener('identity:submitted', submitted)
    view.addEventListener('identity:done', browse)
    await view.updateComplete
    const root = view.renderRoot
    root.querySelector('#not-there').click()
    await view.updateComplete
    expect(root.querySelector('h1').textContent.trim()).toBe(
      "No problem. Tell us how you fit in, and we'll add you."
    )
    select(root)
    await view.updateComplete
    const form = root.querySelector('form')
    await vi.waitFor(() => expect(form.elements.name.value).toBe('Reed'))
    expect(form.elements.last_name.value).toBe('Finch')
    form.querySelector(`[value=${relation}]`).click()
    form.elements.born.value = '1980'
    form.elements.note.value = '  We met at the reunion.  '
    form.requestSubmit()
    await view.updateComplete
    expect(
      root.querySelector('#relationship-confirmation').textContent.trim()
    ).toBe(sentence)
    expect(fetch).not.toHaveBeenCalled()
    root.querySelector('#change-relationship').click()
    await vi.waitFor(() =>
      expect(root.querySelector('#relationship-confirmation')).toBeNull()
    )
    expect(form.elements.born.value).toBe('1980')
    expect(form.elements.note.value).toBe('  We met at the reunion.  ')
    form.requestSubmit()
    await view.updateComplete
    const send = root.querySelector('#confirm-relationship')
    expect(send.textContent.trim()).toBe('Yes, send it')
    send.click()
    await vi.waitFor(() => {
      const result = root.querySelector('#identity-result')
      expect(result?.textContent.trim()).toBe(
        "Thank you. We'll add you to the tree. You can look around now."
      )
      expect(root.activeElement).toBe(result)
    })
    expect(fetch).toHaveBeenCalledOnce()
    const [[url, options]] = fetch.mock.calls
    expect(url).toBe('/companion/api/me/introductions')
    expect(options.method).toBe('POST')
    expect(JSON.parse(options.body)).toEqual({
      relative: relative.handle,
      relation,
      name: 'Reed Finch',
      birth_year: 1980,
      note: 'We met at the reunion.',
    })
    expect(submitted.mock.calls[0][0].detail).toEqual({
      introduction: {...introduction, relation},
    })
    expect(root.querySelector('#leave').textContent.trim()).toBe(
      'Browse the tree'
    )
    root.querySelector('#leave').click()
    expect(browse).toHaveBeenCalledOnce()
  }
)

it.each([
  ['open', 'Waiting for an admin'],
  ['done', 'Done'],
])(
  'shows an introduction in My suggestions with %s state',
  async (state, label) => {
    vi.stubGlobal(
      'fetch',
      vi.fn(() => reply({items: []}))
    )
    const view = mount('grampsjs-view-my-suggestions', {
      active: true,
      appState: {
        ...member,
        identity: {...member.identity, introduction: {...introduction, state}},
      },
    })
    await vi.waitFor(() => {
      const row = view.renderRoot.querySelector('article')
      expect(row?.textContent).toContain(
        'You told us: Aster Finch is your mother.'
      )
      expect(row.textContent).toContain(label)
    })
  }
)

const introRow = {
  id: introduction.id,
  kind: 'introduction',
  actions: ['done'],
  person: relative,
  state: introduction.state,
  created_at: introduction.created_at,
  introduction,
}

it.each([
  ['intro-1', introRow, 'link'],
  ['intro-1', introRow, 'done'],
  [
    'report-7',
    {id: 'report-7', type: 'report', state: 'pending', person: relative},
    'link',
  ],
  [
    'report-7',
    {id: 'report-7', type: 'report', state: 'pending', person: relative},
    'done',
  ],
])(
  'lets a reviewer complete %s (%j) by %s without changing the tree',
  async (id, entry, action) => {
    let done = false
    const fetch = vi.fn((url, options) => {
      if (url.endsWith('/me')) return reply({role: 3})
      if (url.endsWith('/queue?view=relatives'))
        return reply({
          items: done ? [] : [entry],
          counts: {relatives: done ? 0 : 1},
        })
      if (url.endsWith('/reports/7'))
        return reply({item: {...entry, proposed: 'We met at the reunion.'}})
      if (
        url === `/companion/api/introductions/${id}/done` &&
        options.method === 'POST'
      ) {
        done = true
        return reply({introduction: {...introduction, state: 'done'}})
      }
      return reply({error: 'not_found'}, 404)
    })
    vi.stubGlobal('fetch', fetch)
    const dbChanged = vi.fn()
    window.addEventListener('db:changed', dbChanged)
    try {
      const view = mount('grampsjs-view-review', {
        active: true,
        appState: {
          ...member,
          permissions: {canEdit: true},
          apiGet: vi.fn(async () => ({data: selected})),
        },
      })
      const root = view.renderRoot
      await vi.waitFor(() =>
        expect(root.querySelector('.queue-row')).toBeTruthy()
      )
      root.querySelector('.queue-row').click()
      let card
      await vi.waitFor(() => {
        const pane = root.querySelector('.selection')
        const detail =
          pane.querySelector('grampsjs-companion-item')?.renderRoot ?? pane
        card = detail.querySelector(
          'grampsjs-companion-introduction'
        )?.renderRoot
        expect(card?.querySelector('#link-person')?.textContent.trim()).toBe(
          'Link to a person'
        )
        expect(card.querySelector('#mark-done').textContent.trim()).toBe(
          'Mark done'
        )
      })
      if (id.startsWith('intro-')) {
        expect(card.textContent).toContain(
          'Reed Finch says: Aster Finch is my mother.'
        )
        expect(card.textContent).toContain('Born 1980.')
        expect(card.textContent).toContain('Note: We met at the reunion.')
        await vi.waitFor(() =>
          expect(card.querySelector('[href="/person/I1001"]')).toBeTruthy()
        )
      }
      if (action === 'link') {
        card.querySelector('#link-person').click()
        await vi.waitFor(() =>
          expect(card.querySelector('grampsjs-form-select-object')).toBeTruthy()
        )
        select(card, {
          ...selected,
          handle: 'reed-person',
          profile: {name_given: 'Reed', name_surname: 'Finch'},
        })
        await vi.waitFor(() =>
          expect(card.querySelector('#confirm-link').disabled).toBe(false)
        )
        expect(
          fetch.mock.calls.filter(([, options]) => options.method === 'POST')
        ).toHaveLength(0)
        expect(card.querySelector('#confirm-link').textContent.trim()).toBe(
          'Confirm'
        )
        card.querySelector('#confirm-link').click()
      } else {
        card.querySelector('#mark-done').click()
        if (id.startsWith('intro-')) {
          await vi.waitFor(() =>
            expect(card.querySelector('#confirm-done')).toBeTruthy()
          )
          card.querySelector('#confirm-done').click()
        }
      }
      await vi.waitFor(() =>
        expect(root.querySelector('.queue-row')).toBeNull()
      )
      const posts = fetch.mock.calls.filter(
        ([, options]) => options.method === 'POST'
      )
      expect(
        posts.map(([url, options]) => [url, JSON.parse(options.body)])
      ).toEqual([
        [
          `/companion/api/introductions/${id}/done`,
          {person: action === 'link' ? 'reed-person' : null},
        ],
      ])
      expect(dbChanged).not.toHaveBeenCalled()
    } finally {
      window.removeEventListener('db:changed', dbChanged)
    }
  }
)

it('returns to the previous in-site page from the automatic first page', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(url =>
      url.endsWith('/me')
        ? reply({introduction: null})
        : reply({...member.identity, required: true})
    )
  )
  const app = {
    appState: {...member, path: {page: 'home'}},
    _identityRequest: 0,
    _identityKey: GrampsJs.prototype._identityKey,
    _handleNav: vi.fn(),
    _updateAppState: vi.fn(),
  }
  await GrampsJs.prototype._loadIdentity.call(app, true)
  expect(app._handleNav).toHaveBeenCalledExactlyOnceWith({
    detail: {path: 'identity'},
  })
})

it.each(['password', 'confirm-decline'])(
  'returns from the invitation %s with browser Back',
  async step => {
    const fetch = vi.fn(() => reply({person: relative}))
    vi.stubGlobal('fetch', fetch)
    window.history.replaceState(null, '', '/invite')
    const view = mount('grampsjs-invite', {token: 'fixture-invitation'})
    await vi.waitFor(() =>
      expect(view.renderRoot.querySelector('#yes')).toBeTruthy()
    )
    view.renderRoot.querySelector(step === 'password' ? '#yes' : '#no').click()
    await view.updateComplete
    expect(view._step).toBe(step)
    window.history.back()
    await vi.waitFor(() =>
      expect(view.renderRoot.querySelector('#yes')).toBeTruthy()
    )
    expect(window.location.pathname).toBe('/invite')
    expect(fetch).toHaveBeenCalledOnce()
  }
)

it('announces the tree update after the deciding Agree vote', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(() => reply({item: item({state: 'validated'})}))
  )
  const actions = mount('grampsjs-companion-actions', {
    item: item({state: 'tentative', actions: ['agree']}),
    allowed: ['agree'],
  })
  await actions.updateComplete
  actions.renderRoot.querySelector('[data-action=agree]').click()
  await vi.waitFor(() =>
    expect(
      actions.renderRoot.querySelector('[role=status]')?.textContent.trim()
    ).toBe('Thank you. The tree has been updated.')
  )
})

it('hides internal match evidence on the voting card and keeps genuine evidence', async () => {
  const overlays = mount('grampsjs-companion-overlays', {
    items: [
      item({
        id: 'internal',
        actions: ['agree'],
        source: 'First sign-in self-match: child of the named person',
      }),
      item({id: 'genuine', actions: ['agree'], source: 'Birth register'}),
    ],
  })
  await overlays.updateComplete
  expect(overlays.renderRoot.textContent).toContain(
    'How they know: Birth register'
  )
  expect(overlays.renderRoot.textContent).not.toContain(
    'First sign-in self-match'
  )
})

it('excludes internal match evidence from Recently changed for a relative', async () => {
  const notes = [
    {
      object_type: 'note',
      object: {
        text: {string: 'First sign-in self-match: child of the named person'},
      },
    },
    {object_type: 'note', object: {text: {string: 'Reunion record'}}},
  ]
  const view = mount('grampsjs-view-recently-changed', {
    active: true,
    appState: {...member, apiGet: vi.fn(async () => ({data: notes}))},
  })
  await vi.waitFor(() =>
    expect(
      view.renderRoot.querySelector('grampsjs-search-result-list')?.data
    ).toEqual([notes[1]])
  )
})

it.each([
  ['I1001', 'You'],
  ['I1002', 'Main person'],
  ['', 'Main person'],
])('labels the home person %s as %s', async (id, label) => {
  const home = mount('grampsjs-home-person', {
    appState: {...member, linkedPerson: selected},
    homePersonGrampsId: id,
  })
  await home.updateComplete
  expect(home.renderRoot.querySelector('h3').textContent.trim()).toBe(label)
})

it('offers name search again after an introduction done without a verified link', async () => {
  const view = mount('grampsjs-view-identity', {
    active: true,
    appState: {
      ...member,
      identity: {...member.identity, introduction},
    },
  })
  await view.updateComplete
  const root = view.renderRoot
  expect(root.textContent).toContain("We'll add you to the tree.")
  view.appState = {
    ...member,
    identity: {
      ...member.identity,
      introduction: {...introduction, state: 'done'},
    },
  }
  await view.updateComplete
  expect(root.textContent).toContain(
    'An admin has answered. Search for your name again.'
  )
  expect(root.querySelector('grampsjs-form-select-object')).toBeTruthy()
  expect(root.textContent).not.toContain("We'll add you to the tree.")
  view.appState = {
    ...view.appState,
    identity: {...view.appState.identity, verified_link: true},
  }
  await view.updateComplete
  expect(root.textContent).toContain('Your identity has been confirmed.')
  expect(root.querySelector('grampsjs-form-select-object')).toBeNull()
})

it('asks for confirmation before an admin closes an introduction without a link', async () => {
  const fetch = vi.fn(() =>
    reply({introduction: {...introduction, state: 'done'}})
  )
  vi.stubGlobal('fetch', fetch)
  const card = mount('grampsjs-companion-introduction', {
    appState: {...member, permissions: {canEdit: true}},
    entry: introduction,
  })
  const done = vi.fn()
  card.addEventListener('companion:introduction-done', done)
  await card.updateComplete
  const root = card.renderRoot
  expect(root.querySelector('md-filled-button').textContent.trim()).toBe(
    'Link to a person'
  )
  root.querySelector('#mark-done').click()
  await card.updateComplete
  expect(root.textContent).toContain(
    'Finish without linking Reed Finch? They will be asked to search again.'
  )
  expect(fetch).not.toHaveBeenCalled()
  root.querySelector('#cancel-done').click()
  await card.updateComplete
  expect(root.querySelector('#mark-done')).toBeTruthy()
  expect(fetch).not.toHaveBeenCalled()
  root.querySelector('#mark-done').click()
  await card.updateComplete
  root.querySelector('#confirm-done').click()
  await vi.waitFor(() => expect(done).toHaveBeenCalledOnce())
  expect(fetch).toHaveBeenCalledExactlyOnceWith(
    '/companion/api/introductions/intro-1/done',
    expect.objectContaining({
      method: 'POST',
      body: JSON.stringify({person: null}),
    })
  )
})

it('loads a linked relative’s startup profile with one companion read', async () => {
  const fetch = vi.fn(() => reply({verified_link: true, introduction: null}))
  vi.stubGlobal('fetch', fetch)
  const app = {
    appState: {...member, path: {page: 'home'}},
    _identityRequest: 0,
    _identityKey: GrampsJs.prototype._identityKey,
    _handleNav: vi.fn(),
    _updateAppState(change) {
      this.appState = {...this.appState, ...change}
    },
  }
  await GrampsJs.prototype._loadIdentity.call(app, true)
  expect(fetch.mock.calls.map(([url]) => url)).toEqual(['/companion/api/me'])
  expect(app.appState.identity.verified_link).toBe(true)
  expect(app._handleNav).not.toHaveBeenCalled()
})
