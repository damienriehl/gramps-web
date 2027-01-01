import {afterEach, expect, test, vi} from 'vitest'

import '../../src/components/GrampsjsCompanionItem.js'
import {Auth} from '../../src/api.js'
import {companionRequest} from '../../src/companionApi.js'
import {appState, item, mount, reply} from './companionFixtures.js'

afterEach(() => {
  document.body.replaceChildren()
  localStorage.clear()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  vi.useRealTimers()
})

async function panelWith(
  actions,
  respond = () => reply({item: item({actions})})
) {
  const fetch = vi.fn((url, options) =>
    options.method === 'GET'
      ? reply({item: item({actions}), context: {rows: []}, checks: []})
      : respond(url, options)
  )
  vi.stubGlobal('fetch', fetch)
  const panel = mount('grampsjs-companion-item', {itemId: 'synthetic'})
  await vi.waitFor(() =>
    expect(
      panel.shadowRoot.querySelector('grampsjs-companion-actions')
    ).toBeTruthy()
  )
  const actionRoot = panel.shadowRoot.querySelector(
    'grampsjs-companion-actions'
  ).shadowRoot
  return {panel, actionRoot, fetch}
}

test('displays exactly the allowed actions and orders checks before the picture in the narrow layout', async () => {
  const actions = [
    'accept',
    'reject',
    'park',
    'unpark',
    'note',
    'reverse',
    'agree',
    'take_back',
    'withdraw',
    'add_detail',
    'undo',
  ]
  const {panel, actionRoot} = await panelWith(actions)
  expect(
    [...actionRoot.querySelectorAll('[data-action]')].map(
      button => button.dataset.action
    )
  ).toEqual(actions)
  const flow = panel.shadowRoot.querySelector('.item-layout')
  expect(
    [...flow.children].map(element => element.className || element.localName)
  ).toEqual(['change', 'checks', 'grampsjs-companion-family'])
  expect(panel.constructor.styles.at(-1).cssText).toMatch(
    /@media[^}]+grid-template-areas:\s*'change'\s*'checks'\s*'family'/
  )
})

test('names a suggested father and places the affected children before Agree in item detail', async () => {
  const proposal = item({
    kind: 'parent',
    field: 'parent',
    parent_role: 'father',
    proposed: 'Hazel Fernwood',
    affects: [
      {name: 'Nora Fernwood', birth_year: 1812},
      {name: 'Otis', birth_year: null},
    ],
    actions: ['agree'],
  })
  vi.stubGlobal(
    'fetch',
    vi.fn(() => reply({item: proposal, checks: [], context: {rows: []}}))
  )
  const panel = mount('grampsjs-companion-item', {itemId: proposal.id})
  await vi.waitFor(() => {
    expect(panel.renderRoot.textContent).toContain(
      'Suggested father: Hazel Fernwood'
    )
    const impact = panel.renderRoot.querySelector('.parent-impact')
    expect(impact?.textContent.trim()).toBe(
      'This would also be the father of: Nora Fernwood (born 1812), Otis.'
    )
    const actions = panel.renderRoot.querySelector('grampsjs-companion-actions')
    expect(
      impact.compareDocumentPosition(actions) & Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy()
  })
})

test('renders no mutation controls when the item has no actions', async () => {
  const {actionRoot} = await panelWith([])
  expect(actionRoot.querySelector('[data-action]')).toBeNull()
})

test('labels an invalid name and shows only the offered reviewer decisions', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(() =>
      reply({
        item: item({
          state: 'unapplicable',
          actions: ['agree', 'accept', 'reject'],
          person: {handle: 'synthetic-person'},
          proposed: 'synthetic invalid value',
        }),
        context: {rows: []},
        checks: [],
      })
    )
  )
  const panel = mount('grampsjs-companion-item', {itemId: 'synthetic'})
  await vi.waitFor(() => {
    const badge = panel.renderRoot.querySelector('[data-state=unapplicable]')
    expect(badge?.textContent.trim()).toBe(
      'Cannot apply due to an invalid name'
    )
  })
  const actions = panel.renderRoot.querySelector('grampsjs-companion-actions')
  await actions.updateComplete
  expect(
    [...actions.renderRoot.querySelectorAll('[data-action]')].map(
      button => button.dataset.action
    )
  ).toEqual(['accept', 'reject'])
})

test('recovers an unkeyed vote 401 and shows a retry message before a manual retry', async () => {
  const token = revision =>
    `fixture.${btoa(
      JSON.stringify({tree: 'synthetic-tree', exp: 9999999999, revision})
    )}.fixture`
  localStorage.setItem('access_token', token(1))
  localStorage.setItem('refresh_token', 'synthetic-refresh')
  const auth = new Auth()
  const voteItem = item({
    actions: ['agree'],
    person: {handle: 'synthetic-person'},
  })
  const fetch = vi
    .fn()
    .mockImplementationOnce(() => reply({error: 'unauthorized'}, 401))
    .mockImplementationOnce(() => reply({access_token: token(2)}))
    .mockImplementationOnce(() => reply({item: {...voteItem, actions: []}}))
  vi.stubGlobal('fetch', fetch)
  const actions = mount('grampsjs-companion-actions', {
    item: voteItem,
    appState: {...appState, auth},
  })
  await actions.updateComplete
  const vote = actions.renderRoot.querySelector('[data-action=agree]')
  vote.click()
  await vi.waitFor(() => {
    const alert = actions.renderRoot.querySelector('[role=alert]')
    expect(alert?.textContent.trim()).toBe('Try again')
    expect(actions.renderRoot.activeElement).toBe(alert)
  })
  expect(fetch.mock.calls.map(([url]) => url)).toEqual([
    '/companion/api/items/synthetic/agree',
    expect.stringMatching(/\/api\/token\/refresh\/$/),
  ])
  expect(vote.disabled).toBe(false)
  const updated = vi.fn()
  actions.addEventListener('companion:item-updated', updated)
  vote.click()
  await vi.waitFor(() => expect(updated).toHaveBeenCalledOnce())
  expect(fetch.mock.calls[2][0]).toBe('/companion/api/items/synthetic/agree')
  expect(fetch.mock.calls[2][1].headers.Authorization).toBe(
    `Bearer ${token(2)}`
  )
})

test('asks before reversing a change and defaults to Cancel', async () => {
  const {actionRoot, fetch} = await panelWith(['reverse'], () =>
    reply({item: item({state: 'reversed'})})
  )
  const reverse = actionRoot.querySelector('[data-action=reverse]')
  const posts = () =>
    fetch.mock.calls.filter(([, options]) => options.method === 'POST')
  reverse.click()
  await actionRoot.host.updateComplete
  const confirmation = () => actionRoot.querySelector('md-dialog')
  expect(confirmation()?.textContent).toContain(
    'Undo this change to Aster Finch?'
  )
  expect(confirmation().textContent).toContain(
    'This restores the previous value.'
  )
  expect(posts()).toHaveLength(0)
  const cancel = confirmation().querySelector('[autofocus]')
  expect(cancel?.textContent.trim()).toBe('Cancel')
  await vi.waitFor(() => expect(actionRoot.activeElement).toBe(cancel))
  cancel.click()
  await actionRoot.host.updateComplete
  expect(confirmation()).toBeNull()
  expect(posts()).toHaveLength(0)

  reverse.click()
  await actionRoot.host.updateComplete
  confirmation()
    .querySelector('[slot=actions] md-text-button:last-child')
    .click()
  await vi.waitFor(() => {
    expect(posts()).toHaveLength(1)
    expect(posts()[0][0]).toBe('/companion/api/items/synthetic/reverse')
  })
})

test.each([
  [{display_name: 'Reed Finch', username: 'reed-login'}, 'Reed Finch'],
  [{display_name: ' ', username: 'reed-login'}, 'A relative'],
  [{display_name: 5, username: 'reed-login'}, 'A relative'],
  [undefined, 'A relative'],
])('shows the author as %j with attribution %s', async (author, label) => {
  vi.stubGlobal(
    'fetch',
    vi.fn(() => reply({item: item({author}), context: {rows: []}, checks: []}))
  )
  const panel = mount('grampsjs-companion-item', {itemId: 'synthetic'})
  await vi.waitFor(() =>
    expect(panel.renderRoot.textContent).toContain(`Suggested by ${label}`)
  )
  expect(panel.renderRoot.textContent).not.toContain('reed-login')
})

test('requires a nonblank park reason and defaults to 30 days from today', async () => {
  vi.setSystemTime(new Date(2026, 11, 19, 12))
  const {actionRoot, fetch} = await panelWith(['park'])
  actionRoot.querySelector('[data-action=park]').click()
  await actionRoot.host.updateComplete
  const date = actionRoot.querySelector('[name=until]')
  const reason = actionRoot.querySelector('[name=reason]')
  const form = actionRoot.querySelector('form')
  expect(date.value).toBe('2027-01-18')
  reason.value = '   '
  form.dispatchEvent(new Event('submit', {cancelable: true}))
  expect(fetch).toHaveBeenCalledTimes(1)
  reason.value = 'Waiting for a record'
  form.dispatchEvent(new Event('submit', {cancelable: true}))
  await vi.waitFor(() =>
    expect(
      JSON.parse(
        fetch.mock.calls.find(([, options]) => options.method === 'POST')?.[1]
          .body ?? 'null'
      )
    ).toEqual({
      reason: 'Waiting for a record',
      until: '2027-01-18',
    })
  )
})

