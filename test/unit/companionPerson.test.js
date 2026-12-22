import {afterEach, expect, test, vi} from 'vitest'

import '../../src/views/GrampsjsViewPerson.js'
import {appState, item, mount, reply} from './companionFixtures.js'

const person = {
  handle: 'P1',
  gramps_id: 'I1',
  gender: 2,
  profile: {
    name_given: 'Aster',
    name_surname: 'Finch',
    birth: {date: '1909'},
    families: [{handle: 'F1', gramps_id: 'F0001', marriage: {date: '1940'}}],
  },
  primary_name: {first_name: 'Aster', surname_list: []},
  alternate_names: [],
  extended: {},
  backlinks: {},
  family_list: ['F1'],
}
const personState = canEdit => ({
  ...appState,
  settings: {},
  permissions: {canEdit, canViewPrivate: true},
  path: {page: 'person', pageId: 'I1'},
  apiGet: vi.fn(async () => ({data: [person]})),
})

afterEach(() => {
  document.body.replaceChildren()
  vi.unstubAllGlobals()
})

async function openPerson(canEdit = false, state = personState(canEdit)) {
  const view = mount('grampsjs-view-person', {
    active: true,
    grampsId: 'I1',
    appState: state,
  })
  await vi.waitFor(() =>
    expect(
      view.shadowRoot
        .querySelector('grampsjs-person')
        ?.shadowRoot.querySelector('h2')
    ).toBeTruthy()
  )
  return {
    view,
    root: view.shadowRoot.querySelector('grampsjs-person').shadowRoot,
  }
}

test.each([false, true])(
  'shows the suggest form only without EditObject (%s)',
  async canEdit => {
    vi.stubGlobal(
      'fetch',
      vi.fn(() => reply({items: []}))
    )
    const {view, root} = await openPerson(canEdit)
    expect(!!root.querySelector('grampsjs-companion-suggest')).toBe(!canEdit)
    expect(!!view.shadowRoot.querySelector('md-fab')).toBe(canEdit)
  }
)

test('renders a Member person page silently when the companion returns empty lists', async () => {
  const endpoints = {
    '/companion/api/people/P1/items': {items: []},
    '/companion/api/people/P1/claims': {claims: []},
  }
  const fetch = vi.fn(url => reply(endpoints[url], endpoints[url] ? 200 : 404))
  vi.stubGlobal('fetch', fetch)
  const errorLog = vi.spyOn(console, 'error').mockImplementation(() => {})
  try {
    const {root} = await openPerson()
    const claims = root.querySelector('grampsjs-companion-claims')
    const overlays = [...root.querySelectorAll('grampsjs-companion-overlays')]
    await vi.waitFor(() => {
      expect(fetch.mock.calls.map(([url]) => url).sort()).toEqual(
        Object.keys(endpoints).sort()
      )
      expect(claims.renderRoot.querySelector('section')).toBeNull()
      expect(overlays.length).toBeGreaterThan(0)
      expect(
        overlays.every(overlay => !overlay.renderRoot.querySelector('ul'))
      ).toBe(true)
      expect(root.textContent).not.toContain('Could not load open suggestions.')
    })
    expect(errorLog).not.toHaveBeenCalled()
  } finally {
    errorLog.mockRestore()
  }
})

async function openForm(root, kind) {
  const component = root.querySelector('grampsjs-companion-suggest')
  await component.updateComplete
  const formRoot = component.shadowRoot
  formRoot.querySelector('#suggest').click()
  await component.updateComplete
  formRoot.querySelector(`[data-kind="${kind}"]`).click()
  await component.updateComplete
  return formRoot
}

function submit(formRoot, fields) {
  for (const [name, value] of Object.entries(fields)) {
    formRoot.querySelector(`[name="${name}"]`).value = value
  }
  formRoot
    .querySelector('form')
    .dispatchEvent(new Event('submit', {cancelable: true}))
}

