import {readFileSync} from 'node:fs'
import {afterEach, expect, it, vi} from 'vitest'

import english from '../../lang/en.json'
import '../../src/components/GrampsjsWhoJoined.js'
import {appState, mount, reply} from './companionFixtures.js'

const reviewer = {
  ...appState,
  permissions: {canEdit: true, canViewPrivate: true},
}
const person = (overrides = {}) => ({
  id: 'j7',
  at: '2026-12-26T17:00:00Z',
  access: true,
  name: 'Aster Finch',
  how: 'auto',
  person: {handle: 'P-1', name: 'Aster Finch', years: '*1950'},
  verdict: null,
  reason: null,
  held_for: [],
  by: null,
  history: [],
  actions: ['remove'],
  ...overrides,
})
const removal = {
  verdict: 'remove',
  by: 'claude',
  at: '2026-12-26T18:00:00Z',
  reason: 'Sells links <img src=x>',
}

afterEach(() => {
  document.body.replaceChildren()
  vi.unstubAllGlobals()
})

async function open(...answers) {
  const fetch = vi.fn(() => {
    const next = answers.length > 1 ? answers.shift() : answers[0]
    return next.status ? reply({}, next.status) : reply({people: next})
  })
  vi.stubGlobal('fetch', fetch)
  const view = mount('grampsjs-who-joined', {appState: reviewer})
  await view.updateComplete
  expect(fetch).not.toHaveBeenCalled()
  view.renderRoot.querySelector('details').open = true
  await vi.waitFor(() => expect(fetch).toHaveBeenCalled())
  await vi.waitFor(() => expect(view._busy).toBe(''))
  await view.updateComplete
  return {view, fetch, root: view.renderRoot}
}
const sent = fetch =>
  fetch.mock.calls.map(([url, {method}]) => `${method} ${url}`)
const text = root => root.textContent.replace(/\s+/g, ' ')

it('undoes a removal by the reviewer with one tap and keeps its reason', async () => {
  const removed = person({
    access: false,
    verdict: 'remove',
    history: [removal],
    actions: ['undo'],
  })
  const back = person({
    history: [removal, {verdict: 'undo', by: 'Aunt Wren', at: removal.at}],
  })
  const {view, root, fetch} = await open([removed], [back])
  expect(text(root)).toContain('No access')
  expect(text(root)).toContain('Removed by Claude')
  expect(text(root)).toContain('Sells links <img src=x>')
  expect(root.querySelector('img')).toBeNull()
  const button = root.querySelector('[data-action]')
  expect(button.textContent.trim()).toBe('Undo')
  button.click()
  await vi.waitFor(() =>
    expect(text(root)).toContain('Aster Finch can open the tree.')
  )
  expect(sent(fetch)).toEqual([
    'GET /companion/api/joins',
    'POST /companion/api/joins/j7/undo',
  ])
  await view.updateComplete
  expect(text(root)).toContain('Removed by Claude')
  expect(text(root)).toContain('Brought back by Aunt Wren')
  expect(root.querySelector('[data-action]').dataset.action).toBe('remove')
})

it('says how people came, whom they chose and why somebody waits', async () => {
  const {root} = await open([
    person(),
    person({
      id: 'j8',
      name: 'Rowan',
      access: false,
      how: 'held',
      person: null,
      held_for: ['no_real_name', 'a_later_reason'],
      actions: ['admit'],
    }),
  ])
  expect(text(root)).toContain('In the tree: Aster Finch, *1950')
  expect(text(root)).toContain('They typed no full name.')
  expect(
    root.querySelector('[data-join="j8"] [data-action]').textContent.trim()
  ).toBe('Let in')
})

it('shows twenty people first, and nothing from an older companion', async () => {
  const many = Array.from({length: 25}, (_, index) => person({id: `j${index}`}))
  const {view, root} = await open(many)
  expect(root.querySelectorAll('li')).toHaveLength(20)
  root.querySelector('#all').click()
  await view.updateComplete
  expect(root.querySelectorAll('li')).toHaveLength(25)
  document.body.replaceChildren()
  const older = await open({status: 404})
  expect(older.root.querySelector('section')).toBeNull()
})

it('keeps the list and says so when an answer fails', async () => {
  const {view, root} = await open([person()], {status: 503})
  root.querySelector('[data-action]').click()
  await vi.waitFor(() =>
    expect(root.querySelector('#joins-error')).toBeTruthy()
  )
  await view.updateComplete
  expect(root.querySelectorAll('li')).toHaveLength(1)
})

it('has a string for every line', () => {
  const source = readFileSync('src/components/GrampsjsWhoJoined.js', 'utf8')
  const lines = [...source.matchAll(/^ {2}\w+: (['"])(.+)\1,$/gm)]
  expect(lines.length).toBeGreaterThan(15)
  for (const [, , line] of lines) expect(english).toHaveProperty([line])
})

it('lets nobody out again with the second tap of a pair', async () => {
  const held = person({access: false, how: 'held', actions: ['admit']})
  const {view, root, fetch} = await open([held], [person()])
  const button = () => root.querySelector('[data-action]')
  vi.useFakeTimers()
  try {
    button().click()
    await view.updateComplete
    expect(button().disabled).toBe(true)
    button().click()
    await vi.advanceTimersByTimeAsync(0)
    await view.updateComplete
    expect(text(root)).toContain('Aster Finch can open the tree.')
    expect(button().dataset.action).toBe('remove')
    expect(button().disabled).toBe(true)
    // also a tap that gets past the disabled button
    view._act(view._people[0], 'remove')
    await vi.advanceTimersByTimeAsync(1000)
    expect(sent(fetch)).toEqual([
      'GET /companion/api/joins',
      'POST /companion/api/joins/j7/admit',
    ])
    await vi.advanceTimersByTimeAsync(500)
    await view.updateComplete
    expect(button().disabled).toBe(false)
    button().click()
    await vi.advanceTimersByTimeAsync(0)
    expect(sent(fetch).at(-1)).toBe('POST /companion/api/joins/j7/remove')
  } finally {
    vi.useRealTimers()
  }
})
