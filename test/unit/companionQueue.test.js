import {afterEach, expect, test, vi} from 'vitest'

import '../../src/views/GrampsjsViewReview.js'
import '../../src/components/GrampsjsMainMenu.js'
import {appState, item, mount, reply} from './companionFixtures.js'

const reviewer = {
  ...appState,
  permissions: {canEdit: true, canViewPrivate: true},
}

afterEach(() => {
  document.body.replaceChildren()
  vi.unstubAllGlobals()
})

test('loads each queue tab, shows counts, and opens the selected item', async () => {
  const counts = {relatives: 1, candidates: 2, parked: 3, finished: 4}
  const fetch = vi.fn(url => {
    if (url.endsWith('/me')) return reply({username: 'reed', role: 3})
    if (url.includes('/queue?view=')) {
      const view = url.split('=').at(-1)
      return reply({
        counts,
        items: [item({id: view, person: {handle: 'P1', name: view}})],
      })
    }
    return reply({
      item: item({id: 'finished'}),
      context: {rows: []},
      checks: [],
    })
  })
  vi.stubGlobal('fetch', fetch)
  const view = mount('grampsjs-view-review', {active: true, appState: reviewer})
  const root = view.shadowRoot ?? (await view.updateComplete, view.shadowRoot)
  await vi.waitFor(() => {
    expect(
      [...root.querySelectorAll('[data-view]')].map(button =>
        button.textContent.trim()
      )
    ).toEqual(['To decide (1)', 'Later (3)', 'Done (4)', 'From research (2)'])
  })
  for (const name of Object.keys(counts)) {
    root.querySelector(`[data-view="${name}"]`).click()
    await vi.waitFor(() =>
      expect(root.querySelector('.queue-row').textContent).toContain(name)
    )
  }
  expect(root.querySelector('.queue-row').textContent).toContain(
    '1 of 2 relatives agree'
  )
  expect(root.querySelector('md-text-button[href="/revisions"]')).toBeTruthy()
  root.querySelector('.queue-row').click()
  await vi.waitFor(() =>
    expect(root.querySelector('grampsjs-companion-item')?.itemId).toBe(
      'finished'
    )
  )
  root.querySelector('.back').click()
  await view.updateComplete
  expect(root.querySelector('grampsjs-companion-item')).toBeNull()
  expect(
    fetch.mock.calls.map(([url]) => url).filter(url => url.includes('/queue?'))
  ).toEqual(
    Object.keys(counts).map(name => `/companion/api/queue?view=${name}`)
  )
})

test.each(['applied', 'reversed'])(
  'shows the relative’s answer in Done and on the %s card',
  async state => {
    const change = item({
      kind: 'birth',
      state,
      mine: true,
      namesakes: [],
      namesakes_total: 0,
      said_different: {
        by: 'Beth Reed',
        people: [
          {name: 'Robin Reed', birth_year: 1990, role: 'child', handle: 'r1'},
        ],
      },
    })
    const mark =
      'Beth Reed said this is somebody else than Robin Reed, born 1990.'
    vi.stubGlobal('fetch', url => {
      if (url.endsWith('/me')) return reply({role: 3})
      if (url.includes('/queue?'))
        return reply({items: [change], counts: {finished: 1}})
      return reply({item: change, context: {rows: []}, checks: []})
    })
    const view = mount('grampsjs-view-review', {
      active: true,
      appState: reviewer,
    })
    const root = view.renderRoot
    await vi.waitFor(() =>
      expect(root.querySelector('[data-view=finished]')).toBeTruthy()
    )
    root.querySelector('[data-view=finished]').click()
    await view.updateComplete
    await vi.waitFor(() =>
      expect(root.querySelector('.queue-row')?.textContent).toContain(mark)
    )
    root.querySelector('.queue-row').click()
    await vi.waitFor(() =>
      expect(
        root.querySelector('grampsjs-companion-item')?.renderRoot.textContent
      ).toContain(mark)
    )
  }
)