test.each([false, true])(
  'submits a sourced death and shows the server outcome (applied=%s)',
  async applied => {
    const proposal = item({
      kind: 'death',
      field: 'died',
      state: applied ? 'applied' : 'pending',
      mine: true,
      actions: applied ? ['undo'] : ['withdraw'],
    })
    const fetch = vi.fn((url, options) => {
      if (url.endsWith('/reverse'))
        return reply({item: {...proposal, state: 'reversed', actions: []}})
      if (options.method === 'POST')
        return reply({item: proposal, applied}, 201)
      return reply({items: []})
    })
    vi.stubGlobal('fetch', fetch)
    const {root} = await openPerson()
    const formRoot = await openForm(root, 'death')
    submit(formRoot, {date: 'about 1992', source: '  '})
    expect(
      fetch.mock.calls.some(([, options]) => options.method === 'POST')
    ).toBe(false)
    submit(formRoot, {date: 'about 1992', source: 'Family register'})
    await vi.waitFor(() =>
      expect(formRoot.querySelector('[role=status]')?.textContent).toContain(
        applied ? 'Applied' : 'Pending suggestion'
      )
    )
    expect(
      JSON.parse(
        fetch.mock.calls.find(([, options]) => options.method === 'POST')[1]
          .body
      )
    ).toEqual({
      kind: 'death',
      person: 'P1',
      field: 'died',
      value: {date: 'about 1992'},
      source: 'Family register',
    })
    const undo = formRoot
      .querySelector('grampsjs-companion-actions')
      ?.shadowRoot.querySelector('[data-action=undo]')
    expect(!!undo).toBe(applied)
    if (applied) {
      undo.click()
      const actionRoot = undo.getRootNode()
      await actionRoot.host.updateComplete
      expect(fetch.mock.calls.some(([url]) => url.endsWith('/reverse'))).toBe(
        false
      )
      actionRoot.querySelector('md-dialog [slot=actions] :last-child').click()
      await vi.waitFor(() =>
        expect(
          fetch.mock.calls.some(
            ([url]) => url === '/companion/api/items/synthetic/reverse'
          )
        ).toBe(true)
      )
    }
  }
)

test('reuses the instant addition key after a lost response and renews it after confirmation', async () => {
  const posts = []
  vi.stubGlobal(
    'fetch',
    vi.fn((url, options) => {
      if (url !== '/companion/api/items' || options.method !== 'POST') {
        return reply({items: []})
      }
      posts.push(options)
      if (posts.length === 1)
        return Promise.reject(new TypeError('Network error'))
      return reply(
        {item: item({state: 'applied', mine: true}), applied: true},
        201
      )
    })
  )
  const openKeyedForm = async () => {
    const {root} = await openPerson()
    const form = await openForm(root, 'birth')
    const {host} = form
    host.appState = {
      ...host.appState,
      auth: {
        ...host.appState.auth,
        claims: {tree: 'synthetic-tree', sub: 'synthetic-account'},
      },
    }
    return {root, form}
  }
  const first = await openKeyedForm()
  const fields = {newPerson: 'Synthetic', source: 'Synthetic register'}
  submit(first.form, fields)
  await vi.waitFor(() =>
    expect(first.form.querySelector('[role=alert]')).toBeTruthy()
  )
  document.body.replaceChildren()
  const {root, form} = await openKeyedForm()
  submit(form, fields)
  await vi.waitFor(() =>
    expect(form.querySelector('[role=status]')?.textContent).toContain(
      'Applied'
    )
  )
  await openForm(root, 'birth')
  submit(form, fields)
  await vi.waitFor(() => expect(posts).toHaveLength(3))
  const keys = posts.map(({headers}) => headers['Idempotency-Key'])
  expect(keys[0]).toMatch(/^[A-Za-z0-9._~-]{1,128}$/)
  expect(keys[1]).toBe(keys[0])
  expect(keys[2]).not.toBe(keys[0])
  expect(posts[1].body).toBe(posts[0].body)
})

