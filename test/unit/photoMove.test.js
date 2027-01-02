import {afterEach, expect, test, vi} from 'vitest'
import '../../src/views/GrampsjsViewReview.js'
import {appState, mount, reply} from './companionFixtures.js'
import english from '../../lang/en.json'

const tag = {
  link_id: 9,
  revision: 3,
  handle: 'P1',
  name: 'Missing person',
  state: 'shown',
  actions: ['close', 'move'],
}
const photo = {id: 2, handle: 'M1', people: [tag], actions: []}
const item = {id: 'photo-9', type: 'photo', photo}
const recipient = {
  handle: 'P2',
  name: 'Zella Brindlefern',
  born: '1912-04-03',
  died: '1994-07-06',
  dead: true,
  also: [],
  parents: [],
  partners: [],
}
const movedTag = {
  ...tag,
  handle: recipient.handle,
  name: recipient.name,
  revision: tag.revision + 1,
  actions: [],
}
const admin = {
  ...appState,
  permissions: {...appState.permissions, canEdit: true, canManageUsers: true},
}
const movePath = '/companion/api/photos/2/people/P1/move'

afterEach(() => {
  document.body.replaceChildren()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  localStorage.clear()
})

function mountCard(properties = {}) {
  return mount('grampsjs-photo-actions', {appState: admin, item, ...properties})
}

async function choosePerson(card) {
  const root = card.renderRoot
  await vi.waitFor(() =>
    expect(root.querySelector('[data-action=move]')).toBeTruthy()
  )
  root.querySelector('[data-action=move]').click()
  await card.updateComplete
  return pickRecipient(card)
}

async function pickRecipient(card) {
  const root = card.renderRoot
  const picker = root.querySelector('grampsjs-person-picker')
  await vi.waitFor(() => expect(root.querySelector('dialog')?.open).toBe(true))
  await vi.waitFor(() =>
    expect(picker.renderRoot.querySelector('#find')).toBeTruthy()
  )
  const input = picker.renderRoot.querySelector('#find')
  input.value = 'Brindlefern'
  input.dispatchEvent(new Event('input'))
  input.dispatchEvent(new KeyboardEvent('keydown', {key: 'Enter'}))
  await vi.waitFor(() =>
    expect(picker.renderRoot.querySelector('.card')).toBeTruthy()
  )
  picker.renderRoot.querySelector('.card').click()
  await card.updateComplete
  expect(root.querySelector('dialog').textContent).toContain(
    'Zella Brindlefern'
  )
  expect(root.querySelector('dialog').textContent).toContain('1912–1994')
  return root.querySelector('[data-confirm=move]')
}

function stubMove(move, other = () => reply({role: 4})) {
  vi.stubGlobal('fetch', (url, init) => {
    if (url === '/companion/api/me/identity/people') {
      const {find} = JSON.parse(init.body)
      return reply({people: find === 'Brindlefern' ? [recipient] : []})
    }
    return url === movePath ? move(url, init) : other(url, init)
  })
}

test.each([
  [
    'an editor',
    {
      appState: {
        ...admin,
        permissions: {...admin.permissions, canManageUsers: false},
      },
    },
  ],
  [
    'an older companion',
    {
      item: {
        ...item,
        photo: {...photo, people: [{...tag, actions: ['close']}]},
      },
    },
  ],
  ['a person page', {item: null, suggestion: photo, person: tag.handle}],
])('keeps Move hidden for %s', async (_label, properties) => {
  const card = mountCard(properties)
  await card.updateComplete
  expect(card.renderRoot.querySelector('[data-action=move]')).toBeNull()
})