test('focuses queue errors and empty results after changing tabs or retrying', async () => {
  let attempts = 0
  vi.stubGlobal(
    'fetch',
    vi.fn(url => {
      if (url.endsWith('/me')) return reply({role: 3})
      if (url.endsWith('candidates') && attempts++ === 0)
        return reply({error: 'unavailable'}, 503)
      return reply({items: [item()], counts: {candidates: 1}})
    })
  )
  const view = mount('grampsjs-view-review', {active: true, appState: reviewer})
  await view.updateComplete
  const root = view.renderRoot
  await vi.waitFor(() =>
    expect(root.querySelector('[data-view=candidates]')).toBeTruthy()
  )
  root.querySelector('[data-view=candidates]').click()
  await vi.waitFor(() => {
    const error = root.querySelector('[role=alert]')
    expect(error).toBeTruthy()
    expect(root.activeElement).toBe(error)
  })
  vi.stubGlobal(
    'fetch',
    vi.fn(() => reply({items: [], counts: null}))
  )
  root.querySelector('md-text-button').click()
  await vi.waitFor(() => {
    const status = root.querySelector('[role=status]')
    expect(status?.textContent.trim()).toBe('No changes in this view.')
    expect(root.activeElement).toBe(status)
  })
})

test('focuses the heading for a change selected near the end of the queue', async () => {
  const entries = Array.from({length: 20}, (_, index) =>
    item({id: String(index), person: {handle: 'P1', name: `Finch ${index}`}})
  )
  const last = entries.at(-1)
  vi.stubGlobal(
    'fetch',
    vi.fn(url => {
      if (url.endsWith('/me')) return reply({role: 3})
      if (url.includes('/queue?view='))
        return reply({items: entries, counts: null})
      return reply({item: last, context: {rows: []}, checks: []})
    })
  )
  const view = mount('grampsjs-view-review', {active: true, appState: reviewer})
  await view.updateComplete
  const root = view.renderRoot
  await vi.waitFor(() =>
    expect(root.querySelectorAll('.queue-row')).toHaveLength(entries.length)
  )
  root.querySelectorAll('.queue-row')[19].click()
  await vi.waitFor(() => {
    const heading = root.activeElement
    expect(heading?.tagName).toBe('H2')
    expect(heading.textContent.trim()).toBe('Was Finch 19 born in 1911?')
  })
})

test('uses the display name or a relative in the queue', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(url =>
      url.endsWith('/me')
        ? reply({role: 3})
        : reply({
            items: [
              item({
                author: {display_name: 'Reed Finch', username: 'reed-login'},
              }),
              item({id: 'other', author: {username: 'other-login'}}),
            ],
            counts: null,
          })
    )
  )
  const view = mount('grampsjs-view-review', {active: true, appState: reviewer})
  await vi.waitFor(() => {
    const [named, unnamed] = view.renderRoot.querySelectorAll('.queue-row')
    expect(named?.textContent).toContain('Reed Finch')
    expect(unnamed?.textContent).toContain('A relative')
    expect(view.renderRoot.textContent).not.toContain('-login')
  })
})

test('labels partner and parent suggestions in the queue', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(url =>
      url.endsWith('/me')
        ? reply({role: 3})
        : reply({
            items: ['partner', 'parent'].map(kind =>
              item({id: kind, kind, proposed: 'Perrin Reed'})
            ),
          })
    )
  )
  const view = mount('grampsjs-view-review', {active: true, appState: reviewer})
  await vi.waitFor(() =>
    expect(
      [...view.renderRoot.querySelectorAll('.queue-row strong')].map(node =>
        node.textContent.replace(/\s+/g, ' ').trim()
      )
    ).toEqual([
      'Is Perrin Reed the partner of Aster Finch?',
      'Is Perrin Reed a parent of Aster Finch?',
    ])
  )
})

test('shows the proposed parent and their impact in the review queue', async () => {
  const proposal = item({
    kind: 'parent',
    field: 'parent',
    proposed: 'Hazel Fernwood',
    parent_role: 'father',
    affects: [{name: 'Otis', birth_year: 1815}],
  })
  vi.stubGlobal(
    'fetch',
    vi.fn(url =>
      url.endsWith('/me') ? reply({role: 3}) : reply({items: [proposal]})
    )
  )
  const view = mount('grampsjs-view-review', {active: true, appState: reviewer})
  await vi.waitFor(() => {
    const row = view.renderRoot.querySelector('.queue-row')
    expect(row?.textContent).toContain('Suggested father: Hazel Fernwood')
    expect(row?.querySelector('.parent-impact')?.textContent.trim()).toBe(
      'This would also be the father of: Otis (born 1815).'
    )
  })
})

