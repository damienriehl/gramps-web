import {afterEach, expect, it, vi} from 'vitest'

import english from '../../lang/en.json'
import {GrampsJs} from '../../src/GrampsJs.js'
import {guestBreaks} from '../../src/api.js'
import '../../src/components/GrampsjsFamilyLink.js'
import '../../src/views/GrampsjsViewReview.js'
import {appState, mount, reply} from './companionFixtures.js'

const reviewer = {
  ...appState,
  permissions: {canEdit: true, canViewPrivate: true},
}
const visitor = {
  user_id: '11111111-2222-3333-4444-555555555555',
  name: 'Aster Finch',
  email: 'aster@example.test',
  shared_by: 'Aunt Wren',
}
const flag = {
  id: 7,
  severity: 'serious',
  text: 'A visitor signed up with a throwaway email address.',
  advice: 'Look at the name.',
  since: '2026-12-24T12:00:00Z',
  visitor,
  actions: ['suspend', 'dismiss'],
}
const card = (overrides = {}) => ({
  state: 'open',
  paused_by: null,
  paused_at: null,
  expires_at: '2027-01-23T12:00:00Z',
  counts: {today: 4, waiting: 3, confirmed: 9, total: 13},
  flags: [],
  more_flags: 0,
  auto_pause: {enabled: true, hourly: 60, daily: 150},
  ...overrides,
})

afterEach(() => {
  document.body.replaceChildren()
  vi.unstubAllGlobals()
})

async function open(answers, properties = {}) {
  const fetch = vi.fn(() => {
    const next = answers.length > 1 ? answers.shift() : answers[0]
    return next.status ? reply(next.body, next.status) : reply(next)
  })
  vi.stubGlobal('fetch', fetch)
  const view = mount('grampsjs-family-link', {
    appState: reviewer,
    ...properties,
  })
  await view.updateComplete
  await vi.waitFor(() => expect(view._busy).toBe(false))
  await view.updateComplete
  return {view, fetch, root: view.renderRoot}
}

const sent = fetch =>
  fetch.mock.calls.map(([url, {method}]) => `${method} ${url}`)
const press = async (view, selector) => {
  view.renderRoot.querySelector(selector).click()
  await view.updateComplete
}

it('shows the totals and says when nothing looks unusual', async () => {
  const {root, fetch} = await open([card()])
  expect(root.querySelector('h2').textContent).toBe('The family link is open')
  expect(root.textContent).toContain('It works until January 23.')
  expect(
    [...root.querySelectorAll('dl div')].map(row =>
      row.textContent.replace(/\s+/g, ' ').trim()
    )
  ).toEqual(['Joined today 4', 'Waiting 3', 'Confirmed 9', 'Total 13'])
  expect(root.querySelector('#no-flags')).toBeTruthy()
  expect(sent(fetch)).toEqual(['GET /companion/api/link-watch'])
})

it('asks before it pauses, and then offers to resume', async () => {
  const {view, root, fetch} = await open([
    card(),
    card({state: 'paused', paused_by: 'operator'}),
  ])
  await press(view, '[data-action="pause"]')
  expect(fetch).toHaveBeenCalledTimes(1)
  expect(root.querySelector('.ask').textContent).toContain(
    'People who already have their sign-up email can still finish'
  )
  await press(view, '#cancel')
  expect(root.querySelector('.ask')).toBeNull()
  await press(view, '[data-action="pause"]')
  await press(view, '#confirm')
  await vi.waitFor(() =>
    expect(root.querySelector('[data-action="resume"]')).toBeTruthy()
  )
  expect(sent(fetch).at(-1)).toBe('POST /companion/api/link-watch/pause')
  expect(root.querySelector('h2').textContent).toContain('paused')
})

it('says why the link paused itself', async () => {
  const {root} = await open([card({state: 'paused', paused_by: 'volume'})])
  expect(root.textContent).toContain('so sign-up paused itself')
})

it('shows a new link once and copies it', async () => {
  const link = `https://family.example.test/join#${'A'.repeat(43)}`
  const {view, root} = await open([card(), card({link}), card()])
  const writeText = vi.fn(async () => {})
  vi.stubGlobal('navigator', {clipboard: {writeText}})
  await press(view, '[data-action="rotate"]')
  await press(view, '#confirm')
  await vi.waitFor(() =>
    expect(root.querySelector('#new-link')?.value).toBe(link)
  )
  await press(view, '#copy')
  await vi.waitFor(() => expect(root.textContent).toContain('Link copied'))
  expect(writeText).toHaveBeenCalledWith(link)
})