test('allows one-tap agree and take back using the shown revision', async () => {
  const author = {display_name: 'Reed Finch', username: 'reed-login'}
  const first = item({actions: ['agree'], author})
  const agreed = item({
    actions: ['take_back'],
    author,
    agreements: {count: 2, needed: 2, names: ['lark', 'reed'], mine: true},
  })
  const fetch = vi.fn((url, options) => {
    if (options.method === 'GET') return reply({items: [first]})
    return reply({item: url.endsWith('/take-back') ? first : agreed})
  })
  vi.stubGlobal('fetch', fetch)
  const {root} = await openPerson()
  const action = name =>
    root
      .querySelector('grampsjs-companion-overlays[data-fact=birth]')
      ?.shadowRoot.querySelector('grampsjs-companion-actions')
      ?.shadowRoot.querySelector(`[data-action=${name}]`)
  await vi.waitFor(() => expect(action('agree')).toBeTruthy())
  expect(
    root.querySelector('[data-fact=birth]').shadowRoot.textContent
  ).toContain('Suggested by Reed Finch')
  action('agree').click()
  await vi.waitFor(() => expect(action('take_back')).toBeTruthy())
  action('take_back').click()
  await vi.waitFor(() => {
    const posts = fetch.mock.calls.filter(
      ([, options]) => options.method === 'POST'
    )
    expect(
      posts.map(([url, options]) => [url, JSON.parse(options.body)])
    ).toEqual([
      ['/companion/api/items/synthetic/agree', {revision: 3}],
      ['/companion/api/items/synthetic/take-back', {revision: 3}],
    ])
  })
})

function pick(root, name, value) {
  const select = root.querySelector(`[name="${name}"]`)
  Object.defineProperty(select, 'value', {configurable: true, value})
  select.dispatchEvent(new Event('change'))
  return root.host.updateComplete
}

test('labels parent and partner suggestions on the person page', async () => {
  const items = [
    item({id: 'parent', kind: 'parent', field: 'parent'}),
    item({id: 'partner', kind: 'partner', field: 'spouse'}),
  ]
  vi.stubGlobal(
    'fetch',
    vi.fn(() => reply({items}))
  )
  const {root} = await openPerson()
  await vi.waitFor(() => {
    const labels = [...root.querySelectorAll('grampsjs-companion-overlays')]
      .flatMap(overlay => [...overlay.shadowRoot.querySelectorAll('li strong')])
      .map(label => label.textContent)
    expect(labels).toEqual(['Parent', 'Partner'])
  })
})

test.each([
  [
    'birth',
    {newPerson: 'Lake Finch', date: 'May 2024'},
    {
      kind: 'birth',
      field: 'children',
      family: 'F1',
      value: {date: 'May 2024'},
      new_person: {name: 'Lake Finch'},
    },
  ],
  [
    'adoption',
    {newPerson: 'Lake Finch'},
    {
      kind: 'adoption',
      field: 'children',
      family: 'F1',
      value: {},
      new_person: {name: 'Lake Finch'},
    },
  ],
  [
    'new spouse',
    {newPerson: 'Juniper Reed'},
    {
      kind: 'marriage',
      field: 'spouse',
      value: {},
      new_person: {name: 'Juniper Reed'},
    },
  ],
  [
    'existing spouse',
    {},
    {kind: 'marriage', field: 'spouse', value: {spouse: 'P2'}},
  ],
  [
    'name correction',
    {firstName: 'Aster', surname: 'Pine'},
    {
      kind: 'correction',
      field: 'name',
      value: {first_name: 'Aster', surname: 'Pine'},
    },
  ],
  [
    'birth place correction',
    {},
    {kind: 'correction', field: 'birth.place', value: 'PLACE1'},
  ],
  [
    'marriage date correction',
    {date: 'before 1941'},
    {
      kind: 'correction',
      field: 'marriage.date',
      family: 'F1',
      value: 'before 1941',
    },
  ],
])(
  'submits %s with the selected target and evidence',
  async (scenario, fields, body) => {
    const fetch = vi.fn((url, options) =>
      options.method === 'GET'
        ? reply({items: []})
        : reply({item: item({mine: true}), applied: false}, 201)
    )
    vi.stubGlobal('fetch', fetch)
    const {root} = await openPerson()
    const form = await openForm(
      root,
      body.kind === 'adoption' ? 'birth' : body.kind
    )
    if (scenario === 'adoption')
      form.querySelector('md-checkbox').checked = true
    if (scenario === 'new spouse') await pick(form, 'spouseMode', 'new')
    if (body.kind === 'correction' && body.field !== 'name')
      await pick(form, 'target', body.field)
    if (
      scenario === 'existing spouse' ||
      scenario === 'birth place correction'
    ) {
      const selected =
        scenario === 'existing spouse'
          ? {
              handle: 'P2',
              object: {profile: {name_given: 'Juniper', name_surname: 'Reed'}},
            }
          : {handle: 'PLACE1', object: {title: 'Pine Grove'}}
      const picker = form.querySelector('grampsjs-form-select-object')
      picker.dispatchEvent(
        new CustomEvent('select-object:changed', {
          detail: {objects: [selected]},
        })
      )
    }
    submit(form, {...fields, source: 'Family register'})
    await vi.waitFor(() => {
      const post = fetch.mock.calls.find(
        ([, options]) => options.method === 'POST'
      )
      expect(post && JSON.parse(post[1].body)).toEqual({
        ...body,
        person: 'P1',
        source: 'Family register',
      })
    })
  }
)