test.each([{handle: 'P1', name: 'Aster Finch', years: '1975–'}, null])(
  'opens the relationship report with anchor %j through the report route',
  async person => {
    const createdAt = '2026-12-03T15:00:00Z'
    const fetch = vi.fn(url => {
      if (url.endsWith('/me')) return reply({role: 3})
      if (url.includes('/queue?view='))
        return reply({
          items: [
            {
              id: 'report-17',
              type: 'report',
              author: {display_name: 'Queue name'},
              person,
              state: 'pending',
              created_at: createdAt,
            },
          ],
        })
      if (url.endsWith('/reports/17'))
        return reply({
          item: {
            id: 'report-17',
            author: {display_name: 'Reed Finch', username: 'reed-login'},
            proposed: 'A local historian introduced me as her foster niece.',
            person,
            created_at: createdAt,
            actions: [],
          },
        })
      return reply({error: 'not_found'}, 404)
    })
    vi.stubGlobal('fetch', fetch)
    const view = mount('grampsjs-view-review', {
      active: true,
      appState: reviewer,
    })
    const row = () => view.renderRoot.querySelector('.queue-row')
    await vi.waitFor(() =>
      expect(row()?.textContent).toContain(
        'How is Queue name related to the family?'
      )
    )
    row().click()
    await vi.waitFor(() => {
      const report = view.renderRoot.querySelector('grampsjs-companion-item')
      const detail = report?.renderRoot
      expect(detail?.textContent).toContain('Reed Finch')
      expect(detail.textContent).toContain(
        'A local historian introduced me as her foster niece.'
      )
      expect(detail.textContent).not.toContain('reed-login')
      expect(detail.querySelector('time').dateTime).toBe(createdAt)
      expect(detail.textContent.includes('Aster Finch')).toBe(Boolean(person))
      expect(detail.textContent.includes('1975–')).toBe(Boolean(person))
      expect(detail.querySelector('[data-action], [role=alert]')).toBeNull()
    })
    expect(fetch.mock.calls.map(([url]) => url)).toContain(
      '/companion/api/reports/17'
    )
    expect(fetch.mock.calls.some(([url]) => url.includes('/items/'))).toBe(
      false
    )
  }
)

test('searches eligible members by display name and grants the selected account ID', async () => {
  const accounts = [
    {
      user_id: 'editor-1',
      username: 'editor-login',
      display_name: 'Lake Finch',
      role: 3,
    },
    {user_id: 'owner-1', username: 'owner-login', role: 4},
  ]
  let candidates = [
    {user_id: 'member-2', display_name: 'Reed Finch'},
    {user_id: 'member-3', display_name: 'Aster Finch'},
  ]
  const fetch = vi.fn((url, options) => {
    if (url.endsWith('/me')) return reply({role: 4})
    if (url.includes('/queue?')) return reply({items: []})
    if (url.endsWith('/admins/candidates')) return reply({accounts: candidates})
    if (options.method === 'POST') {
      const {user_id: id} = JSON.parse(options.body)
      const candidate = candidates.find(entry => entry.user_id === id)
      if (!candidate) return reply({error: 'invalid'}, 422)
      const account = {...candidate, user_id: id, role: 3}
      accounts.push(account)
      candidates = candidates.filter(entry => entry.user_id !== id)
      return reply({account})
    }
    if (options.method === 'DELETE') return reply({account: accounts.shift()})
    return reply({accounts})
  })
  vi.stubGlobal('fetch', fetch)
  const view = mount('grampsjs-view-review', {active: true, appState: reviewer})
  const roles = () => view.renderRoot.querySelector('grampsjs-companion-roles')
  await vi.waitFor(() => expect(roles()).toBeTruthy())
  const root = roles().renderRoot
  const details = root.querySelector('details')
  details.open = true
  details.dispatchEvent(new Event('toggle'))
  await vi.waitFor(() => expect(root.textContent).toContain('Lake Finch'))
  expect(root.textContent).toContain('A relative')
  expect(root.textContent).not.toContain('-login')
  expect(root.querySelector('md-text-button').getAttribute('aria-label')).toBe(
    'Remove editor role from Lake Finch'
  )
  const search = root.querySelector('md-outlined-text-field')
  search.value = 'rEEd'
  search.dispatchEvent(new Event('input'))
  await roles().updateComplete
  expect(
    [...root.querySelectorAll('md-select-option')]
      .map(option => option.value)
      .filter(Boolean)
  ).toEqual(['member-2'])

  const submit = () =>
    root
      .querySelector('form')
      .dispatchEvent(new Event('submit', {cancelable: true}))
  submit()
  expect(
    fetch.mock.calls.some(([, options]) => options.method === 'POST')
  ).toBe(false)
  const select = root.querySelector('md-outlined-select')
  const option = select.querySelector('md-select-option[value="member-2"]')
  // Happy DOM does not resolve Material's nested menu slots.
  Object.defineProperty(select, 'value', {value: option.value, writable: true})
  select.dispatchEvent(new Event('change'))
  await roles().updateComplete
  submit()
  await vi.waitFor(() =>
    expect(root.querySelector('ul').textContent).toContain('Reed Finch')
  )
  const post = fetch.mock.calls.find(([, options]) => options.method === 'POST')
  expect(post[0]).toBe('/companion/api/admins')
  expect(JSON.parse(post[1].body)).toEqual({user_id: 'member-2'})
  expect(root.querySelector('md-select-option[value="member-2"]')).toBeNull()

  root.querySelector('md-text-button').click()
  await vi.waitFor(() =>
    expect(
      fetch.mock.calls.find(([, options]) => options.method === 'DELETE')?.[0]
    ).toBe('/companion/api/admins/editor-1')
  )
})

