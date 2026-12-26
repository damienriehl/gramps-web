import {afterEach, expect, it, vi} from 'vitest'
import '../../src/components/GrampsjsPerson.js'
import {appState, mount, reply} from './companionFixtures.js'

const admin = {
  ...appState,
  permissions: {canEdit: true, canViewPrivate: true},
}
const contact = (overrides = {}) => ({
  id: 4,
  version: 2,
  kind: 'email',
  value: 'wren@example.test',
  removed: false,
  earlier: null,
  ...overrides,
})

afterEach(() => {
  document.body.replaceChildren()
  vi.unstubAllGlobals()
})

async function open(answers, properties = {}) {
  const fetch = vi.fn(() => {
    const next = answers.shift()
    return Array.isArray(next)
      ? reply({contacts: next})
      : reply(next.body ?? {}, next.status)
  })
  vi.stubGlobal('fetch', fetch)
  const view = mount('grampsjs-contacts', {
    appState: admin,
    handle: 'h/1',
    ...properties,
  })
  await view.updateComplete
  const settle = async () => {
    await vi.waitFor(() => expect(view._busy).toBe(false))
    await view.updateComplete
  }
  const press = async selector => {
    view.renderRoot.querySelector(selector).click()
    await view.updateComplete
    await settle()
  }
  const save = async value => {
    view.renderRoot.querySelector('input').value = value
    view.renderRoot
      .querySelector('form')
      .dispatchEvent(new Event('submit', {cancelable: true}))
    await settle()
  }
  return {view, fetch, press, save, root: view.renderRoot}
}

const sent = fetch =>
  fetch.mock.calls.map(([url, {method, body}]) => [
    `${method} ${url.replace('/companion/api', '')}`,
    body && JSON.parse(body),
  ])

it('is on the person page of an admin and nowhere for a Member', async () => {
  const page = async (state, properties = {}) => {
    const person = mount('grampsjs-person', {
      appState: {
        ...state,
        dbInfo: {},
        frontendConfig: {},
        apiGet: async () => ({data: []}),
      },
      companionEnabled: true,
      data: {
        handle: 'h',
        gramps_id: 'I1',
        profile: {},
        extended: {},
        backlinks: {},
      },
      ...properties,
    })
    await person.updateComplete
    return person.renderRoot
  }
  const fetch = vi.fn(() => reply({}))
  vi.stubGlobal('fetch', fetch)
  expect((await page(admin)).querySelector('grampsjs-contacts')).not.toBeNull()
  const member = await page(appState)
  expect(member.querySelector('grampsjs-contacts')).toBeNull()
  expect(member.innerHTML).not.toMatch(/contact/i)
  expect(
    (await page(admin, {edit: true})).querySelector('grampsjs-contacts')
  ).toBeNull()
})

it('shows and asks nothing without the permission, even if it is mounted', async () => {
  const {root, fetch} = await open([], {appState})
  expect(root.textContent.trim()).toBe('')
  expect(fetch).not.toHaveBeenCalled()
})

it('loads only when an admin opens it, and forgets when it closes', async () => {
  const {view, fetch, press, root} = await open([
    [contact({value: '<b>wren@example.test'})],
    [],
  ])
  expect(fetch).not.toHaveBeenCalled()
  await press('.toggle')
  expect(sent(fetch)).toEqual([['GET /people/h%2F1/contacts', undefined]])
  expect(root.querySelector('b')).toBeNull()
  expect(root.querySelector('.value').textContent).toBe('<b>wren@example.test')
  await press('.toggle')
  expect(view._contacts).toBeNull()
  expect(root.textContent).not.toContain('wren')
  await press('.toggle')
  view.handle = 'h2'
  await view.updateComplete
  expect(root.querySelector('.panel')).toBeNull()
})

it('adds, corrects, removes and undoes', async () => {
  const {fetch, press, save, root} = await open([
    [],
    [contact({id: 9, version: 1, kind: 'phone', value: '555-010-4477'})],
    [
      contact({
        id: 9,
        kind: 'email',
        earlier: '555-010-4477',
      }),
    ],
    [
      contact({
        id: 9,
        version: 3,
        removed: true,
        erased_at: '2027-01-26T18:00:00+00:00',
      }),
    ],
    [contact({id: 9, version: 4})],
  ])
  await press('.toggle')
  await press('#add')
  await save(' 555-010-4477 ')
  expect(root.querySelector('.value').getAttribute('href')).toBe(
    'tel:5550104477'
  )
  await press('[data-action=edit]')
  await save('wren@example.test')
  expect(root.textContent).toContain('Before: 555-010-4477')
  expect(root.querySelector('.value').getAttribute('href')).toBe(
    'mailto:wren@example.test'
  )
  await press('[data-action=remove]')
  expect(root.querySelector('a.value')).toBeNull()
  expect(root.textContent).toContain('We erase it on January 26.')
  await press('[data-action=undo]')
  expect(root.querySelector('a.value')).not.toBeNull()
  expect(sent(fetch).slice(1)).toEqual([
    ['POST /people/h%2F1/contacts', {kind: 'phone', value: '555-010-4477'}],
    [
      'POST /contacts/9/edit',
      {version: 1, kind: 'email', value: 'wren@example.test'},
    ],
    ['POST /contacts/9/remove', {version: 2}],
    ['POST /contacts/9/undo', {version: 3}],
  ])
})

it('keeps a half-typed contact when another one is removed', async () => {
  const {view, press, root} = await open([
    [contact()],
    [contact({version: 3, removed: true})],
    [contact({version: 4})],
    {status: 409, body: {error: 'conflict'}},
    [contact({version: 5})],
  ])
  await press('.toggle')
  await press('#add')
  root.querySelector('input').value = '555-010-44'
  await press('[data-action=remove]')
  expect(root.querySelector('.removed')).not.toBeNull()
  await press('[data-action=undo]')
  await press('[data-action=remove]')
  await press('#refresh')
  expect(view._editing).toBe('new')
  expect(root.querySelector('input').value).toBe('555-010-44')
})

it('says when it erases what a contact said before', async () => {
  const {press, root} = await open([
    [
      contact({
        earlier: 'old@example.test',
        earlier_erased_at: '2027-01-26T18:00:00+00:00',
      }),
    ],
  ])
  await press('.toggle')
  expect(root.textContent.replace(/\s+/g, ' ')).toContain(
    'Before: old@example.testWe erase it on January 26.'
  )
})

it('copies one contact', async () => {
  const writeText = vi.fn(async () => {})
  vi.stubGlobal('navigator', {clipboard: {writeText}})
  const {press, root} = await open([[contact()]])
  await press('.toggle')
  await press('[data-action=copy]')
  await vi.waitFor(() =>
    expect(root.querySelector('#contact-said').textContent).toContain('Copied')
  )
  expect(writeText).toHaveBeenCalledWith('wren@example.test')
})

it.each([
  [{status: 422}, 'Type an email address or a phone number.', false],
  [
    {status: 409, body: {error: 'contact_exists'}},
    'This person has this contact already.',
    false,
  ],
  [
    {status: 409, body: {error: 'conflict'}},
    'This changed in the meantime. Refresh and look again.',
    true,
  ],
])('keeps what was typed after a refusal', async (answer, message, stale) => {
  const {press, save, root} = await open([[], answer])
  await press('.toggle')
  await press('#add')
  await save('nonsense')
  expect(root.querySelector('[role=alert]').textContent.trim()).toBe(message)
  expect(root.querySelector('input').value).toBe('nonsense')
  expect(Boolean(root.querySelector('#refresh'))).toBe(stale)
})
