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
          id.startsWith('intro-') ? 'Search the tree' : 'Link to a person'
        )
        expect(card.querySelector('#mark-done').textContent.trim()).toBe(
          id.startsWith('intro-') ? 'Finish without linking' : 'Mark done'
        )
      })
      if (id.startsWith('intro-')) {
        expect(root.querySelector('.queue-row').textContent).toContain(
          'Says Aster Finch is their mother'
        )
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
  expect(root.querySelector('#link-person').textContent.trim()).toBe(
    'Search the tree'
  )
  root.querySelector('#mark-done').click()
  await card.updateComplete
  expect(root.textContent).toContain(
    'Finish without linking Reed Finch? They will be asked to search again.'
  )
  expect(
    fetch.mock.calls.filter(([, opts]) => opts.method === 'POST')
  ).toHaveLength(0)
  root.querySelector('#cancel-done').click()
  await card.updateComplete
  expect(root.querySelector('#mark-done')).toBeTruthy()
  expect(
    fetch.mock.calls.filter(([, opts]) => opts.method === 'POST')
  ).toHaveLength(0)
  root.querySelector('#mark-done').click()
  await card.updateComplete
  root.querySelector('#confirm-done').click()
  await vi.waitFor(() => expect(done).toHaveBeenCalledOnce())
  expect(fetch.mock.calls.filter(([, opts]) => opts.method === 'POST')).toEqual(
    [
      [
        '/companion/api/introductions/intro-1/done',
        expect.objectContaining({
          method: 'POST',
          body: JSON.stringify({person: null}),
        }),
      ],
    ]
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

it('links the first likely person in two taps and leaves taken people visible', async () => {
  const people = ['Perrin Reed', 'Perrin Moss'].map((name, i) => ({
    person: {handle: 'P' + i, name, years: '1980–', parents: ['Rowan Reed']},
    taken: i === 1,
    reasons: ['name', 'relatives'],
  }))
  const fetch = vi.fn((url, options) =>
    reply(options.method === 'POST' ? {} : {people})
  )
  vi.stubGlobal('fetch', fetch)
  const card = mount('grampsjs-companion-introduction', {
    entry: {
      ...introduction,
      name: 'Perrin',
      relation: 'other',
      note: 'Grandparent Theodore Reed',
    },
    appState: {...member, permissions: {canEdit: true}},
  })
  const done = vi.fn()
  card.addEventListener('companion:introduction-done', done)
  const root = card.renderRoot
  await vi.waitFor(() =>
    expect(root.querySelectorAll('input[type=radio]')).toHaveLength(2)
  )
  expect(fetch.mock.calls[0][0]).toBe(
    '/companion/api/introductions/intro-1/likely'
  )
  expect(root.textContent).toContain('Rowan Reed')
  expect(root.textContent).toContain(
    'Same first name. Fits the family they named.'
  )
  expect(root.querySelector('md-filled-button')).toBeNull()
  expect(root.textContent).toContain('1980–')
  expect(root.querySelector('[value=P1]').disabled).toBe(true)
  root.querySelector('[value=P0]').click()
  await card.updateComplete
  expect(root.querySelector('#confirm-link').textContent.trim()).toBe(
    'Link to Perrin Reed'
  )
  expect(root.querySelector('grampsjs-form-select-object')).toBeNull()
  expect(root.querySelector('#link-person').localName).toBe('md-text-button')
  root.querySelector('#confirm-link').click()
  await vi.waitFor(() => expect(done).toHaveBeenCalledOnce())
  expect(JSON.parse(fetch.mock.calls.at(-1)[1].body)).toEqual({person: 'P0'})
  expect(done.mock.calls[0][0].detail.message).toBe(
    "You linked Perrin's sign-in to Perrin Reed."
  )
})

it('keeps search and offers retry when the likely request fails', async () => {
  const fetch = vi
    .fn()
    .mockImplementationOnce(() => reply({}, 503))
    .mockImplementation(() => reply({people: []}))
  vi.stubGlobal('fetch', fetch)
  const card = mount('grampsjs-companion-introduction', {
    entry: introduction,
    appState: {...member, permissions: {canEdit: true}},
  })
  const root = card.renderRoot
  await vi.waitFor(() => expect(root.textContent).toContain('Try again'))
  root.querySelector('#link-person').click()
  await card.updateComplete
  expect(root.querySelector('grampsjs-form-select-object')).toBeTruthy()
  root.querySelector('#retry-likely').click()
  await vi.waitFor(() =>
    expect(root.textContent).toContain('No likely match in the tree.')
  )
})

it.each([true, false])(
  'prepares a child beside Ina Moss and returns to the same introduction (added %s)',
  async applied => {
    const person = {...selected, handle: 'ina', profile: {families: []}}
    const entry = {
      ...introduction,
      relative: {handle: 'ina', name: 'Ina Moss'},
      name: 'Marlow',
      relation: 'mother',
    }
    const fetch = vi.fn((url, options) => {
      if (url.endsWith('/items/outcome'))
        return reply({outcome: 'votes', admin_review: !applied})
      if (options.method === 'POST')
        return reply(
          {
            item: item({
              kind: 'birth',
              field: 'children',
              person: {...entry.relative, years: ''},
              mine: true,
              admin_review: !applied,
              proposed_name: entry.name,
              proposed: entry.name,
              state: applied ? 'applied' : 'pending',
              actions: applied
                ? ['note', 'reverse', 'undo']
                : [
                    'withdraw',
                    'add_detail',
                    'note',
                    'park',
                    'accept',
                    'reject',
                  ],
            }),
            applied,
            admin_review: !applied,
            created: applied ? 'marlow' : null,
          },
          201
        )
      return reply({
        people: url.includes('include=marlow')
          ? [
              {
                taken: false,
                reasons: ['relatives'],
                person: {
                  handle: 'marlow',
                  name: 'Marlow',
                  parents: ['Ina Moss'],
                },
              },
            ]
          : [],
      })
    })
    vi.stubGlobal('fetch', fetch)
    const card = mount('grampsjs-companion-introduction', {
      entry,
      appState: {
        ...member,
        permissions: {canEdit: true},
        apiGet: vi.fn(() => reply({data: person}).then(res => res.json())),
      },
    })
    const root = card.renderRoot
    await vi.waitFor(() =>
      expect(root.textContent).toContain('Add as a child of Ina Moss')
    )
    expect(root.querySelector('#add-person').localName).toBe('md-filled-button')
    root.querySelector('#add-person').click()
    const form = () =>
      root.querySelector('grampsjs-companion-suggest')?.renderRoot
    await vi.waitFor(() =>
      expect(form()?.querySelector('[name=given]')?.value).toBe('Marlow')
    )
    form().querySelector('[name=source]').value = 'Family record'
    form().querySelector('form').requestSubmit()
    await vi.waitFor(() => expect(form()).toBeUndefined())
    expect(card.entry).toBe(entry)
    if (applied)
      await vi.waitFor(() =>
        expect(root.querySelector('[value=marlow]')).toBeTruthy()
      )
    else
      expect(root.textContent).toContain(
        'An admin will review this before the tree changes.'
      )
  }
)

it.each(['accepted', 'answered', 'review', 'namesake', 'failed', 'conflict'])(
  'adds from an introduction once and handles %s',
  async outcome => {
    const entry = {
      ...introduction,
      name: 'Marlow Vale',
      birth_year: 1971,
      relative: {name: 'Ina Moss', handle: 'ina'},
    }
    const namesakes = [
      {
        handle: 'P3',
        gramps_id: 'I3',
        name: 'Marlow Vale',
        birth_year: null,
        death_year: null,
        role: 'child',
        can_close: true,
      },
    ]
    const change = item({
      id: 'addition',
      revision: 7,
      person: {...entry.relative, years: ''},
      field: 'children',
      current: 'Nothing recorded',
      kind: 'birth',
      proposed: 'Marlow Vale · 1971',
      proposed_name: 'Marlow Vale',
      other_parent_name: null,
      already: null,
      namesakes: outcome === 'namesake' ? namesakes : [],
      namesakes_total: outcome === 'namesake' ? 1 : 0,
      said_different:
        outcome === 'answered' ? {by: 'Beth Reed', people: namesakes} : null,
      unmatched: outcome === 'namesake' ? ['birth'] : [],
      admin_review: ['review', 'namesake'].includes(outcome),
      mine: true,
      actions:
        outcome === 'namesake'
          ? ['accept', 'close', 'add_anyway', 'reject']
          : ['accept', 'reject'],
    })
    const fetch = vi.fn((url, opts) => {
      if (url.endsWith('/items/outcome'))
        return reply({
          outcome: 'votes',
          needed: 1,
          admin_review: change.admin_review,
        })
      if (url.endsWith('/items')) {
        if (outcome === 'answered' && !JSON.parse(opts.body).different_person)
          return reply({code: 'namesake_question', namesakes}, 409)
        return reply(
          {
            item: change,
            applied: false,
            admin_review: change.admin_review,
            created: null,
          },
          201
        )
      }
      if (url.endsWith('/accept')) {
        if (outcome === 'failed') return reply({}, 503)
        if (outcome === 'conflict')
          return reply(
            {
              error: 'conflict',
              code: 'namesake',
              message: 'Review the current item before trying again.',
              item: {
                ...change,
                admin_review: true,
                namesakes_total: 1,
                unmatched: ['birth'],
                actions: ['accept', 'close', 'add_anyway', 'reject'],
                namesakes,
              },
              namesakes,
            },
            409
          )
        return reply({
          item: {...change, state: 'validated', actions: ['note', 'reverse']},
          created: 'marlow',
        })
      }
      return reply({people: []})
    })
    vi.stubGlobal('fetch', fetch)
    const card = mount('grampsjs-companion-introduction', {
      entry,
      appState: {
        ...member,
        permissions: {canEdit: true},
        apiGet: vi.fn(async () => ({
          data: {handle: 'ina', gramps_id: 'I1', profile: {families: []}},
        })),
      },
    })
    const root = card.renderRoot
    await vi.waitFor(() =>
      expect(root.querySelector('#add-person')).toBeTruthy()
    )
    root.querySelector('#add-person').click()
    const form = () =>
      root.querySelector('grampsjs-companion-suggest')?.renderRoot
    await vi.waitFor(() =>
      expect(form()?.querySelector('[name=given]')?.value).toBe('Marlow')
    )
    expect(form().querySelector('[name=surname]').value).toBe('Vale')
    expect(form().querySelector('[name=date]').label).toBe('Birth date')
    expect(form().querySelector('[name=date]').value).toBe('1971')
    expect(form().querySelector('[name=source]').value).toBe(
      'Marlow Vale said so when signing in.'
    )
    expect(form().querySelector('md-filled-button').textContent.trim()).toBe(
      'Add Marlow Vale'
    )
    expect(form().textContent).not.toContain(
      'One other relative needs to agree'
    )
    form().querySelector('form').requestSubmit()
    if (outcome === 'answered') {
      await vi.waitFor(() =>
        expect(
          form().querySelector('#namesake-question')?.textContent
        ).toContain('Is this the same person?')
      )
      form().querySelector('#different-person').click()
    }
    await vi.waitFor(() =>
      expect(root.querySelector('#add-result')).toBeTruthy()
    )
    const posts = fetch.mock.calls.filter(
      ([url, opts]) => opts.method === 'POST' && !url.endsWith('/outcome')
    )
    expect(posts.map(([url]) => url)).toEqual([
      ...(outcome === 'answered' ? ['/companion/api/items'] : []),
      '/companion/api/items',
      ...(['review', 'namesake'].includes(outcome)
        ? []
        : ['/companion/api/items/addition/accept']),
    ])
    if (outcome === 'answered')
      expect(JSON.parse(posts[1][1].body).different_person).toEqual([
        {handle: 'P3', role: 'child'},
      ])
    if (posts.length >= 2)
      expect(JSON.parse(posts.at(-1)[1].body)).toEqual({revision: 7})
    if (['accepted', 'answered'].includes(outcome))
      expect(fetch.mock.calls.at(-1)[0]).toContain('include=marlow')
    else expect(root.querySelector('a[href="/review/addition"]')).toBeTruthy()
  }
)