test('hides review navigation and makes no direct queue request for a non-editor', async () => {
  const fetch = vi.fn()
  vi.stubGlobal('fetch', fetch)
  const state = {...appState, frontendConfig: {}, path: {page: 'review'}}
  const menu = mount('grampsjs-main-menu', {appState: state})
  const view = mount('grampsjs-view-review', {active: true, appState: state})
  await Promise.all([menu.updateComplete, view.updateComplete])
  expect(menu.shadowRoot.querySelector('a[href="/review"]')).toBeNull()
  expect(view.shadowRoot.textContent).toContain('You do not have access')
  expect(fetch).not.toHaveBeenCalled()
  menu.appState = {...state, permissions: reviewer.permissions}
  await menu.updateComplete
  expect(menu.shadowRoot.querySelector('a[href="/review"]')).toBeTruthy()
})

test('shows the disagreement badge only for rows with open comments', async () => {
  const fetch = vi.fn(url =>
    url.endsWith('/me')
      ? reply({role: 3})
      : reply({
          counts: {relatives: 3},
          items: [
            item({id: 'with-comments', open_disagreements: 2}),
            item({id: 'no-comments', open_disagreements: 0}),
            item({id: 'older-summary'}),
          ],
        })
  )
  vi.stubGlobal('fetch', fetch)
  const view = mount('grampsjs-view-review', {active: true, appState: reviewer})
  const root = view.renderRoot
  await vi.waitFor(() =>
    expect(root.querySelectorAll('.queue-row')).toHaveLength(3)
  )
  const badges = root.querySelectorAll('.disagreement-badge')
  expect(badges).toHaveLength(1)
  expect(badges[0].textContent.trim()).toBe('Disagreement (2)')
  expect(badges[0].closest('button').value).toBe('with-comments')
})

