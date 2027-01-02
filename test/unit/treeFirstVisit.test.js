import {afterEach, expect, test, vi} from 'vitest'
import '../../src/views/GrampsjsViewTree.js'
import {appState, mount} from './companionFixtures.js'

const defaultPerson = {
  handle: 'aster-person',
  gramps_id: 'I1',
  profile: {name_given: 'Aster', name_surname: 'Finch'},
}

afterEach(() => {
  document.body.replaceChildren()
  vi.unstubAllGlobals()
})

function openUnlinkedTree(defaultHandle) {
  const state = {
    ...appState,
    path: {page: 'tree', pageId: 'ancestor', pageId2: ''},
    dbInfo: {object_counts: {people: 2}, default_person: defaultHandle},
    apiGet: vi.fn(async () => ({data: defaultPerson})),
    updateSettings: vi.fn(),
  }
  return mount('grampsjs-view-tree', {active: true, appState: state})
}

test('offers person search without a default and starts the chart at the selected person', async () => {
  const view = openUnlinkedTree()
  const navigate = vi.fn()
  view.addEventListener('nav', navigate)
  await view.updateComplete
  const root = view.renderRoot
  expect(root.textContent).toContain('Choose someone to start from')
  expect(root.querySelector('#start-from-default')).toBeNull()
  const search = root.querySelector('grampsjs-form-select-object')
  expect(search.hasAttribute('hidebutton')).toBe(false)
  search.dispatchEvent(
    new CustomEvent('select-object:changed', {
      detail: {objects: [{object: {...defaultPerson, gramps_id: 'I2'}}]},
      cancelable: true,
    })
  )
  expect(navigate.mock.lastCall[0].detail.path).toBe('tree/ancestor/I2')
  expect(view.appState.updateSettings).not.toHaveBeenCalled()
})

test('offers the named default and starts its chart when selected', async () => {
  const view = openUnlinkedTree(defaultPerson.handle)
  const navigate = vi.fn()
  view.addEventListener('nav', navigate)
  const button = () => view.renderRoot.querySelector('#start-from-default')
  await vi.waitFor(() =>
    expect(button()?.textContent.trim()).toBe('Start from Aster Finch')
  )
  expect(view.appState.apiGet).toHaveBeenCalledExactlyOnceWith(
    '/api/people/aster-person?profile=self',
    {background: true, signal: expect.any(AbortSignal)}
  )
  button().click()
  expect(navigate.mock.lastCall[0].detail.path).toBe('tree/ancestor/I1')
  expect(view.appState.updateSettings).not.toHaveBeenCalled()
})

test('loads one companion list for the rendered chart and aborts it when leaving', async () => {
  const charts = []
  const fetch = vi.fn(() => {
    charts.push(view.renderRoot.querySelector('grampsjs-tree-chart'))
    return new Promise(() => {})
  })
  vi.stubGlobal('fetch', fetch)
  const view = openUnlinkedTree()
  view.appState = {
    ...view.appState,
    path: {page: 'tree', pageId: 'ancestor', pageId2: 'I1'},
    apiGet: vi.fn(async () => ({data: [defaultPerson]})),
  }
  await vi.waitFor(() => {
    expect(fetch).toHaveBeenCalledOnce()
  })
  expect(charts[0]).toBeTruthy()
  const [[url, {signal}]] = fetch.mock.calls
  expect(url).toBe('/companion/api/people/aster-person/items')
  view.appState = {...view.appState}
  await view.updateComplete
  expect(fetch).toHaveBeenCalledOnce()
  view.active = false
  await view.updateComplete
  expect(signal.aborted).toBe(true)
})

test('keeps the selected-person companion list when the first link arrives', async () => {
  const items = Promise.withResolvers()
  const fetch = vi.fn(() => items.promise)
  vi.stubGlobal('fetch', fetch)
  const apiGet = vi.fn(async () => ({data: [defaultPerson]}))
  const view = mount('grampsjs-view-tree', {
    active: true,
    appState: {
      ...appState,
      path: {page: 'tree', pageId: 'hourglass', pageId2: 'I1'},
      apiGet,
    },
  })
  await vi.waitFor(() => expect(fetch).toHaveBeenCalledOnce())
  const [[url, {signal}]] = fetch.mock.calls
  expect(url).toBe('/companion/api/people/aster-person/items')
  view.appState = {...view.appState, linkedPerson: {handle: 'aster-person'}}
  await view.updateComplete
  items.resolve(Response.json({items: []}))
  await vi.waitFor(() => expect(view._companionItems.retryDisabled).toBe(false))
  expect(apiGet).toHaveBeenCalledOnce()
  expect(fetch).toHaveBeenCalledOnce()
  expect(signal.aborted).toBe(false)
})