test('an editor opens the full review panel from an inline parked item', async () => {
  const parked = item({
    actions: ['unpark', 'accept'],
    parked: {reason: 'Awaiting a record', until: '2027-01-18'},
  })
  vi.stubGlobal(
    'fetch',
    vi.fn(url =>
      url.endsWith('/items/synthetic')
        ? reply({item: parked, context: {rows: []}, checks: []})
        : reply({items: [parked]})
    )
  )
  const {root} = await openPerson(true)
  const overlay = root.querySelector('[data-fact=birth]')
  await vi.waitFor(() =>
    expect(overlay.shadowRoot.textContent).toContain('Parked')
  )
  overlay.shadowRoot.querySelector('.controls md-text-button').click()
  await vi.waitFor(() =>
    expect(
      overlay.shadowRoot.querySelector('grampsjs-companion-item')?.shadowRoot
        .textContent
    ).toContain('Awaiting a record')
  )
})

test('keeps the form input available after an unsuccessful request', async () => {
  const fetch = vi.fn((url, options) =>
    options.method === 'GET'
      ? reply({items: []})
      : Promise.reject(new TypeError('Request timed out'))
  )
  vi.stubGlobal('fetch', fetch)
  const {root} = await openPerson()
  const form = await openForm(root, 'death')
  submit(form, {date: 'about 1992', source: 'Family register'})
  await vi.waitFor(() =>
    expect(form.querySelector('[role=alert]')?.textContent).toContain(
      'Try again'
    )
  )
  expect(form.querySelector('[name=date]').value).toBe('about 1992')
  expect(form.querySelector('[name=source]').value).toBe('Family register')
})

async function openParentForm() {
  const suggest = mount('grampsjs-companion-suggest', {
    person: {...person, parent_family_list: ['Fparent', 'Fother']},
  })
  await suggest.updateComplete
  const root = suggest.renderRoot
  root.querySelector('#suggest').click()
  await suggest.updateComplete
  const parent = root.querySelector('[data-kind=parent]')
  expect(parent?.textContent.trim()).toBe('Add a parent')
  parent.click()
  await suggest.updateComplete
  expect(
    [...root.querySelectorAll('[data-parent-role]')].map(button =>
      button.textContent.trim()
    )
  ).toEqual(['Father', 'Mother'])
  return {suggest, root}
}

test.each([
  ['father', 1],
  ['mother', 0],
])(
  'validates and sends a parent suggestion for %s with evidence',
  async (role, gender) => {
    const fetch = vi.fn(url =>
      url.endsWith('/validate')
        ? reply({kind: 'parent', source: 'ready', would_apply: false})
        : reply({item: item({kind: 'parent'}), applied: false}, 201)
    )
    vi.stubGlobal('fetch', fetch)
    const {suggest, root} = await openParentForm()
    root.querySelector(`[data-parent-role=${role}]`).click()
    await suggest.updateComplete
    expect(root.querySelector('#shared-family')).toBeNull()
    submit(root, {newPerson: ' Finch Senior ', source: ' Birth register '})
    await vi.waitFor(() =>
      expect(root.querySelector('[role=status]')?.textContent).toContain(
        'Pending suggestion'
      )
    )
    const payload = {
      kind: 'parent',
      person: 'P1',
      field: 'parent',
      value: {},
      new_person: {name: 'Finch Senior', gender},
      source: 'Birth register',
    }
    expect(
      fetch.mock.calls.map(([url, options]) => [url, JSON.parse(options.body)])
    ).toEqual([
      ['/companion/api/items/validate', payload],
      ['/companion/api/items', payload],
    ])
  }
)