test('refreshes the inbox after resolving its last open disagreement without refreshing the tree', async () => {
  const finished = item({state: 'applied', open_disagreements: 1})
  const comment = {
    id: 7,
    revision: 1,
    reason: 'Check the register.',
    state: 'open',
    created_at: '2026-12-18T18:00:00Z',
  }
  let resolved = false
  const fetch = vi.fn((url, {method}) => {
    if (url.endsWith('/me')) return reply({role: 3})
    if (url.includes('/queue?'))
      return reply({
        counts: {relatives: resolved ? 0 : 1},
        items: resolved ? [] : [finished],
      })
    if (method === 'POST') {
      resolved = true
      return reply({disagreement: {...comment, state: 'resolved'}})
    }
    return reply({
      item: finished,
      disagreements: [comment],
      discussion: {can_post: true, can_edit: true, can_resolve: true},
    })
  })
  vi.stubGlobal('fetch', fetch)
  const dbChanged = vi.fn()
  window.addEventListener('db:changed', dbChanged)
  try {
    const view = mount('grampsjs-view-review', {
      active: true,
      appState: reviewer,
    })
    const row = () => view.renderRoot.querySelector('.queue-row')
    await vi.waitFor(() => expect(row()).toBeTruthy())
    row().click()
    const discussion = () =>
      view.renderRoot
        .querySelector('grampsjs-companion-item')
        ?.renderRoot.querySelector('grampsjs-companion-actions')
        ?.renderRoot.querySelector('grampsjs-companion-disagreements')
        ?.renderRoot
    await vi.waitFor(() =>
      expect(
        discussion()?.querySelector('[data-comment-action=resolve]')
      ).toBeTruthy()
    )
    discussion().querySelector('[data-comment-action=resolve]').click()
    await vi.waitFor(() =>
      expect(discussion().querySelector('form')).toBeTruthy()
    )
    discussion().querySelector('form').requestSubmit()
    await vi.waitFor(() => {
      expect(resolved).toBe(true)
      expect(row()).toBeNull()
      expect(
        view.renderRoot.querySelector('[data-view=relatives]').textContent
      ).toContain('To decide (0)')
    })
    expect(dbChanged).not.toHaveBeenCalled()
  } finally {
    window.removeEventListener('db:changed', dbChanged)
  }
})

test('keeps the named result across refresh and advances directly to the next question and then an inline claim', async () => {
  const first = item({id: 'first', actions: ['accept']})
  const second = item({
    id: 'second',
    person: {name: 'Cora Reed'},
    actions: ['accept'],
  })
  const claim = item({
    id: 'last',
    kind: 'identity',
    user_id: 'perrin',
    person: {handle: 'P2', name: 'Perrin Reed'},
    actions: ['confirm'],
  })
  let items = [first, second, claim]
  vi.stubGlobal(
    'fetch',
    vi.fn(url =>
      url.endsWith('/me')
        ? reply({role: 3})
        : url.includes('/queue?')
        ? reply({items, counts: {relatives: items.length, candidates: 0}})
        : reply({item: items[0]})
    )
  )
  const view = mount('grampsjs-view-review', {active: true, appState: reviewer})
  const root = view.renderRoot
  await vi.waitFor(() => expect(root.querySelector('.queue-row')).toBeTruthy())
  expect(root.querySelector('[data-view=candidates]')).toBeNull()
  expect(root.querySelector('.review').nextElementSibling.localName).toBe(
    'grampsjs-family-link'
  )
  root.querySelector('.queue-row').click()
  await view.updateComplete
  for (const current of [first, second]) {
    items = items.slice(1)
    root.querySelector('grampsjs-companion-item').dispatchEvent(
      new CustomEvent('companion:item-updated', {
        detail: {
          item: {...current, state: 'applied'},
          message: 'You accepted the change for ' + current.person.name + '.',
        },
      })
    )
    // eslint-disable-next-line no-await-in-loop
    await vi.waitFor(() => {
      expect(root.querySelector('[data-view=relatives]').textContent).toContain(
        'To decide (' + items.length + ')'
      )
      expect(root.activeElement.textContent).toContain(current.person.name)
      expect(root.activeElement.getAttribute('role')).toBe('status')
    })
    root.querySelector('.next').click()
    // eslint-disable-next-line no-await-in-loop
    await vi.waitFor(() =>
      expect(
        root.activeElement?.textContent ||
          root.activeElement?.renderRoot?.activeElement?.textContent
      ).toContain(items[0].person.name)
    )
  }
  expect(root.querySelector('.selection .next')).toBeNull()
  expect(root.activeElement.renderRoot.activeElement.id).toBe('says')
})