test('asks once, then retries a lost reply with the same version and key', async () => {
  const move = vi
    .fn()
    .mockRejectedValueOnce(new TypeError('Lost reply'))
    .mockImplementationOnce(() => reply({...photo, people: [movedTag]}))
  stubMove(move)
  const card = mountCard()
  const answered = vi.fn()
  card.addEventListener('photo:answered', answered)
  const confirm = await choosePerson(card)
  expect(move).not.toHaveBeenCalled()
  confirm.click()
  confirm.click()
  await vi.waitFor(() =>
    expect(
      card.renderRoot.querySelector('dialog [role=alert]')?.textContent
    ).toContain('Try again')
  )
  expect(move).toHaveBeenCalledOnce()
  expect(answered).not.toHaveBeenCalled()
  const [url, init] = move.mock.calls[0]
  expect(url).toBe(movePath)
  expect(init.method).toBe('POST')
  expect(JSON.parse(init.body)).toEqual({link_id: 9, revision: 3, person: 'P2'})
  expect(init.headers['Idempotency-Key']).toEqual(expect.any(String))
  card.renderRoot.querySelector('[data-confirm=move]').click()
  await vi.waitFor(() => expect(answered).toHaveBeenCalledOnce())
  expect(move.mock.calls[1][0]).toBe(url)
  expect(move.mock.calls[1][1].body).toBe(init.body)
  expect(move.mock.calls[1][1].headers['Idempotency-Key']).toBe(
    init.headers['Idempotency-Key']
  )
  expect(card.renderRoot.querySelector('dialog').open).toBe(false)
})

test('explains the review limit when moving a tag is refused', async () => {
  const move = vi.fn(() => reply({error: 'review_limit'}, 429))
  stubMove(move)
  const card = mountCard()
  const confirm = await choosePerson(card)
  confirm.click()
  await vi.waitFor(() =>
    expect(
      card.renderRoot.querySelector('#photo-action-error')?.textContent.trim()
    ).toBe(
      "Some of your photos are waiting for an admin. You can add more after they've been looked at."
    )
  )
  expect(move).toHaveBeenCalledOnce()
})

test('a closed destination clears the choice and request key in the open picker', async () => {
  const message =
    "This relative's tag for that person was closed earlier. Choose a different person."
  const move = vi.fn(() =>
    reply({error: 'tag_closed', message: 'Server refusal text.'}, 409)
  )
  stubMove(move)
  const card = mountCard()
  const root = card.renderRoot
  const changed = vi.fn()
  card.addEventListener('photo:changed', changed)
  const confirm = await choosePerson(card)
  confirm.click()
  await vi.waitFor(() =>
    expect(root.querySelector('[role=alert]')?.textContent.trim()).toBe(message)
  )
  const dialog = root.querySelector('dialog')
  expect(dialog.open).toBe(true)
  expect(dialog.querySelector('grampsjs-person-picker')).toBeTruthy()
  expect(dialog.querySelector('[data-confirm=move]')).toBeNull()
  expect(changed).not.toHaveBeenCalled()
  expect(english[message]).toBe(message)

  // Selecting the same person again lets us check that the refused key expired.
  const retry = await pickRecipient(card)
  expect(dialog.querySelector('[role=alert]')).toBeNull()
  retry.click()
  await vi.waitFor(() => expect(move).toHaveBeenCalledTimes(2))
  const [, first] = move.mock.calls[0]
  const [, second] = move.mock.calls[1]
  expect(second.body).toBe(first.body)
  expect(second.headers['Idempotency-Key']).not.toBe(
    first.headers['Idempotency-Key']
  )
})

test.each([
  [
    'a different destination',
    [{...movedTag, handle: 'P3', name: 'Veya Mossglint'}],
  ],
  ['a tag absent from the response', []],
])(
  'does not announce a move when a retry returns %s',
  async (_label, people) => {
    const move = vi
      .fn()
      .mockRejectedValueOnce(new TypeError('Lost reply'))
      .mockImplementationOnce(() => reply({...photo, people}))
    stubMove(move)
    const card = mountCard()
    const answered = vi.fn()
    const changed = vi.fn()
    card.addEventListener('photo:answered', answered)
    card.addEventListener('photo:changed', changed)
    const confirm = await choosePerson(card)
    confirm.click()
    await vi.waitFor(() => expect(confirm.textContent).toContain('Try again'))
    confirm.click()
    await vi.waitFor(() =>
      expect(card.renderRoot.querySelector('dialog').open).toBe(false)
    )
    expect(answered).not.toHaveBeenCalled()
    expect(changed).toHaveBeenCalledOnce()
  }
)

