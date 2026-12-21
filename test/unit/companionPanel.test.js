import {afterEach, expect, test, vi} from 'vitest'

import '../../src/components/GrampsjsCompanionItem.js'
import {Auth} from '../../src/api.js'
import {companionRequest} from '../../src/companionApi.js'
import {appState, item, mount, reply} from './companionFixtures.js'

afterEach(() => {
  document.body.replaceChildren()
  localStorage.clear()
  vi.unstubAllGlobals()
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
  await vi.waitFor(() =>
    expect(actions.renderRoot.querySelector('[role=alert]')?.textContent).toBe(
      'Try again'
    )
  )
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
  confirmation().querySelector('[slot=actions] :last-child').click()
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
        }),
      },
      409
    )
  )
  actionRoot.querySelector('[data-action=accept]').click()
  await vi.waitFor(() =>
    expect(
      panel.shadowRoot.querySelector('[role=alert]').textContent
    ).toContain('Revision 4')
  )
  expect(panel.shadowRoot.textContent).toContain('about 1910')
  expect(panel.shadowRoot.textContent).toContain(
    'Review the current value and decide again.'
  )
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