test('a slow answer guards the next card through a move but allows keyboard use', async () => {
  const entries = ['Perrin Reed', 'Cora Reed'].map((name, index) =>
    item({
      id: String(index),
      kind: 'identity',
      user_id: String(index),
      person: {name, handle: String(index)},
      actions: ['confirm'],
    })
  )
  let respond
  const posted = vi.fn(
    () =>
      new Promise(resolve => {
        respond = resolve
      })
  )
  vi.stubGlobal('fetch', (url, options) =>
    options.method === 'POST'
      ? posted()
      : url.endsWith('/me')
      ? reply({role: 3})
      : reply({items: entries, counts: {relatives: 2}})
  )
  const view = mount('grampsjs-view-review', {active: true, appState: reviewer})
  const root = view.renderRoot
  const cards = () => root.querySelectorAll('grampsjs-companion-claim')
  await vi.waitFor(() => expect(cards().length).toBe(2))
  const button = card => card.renderRoot.querySelector('#confirm')
  let now = Date.now()
  const clock = vi.spyOn(Date, 'now').mockImplementation(() => now)
  try {
    button(cards()[0]).click()
    await vi.waitFor(() => expect(posted).toHaveBeenCalledOnce())
    now += 3000
    const neighbor = button(cards()[1])
    const pointer = type =>
      neighbor.dispatchEvent(
        new MouseEvent(type, {bubbles: true, composed: true, detail: 1})
      )
    pointer('pointerdown')
    respond(await reply({claim: {version: 'v2'}}))
    await vi.waitFor(() => expect(root.querySelector('.next')).toBeTruthy())
    expect(cards()[0].renderRoot.querySelector('article').style.minHeight).toBe(
      ''
    )
    pointer('click')
    pointer('pointerdown')
    pointer('click')
    expect(posted).toHaveBeenCalledOnce()
    neighbor.click()
    await vi.waitFor(() => expect(posted).toHaveBeenCalledTimes(2))
  } finally {
    clock.mockRestore()
  }
})

test('a slow photo answer refreshes the list without finishing the next report', async () => {
  const reports = ['Aster Reed', 'Briar Reed'].map((name, i) =>
    item({
      id: String(i),
      person: {name},
      kind: 'photo_report',
      type: 'content_report',
      content_report: {
        kind: 'photo',
        media: {title: 'Picnic', handle: 'M1', gramps_id: 'O1'},
      },
      actions: ['done'],
    })
  )
  const response = Promise.withResolvers()
  let items = reports
  const fetch = vi.fn((url, options) =>
    options.method === 'POST'
      ? response.promise
      : url.endsWith('/me')
      ? reply({role: 3})
      : reply({items, counts: {relatives: items.length}})
  )
  vi.stubGlobal('fetch', fetch)
  const root = mount('grampsjs-view-review', {
    active: true,
    appState: reviewer,
  }).renderRoot
  const form = () =>
    root
      .querySelector('grampsjs-companion-content-report')
      ?.renderRoot.querySelector('form')
  await vi.waitFor(() =>
    expect(root.querySelectorAll('.queue-row')).toHaveLength(2)
  )
  root.querySelector('.queue-row').click()
  await vi.waitFor(() => expect(form()).toBeTruthy())
  form().requestSubmit()
  await vi.waitFor(() =>
    expect(fetch.mock.calls.some(([, opts]) => opts.method === 'POST')).toBe(
      true
    )
  )
  root.querySelector('[value="1"]').click()
  await vi.waitFor(() =>
    expect(root.querySelector('h2').textContent).toContain('Briar')
  )
  const done = vi.fn()
  root
    .querySelector('grampsjs-companion-content-report')
    .addEventListener('companion:content-report-done', done)
  items = reports.slice(1)
  response.resolve(
    await reply({item: {...reports[0], state: 'done', actions: []}})
  )
  await vi.waitFor(() =>
    expect(root.querySelectorAll('.queue-row')).toHaveLength(1)
  )
  expect(root.querySelector('#result')).toBeNull()
  expect(form()).toBeTruthy()
  expect(done.mock.calls[0][0].detail.message).toContain('Aster Reed')
})

function reviewQueue(read) {
  vi.stubGlobal('fetch', (url, options) =>
    url.endsWith('/me') ? reply({role: 3}) : read(url, options)
  )
  return mount('grampsjs-view-review', {active: true, appState: reviewer})
    .renderRoot
}