test('shows the new revision and current value after a 409 and requires another decision', async () => {
  const {panel, actionRoot, fetch} = await panelWith(['accept'], () =>
    reply(
      {
        error: 'conflict',
        message: 'Current value changed',
        item: item({
          actions: ['accept'],
          conflict: true,
          revision: 4,
          current: 'about 1910',
          agreements: {count: 0, needed: 2, names: [], mine: false},
        }),
      },
      409
    )
  )
  const scroll = vi.spyOn(HTMLElement.prototype, 'scrollIntoView')
  actionRoot.querySelector('[data-action=accept]').click()
  await vi.waitFor(() =>
    expect(panel.shadowRoot.querySelector('.meta').textContent).toContain(
      'Revision 4'
    )
  )
  expect(panel.shadowRoot.textContent).toContain('about 1910')
  expect(
    panel.shadowRoot.querySelector('[role=alert]').textContent.trim()
  ).toBe(
    'The tree changed since this was suggested. Check it again, then press Accept. Earlier votes were for the old version, so they start again.'
  )
  const alert = panel.shadowRoot.querySelector('[role=alert]')
  expect(panel.shadowRoot.activeElement).toBe(alert)
  expect(scroll.mock.contexts).toContain(alert)
  scroll.mockRestore()
  expect(
    fetch.mock.calls.filter(([, options]) => options.method === 'POST')
  ).toHaveLength(1)
  actionRoot.querySelector('[data-action=accept]').click()
  await vi.waitFor(() =>
    expect(
      fetch.mock.calls
        .filter(([, options]) => options.method === 'POST')
        .map(([, options]) => JSON.parse(options.body))
    ).toEqual([{revision: 3}, {revision: 4}])
  )
})

test('says what blocks an undo', async () => {
  const message =
    'A later change blocks this undo. Undo it first: correction for Aster (item 12). Then undo this item.'
  const {panel, actionRoot} = await panelWith(['reverse'], () =>
    reply(
      {error: 'undo_later_change', message, item: item({actions: ['reverse']})},
      409
    )
  )
  actionRoot.querySelector('[data-action=reverse]').click()
  await vi.waitFor(() =>
    expect(actionRoot.querySelector('.form-actions')).toBeTruthy()
  )
  actionRoot.querySelector('.form-actions').lastElementChild.click()
  await vi.waitFor(() => {
    const alert = panel.shadowRoot.querySelector('.conflict[role=alert]')
    expect(alert?.textContent.trim()).toBe(message)
    expect(panel.shadowRoot.activeElement).toBe(alert)
  })
})