test.each([
  [
    ['Aster Finch', 'Lark Finch', 'Reed Finch'],
    'This person has brothers or sisters recorded: Aster Finch, Lark Finch, Reed Finch. Is this also their parent?',
  ],
  [
    ['Aster Finch'],
    'Aster Finch is recorded in this family. Is this also their parent?',
  ],
])(
  'names the current family %j and confirms the exact placement token',
  async (children, question) => {
    const placement = {
      family: 'Fparent',
      slot: 'father',
      children: ['Aster Finch', 'Lark Finch'],
      token: 'placement-one',
    }
    const fresh = {
      ...placement,
      children,
      token: 'placement-two',
    }
    const fetch = vi.fn((url, {body}) => {
      if (!url.endsWith('/validate'))
        return reply({item: item({kind: 'parent'}), applied: false}, 201)
      const {placement_token: token} = JSON.parse(body)
      if (token === fresh.token)
        return reply({kind: 'parent', source: 'ready', would_apply: false})
      return reply(
        {
          error: 'invalid_input',
          field: 'value',
          placement: token ? fresh : placement,
        },
        token ? 409 : 422
      )
    })
    vi.stubGlobal('fetch', fetch)
    const {suggest, root} = await openParentForm()
    root.querySelector('[data-parent-role=father]').click()
    await suggest.updateComplete
    expect(root.querySelector('#shared-family')).toBeNull()
    submit(root, {newPerson: 'Finch Senior', source: 'Birth register'})
    await vi.waitFor(() =>
      expect(root.querySelector('#shared-family')?.textContent).toContain(
        'This person has brothers or sisters recorded: Aster Finch, Lark Finch. Is this also their parent?'
      )
    )
    expect(fetch).toHaveBeenCalledOnce()
    expect(root.querySelector('#shared-family').textContent).toContain('Father')
    expect(root.querySelector('[name=newPerson]').value).toBe('Finch Senior')
    root.querySelector('#confirm-family').click()
    await vi.waitFor(() =>
      expect(root.querySelector('#shared-family')?.textContent).toContain(
        question
      )
    )
    expect(root.querySelector('#shared-family').textContent).toContain('Father')
    expect(fetch).toHaveBeenCalledTimes(2)
    root.querySelector('#confirm-family').click()
    await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(4))
    expect(
      fetch.mock.calls.map(([url, {body}]) => [
        url,
        JSON.parse(body).placement_token,
      ])
    ).toEqual([
      ['/companion/api/items/validate', undefined],
      ['/companion/api/items/validate', placement.token],
      ['/companion/api/items/validate', fresh.token],
      ['/companion/api/items', fresh.token],
    ])
  }
)

test('shows a specific 422 and keeps the parent draft without asking to confirm a filled slot', async () => {
  const message = 'The requested parent slot is already filled'
  const fetch = vi.fn(() =>
    reply({error: 'invalid_input', field: 'value', message}, 422)
  )
  vi.stubGlobal('fetch', fetch)
  const {suggest, root} = await openParentForm()
  root.querySelector('[data-parent-role=mother]').click()
  await suggest.updateComplete
  submit(root, {newPerson: 'Finch Senior', source: 'Birth register'})
  await vi.waitFor(() =>
    expect(root.querySelector('[role=alert]')?.textContent).toContain(message)
  )
  expect(root.querySelector('#shared-family')).toBeNull()
  expect(root.querySelector('[name=source]').value).toBe('Birth register')
  expect(fetch).toHaveBeenCalledOnce()
})