test('a failed refresh and retry retain inline Undo and count only the other case', async () => {
  const claim = item({
    kind: 'identity',
    id: 'claim',
    user_id: 'perrin',
    actions: ['confirm'],
  })
  const other = item({id: 'other'})
  const reads = vi
    .fn()
    .mockImplementationOnce(() =>
      reply({items: [claim, other], counts: {relatives: 2}})
    )
    .mockImplementationOnce(() => reply({}, 503))
    .mockImplementation(() => reply({items: [other], counts: {relatives: 1}}))
  const root = reviewQueue((url, opts) =>
    opts.method === 'POST'
      ? reply({claim: {version: 'v2'}})
      : url.includes('/queue?')
      ? reads()
      : reply({})
  )
  const undo = () =>
    root
      .querySelector('grampsjs-companion-claim')
      ?.renderRoot.querySelector('#undo')
  await vi.waitFor(() =>
    expect(
      root
        .querySelector('grampsjs-companion-claim')
        ?.renderRoot.querySelector('#confirm')
    ).toBeTruthy()
  )
  root
    .querySelector('grampsjs-companion-claim')
    .renderRoot.querySelector('#confirm')
    .click()
  await vi.waitFor(() => expect(undo()).toBeTruthy())
  root.host._loadQueue()
  await vi.waitFor(() =>
    expect(root.querySelector('#queue-error')).toBeTruthy()
  )
  expect(undo()).toBeTruthy()
  root.querySelector('.inbox md-text-button').click()
  await vi.waitFor(() =>
    expect(root.querySelector('[data-view=relatives]').textContent).toContain(
      'To decide (1)'
    )
  )
  expect(undo()).toBeTruthy()
})

test('Next waits for fresh rows and a selected card offers retry', async () => {
  const first = item({id: 'first', actions: ['accept']})
  const second = item({id: 'second'})
  const response = Promise.withResolvers()
  const reads = vi
    .fn()
    .mockImplementationOnce(() =>
      reply({items: [first, second], counts: {relatives: 2}})
    )
    .mockImplementationOnce(() => response.promise)
    .mockImplementation(() => reply({items: [], counts: {relatives: 0}}))
  const root = reviewQueue(url =>
    url.includes('/queue?') ? reads() : reply({item: first})
  )
  await vi.waitFor(() => expect(root.querySelector('.queue-row')).toBeTruthy())
  root.querySelector('.queue-row').click()
  await root.host.updateComplete
  root.querySelector('grampsjs-companion-item').dispatchEvent(
    new CustomEvent('companion:item-updated', {
      detail: {
        item: {...first, state: 'applied', actions: []},
        action: 'accept',
        message: 'Accepted',
      },
    })
  )
  await root.host.updateComplete
  expect(root.querySelector('.next')?.disabled ?? true).toBe(true)
  response.resolve(await reply({}, 503))
  await vi.waitFor(() =>
    expect(root.querySelector('.selection [role=alert]')).toBeTruthy()
  )
  expect(root.querySelector('.next')?.disabled ?? true).toBe(true)
  root.querySelector('.selection [role=alert] + md-text-button').click()
  await vi.waitFor(() =>
    expect(root.querySelector('[data-view=relatives]').textContent).toContain(
      'To decide (0)'
    )
  )
  expect(root.querySelector('.next')).toBeNull()
})

test.each([0, 1])(
  'a rejection stays visible in the row and panel with %i open disagreements',
  async openDisagreements => {
    const rejected = item({
      state: 'rejected',
      open_disagreements: openDisagreements,
      proposed: '1900',
      person: {name: 'Rowan Reed'},
    })
    const root = reviewQueue(url =>
      url.includes('/queue?')
        ? reply({
            items: [rejected],
            counts: {relatives: openDisagreements, finished: 1},
          })
        : reply({item: rejected})
    )
    await vi.waitFor(() =>
      expect(root.querySelector('.queue-row')).toBeTruthy()
    )
    if (!openDisagreements) {
      root.querySelector('[data-view=finished]').click()
      await root.host.updateComplete
    }
    await vi.waitFor(() =>
      expect(root.querySelector('.queue-row')?.textContent).toContain(
        'Rejected'
      )
    )
    root.querySelector('.queue-row').click()
    await vi.waitFor(() =>
      expect(
        root.querySelector('grampsjs-companion-item')?.renderRoot.textContent
      ).toContain('Rejected')
    )
  }
)

