import {afterEach, expect, test, vi} from 'vitest'
import '../../src/components/GrampsjsAddPhotos.js'
import {uploadPhoto} from '../../src/companionApi.js'
import {mainPictureIndex} from '../../src/pictures.js'
import {mount, reply} from './companionFixtures.js'

const options = {
  enabled: true,
  can_add: true,
  own_page: true,
  can_choose_main: true,
  has_main_picture: true,
}
const photo = {
  id: 7,
  handle: 'M1',
  state: 'shown',
  actions: ['edit', 'add_person'],
  camera_date: '1982-06-02',
  people: [
    {handle: 'P1', name: 'Ada Finch', state: 'shown', actions: ['make_main']},
  ],
}
const files = ['one.jpg', 'two.heic', 'three.png'].map(
  name => new File(['image'], name)
)
const open = async (handler, rights = options) => {
  const fetch = vi.fn((url, init) =>
    url.includes('/options?')
      ? reply(rights)
      : url.includes('state=suggested')
      ? reply({photos: []})
      : handler(url, init)
  )
  vi.stubGlobal('fetch', fetch)
  const sheet = mount('grampsjs-add-photos', {person: 'P1'})
  const root = sheet.renderRoot
  await vi.waitFor(() => expect(root.querySelector('#add')).toBeTruthy())
  root.querySelector('#add').click()
  await sheet.updateComplete
  return {root, sheet, fetch}
}
afterEach(() => {
  document.body.replaceChildren()
  vi.unstubAllGlobals()
})

test('sends the raw file with the same UUID after a token refresh and a resend request', async () => {
  const fetch = vi
    .fn()
    .mockImplementationOnce(() => reply({}, 401))
    .mockImplementationOnce(() => reply({state: 'processing'}, 202))
    .mockImplementationOnce(() => reply({code: 'send_again'}, 410))
    .mockImplementationOnce(() => reply(photo, 200))
  vi.stubGlobal('fetch', fetch)
  const auth = {
    getValidAccessToken: vi
      .fn()
      .mockResolvedValueOnce('first')
      .mockResolvedValue('next'),
  }
  const uploadId = crypto.randomUUID()
  expect(await uploadPhoto(auth, 'P1', files[0], uploadId)).toEqual(photo)
  const path =
    '/companion/api/photos?person=P1&upload_id=' + uploadId + '&main=0'
  expect(fetch.mock.calls.map(([url]) => url)).toEqual([
    path,
    path,
    '/companion/api/photos/uploads/' + uploadId,
    path,
  ])
  for (const [, init] of fetch.mock.calls.filter(
    ([, init]) => init.method === 'POST'
  )) {
    expect(init.body).toBe(files[0])
    expect(init.headers['Content-Type']).toBe('application/octet-stream')
    expect(init.headers['Idempotency-Key']).toBeUndefined()
  }
  expect(fetch.mock.calls[1][1].headers.Authorization).toBe('Bearer next')
})

test('sends in order, announces each result once, retries only the failure and accepts the camera date', async () => {
  let finish
  const first = new Promise(resolve => {
    finish = resolve
  })
  const send = vi
    .fn()
    .mockReturnValueOnce(first)
    .mockImplementationOnce(() => reply({code: 'cleaner_unavailable'}, 503))
    .mockImplementationOnce(() =>
      reply(
        {
          ...photo,
          id: 8,
          state: 'suggested',
          people: [{handle: 'P1', state: 'suggested'}],
        },
        201
      )
    )
    .mockImplementation(() => reply(photo))
  const {root, sheet} = await open(send)
  expect(root.querySelector('#add').textContent).toContain('Add my picture')
  expect(root.querySelector('input[multiple]').accept).toContain('.heic,.heif')
  expect(root.querySelector('input[capture]').multiple).toBe(false)
  const input = root.querySelector('input[multiple]')
  Object.defineProperty(input, 'files', {value: files})
  input.dispatchEvent(new Event('change'))
  await vi.waitFor(() => expect(send).toHaveBeenCalledOnce())
  expect(root.querySelector('progress')).toBeTruthy()
  const leaving = new Event('beforeunload', {cancelable: true})
  window.dispatchEvent(leaving)
  expect(leaving.defaultPrevented).toBe(true)
  finish(await reply(photo, 201))
  await vi.waitFor(() =>
    expect(root.textContent).toContain('Waiting for one relative to agree')
  )
  expect(root.textContent).toContain('On the page now')
  expect(root.querySelectorAll('[data-retry]')).toHaveLength(1)
  expect(root.querySelectorAll('[role=status]')).toHaveLength(1)
  expect(
    root.querySelector('[role=status]').textContent.match(/one.jpg/g)
  ).toHaveLength(1)
  root
    .querySelector('article:nth-of-type(2) img')
    .dispatchEvent(new Event('error'))
  await sheet.updateComplete
  expect(root.querySelector('article:nth-of-type(2) img')).toBeNull()
  root.querySelector('[data-retry]').click()
  await vi.waitFor(() => expect(root.querySelector('[data-retry]')).toBeNull())
  expect(send.mock.calls.map(([, init]) => init.body)).toEqual([
    ...files,
    files[1],
  ])
  expect(send.mock.calls[1][0]).toBe(send.mock.calls[3][0])
  root.querySelector('[data-camera]').click()
  await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(5))
  expect(JSON.parse(send.mock.calls[4][1].body)).toEqual({date: '1982-06-02'})
  expect(send.mock.calls[4][1].headers['Idempotency-Key']).toBeTruthy()
  root.querySelector('#done').click()
  await sheet.updateComplete
  expect(root.querySelector('dialog').open).toBe(false)
})

