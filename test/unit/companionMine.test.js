import {afterEach, expect, test, vi} from 'vitest'

import '../../src/views/GrampsjsViewMySuggestions.js'
import '../../src/components/GrampsjsMainMenu.js'
import {appState, item, mount, reply} from './companionFixtures.js'

afterEach(() => {
  document.body.replaceChildren()
  vi.unstubAllGlobals()
})

test('shows the author their rejected and parked suggestions and authorized actions', async () => {
  const rejected = item({
    id: 'rejected',
    state: 'rejected',
    mine: true,
    notes: [
      {
        by: 'fern',
        text: 'The register refers to a different person.',
        at: '2026-12-19T18:00:00Z',
      },
    ],
  })
  const parked = item({
    id: 'parked',
    parked: {reason: 'Waiting for a second record', until: '2027-01-18'},
    mine: true,
    actions: ['withdraw', 'add_detail'],
  })
  const fetch = vi.fn((url, options) => {
    if (url.endsWith('/withdraw'))
      return reply({
        item: {...parked, state: 'withdrawn', parked: null, actions: []},
      })
    if (url.endsWith('/detail'))
      return reply({
        item: {
          ...parked,
          parked: null,
          notes: [{by: 'reed', text: 'Second record found'}],
        },
      })
    return reply({items: [rejected, parked]})
  })
  vi.stubGlobal('fetch', fetch)
  const view = mount('grampsjs-view-my-suggestions', {active: true})
  await vi.waitFor(() =>
    expect(view.shadowRoot.textContent).toContain(
      'The register refers to a different person.'
    )
  )
  const [rejectedRow, parkedRow] = view.shadowRoot.querySelectorAll('article')
  expect(rejectedRow.textContent).toContain('Rejected')
  expect(parkedRow.textContent).toContain('Waiting for a second record')
  expect(
    rejectedRow
      .querySelector('grampsjs-companion-actions')
      .shadowRoot.querySelector('[data-action]')
  ).toBeNull()
  const actions = parkedRow.querySelector('grampsjs-companion-actions')
  actions.shadowRoot.querySelector('[data-action=add_detail]').click()
  await actions.updateComplete
  actions.shadowRoot.querySelector('[name=text]').value = 'Second record found'
  actions.shadowRoot
    .querySelector('form')
    .dispatchEvent(new Event('submit', {cancelable: true}))
  await vi.waitFor(() =>
    expect(view.shadowRoot.textContent).toContain('Second record found')
  )
  expect(view.shadowRoot.textContent).not.toContain(
    'Waiting for a second record'
  )
  actions.shadowRoot.querySelector('[data-action=withdraw]').click()
  await vi.waitFor(() =>
    expect(view.shadowRoot.textContent).toContain('Withdrawn')
  )
  expect(
    fetch.mock.calls.map(([url, options]) => [
      url,
      options.method,
      options.body,
    ])
  ).toEqual([
    ['/companion/api/me/items', 'GET', undefined],
    ['/companion/api/me', 'GET', undefined],
    [
      '/companion/api/items/parked/detail',
      'POST',
      JSON.stringify({text: 'Second record found'}),
    ],
    ['/companion/api/items/parked/withdraw', 'POST', undefined],
  ])
})

test('shows the proposed parent and their impact in My suggestions', async () => {
  const proposal = item({
    kind: 'parent',
    field: 'parent',
    proposed: 'Hazel Fernwood',
    parent_role: 'mother',
    affects: [{name: 'Nora', birth_year: 1812}],
  })
  vi.stubGlobal(
    'fetch',
    vi.fn(() => reply({items: [proposal]}))
  )
  const view = mount('grampsjs-view-my-suggestions', {active: true})
  await vi.waitFor(() => {
    expect(view.renderRoot.querySelector('article h2')?.textContent).toContain(
      'Suggested mother: Hazel Fernwood'
    )
    expect(
      view.renderRoot.querySelector('.parent-impact')?.textContent.trim()
    ).toBe('This would also be the mother of: Nora (born 1812).')
  })
})

test('shows My suggestions in the signed-in menu for a member or an editor', async () => {
  const menu = mount('grampsjs-main-menu', {
    appState: {
      ...appState,
      frontendConfig: {},
      path: {page: 'my-suggestions'},
    },
  })
  await menu.updateComplete
  expect(
    menu.shadowRoot
      .querySelector('a[href="/my-suggestions"]')
      .getAttribute('aria-current')
  ).toBe('page')
  menu.appState = {...menu.appState, permissions: {canEdit: true}}
  await menu.updateComplete
  expect(
    menu.shadowRoot.querySelector('a[href="/my-suggestions"]')
  ).toBeTruthy()
})