test('the same name, sign-in address and tree years identify a claim', async () => {
  const entry = item({
    kind: 'identity',
    author: {display_name: 'Olivia Finch'},
    person: {name: 'Olivia Finch', years: '1990–'},
    email: 'olivia@example.test',
    actions: ['confirm'],
  })
  const root = reviewQueue(() =>
    reply({items: [entry], counts: {relatives: 1}})
  )
  await vi.waitFor(() =>
    expect(
      root.querySelector('grampsjs-companion-claim')?.renderRoot.textContent
    ).toContain('Is this really Olivia Finch?')
  )
  const text = root.querySelector('grampsjs-companion-claim').renderRoot
    .textContent
  expect(text).toContain('olivia@example.test')
  expect(text).toContain('Olivia Finch, born 1990, in the tree')
  const styles = root.host.constructor.styles.at(-1).cssText
  expect(styles).toContain('repeat(3, minmax(0, 1fr))')
  expect(styles).toContain('h2:focus-visible')
})

test('the waiting suggestion link selects its own card', async () => {
  const addition = item({id: 'addition', actions: ['reject']})
  vi.stubGlobal('fetch', url =>
    url.endsWith('/me')
      ? reply({role: 3})
      : url.includes('/queue?')
      ? reply({items: [item(), addition], counts: {relatives: 2}})
      : reply({item: addition})
  )
  const root = mount('grampsjs-view-review', {
    active: true,
    appState: {...reviewer, path: {page: 'review', pageId: 'addition'}},
  }).renderRoot
  await vi.waitFor(() =>
    expect(root.querySelector('grampsjs-companion-item')?.itemId).toBe(
      'addition'
    )
  )
})

test('the answer puts Undo beside a filled Next and folds the details', async () => {
  const first = item({id: 'first', actions: ['accept', 'reject']})
  const saved = {...first, state: 'validated', actions: ['note', 'reverse']}
  const second = item({id: 'second'})
  let items = [first, second]
  const root = reviewQueue((url, opts) => {
    if (url.includes('/queue?'))
      return reply({items, counts: {relatives: items.length}})
    if (opts.method === 'POST') {
      if (url.endsWith('/reverse')) {
        items = [first, second]
        return reply({
          item: {...first, state: 'reversed', actions: ['note']},
        })
      }
      items = [second]
      return reply({
        item: saved,
        created: null,
      })
    }
    return reply({item: items.includes(first) ? first : saved})
  })
  await vi.waitFor(() => expect(root.querySelector('.queue-row')).toBeTruthy())
  root.querySelector('.queue-row').click()
  const detail = () => root.querySelector('grampsjs-companion-item')?.renderRoot
  const accept = () =>
    detail()
      ?.querySelector('grampsjs-companion-actions')
      ?.renderRoot.querySelector('[data-action=accept]')
  await vi.waitFor(() => expect(accept()).toBeTruthy())
  accept().click()
  await vi.waitFor(() =>
    expect(root.querySelector('.next')?.localName).toBe('md-filled-button')
  )
  expect(root.querySelector('#result').textContent).toContain('Aster Finch')
  expect(
    root
      .querySelector('grampsjs-companion-actions')
      .renderRoot.querySelector('[data-action=reverse]')
      .textContent.trim()
  ).toBe('Undo')
  expect(root.querySelector('#details').hidden).toBe(true)
  root.querySelector('#show-details').click()
  await root.host.updateComplete
  expect(root.querySelector('#details').hidden).toBe(false)
  expect(detail().textContent).toContain('Birth register')
  root.querySelector('#show-details').click()
  await root.host.updateComplete
  const controls = root.querySelector('grampsjs-companion-actions').renderRoot
  controls.querySelector('[data-action=reverse]').click()
  await vi.waitFor(() =>
    expect(controls.querySelector('md-dialog')).toBeTruthy()
  )
  controls.querySelector('md-dialog md-text-button:not([autofocus])').click()
  await vi.waitFor(() =>
    expect(root.querySelector('#result').textContent).toContain(
      'You undid the change for Aster Finch.'
    )
  )
  await vi.waitFor(() =>
    expect(root.querySelector('[data-view=relatives]').textContent).toContain(
      'To decide (2)'
    )
  )
})