test('recognizes the moved link when a retry returns it after a later unlink', async () => {
  const move = vi
    .fn()
    .mockRejectedValueOnce(new TypeError('Lost reply'))
    .mockImplementationOnce(() =>
      reply({...photo, people: [{...movedTag, state: 'closed'}]})
    )
  stubMove(move)
  const card = mountCard()
  const answered = vi.fn()
  card.addEventListener('photo:answered', answered)
  const confirm = await choosePerson(card)
  confirm.click()
  await vi.waitFor(() => expect(confirm.textContent).toContain('Try again'))
  confirm.click()
  await vi.waitFor(() => expect(answered).toHaveBeenCalledOnce())
  expect(answered.mock.calls[0][0].detail.message).toBe('Photo tag moved.')
})

test.each([true, false])(
  'a move conflict reloads Review even when the tag disappears (%s)',
  async remains => {
    const fresh = {
      ...item,
      photo: {
        ...photo,
        people: [
          {...tag, revision: 4, actions: ['close'], name: 'Neri Brindlefern'},
        ],
      },
    }
    const queue = vi
      .fn()
      .mockImplementationOnce(() => reply({items: [item]}))
      .mockImplementationOnce(() => reply({items: remains ? [fresh] : []}))
    const move = vi.fn(() =>
      reply(
        {error: 'conflict', message: 'This photo changed. Reload the page.'},
        409
      )
    )
    stubMove(move, url =>
      url.includes('/queue?') ? queue() : reply({role: 4})
    )
    const view = mount('grampsjs-view-review', {appState: admin, active: true})
    const root = view.renderRoot
    await vi.waitFor(() =>
      expect(root.querySelector('.queue-row')).toBeTruthy()
    )
    root.querySelector('.queue-row').click()
    await vi.waitFor(() =>
      expect(root.querySelector('grampsjs-photo-actions')).toBeTruthy()
    )
    const card = root.querySelector('grampsjs-photo-actions')
    const confirm = await choosePerson(card)
    confirm.click()
    await vi.waitFor(() => expect(queue).toHaveBeenCalledTimes(2))
    if (remains) {
      await vi.waitFor(() =>
        expect(root.querySelector('.selection h2').textContent).toContain(
          'Neri Brindlefern'
        )
      )
      expect(
        card.renderRoot.querySelector('[role=alert]')?.textContent
      ).toContain('The photo or its tags changed.')
    } else {
      await vi.waitFor(() =>
        expect(root.querySelector('#result')?.textContent).toContain(
          'This photo tag is no longer in Review.'
        )
      )
      expect(root.querySelector('grampsjs-photo-actions')).toBeNull()
    }
    expect(card.renderRoot.querySelector('[data-action=move]')).toBeNull()
    expect(move).toHaveBeenCalledOnce()
  }
)

test('a refused move closes the confirmation and explains the refusal', async () => {
  const move = vi.fn(() => reply({error: 'forbidden'}, 403))
  stubMove(move)
  const card = mountCard()
  const confirm = await choosePerson(card)
  confirm.click()
  await vi.waitFor(() =>
    expect(
      card.renderRoot.querySelector('[role=alert]')?.textContent
    ).toContain('You do not have permission to move this photo tag.')
  )
  expect(card.renderRoot.querySelector('dialog').open).toBe(false)
  expect(move).toHaveBeenCalledOnce()
})

test('an unproved take-back leaves the photo alone and explains why', async () => {
  vi.stubGlobal('fetch', (url, init) =>
    init.method === 'POST'
      ? reply({error: 'duplicate_ref'}, 409)
      : reply({photo, actions: ['take_back'], down: null})
  )
  const card = mount('grampsjs-photo-actions', {handle: 'M1'})
  const root = card.renderRoot
  const answered = vi.fn()
  card.addEventListener('photo:answered', answered)
  await vi.waitFor(() =>
    expect(root.querySelector('[data-action=take_back]')).toBeTruthy()
  )
  root.querySelector('[data-action=take_back]').click()
  await card.updateComplete
  root.querySelector('[data-confirm]').click()
  await vi.waitFor(() =>
    expect(root.querySelector('[role=alert]')?.textContent).toContain(
      'We left the photo in place because we could not tell which link belongs to you.'
    )
  )
  expect(answered).not.toHaveBeenCalled()
})