test('keeps a person suggestion visible after its agreement moves it to admin review', async () => {
  const initial = item({actions: ['agree'], proposed: 'proposed year'})
  const waiting = {
    ...initial,
    state: 'validated-needs-review',
    actions: ['take_back'],
  }
  const fetch = vi.fn((url, {method}) =>
    method === 'POST'
      ? reply({item: waiting})
      : url.endsWith('/items')
      ? reply({items: [initial]})
      : reply({claims: []})
  )
  vi.stubGlobal('fetch', fetch)
  const {root} = await openPerson()
  const overlay = [
    ...root.querySelectorAll('grampsjs-companion-overlays'),
  ].find(element => element.items.length)
  await overlay.updateComplete
  const actions = overlay.renderRoot.querySelector('grampsjs-companion-actions')
  await actions.updateComplete
  actions.renderRoot.querySelector('[data-action=agree]').click()
  await vi.waitFor(() =>
    expect(overlay.renderRoot.textContent).toContain(
      'Agreed, waiting for an admin'
    )
  )
  expect(overlay.renderRoot.textContent).toContain('proposed year')
  expect(
    overlay.renderRoot
      .querySelector('grampsjs-companion-actions')
      .renderRoot.querySelector('[data-action=take_back]')
  ).toBeTruthy()
})

test('offers inline Disagree beside Agree and loads the comment thread from the person card', async () => {
  const proposal = item({actions: ['agree'], open_disagreements: 1})
  const fetch = vi.fn(url =>
    url.endsWith('/people/P1/items')
      ? reply({items: [proposal]})
      : url.endsWith('/items/synthetic')
      ? reply({
          item: proposal,
          discussion: {can_post: true, can_edit: false, can_resolve: false},
          disagreements: [
            {
              id: 1,
              reason: 'Check the register.',
              author: 'Lark Finch',
              mine: false,
              state: 'open',
              created_at: '2026-12-18T18:00:00Z',
            },
          ],
        })
      : reply({claims: []})
  )
  vi.stubGlobal('fetch', fetch)
  const {root} = await openPerson()
  const overlay = [
    ...root.querySelectorAll('grampsjs-companion-overlays'),
  ].find(element => element.items.length)
  await overlay.updateComplete
  const actions = overlay.renderRoot.querySelector('grampsjs-companion-actions')
  await actions.updateComplete
  expect(actions.renderRoot.querySelector('[data-action=agree]')).toBeTruthy()
  const discussion = actions.renderRoot.querySelector(
    'grampsjs-companion-disagreements'
  )
  expect(discussion).toBeTruthy()
  await discussion.updateComplete
  discussion.renderRoot.querySelector('#disagree').click()
  await vi.waitFor(() => {
    expect(discussion.renderRoot.querySelector('textarea')).toBeTruthy()
    expect(discussion.renderRoot.querySelector('li')?.textContent).toContain(
      'Check the register.'
    )
  })
  expect(fetch).toHaveBeenCalledWith(
    '/companion/api/items/synthetic',
    expect.objectContaining({method: 'GET'})
  )
  discussion.renderRoot.querySelector('[data-comment-action=cancel]').click()
  await discussion.updateComplete
  expect(discussion.renderRoot.querySelector('textarea')).toBeNull()
  expect(actions.renderRoot.querySelector('[data-action=agree]').disabled).toBe(
    false
  )
})