it('shows the current link again on request', async () => {
  const link = 'https://family.test/join#again'
  const {view, root, fetch} = await open([
    card({can_show: true}),
    card({can_show: true, link}),
  ])
  expect(root.querySelector('#new-link')).toBeNull()
  await press(view, '#show')
  await vi.waitFor(() =>
    expect(root.querySelector('#new-link')?.value).toBe(link)
  )
  expect(sent(fetch).at(-1)).toBe('POST /companion/api/link-watch/show')
  // a link that the server never kept cannot be shown
  const {root: older} = await open([card({can_show: false})])
  expect(older.querySelector('#show')).toBeNull()
})

it('suspends one visitor after a question and reloads the queue', async () => {
  const {view, root, fetch} = await open([card({flags: [flag]}), card()])
  const changed = vi.fn()
  view.addEventListener('family-link:queue-changed', changed)
  const text = root.querySelector('li').textContent
  expect(text).toContain('Aster Finch')
  expect(text).toContain('aster@example.test')
  expect(text).toContain('Aunt Wren')
  await press(view, '[data-action="suspend"]')
  await press(view, '#confirm')
  await vi.waitFor(() => expect(root.querySelector('li')).toBeNull())
  expect(sent(fetch).at(-1)).toBe(
    `POST /companion/api/link-watch/visitors/${visitor.user_id}/suspend`
  )
  expect(changed).toHaveBeenCalledOnce()
})

it('dismisses a flag, and offers no suspension without a visitor', async () => {
  const plain = {...flag, visitor: null, actions: ['dismiss']}
  const {view, root, fetch} = await open([
    card({flags: [plain], more_flags: 2}),
    card(),
  ])
  expect(root.querySelector('[data-action="suspend"]')).toBeNull()
  expect(root.textContent).toContain('2 more to look at.')
  await press(view, '[data-action="dismiss"]')
  await vi.waitFor(() => expect(root.querySelector('#no-flags')).toBeTruthy())
  expect(sent(fetch).at(-1)).toBe(
    'POST /companion/api/link-watch/flags/7/dismiss'
  )
})

it('reports a changed state and offers a refresh', async () => {
  const {view, root} = await open([
    card(),
    {status: 409, body: {error: 'conflict'}},
    card({state: 'closed', expires_at: null}),
  ])
  await press(view, '[data-action="pause"]')
  await press(view, '#confirm')
  await vi.waitFor(() =>
    expect(root.querySelector('#link-error').textContent).toContain(
      'This changed in the meantime.'
    )
  )
  await press(view, '#refresh')
  await vi.waitFor(() =>
    expect(root.querySelector('h2').textContent).toContain('closed')
  )
  expect(root.querySelector('[data-action="pause"]')).toBeNull()
})

it('stays hidden from others and with an older companion', async () => {
  const guest = await open([card()], {appState})
  expect(guest.fetch).not.toHaveBeenCalled()
  expect(guest.root.querySelector('section')).toBeNull()
  document.body.replaceChildren()
  const old = await open([{status: 404, body: {error: 'not_found'}}])
  expect(old.root.querySelector('section')).toBeNull()
})

it('puts the family link and Who joined after the review queue', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(url =>
      reply(
        url.endsWith('/link-watch')
          ? card()
          : {items: [], counts: null, role: 3}
      )
    )
  )
  const view = mount('grampsjs-view-review', {active: true, appState: reviewer})
  await view.updateComplete
  const link = view.renderRoot.querySelector('grampsjs-family-link')
  await vi.waitFor(() =>
    expect(link.renderRoot.querySelector('h2')).toBeTruthy()
  )
  const joined = link.nextElementSibling
  expect(joined.localName).toBe('grampsjs-who-joined')
  expect(link.previousElementSibling.classList.contains('review')).toBe(true)
})

it('has every sentence in the language file', async () => {
  for (const text of [
    'The family link is open',
    'Pause the link',
    'Resume the link',
    'Make a new link',
    'Suspend this visitor',
    'Looks fine',
    'Joined today',
    'Waiting',
    'Confirmed',
  ])
    expect(english).toHaveProperty([text])
})

it('asks a visitor for a break without calling it an error', () => {
  const app = {
    _: text => text,
    _showMessage: vi.fn(),
    appState: {addNotification: vi.fn()},
  }
  for (const message of guestBreaks) {
    expect(english).toHaveProperty([message])
    GrampsJs.prototype._handleError.call(app, {detail: {message}})
    expect(app._showMessage.mock.lastCall[0]).toBe(message)
    GrampsJs.prototype._showError.call(app, message)
    expect(app._showMessage.mock.lastCall[0]).toBe(message)
  }
  GrampsJs.prototype._showError.call(app, 'Broken')
  expect(app._showMessage.mock.lastCall[0]).toBe('Error: Broken')
})