test('marks the subject, replacement, proposed node and adoptive connection', async () => {
  const family = mount('grampsjs-companion-family', {
    context: {
      rows: [
        {
          label: '',
          people: [
            {
              handle: 'P1',
              name: 'Aster Finch',
              subject: true,
              old: '1909',
              new: '1911',
            },
          ],
        },
        {
          label: 'Children',
          people: [
            {handle: 'P2', name: 'Lake Finch', proposed: true, adopted: true},
          ],
        },
      ],
    },
  })
  await family.updateComplete
  expect(family.shadowRoot.querySelector('.subject del').textContent).toBe(
    '1909'
  )
  expect(family.shadowRoot.querySelector('.subject ins').textContent).toBe(
    '1911'
  )
  expect(
    family.shadowRoot.querySelector('.adopted .proposed').textContent
  ).toContain('Lake Finch')
  expect(family.shadowRoot.querySelector('.adopted').textContent).toContain(
    'Adopted'
  )
  expect(family.constructor.styles.cssText).toMatch(
    /\.proposed\s*{\s*border-style: dashed/
  )
  expect(family.constructor.styles.cssText).toMatch(
    /\.adopted::before\s*{\s*border-left-style: dotted/
  )
})

test('shows an existing child once when the proposal repeats their handle', async () => {
  const child = {handle: 'P2', name: 'Lake Finch'}
  const family = mount('grampsjs-companion-family', {
    context: {
      rows: [
        {
          label: 'Children',
          people: [
            {...child, proposed: true},
            child,
            {handle: 'P3', name: child.name},
            {name: 'Ash Finch', proposed: true},
            {name: 'Rye Finch', proposed: true},
          ],
        },
      ],
    },
  })
  await family.updateComplete
  const children = [...family.renderRoot.querySelectorAll('.node strong')]
  expect(children.map(node => node.textContent)).toEqual([
    'Lake Finch',
    'Lake Finch',
    'Ash Finch',
    'Rye Finch',
  ])
  expect(children[0].closest('.node').classList.contains('proposed')).toBe(
    false
  )
})

test.each([401, 403, 404, 409, 422])(
  'maps companion error %s and sends the current token',
  async status => {
    const fetch = vi.fn(() =>
      reply(
        {
          error: 'invalid',
          message: 'Choose a value',
          field: 'value',
          item: item(),
        },
        status
      )
    )
    vi.stubGlobal('fetch', fetch)
    await expect(
      companionRequest(appState.auth, '/items/synthetic')
    ).rejects.toMatchObject({status, field: 'value', item: item()})
    expect(fetch).toHaveBeenCalledWith(
      '/companion/api/items/synthetic',
      expect.objectContaining({
        headers: {Authorization: 'Bearer synthetic-token'},
        redirect: 'error',
      })
    )
  }
)

const commentPath = '/companion/api/items/synthetic/disagreements'
const openComment = {
  id: 7,
  revision: 1,
  reason: 'The register shows a different year.',
  author: 'Lark Finch',
  mine: true,
  state: 'open',
  created_at: '2026-12-18T18:00:00Z',
}

async function discussionPanel(
  change,
  disagreements,
  respond,
  canEdit = false,
  capabilities = disagreements && {
    can_post:
      !change.mine &&
      !disagreements.some(comment => comment.mine) &&
      ([
        'pending',
        'tentative',
        'applied',
        'validated',
        'validated-needs-review',
      ].includes(change.state) ||
        !!change.parked),
    can_edit: disagreements.some(comment => comment.mine),
    can_resolve: canEdit && disagreements.length > 0,
  }
) {
  let comments = disagreements
  let discussionCapabilities = capabilities
  const fetch = vi.fn(async (url, options) => {
    if (options.method === 'GET')
      return reply({
        item: change,
        disagreements: comments,
        discussion: discussionCapabilities,
        context: {rows: []},
        checks: [],
      })
    const response = await respond(url, options)
    if (response.ok) {
      if (options.method === 'DELETE') {
        comments = comments.filter(
          comment => !(comment.mine && comment.state === 'open')
        )
      } else {
        const {disagreement} = await response.clone().json()
        comments = [
          ...comments.filter(comment => comment.id !== disagreement.id),
          disagreement,
        ]
      }
      const open = comments.filter(comment => comment.state === 'open')
      const mine = open.some(comment => comment.mine)
      const canWrite = capabilities.can_post || capabilities.can_edit
      discussionCapabilities = {
        can_post: canWrite && !mine,
        can_edit: canWrite && mine,
        can_resolve: canEdit && open.length > 0,
      }
    }
    return response
  })
  vi.stubGlobal('fetch', fetch)
  const panel = mount('grampsjs-companion-item', {
    itemId: change.id,
    appState: {...appState, permissions: {canEdit}},
  })
  await vi.waitFor(() =>
    expect(
      panel.renderRoot.querySelector('grampsjs-companion-actions')
    ).toBeTruthy()
  )
  const actions = panel.renderRoot.querySelector('grampsjs-companion-actions')
  await actions.updateComplete
  const discussion = actions.renderRoot.querySelector(
    'grampsjs-companion-disagreements'
  )
  await discussion?.updateComplete
  return {panel, actions, discussion, fetch}
}

function submitComment(root, value) {
  const form = root.querySelector('form')
  form.querySelector('textarea').value = value
  form.dispatchEvent(new Event('submit', {cancelable: true}))
}

test('posts a comment beside Agree, preserves its text on failure, and leaves agreements alone', async () => {
  const respond = vi
    .fn()
    .mockImplementationOnce(() => reply({error: 'unavailable'}, 503))
    .mockImplementationOnce(() => reply({disagreement: openComment}, 201))
  const {panel, actions, discussion, fetch} = await discussionPanel(
    item({actions: ['agree', 'note'], open_disagreements: 0}),
    [],
    respond
  )
  expect(discussion).toBeTruthy()
  expect(discussion.previousElementSibling).toBe(
    actions.renderRoot.querySelector('[data-action=agree]')
  )
  const root = discussion.renderRoot
  root.querySelector('#disagree').click()
  await discussion.updateComplete
  expect(root.querySelector('label').textContent).toContain('What looks wrong?')
  expect(root.textContent).toContain('This comment does not stop the change.')
  expect(actions.renderRoot.querySelector('[data-action=agree]').disabled).toBe(
    false
  )
  submitComment(root, '  ')
  await discussion.updateComplete
  expect(root.querySelector('[role=alert]')?.textContent).toContain(
    'Enter a comment.'
  )
  submitComment(root, 'x'.repeat(501))
  await discussion.updateComplete
  expect(root.querySelector('[role=alert]')?.textContent).toContain(
    'Use 500 characters or fewer.'
  )
  expect(respond).not.toHaveBeenCalled()
  const draft = `  ${openComment.reason}  `
  submitComment(root, draft)
  await vi.waitFor(() =>
    expect(root.querySelector('[role=alert]')?.textContent).toContain(
      'Try again'
    )
  )
  expect(root.querySelector('textarea').value).toBe(draft)
  expect(root.activeElement).toBe(root.querySelector('[role=alert]'))
  const dbChanged = vi.fn()
  window.addEventListener('db:changed', dbChanged)
  try {
    submitComment(root, draft)
    await vi.waitFor(() =>
      expect(root.querySelector('li')?.textContent).toContain(
        openComment.reason
      )
    )
    expect(root.querySelector('[role=status]')?.textContent.trim()).toBe(
      'Saved.'
    )
    expect(root.activeElement).toBe(root.querySelector('[role=status]'))
    const posts = fetch.mock.calls.filter(
      ([, options]) => options.method === 'POST'
    )
    expect(
      posts.map(([url, options]) => [url, JSON.parse(options.body)])
    ).toEqual([
      [commentPath, {reason: openComment.reason}],
      [commentPath, {reason: openComment.reason}],
    ])
    expect(panel.renderRoot.textContent).toContain('1 of 2 agreements')
    expect(panel.renderRoot.querySelector('[data-state]').dataset.state).toBe(
      'pending'
    )
    expect(
      actions.renderRoot.querySelector('[data-action=agree]').disabled
    ).toBe(false)
    expect(dbChanged).not.toHaveBeenCalled()
  } finally {
    window.removeEventListener('db:changed', dbChanged)
  }
})

test('edits and withdraws the caller’s open comment without taking back an agreement', async () => {
  const revised = {
    ...openComment,
    revision: openComment.revision + 1,
    reason: 'The primary record shows 1910.',
  }
  const {discussion, actions, fetch} = await discussionPanel(
    item({actions: ['take_back'], open_disagreements: 1}),
    [openComment],
    (_url, {method}) =>
      method === 'DELETE'
        ? Promise.resolve(new Response(null, {status: 204}))
        : reply({disagreement: revised})
  )
  expect(discussion).toBeTruthy()
  const root = discussion.renderRoot
  expect(root.querySelector('li').textContent).toContain('Lark Finch')
  expect(root.querySelector('time').dateTime).toBe(openComment.created_at)
  root.querySelector('[data-comment-action=edit]').click()
  await discussion.updateComplete
  expect(root.querySelector('textarea').value).toBe(openComment.reason)
  submitComment(root, revised.reason)
  await vi.waitFor(() =>
    expect(root.querySelector('li').textContent).toContain(revised.reason)
  )
  root.querySelector('[data-comment-action=withdraw]').click()
  await vi.waitFor(() => expect(root.querySelector('li')).toBeNull())
  expect(
    fetch.mock.calls
      .filter(([, {method}]) => method !== 'GET')
      .map(([url, {method, body}]) => [url, method, body && JSON.parse(body)])
  ).toEqual([
    [commentPath, 'POST', {reason: revised.reason}],
    [`${commentPath}/mine`, 'DELETE', undefined],
  ])
  expect(
    actions.renderRoot.querySelector('[data-action=take_back]').disabled
  ).toBe(false)
})

test.each(['The registry was checked.', ''])(
  'reviewers can resolve with optional note %j and results collapse',
  async note => {
    const resolved = {
      ...openComment,
      mine: false,
      state: 'resolved',
      note,
      resolved_at: '2026-12-19T18:00:00Z',
    }
    const {discussion, fetch} = await discussionPanel(
      item({state: 'applied', open_disagreements: 1}),
      [{...openComment, mine: false}],
      () => reply({disagreement: resolved}),
      true
    )
    expect(discussion).toBeTruthy()
    const root = discussion.renderRoot
    expect(root.querySelector('[data-comment-action=edit]')).toBeNull()
    root.querySelector('[data-comment-action=resolve]').click()
    await discussion.updateComplete
    submitComment(root, note)
    await vi.waitFor(() => expect(root.querySelector('details')).toBeTruthy())
    const [url, {body}] = fetch.mock.calls.find(
      ([, options]) => options.method === 'POST'
    )
    expect(url).toBe(`${commentPath}/7/resolve`)
    expect(JSON.parse(body)).toEqual({
      revision: openComment.revision,
      ...(note ? {note} : {}),
    })
    const details = root.querySelector('details')
    expect(details.open).toBe(false)
    expect(details.querySelector('summary').textContent).toContain('Resolved')
    expect(details.textContent).toContain(openComment.reason)
    if (note) expect(details.textContent).toContain(note)
    expect(details.querySelector('[data-comment-action]')).toBeNull()
  }
)

test('shows a disagreement while a reviewer’s state changes without authorizing a proposal action', async () => {
  const {panel, actions, discussion} = await discussionPanel(
    item({
      state: 'validated-needs-review',
      actions: ['reject'],
      open_disagreements: 1,
    }),
    [{...openComment, mine: false}],
    vi.fn()
  )
  expect(panel.renderRoot.querySelector('[data-state]').textContent).toContain(
    'Agreed, waiting for an admin'
  )
  expect(actions.renderRoot.querySelector('[data-action=reject]')).toBeTruthy()
  expect(actions.renderRoot.querySelector('[data-action=accept]')).toBeNull()
  expect(discussion.renderRoot.querySelector('li').textContent).toContain(
    openComment.reason
  )
  expect(
    discussion.renderRoot.querySelector('[data-comment-action=resolve]')
  ).toBeNull()
})

test.each([
  'tentative',
  'applied',
  'validated',
  'parked',
  'rejected',
  'reversed',
  'own',
  'guest',
])(
  'gates the comment entry point for %s independently of voting',
  async state => {
    const guest = state === 'guest'
    const {discussion} = await discussionPanel(
      item({
        state: ['parked', 'own', 'guest'].includes(state) ? 'pending' : state,
        parked:
          state === 'parked'
            ? {reason: 'Check a record', until: '2027-01-01'}
            : null,
        mine: state === 'own',
        ...(guest ? {} : {open_disagreements: 0}),
      }),
      guest ? undefined : [],
      vi.fn()
    )
    expect(Boolean(discussion?.renderRoot.querySelector('#disagree'))).toBe(
      ['tentative', 'applied', 'validated', 'parked'].includes(state)
    )
    if (guest) expect(discussion).toBeNull()
  }
)

test.each([{children: ['Lark Finch', 'Reed Finch']}, {children: []}])(
  'requires a fresh admin confirmation for the current family $children',
  async ({children}) => {
    const first = item({kind: 'parent', actions: ['accept'], revision: 1})
    const second = {
      ...first,
      revision: 2,
      conflict: true,
      agreements: {count: 0, needed: 2, names: [], mine: false},
    }
    const placement = {
      family: 'Fparent',
      slot: 'mother',
      children: ['Lark Finch'],
      children_detail: [{name: 'Lark Finch', birth_year: 1812}],
      token: 'first placement',
    }
    const fresh = {
      family: placement.family,
      slot: placement.slot,
      children,
      token: 'second placement',
    }
    let current = first
    const fetch = vi.fn((_url, {method, body}) => {
      if (method === 'GET')
        return reply({item: current, context: {rows: []}, checks: []})
      const {placement_token: token} = JSON.parse(body)
      if (!token) return reply({error: 'invalid_input', placement}, 422)
      if (token === placement.token) {
        current = second
        return reply({error: 'conflict', item: second, placement: fresh}, 409)
      }
      current = {...second, state: 'applied', actions: []}
      return reply({item: current})
    })
    vi.stubGlobal('fetch', fetch)
    const panel = mount('grampsjs-companion-item', {itemId: first.id})
    const root = () =>
      panel.renderRoot.querySelector('grampsjs-companion-actions')?.renderRoot
    await vi.waitFor(() =>
      expect(root()?.querySelector('[data-action=accept]')).toBeTruthy()
    )
    root().querySelector('[data-action=accept]').click()
    await vi.waitFor(() => {
      expect(root().querySelector('md-dialog h3')?.textContent.trim()).toBe(
        'Is this also their parent?'
      )
      expect(root().querySelector('md-dialog').textContent).toContain('Mother')
    })
    const names = () =>
      [...root().querySelectorAll('md-dialog ul li')].map(li =>
        li.textContent.trim()
      )
    expect(names()).toEqual(['Lark Finch (born 1812)'])
    expect(
      root().querySelector('.placement-guidance')?.textContent.trim()
    ).toBe(
      "If she is only this person's mother, press Cancel and explain it in a correction."
    )
    const confirm = () =>
      root().querySelector('md-dialog [slot=actions] md-text-button:last-child')
    expect(confirm().textContent.trim()).toBe('Accept and change the tree')
    expect(
      root()
        .querySelector('md-dialog [slot=actions] md-text-button:first-child')
        .textContent.trim()
    ).toBe('Cancel')
    confirm().click()
    await vi.waitFor(() => expect(names()).toEqual(children))
    expect(root().querySelector('md-dialog').textContent).toContain(
      'The tree changed since this was suggested. Check it again, then press Accept.'
    )
    expect(root().querySelector('md-dialog').textContent).toContain('Mother')
    const alert = root().querySelector('md-dialog [role=alert]')
    expect(alert?.textContent).toContain(
      'Earlier votes were for the old version, so they start again.'
    )
    expect(root().activeElement).toBe(alert)
    const posts = () =>
      fetch.mock.calls
        .filter(([, {method}]) => method === 'POST')
        .map(([, {body}]) => JSON.parse(body))
    expect(posts()).toEqual([
      {revision: 1},
      {revision: 1, placement_token: placement.token},
    ])
    root()
      .querySelector('md-dialog [slot=actions] md-text-button:last-child')
      .click()
    await vi.waitFor(() =>
      expect(
        panel.renderRoot.querySelector('[data-state=applied]')
      ).toBeTruthy()
    )
    expect(posts().at(-1)).toEqual({revision: 2, placement_token: fresh.token})
    const result = root().querySelector('[role=status]')
    expect(result?.textContent.trim()).toBe('Applied')
    expect(root().activeElement).toBe(result)
  }
)

test.each(['fetched', 'provided'])(
  'merges %s discussion detail by revision without clearing an edit draft',
  async delivery => {
    const provided = delivery === 'provided'
    let detail = {
      item: item({open_disagreements: 0}),
      disagreements: [],
      discussion: {can_post: true, can_edit: false, can_resolve: false},
    }
    const fetch = vi.fn(() => reply(detail))
    vi.stubGlobal('fetch', fetch)
    const discussion = mount('grampsjs-companion-disagreements', {
      item: detail.item,
      ...(provided
        ? {disagreements: detail.disagreements, capabilities: detail.discussion}
        : {}),
    })
    const root = discussion.renderRoot
    await discussion.updateComplete
    if (provided) {
      expect(root.querySelector('#show-comments')).toBeNull()
    } else {
      const toggle = root.querySelector('#show-comments')
      expect(toggle.textContent.trim()).toBe('View discussion')
      expect(fetch).not.toHaveBeenCalled()
      toggle.click()
    }
    await vi.waitFor(() => expect(root.querySelector('#disagree')).toBeTruthy())
    const refresh = disagreements => {
      const previous = detail
      detail = {
        item: {
          ...previous.item,
          revision: previous.item.revision + 1,
          open_disagreements: disagreements.length,
        },
        disagreements,
        discussion: {
          can_post: !disagreements.length,
          can_edit: !!disagreements.length,
          can_resolve: false,
        },
      }
      discussion.item = detail.item
      if (provided) {
        discussion.disagreements = detail.disagreements
        discussion.capabilities = detail.discussion
      }
    }

    refresh([openComment])
    await vi.waitFor(() => {
      expect(root.querySelector('#disagree')).toBeNull()
      expect(root.querySelector('li')?.textContent).toContain(
        openComment.reason
      )
      expect(root.querySelector('[data-comment-action=edit]')).toBeTruthy()
      expect(root.querySelector('[data-comment-action=withdraw]')).toBeTruthy()
    })
    root.querySelector('[data-comment-action=edit]').click()
    await discussion.updateComplete
    const textarea = root.querySelector('textarea')
    const draft = 'I am checking another source.'
    textarea.value = draft
    textarea.dispatchEvent(new Event('input', {bubbles: true}))

    const revised = {...openComment, revision: 2, reason: 'A later note.'}
    refresh([revised])
    await vi.waitFor(() => {
      expect(root.querySelector('li')?.textContent).toContain(revised.reason)
      expect(root.querySelector('textarea')?.value).toBe(draft)
    })
    refresh([openComment])
    await discussion.updateComplete
    await vi.waitFor(() =>
      expect(root.querySelector('[data-comment-action=cancel]')?.disabled).toBe(
        false
      )
    )
    expect(root.querySelector('li')?.textContent).toContain(revised.reason)
    expect(root.querySelector('textarea')?.value).toBe(draft)
    root.querySelector('[data-comment-action=cancel]').click()
    refresh([])
    await vi.waitFor(() => {
      expect(root.querySelector('#disagree')).toBeTruthy()
      expect(root.querySelector('li')).toBeNull()
    })
  }
)

test('keeps a saved edit when an earlier detail request finishes after the write', async () => {
  const change = item({open_disagreements: 1})
  const saved = {...openComment, revision: 2, reason: 'The earlier entry.'}
  const latest = {...saved, revision: 3, reason: 'A later entry.'}
  const detail = comment => ({
    item: change,
    disagreements: [comment],
    discussion: {can_post: false, can_edit: true, can_resolve: false},
    context: {rows: []},
    checks: [],
  })
  const staleRead = Promise.withResolvers()
  const freshRead = Promise.withResolvers()
  const read = vi
    .fn(() => reply(detail(latest)))
    .mockImplementationOnce(() => reply(detail(openComment)))
    .mockImplementationOnce(() => staleRead.promise)
    .mockImplementationOnce(() => freshRead.promise)
  vi.stubGlobal(
    'fetch',
    vi.fn((_url, {method}) =>
      method === 'GET' ? read() : reply({disagreement: saved})
    )
  )
  const panel = mount('grampsjs-companion-item', {itemId: change.id})
  const actions = () =>
    panel.renderRoot.querySelector('grampsjs-companion-actions')
  const root = () =>
    actions()?.renderRoot.querySelector('grampsjs-companion-disagreements')
      ?.renderRoot
  await vi.waitFor(() =>
    expect(root()?.querySelector('[data-comment-action=edit]')).toBeTruthy()
  )
  root().querySelector('[data-comment-action=edit]').click()
  await vi.waitFor(() => expect(root().querySelector('textarea')).toBeTruthy())
  actions().dispatchEvent(
    new CustomEvent('companion:item-updated', {detail: {item: change}})
  )
  await vi.waitFor(() => expect(read).toHaveBeenCalledTimes(2))
  submitComment(root(), saved.reason)
  await vi.waitFor(() => {
    expect(root().querySelector('li')?.textContent).toContain(saved.reason)
    expect(read).toHaveBeenCalledTimes(3)
  })
  staleRead.resolve(await reply(detail(openComment)))
  await staleRead.promise
  await panel.updateComplete
  expect(root().querySelector('li')?.textContent).toContain(saved.reason)
  freshRead.resolve(await reply(detail(latest)))
  await vi.waitFor(() =>
    expect(root().querySelector('li')?.textContent).toContain(latest.reason)
  )
})

test('compares the displayed disagreement revision and keeps the note for explicit re-review', async () => {
  const original = {...openComment, revision: 1, mine: false}
  const edited = {
    ...original,
    revision: 2,
    reason: 'The second register gives a different date.',
  }
  const respond = vi
    .fn()
    .mockImplementationOnce(() =>
      reply({error: 'conflict', disagreement: edited}, 409)
    )
    .mockImplementationOnce(() =>
      reply({disagreement: {...edited, state: 'resolved'}})
    )
  const {discussion} = await discussionPanel(
    item({state: 'applied', open_disagreements: 1}),
    [original],
    respond,
    true,
    {can_post: true, can_edit: true, can_resolve: true}
  )
  const root = discussion.renderRoot
  root.querySelector('[data-comment-action=resolve]').click()
  await discussion.updateComplete
  expect(root.querySelector('blockquote').textContent).toBe(original.reason)
  submitComment(root, 'Check the primary register.')
  await vi.waitFor(() => {
    expect(root.querySelector('blockquote')?.textContent).toBe(edited.reason)
    expect(root.querySelector('[role=alert]')?.textContent).toContain(
      'Review the updated reason'
    )
  })
  expect(respond).toHaveBeenCalledOnce()
  expect(JSON.parse(respond.mock.calls[0][1].body)).toEqual({
    revision: 1,
    note: 'Check the primary register.',
  })
  expect(root.querySelector('textarea').value).toBe(
    'Check the primary register.'
  )
  submitComment(root, root.querySelector('textarea').value)
  await vi.waitFor(() => expect(root.querySelector('details')).toBeTruthy())
  expect(JSON.parse(respond.mock.calls[1][1].body)).toEqual({
    revision: 2,
    note: 'Check the primary register.',
  })
})

test.each([
  [
    'validated-needs-review',
    {can_post: true, can_edit: true, can_resolve: false},
    false,
    true,
    false,
  ],
  [
    'parked',
    {can_post: false, can_edit: true, can_resolve: false},
    false,
    true,
    false,
  ],
  [
    'rejected',
    {can_post: false, can_edit: false, can_resolve: true},
    true,
    false,
    true,
  ],
])(
  'uses the server’s independent discussion capabilities in %s',
  async (state, capabilities, canEdit, edit, resolve) => {
    const {discussion} = await discussionPanel(
      item({state, open_disagreements: 1}),
      [openComment],
      vi.fn(),
      canEdit,
      capabilities
    )
    const root = discussion.renderRoot
    expect(Boolean(root.querySelector('#disagree'))).toBe(capabilities.can_post)
    expect(Boolean(root.querySelector('[data-comment-action=edit]'))).toBe(edit)
    expect(Boolean(root.querySelector('[data-comment-action=resolve]'))).toBe(
      resolve
    )
  }
)

test.each([
  {children: ['', ''], siblings: ['Unknown', 'Unknown']},
  {children: [''], siblings: ['Unknown']},
])(
  'shows the shared-family question before posting an admin decision when detail has unnamed children %j',
  async ({children, siblings}) => {
    const change = item({kind: 'parent', actions: ['accept']})
    const placement = {
      family: 'Fparent',
      slot: 'father',
      children,
      token: 'synthetic-detail-placement',
    }
    const fetch = vi.fn((_url, {method}) =>
      method === 'GET'
        ? reply({item: change, placement, context: {rows: []}, checks: []})
        : reply({item: {...change, state: 'applied', actions: []}})
    )
    vi.stubGlobal('fetch', fetch)
    const panel = mount('grampsjs-companion-item', {itemId: change.id})
    const root = () =>
      panel.renderRoot.querySelector('grampsjs-companion-actions')?.renderRoot
    await vi.waitFor(() =>
      expect(root()?.querySelector('[data-action=accept]')).toBeTruthy()
    )
    root().querySelector('[data-action=accept]').click()
    await vi.waitFor(() =>
      expect(root().querySelector('md-dialog h3')?.textContent.trim()).toBe(
        'Is this also their parent?'
      )
    )
    expect(
      [...root().querySelectorAll('md-dialog li')].map(li =>
        li.textContent.trim()
      )
    ).toEqual(siblings)
    expect(fetch).toHaveBeenCalledOnce()
    root()
      .querySelector('md-dialog [slot=actions] md-text-button:last-child')
      .click()
    await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(3))
    expect(JSON.parse(fetch.mock.calls[1][1].body)).toEqual({
      revision: change.revision,
      placement_token: placement.token,
    })
  }
)

function closedMatch(change) {
  return reply({
    item: {
      ...change,
      state: 'validated',
      closed_reason: 'already_in_tree',
      actions: ['note'],
      already: null,
      namesakes: [],
      namesakes_total: 0,
      unmatched: [],
    },
  })
}

async function reviewPanel(change, respond) {
  const fetch = vi.fn((url, options) =>
    options.method === 'GET'
      ? reply({
          item: change,
          context: {rows: []},
          checks: [],
          disagreements: [],
          discussion: {can_post: true, can_edit: false, can_resolve: false},
        })
      : respond(url, options)
  )
  vi.stubGlobal('fetch', fetch)
  const panel = mount('grampsjs-companion-item', {
    itemId: change.id,
    appState: {...appState, permissions: {canEdit: true}},
  })
  const root = panel.renderRoot
  await vi.waitFor(() =>
    expect(
      root
        .querySelector('grampsjs-companion-actions')
        ?.renderRoot?.querySelector('[data-action]')
    ).toBeTruthy()
  )
  return {
    root,
    fetch,
    actions: root.querySelector('grampsjs-companion-actions').renderRoot,
  }
}

test.each([
  [
    'close',
    {
      proposed: '1900',
      person: {name: 'Cora Reed', handle: 'C', years: '1900–'},
      current: '1900',
      already: {reason: 'same_value', person: null},
      actions: ['close', 'accept', 'reject'],
    },
    'The tree already says 1900.',
  ],
  [
    'accept',
    {
      kind: 'death',
      person: {name: 'Theodore Reed', handle: 'T', years: '–2024'},
      field: 'died',
      proposed: '3 May 2024',
      current: '3 May 2024',
      awaiting_confirmation: true,
      state: 'applied',
      actions: ['accept', 'reverse'],
      already: null,
    },
    'Did Theodore Reed die on 3 May 2024?',
  ],
])(
  'sends %s once with the revision and refreshes the tree only for confirmation',
  async (action, fields, words) => {
    const change = item(fields)
    const {root, actions, fetch} = await reviewPanel(change, () =>
      reply({
        item: {
          ...change,
          actions: action === 'close' ? ['note'] : ['note', 'reverse'],
          state: action === 'close' ? 'validated' : 'applied',
          awaiting_confirmation: false,
          already: null,
          closed_reason: action === 'close' ? 'already_in_tree' : null,
        },
        ...(action === 'accept' && {created: null}),
      })
    )
    const updated = vi.fn()
    const tree = vi.fn()
    root.host.addEventListener('companion:item-updated', updated)
    window.addEventListener('db:changed', tree)
    try {
      expect(root.textContent).toContain(words)
      const main = actions.querySelector('md-filled-button')
      expect(main.textContent.trim()).toBe(
        action === 'close' ? 'Close the case' : 'Confirm'
      )
      if (action === 'accept')
        expect(
          actions.querySelector('[data-action=reverse]').textContent.trim()
        ).toBe('Undo')
      main.click()
      await vi.waitFor(() => expect(updated).toHaveBeenCalledOnce())
      const posts = fetch.mock.calls.filter(
        ([, options]) => options.method === 'POST'
      )
      expect(posts).toHaveLength(1)
      expect(posts[0][0]).toBe('/companion/api/items/synthetic/' + action)
      expect(JSON.parse(posts[0][1].body)).toEqual({
        revision: 3,
        ...(action === 'close' && {reason: 'same_value'}),
      })
      expect(tree).toHaveBeenCalledTimes(action === 'close' ? 0 : 1)
      expect(updated.mock.calls[0][0].detail.message).toContain(
        change.person.name
      )
    } finally {
      window.removeEventListener('db:changed', tree)
    }
  }
)

test('review keeps both sides of the disagreement on one line each', async () => {
  const {discussion} = await discussionPanel(
    item({
      author: {display_name: 'Rowan Reed'},
      proposed: '1968',
      open_disagreements: 1,
      actions: ['accept', 'reject'],
    }),
    [
      {
        ...openComment,
        author: 'Beth Reed',
        reason: 'The stone says 1969.',
        mine: false,
      },
    ],
    vi.fn(),
    true
  )
  expect(
    [...discussion.renderRoot.querySelectorAll('.side')].map(
      el => el.textContent
    )
  ).toEqual(['Rowan Reed: 1968', 'Beth Reed: The stone says 1969.'])
})

test('a detached correction keeps Reject and explains the missing event', async () => {
  const {root, actions} = await reviewPanel(
    item({
      field: 'birth.place',
      proposed: '“Unlisted Corner” (not in the place list)',
      conflict: true,
      actions: ['note', 'reject'],
    })
  )
  expect(root.querySelector('h2').textContent).toBe(
    'Was Aster Finch born in “Unlisted Corner”?'
  )
  expect(root.textContent).toContain("This place isn't in the place list.")
  expect(root.textContent).toContain(
    'The tree changed after this was suggested.'
  )
  expect(root.textContent).toContain(
    'This event is no longer linked to Aster Finch.'
  )
  expect(root.querySelector('.comparison .proposed dd').textContent).toBe(
    '“Unlisted Corner”'
  )
  expect(actions.querySelector('.actions [data-action=reject]')).toBeTruthy()
  expect(actions.querySelector('[data-action=accept]')).toBeNull()
})

test('shows fresh namesakes on a same-version conflict and binds Add anyway to the full list', async () => {
  const namesakes = ['P1', 'P2'].map((handle, i) => ({
    handle,
    name: 'Perrin Reed',
    birth_year: 1900 + i,
    death_year: 1980,
    role: i ? 'other_parent' : 'child',
    can_close: !i,
    ...(i && {name: 'Ina Moss', can_use: false}),
  }))
  const change = item({
    kind: 'birth',
    field: 'children',
    proposed_name: 'Perrin Reed',
    proposed: 'Perrin Reed',
    person: {name: 'Rowan Reed', handle: 'R', years: ''},
    actions: ['accept', 'reject'],
    namesakes: [],
    namesakes_total: 0,
    unmatched: [],
    already: null,
  })
  const {root, actions, fetch} = await reviewPanel(change, () => {
    if (change.namesakes?.length)
      return reply({
        item: {
          ...change,
          state: 'validated',
          namesakes: [],
          namesakes_total: 0,
          actions: ['note', 'reverse'],
        },
        created: 'P3',
      })
    Object.assign(change, {
      namesakes,
      namesakes_total: 2,
      actions: ['accept', 'close', 'add_anyway', 'reject'],
    })
    return reply(
      {error: 'conflict', code: 'namesake', item: change, namesakes},
      409
    )
  })
  actions.querySelector('[data-action=accept]').click()
  await vi.waitFor(() =>
    expect(root.textContent).toContain('Is this the same Perrin Reed?')
  )
  expect(root.textContent).toContain('1901')
  expect(root.querySelector('.conflict')).toBeNull()
  actions.querySelector('[data-action=add_anyway]').click()
  await vi.waitFor(() =>
    expect(
      fetch.mock.calls.filter(([, opts]) => opts.method === 'POST')
    ).toHaveLength(2)
  )
  expect(
    JSON.parse(
      fetch.mock.calls.filter(([, opts]) => opts.method === 'POST')[1][1].body
    )
  ).toEqual({
    revision: 3,
    add_anyway: true,
    namesakes: [
      {handle: 'P1', role: 'child'},
      {handle: 'P2', role: 'other_parent'},
    ],
  })
})

test('Same person names the missing facts and sends the chosen handle and all missing facts', async () => {
  const change = item({
    kind: 'birth',
    field: 'children',
    proposed_name: 'Perrin Reed',
    other_parent_name: 'Ina Moss',
    proposed: 'Perrin Reed · 1901 · Pine Harbor · Other parent: Ina Moss',
    namesakes: [
      {
        handle: 'P1',
        name: 'Perrin Reed',
        birth_year: 1900,
        death_year: null,
        role: 'child',
        can_close: true,
      },
    ],
    namesakes_total: 1,
    unmatched: ['birth', 'place', 'other_parent'],
    actions: ['accept', 'close', 'add_anyway', 'reject'],
  })
  const {root, actions, fetch} = await reviewPanel(change, () =>
    closedMatch(change)
  )
  expect(root.textContent).toContain(
    "If you choose Same person, this isn't added: birth in 1901, place Pine Harbor, other parent Ina Moss."
  )
  expect(actions.querySelector('[data-action=add_anyway]')).toBeTruthy()
  actions.querySelector('[data-action=close]').click()
  await vi.waitFor(() =>
    expect(fetch.mock.calls.some(([, opts]) => opts.method === 'POST')).toBe(
      true
    )
  )
  expect(
    JSON.parse(
      fetch.mock.calls.find(([, opts]) => opts.method === 'POST')[1].body
    )
  ).toEqual({
    revision: 3,
    person: 'P1',
    reason: 'namesake',
    unmatched: change.unmatched,
  })
})

test('an older server keeps the comparison, ordered actions, notes, checks and rejection reason', async () => {
  const change = item({
    actions: ['park', 'note', 'reject', 'accept'],
    notes: [{by: 'Cora', text: 'Ask Rowan.'}],
    open_disagreements: 0,
  })
  const fetch = vi.fn(() =>
    reply({
      item: change,
      checks: [
        {status: 'ok', text: 'Birth fits.'},
        {status: 'warning', text: 'Check the year.'},
      ],
      discussion: {can_post: true},
      disagreements: [],
    })
  )
  vi.stubGlobal('fetch', fetch)
  const panel = mount('grampsjs-companion-item', {
    itemId: change.id,
    appState: {...appState, permissions: {canEdit: true}},
  })
  const root = panel.renderRoot
  const actions = () =>
    root.querySelector('grampsjs-companion-actions')?.renderRoot
  await vi.waitFor(() => expect(actions()?.querySelector('#more')).toBeTruthy())
  expect(root.textContent).toContain('1909')
  expect(root.textContent).toContain('1911')
  expect(root.textContent).toContain('Check the year.')
  expect(root.textContent).not.toContain('Waiting for an admin')
  expect(actions().querySelector('md-filled-button').textContent.trim()).toBe(
    'Accept'
  )
  expect(actions().querySelector('md-text-button').textContent.trim()).toBe(
    'Reject'
  )
  expect(actions().querySelector('#more-actions').hidden).toBe(true)
  actions().querySelector('#more').click()
  await vi.waitFor(() =>
    expect(actions().querySelector('#more-actions').hidden).toBe(false)
  )
  expect(actions().textContent).toContain('Ask Rowan.')
  expect(actions().textContent).toContain('Birth fits.')
  expect(actions().textContent).toContain('Later')
  expect(
    actions()
      .querySelector('grampsjs-companion-disagreements')
      .renderRoot.querySelector('#disagree')
  ).toBeTruthy()
  actions().querySelector('[data-action=reject]').click()
  await vi.waitFor(() =>
    expect(actions().querySelector('[name=note]').required).toBe(true)
  )
  actions().querySelector('form').requestSubmit()
  expect(
    fetch.mock.calls.filter(([, opts]) => opts.method === 'POST')
  ).toHaveLength(0)
})

test('a changed match requires a fresh choice and never resends a close', async () => {
  const change = item({
    current: '1911',
    already: {reason: 'same_value', person: null},
    actions: ['accept', 'close', 'reject'],
  })
  const {actions, fetch} = await reviewPanel(change, () => {
    Object.assign(change, {
      already: null,
      current: '1909',
      actions: ['accept', 'reject'],
    })
    return reply({error: 'conflict', code: 'match_changed', item: change}, 409)
  })
  actions.querySelector('[data-action=close]').click()
  await vi.waitFor(() =>
    expect(actions.querySelector('[data-action=accept]')).toBeTruthy()
  )
  expect(actions.querySelector('[data-action=close]')).toBeNull()
  expect(
    fetch.mock.calls.filter(([, opts]) => opts.method === 'POST')
  ).toHaveLength(1)
})

test('requires a choice between namesakes before closing and sends the chosen person', async () => {
  const change = item({
    kind: 'birth',
    field: 'children',
    proposed_name: 'Perrin Reed',
    proposed: 'Perrin Reed',
    author: {display_name: 'Beth Reed'},
    person: {name: 'Rowan Reed', handle: 'R'},
    conflict: true,
    namesakes: ['P1', 'P2'].map((handle, index) => ({
      handle,
      name: 'Perrin Reed',
      birth_year: 1990 + index,
      death_year: null,
      role: 'child',
      can_close: true,
    })),
    namesakes_total: 2,
    unmatched: [],
    actions: ['accept', 'close', 'add_anyway', 'reject'],
  })
  const {root, actions, fetch} = await reviewPanel(change, () =>
    closedMatch(change)
  )
  const button = actions.querySelector('[data-action=close]')
  expect(root.querySelector('.conflict')).toBeNull()
  expect(root.textContent.replace(/\s+/g, ' ')).toContain(
    'Rowan Reed already has 2 children named Perrin Reed. Beth Reed suggests adding another.'
  )
  expect(root.querySelectorAll('label.match input[type=radio]')).toHaveLength(2)
  expect(root.querySelector('label.match').textContent).toContain('born 1990')
  expect(root.querySelector('label.match grampsjs-icon')).toBeTruthy()
  expect(button.disabled).toBe(true)
  root.querySelector('[value=P2]').click()
  await vi.waitFor(() => expect(button.disabled).toBe(false))
  button.click()
  await vi.waitFor(() =>
    expect(fetch.mock.calls.some(([, opts]) => opts.method === 'POST')).toBe(
      true
    )
  )
  expect(
    JSON.parse(
      fetch.mock.calls.find(([, opts]) => opts.method === 'POST')[1].body
    )
  ).toEqual({revision: 3, person: 'P2', reason: 'namesake', unmatched: []})
})

const child = {
  kind: 'birth',
  field: 'children',
  person: {name: 'Rowan Reed', handle: 'R', years: ''},
  current: 'Nothing recorded',
  proposed: 'Pia Reed · 1900',
  proposed_name: 'Pia Reed',
  other_parent_name: null,
  already: null,
  namesakes: [],
  namesakes_total: 0,
  unmatched: [],
}
const pia = {
  handle: 'P-104',
  name: 'Pia Reed',
  birth_year: 1900,
  death_year: null,
}
const ina = {
  handle: 'P-105',
  name: 'Ina Moss',
  birth_year: null,
  death_year: null,
  role: 'other_parent',
  can_close: false,
  can_use: false,
}

test.each([pia, pia.handle])(
  'exact child closes with the handle from %j',
  async person => {
    const change = item({
      ...child,
      already: {reason: 'same_person', person},
      namesakes: [{...pia, role: 'child', can_close: true}],
      namesakes_total: 1,
      actions: ['accept', 'close', 'reject'],
    })
    const {root, actions, fetch} = await reviewPanel(change, () =>
      closedMatch(change)
    )
    actions.querySelector('[data-action=close]').click()
    await vi.waitFor(() =>
      expect(fetch.mock.calls.some(([, opts]) => opts.method === 'POST')).toBe(
        true
      )
    )
    expect(
      JSON.parse(
        fetch.mock.calls.find(([, opts]) => opts.method === 'POST')[1].body
      )
    ).toEqual({revision: 3, person: pia.handle, reason: 'same_person'})
    expect(root.textContent).toContain('The tree already has Pia Reed.')
    expect(actions.querySelector('[data-action=add_anyway]')).toBeNull()
    expect(
      actions.querySelector('#more-actions [data-action=reject]')
    ).toBeTruthy()
  }
)

test.each([[['reject', 'add_anyway']], [['reject']]])(
  'other parent alone keeps the child question and %j',
  async buttons => {
    const change = item({
      ...child,
      other_parent_name: ina.name,
      namesakes: [ina],
      namesakes_total: 1,
      actions: ['accept', ...buttons],
    })
    const {root, actions} = await reviewPanel(change)
    expect(actions.querySelector('.actions [data-action=reject]')).toBeTruthy()
    expect(root.textContent).toContain('Is Pia Reed a child of Rowan Reed?')
    expect(actions.querySelector('[data-action=close]')).toBeNull()
    expect(actions.textContent).not.toContain('Add Pia Reed with Ina Moss')
    expect(Boolean(actions.querySelector('[data-action=add_anyway]'))).toBe(
      buttons.includes('add_anyway')
    )
  }
)

const withIna = {
  ...child,
  proposed: 'Pia Reed · 1900 · Other parent: Ina Moss',
  other_parent_name: ina.name,
  namesakes: [{...ina, can_use: true}],
  namesakes_total: 1,
  actions: ['note', 'park', 'accept', 'reject', 'add_anyway'],
}

test('Same person explains the missing link and sends the family key', async () => {
  const change = item({
    ...child,
    namesakes: [{...pia, role: 'child', can_close: true}],
    namesakes_total: 1,
    unmatched: ['family'],
    actions: ['close', 'reject'],
  })
  const {root, actions, fetch} = await reviewPanel(change, () =>
    closedMatch(change)
  )
  expect(root.textContent).toContain(
    "If you choose Same person, this isn't added: the link to Rowan Reed."
  )
  actions.querySelector('[data-action=close]').click()
  await vi.waitFor(() =>
    expect(fetch.mock.calls.some(([, opts]) => opts.method === 'POST')).toBe(
      true
    )
  )
  expect(
    JSON.parse(
      fetch.mock.calls.find(([, opts]) => opts.method === 'POST')[1].body
    )
  ).toEqual({
    revision: 3,
    reason: 'namesake',
    person: pia.handle,
    unmatched: ['family'],
  })
})

test('a changed role cancels a pending Add anyway name check', async () => {
  const change = item({
    ...withIna,
    name_split: {first_name: 'Pia', surname: 'Reed'},
  })
  const {actions, fetch} = await reviewPanel(change)
  actions.querySelector('[data-action=add_anyway]').click()
  await actions.host.updateComplete
  expect(actions.querySelector('form')).toBeTruthy()
  actions.host.item = {
    ...change,
    namesakes: [{...pia, handle: ina.handle, role: 'child', can_close: true}],
  }
  await actions.host.updateComplete
  expect(actions.querySelector('form')).toBeNull()
  expect(fetch.mock.calls.some(([, opts]) => opts.method === 'POST')).toBe(
    false
  )
})

test('a blocked other parent leaves Reject and an explanation', async () => {
  const {root, actions} = await reviewPanel(
    item({...withIna, namesakes: [ina], actions: ['accept', 'reject']})
  )
  expect(root.textContent).toContain(
    'The tree already has a possible match, but this person cannot be used here.'
  )
  expect(actions.querySelector('.actions [data-action=reject]')).toBeTruthy()
  expect(
    actions.querySelector(
      '[data-action=accept], [data-action=close], [data-action=add_anyway]'
    )
  ).toBeNull()
})

test('the dashed person replaces the repeated proposal in the subject box', async () => {
  const family = mount('grampsjs-companion-family', {
    context: {
      rows: [
        {people: [{...child.person, subject: true, new: child.proposed}]},
        {
          people: [
            {name: pia.name, proposed: true, handle: '@proposed-person'},
          ],
        },
      ],
    },
  })
  await family.updateComplete
  expect(family.renderRoot.querySelector('.subject ins')).toBeNull()
  expect(family.renderRoot.querySelector('.proposed').textContent).toContain(
    pia.name
  )
})

test('a reviewer’s own answered addition shows the mark and plain Accept', async () => {
  const change = item({
    ...child,
    mine: true,
    actions: ['accept', 'reject'],
    said_different: {by: 'Beth Reed', people: [pia]},
  })
  const {root, actions} = await reviewPanel(change, () => reply({item: change}))
  expect(root.textContent).toContain(
    'Beth Reed said this is somebody else than Pia Reed, born 1900.'
  )
  expect(actions.querySelector('md-filled-button').textContent.trim()).toBe(
    'Accept'
  )
  expect(
    actions.querySelector('[data-action=close], [data-action=add_anyway]')
  ).toBeNull()
})

test('unknown names, death only and literal placeholders survive review', async () => {
  const name = '<b>$&</b> %s'
  const change = item({
    ...child,
    person: {...child.person, name: ' '},
    namesakes: [
      {...pia, name, role: 'child', birth_year: null, death_year: 1950},
    ],
    namesakes_total: 1,
    actions: ['close', 'add_anyway'],
    said_different: {people: [{name: ''}, {name, death_year: 1950}]},
  })
  const {root} = await reviewPanel(change, () => reply({item: change}))
  expect(root.textContent.replace(/\s+/g, ' ')).toContain(
    'Unknown already has a child named ' + name + ', died 1950.'
  )
  expect(root.textContent).toContain(
    'Unknown said this is somebody else than Unknown.'
  )
  expect(root.textContent).toContain(
    'Unknown said this is somebody else than ' + name + ', died 1950.'
  )
  expect(root.querySelector('b')).toBeNull()
})

test.each(['offline', 'server', 'cancel', 'changed'])(
  'other parent selection after %s',
  async mode => {
    const change = item({
      ...withIna,
      name_split: {first_name: 'Pia', surname: 'Reed'},
    })
    const posts = []
    const {actions} = await reviewPanel(change, (url, options) => {
      posts.push(JSON.parse(options.body))
      if (posts.length === 1)
        return mode === 'offline'
          ? Promise.reject(new TypeError('offline'))
          : reply({error: 'lost'}, 503)
      return reply({item: {...change, state: 'validated'}})
    })
    actions.querySelector('md-filled-button').click()
    await actions.host.updateComplete
    if (mode === 'cancel') {
      actions.querySelector('form md-text-button').click()
      expect(actions.host._otherParent).toBeNull()
    } else if (mode === 'changed') {
      actions.host.item = {
        ...change,
        namesakes: [...change.namesakes, {...ina, handle: 'new'}],
      }
      await actions.host.updateComplete
      expect(actions.querySelector('form')).toBeNull()
    } else {
      actions.querySelector('form').requestSubmit()
      await vi.waitFor(() =>
        expect(actions.querySelector('#action-error')).toBeTruthy()
      )
      actions.querySelector('form').requestSubmit()
      await vi.waitFor(() => expect(posts).toHaveLength(2))
      expect(posts[1]).toEqual(posts[0])
      expect(posts[1].other_parent).toBe(ina.handle)
    }
  }
)

test('a filled choice adds just the child to the existing family', async () => {
  const change = item(withIna)
  const {actions, fetch} = await reviewPanel(change, () =>
    reply({
      item: {
        ...change,
        state: 'validated',
        actions: ['note', 'reverse'],
        namesakes: [],
        namesakes_total: 0,
      },
      created: pia.handle,
    })
  )
  const button = actions.querySelector('md-filled-button')
  expect(button.textContent.trim()).toBe('Add Pia Reed with Ina Moss')
  expect(actions.querySelector('[data-action=close]')).toBeNull()
  expect(actions.querySelector('[data-action=add_anyway]')).toBeTruthy()
  expect(actions.querySelector('.actions [data-action=reject]')).toBeTruthy()
  button.click()
  await vi.waitFor(() =>
    expect(fetch.mock.calls.some(([, opts]) => opts.method === 'POST')).toBe(
      true
    )
  )
  const [url, opts] = fetch.mock.calls.find(
    ([, opts]) => opts.method === 'POST'
  )
  expect(url).toBe('/companion/api/items/synthetic/accept')
  expect(JSON.parse(opts.body)).toEqual({revision: 3, other_parent: ina.handle})
})

test.each(['namesake', 'match_changed'])(
  'a %s reply removes a stale family choice without retrying',
  async code => {
    const change = item(withIna)
    const {actions, root, fetch} = await reviewPanel(change, () => {
      Object.assign(change, {
        namesakes: [ina, {...pia, role: 'child', can_close: true}],
        namesakes_total: 2,
        unmatched: ['other_parent'],
        actions: [...withIna.actions, 'close'],
      })
      return reply(
        {
          error: 'conflict',
          code,
          item: change,
          ...(code === 'namesake' && {namesakes: change.namesakes}),
        },
        409
      )
    })
    const button = actions.querySelector('md-filled-button')
    expect(button.textContent.trim()).toBe('Add Pia Reed with Ina Moss')
    button.click()
    await vi.waitFor(() =>
      expect(actions.querySelector('[data-action=close]')).toBeTruthy()
    )
    expect(actions.textContent).not.toContain('Add Pia Reed with Ina Moss')
    expect(root.textContent).toContain(
      "If you choose Same person, this isn't added: other parent Ina Moss."
    )
    expect(actions.querySelector('[role=alert]').textContent).toContain(
      code === 'namesake'
        ? 'Check the names again.'
        : 'Review the suggestion again.'
    )
    expect(
      fetch.mock.calls.filter(([, opts]) => opts.method === 'POST')
    ).toHaveLength(1)
  }
)

test('each usable parent has a separate choice and the name check keeps the chosen handle', async () => {
  const change = item({
    ...withIna,
    namesakes: [
      {...ina, can_use: true},
      {...ina, handle: 'P-106', gramps_id: 'I0042', can_use: true},
    ],
    namesakes_total: 2,
    name_split: {first_name: 'Pia', surname: 'Reed'},
  })
  const {actions, fetch} = await reviewPanel(change, () =>
    reply({
      item: {
        ...change,
        state: 'validated',
        actions: ['note', 'reverse'],
        namesakes: [],
        namesakes_total: 0,
      },
      created: pia.handle,
    })
  )
  const buttons = actions.querySelectorAll('md-filled-button')
  expect(buttons).toHaveLength(1)
  expect(buttons[0].disabled).toBe(true)
  const choices = actions.querySelectorAll('input[type=radio]')
  expect(choices[1].labels[0].textContent).toContain('ID I0042')
  choices[1].click()
  await actions.host.updateComplete
  buttons[0].click()
  await actions.host.updateComplete
  expect(
    fetch.mock.calls.filter(([, opts]) => opts.method === 'POST')
  ).toHaveLength(0)
  actions.querySelector('form').requestSubmit()
  await vi.waitFor(() =>
    expect(fetch.mock.calls.some(([, opts]) => opts.method === 'POST')).toBe(
      true
    )
  )
  expect(
    JSON.parse(
      fetch.mock.calls.find(([, opts]) => opts.method === 'POST')[1].body
    )
  ).toEqual({
    revision: 3,
    other_parent: 'P-106',
    name: change.name_split,
  })
})

test('a spouse match shows the missing date rather than an empty label', async () => {
  const {root} = await reviewPanel(
    item({
      kind: 'marriage',
      field: 'spouse',
      proposed_name: ina.name,
      proposed: 'Ina Moss · 1900',
      namesakes: [
        {
          handle: ina.handle,
          name: ina.name,
          birth_year: null,
          death_year: null,
          role: 'spouse',
          can_close: true,
        },
      ],
      namesakes_total: 1,
      unmatched: ['date', 'place'],
      actions: ['accept', 'reject', 'close', 'add_anyway'],
    })
  )
  expect(root.textContent).toContain(
    "If you choose Same person, this isn't added: date 1900, place."
  )
})

test('a changed match replaces the missing facts before a second close', async () => {
  const change = item({
    ...child,
    proposed: 'Pia Reed · 1901 · Pine Harbor',
    namesakes: [{...pia, role: 'child', can_close: true}],
    namesakes_total: 1,
    unmatched: ['birth'],
    actions: ['accept', 'reject', 'close', 'add_anyway'],
  })
  const {root, actions, fetch} = await reviewPanel(change, () => {
    const fresh = {...change, unmatched: ['birth', 'place']}
    return reply({error: 'conflict', code: 'match_changed', item: fresh}, 409)
  })
  const posts = () =>
    fetch.mock.calls
      .filter(([, opts]) => opts.method === 'POST')
      .map(([, opts]) => JSON.parse(opts.body))
  actions.querySelector('[data-action=close]').click()
  await vi.waitFor(() =>
    expect(root.textContent).toContain('birth in 1901, place Pine Harbor')
  )
  expect(posts()).toEqual([
    {revision: 3, reason: 'namesake', person: pia.handle, unmatched: ['birth']},
  ])
  actions.querySelector('[data-action=close]').click()
  await vi.waitFor(() => expect(posts()).toHaveLength(2))
  expect(posts()[1].unmatched).toEqual(['birth', 'place'])
})

test('a new exact match replaces the family choice even with an old detail read', async () => {
  const change = item(withIna)
  const fresh = item({
    ...child,
    already: {reason: 'same_person', person: pia},
    namesakes: [{...pia, role: 'child', can_close: true}],
    namesakes_total: 1,
    actions: ['accept', 'reject', 'close'],
  })
  const {root, actions, fetch} = await reviewPanel(change, () =>
    reply(
      {
        error: 'conflict',
        code: 'namesake',
        item: fresh,
        namesakes: fresh.namesakes,
      },
      409
    )
  )
  actions.querySelector('md-filled-button').click()
  await vi.waitFor(() =>
    expect(fetch.mock.calls.length).toBeGreaterThanOrEqual(3)
  )
  await root.host.updateComplete
  expect(root.textContent).toContain('The tree already has Pia Reed.')
  expect(actions.querySelector('md-filled-button').textContent.trim()).toBe(
    'Close the case'
  )
  expect(
    fetch.mock.calls.filter(([, opts]) => opts.method === 'POST')
  ).toHaveLength(1)
})

test.each([5, 7])(
  'shows the family link only beyond five namesakes (%i)',
  async total => {
    const change = item({
      ...child,
      namesakes: Array.from({length: 5}, (_, i) => ({
        ...pia,
        handle: 'P' + i,
        role: 'child',
        can_close: true,
      })),
      namesakes_total: total,
      actions: [
        'accept',
        'reject',
        'close',
        ...(total === 5 ? ['add_anyway'] : []),
      ],
    })
    const apiGet = vi.fn(async url => ({
      data: {
        gramps_id: url.includes('/R?') ? 'I1' : 'I2',
        profile: {
          primary_parent_family: {
            father: {name_given: 'Rowan', name_surname: 'Reed'},
            mother: {name_given: 'Mia', name_surname: 'Hale'},
          },
        },
      },
    }))
    vi.stubGlobal('fetch', () =>
      reply({item: change, context: {rows: []}, checks: []})
    )
    const root = mount('grampsjs-companion-item', {
      itemId: change.id,
      appState: {...appState, permissions: {canEdit: true}, apiGet},
    }).renderRoot
    await vi.waitFor(() =>
      expect(root.querySelectorAll('.namesake a')).toHaveLength(5)
    )
    expect(root.querySelector('label.match').textContent).toContain(
      'Child of Rowan Reed and Mia Hale'
    )
    const actions = root.querySelector('grampsjs-companion-actions').renderRoot
    expect(Boolean(actions.querySelector('[data-action=add_anyway]'))).toBe(
      total === 5
    )
    expect(actions.querySelector('[data-action=accept]')).toBeNull()
    const link = root.querySelector('a[href="/person/I1"]')
    if (total === 5) {
      expect(link).toBeNull()
      expect(root.textContent).not.toContain('Look at the family first.')
    } else {
      expect(link?.textContent.trim()).toBe('Look at the family first.')
      expect(link.parentElement.textContent.replace(/\s+/g, ' ')).toContain(
        'There are 7 people with this name in the family. Look at the family first.'
      )
    }
  }
)

test('mixed namesakes allow only the child to close', async () => {
  const change = item({
    ...child,
    proposed: 'Pia Reed · 1900 · Other parent: Ina Moss',
    other_parent_name: ina.name,
    unmatched: ['other_parent'],
    namesakes: [ina, {...pia, role: 'child', can_close: true}],
    namesakes_total: 2,
    actions: ['accept', 'close', 'add_anyway', 'reject'],
  })
  const {root, actions, fetch} = await reviewPanel(change, () =>
    closedMatch(change)
  )
  expect(root.querySelector('[value=P-105]')).toBeNull()
  const close = actions.querySelector('[data-action=close]')
  expect(close.disabled).toBe(false)
  close.click()
  await vi.waitFor(() =>
    expect(fetch.mock.calls.some(([, opts]) => opts.method === 'POST')).toBe(
      true
    )
  )
  expect(
    JSON.parse(
      fetch.mock.calls.find(([, opts]) => opts.method === 'POST')[1].body
    )
  ).toEqual({
    revision: 3,
    person: pia.handle,
    reason: 'namesake',
    unmatched: ['other_parent'],
  })
})

test('Same person receipt names the facts left out before closing', async () => {
  const change = item({
    ...child,
    proposed: 'Pia Reed · 1901 · Pine Harbor',
    namesakes: [{...pia, role: 'child', can_close: true}],
    namesakes_total: 1,
    unmatched: ['birth', 'place'],
    actions: ['accept', 'close', 'add_anyway', 'reject'],
  })
  const {root, actions} = await reviewPanel(change, () => closedMatch(change))
  const updated = vi.fn()
  root.host.addEventListener('companion:item-updated', updated)
  actions.querySelector('[data-action=close]').click()
  await vi.waitFor(() => expect(updated).toHaveBeenCalledOnce())
  const {message} = updated.mock.calls[0][0].detail
  expect(message).toContain('birth in 1901, place Pine Harbor')
  expect(message).not.toContain('already has this information')
})

test('review puts only warnings and failures outside More and uses the author’s name', async () => {
  const change = item({
    current: '',
    author: {display_name: 'Beth Reed'},
    actions: ['accept', 'reject'],
    agreements: {count: 0, needed: 1},
  })
  const checks = ['warning', 'failed', 'unknown', 'information', 'ok'].map(
    status => ({status, text: 'Check ' + status})
  )
  vi.stubGlobal('fetch', () =>
    reply({item: change, checks, context: {rows: []}})
  )
  const root = mount('grampsjs-companion-item', {
    itemId: change.id,
    appState: {...appState, permissions: {canEdit: true}},
  }).renderRoot
  const actions = () =>
    root.querySelector('grampsjs-companion-actions')?.renderRoot
  await vi.waitFor(() => expect(actions()?.querySelector('#more')).toBeTruthy())
  expect(root.textContent).toContain('The tree says')
  expect(root.textContent).toContain('Beth Reed suggests')
  expect(root.textContent).toContain('Nothing yet')
  expect(root.textContent).not.toContain('0 of 1')
  expect(root.textContent).toContain('Check warning')
  expect(root.textContent).toContain('Check failed')
  for (const status of ['ok', 'unknown', 'information']) {
    expect(root.textContent).not.toContain('Check ' + status)
    expect(actions().querySelector('#more-actions').textContent).toContain(
      'Check ' + status
    )
  }
  expect(actions().textContent).not.toContain('Checks')
})

test('an equal finished value appears once without a strike through in the picture', async () => {
  const change = item({
    state: 'applied',
    current: '1900',
    proposed: '1900',
    actions: ['reverse'],
  })
  vi.stubGlobal('fetch', () =>
    reply({
      item: change,
      checks: [],
      context: {
        rows: [{people: [{name: 'Rowan Reed', old: '1900', new: '1900'}]}],
      },
    })
  )
  const root = mount('grampsjs-companion-item', {
    itemId: change.id,
    appState: {...appState, permissions: {canEdit: true}},
  }).renderRoot
  const family = () =>
    root.querySelector('grampsjs-companion-family')?.renderRoot
  await vi.waitFor(() => expect(family()?.querySelector('ins')).toBeTruthy())
  expect(root.querySelector('.comparison')).toBeNull()
  expect(root.textContent).not.toContain('relatives agree')
  expect(family().querySelector('del')).toBeNull()
  expect(root.querySelector('.checks h3')).toBeNull()
})

test('namesake explains the relationship, links the person and leaves out boxes and votes', async () => {
  const change = item({
    ...child,
    author: {display_name: 'Beth Reed'},
    actions: ['accept', 'close', 'add_anyway', 'reject'],
    namesakes: [{...pia, role: 'child', can_close: true}],
    namesakes_total: 1,
  })
  const apiGet = vi.fn(async () => ({data: {gramps_id: 'I104'}}))
  vi.stubGlobal('fetch', () =>
    reply({item: change, checks: [], context: {rows: []}})
  )
  const root = mount('grampsjs-companion-item', {
    itemId: change.id,
    appState: {...appState, permissions: {canEdit: true}, apiGet},
  }).renderRoot
  await vi.waitFor(() =>
    expect(root.querySelector('a[href="/person/I104"]')?.textContent).toContain(
      'Pia Reed'
    )
  )
  expect(apiGet.mock.calls[0][0]).toBe('/api/people/P-104?keys=gramps_id')
  expect(root.textContent.replace(/\s+/g, ' ')).toContain(
    'Rowan Reed already has a child named Pia Reed, born 1900. Beth Reed suggests adding a child with this name.'
  )
  expect(root.querySelector('.comparison, .change li')).toBeNull()
  expect(root.textContent).not.toContain('relatives agree')
})

test('both sides of an open disagreement stand before the answers', async () => {
  const {actions, discussion} = await discussionPanel(
    item({
      actions: ['accept', 'reject'],
      proposed: 'June 14, 1969',
      author: {display_name: 'Rowan Reed'},
      open_disagreements: 1,
    }),
    [{...openComment, author: 'Beth Reed', reason: 'The stone says 1968.'}],
    vi.fn(),
    true
  )
  const root = actions.renderRoot
  expect(
    root
      .querySelector('grampsjs-companion-disagreements')
      .compareDocumentPosition(root.querySelector('[data-action=accept]')) &
      Node.DOCUMENT_POSITION_FOLLOWING
  ).toBeTruthy()
  const text = discussion.renderRoot.textContent.replace(/\s+/g, ' ')
  expect(text).toContain('Disagreement (1)')
  expect(text).toContain('Rowan Reed: June 14, 1969')
  expect(text).toContain('Beth Reed: The stone says 1968.')
})

test('Reject under More still requires a reason and sends the revision', async () => {
  const change = item({
    ...child,
    already: {reason: 'same_person', person: pia},
    namesakes: [{...pia, role: 'child', can_close: true}],
    namesakes_total: 1,
    actions: ['accept', 'close', 'reject'],
  })
  const {actions, fetch} = await reviewPanel(change, () =>
    reply({
      item: {
        ...change,
        actions: ['note'],
        already: null,
        namesakes: [],
        namesakes_total: 0,
        state: 'rejected',
      },
    })
  )
  actions.querySelector('#more').click()
  await actions.host.updateComplete
  actions.querySelector('#more-actions [data-action=reject]').click()
  await actions.host.updateComplete
  const note = actions.querySelector('[name=note]')
  expect(note?.required).toBe(true)
  expect(actions.querySelectorAll('md-filled-button')).toHaveLength(1)
  note.value = 'The dates differ.'
  actions.querySelector('form').requestSubmit()
  await vi.waitFor(() =>
    expect(fetch.mock.calls.some(([, opts]) => opts.method === 'POST')).toBe(
      true
    )
  )
  const [url, opts] = fetch.mock.calls.find(
    ([, opts]) => opts.method === 'POST'
  )
  expect(url).toBe('/companion/api/items/synthetic/reject')
  expect(JSON.parse(opts.body)).toEqual({
    revision: 3,
    note: 'The dates differ.',
  })
})