test.each([
  ['not_close_family', 'Only close family can add photos of living relatives.'],
  [
    'no_room',
    "There's no more room for photos right now. The family admins know.",
  ],
  ['too_large', '25 MB'],
  ['not_a_picture', 'picture'],
  ['daily_limit', 'today'],
  ['taken_down', 'admin'],
])('explains %s on the failed tile', async (code, message) => {
  const {root, sheet} = await open(() => reply({code}, 403), {
    ...options,
    own_page: false,
  })
  expect(root.querySelector('#add').textContent).toContain('Add a photo')
  sheet._choose([files[0]])
  await vi.waitFor(() =>
    expect(root.querySelector('article')?.textContent).toContain(message)
  )
  expect(root.querySelector('[data-retry]')).toBeTruthy()
})

test.each([
  null,
  {enabled: false},
  {enabled: true, can_add: false, reason: 'not_close_family'},
])('hides the button for unavailable options %j', async rights => {
  vi.stubGlobal('fetch', () => reply(rights, rights ? 200 : 404))
  const sheet = mount('grampsjs-add-photos', {person: 'P1'})
  await vi.waitFor(() => expect(sheet._options).not.toBeUndefined())
  expect(sheet.renderRoot.querySelector('#add')).toBeNull()
  if (rights?.enabled)
    expect(sheet.renderRoot.textContent).toContain('Only close family')
})

test('an explicit main picture beats the document heuristic', () => {
  expect(
    mainPictureIndex(
      [{main: true}, {}],
      [
        {mime: 'image/jpeg', desc: 'Census'},
        {mime: 'image/jpeg', desc: 'Ada'},
      ]
    )
  ).toBe(0)
})

test('a suggestion lets a relative agree or leave it open without a vote', async () => {
  const suggestion = {
    ...photo,
    state: 'suggested',
    people: [
      {handle: 'P1', name: 'Ada Finch', state: 'suggested', actions: ['agree']},
    ],
  }
  const fetch = vi.fn(url =>
    url.includes('/options?')
      ? reply(options)
      : url.includes('state=suggested')
      ? reply({photos: [suggestion]})
      : reply(photo)
  )
  vi.stubGlobal('fetch', fetch)
  const sheet = mount('grampsjs-add-photos', {person: 'P1'})
  await vi.waitFor(() =>
    expect(
      sheet.renderRoot.querySelector('grampsjs-photo-actions')
    ).toBeTruthy()
  )
  const panel = sheet.renderRoot.querySelector('grampsjs-photo-actions')
  await panel.updateComplete
  expect(panel.renderRoot.textContent).toContain(
    'Is this a photo of Ada Finch?'
  )
  panel.renderRoot.querySelector('[data-action=unsure]').click()
  expect(fetch).toHaveBeenCalledTimes(2)
  panel.suggestion = {...suggestion}
  await panel.updateComplete
  panel.renderRoot.querySelector('[data-action=agree]').click()
  await vi.waitFor(() =>
    expect(fetch.mock.calls[2][0]).toBe(
      '/companion/api/photos/7/people/P1/agree'
    )
  )
  expect(fetch.mock.calls[2][1].headers['Idempotency-Key']).toBeTruthy()
})

test('saves optional people and promotes a picture with separate keyed writes', async () => {
  const {sheet, root, fetch} = await open(() => reply(photo))
  sheet._choose([files[0]])
  await vi.waitFor(() =>
    expect(root.querySelector('grampsjs-form-select-object')).toBeTruthy()
  )
  root.querySelector('grampsjs-form-select-object').dispatchEvent(
    new CustomEvent('select-object:changed', {
      detail: {objects: [{handle: 'P2'}]},
    })
  )
  await vi.waitFor(() =>
    expect(fetch.mock.calls.some(([url]) => url.endsWith('/people'))).toBe(true)
  )
  await vi.waitFor(() =>
    expect(
      root.querySelector('form md-outlined-button[type=button]').disabled
    ).toBe(false)
  )
  root.querySelector('form md-outlined-button[type=button]').click()
  await vi.waitFor(() =>
    expect(fetch.mock.calls.some(([url]) => url.endsWith('/main'))).toBe(true)
  )
  const writes = fetch.mock.calls.filter(
    ([url]) => url.endsWith('/people') || url.endsWith('/main')
  )
  expect(writes.map(([, init]) => JSON.parse(init.body))).toEqual([
    {person: 'P2'},
    {person: 'P1'},
  ])
  expect(writes[0][1].headers['Idempotency-Key']).not.toBe(
    writes[1][1].headers['Idempotency-Key']
  )
})
