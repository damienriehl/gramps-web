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
    ).toEqual(['Relatives (1)', 'Candidates (2)', 'Parked (3)', 'Finished (4)'])
  })
  for (const name of Object.keys(counts)) {
    root.querySelector(`[data-view="${name}"]`).click()
    await vi.waitFor(() =>
      expect(root.querySelector('.queue-row').textContent).toContain(name)
    )
  }
  expect(root.querySelector('.queue-row').textContent).toContain('1 of 2')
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
    expect(heading.textContent.trim()).toBe(last.person.name)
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