test.each([
  ['correction', 'birth.date', 'birth'],
  ['marriage', 'spouse', 'marriage'],
])(
  'keeps an unsent disagreement after the second agreement applies a %s',
  async (kind, field, fact) => {
    const proposal = item({
      kind,
      field,
      actions: ['agree'],
      open_disagreements: 0,
    })
    const applied = {...proposal, state: 'applied', actions: []}
    let finished = false
    const fetch = vi.fn((url, {method}) => {
      if (url.endsWith('/people/P1/items'))
        return reply({items: finished ? [] : [proposal]})
      if (url.endsWith('/items/synthetic'))
        return reply({
          item: finished ? applied : proposal,
          disagreements: [],
          discussion: {can_post: true, can_edit: true, can_resolve: false},
        })
      if (url.endsWith('/agree') && method === 'POST') {
        finished = true
        return reply({item: applied})
      }
      return reply({claims: []})
    })
    vi.stubGlobal('fetch', fetch)
    const relative = {
      ...person,
      family_list: [],
      profile: {...person.profile, families: []},
    }
    const {view, root} = await openPerson(false, {
      ...personState(false),
      apiGet: vi.fn(async () => ({
        data: [kind === 'marriage' && !finished ? relative : person],
      })),
    })
    const actions = () =>
      root
        .querySelector(`[data-fact=${fact}]`)
        ?.renderRoot.querySelector('grampsjs-companion-actions')
    const discussion = () =>
      actions()?.renderRoot.querySelector('grampsjs-companion-disagreements')
        ?.renderRoot
    await vi.waitFor(() =>
      expect(discussion()?.querySelector('#disagree')).toBeTruthy()
    )
    discussion().querySelector('#disagree').click()
    await vi.waitFor(() =>
      expect(discussion().querySelector('textarea')).toBeTruthy()
    )
    const textarea = discussion().querySelector('textarea')
    textarea.value = 'Check the earlier register.'
    textarea.dispatchEvent(new Event('input', {bubbles: true}))

    const agree = actions().renderRoot.querySelector('[data-action=agree]')
    expect(agree.disabled).toBe(false)
    agree.click()
    await vi.waitFor(() => {
      expect(finished).toBe(true)
      expect(view._data.family_list).toEqual(['F1'])
      expect(
        Boolean(actions()?.renderRoot.querySelector('[data-action=agree]'))
      ).toBe(false)
      expect(discussion()?.querySelector('textarea')?.value).toBe(
        'Check the earlier register.'
      )
    })
    view._companionItems.sync('P1', view.appState.auth, true)
    await vi.waitFor(() =>
      expect(
        fetch.mock.calls.filter(([url]) => url.endsWith('/people/P1/items'))
      ).toHaveLength(2)
    )
    await view.updateComplete
    expect(discussion()?.querySelector('textarea')?.value).toBe(
      'Check the earlier register.'
    )
    discussion().querySelector('[data-comment-action=cancel]').click()
    await vi.waitFor(() => expect(actions()).toBeNull())
  }
)

test('keeps a marriage disagreement draft when a refresh removes the last family', async () => {
  const proposal = item({
    kind: 'marriage',
    field: 'spouse',
    actions: ['agree'],
    open_disagreements: 0,
  })
  const state = personState(false)
  vi.stubGlobal(
    'fetch',
    vi.fn(url => {
      if (url.endsWith('/people/P1/items')) return reply({items: [proposal]})
      if (url.endsWith('/items/synthetic'))
        return reply({
          item: proposal,
          disagreements: [],
          discussion: {can_post: true, can_edit: false, can_resolve: false},
        })
      return reply({claims: []})
    })
  )
  const {view, root} = await openPerson(false, state)
  const discussion = () =>
    root
      .querySelector('[data-fact=marriage]')
      ?.renderRoot.querySelector('grampsjs-companion-actions')
      ?.renderRoot.querySelector('grampsjs-companion-disagreements')?.renderRoot
  expect(root.querySelector('#section-relationships')).toBeTruthy()
  await vi.waitFor(() =>
    expect(discussion()?.querySelector('#disagree')).toBeTruthy()
  )
  discussion().querySelector('#disagree').click()
  await vi.waitFor(() =>
    expect(discussion()?.querySelector('textarea')).toBeTruthy()
  )
  const textarea = discussion().querySelector('textarea')
  textarea.value = 'The marriage register names a different spouse.'
  textarea.dispatchEvent(new Event('input', {bubbles: true}))

  state.apiGet.mockResolvedValue({
    data: [
      {...person, family_list: [], profile: {...person.profile, families: []}},
    ],
  })
  await view._updateData(false)
  await vi.waitFor(() => {
    expect(root.querySelector('#section-relationships')).toBeNull()
    expect(discussion()?.querySelector('textarea')?.value).toBe(
      'The marriage register names a different spouse.'
    )
  })
})

test('keeps both suggestion entry points off the Guest person page and standalone form', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(() => reply({items: [], claims: []}))
  )
  const guest = {
    ...personState(false),
    permissions: {canEdit: false, canViewPrivate: false},
  }
  const {root} = await openPerson(false, guest)
  expect(root.querySelector('grampsjs-companion-suggest')).toBeNull()
  const standalone = mount('grampsjs-companion-suggest', {
    appState: guest,
    person,
  })
  await standalone.updateComplete
  expect(standalone.renderRoot.querySelector('#suggest')).toBeNull()
  expect(standalone.renderRoot.querySelector('[data-kind=parent]')).toBeNull()
})
